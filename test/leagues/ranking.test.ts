/**
 * L4 and L8: a league ranking is the competition ranking (same points) restricted to the league's members, weekly and
 * for the season; leagues do not change the competition ranking.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { competitionRanking, saveLineup, type LineupInput, type RankingEntry } from "../../src/lineups/index.ts";
import { joinLeagueByCode, leagueRanking } from "../../src/leagues/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, WEEK1_LOCK, WEEK2_LOCK, type Seed } from "../lineups/seed.ts";
import { newLeague, newUser } from "./helpers.ts";

let testDb: TestDb;
let seed: Seed;
const users: Record<string, number> = {};
let leagueId: number;
let generalBefore: RankingEntry[];

const before1 = new Date(WEEK1_LOCK.getTime() - 1);
/** Week 2 is locked, week 3 is not. */
const now = new Date(WEEK2_LOCK.getTime() + 86_400_000);

/**
 * Week 1 stats only (seed). ann: Alpha mid (high); bob: Bravo mid (low) then week 2 Alpha mid (no week 2 games: 0);
 * cid and dee: Bravo mid; eve: no lineups. League members: bob, cid, eve (owner) and dee.
 */
before(async () => {
  testDb = await createTestDb({ migrate: true });
  const db = testDb.sql;
  seed = await seedLec(db);
  for (const name of ["ann", "bob", "cid", "dee", "eve"]) users[name] = await newUser(db, name);
  const save = async (name: string, week: Seed["week1"], input: LineupInput) => {
    const result = await saveLineup(db, users[name], "lec", week, input, before1);
    assert.equal(result.ok, true);
  };
  await save("ann", seed.week1, { slots: { Mid: seed.player("Alpha", "Mid") } });
  await save("bob", seed.week1, { slots: { Mid: seed.player("Bravo", "Mid"), Top: seed.player("Alpha", "Top") } });
  await save("bob", seed.week2, { slots: { Mid: seed.player("Alpha", "Mid") } });
  await save("cid", seed.week1, { slots: { Mid: seed.player("Bravo", "Mid") } });
  await save("dee", seed.week1, { slots: { Mid: seed.player("Bravo", "Mid") } });

  generalBefore = await competitionRanking(db, "lec", 2027, undefined, now);
  const league = await newLeague(db, users.eve, "Ranked");
  leagueId = league.id;
  for (const name of ["bob", "cid", "dee"]) {
    assert.equal((await joinLeagueByCode(db, { userId: users[name], code: league.inviteCode!, now })).ok, true);
  }
});

after(async () => {
  await testDb?.cleanup();
});

/** The competition ranking restricted to the league members, ranked again among them (ties share a rank). */
function restrict(ranking: readonly RankingEntry[], members: readonly string[]): RankingEntry[] {
  const ids = new Set(members.map((name) => users[name]));
  const kept = ranking.filter((entry) => ids.has(entry.userId));
  return kept.map((entry) => ({ ...entry, rank: kept.findIndex((other) => other.total === entry.total) + 1 }));
}

const MEMBERS = ["bob", "cid", "dee", "eve"];

test("the season ranking equals the competition ranking restricted to the members (L4)", async () => {
  const db = testDb.sql;
  const result = await leagueRanking(db, { userId: users.cid, leagueId, scope: { kind: "season", season: 2027 }, now });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const general = await competitionRanking(db, "lec", 2027, undefined, now);
  assert.deepEqual(result.entries, restrict(general, MEMBERS));
  assert.deepEqual(result.entries.map((e) => [e.rank, e.displayName]), [[1, "bob"], [2, "cid"], [2, "dee"], [4, "eve"]]);
  assert.ok(result.entries[0].total > result.entries[1].total);
  assert.equal(result.entries[3].total, 0);
});

test("the weekly ranking scores each member's lineup of that week only, with the same points (L4)", async () => {
  const db = testDb.sql;
  const week1 = await leagueRanking(db, { userId: users.eve, leagueId, scope: { kind: "week", week: seed.week1 }, now });
  assert.equal(week1.ok, true);
  if (!week1.ok) return;
  const upTo1 = await competitionRanking(db, "lec", 2027, seed.week1, now);
  assert.deepEqual(week1.entries, restrict(upTo1, MEMBERS), "week 1 is the first week: its weekly ranking is the cumulative one");

  const week2 = await leagueRanking(db, { userId: users.eve, leagueId, scope: { kind: "week", week: seed.week2 }, now });
  assert.equal(week2.ok, true);
  if (!week2.ok) return;
  const upTo2 = await competitionRanking(db, "lec", 2027, seed.week2, now);
  for (const entry of week2.entries) {
    const cumulative2 = upTo2.find((e) => e.userId === entry.userId)!.total;
    const cumulative1 = upTo1.find((e) => e.userId === entry.userId)!.total;
    assert.ok(Math.abs(entry.total - (cumulative2 - cumulative1)) < 1e-9, `${entry.displayName}: week 2 points`);
  }
  // Week 2 has no games: every lineup (cid and dee carried over) scores 0, so everybody shares rank 1.
  assert.deepEqual(week2.entries.map((e) => [e.rank, e.displayName, e.total]), MEMBERS.map((name) => [1, name, 0]));
});

test("a week outside the competition calendar is WEEK_NOT_FOUND", async () => {
  const db = testDb.sql;
  for (const week of [{ tournamentId: seed.tournamentId, weekLabel: "Week 99" }, { tournamentId: seed.tournamentId + 1000, weekLabel: "Week 1" }]) {
    assert.deepEqual(await leagueRanking(db, { userId: users.eve, leagueId, scope: { kind: "week", week }, now }), { ok: false, reason: "WEEK_NOT_FOUND" });
  }
});

test("non-members cannot read the league ranking; the competition ranking does not change (L8)", async () => {
  const db = testDb.sql;
  assert.deepEqual(await leagueRanking(db, { userId: users.ann, leagueId, scope: { kind: "season", season: 2027 }, now }), { ok: false, reason: "NOT_FOUND" });
  assert.deepEqual(await competitionRanking(db, "lec", 2027, undefined, now), generalBefore);
});
