/**
 * ADR 0013 as amended (2026-12-17): a coach card shows the head coach's Leaguepedia portrait when there is one in the
 * portraits source (same safeguards: kill switch and withhold list); with a staff subtitle, no head coach or no
 * portrait it keeps the team logo/emblem. The roster query behind the download includes Coach roles. No network:
 * the portraits folder is a temporary one.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { addCardCopies } from '../../src/collection/index.ts';
import { rosterPages } from '../../scripts/fetch-player-portraits.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { addRosterCoaches, setHeadCoachEvents } from '../game/staff/staff-seed.ts';
import { seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { pickerOptions, signIn, startApp } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

/** Week 2 (lock 2027-01-24) is the current one and still open; Mithy is Alpha's head coach until 2027-01-26. */
const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');
const clock: Clock = { now: WEEK2_OPEN };
const MITHY = '6666666666666666.png';
const KAMIKAZE = '7777777777777777.png';

let testDb: TestDb;
let seed: Seed;
let root: string;
let portraitsDir: string;
const apps: FastifyInstance[] = [];
let counter = 0;

const enabled = { enabled: true, withhold: new Set<string>() };
const app = async (options: Parameters<typeof startApp>[2]) => {
  const started = await startApp(testDb.sql, clock, { portraitsDir, ...options });
  apps.push(started);
  return started;
};

/** A member with a draft lineup for week 2 whose only card is the coach slot of `team`. */
async function coachMember(server: FastifyInstance, team: 'Alpha' | 'Bravo' | 'Charlie'): Promise<Browser> {
  const browser = await signIn(server, `coach-portrait-user-${counter++}`);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  const res = await browser.post('/c/lec/lineup', {
    tournamentId: String(seed.week2.tournamentId),
    weekLabel: seed.week2.weekLabel,
    Top: '',
    Jungle: '',
    Mid: '',
    Bot: '',
    Support: '',
    coach: String(seed.team[team]),
  });
  assert.equal(res.statusCode, 200, res.body);
  return browser;
}

const chosenCoach = (html: string) =>
  pickerOptions(html, 'coach')?.find((option) => option.selected)?.html ?? assert.fail('no coach card is chosen');
const weekPath = () => `/c/lec/weeks/${seed.week2.tournamentId}/${encodeURIComponent(seed.week2.weekLabel)}`;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  // Alpha: head coach Mithy and the roster agrees. Bravo: the events say Nukeduck, the roster lists staff.
  // Charlie: no coaches in the roster at all.
  await addRosterCoaches(testDb.sql, seed, 'Alpha', ['Pad', 'Mithy', 'Duffman']);
  await setHeadCoachEvents(testDb.sql, seed, 'Alpha', [
    { name: 'Mithy', direction: 'join', date: '2027-01-10' },
    { name: 'Mithy', direction: 'leave', date: '2027-01-26' },
  ]);
  await addRosterCoaches(testDb.sql, seed, 'Bravo', ['Lopon', 'Kamikaze']);
  await setHeadCoachEvents(testDb.sql, seed, 'Bravo', [{ name: 'Nukeduck', direction: 'join', date: '2026-05-11' }]);
  root = await mkdtemp(join(tmpdir(), 'coach-portrait-'));
  portraitsDir = join(root, 'players');
  await mkdir(portraitsDir);
  for (const file of [MITHY, KAMIKAZE]) await writeFile(join(portraitsDir, file), 'x');
  // Kamikaze also has a portrait: only the head coach's may be shown, never a staff member's.
  await writeFile(
    join(portraitsDir, 'manifest.json'),
    JSON.stringify({
      generatedAt: '2026-12-17T00:00:00.000Z',
      width: 400,
      players: {
        'Coach Mithy': { file: MITHY, width: 400, height: 468, source: 'Coach Mithy.png' },
        'Coach Kamikaze': { file: KAMIKAZE, width: 400, height: 468, source: 'Coach Kamikaze.png' },
      },
    }),
  );
});

after(async () => {
  for (const server of apps) await server.close();
  await testDb?.cleanup();
});

