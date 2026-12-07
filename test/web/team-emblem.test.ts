/** M3-V3: a coach card shows our own typographic team emblem (the short name) instead of the clipboard glyph. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { addCardCopies } from '../../src/collection/index.ts';
import { teamEmblem } from '../../src/web/pages/card-views.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import type { Seed } from '../lineups/seed.ts';
import { seedPacks } from '../packs/helpers.ts';
import { pickerOptions, signIn, startApp } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const clock: Clock = { now: new Date('2027-01-10T12:00:00Z') };
let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
let counter = 0;

const EMBLEM = /<span class="emblem emblem-card[^"]*" aria-hidden="true"><span>([^<]*)<\/span><\/span>/;

async function member(): Promise<{ browser: Browser; userId: number }> {
  const name = `emblem${counter++}`;
  const browser = await signIn(app, name);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name} order by id desc limit 1`;
  return { browser, userId: row?.id ?? assert.fail('no user') };
}

/** What each card draws between its body opening and its name: the art box and the team line. */
const artBoxes = (html: string) => html.split('<span class="card-body">').slice(1).map((part) => part.split('<span class="card-name">')[0] ?? '');

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedPacks(testDb.sql);
  await testDb.sql`update teams set short_name = 'MKOI' where id = ${seed.team.Alpha}`;
  app = await startApp(testDb.sql, clock);
});

after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

describe('teamEmblem', () => {
  test('uses the short name, else the initials of the team name (max 4, uppercase)', () => {
    assert.equal(teamEmblem('KC', 'Karmine Corp'), 'KC');
    assert.equal(teamEmblem(null, 'Team Heretics'), 'TH');
    assert.equal(teamEmblem('', 'fnatic'), 'F');
    assert.equal(teamEmblem(null, 'a b c d e'), 'ABCD');
  });
});

describe('coach cards show the team emblem', () => {
  test('lineup coach picker: short name in an aria-hidden emblem, fallback initials, no clipboard in the art box', async () => {
    const { browser } = await member();
    const html = (await browser.get('/c/lec/lineup')).body;
    const options = pickerOptions(html, 'coach') ?? assert.fail('no coach picker');
    const alpha = options.find((option) => option.value === String(seed.team.Alpha)) ?? assert.fail('no Alpha');
    const bravo = options.find((option) => option.value === String(seed.team.Bravo)) ?? assert.fail('no Bravo');
    assert.equal(EMBLEM.exec(alpha.html)?.[1], 'MKOI');
    assert.equal(EMBLEM.exec(bravo.html)?.[1], 'B');
    for (const option of [alpha, bravo]) {
      const body = /<span class="card-body">([\s\S]*?)<span class="card-name">/.exec(option.html)?.[1] ?? '';
      assert.ok(!body.includes('r-co'), body);
      assert.doesNotMatch(body, /<img|style=/);
    }
    assert.match(alpha.html, /<span class="card-name">Alpha<\/span>/, 'the team name stays real text');
  });

  test('collection coaches tab shows the emblem on every coach card; players keep their glyph', async () => {
    const { browser, userId } = await member();
    await addCardCopies(testDb.sql, { userId, competitionSlug: 'lec' }, [{ card: { kind: 'coach', teamId: seed.team.Alpha }, tier: 'green' }]);
    const coaches = (await browser.get('/c/lec/cards?show=coaches')).body;
    assert.equal(coaches.match(/class="emblem emblem-card[ "]/g)?.length, coaches.match(/<span class="card t\d card-coach/g)?.length);
    assert.ok((coaches.match(/<span class="card t\d card-coach/g)?.length ?? 0) >= 3);
    assert.ok(coaches.includes('<span>MKOI</span>'));
    for (const box of artBoxes(coaches)) assert.ok(!box.includes('r-co'), box);
    const players = (await browser.get('/c/lec/cards')).body;
    // The markup of an emblem, not the bare word: the header names the signed-in user (here "emblem1").
    assert.doesNotMatch(players, /class="emblem/);
    assert.ok(players.includes('<use href="#r-mid">') || players.includes('card-art'));
  });
});
