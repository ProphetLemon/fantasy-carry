/** ADR 0014: the build-time download of team logos and the manifest the app reads. No network. */
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { TEAM_LOGO_WIDTH, downloadTeamLogos, parseTeamLogoManifest, teamLogoConfig } from '../../src/assets/team-logos.ts';
import type { TeamLogoManifest } from '../../src/assets/team-logos.ts';
import type { CargoQuery, CargoRow, ImageThumbnail } from '../../src/leaguepedia/client.ts';

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'team-logos-test-'));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

const exists = (path: string) => access(path).then(() => true, () => false);
const readManifest = async (out: string) => JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as TeamLogoManifest;
const enabled = { enabled: true, withhold: new Set<string>() };
const quiet = () => undefined;
const thumb = (name: string): ImageThumbnail => ({ url: `https://static.wikia.nocookie.net/t/${name}`, width: 256, height: 256 });

function fakeClient(images: Record<string, string>, thumbs: Record<string, ImageThumbnail>, pages: Record<string, string> = {}) {
  const queries: CargoQuery[] = [];
  const thumbRequests: { files: readonly string[]; width: number }[] = [];
  return {
    queries,
    thumbRequests,
    client: {
      async cargoQuery(query: CargoQuery): Promise<CargoRow[]> {
        queries.push(query);
        return Object.entries(images)
          .filter(([name]) => query.where?.includes(`"${name}"`) || (pages[name] !== undefined && query.where?.includes(`"${pages[name]}"`)))
          .map(([name, image]) => ({ Name: name, Image: image, OverviewPage: pages[name] ?? '' }));
      },
      async imageThumbnails(files: readonly string[], width: number) {
        thumbRequests.push({ files, width });
        return new Map(files.flatMap((file) => (thumbs[file] ? [[file, thumbs[file]] as const] : [])));
      },
    },
  };
}

const imageFetch = (async (input: string | URL | Request) =>
  new Response(`logo:${String(input)}`, { status: 200, headers: { 'content-type': 'image/png' } })) as typeof fetch;

describe('teamLogoConfig (kill switch and withhold list)', () => {
  test('on by default; TEAM_LOGOS=off turns them off; TEAM_LOGO_WITHHOLD is a comma-separated list of team names', () => {
    assert.equal(teamLogoConfig({}).enabled, true);
    assert.equal(teamLogoConfig({ TEAM_LOGOS: ' Off ' }).enabled, false);
    assert.equal(teamLogoConfig({ PLAYER_PORTRAITS: 'off' }).enabled, true, 'the two switches are independent');
    assert.deepEqual([...teamLogoConfig({ TEAM_LOGO_WITHHOLD: 'G2 Esports, Fnatic ,' }).withhold].sort(), ['Fnatic', 'G2 Esports']);
  });
});

describe('parseTeamLogoManifest', () => {
  test('keeps safe entries by team name and drops the rest', () => {
    const entry = { file: '0123456789abcdef.png', width: 256, height: 256, source: 'x.png' };
    const parsed = parseTeamLogoManifest({ teams: { Good: entry, Bad: { ...entry, file: '../x.png' } } });
    assert.deepEqual([...parsed.entries()], [['Good', entry]]);
    assert.equal(parseTeamLogoManifest({ players: { Good: entry } }).size, 0);
    assert.equal(parseTeamLogoManifest(null).size, 0);
  });
});

