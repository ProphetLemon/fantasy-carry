/**
 * Which rosters the build downloads pictures for (ADR 0013, ADR 0014): each competition's latest season and the one
 * before it, without the events whose participants are not on an announced roster of the season.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { rosterPages } from '../../scripts/fetch-player-portraits.ts';
import { rosterTeams } from '../../scripts/fetch-team-logos.ts';
import { replaceTournamentRoster, upsertPlayers, upsertTeams, upsertTournament } from '../../src/esports/repository.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';

let testDb: TestDb;

/** One tournament where each `team: [player pages]` is rostered. */
async function addTournament(competitionSlug: string, season: number, page: string, rosters: Record<string, readonly string[]>): Promise<void> {
  const db = testDb.sql;
  const overviewPage = `${competitionSlug.toUpperCase()}/${season} Season/${page}`;
  const tournamentId = await upsertTournament(db, { competitionSlug, overviewPage, name: overviewPage, season, startDate: null, endDate: null });
  const teams = await upsertTeams(db, Object.keys(rosters).map((leaguepediaName) => ({ leaguepediaName, shortName: null, region: null })));
  const pages = [...new Set(Object.values(rosters).flat())];
  const players = await upsertPlayers(db, pages.map((leaguepediaPage) => ({ leaguepediaPage, displayName: leaguepediaPage, realName: null, country: null })));
  await replaceTournamentRoster(
    db,
    tournamentId,
    Object.entries(rosters).flatMap(([team, names]) => names.map((name) => ({ teamId: teams.get(team)!, playerId: players.get(name)!, role: 'Mid' as const }))),
  );
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  await addTournament('les', 2025, 'Summer Split', { 'Old Team': ['Old Player'] });
  await addTournament('les', 2026, 'Summer Split', { 'Relegated Team': ['Relegated Player'] });
  await addTournament('les', 2027, 'Promotion', {
    'Promotion Team': ['Promotion Player'],
    'Relegated Team': ['Relegated Player'],
    'Promoted Team': ['Signed Player', 'Released Player'],
  });
  await addTournament('les', 2027, 'Winter Split', { 'Promoted Team': ['Signed Player'] });
  await addTournament('lec', 2026, 'Summer Season', { 'LEC Team': ['LEC Player'] });
  await addTournament('lec', 2026, 'Summer Season/Classic Showmatch', { 'Showmatch Team': ['Showmatch Player'] });
});
after(async () => {
  await testDb?.cleanup();
});

describe('rosters whose pictures the build downloads', () => {
  test('portraits: the latest two seasons, without people who are only in a Promotion or a showmatch', async () => {
    assert.deepEqual(await rosterPages(testDb.sql), ['LEC Player', 'Relegated Player', 'Signed Player']);
  });

  test('team logos: the latest two seasons, without teams that are only in a Promotion or a showmatch', async () => {
    assert.deepEqual(await rosterTeams(testDb.sql), ['LEC Team', 'Promoted Team', 'Relegated Team']);
  });
});
