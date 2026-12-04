import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildManifest, pickLatestVersion } from './champions.ts';
import type { ChampionManifest } from './champions.ts';

export const DDRAGON_BASE = 'https://ddragon.leagueoflegends.com';
export const USER_AGENT =
  'FantasyCarry/0.1 (open-source fan project; champion icons from Data Dragon)';

export type DownloadOptions = {
  fetch?: typeof fetch;
  outDir: string;
  concurrency?: number;
  timeoutMs?: number;
  retries?: number;
  /** Base delay; attempt n waits backoffMs * 2^n. */
  backoffMs?: number;
  now?: () => Date;
};

export type DownloadResult = { version: string; total: number; downloaded: number; skipped: number };

const MAX_CONCURRENCY = 6;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(
  doFetch: typeof fetch,
  url: string,
  timeoutMs: number,
  retries: number,
  backoffMs: number,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0 && backoffMs > 0) await sleep(backoffMs * 2 ** (attempt - 1));
    try {
      const response = await doFetch(url, {
        headers: { 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return response;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`${url} failed after ${retries + 1} attempts: ${reason}`);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readExistingVersion(outDir: string): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8'));
    const version = (parsed as { version?: unknown } | null)?.version;
    return typeof version === 'string' ? version : null;
  } catch {
    return null;
  }
}

/** Atomic write: temp file in the same directory, then rename over the target. */
async function writeAtomic(path: string, data: Uint8Array | string): Promise<void> {
  const temp = `${path}.tmp-${process.pid}`;
  await writeFile(temp, data);
  await rename(temp, path);
}

/**
 * Downloads the latest Data Dragon champion icons into `outDir` and writes `manifest.json` last.
 * Idempotent: icons already present for the same version are skipped.
 */
export async function downloadChampionAssets(options: DownloadOptions): Promise<DownloadResult> {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const retries = options.retries ?? 3;
  const backoffMs = options.backoffMs ?? 500;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, MAX_CONCURRENCY));
  const now = options.now ?? (() => new Date());
  const get = (url: string) => fetchWithRetry(doFetch, url, timeoutMs, retries, backoffMs);

  const version = pickLatestVersion(await (await get(`${DDRAGON_BASE}/api/versions.json`)).json());
  const championJson: unknown = await (
    await get(`${DDRAGON_BASE}/cdn/${version}/data/en_US/champion.json`)
  ).json();
  const manifest: ChampionManifest = buildManifest(version, championJson, now());

  await mkdir(options.outDir, { recursive: true });
  const sameVersion = (await readExistingVersion(options.outDir)) === version;
  const files = [...new Set(Object.values(manifest.champions).map((entry) => entry.file))];

  let downloaded = 0;
  let skipped = 0;
  const queue = [...files];
  const worker = async () => {
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      const target = join(options.outDir, file);
      if (sameVersion && (await exists(target))) {
        skipped++;
        continue;
      }
      const response = await get(`${DDRAGON_BASE}/cdn/${version}/img/champion/${file}`);
      await writeAtomic(target, new Uint8Array(await response.arrayBuffer()));
      downloaded++;
    }
  };
  const results = await Promise.allSettled(Array.from({ length: concurrency }, worker));
  const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failure) throw failure.reason;

  await writeAtomic(join(options.outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { version, total: files.length, downloaded, skipped };
}
