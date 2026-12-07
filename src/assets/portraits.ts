// Player portraits (ADR 0013): the configuration, the manifest the app reads and the build-time download.
// The thumbnails come from Leaguepedia (`PlayerImages`, resolved through the client's MediaWiki `imageinfo` call),
// are saved into a git-ignored folder and served from our own origin. Rights belong to their owners: see the ADR
// for the safeguards (kill switch, withhold list, credit, champion-art fallback).
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { cargoString } from '../leaguepedia/client.ts';
import type { LeaguepediaImageClient } from '../leaguepedia/client.ts';

/** Width of the thumbnails, in pixels: the large card face at twice the density is about this wide. */
export const PORTRAIT_WIDTH = 400;

const PAGES_PER_QUERY = 25;
const CONCURRENCY = 2;
const ATTEMPTS = 5;
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 3 * 1024 * 1024;
const SAFE_FILE = /^[0-9a-f]{16}\.(?:png|jpg|webp)$/;
const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const USER_AGENT = 'FantasyCarry/0.1 (open-source fan project; player portraits from Leaguepedia)';

export interface PortraitEntry {
  /** File name inside the portraits folder (content-hashed, so URLs never go stale). */
  file: string;
  width: number;
  height: number;
  /** The Leaguepedia file name (`PlayerImages.FileName`) the thumbnail was made from. */
  source: string;
}

export interface PortraitManifest {
  generatedAt: string;
  width: number;
  /** Keyed by the canonical Leaguepedia page (`players.leaguepedia_page`), never by display name. */
  players: Record<string, PortraitEntry>;
}

export interface PortraitConfig {
  /** Kill switch (`PLAYER_PORTRAITS=off`): no portrait anywhere. */
  enabled: boolean;
  /** Leaguepedia pages whose portrait must not be used (`PORTRAIT_WITHHOLD`, comma separated). */
  withhold: ReadonlySet<string>;
}

/** Reads `PLAYER_PORTRAITS` (default on; `off`, `false`, `0` or `no` turn it off) and `PORTRAIT_WITHHOLD`. */
export function portraitConfig(env: Readonly<Record<string, string | undefined>>): PortraitConfig {
  const switchValue = (env['PLAYER_PORTRAITS'] ?? '').trim().toLowerCase();
  const withhold = (env['PORTRAIT_WITHHOLD'] ?? '')
    .split(',')
    .map((page) => page.trim())
    .filter((page) => page !== '');
  return { enabled: !['off', 'false', '0', 'no'].includes(switchValue), withhold: new Set(withhold) };
}

export function isSafePortraitFile(file: string): boolean {
  return SAFE_FILE.test(file);
}

/** The valid entries of a parsed `manifest.json`, by page. Anything malformed is dropped; never throws. */
export function parsePortraitManifest(value: unknown): Map<string, PortraitEntry> {
  const result = new Map<string, PortraitEntry>();
  const players = typeof value === 'object' && value !== null ? (value as { players?: unknown }).players : null;
  if (typeof players !== 'object' || players === null || Array.isArray(players)) return result;
  for (const [page, raw] of Object.entries(players)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const { file, width, height, source } = raw as Record<string, unknown>;
    if (typeof file !== 'string' || !isSafePortraitFile(file)) continue;
    if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) <= 0 || (height as number) <= 0) continue;
    result.set(page, { file, width: width as number, height: height as number, source: typeof source === 'string' ? source : '' });
  }
  return result;
}

export interface DownloadPortraitsOptions {
  /** Canonical Leaguepedia pages of the players that need a card (`players.leaguepedia_page`). */
  pages: readonly string[];
  client: Pick<LeaguepediaImageClient, 'cargoQuery' | 'imageThumbnails'>;
  fetch?: typeof fetch;
  outDir: string;
  config: PortraitConfig;
  now?: () => Date;
  log?: (line: string) => void;
  /** Base delay between attempts to download one image; attempt n waits retryBackoffMs * 2^n. */
  retryBackoffMs?: number;
}

export interface DownloadPortraitsResult {
  /** Pages asked for, after dropping the withheld ones. */
  total: number;
  /** Pages with a headshot on Leaguepedia. */
  withImage: number;
  /** Pages whose image has a thumbnail to download (not counting the ones kept from a previous run). */
  withThumbnail: number;
  /** Pages with a portrait in the new manifest. */
  ready: number;
  downloaded: number;
  /** Portraits of a previous run whose source file did not change. */
  kept: number;
  /** Images that could not be downloaded or were not images. */
  failed: number;
  /** Size of the portrait files of the manifest. */
  bytes: number;
}

const exists = (path: string) => access(path).then(() => true, () => false);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function writeAtomic(path: string, data: Uint8Array | string): Promise<void> {
  const temp = `${path}.tmp-${process.pid}`;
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

/** The image bytes and extension, or null when the host has no such image, keeps failing or answers something else. */
async function fetchImage(doFetch: typeof fetch, url: string, backoffMs: number): Promise<{ bytes: Uint8Array; extension: string } | null> {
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
    } catch {
      // Retried.
    }
  }
  return null;
}

