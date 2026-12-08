// Images taken from the wiki at build time (player portraits, ADR 0013; team logos, ADR 0014): the configuration
// (kill switch and withhold list), the manifest the app reads and the download. The thumbnails are saved into a
// git-ignored folder with content-hashed names and served from our own origin. Rights belong to their owners.
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { LeaguepediaImageClient } from '../leaguepedia/client.ts';

const CONCURRENCY = 2;
const ATTEMPTS = 5;
/** Pictures in a row refused with a Cloudflare challenge, before any succeeds, after which the host is given up. */
const CHALLENGE_LIMIT = 3;
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 3 * 1024 * 1024;
const SAFE_FILE = /^[0-9a-f]{16}\.(?:png|jpg|webp)$/;
const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const USER_AGENT = 'FantasyCarry/0.1 (open-source fan project; images from Leaguepedia)';

export interface ImageEntry {
  /** File name inside the images folder (content-hashed, so URLs never go stale). */
  file: string;
  width: number;
  height: number;
  /** The wiki file name the thumbnail was made from. */
  source: string;
}

export interface ImageConfig {
  /** Kill switch: no image anywhere. */
  enabled: boolean;
  /** Keys (player page or team name) whose image must not be used. */
  withhold: ReadonlySet<string>;
}

/** The switch `switchName` is on by default (`off`, `false`, `0` or `no` turn it off); `withholdName` is a comma list. */
export function imageConfig(env: Readonly<Record<string, string | undefined>>, switchName: string, withholdName: string): ImageConfig {
  const switchValue = (env[switchName] ?? '').trim().toLowerCase();
  const withhold = (env[withholdName] ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter((key) => key !== '');
  return { enabled: !['off', 'false', '0', 'no'].includes(switchValue), withhold: new Set(withhold) };
}

export function isSafeImageFile(file: string): boolean {
  return SAFE_FILE.test(file);
}

/** The valid entries under `property` of a parsed `manifest.json`. Anything malformed is dropped; never throws. */
export function parseImageEntries(value: unknown, property: string): Map<string, ImageEntry> {
  const result = new Map<string, ImageEntry>();
  const entries = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[property] : null;
  if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) return result;
  for (const [key, raw] of Object.entries(entries)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const { file, width, height, source } = raw as Record<string, unknown>;
    if (typeof file !== 'string' || !isSafeImageFile(file)) continue;
    if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) <= 0 || (height as number) <= 0) continue;
    result.set(key, { file, width: width as number, height: height as number, source: typeof source === 'string' ? source : '' });
  }
  return result;
}

/** What the callers of a specific kind of image pass through. */
export interface ImageDownloadSettings {
  fetch?: typeof fetch;
  outDir: string;
  config: ImageConfig;
  now?: () => Date;
  log?: (line: string) => void;
  /** Base delay between attempts to download one image; attempt n waits retryBackoffMs * 2^n. */
  retryBackoffMs?: number;
}

export interface DownloadImagesOptions extends ImageDownloadSettings {
  keys: readonly string[];
  /**
   * The wiki file of each key that has one, or several candidates in order of preference: the first one the wiki
   * has is used (they are looked up together).
   */
  sources: (keys: readonly string[]) => Promise<Map<string, string | readonly string[]>>;
  client: Pick<LeaguepediaImageClient, 'imageThumbnails'>;
  /** Width of the thumbnails, in pixels. */
  width: number;
  /** Property of `manifest.json` that holds the entries. */
  property: string;
  disabledMessage: string;
}

export interface DownloadImagesResult {
  /** Keys asked for, after dropping the withheld ones. */
  total: number;
  /** Keys with an image on the wiki. */
  withImage: number;
  /** Keys whose image has a thumbnail to download (not counting the ones kept from a previous run). */
  withThumbnail: number;
  /** Keys with an image in the new manifest. */
  ready: number;
  downloaded: number;
  /** Images of a previous run whose source file did not change. */
  kept: number;
  /** Images that could not be downloaded or were not images. */
  failed: number;
  /** Size of the image files of the manifest. */
  bytes: number;
  /** The image host refused automated downloads (a Cloudflare challenge on every try), so the rest were not tried. */
  blocked: boolean;
}

const exists = (path: string) => access(path).then(() => true, () => false);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Each write gets its own temp file: two keys may share one image, so one target can be written twice at once. */
let writes = 0;
async function writeAtomic(path: string, data: Uint8Array | string): Promise<void> {
  const temp = `${path}.tmp-${process.pid}-${writes++}`;
  await writeFile(temp, data);
  await rename(temp, path);
}

/** Only the image hosts of the wiki: a Leaguepedia answer never makes the build fetch an arbitrary URL. */
function isWikiImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname.endsWith('.nocookie.net') || url.hostname === 'fandom.com' || url.hostname.endsWith('.fandom.com'));
  } catch {
    return false;
  }
}

/**
 * The image bytes and extension; null when the host has no such image, keeps failing or answers something else;
 * `'challenged'` when every try was refused with a Cloudflare challenge.
 */
