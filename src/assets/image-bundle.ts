// The image bundle (amendment of ADR 0013, 0014 and 0015, 2026-12-08). Leaguepedia's image host answers automated
// downloads with a Cloudflare challenge, so a build may not get a single picture. The last good player photos, team
// logos and competition logos are kept in a PRIVATE repository (never the public one) and restored into public/ before
// the Leaguepedia steps, which keep what did not change and only try to download the rest. Kill switches and withhold
// lists apply here too: a switched-off kind or a withheld key is never copied. Pictures are still served from our own
// origin. A failure is logged and never fails the build; the token is sent only to GitHub and never logged.
import { execFile } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { competitionLogoConfig } from './competition-logos.ts';
import { portraitConfig } from './portraits.ts';
import { teamLogoConfig } from './team-logos.ts';
import { parseImageEntries } from './wiki-images.ts';
import type { ImageConfig } from './wiki-images.ts';

type Env = Readonly<Record<string, string | undefined>>;
export type BundleKind = 'players' | 'teams' | 'competitions';

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REF = /^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/;
/** A token is one printable word: anything else (a pasted newline) would make fetch quote it in its error. */
const TOKEN = /^[\x21-\x7e]+$/;
const TIMEOUT_MS = 60_000;
const MAX_BYTES = 50 * 1024 * 1024;

/** Each kind: its folder under public/ (also the manifest property), its switches and how the log names it. */
const KINDS: readonly { kind: BundleKind; config: (env: Env) => ImageConfig; noun: string }[] = [
  { kind: 'players', config: portraitConfig, noun: 'player photo' },
  { kind: 'teams', config: teamLogoConfig, noun: 'team logo' },
  { kind: 'competitions', config: competitionLogoConfig, noun: 'competition logo' },
];

export interface RestoreImageBundleOptions {
  /** IMAGE_BUNDLE_REPO (owner/name), IMAGE_BUNDLE_TOKEN (read-only), IMAGE_BUNDLE_REF (default main) and the switches. */
  env: Env;
  /** The `public` folder: pictures go to <publicDir>/players, /teams and /competitions. */
  publicDir: string;
  fetch?: typeof fetch;
  /** Unpacks a .tar.gz archive into a folder (the system `tar` by default). */
  extract?: (archive: string, into: string) => Promise<void>;
  log?: (line: string) => void;
}

export interface RestoreImageBundleResult {
  /** Pictures restored per kind; a kind that is off or absent from the bundle is missing. */
  restored: Partial<Record<BundleKind, number>>;
}

const untar = (archive: string, into: string) =>
  new Promise<void>((resolve, reject) => {
    execFile('tar', ['-xzf', archive, '-C', into], { timeout: TIMEOUT_MS }, (error) => (error ? reject(error) : resolve()));
  });

/**
 * Copies one kind: the pictures its manifest names (safe content-hashed names only, regular files only, withheld keys
 * left out), then the manifest with exactly those entries, as saved (a portrait keeps its measured frame).
 * Returns how many were restored, or null when the bundle has no manifest for this kind.
 */
async function restoreKind(from: string, to: string, property: string, withhold: ReadonlySet<string>): Promise<number | null> {
  // The kind's folder itself must be a real folder of the archive, never a link that leads elsewhere.
  if (!(await lstat(from).catch(() => null))?.isDirectory()) return null;
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(await readFile(join(from, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  const saved = (manifest[property] ?? {}) as Record<string, unknown>;
  const restored: Record<string, unknown> = {};
  await mkdir(to, { recursive: true });
  for (const [key, entry] of parseImageEntries(manifest, property)) {
    if (withhold.has(key)) continue;
    const source = join(from, entry.file);
    const stats = await lstat(source).catch(() => null);
    if (!stats?.isFile()) continue;
    await copyFile(source, join(to, entry.file));
    restored[key] = saved[key];
  }
  const temp = join(to, `manifest.json.tmp-${process.pid}`);
  await writeFile(temp, `${JSON.stringify({ ...manifest, [property]: restored }, null, 2)}\n`);
  await rename(temp, join(to, 'manifest.json'));
  return Object.keys(restored).length;
}

/** Restores the bundle into `publicDir` when IMAGE_BUNDLE_REPO and IMAGE_BUNDLE_TOKEN are set. Never throws. */
export async function restoreImageBundle(options: RestoreImageBundleOptions): Promise<RestoreImageBundleResult> {
  const log = options.log ?? console.log;
  const result: RestoreImageBundleResult = { restored: {} };
  const repo = (options.env['IMAGE_BUNDLE_REPO'] ?? '').trim();
  const token = (options.env['IMAGE_BUNDLE_TOKEN'] ?? '').trim();
  const ref = (options.env['IMAGE_BUNDLE_REF'] ?? '').trim() || 'main';
  if (repo === '' || token === '') {
    log('Image bundle not configured (IMAGE_BUNDLE_REPO, IMAGE_BUNDLE_TOKEN): pictures come from Leaguepedia only.');
    return result;
  }
  const dots = (value: string) => value.split('/').some((part) => part === '.' || part === '..');
  if (!REPO.test(repo) || dots(repo) || !REF.test(ref) || dots(ref) || ref.includes('..')) {
    log('Image bundle not restored: IMAGE_BUNDLE_REPO must be owner/name and IMAGE_BUNDLE_REF a branch or tag name.');
    return result;
  }
  if (!TOKEN.test(token)) {
    log('Image bundle not restored: IMAGE_BUNDLE_TOKEN must be a single line of printable characters.');
    return result;
  }
  const kinds = KINDS.filter(({ config }) => config(options.env).enabled);
  if (kinds.length === 0) return result;

  let work: string | undefined;
  try {
    work = await mkdtemp(join(tmpdir(), 'image-bundle-'));
    const response = await (options.fetch ?? fetch)(`https://api.github.com/repos/${repo}/tarball/${ref}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'FantasyCarry-build',
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      log(`Image bundle not restored: GitHub answered ${response.status} for ${repo}@${ref}; pictures come from Leaguepedia only.`);
      return result;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) {
      log(`Image bundle not restored: the archive is ${bytes.length} bytes.`);
      return result;
    }
    const archive = join(work, 'bundle.tar.gz');
    const into = join(work, 'bundle');
    await writeFile(archive, bytes);
    await mkdir(into);
    await (options.extract ?? untar)(archive, into);
    const tops = (await readdir(into, { withFileTypes: true })).filter((entry) => entry.isDirectory());
    if (tops.length !== 1) {
      log('Image bundle not restored: the archive does not hold exactly one top folder.');
      return result;
    }
    const top = join(into, tops[0]!.name);
    for (const { kind, config } of kinds) {
      const count = await restoreKind(join(top, kind), join(options.publicDir, kind), kind, config(options.env).withhold);
      if (count !== null) result.restored[kind] = count;
    }
    const counts = kinds
      .filter(({ kind }) => result.restored[kind] !== undefined)
      .map(({ kind, noun }) => `${result.restored[kind]} ${noun}${result.restored[kind] === 1 ? '' : 's'}`);
    log(`Image bundle restored from ${repo}@${ref}: ${counts.join(', ') || 'nothing for the kinds that are on'}.`);
  } catch (error) {
    // Never the token, whatever the error quotes.
    log(`Image bundle not restored: ${(error instanceof Error ? error.message : String(error)).replaceAll(token, '[token]')}`);
  } finally {
    if (work !== undefined) await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
  return result;
}
