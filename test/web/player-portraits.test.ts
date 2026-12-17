/**
 * ADR 0013: player cards show the player's Leaguepedia portrait when there is one, it is not withheld and portraits are
 * switched on; otherwise the champion art of ADR 0010/0012. Coach cards keep the team crest unless the head coach has
 * a portrait (ADR 0013 amendment; see coach-portrait.test.ts). The credit and the removal
 * sentence are on the pages. No network: the portraits folder is a temporary one.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { parsePortraitManifest } from '../../src/assets/portraits.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { pickerOptions, signIn, startApp } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');
const VERSION = '16.99.1';
const clock: Clock = { now: WEEK2_OPEN };
const FILES = { 'Charlie Top': '1111111111111111.png', 'Alpha Mid': '2222222222222222.jpg', 'Alpha Jungle': '3333333333333333.webp' };
const SIZE = { 'Charlie Top': [400, 512], 'Alpha Mid': [400, 468], 'Alpha Jungle': [400, 530] } as const;

let testDb: TestDb;
let seed: Seed;
let root: string;
let champions: string;
let portraitsDir: string;
const apps: FastifyInstance[] = [];
let counter = 0;

const enabled = { enabled: true, withhold: new Set<string>() };
const app = async (options: Parameters<typeof startApp>[2]) => {
  const started = await startApp(testDb.sql, clock, { championsDir: champions, ...options });
  apps.push(started);
  return started;
};

/** Top: portrait and no champion; Jungle: portrait (withholdable) and Ahri; Mid: portrait and Ahri; the coach is a team. */
async function memberWithLineup(server: FastifyInstance): Promise<Browser> {
  const browser = await signIn(server, `portrait-user-${counter++}`);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  const res = await browser.post('/c/lec/lineup', {
    tournamentId: String(seed.week2.tournamentId),
    weekLabel: seed.week2.weekLabel,
    Top: String(seed.player('Charlie', 'Top')),
    Jungle: String(seed.player('Alpha', 'Jungle')),
    Mid: String(seed.player('Alpha', 'Mid')),
    Bot: '',
    Support: '',
    coach: String(seed.team.Alpha),
  });
  assert.equal(res.statusCode, 200, res.body);
  return browser;
}

const imgs = (html: string) => [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
const portraitImgs = (html: string) => imgs(html).filter((tag) => tag.includes('/players/'));
const championImgs = (html: string) => imgs(html).filter((tag) => tag.includes('/champions/'));
const chosen = (html: string) =>
  ['Top', 'Jungle', 'Mid', 'Bot', 'Support', 'coach'].map(
    (name) => pickerOptions(html, name)?.find((option) => option.selected)?.html ?? assert.fail(`no chosen ${name}`),
  );
const weekPath = () => `/c/lec/weeks/${seed.week2.tournamentId}/${encodeURIComponent(seed.week2.weekLabel)}`;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  await testDb.sql`
    update player_game_stats set champion = 'Ahri'
    where player_id in (${seed.player('Alpha', 'Mid')}, ${seed.player('Alpha', 'Jungle')})`;
  root = await mkdtemp(join(tmpdir(), 'player-portraits-'));
  champions = join(root, 'champions');
  await mkdir(champions);
  await writeFile(
    join(champions, 'manifest.json'),
    JSON.stringify({ version: VERSION, generatedAt: '2026-12-07T00:00:00.000Z', champions: { Ahri: { id: 'Ahri', file: 'Ahri.png' } } }),
  );
  portraitsDir = join(root, 'players');
  await mkdir(portraitsDir);
  for (const file of Object.values(FILES)) await writeFile(join(portraitsDir, file), 'x');
  await writeFile(
    join(portraitsDir, 'manifest.json'),
    JSON.stringify({
      generatedAt: '2026-12-07T00:00:00.000Z',
      width: 400,
      players: Object.fromEntries(
        Object.entries(FILES).map(([page, file]) => [page, { file, width: SIZE[page as keyof typeof SIZE][0], height: SIZE[page as keyof typeof SIZE][1], source: `${page}.png` }]),
      ),
    }),
  );
});

after(async () => {
  for (const server of apps) await server.close();
  await rm(root, { recursive: true, force: true });
  await testDb?.cleanup();
});

