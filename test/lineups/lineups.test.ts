import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { upsertPlayer, upsertTournament } from "../../src/esports/repository.ts";
import { defaultConfig } from "../../src/game/config.ts";
import { scoreCard } from "../../src/game/scoring/index.ts";
import {
  getLineupForWeek,
  LineupWeekNotFoundError,
  saveLineup,
  scoreLineupForWeek,
  type LineupInput,
  type SaveLineupResult,
  type WeekLineup,
} from "../../src/lineups/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, WEEK1_LOCK, WEEK2_LOCK, type Seed } from "./seed.ts";

let testDb: TestDb;
let seed: Seed;
let subjects = 0;

const before1 = new Date(WEEK1_LOCK.getTime() - 1);
const before2 = new Date(WEEK2_LOCK.getTime() - 1);
const between1and2 = new Date(WEEK1_LOCK.getTime() + 86_400_000);

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
});

after(async () => {
  await testDb.cleanup();
});

async function member(): Promise<number> {
  const user = await findOrCreateUserByIdentity(testDb.sql, {
    provider: "discord",
    subject: `lineup-${subjects++}`,
    displayName: "Player",
    avatarUrl: null,
  });
  await joinCompetition(testDb.sql, user.id, "lec");
  return user.id;
}

/** A complete week-1 lineup: every team plays that week and no team has more than 2 players. */
function fullWeek1(): LineupInput {
  return {
    slots: {
      Top: seed.player("Alpha", "Top"),
      Jungle: seed.player("Alpha", "Jungle"),
      Mid: seed.player("Bravo", "Mid"),
      Bot: seed.player("Charlie", "Bot"),
      Support: seed.player("Delta", "Support"),
    },
    coachTeamId: seed.team.Delta,
  };
}

function assertSaved(result: SaveLineupResult): WeekLineup & { violations: unknown[] } {
  assert.equal(result.ok, true, `expected a save, got ${JSON.stringify(result)}`);
  if (!result.ok) throw new Error("unreachable");
  return { ...result.lineup, violations: result.violations };
}

function codes(result: SaveLineupResult): string[] {
  assert.equal(result.ok, false);
  if (result.ok || result.reason !== "INVALID") throw new Error(`expected INVALID, got ${JSON.stringify(result)}`);
  return result.violations.map((v) => `${v.code}:${v.slot ?? ""}`).sort();
}

async function lineupCount(userId: number): Promise<number> {
  const [{ count }] = await testDb.sql<{ count: number }[]>`
    select count(*)::int as count from lineups where user_id = ${userId}`;
  return count;
}

// --- Saving and the lock (NFR-FAIR-1) -------------------------------------------------

test("saveLineup stores a complete lineup before the lock, all gray, and getLineupForWeek returns it", async () => {
  const userId = await member();
  const saved = assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1));
  assert.deepEqual(saved.violations, []);
  assert.deepEqual(saved.slots, { ...fullWeek1().slots });
  assert.equal(saved.coachTeamId, seed.team.Delta);
  assert.equal(saved.cardTier, "gray");
  assert.equal(saved.savedAt.getTime(), before1.getTime());
  assert.equal(saved.copiedFromLineupId, null);
  assert.equal(saved.locked, false);
  assert.equal(saved.lockAt?.getTime(), WEEK1_LOCK.getTime());
  assert.deepEqual(saved.flags, []);

  const read = await getLineupForWeek(testDb.sql, userId, "lec", seed.week1, before1);
  const { violations: _violations, ...lineup } = saved;
  assert.deepEqual(read, lineup);
});

test("saving again before the lock replaces the week's lineup (one row per week)", async () => {
  const userId = await member();
  const first = assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1));
  const input = fullWeek1();
  input.slots.Top = seed.player("Charlie", "Top");
  const second = assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, input, before1));
  assert.equal(second.id, first.id);
  assert.equal(second.slots.Top, seed.player("Charlie", "Top"));
  assert.equal(await lineupCount(userId), 1);
});

