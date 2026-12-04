/** S3 (ADR 0010): signature champion icons on the lineup builder and results pages. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { signIn, startApp } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');
const VERSION = '16.99.1';

let testDb: TestDb;
let seed: Seed;
let dir: string;
let withArt: FastifyInstance;
let withoutArt: FastifyInstance;
const clock: Clock = { now: WEEK2_OPEN };
let counter = 0;

/** A member with a saved week-2 lineup: Mid has a known champion, Jungle an unknown one, Top no games, Coach a team. */
async function memberWithLineup(app: FastifyInstance): Promise<Browser> {
  const browser = await signIn(app, `art-user-${counter++}`);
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

const images = (html: string) => [...html.matchAll(/<img\b[^>]*class="card-art"[^>]*>/g)].map((m) => m[0]);
const glyphs = (html: string) => [...html.matchAll(/<span class="card-art card-art-glyph"[^>]*>([^<]*)<\/span>/g)];
const weekPath = () => `/c/lec/weeks/${seed.week2.tournamentId}/${encodeURIComponent(seed.week2.weekLabel)}`;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  await testDb.sql`
    update player_game_stats set champion = 'Ahri' where player_id = ${seed.player('Alpha', 'Mid')}`;
  dir = await mkdtemp(join(tmpdir(), 'champion-art-'));
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      version: VERSION,
      generatedAt: '2026-12-04T00:00:00.000Z',
      champions: { Ahri: { id: 'Ahri', file: 'Ahri.png' } },
    }),
  );
  withArt = await startApp(testDb.sql, clock, { championsDir: dir });
  withoutArt = await startApp(testDb.sql, clock, { championsDir: join(dir, 'missing') });
});

after(async () => {
  await withArt?.close();
  await withoutArt?.close();
  await rm(dir, { recursive: true, force: true });
  await testDb?.cleanup();
});

describe('champion art on cards (S3)', () => {
  for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
    test(`lineup builder shows the signature champion with ${lang} alt text and a versioned URL`, async () => {
      const browser = await memberWithLineup(withArt);
      const res = await browser.get(`/c/lec/lineup?lang=${lang}`);
      assert.equal(res.statusCode, 200);
      const imgs = images(res.body);
      assert.equal(imgs.length, 1, 'only Mid has a known champion');
      const alt = catalog['art.alt'].replace('{champion}', 'Ahri');
      assert.match(imgs[0]!, new RegExp(`src="/champions/Ahri\\.png\\?v=${VERSION.replaceAll('.', '\\.')}"`));
      assert.ok(imgs[0]!.includes(`alt="${alt}"`), imgs[0]);
      assert.match(imgs[0]!, /width="56"/);
      assert.match(imgs[0]!, /height="56"/);
      assert.match(imgs[0]!, /loading="lazy"/);
      assert.match(imgs[0]!, /decoding="async"/);
    });
  }

  test('slots without a known champion show the role glyph, and the coach slot shows no art', async () => {
    const browser = await memberWithLineup(withArt);
    const res = await browser.get('/c/lec/lineup');
    const marks = glyphs(res.body).map((m) => m[1]);
    // Top (no games), Jungle (unknown champion), ADC and Support (empty) fall back to the glyph; Mid has art.
    // The glyph is the first letter of the visible slot label ("ADC" -> "A"), never the internal role key ("Bot").
    assert.deepEqual(marks, ['T', 'J', 'A', 'S']);
    assert.equal(glyphs(res.body).length + images(res.body).length, 5, 'one mark per player slot, none for the coach');
  });

  test('the results page shows the same art on the slot rows', async () => {
    const browser = await memberWithLineup(withArt);
    const res = await browser.get(`${weekPath()}?lang=es`);
    assert.equal(res.statusCode, 200);
    const imgs = images(res.body);
    assert.equal(imgs.length, 1);
    assert.ok(imgs[0]!.includes(`alt="${es['art.alt'].replace('{champion}', 'Ahri')}"`));
    assert.match(imgs[0]!, /src="\/champions\/Ahri\.png\?v=16\.99\.1"/);
    assert.deepEqual(glyphs(res.body).map((m) => m[1]), ['T', 'J', 'A', 'S']);
  });

  test('a missing manifest means no art anywhere and no crash', async () => {
    const browser = await memberWithLineup(withoutArt);
    for (const url of ['/c/lec/lineup', weekPath()]) {
      const res = await browser.get(url);
      assert.equal(res.statusCode, 200);
      assert.equal(images(res.body).length, 0);
      assert.equal(glyphs(res.body).length, 5);
    }
  });

  test('an invalid manifest means no art and no crash', async () => {
    const bad = await mkdtemp(join(tmpdir(), 'champion-art-bad-'));
    try {
      await writeFile(join(bad, 'manifest.json'), '{not json');
      const app = await startApp(testDb.sql, clock, { championsDir: bad });
      try {
        const browser = await memberWithLineup(app);
        const res = await browser.get('/c/lec/lineup');
        assert.equal(res.statusCode, 200);
        assert.equal(images(res.body).length, 0);
      } finally {
        await app.close();
      }
    } finally {
      await rm(bad, { recursive: true, force: true });
    }
  });
});

describe('static caching and CSP (S3)', () => {
  test('/champions/* is immutable for a year while other static files keep their policy', async (t) => {
    const css = await withArt.inject({ method: 'GET', url: '/css/app.css' });
    assert.equal(css.statusCode, 200);
    assert.equal(css.headers['cache-control'], 'public, max-age=3600');
    if (!existsSync(new URL('../../public/champions/Ahri.png', import.meta.url))) {
      t.skip('public/champions/Ahri.png is a build artifact and is not present');
      return;
    }
    const icon = await withArt.inject({ method: 'GET', url: '/champions/Ahri.png' });
    assert.equal(icon.statusCode, 200);
    assert.equal(icon.headers['cache-control'], 'public, max-age=31536000, immutable');
  });

  test('the CSP image sources are unchanged (no Data Dragon host)', async () => {
    const res = await withArt.inject({ method: 'GET', url: '/about' });
    const csp = String(res.headers['content-security-policy']);
    assert.match(csp, /img-src 'self' data: https:\/\/cdn\.discordapp\.com https:\/\/\*\.googleusercontent\.com;/);
    assert.ok(!csp.includes('ddragon'));
  });
});
