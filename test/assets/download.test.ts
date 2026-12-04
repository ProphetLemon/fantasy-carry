import assert from 'node:assert/strict';
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { runCli } from '../../src/assets/cli.ts';
import { downloadChampionAssets } from '../../src/assets/download.ts';

const BASE = 'https://ddragon.leagueoflegends.com';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

type Calls = { url: string; userAgent: string | null; hasSignal: boolean }[];

function fakeDdragon(
  options: { version?: string; failIcon?: string; failAll?: boolean } = {},
): { fetch: typeof fetch; calls: Calls } {
  const version = options.version ?? '16.23.1';
  const calls: Calls = [];
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const fake = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      userAgent: new Headers(init?.headers).get('user-agent'),
      hasSignal: init?.signal instanceof AbortSignal,
    });
    if (options.failAll) return new Response('boom', { status: 503 });
    if (url === `${BASE}/api/versions.json`) return json([version, '16.22.1']);
    if (url === `${BASE}/cdn/${version}/data/en_US/champion.json`) {
      return json({
        data: {
          MonkeyKing: { id: 'MonkeyKing', name: 'Wukong', image: { full: 'MonkeyKing.png' } },
          Kaisa: { id: 'Kaisa', name: "Kai'Sa", image: { full: 'Kaisa.png' } },
          Nunu: { id: 'Nunu', name: 'Nunu & Willump', image: { full: 'Nunu.png' } },
        },
      });
    }
    const icon = /\/img\/champion\/([^/]+)$/.exec(url);
    if (icon?.[1] !== undefined && url.startsWith(`${BASE}/cdn/${version}/`)) {
      if (icon[1] === options.failIcon) return new Response('nope', { status: 500 });
      return new Response(PNG, { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  return { fetch: fake as typeof fetch, calls };
}

const fast = { backoffMs: 0, timeoutMs: 1000 };

describe('downloadChampionAssets', () => {
  let outDir: string;
  beforeEach(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'champion-assets-'));
  });
  afterEach(async () => {
    await rm(outDir, { recursive: true, force: true });
  });

  it('downloads every icon and writes the manifest', async () => {
    const { fetch, calls } = fakeDdragon();
    const result = await downloadChampionAssets({ fetch, outDir, ...fast });

    assert.deepEqual(
      { version: result.version, downloaded: result.downloaded, skipped: result.skipped },
      { version: '16.23.1', downloaded: 3, skipped: 0 },
    );
    const files = (await readdir(outDir)).sort();
    assert.deepEqual(files, ['Kaisa.png', 'MonkeyKing.png', 'Nunu.png', 'manifest.json']);
    assert.deepEqual(new Uint8Array(await readFile(join(outDir, 'Kaisa.png'))), PNG);

    const manifest = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '16.23.1');
    assert.deepEqual(manifest.champions['Wukong'], { id: 'MonkeyKing', file: 'MonkeyKing.png' });

    for (const call of calls) {
      assert.match(call.userAgent ?? '', /^FantasyCarry\/0\.1 \(open-source fan project/);
      assert.equal(call.hasSignal, true);
    }
    assert.ok(calls.some((c) => c.url === `${BASE}/cdn/16.23.1/img/champion/MonkeyKing.png`));
  });

  it('is idempotent: a second run with the same version downloads nothing', async () => {
    const first = fakeDdragon();
    await downloadChampionAssets({ fetch: first.fetch, outDir, ...fast });

    const second = fakeDdragon();
    const result = await downloadChampionAssets({ fetch: second.fetch, outDir, ...fast });
    assert.deepEqual({ downloaded: result.downloaded, skipped: result.skipped }, { downloaded: 0, skipped: 3 });
    assert.equal(second.calls.filter((c) => c.url.includes('/img/champion/')).length, 0);
  });

  it('re-downloads a missing file but keeps the present ones', async () => {
    await downloadChampionAssets({ fetch: fakeDdragon().fetch, outDir, ...fast });
    await rm(join(outDir, 'Nunu.png'));

    const again = fakeDdragon();
    const result = await downloadChampionAssets({ fetch: again.fetch, outDir, ...fast });
    assert.deepEqual({ downloaded: result.downloaded, skipped: result.skipped }, { downloaded: 1, skipped: 2 });
    await access(join(outDir, 'Nunu.png'));
  });

  it('downloads everything again when the version changes', async () => {
    await downloadChampionAssets({ fetch: fakeDdragon().fetch, outDir, ...fast });
    const result = await downloadChampionAssets({
      fetch: fakeDdragon({ version: '16.24.1' }).fetch,
      outDir,
      ...fast,
    });
    assert.equal(result.downloaded, 3);
    const manifest = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '16.24.1');
  });

  it('retries a failing request three times and then rejects without a manifest', async () => {
    const { fetch, calls } = fakeDdragon({ failIcon: 'Kaisa.png' });
    await assert.rejects(downloadChampionAssets({ fetch, outDir, ...fast }), /Kaisa\.png/);

    assert.equal(calls.filter((c) => c.url.endsWith('/Kaisa.png')).length, 4);
    const files = await readdir(outDir);
    assert.equal(files.includes('manifest.json'), false);
    assert.deepEqual(files.filter((f) => f.includes('.tmp')), []);
  });

  it('keeps the previous manifest when a later run fails', async () => {
    await downloadChampionAssets({ fetch: fakeDdragon().fetch, outDir, ...fast });
    const before = await readFile(join(outDir, 'manifest.json'), 'utf8');

    await assert.rejects(
      downloadChampionAssets({
        fetch: fakeDdragon({ version: '16.24.1', failIcon: 'Nunu.png' }).fetch,
        outDir,
        ...fast,
      }),
    );
    assert.equal(await readFile(join(outDir, 'manifest.json'), 'utf8'), before);
  });

  it('never has more than 6 downloads in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    const names = Array.from({ length: 20 }, (_, i) => `C${i}`);
    const fake = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/versions.json')) return new Response('["16.23.1"]');
      if (url.endsWith('/champion.json')) {
        const data = Object.fromEntries(
          names.map((n) => [n, { id: n, name: n, image: { full: `${n}.png` } }]),
        );
        return new Response(JSON.stringify({ data }));
      }
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight--;
      return new Response(PNG);
    }) as typeof fetch;

    await downloadChampionAssets({ fetch: fake, outDir, concurrency: 99, ...fast });
    assert.ok(peak >= 2 && peak <= 6, `peak was ${peak}`);
  });
});

describe('runCli', () => {
  let outDir: string;
  beforeEach(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'champion-assets-cli-'));
  });
  afterEach(async () => {
    await rm(outDir, { recursive: true, force: true });
  });

  it('returns 0 and logs a summary on success', async () => {
    const lines: string[] = [];
    const code = await runCli({
      fetch: fakeDdragon().fetch,
      outDir,
      log: (l) => lines.push(l),
      logError: (l) => lines.push(`ERR ${l}`),
      ...fast,
    });
    assert.equal(code, 0);
    assert.match(lines.join('\n'), /16\.23\.1.*3 downloaded, 0 skipped/s);
  });

  it('returns 1 with a clear message and no manifest on failure', async () => {
    const errors: string[] = [];
    const code = await runCli({
      fetch: fakeDdragon({ failAll: true }).fetch,
      outDir,
      log: () => {},
      logError: (l) => errors.push(l),
      ...fast,
    });
    assert.equal(code, 1);
    assert.match(errors.join('\n'), /champion assets failed/i);
    assert.deepEqual(await readdir(outDir), []);
  });
});
