import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { upsertMatches, upsertTeams, upsertTournament } from "../../../src/esports/repository.ts";
import type { MatchInput } from "../../../src/esports/types.ts";
import { findCurrentOrNextWeek, loadCompetitionWeeks } from "../../../src/game/weeks/repository.ts";
import { createTestDb, type TestDb } from "../../helpers/db.ts";

let test_db: TestDb;
const at = (iso: string): Date => new Date(iso);

before(async () => {
  test_db = await createTestDb({ migrate: true });
  const db = test_db.sql;
  const tournament = (competitionSlug: string, overviewPage: string, season: number) =>
    upsertTournament(db, { competitionSlug, overviewPage, name: overviewPage, season, startDate: null, endDate: null });
  const lesSpring = await tournament("les", "LES/2026 Season/Spring Split", 2026);
  const lesOld = await tournament("les", "LES/2025 Season/Spring Split", 2025);
  const lec = await tournament("lec", "LEC/2026 Season/Spring Season", 2026);
  const teams = await upsertTeams(
    db,
    ["A", "B", "C", "D"].map((leaguepediaName) => ({ leaguepediaName, shortName: null, region: null })),
  );
  const [a, b, c, d] = ["A", "B", "C", "D"].map((n) => teams.get(n)!);
  let n = 0;
  const m = (
    tournamentId: number,
    weekLabel: string | null,
    scheduledAt: Date | null,
    team1Id: number | null,
    team2Id: number | null,
  ): MatchInput => ({
    leaguepediaMatchId: `m${n++}`,
    tournamentId,
    team1Id,
    team2Id,
    team1Score: null,
    team2Score: null,
    winner: null,
    bestOf: 1,
    scheduledAt,
    weekLabel,
  });
  await upsertMatches(db, [
    m(lesSpring, "Week 2", at("2026-04-15T15:00:00Z"), a, b),
    m(lesSpring, "Week 1", at("2026-04-08T17:00:00Z"), c, d),
    m(lesSpring, "Week 1", at("2026-04-08T15:00:00Z"), a, b),
    m(lesSpring, "Week 3", null, null, null),
    m(lesOld, "Week 1", at("2025-04-08T15:00:00Z"), a, b),
    m(lec, "Week 1", at("2026-01-01T15:00:00Z"), a, c),
  ]);
});

after(async () => {
  await test_db.cleanup();
});

test("loadCompetitionWeeks returns only that competition and season, ordered by lock", async () => {
  const weeks = await loadCompetitionWeeks(test_db.sql, "les", 2026);
  assert.deepEqual(
    weeks.map((w) => w.weekLabel),
    ["Week 1", "Week 2", "Week 3"],
  );
  assert.equal(weeks[0].lockAt?.toISOString(), "2026-04-08T15:00:00.000Z");
  assert.equal(weeks[0].lastMatchAt?.toISOString(), "2026-04-08T17:00:00.000Z");
  assert.equal(weeks[0].matchCount, 2);
  assert.deepEqual(weeks[0].teamIds.length, 4);
  assert.equal(weeks[2].lockAt, null);
  assert.deepEqual(weeks[2].teamIds, []);
});

test("loadCompetitionWeeks is empty for an unknown season", async () => {
  assert.deepEqual(await loadCompetitionWeeks(test_db.sql, "les", 2031), []);
});

test("findCurrentOrNextWeek: before the season picks the first week", async () => {
  const week = await findCurrentOrNextWeek(test_db.sql, "les", 2026, at("2026-01-01T00:00:00Z"));
  assert.equal(week?.weekLabel, "Week 1");
});

test("findCurrentOrNextWeek: mid-season picks the ongoing or next week", async () => {
  const during = await findCurrentOrNextWeek(test_db.sql, "les", 2026, at("2026-04-08T16:00:00Z"));
  assert.equal(during?.weekLabel, "Week 1");
  const between = await findCurrentOrNextWeek(test_db.sql, "les", 2026, at("2026-04-09T00:00:00Z"));
  assert.equal(between?.weekLabel, "Week 2");
});

test("findCurrentOrNextWeek: after the season returns null", async () => {
  assert.equal(await findCurrentOrNextWeek(test_db.sql, "les", 2026, at("2026-12-01T00:00:00Z")), null);
});
