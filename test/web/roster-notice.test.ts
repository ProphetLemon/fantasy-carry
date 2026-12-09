/**
 * Before a split, Leaguepedia publishes its rosters team by team: the lineup says how many teams are confirmed, so a
 * short list of players reads as "still being announced" and not as missing data (2026-12-09: three teams of the LEC
 * 2027 Winter Season were complete, so the lineup offered three players for some roles).
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { replaceTournamentRoster } from '../../src/esports/repository.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { ROLES, seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { signIn, startApp, textOf } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

/** Before week 1 locks: its lineup is open. */
const clock: Clock = { now: new Date('2027-01-10T12:00:00Z') };

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
let browser: Browser;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  app = await startApp(testDb.sql, clock);
  browser = await signIn(app, 'roster-fan');
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
});

after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

async function lineupText(lang: 'en' | 'es'): Promise<string> {
  const res = await browser.get(`/c/lec/lineup?lang=${lang}`);
  assert.equal(res.statusCode, 200);
  return textOf(res.body);
}

describe('the lineup while rosters are being announced', () => {
  test('every team of the split has a player in every role: no notice', async () => {
    const text = await lineupText('en');
    assert.doesNotMatch(text, /still being announced/);
    assert.doesNotMatch(text, /teams confirmed/);
  });

  test('some teams are not complete yet: the lineup says how many of the split are confirmed', async () => {
    // Alpha and Bravo complete; Charlie has no Bot yet; Delta, which plays in the schedule, has nobody announced.
    await replaceTournamentRoster(testDb.sql, seed.tournamentId, [
      ...(['Alpha', 'Bravo'] as const).flatMap((team) => ROLES.map((role) => ({ teamId: seed.team[team], playerId: seed.player(team, role), role }))),
      ...ROLES.filter((role) => role !== 'Bot').map((role) => ({ teamId: seed.team.Charlie, playerId: seed.player('Charlie', role), role })),
    ]);
    assert.match(
      await lineupText('en'),
      /Rosters for LEC 2027 Winter are still being announced: 2 of 4 teams confirmed\. More players will appear here as teams announce them\./,
    );
    // It is part of the lineup form, so it stays when the form is drawn again (a save, an htmx swap).
    const fragment = await browser.get('/c/lec/lineup?lang=en', { 'hx-request': 'true' });
    assert.match(textOf(fragment.body), /2 of 4 teams confirmed/);
    assert.match(
      await lineupText('es'),
      /Las plantillas de LEC 2027 Winter aún se están anunciando: 2 de 4 equipos confirmados\. Irán apareciendo más jugadores a medida que los equipos los anuncien\./,
    );
  });
});