async function fetchImage(
  doFetch: typeof fetch,
  url: string,
  backoffMs: number,
): Promise<{ bytes: Uint8Array; extension: string } | null | 'challenged'> {
  let challenged = true;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(backoffMs * 2 ** (attempt - 1));
    try {
      const response = await doFetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) {
        const extension = EXTENSIONS[(response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()];
        const bytes = new Uint8Array(await response.arrayBuffer());
        return extension === undefined || bytes.length === 0 || bytes.length > MAX_BYTES ? null : { bytes, extension };
      }
      // Only a missing file is final: the image host answers an intermittent 403 (a Cloudflare challenge) to cold requests.
      if (response.status === 404) return null;
      if (response.status !== 403 || response.headers.get('cf-mitigated') !== 'challenge') challenged = false;
    } catch {
      challenged = false; // Retried.
    }
  }
  return challenged ? 'challenged' : null;
}

/** The valid entries of the previous manifest, with whatever else they carry (a portrait's measured frame). */
async function readPreviousManifest(outDir: string, property: string): Promise<Map<string, ImageEntry>> {
  try {
    const value: unknown = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8'));
    const raw = (value as Record<string, Record<string, object>>)[property] ?? {};
    return new Map([...parseImageEntries(value, property)].map(([key, entry]) => [key, { ...raw[key], ...entry }]));
  } catch {
    return new Map();
  }
}

/**
 * Downloads the thumbnail of every key into `outDir` and writes `manifest.json` last, so the app never links a file
 * that is not there. A Leaguepedia failure throws (the previous manifest stays); a single image that cannot be
 * downloaded is only counted. With the kill switch off nothing is requested and the manifest is empty.
 */
export async function downloadWikiImages(options: DownloadImagesOptions): Promise<DownloadImagesResult> {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? console.log;
  const keys = [...new Set(options.keys)].filter((key) => !options.config.withhold.has(key)).sort();
  const result: DownloadImagesResult = { total: keys.length, withImage: 0, withThumbnail: 0, ready: 0, downloaded: 0, kept: 0, failed: 0, bytes: 0, blocked: false };
  const entries: Record<string, ImageEntry> = {};
  const finish = async (): Promise<DownloadImagesResult> => {
    const sorted = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)));
    const manifest = { generatedAt: now().toISOString(), width: options.width, [options.property]: sorted };
    await writeAtomic(join(options.outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    return result;
  };

  await mkdir(options.outDir, { recursive: true });
  if (!options.config.enabled) {
    log(options.disabledMessage);
    result.total = 0;
    return finish();
  }

  const images = await options.sources(keys);
  result.withImage = images.size;

  // Keys whose preferred source file did not change keep their image; the others need a thumbnail.
  const previous = await readPreviousManifest(options.outDir, options.property);
  const unchanged = async (key: string, source: string): Promise<boolean> => {
    const old = previous.get(key);
    if (old === undefined || old.source !== source || !(await exists(join(options.outDir, old.file)))) return false;
    entries[key] = old;
    result.kept++;
    return true;
  };
  const pending: [string, readonly string[]][] = [];
  for (const [key, source] of images) {
    const candidates = typeof source === 'string' ? [source] : source;
    if (candidates.length === 0) continue;
    if (!(await unchanged(key, candidates[0]!))) pending.push([key, candidates]);
  }

  const thumbnails = await options.client.imageThumbnails([...new Set(pending.flatMap(([, candidates]) => candidates))], options.width);
  // The first candidate the wiki has. When that is a fallback already stored from an earlier run, it is kept too.
  const queue: [string, string][] = [];
  for (const [key, candidates] of pending) {
    const source = candidates.find((candidate) => thumbnails.has(candidate));
    if (source === undefined) continue;
    result.withThumbnail++;
    if (!(source !== candidates[0] && (await unchanged(key, source)))) queue.push([key, source]);
  }
  // A host that challenges the first pictures in a row before any arrives refuses automated downloads: the rest are
  // not tried (they would only spend minutes on retries), and whatever was kept from earlier stays.
  let challenged = 0;
  const worker = async () => {
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
      if (result.blocked) {
        result.failed++;
        continue;
      }
      const [key, source] = job;
      const thumbnail = thumbnails.get(source)!;
      const image = isWikiImageUrl(thumbnail.url) ? await fetchImage(doFetch, thumbnail.url, options.retryBackoffMs ?? 500) : null;
      if (image === null || image === 'challenged') {
        result.failed++;
        if (image === 'challenged' && result.downloaded === 0 && ++challenged >= CHALLENGE_LIMIT && !result.blocked) {
          result.blocked = true;
          log(`The image host refuses automated downloads (a Cloudflare challenge): the remaining ${queue.length} were not tried.`);
        }
        continue;
      }
      const file = `${createHash('sha256').update(image.bytes).digest('hex').slice(0, 16)}.${image.extension}`;
      await writeAtomic(join(options.outDir, file), image.bytes);
      entries[key] = { file, width: thumbnail.width, height: thumbnail.height, source };
      result.downloaded++;
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  result.ready = Object.keys(entries).length;
  result.bytes = (await Promise.all(Object.values(entries).map((entry) => readFile(join(options.outDir, entry.file)).then((data) => data.length, () => 0)))).reduce((a, b) => a + b, 0);
  return finish();
}
