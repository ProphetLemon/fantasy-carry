/** ADR 0013: the build-time download of player portraits and the manifest the app reads. No network. */
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import {
  PORTRAIT_WIDTH,
  downloadPortraits,
  isSafePortraitFile,
  parsePortraitManifest,
  portraitConfig,
} from '../../src/assets/portraits.ts';
import type { PortraitManifest } from '../../src/assets/portraits.ts';
import type { CargoQuery, CargoRow, ImageThumbnail } from '../../src/leaguepedia/client.ts';

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'portraits-test-'));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

const exists = (path: string) => access(path).then(() => true, () => false);
const readManifest = async (out: string) => JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as PortraitManifest;

/** Fake Leaguepedia: the `PlayerImages` headshot file per page (or several, [file, date]) and a thumbnail per file. */
function fakeClient(images: Record<string, string | readonly (readonly [string, string])[]>, thumbs: Record<string, ImageThumbnail>) {
  const queries: CargoQuery[] = [];
  const thumbRequests: { files: readonly string[]; width: number }[] = [];
  return {
    queries,
    thumbRequests,
    client: {
      async cargoQuery(query: CargoQuery): Promise<CargoRow[]> {
        queries.push(query);
        return Object.entries(images)
          .filter(([page]) => query.where?.includes(`"${page}"`))
          .flatMap(([page, image]) =>
            (typeof image === 'string' ? [[image, '']] : image).map(([file, date]) => ({ Page: page, File: file!, DateStart: date! })),
          );
      },
      async imageThumbnails(files: readonly string[], width: number) {
        thumbRequests.push({ files, width });
        return new Map(files.flatMap((file) => (thumbs[file] ? [[file, thumbs[file]] as const] : [])));
      },
    },
  };
}

const thumb = (name: string, height = 500): ImageThumbnail => ({ url: `https://static.wikia.nocookie.net/t/${name}`, width: 400, height });

/** Fake image host: bytes derived from the URL; `bad` URLs answer 404. */
function fakeFetch(bad: string[] = []) {
  const urls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    if (bad.some((part) => url.includes(part))) return new Response('nope', { status: 404 });
    return new Response(new TextEncoder().encode(`image:${url}`), { status: 200, headers: { 'content-type': url.endsWith('.jpg') ? 'image/jpeg' : 'image/png' } });
  }) as typeof fetch;
  return { fn, urls };
}

const enabled = { enabled: true, withhold: new Set<string>() };
const quiet = () => undefined;

describe('portraitConfig (kill switch and withhold list)', () => {
  test('portraits are on by default and PLAYER_PORTRAITS=off turns them off (case and spaces ignored)', () => {
    assert.equal(portraitConfig({}).enabled, true);
    assert.equal(portraitConfig({ PLAYER_PORTRAITS: 'on' }).enabled, true);
    assert.equal(portraitConfig({ PLAYER_PORTRAITS: '' }).enabled, true);
    assert.equal(portraitConfig({ PLAYER_PORTRAITS: 'off' }).enabled, false);
    assert.equal(portraitConfig({ PLAYER_PORTRAITS: ' OFF ' }).enabled, false);
  });

  test('PORTRAIT_WITHHOLD is a comma-separated list of Leaguepedia pages; blanks are ignored', () => {
    assert.deepEqual([...portraitConfig({}).withhold], []);
    assert.deepEqual([...portraitConfig({ PORTRAIT_WITHHOLD: 'Caps, Rekkles ,,Upset_(Player)' }).withhold].sort(), ['Caps', 'Rekkles', 'Upset_(Player)']);
  });
});

describe('parsePortraitManifest', () => {
  const entry = { file: '0123456789abcdef.png', width: 400, height: 520, source: 'Caps 2026.png' };

  test('keeps valid entries keyed by the Leaguepedia page', () => {
    const parsed = parsePortraitManifest({ generatedAt: 'x', width: 400, players: { Caps: entry } });
    assert.deepEqual([...parsed.entries()], [['Caps', entry]]);
  });

  test('drops unsafe file names, bad sizes and anything that is not a manifest', () => {
    const parsed = parsePortraitManifest({
      players: {
        Good: entry,
        Traversal: { ...entry, file: '../../etc/passwd' },
        Slash: { ...entry, file: 'a/b.png' },
        ZeroWidth: { ...entry, width: 0 },
        Float: { ...entry, height: 1.5 },
        NotObject: 'x',
      },
    });
    assert.deepEqual([...parsed.keys()], ['Good']);
    for (const junk of [null, 'x', 3, [], {}, { players: [] }, { players: null }]) assert.equal(parsePortraitManifest(junk).size, 0);
  });

  test('isSafePortraitFile only accepts a content-hashed png, jpg or webp name', () => {
    assert.ok(isSafePortraitFile('0123456789abcdef.png'));
    assert.ok(isSafePortraitFile('0123456789abcdef.jpg'));
    assert.ok(isSafePortraitFile('0123456789abcdef.webp'));
    for (const bad of ['', '.png', 'x.png', '0123456789abcdef.svg', '0123456789abcdef.png/..', '../0123456789abcdef.png']) assert.ok(!isSafePortraitFile(bad), bad);
  });
});