test("saveLineup is rejected exactly at the lock time and after it; the stored lineup is unchanged", async () => {
  const userId = await member();
  const stored = assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1));
  const change: LineupInput = { slots: { Top: seed.player("Charlie", "Top") } };

  for (const now of [WEEK1_LOCK, new Date(WEEK1_LOCK.getTime() + 60_000)]) {
    const result = await saveLineup(testDb.sql, userId, "lec", seed.week1, change, now);
    assert.deepEqual(result, { ok: false, reason: "LOCKED", lockAt: WEEK1_LOCK });
  }
  const read = await getLineupForWeek(testDb.sql, userId, "lec", seed.week1, WEEK1_LOCK);
  assert.deepEqual(read?.slots, stored.slots);
  assert.equal(read?.savedAt.getTime(), stored.savedAt.getTime());
  assert.equal(read?.locked, true);
});

test("saveLineup rejects a user who has not joined the competition", async () => {
  const user = await findOrCreateUserByIdentity(testDb.sql, {
    provider: "google",
    subject: "not-a-member",
    displayName: "Outsider",
    avatarUrl: null,
  });
  const result = await saveLineup(testDb.sql, user.id, "lec", seed.week1, fullWeek1(), before1);
  assert.deepEqual(result, { ok: false, reason: "NOT_MEMBER" });
  assert.equal(await lineupCount(user.id), 0);
  assert.equal(await getLineupForWeek(testDb.sql, user.id, "lec", seed.week1, before1), null);
});

test("a week outside the competition's calendar throws LineupWeekNotFoundError", async () => {
  const userId = await member();
  const lesTournament = await upsertTournament(testDb.sql, {
    competitionSlug: "les",
    overviewPage: "LES/2027 Season/Winter",
    name: "LES 2027 Winter",
    season: 2027,
    startDate: null,
    endDate: null,
  });
  for (const week of [
    { tournamentId: seed.tournamentId, weekLabel: "Week 99" },
    { tournamentId: lesTournament, weekLabel: "Week 1" },
  ]) {
    await assert.rejects(saveLineup(testDb.sql, userId, "lec", week, fullWeek1(), before1), LineupWeekNotFoundError);
    await assert.rejects(getLineupForWeek(testDb.sql, userId, "lec", week, before1), LineupWeekNotFoundError);
  }
  assert.equal(await lineupCount(userId), 0);
});

// --- Validation (U3 drafts; blocking violations) --------------------------------------

test("an incomplete lineup is saved as a draft; missing roles and coach are reported, not blocking (U3)", async () => {
  const userId = await member();
  const saved = assertSaved(
    await saveLineup(testDb.sql, userId, "lec", seed.week1, { slots: { Mid: seed.player("Bravo", "Mid") } }, before1),
  );
  assert.deepEqual(saved.slots, { Top: null, Jungle: null, Mid: seed.player("Bravo", "Mid"), Bot: null, Support: null });
  assert.equal(saved.coachTeamId, null);
  assert.deepEqual(
    saved.violations.map((v) => (v as { code: string; slot: string }).code + ":" + (v as { slot: string }).slot).sort(),
    ["MISSING_COACH:Coach", "MISSING_ROLE:Bot", "MISSING_ROLE:Jungle", "MISSING_ROLE:Support", "MISSING_ROLE:Top"],
  );

  const empty = assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, { slots: {} }, before1));
  assert.deepEqual(empty.slots, { Top: null, Jungle: null, Mid: null, Bot: null, Support: null });
});

async function assertBlocked(input: LineupInput, week: Seed["week1"], now: Date, expected: string[]): Promise<void> {
  const userId = await member();
  const stored = assertSaved(await saveLineup(testDb.sql, userId, "lec", week, { slots: {} }, now));
  const result = await saveLineup(testDb.sql, userId, "lec", week, input, now);
  assert.deepEqual(codes(result), expected);
  const read = await getLineupForWeek(testDb.sql, userId, "lec", week, now);
  assert.deepEqual(read?.slots, stored.slots, "a rejected save leaves the stored lineup unchanged");
  assert.equal(read?.coachTeamId, null);
}

test("ROLE_MISMATCH blocks saving: the card role comes from the tournament roster", async () => {
  const input = fullWeek1();
  input.slots.Top = seed.player("Charlie", "Mid");
  await assertBlocked(input, seed.week1, before1, ["ROLE_MISMATCH:Top"]);
});

test("TOO_MANY_FROM_TEAM blocks saving (at most 2 players per team; the coach does not count)", async () => {
  const input = fullWeek1();
  input.slots.Mid = seed.player("Alpha", "Mid");
  input.coachTeamId = seed.team.Alpha;
  await assertBlocked(input, seed.week1, before1, ["TOO_MANY_FROM_TEAM:"]);
});

