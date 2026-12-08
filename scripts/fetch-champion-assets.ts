// Downloads Data Dragon champion art into public/champions/ (ADR 0010, amended by ADR 0012):
//   <out>/<File>.png and <out>/manifest.json                 square icons (small card faces, result rows)
//   <out>/loading/<Id>_0.jpg and <out>/loading/manifest.json  portrait loading-screen art (large card faces)
// Then it also downloads player portraits into public/players/ (ADR 0013, scripts/fetch-player-portraits.ts) and team
// logos into public/teams/ (ADR 0014, scripts/fetch-team-logos.ts).
// Usage: node --env-file-if-exists=.env scripts/fetch-champion-assets.ts
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCli } from '../src/assets/cli.ts';
import { DDRAGON_BASE, USER_AGENT } from '../src/assets/download.ts';
import { restoreImageBundle } from '../src/assets/image-bundle.ts';
import { fetchPlayerPortraits } from './fetch-player-portraits.ts';
import { fetchTeamLogos } from './fetch-team-logos.ts';

const SAFE_ID = /^[A-Za-z0-9]+$/;
const CONCURRENCY = 4;
const ATTEMPTS = 4;
const TIMEOUT_MS = 15_000;

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function writeAtomic(path: string, data: Uint8Array | string): Promise<void> {
  const temp = `${path}.tmp-${process.pid}`;
  await writeFile(temp, data);
  await rename(temp, path);
}

/** The image bytes, or null when Data Dragon has no such file or keeps failing (the card then shows its icon). */
async function fetchImage(url: string): Promise<Uint8Array | null> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    try {
      const response = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      if (response.status === 403 || response.status === 404) return null;
    } catch {
      // Retried below.
    }
  }
  return null;
}

/**
 * Loading-screen art of every champion of the icon manifest. Idempotent: files already present for the same
 * Data Dragon version are kept. The manifest is written last and lists only the ids whose file exists, so the app
 * never links art that is not there.
 */
async function downloadLoadingArt(outDir: string): Promise<{ version: string; total: number; ready: number; downloaded: number }> {
  const icons = await readJson(join(outDir, 'manifest.json'));
  const version = typeof icons?.['version'] === 'string' ? icons['version'] : '';
  const champions = typeof icons?.['champions'] === 'object' && icons['champions'] !== null ? Object.values(icons['champions']) : [];
  const ids = [...new Set(champions.map((entry) => String((entry as { id?: unknown } | null)?.id ?? '')))].filter((id) => SAFE_ID.test(id)).sort();
  if (version === '' || ids.length === 0) throw new Error('the icon manifest is missing or empty');

  const dir = join(outDir, 'loading');
  await mkdir(dir, { recursive: true });
  const sameVersion = (await readJson(join(dir, 'manifest.json')))?.['version'] === version;
  const ready: string[] = [];
  let downloaded = 0;
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const target = join(dir, `${id}_0.jpg`);
      const present = sameVersion && (await access(target).then(() => true, () => false));
      if (!present) {
        const bytes = await fetchImage(`${DDRAGON_BASE}/cdn/img/champion/loading/${id}_0.jpg`);
        if (bytes === null) continue;
        await writeAtomic(target, bytes);
        downloaded++;
      }
      ready.push(id);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await writeAtomic(join(dir, 'manifest.json'), `${JSON.stringify({ version, generatedAt: new Date().toISOString(), ids: ready.sort() }, null, 2)}\n`);
  return { version, total: ids.length, ready: ready.length, downloaded };
}

const outDir = fileURLToPath(new URL('../public/champions', import.meta.url));
process.exitCode = await runCli({ outDir });
if (process.exitCode === 0) {
  try {
    const result = await downloadLoadingArt(outDir);
    console.log(
      `Champion loading art ready: Data Dragon ${result.version}, ${result.ready} of ${result.total} ` +
        `(${result.downloaded} downloaded) in ${join(outDir, 'loading')}`,
    );
  } catch (error) {
    console.error(`Champion loading art failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

// ADR 0013 and 0014: player portraits and team logos are the last steps, so the one build command fetches everything.
// They never throw and never change the exit code: a failure only means champion art or the acronym emblem.
// First the image bundle (private repository, ADR amendment of 2026-12-08): the last good pictures, which the
// Leaguepedia steps then keep; the competition logos, the next script of the build command, find theirs there too.
await restoreImageBundle({ env: process.env, publicDir: fileURLToPath(new URL('../public', import.meta.url)) });
await fetchPlayerPortraits();
await fetchTeamLogos();