describe('downloadPortraits', () => {
  test('writes one file per player with a portrait and a manifest keyed by the page', async () => {
    const out = join(dir, 'ok');
    const { client, queries, thumbRequests } = fakeClient(
      { Caps: 'Caps 2026.png', 'Upset (Player)': 'Upset.jpg', Nobody: '', 'Gone Fish': 'Gone.png', 'Broken Link': 'Broken.png' },
      { 'Caps 2026.png': thumb('caps.png', 520), 'Upset.jpg': thumb('upset.jpg', 480), 'Broken.png': thumb('broken.png') },
    );
    const images = fakeFetch(['broken.png']);
    const result = await downloadPortraits({
      pages: ['Caps', 'Upset (Player)', 'Nobody', 'Gone Fish', 'Broken Link', 'No Row At All'],
      client,
      fetch: images.fn,
      outDir: out,
      config: enabled,
      now: () => new Date('2026-12-07T10:00:00Z'),
      log: quiet,
    });

    assert.deepEqual(result, { total: 6, withImage: 4, withThumbnail: 3, ready: 2, downloaded: 2, kept: 0, failed: 1, bytes: result.bytes, blocked: false, framed: 0 });
    assert.ok(result.bytes > 0);
    assert.equal(queries.length, 1);
    assert.match(queries[0]!.tables, /^PlayerImages=/);
    assert.ok(queries[0]!.where?.includes('PI.ImageType="Headshot"'), 'only headshots');
    assert.ok(queries[0]!.where?.includes('"Upset (Player)"'), 'pages are matched exactly, never by display name');
    assert.deepEqual(thumbRequests.map((r) => r.width), [PORTRAIT_WIDTH]);
    assert.deepEqual([...thumbRequests[0]!.files].sort(), ['Broken.png', 'Caps 2026.png', 'Gone.png', 'Upset.jpg']);

    const manifest = await readManifest(out);
    assert.equal(manifest.generatedAt, '2026-12-07T10:00:00.000Z');
    assert.equal(manifest.width, PORTRAIT_WIDTH);
    assert.deepEqual(Object.keys(manifest.players).sort(), ['Caps', 'Upset (Player)']);
    const caps = manifest.players['Caps']!;
    assert.deepEqual({ width: caps.width, height: caps.height, source: caps.source }, { width: 400, height: 520, source: 'Caps 2026.png' });
    assert.ok(isSafePortraitFile(caps.file), caps.file);
    assert.ok(caps.file.endsWith('.png') && manifest.players['Upset (Player)']!.file.endsWith('.jpg'));
    assert.ok(await exists(join(out, caps.file)));
    assert.equal((await readFile(join(out, caps.file), 'utf8')), 'image:https://static.wikia.nocookie.net/t/caps.png');
    // The manifest lists only files that exist.
    for (const entry of Object.values(manifest.players)) assert.ok(await exists(join(out, entry.file)));
  });

  test('the most recent headshot wins, and a page that differs only in case still matches', async () => {
    const out = join(dir, 'latest');
    const { client, thumbRequests } = fakeClient(
      {
        Caps: [['Old.png', '2020-01-01'], ['New.png', '2026-01-17'], ['Mid.png', '2024-06-08']],
        caps2: [['X.png', '']],
      },
      { 'New.png': thumb('new.png'), 'Old.png': thumb('old.png'), 'Mid.png': thumb('mid.png'), 'X.png': thumb('x.png') },
    );
    await downloadPortraits({ pages: ['Caps'], client, fetch: fakeFetch().fn, outDir: out, config: enabled, log: quiet });
    assert.deepEqual(thumbRequests[0]!.files, ['New.png']);
    assert.equal((await readManifest(out)).players['Caps']!.source, 'New.png');

    const lowercase = {
      async cargoQuery(): Promise<CargoRow[]> {
        return [{ Page: 'caps', File: 'Lower.png', DateStart: '2022-01-01' }];
      },
      async imageThumbnails(files: readonly string[]) {
        return new Map(files.map((file) => [file, thumb('lower.png')] as const));
      },
    };
    const out2 = join(dir, 'latest-case');
    await downloadPortraits({ pages: ['Caps'], client: lowercase, fetch: fakeFetch().fn, outDir: out2, config: enabled, log: quiet });
    assert.deepEqual(Object.keys((await readManifest(out2)).players), ['Caps'], 'keyed by our page, not the wiki casing');
  });

  test('a second run keeps files whose source did not change and downloads only what is new', async () => {
    const out = join(dir, 'idempotent');
    const world = { images: { A: 'A.png', B: 'B.png' }, thumbs: { 'A.png': thumb('a.png'), 'B.png': thumb('b.png') } };
    const first = fakeFetch();
    await downloadPortraits({ pages: ['A'], client: fakeClient(world.images, world.thumbs).client, fetch: first.fn, outDir: out, config: enabled, log: quiet });
    assert.equal(first.urls.length, 1);

    const second = fakeFetch();
    const result = await downloadPortraits({ pages: ['A', 'B'], client: fakeClient(world.images, world.thumbs).client, fetch: second.fn, outDir: out, config: enabled, log: quiet });
    assert.deepEqual(second.urls, ['https://static.wikia.nocookie.net/t/b.png']);
    assert.equal(result.kept, 1);
    assert.equal(result.downloaded, 1);
    assert.deepEqual(Object.keys((await readManifest(out)).players).sort(), ['A', 'B']);
  });

  test('withheld pages are never requested, downloaded or listed', async () => {
    const out = join(dir, 'withheld');
    const fake = fakeClient({ Caps: 'Caps.png', Upset: 'Upset.png' }, { 'Caps.png': thumb('caps.png'), 'Upset.png': thumb('upset.png') });
    const images = fakeFetch();
    await downloadPortraits({ pages: ['Caps', 'Upset'], client: fake.client, fetch: images.fn, outDir: out, config: { enabled: true, withhold: new Set(['Caps']) }, log: quiet });
    assert.deepEqual(Object.keys((await readManifest(out)).players), ['Upset']);
    assert.deepEqual(images.urls, ['https://static.wikia.nocookie.net/t/upset.png']);
    assert.ok(!fake.queries.some((query) => query.where?.includes('"Caps"')));
  });

  test('with the kill switch off nothing is requested and the manifest is empty', async () => {
    const out = join(dir, 'off');
    const fake = fakeClient({ Caps: 'Caps.png' }, { 'Caps.png': thumb('caps.png') });
    const images = fakeFetch();
    const result = await downloadPortraits({ pages: ['Caps'], client: fake.client, fetch: images.fn, outDir: out, config: { enabled: false, withhold: new Set() }, log: quiet });
    assert.equal(result.ready, 0);
    assert.deepEqual(fake.queries, []);
    assert.deepEqual(fake.thumbRequests, []);
    assert.deepEqual(images.urls, []);
    assert.deepEqual((await readManifest(out)).players, {});
  });

  test('ignores a thumbnail that is not on an image host of the wiki and a response that is not an image', async () => {
    const out = join(dir, 'hosts');
    const fake = fakeClient(
      { Evil: 'Evil.png', Html: 'Html.png' },
      { 'Evil.png': { url: 'https://evil.example/e.png', width: 400, height: 500 }, 'Html.png': thumb('html.png') },
    );
    const fetchFn = (async (input: string | URL | Request) => {
      assert.ok(!String(input).includes('evil.example'), 'the evil host must not be fetched');
      return new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }) as typeof fetch;
    const result = await downloadPortraits({ pages: ['Evil', 'Html'], client: fake.client, fetch: fetchFn, outDir: out, config: enabled, log: quiet });
    assert.equal(result.ready, 0);
    assert.deepEqual((await readManifest(out)).players, {});
  });

  test('when the image host challenges every automated download, the build stops trying after a few pictures and says so', async () => {
    const out = join(dir, 'challenged');
    const pages = ['A', 'B', 'C', 'D', 'E', 'F'];
    const fake = fakeClient(Object.fromEntries(pages.map((page) => [page, `${page}.png`])), Object.fromEntries(pages.map((page) => [`${page}.png`, thumb(`${page}.png`)])));
    const asked = new Set<string>();
    const fetchFn = (async (input: string | URL | Request) => {
      asked.add(String(input));
      return new Response('Just a moment...', { status: 403, headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } });
    }) as typeof fetch;
    const result = await downloadPortraits({ pages, client: fake.client, fetch: fetchFn, outDir: out, config: enabled, retryBackoffMs: 0, log: quiet });
    assert.equal(result.ready, 0);
    assert.equal(result.failed, 6);
    assert.equal(result.blocked, true);
    assert.ok(asked.size <= 4, `${asked.size} pictures tried before giving up`);
  });

  test('an intermittent 403 from the image host is retried; a persistent failure only counts as failed', async () => {
    const out = join(dir, 'retry');
    const fake = fakeClient({ Flaky: 'Flaky.png', Blocked: 'Blocked.png' }, { 'Flaky.png': thumb('flaky.png'), 'Blocked.png': thumb('blocked.png') });
    const attempts = new Map<string, number>();
    const fetchFn = (async (input: string | URL | Request) => {
      const url = String(input);
      const count = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, count);
      if (url.includes('blocked') || count < 3) return new Response('Just a moment...', { status: 403, headers: { 'content-type': 'text/html' } });
      return new Response('png', { status: 200, headers: { 'content-type': 'image/png' } });
    }) as typeof fetch;
    const result = await downloadPortraits({ pages: ['Flaky', 'Blocked'], client: fake.client, fetch: fetchFn, outDir: out, config: enabled, retryBackoffMs: 0, log: quiet });
    assert.equal(attempts.get('https://static.wikia.nocookie.net/t/flaky.png'), 3);
    assert.equal(result.ready, 1);
    assert.equal(result.failed, 1);
    assert.deepEqual(Object.keys((await readManifest(out)).players), ['Flaky']);
  });

  test('a Leaguepedia failure is reported to the caller and leaves the previous manifest untouched', async () => {
    const out = join(dir, 'failure');
    const ok = fakeClient({ A: 'A.png' }, { 'A.png': thumb('a.png') });
    await downloadPortraits({ pages: ['A'], client: ok.client, fetch: fakeFetch().fn, outDir: out, config: enabled, log: quiet });
    const before = await readFile(join(out, 'manifest.json'), 'utf8');
    const broken = {
      async cargoQuery(): Promise<CargoRow[]> {
        throw new Error('Leaguepedia is down');
      },
      async imageThumbnails(): Promise<Map<string, ImageThumbnail>> {
        return new Map();
      },
    };
    await assert.rejects(downloadPortraits({ pages: ['A'], client: broken, fetch: fakeFetch().fn, outDir: out, config: enabled, log: quiet }), /Leaguepedia is down/);
    assert.equal(await readFile(join(out, 'manifest.json'), 'utf8'), before);
  });
});