test("TEAM_NOT_PLAYING blocks saving, for players and for the coach", async () => {
  const input: LineupInput = {
    slots: {
      Top: seed.player("Alpha", "Top"),
      Jungle: seed.player("Bravo", "Jungle"),
      Mid: seed.player("Charlie", "Mid"),
      Bot: seed.player("Alpha", "Bot"),
      Support: seed.player("Delta", "Support"),
    },
    coachTeamId: seed.team.Delta,
  };
  await assertBlocked(input, seed.week2, before2, ["TEAM_NOT_PLAYING:Coach", "TEAM_NOT_PLAYING:Support"]);
});

test("a player or coach team outside the tournament roster blocks saving with NOT_IN_ROSTER", async () => {
  const outsider = await upsertPlayer(testDb.sql, {
    leaguepediaPage: "Free Agent",
    displayName: "Free Agent",
    realName: null,
    country: null,
  });
  const input = fullWeek1();
  input.slots.Top = outsider;
  await assertBlocked(input, seed.week1, before1, ["NOT_IN_ROSTER:Top"]);
});

test("ids outside 1..2147483647 (not an int4 id) are NOT_IN_ROSTER, not a database error", async () => {
  for (const id of [2_147_483_648, 999_999_999_999, 0, -1, 1.5]) {
    const input = fullWeek1();
    input.slots.Mid = id;
    input.coachTeamId = id;
    await assertBlocked(input, seed.week1, before1, ["NOT_IN_ROSTER:Coach", "NOT_IN_ROSTER:Mid"]);
  }
});

// --- Carry-over (U4) ------------------------------------------------------------------

test("the previous week's lineup is copied to the next week unchanged, with non-playing teams flagged (U4)", async () => {
  const userId = await member();
  const week1 = assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1));

  // Once week 1 is locked, opening week 2 shows the copy.
  const copy = await getLineupForWeek(testDb.sql, userId, "lec", seed.week2, between1and2);
  assert.ok(copy);
  assert.equal(copy.savedAt.getTime(), between1and2.getTime());
  assert.notEqual(copy.id, week1.id);
  assert.equal(copy.copiedFromLineupId, week1.id);
  assert.equal(copy.weekLabel, "Week 2");
  assert.deepEqual(copy.slots, week1.slots, "copied cards are never changed automatically");
  assert.equal(copy.coachTeamId, seed.team.Delta);
  assert.equal(copy.cardTier, "gray");
  assert.equal(copy.locked, false);
  assert.equal(copy.lockAt?.getTime(), WEEK2_LOCK.getTime());
  assert.deepEqual(copy.flags, [
    { slot: "Support", reason: "TEAM_NOT_PLAYING" },
    { slot: "Coach", reason: "TEAM_NOT_PLAYING" },
  ]);

  // Reading again returns the same copy; the source week is untouched.
  const again = await getLineupForWeek(testDb.sql, userId, "lec", seed.week2, before2);
  assert.equal(again?.id, copy.id);
  assert.equal(await lineupCount(userId), 2);
  const source = await getLineupForWeek(testDb.sql, userId, "lec", seed.week1, before2);
  assert.deepEqual(source?.slots, week1.slots);
  assert.equal(source?.savedAt.getTime(), week1.savedAt.getTime());

  // The copy stays editable until the lock; flagged cards must be replaced before saving.
  assert.deepEqual(
    codes(await saveLineup(testDb.sql, userId, "lec", seed.week2, { slots: copy.slots, coachTeamId: copy.coachTeamId }, before2)),
    ["TEAM_NOT_PLAYING:Coach", "TEAM_NOT_PLAYING:Support"],
  );
  const fixed = assertSaved(
    await saveLineup(
      testDb.sql,
      userId,
      "lec",
      seed.week2,
      { slots: { ...copy.slots, Support: seed.player("Charlie", "Support") }, coachTeamId: seed.team.Charlie },
      before2,
    ),
  );
  assert.equal(fixed.id, copy.id);
  assert.equal(fixed.copiedFromLineupId, week1.id);
  assert.deepEqual(fixed.flags, []);
});