describe('portrait on cards', () => {
  for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
    test(`a player with a portrait shows it, with the player's name as alt text (${lang})`, async () => {
      const server = await app({ portraitsDir, portraits: enabled });
      const browser = await memberWithLineup(server);
      const html = (await browser.get(`/c/lec/lineup?lang=${lang}`)).body;
      const [top, jungle, mid, , , coach] = chosen(html);

      const [topImg] = portraitImgs(top!);
      assert.ok(topImg, 'Top has a portrait even without champion art');
      assert.match(topImg, new RegExp(`src="/players/${FILES['Charlie Top']}"`));
      assert.ok(topImg.includes('alt="Charlie Top"'), topImg);
      assert.match(topImg, /width="400"/);
      assert.match(topImg, /height="512"/);
      assert.match(topImg, /loading="lazy"/);
      assert.match(topImg, /decoding="async"/);
      assert.match(topImg, /class="card-art card-art-portrait"/, 'the hook for the face crop');

      assert.equal(portraitImgs(mid!).length, 1);
      assert.equal(championImgs(mid!).length, 0, 'the portrait replaces the champion art, icon and splash');
      assert.equal(portraitImgs(jungle!).length, 1);
      assert.equal(imgs(coach!).length, 0, 'the coach card keeps its crest');
      assert.match(coach!, /class="emblem emblem-card/);
      assert.ok(catalog['art.alt'].length > 0);
    });
  }

  test('the results page rows use the portrait too', async () => {
    const server = await app({ portraitsDir, portraits: enabled });
    const browser = await memberWithLineup(server);
    const html = (await browser.get(weekPath())).body;
    assert.deepEqual(
      portraitImgs(html).map((tag) => /src="([^"]+)"/.exec(tag)?.[1]),
      [`/players/${FILES['Charlie Top']}`, `/players/${FILES['Alpha Jungle']}`, `/players/${FILES['Alpha Mid']}`],
    );
    assert.equal(championImgs(html).length, 0);
  });

  test('a withheld player falls back to champion art, the others keep their portrait', async () => {
    const server = await app({ portraitsDir, portraits: { enabled: true, withhold: new Set(['Alpha Jungle']) } });
    const browser = await memberWithLineup(server);
    const [top, jungle, mid] = chosen((await browser.get('/c/lec/lineup')).body);
    assert.equal(portraitImgs(top!).length, 1);
    assert.equal(portraitImgs(mid!).length, 1);
    assert.equal(portraitImgs(jungle!).length, 0);
    assert.ok(championImgs(jungle!).length > 0, 'Jungle shows the Ahri art');
    const results = (await browser.get(weekPath())).body;
    assert.ok(!results.includes(FILES['Alpha Jungle']), 'the withheld file is not linked anywhere');
  });

  test('with PLAYER_PORTRAITS off there is no portrait anywhere and every card has its champion art or glyph', async () => {
    const server = await app({ portraitsDir, portraits: { enabled: false, withhold: new Set() } });
    const browser = await memberWithLineup(server);
    for (const url of ['/c/lec/lineup', weekPath(), '/c/lec/cards']) {
      const res = await browser.get(url);
      assert.equal(res.statusCode, 200, url);
      assert.equal(portraitImgs(res.body).length, 0, url);
      assert.ok(!res.body.includes('/players/'), url);
    }
    const [top, jungle, mid] = chosen((await browser.get('/c/lec/lineup')).body);
    assert.equal(championImgs(top!).length, 0, 'Top has no champion: role glyph');
    assert.ok(championImgs(jungle!).length > 0);
    assert.ok(championImgs(mid!).length > 0);
  });

  test('a missing or invalid portraits folder behaves like no portraits and does not crash', async () => {
    const bad = join(root, 'bad');
    await mkdir(bad);
    await writeFile(join(bad, 'manifest.json'), '{not json');
    for (const dir of [join(root, 'absent'), bad]) {
      const server = await app({ portraitsDir: dir, portraits: enabled });
      const browser = await memberWithLineup(server);
      const res = await browser.get('/c/lec/lineup');
      assert.equal(res.statusCode, 200);
      assert.equal(portraitImgs(res.body).length, 0);
      assert.ok(championImgs(chosen(res.body)[2]!).length > 0);
    }
  });

  test('a manifest entry whose file is missing or unsafe is ignored', async () => {
    const dir = join(root, 'half');
    await mkdir(dir);
    await writeFile(join(dir, FILES['Alpha Mid']), 'x');
    const entry = (file: string) => ({ file, width: 400, height: 500, source: 'x.png' });
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({ players: { 'Alpha Mid': entry(FILES['Alpha Mid']), 'Charlie Top': entry(FILES['Charlie Top']), 'Alpha Jungle': entry('../../etc/passwd') } }),
    );
    const server = await app({ portraitsDir: dir, portraits: enabled });
    const browser = await memberWithLineup(server);
    const [top, jungle, mid] = chosen((await browser.get('/c/lec/lineup')).body);
    assert.equal(portraitImgs(mid!).length, 1);
    assert.equal(portraitImgs(top!).length, 0, 'file not on disk');
    assert.equal(portraitImgs(jungle!).length, 0, 'unsafe name');
  });

  test('without options the kill switch and the withhold list come from the environment', async () => {
    const previous = { off: process.env['PLAYER_PORTRAITS'], withhold: process.env['PORTRAIT_WITHHOLD'] };
    try {
      process.env['PLAYER_PORTRAITS'] = 'off';
      const off = await app({ portraitsDir });
      assert.equal(portraitImgs(chosen((await (await memberWithLineup(off)).get('/c/lec/lineup')).body).join('')).length, 0);

      delete process.env['PLAYER_PORTRAITS'];
      process.env['PORTRAIT_WITHHOLD'] = 'Charlie Top, Alpha Mid';
      const withheld = await app({ portraitsDir });
      const [top, jungle, mid] = chosen((await (await memberWithLineup(withheld)).get('/c/lec/lineup')).body);
      assert.deepEqual([top, jungle, mid].map((card) => portraitImgs(card!).length), [0, 1, 0]);
    } finally {
      for (const [name, value] of [['PLAYER_PORTRAITS', previous.off], ['PORTRAIT_WITHHOLD', previous.withhold]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});

describe('credit and removal requests', () => {
  test('the footer credits the photos in English and Spanish', async () => {
    const server = await app({ portraitsDir, portraits: enabled });
    assert.equal(en['footer.portraitCredit'], 'Player and head coach photos via Leaguepedia; rights belong to their owners.');
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const res = await server.inject({ method: 'GET', url: `/about?lang=${lang}` });
      assert.equal(res.statusCode, 200);
      assert.ok(res.body.includes(catalog['footer.portraitCredit']), lang);
      assert.match(res.body, /<footer[\s\S]*Leaguepedia[\s\S]*<\/footer>/);
    }
    assert.notEqual(es['footer.portraitCredit'], en['footer.portraitCredit']);
  });

  test('with the photos switched off the footer does not credit them', async () => {
    const server = await app({ portraitsDir, portraits: { enabled: false, withhold: new Set() } });
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const res = await server.inject({ method: 'GET', url: `/about?lang=${lang}` });
      assert.equal(res.statusCode, 200);
      const footer = /<footer[\s\S]*<\/footer>/.exec(res.body)?.[0] ?? '';
      assert.ok(footer.includes('Leaguepedia'), `${lang}: the data credit stays`);
      assert.ok(!footer.includes(catalog['footer.portraitCredit']), lang);
    }
  });

  test('the privacy policy tells professional players how to ask for their photo to be removed', async () => {
    const server = await app({ portraitsDir, portraits: enabled });
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const res = await server.inject({ method: 'GET', url: `/privacy?lang=${lang}` });
      assert.equal(res.statusCode, 200);
      assert.ok(res.body.includes(catalog['privacy.portraits']), lang);
    }
    assert.match(en['privacy.portraits'], /professional players/i);
    assert.match(en['privacy.portraits'], /remov/i);
    assert.match(en['privacy.portraits'], /contact/i);
  });
});

describe('static files', () => {
  test('/players/* is immutable for a year (content-hashed names)', async (t) => {
    const manifestPath = new URL('../../public/players/manifest.json', import.meta.url);
    const first = existsSync(manifestPath) ? [...parsePortraitManifest(JSON.parse(readFileSync(manifestPath, 'utf8'))).values()][0] : undefined;
    if (first === undefined) {
      t.skip('public/players is a build artifact and is not present');
      return;
    }
    const server = await app({ portraitsDir, portraits: enabled });
    const res = await server.inject({ method: 'GET', url: `/players/${first.file}` });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['cache-control'], 'public, max-age=31536000, immutable');
  });

  test('the CSP image sources are unchanged (portraits are served from our own origin)', async () => {
    const server = await app({ portraitsDir, portraits: enabled });
    const res = await server.inject({ method: 'GET', url: '/about' });
    assert.match(String(res.headers['content-security-policy']), /img-src 'self' data: https:\/\/cdn\.discordapp\.com https:\/\/\*\.googleusercontent\.com;/);
  });
});