describe('portrait framing (eye line and head size, measured at build)', () => {
  /** A 64×64 alpha mask of a bust: the head (rows `top`…27, 20 wide), the neck (28…31, 12 wide), the shoulders. */
  function bust(top = 6, dx = 0): Uint8Array {
    const size = 64;
    const mask = new Uint8Array(size * size);
    for (let y = top; y < size; y += 1) {
      const width = y < 28 ? 20 : y < 32 ? 12 : 56;
      const left = Math.floor((size - width) / 2) + (y < 32 ? dx : 0);
      mask.fill(255, y * size + left, y * size + left + width);
    }
    return mask;
  }

  test('each downloaded portrait gets its eye line, head width and head top in the manifest', async () => {
    const out = join(dir, 'framed');
    const { client } = fakeClient({ Caps: 'Caps.png', Upset: 'Upset.png', Flat: 'Flat.png' }, { 'Caps.png': thumb('Caps.png'), 'Upset.png': thumb('Upset.png'), 'Flat.png': thumb('Flat.png') });
    const read: { file: string; size: number }[] = [];
    const masks = new Map<string, Uint8Array | null>();
    const result = await downloadPortraits({
      pages: ['Caps', 'Upset', 'Flat'],
      client,
      fetch: fakeFetch().fn,
      outDir: out,
      config: enabled,
      log: quiet,
      readAlpha: async (file, size) => {
        read.push({ file, size });
        const manifest = await readManifest(out);
        const page = Object.keys(manifest.players).find((key) => file.endsWith(manifest.players[key]!.file));
        if (!masks.has(page!)) masks.set(page!, page === 'Caps' ? bust() : page === 'Upset' ? bust(6, 8) : page === 'Flat' ? new Uint8Array(size * size).fill(255) : null);
        return masks.get(page!)!;
      },
    });
    const { players } = await readManifest(out);
    const frame = players['Caps']!.frame ?? assert.fail('Caps is framed');
    // 400×500: the chin at row 28.5 of 64, the head 20 of 64 wide, the eyes 0.42 head widths above the chin.
    assert.ok(Math.abs(frame.eye - (222.66 - 0.42 * 125) / 500) < 0.002, `eye ${frame.eye}`);
    assert.ok(Math.abs(frame.head - 0.3125) < 0.002, `head ${frame.head}`);
    assert.ok(Math.abs(frame.top - 6 / 64) < 0.002, `top ${frame.top}`);
    assert.ok(Math.abs((frame.cx ?? NaN) - 0.5) < 0.01, `a centred head: cx ${frame.cx}`);
    const shifted = players['Upset']!.frame ?? assert.fail('Upset is framed');
    assert.ok(Math.abs((shifted.cx ?? NaN) - (0.5 + 8 / 64)) < 0.01, `a head off to the right: cx ${shifted.cx}`);
    assert.equal(players['Flat']!.frame, undefined, 'an opaque picture has no bust to measure');
    assert.equal(result.framed, 2);
    assert.ok(read.every(({ file, size }) => file.startsWith(out) && size === 64));
    assert.deepEqual(parsePortraitManifest(await readManifest(out)).get('Caps')?.frame, frame, 'the app reads the frame back');
  });

  test('a portrait kept from an earlier run keeps its frame, even when this build cannot measure faces', async () => {
    const out = join(dir, 'kept-frame');
    const { client } = fakeClient({ Caps: 'Caps.png' }, { 'Caps.png': thumb('Caps.png') });
    await downloadPortraits({ pages: ['Caps'], client, fetch: fakeFetch().fn, outDir: out, config: enabled, log: quiet, readAlpha: async () => bust() });
    const frame = (await readManifest(out)).players['Caps']!.frame ?? assert.fail('measured on the first run');
    // A build without a mask reader, then one whose reader reads nothing (no ImageMagick on the machine).
    await downloadPortraits({ pages: ['Caps'], client, fetch: fakeFetch().fn, outDir: out, config: enabled, log: quiet });
    assert.deepEqual((await readManifest(out)).players['Caps']!.frame, frame, 'kept without a reader');
    const unread = await downloadPortraits({ pages: ['Caps'], client, fetch: fakeFetch().fn, outDir: out, config: enabled, log: quiet, readAlpha: async () => null });
    assert.deepEqual((await readManifest(out)).players['Caps']!.frame, frame, 'kept when nothing can be read');
    assert.equal(unread.framed, 1);
  });

  test('without a mask reader, with the kill switch off or for a withheld page, nothing is measured', async () => {
    const { client } = fakeClient({ Caps: 'Caps.png' }, { 'Caps.png': thumb('Caps.png') });
    const out = join(dir, 'unframed');
    const plain = await downloadPortraits({ pages: ['Caps'], client, fetch: fakeFetch().fn, outDir: out, config: enabled, log: quiet });
    assert.equal(plain.framed, 0);
    assert.equal((await readManifest(out)).players['Caps']!.frame, undefined);
    let calls = 0;
    const readAlpha = async () => {
      calls += 1;
      return null;
    };
    await downloadPortraits({ pages: ['Caps'], client, fetch: fakeFetch().fn, outDir: join(dir, 'off'), config: { enabled: false, withhold: new Set() }, log: quiet, readAlpha });
    await downloadPortraits({ pages: ['Caps'], client, fetch: fakeFetch().fn, outDir: join(dir, 'held'), config: { enabled: true, withhold: new Set(['Caps']) }, log: quiet, readAlpha });
    assert.equal(calls, 0);
  });

  test('parsePortraitManifest keeps a valid frame and drops a malformed one', () => {
    const entry = { file: '0123456789abcdef.webp', width: 400, height: 400, source: 'x.png' };
    const parsed = parsePortraitManifest({
      players: {
        Good: { ...entry, frame: { eye: 0.31, head: 0.3, top: 0.05 } },
        Centred: { ...entry, frame: { eye: 0.31, head: 0.3, top: 0.05, cx: 0.44 } },
        Bad: { ...entry, frame: { eye: 'high', head: 2, top: -1 } },
      },
    });
    assert.deepEqual(parsed.get('Good')?.frame, { eye: 0.31, head: 0.3, top: 0.05 });
    assert.deepEqual(parsed.get('Centred')?.frame, { eye: 0.31, head: 0.3, top: 0.05, cx: 0.44 });
    assert.ok(parsed.has('Bad'), 'the portrait itself stays');
    assert.equal(parsed.get('Bad')?.frame, undefined);
  });
});