async function readPreviousManifest(outDir: string): Promise<Map<string, PortraitEntry>> {
  try {
    return parsePortraitManifest(JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8')));
  } catch {
    return new Map();
  }
}

/**
 * The most recent headshot file of every page: `PlayerImages` rows (linked by the canonical player page) ordered by the
 * start date of their tournament. (`Players.Image` is empty for nearly every player, so it is not used.) Pages without a
 * headshot are absent. The wiki compares pages case-insensitively, so a row is matched to our page the same way.
 */
async function playerImages(client: DownloadPortraitsOptions['client'], pages: readonly string[]): Promise<Map<string, string>> {
  const byLowercase = new Map(pages.map((page) => [page.toLowerCase(), page]));
  const best = new Map<string, { file: string; date: string }>();
  for (let start = 0; start < pages.length; start += PAGES_PER_QUERY) {
    const batch = pages.slice(start, start + PAGES_PER_QUERY);
    const rows = await client.cargoQuery({
      tables: 'PlayerImages=PI,Tournaments=T',
      joinOn: 'PI.Tournament=T.OverviewPage',
      fields: 'PI.Link=Page,PI.FileName=File,T.DateStart=DateStart',
      where: `PI.Link IN (${batch.map(cargoString).join(',')}) AND PI.ImageType="Headshot"`,
      orderBy: 'PI.Link,T.DateStart DESC',
    });
    for (const row of rows) {
      const page = byLowercase.get((row['Page'] ?? '').toLowerCase());
      const file = (row['File'] ?? '').trim();
      const date = row['DateStart'] ?? '';
      if (page === undefined || file === '') continue;
      // ISO dates compare as text; a headshot without a date only counts when there is no dated one.
      const current = best.get(page);
      if (current === undefined || date > current.date) best.set(page, { file, date });
    }
  }
  return new Map([...best].map(([page, { file }]) => [page, file]));
}

/**
 * Downloads the current portrait of every page into `outDir` and writes `manifest.json` last, so the app never links
 * a file that is not there. A Leaguepedia failure throws (the previous manifest stays); a single image that cannot be
 * downloaded is only counted. With the kill switch off nothing is requested and the manifest is empty.
 */
export async function downloadPortraits(options: DownloadPortraitsOptions): Promise<DownloadPortraitsResult> {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? console.log;
  const pages = [...new Set(options.pages)].filter((page) => !options.config.withhold.has(page)).sort();
  const result: DownloadPortraitsResult = { total: pages.length, withImage: 0, withThumbnail: 0, ready: 0, downloaded: 0, kept: 0, failed: 0, bytes: 0 };
  const players: Record<string, PortraitEntry> = {};
  const finish = async (): Promise<DownloadPortraitsResult> => {
    const sorted = Object.fromEntries(Object.entries(players).sort(([a], [b]) => a.localeCompare(b)));
    const manifest: PortraitManifest = { generatedAt: now().toISOString(), width: PORTRAIT_WIDTH, players: sorted };
    await writeAtomic(join(options.outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    return result;
  };

  await mkdir(options.outDir, { recursive: true });
  if (!options.config.enabled) {
    log('Player portraits are switched off (PLAYER_PORTRAITS): nothing downloaded.');
    result.total = 0;
    return finish();
  }

  const images = await playerImages(options.client, pages);
  result.withImage = images.size;

  // Pages whose source file did not change keep their portrait; the others need a thumbnail.
  const previous = await readPreviousManifest(options.outDir);
  const pending: [string, string][] = [];
  for (const [page, source] of images) {
    const old = previous.get(page);
    if (old !== undefined && old.source === source && (await exists(join(options.outDir, old.file)))) {
      players[page] = old;
      result.kept++;
    } else {
      pending.push([page, source]);
    }
  }

  const thumbnails = await options.client.imageThumbnails([...new Set(pending.map(([, source]) => source))], PORTRAIT_WIDTH);
  const queue = pending.filter(([, source]) => thumbnails.has(source));
  result.withThumbnail = queue.length;
  const worker = async () => {
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
      const [page, source] = job;
      const thumbnail = thumbnails.get(source)!;
      const image = isWikiImageUrl(thumbnail.url) ? await fetchImage(doFetch, thumbnail.url, options.retryBackoffMs ?? 500) : null;
      if (image === null) {
        result.failed++;
        continue;
      }
      const file = `${createHash('sha256').update(image.bytes).digest('hex').slice(0, 16)}.${image.extension}`;
      await writeAtomic(join(options.outDir, file), image.bytes);
      players[page] = { file, width: thumbnail.width, height: thumbnail.height, source };
      result.downloaded++;
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  result.ready = Object.keys(players).length;
  result.bytes = (await Promise.all(Object.values(players).map((entry) => readFile(join(options.outDir, entry.file)).then((data) => data.length, () => 0)))).reduce((a, b) => a + b, 0);
  return finish();
}
