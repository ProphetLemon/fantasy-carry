/** ADR 0015: the build-time download of the LEC and LES logos and the manifest the app reads. No network. */
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { fetchCompetitionLogos } from '../../scripts/fetch-competition-logos.ts';
import { competitionLogoConfig, parseCompetitionLogoManifest } from '../../src/assets/competition-logos.ts';
import type { CompetitionLogoManifest } from '../../src/assets/competition-logos.ts';

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'competition-logos-test-'));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

const exists = (path: string) => access(path).then(() => true, () => false);
const readManifest = async (out: string) => JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as CompetitionLogoManifest;

/** The wiki: `imageinfo` answers for the files it has, and the image host. Records every request. */
function fakeWiki(files: readonly string[] = ['LEC 2023.png', 'LES logo.png', 'LGC 2025 Rising.png']) {
  const lookups: string[][] = [];
  const images: string[] = [];
  const fake = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname === 'lol.fandom.com') {
      const titles = (url.searchParams.get('titles') ?? '').split('|');
      lookups.push(titles);
      const pages = titles.map((title, index) => {
        if (!files.includes(title.slice('File:'.length))) return [String(-index - 1), { title, missing: '' }];
        const name = encodeURIComponent(title.slice('File:'.length));
        return [String(index + 1), { title, imageinfo: [{ thumburl: `https://static.wikia.nocookie.net/t/${name}`, thumbwidth: 384, thumbheight: 100 }] }];
      });
      return new Response(JSON.stringify({ query: { pages: Object.fromEntries(pages) } }), { headers: { 'content-type': 'application/json' } });
    }
    images.push(url.href);
    return new Response(`logo:${url.href}`, { headers: { 'content-type': 'image/png' } });
  }) as typeof fetch;
  return { fetch: fake, lookups, images };
}

const run = (outDir: string, wiki: { fetch: typeof fetch }, env: Record<string, string> = {}) =>
  fetchCompetitionLogos(outDir, { fetch: wiki.fetch, env, log: () => undefined });

describe('competitionLogoConfig (kill switch and withhold list)', () => {
  test('on by default; COMPETITION_LOGOS=off turns them off; COMPETITION_LOGO_WITHHOLD lists competitions in any case', () => {
    assert.equal(competitionLogoConfig({}).enabled, true);
    assert.equal(competitionLogoConfig({ COMPETITION_LOGOS: ' Off ' }).enabled, false);
    assert.equal(competitionLogoConfig({ TEAM_LOGOS: 'off' }).enabled, true, 'the switches are independent');
    assert.deepEqual([...competitionLogoConfig({ COMPETITION_LOGO_WITHHOLD: ' LEC, les ,' }).withhold].sort(), ['lec', 'les']);
  });
});

describe('parseCompetitionLogoManifest', () => {
  test('keeps safe entries by competition slug and drops the rest', () => {
    const entry = { file: '0123456789abcdef.png', width: 384, height: 100, source: 'x.png' };
    const parsed = parseCompetitionLogoManifest({ competitions: { lec: entry, les: { ...entry, file: '../x.png' } } });
    assert.deepEqual([...parsed.entries()], [['lec', entry]]);
    assert.equal(parseCompetitionLogoManifest({ teams: { lec: entry } }).size, 0);
    assert.equal(parseCompetitionLogoManifest(null).size, 0);
  });
});

describe('scripts/fetch-competition-logos', () => {
  test('writes the LEC and LES thumbnails and a manifest by slug; a re-run keeps the files', async () => {
    const out = join(dir, 'ok');
    const wiki = fakeWiki();
    const line = await run(out, wiki);

    assert.match(line, /^Competition logos ready: 3 of 3 competitions \(3 downloaded, 0 kept, 0 failed/);
    assert.deepEqual(wiki.lookups, [['File:LEC 2023.png', 'File:LES logo.png', 'File:LGC 2025 Rising.png']], 'one lookup, no other files');
    const manifest = await readManifest(out);
    assert.equal(manifest.width, 384);
    assert.deepEqual(Object.keys(manifest.competitions), ['lec', 'les', 'lgc']);
    for (const [slug, source] of [['lec', 'LEC 2023.png'], ['les', 'LES logo.png'], ['lgc', 'LGC 2025 Rising.png']] as const) {
      const entry = manifest.competitions[slug]!;
      assert.match(entry.file, /^[0-9a-f]{16}\.png$/);
      assert.deepEqual([entry.width, entry.height, entry.source], [384, 100, source]);
      assert.ok(await exists(join(out, entry.file)), slug);
    }

    const again = fakeWiki();
    assert.match(await run(out, again), /3 of 3 competitions \(0 downloaded, 3 kept/);
    assert.deepEqual(again.images, []);
    assert.deepEqual((await readManifest(out)).competitions, manifest.competitions);
  });

  test('a withheld competition is never requested or listed', async () => {
    const out = join(dir, 'withheld');
    const wiki = fakeWiki();
    assert.match(await run(out, wiki, { COMPETITION_LOGO_WITHHOLD: 'LEC' }), /2 of 2 competitions/);
    assert.deepEqual(wiki.lookups, [['File:LES logo.png', 'File:LGC 2025 Rising.png']]);
    assert.deepEqual(Object.keys((await readManifest(out)).competitions), ['les', 'lgc']);
  });

  test('the kill switch requests nothing and empties the manifest', async () => {
    const out = join(dir, 'off');
    await run(out, fakeWiki());
    const wiki = fakeWiki();
    assert.equal(await run(out, wiki, { COMPETITION_LOGOS: 'off' }), 'Competition logos are switched off (COMPETITION_LOGOS): none downloaded.');
    assert.deepEqual([...wiki.lookups, ...wiki.images], []);
    assert.deepEqual((await readManifest(out)).competitions, {});
  });

  test('a file the wiki does not have is left out: that competition keeps its emblem', async () => {
    const out = join(dir, 'missing');
    assert.match(await run(out, fakeWiki(['LES logo.png'])), /1 of 3 competitions.*2 keep their emblem/);
    assert.deepEqual(Object.keys((await readManifest(out)).competitions), ['les']);
  });

  test('never throws: a wiki failure is one line and the previous manifest stays', async () => {
    const out = join(dir, 'failure');
    await run(out, fakeWiki(['LES logo.png']));
    const broken = { fetch: (async () => new Response('no', { status: 400 })) as typeof fetch };
    assert.match(await run(out, broken), /^Competition logos failed \(competitions keep their emblem\): /);
    assert.deepEqual(Object.keys((await readManifest(out)).competitions), ['les']);
  });
});