describe('downloadTeamLogos', () => {
  test('reads Teams.Image by team name and writes content-hashed files with a manifest', async () => {
    const out = join(dir, 'ok');
    const { client, queries, thumbRequests } = fakeClient(
      { 'G2 Esports': 'G2 Esportslogo profile.png', 'No Image': '' },
      { 'G2 Esportslogo profile.png': thumb('g2.png') },
    );
    const result = await downloadTeamLogos({ teams: ['G2 Esports', 'No Image', 'Unknown'], client, fetch: imageFetch, outDir: out, config: enabled, log: quiet });

    assert.equal(result.total, 3);
    assert.equal(result.ready, 1);
    assert.match(queries[0]!.tables, /^Teams=/);
    assert.match(queries[0]!.fields, /Image/);
    assert.ok(queries[0]!.where?.includes('"G2 Esports"'));
    assert.deepEqual(thumbRequests.map((r) => r.width), [TEAM_LOGO_WIDTH]);
    assert.equal(TEAM_LOGO_WIDTH, 256);

    const manifest = await readManifest(out);
    assert.deepEqual(Object.keys(manifest.teams), ['G2 Esports']);
    const g2 = manifest.teams['G2 Esports']!;
    assert.match(g2.file, /^[0-9a-f]{16}\.png$/);
    assert.deepEqual({ width: g2.width, height: g2.height, source: g2.source }, { width: 256, height: 256, source: 'G2 Esportslogo profile.png' });
    assert.ok(await exists(join(out, g2.file)));
  });

  test('a square icon is preferred to the wide profile wordmark when the wiki has one, in the same lookup', async () => {
    const out = join(dir, 'square');
    const wide: ImageThumbnail = { url: 'https://static.wikia.nocookie.net/t/wide.png', width: 256, height: 37 };
    const { client, thumbRequests } = fakeClient(
      { 'G2 Esports': 'G2 Esportslogo profile.png', Fnatic: 'Fnaticlogo profile.png', 'Movistar KOI': 'Movistar KOIlogo square.png' },
      {
        'G2 Esportslogo profile.png': wide,
        'G2 Esportslogo square.png': thumb('g2-square.png'),
        'Fnaticlogo profile.png': wide,
        'Movistar KOIlogo square.png': thumb('koi.png'),
      },
    );
    const result = await downloadTeamLogos({ teams: ['G2 Esports', 'Fnatic', 'Movistar KOI'], client, fetch: imageFetch, outDir: out, config: enabled, log: quiet });
    assert.equal(result.ready, 3);
    assert.equal(thumbRequests.length, 1, 'one lookup for every candidate');
    assert.deepEqual([...thumbRequests[0]!.files].sort(), ['Fnaticlogo profile.png', 'Fnaticlogo square.png', 'G2 Esportslogo profile.png', 'G2 Esportslogo square.png', 'Movistar KOIlogo square.png']);
    const manifest = await readManifest(out);
    assert.equal(manifest.teams['G2 Esports']!.source, 'G2 Esportslogo square.png');
    assert.deepEqual([manifest.teams['G2 Esports']!.width, manifest.teams['G2 Esports']!.height], [256, 256]);
    assert.equal(manifest.teams['Fnatic']!.source, 'Fnaticlogo profile.png', 'no square icon: the wordmark stays');
    assert.equal(manifest.teams['Movistar KOI']!.source, 'Movistar KOIlogo square.png');

    // A second run downloads nothing: the preferred icon is kept without a lookup, the fallback after one.
    const again = fakeClient(
      { 'G2 Esports': 'G2 Esportslogo profile.png', Fnatic: 'Fnaticlogo profile.png' },
      { 'G2 Esportslogo profile.png': wide, 'G2 Esportslogo square.png': thumb('g2-square.png'), 'Fnaticlogo profile.png': wide },
    );
    const rerun = await downloadTeamLogos({ teams: ['G2 Esports', 'Fnatic'], client: again.client, fetch: imageFetch, outDir: out, config: enabled, log: quiet });
    assert.equal(rerun.downloaded, 0);
    assert.equal(rerun.kept, 2);
    assert.deepEqual(again.thumbRequests.flatMap((r) => [...r.files]).sort(), ['Fnaticlogo profile.png', 'Fnaticlogo square.png']);
  });

  test('a team named by its Leaguepedia page finds the logo of the Teams row whose OverviewPage matches', async () => {
    // Veni Vidi Vici: our roster calls it "Veni Vidi Vici (Spanish Team)" (the page) while Teams.Name is
    // "Veni Vidi Vici"; looking up only by Name missed its logo in the 2026-12-19 bundle audit.
    const out = join(dir, 'page');
    const file = 'Veni Vidi Vici (Spanish Team)logo square.png';
    const { client } = fakeClient({ 'Veni Vidi Vici': file }, { [file]: thumb('vvv.png') }, { 'Veni Vidi Vici': 'Veni Vidi Vici (Spanish Team)' });
    const result = await downloadTeamLogos({ teams: ['Veni Vidi Vici (Spanish Team)'], client, fetch: imageFetch, outDir: out, config: enabled, log: quiet });
    assert.equal(result.ready, 1);
    const manifest = await readManifest(out);
    assert.equal(manifest.teams['Veni Vidi Vici (Spanish Team)']!.source, file);
  });

  test('two teams that share one logo file both get it', async () => {
    const out = join(dir, 'shared');
    const { client, thumbRequests } = fakeClient({ GIANTX: 'GX.png', 'GIANTX iTero': 'GX.png' }, { 'GX.png': thumb('gx.png') });
    await downloadTeamLogos({ teams: ['GIANTX', 'GIANTX iTero'], client, fetch: imageFetch, outDir: out, config: enabled, log: quiet });
    assert.deepEqual(Object.keys((await readManifest(out)).teams).sort(), ['GIANTX', 'GIANTX iTero']);
    assert.deepEqual(thumbRequests[0]!.files, ['GX.png']);
  });

  test('withheld teams are never requested or listed; the kill switch requests nothing', async () => {
    const out = join(dir, 'withheld');
    const fake = fakeClient({ Fnatic: 'F.png', G2: 'G.png' }, { 'F.png': thumb('f.png'), 'G.png': thumb('g.png') });
    await downloadTeamLogos({ teams: ['Fnatic', 'G2'], client: fake.client, fetch: imageFetch, outDir: out, config: { enabled: true, withhold: new Set(['Fnatic']) }, log: quiet });
    assert.deepEqual(Object.keys((await readManifest(out)).teams), ['G2']);
    assert.ok(!fake.queries.some((query) => query.where?.includes('"Fnatic"')));

    const off = fakeClient({ G2: 'G.png' }, { 'G.png': thumb('g.png') });
    await downloadTeamLogos({ teams: ['G2'], client: off.client, fetch: imageFetch, outDir: join(dir, 'off'), config: { enabled: false, withhold: new Set() }, log: quiet });
    assert.deepEqual(off.queries, []);
    assert.deepEqual((await readManifest(join(dir, 'off'))).teams, {});
  });
});