describe('head coach portrait on the coach card (ADR 0013 amendment)', () => {
  test('the lineup picker coach card shows the head coach portrait with their name as alt', async () => {
    const server = await app({ portraits: enabled });
    const browser = await coachMember(server, 'Alpha');
    const html = (await browser.get('/c/lec/lineup')).body;
    const coach = chosenCoach(html);
    assert.match(coach, new RegExp(`src="/players/${MITHY}"`));
    assert.match(coach, /class="card-art card-art-portrait"/, 'framed like a player portrait');
    assert.ok(coach.includes('alt="Mithy"'), coach);
    assert.doesNotMatch(coach, /class="emblem emblem-card/, 'the portrait replaces the emblem');
    const pick = pickerOptions(html, 'coach')?.find((option) => option.value === String(seed.team.Alpha))?.html ?? assert.fail('no Alpha pick');
    assert.match(pick, new RegExp(`/players/${MITHY}`), 'the unchosen pick shows it too');
  });

  test('a staff subtitle keeps the emblem even when a staff member has a portrait', async () => {
    const server = await app({ portraits: enabled });
    const browser = await coachMember(server, 'Bravo');
    const coach = chosenCoach((await browser.get('/c/lec/lineup')).body);
    assert.doesNotMatch(coach, /\/players\//, coach);
    assert.match(coach, /class="emblem emblem-card/);
  });

  test('no head coach keeps the emblem', async () => {
    const server = await app({ portraits: enabled });
    const browser = await coachMember(server, 'Charlie');
    const coach = chosenCoach((await browser.get('/c/lec/lineup')).body);
    assert.doesNotMatch(coach, /\/players\//, coach);
    assert.match(coach, /class="emblem emblem-card/);
  });

  test('a withheld head coach falls back to the emblem', async () => {
    const server = await app({ portraits: { enabled: true, withhold: new Set(['Coach Mithy']) } });
    const browser = await coachMember(server, 'Alpha');
    const html = (await browser.get('/c/lec/lineup')).body;
    assert.ok(!html.includes(MITHY), 'the withheld file is linked nowhere');
    assert.match(chosenCoach(html), /class="emblem emblem-card/);
  });

  test('with PLAYER_PORTRAITS off the coach card keeps the emblem', async () => {
    const server = await app({ portraits: { enabled: false, withhold: new Set<string>() } });
    const browser = await coachMember(server, 'Alpha');
    const html = (await browser.get('/c/lec/lineup')).body;
    assert.ok(!html.includes('/players/'), html);
    assert.match(chosenCoach(html), /class="emblem emblem-card/);
  });

  test('the collection coach card shows the head coach portrait; the staff one does not', async () => {
    const server = await app({ portraits: enabled });
    const name = `coach-portrait-collection-${counter++}`;
    const browser = await signIn(server, name);
    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name}`;
    await addCardCopies(testDb.sql, { userId: row!.id, competitionSlug: 'lec' }, [
      { card: { kind: 'coach', teamId: seed.team.Alpha }, tier: 'blue' },
      { card: { kind: 'coach', teamId: seed.team.Bravo }, tier: 'blue' },
    ]);
    const res = await browser.get('/c/lec/cards?show=coaches');
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(res.body.includes(`/players/${MITHY}`), 'Alpha coach card shows Mithy');
    assert.ok(!res.body.includes(KAMIKAZE), 'Bravo coach card keeps the emblem, Kamikaze is never shown');
  });

  test('the results page coach row shows the head coach portrait', async () => {
    const server = await app({ portraits: enabled });
    const browser = await coachMember(server, 'Alpha');
    const html = (await browser.get(weekPath())).body;
    assert.ok(html.includes(`/players/${MITHY}`), html.slice(0, 2000));
  });
});

describe('portrait roster query (S4)', () => {
  test('rosterPages includes Coach roles alongside players', async () => {
    const pages = await rosterPages(testDb.sql);
    assert.ok(pages.includes('Coach Mithy'), pages.join(', '));
    assert.ok(pages.includes('Coach Kamikaze'), pages.join(', '));
    assert.ok(pages.includes('Alpha Top'), pages.join(', '));
  });
});