test("no carry-over when the week already has a saved lineup", async () => {
  const userId = await member();
  assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1));
  const own = assertSaved(
    await saveLineup(testDb.sql, userId, "lec", seed.week2, { slots: { Top: seed.player("Charlie", "Top") } }, before1),
  );
  const read = await getLineupForWeek(testDb.sql, userId, "lec", seed.week2, before2);
  assert.equal(read?.id, own.id);
  assert.equal(read?.copiedFromLineupId, null);
  assert.deepEqual(read?.slots, { Top: seed.player("Charlie", "Top"), Jungle: null, Mid: null, Bot: null, Support: null });
  assert.equal(await lineupCount(userId), 2);
});

test("no carry-over without any earlier lineup, even after the lock", async () => {
  const userId = await member();
  assert.equal(await getLineupForWeek(testDb.sql, userId, "lec", seed.week1, WEEK1_LOCK), null);
  assert.equal(await getLineupForWeek(testDb.sql, userId, "lec", seed.week2, WEEK2_LOCK), null);
  assert.equal(await lineupCount(userId), 0);
});

test("nothing is copied while the previous week can still change", async () => {
  const userId = await member();
  assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1));
  assert.equal(await getLineupForWeek(testDb.sql, userId, "lec", seed.week2, before1), null);
  assert.equal(await lineupCount(userId), 1);
});

test("a member who never opened week 2 reads the copy after week 2's lock (U4)", async () => {
  const userId = await member();
  const week1 = assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1));
  const copy = await getLineupForWeek(testDb.sql, userId, "lec", seed.week2, WEEK2_LOCK);
  assert.equal(copy?.copiedFromLineupId, week1.id);
  assert.deepEqual(copy?.slots, week1.slots);
  assert.equal(copy?.locked, true);
  assert.equal(await lineupCount(userId), 2);
});

// --- Scoring (U3: empty slots score 0) ------------------------------------------------

test("scoreLineupForWeek scores each card with scoreCard; empty slots and players without games score 0", async () => {
  const userId = await member();
  const saved = assertSaved(
    await saveLineup(
      testDb.sql,
      userId,
      "lec",
      seed.week1,
      { slots: { Mid: seed.player("Alpha", "Mid"), Bot: seed.player("Charlie", "Bot") }, coachTeamId: seed.team.Alpha },
      before1,
    ),
  );
  const score = await scoreLineupForWeek(testDb.sql, saved.id);

  const params = defaultConfig.scoring;
  const midGame = { kills: 4, deaths: 1, assists: 6, cs: 250, gold: 12000, visionScore: 30, damageToChampions: 20000 };
  const mid = scoreCard({ role: "Mid", games: [midGame], items: [] }, params);
  const coach = scoreCard(
    {
      role: "Coach",
      competitionSlug: "lec",
      games: [{ won: true, kills: 20, towers: 9, dragons: 3, barons: 1, riftHeralds: 1, inhibitors: 2, voidGrubs: 4 }],
      items: [],
    },
    params,
  );
  assert.ok(mid.total > 0 && coach.total > 0);

  assert.equal(score.lineupId, saved.id);
  assert.deepEqual(
    score.slots.map((s) => [s.slot, s.cardId, s.points]),
    [
      ["Top", null, 0],
      ["Jungle", null, 0],
      ["Mid", seed.player("Alpha", "Mid"), mid.total],
      ["Bot", seed.player("Charlie", "Bot"), 0],
      ["Support", null, 0],
      ["Coach", seed.team.Alpha, coach.total],
    ],
  );
  assert.equal(score.slots[0].score, null);
  assert.deepEqual(score.slots[2].score, mid);
  assert.equal(score.slots[3].score?.refundItems, true);
  assert.equal(score.total, mid.total + coach.total);
  assert.equal(score.provisional, false);
});

test("an empty lineup scores 0", async () => {
  const userId = await member();
  const saved = assertSaved(await saveLineup(testDb.sql, userId, "lec", seed.week1, { slots: {} }, before1));
  const score = await scoreLineupForWeek(testDb.sql, saved.id);
  assert.equal(score.total, 0);
  assert.equal(score.slots.length, 6);
  assert.ok(score.slots.every((s) => s.points === 0 && s.score === null));
});

test("scoreLineupForWeek rejects an unknown lineup id", async () => {
  await assert.rejects(scoreLineupForWeek(testDb.sql, 999_999), /Lineup 999999 not found/);
});
