import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { replaceGamePlayerStats, upsertGame } from "../../src/esports/repository.ts";
import { defaultConfig } from "../../src/game/config.ts";
import { scoreCard } from "../../src/game/scoring/index.ts";
import {
  getLineupForWeek,
  LineupWeekNotFoundError,
  materializeCarryOver,
  saveLineup,
  scoreLineupForWeek,
  type LineupInput,
  type WeekLineup,
} from "../../src/lineups/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, WEEK1_LOCK, WEEK2_LOCK, WEEK4_LOCK, type Seed } from "./seed.ts";

let testDb: TestDb;
let seed: Seed;
const users: Record<string, number> = {};
const week1Lineups: Record<string, WeekLineup> = {};

const before1 = new Date(WEEK1_LOCK.getTime() - 1);
const before2 = new Date(WEEK2_LOCK.getTime() - 1);
const after2 = new Date(WEEK2_LOCK.getTime() + 3_600_000);
const after4 = new Date(WEEK4_LOCK.getTime() + 3_600_000);
const alphaMidWeek2 = { kills: 6, deaths: 1, assists: 4, cs: 280, gold: 13000, visionScore: 25, damageToChampions: 25000 };

/**
 * ann: week 1 only (never opens later weeks). bob: week 1 and his own week 2. cid: member without lineups.
 * Week 2 stats (added here): Alpha's mid plays one game.
 */
before(async () => {
  testDb = await createTestDb({ migrate: true });
  const db = testDb.sql;
  seed = await seedLec(db);

  const [{ id: matchId }] = await db<{ id: number }[]>`select id from matches where leaguepedia_match_id = 'w2a'`;
  const gameId = await upsertGame(db, {
    leaguepediaGameId: "w2a-g1",
    matchId,
    gameNumber: 1,
    playedAt: WEEK2_LOCK,
    winnerSide: 1,
    durationSeconds: 1900,
    patch: "27.1",
    teams: [
      { side: 1, teamId: seed.team.Alpha, kills: 15, towers: 8, dragons: 3, barons: 1, riftHeralds: 1, inhibitors: 1, voidGrubs: 3 },
      { side: 2, teamId: seed.team.Charlie, kills: 6, towers: 3, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 3 },
    ],
  });
  await replaceGamePlayerStats(db, gameId, [
    { playerId: seed.player("Alpha", "Mid"), teamId: seed.team.Alpha, role: "Mid", champion: "Champion", won: true, ...alphaMidWeek2 },
  ]);

  for (const name of ["ann", "bob", "cid"]) {
    const user = await findOrCreateUserByIdentity(db, { provider: "discord", subject: name, displayName: name, avatarUrl: null });
    users[name] = user.id;
    await joinCompetition(db, user.id, "lec");
  }
  const save = async (name: string, week: Seed["week1"], input: LineupInput, now: Date) => {
    const result = await saveLineup(db, users[name], "lec", week, input, now);
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.ok ? result.lineup : assert.fail("unreachable");
  };
  week1Lineups.ann = await save("ann", seed.week1, { slots: { Mid: seed.player("Alpha", "Mid"), Support: seed.player("Delta", "Support") } }, before1);
  week1Lineups.bob = await save("bob", seed.week1, { slots: { Mid: seed.player("Bravo", "Mid") } }, before1);
  await save("bob", seed.week2, { slots: { Top: seed.player("Charlie", "Top") } }, before2);
});

after(async () => {
  await testDb.cleanup();
});

async function lineupOf(name: string, week: Seed["week1"]) {
  const [row] = await testDb.sql<{ id: number; copiedFrom: number | null; savedAt: Date; mid: number | null; top: number | null; support: number | null }[]>`
    select id, copied_from_lineup_id as "copiedFrom", saved_at as "savedAt",
           mid_player_id as mid, top_player_id as top, support_player_id as support
    from lineups where user_id = ${users[name]} and tournament_id = ${week.tournamentId} and week_label = ${week.weekLabel}`;
  return row ?? null;
}

test("materializeCarryOver does nothing while the previous week can still change", async () => {
  assert.equal(await materializeCarryOver(testDb.sql, "lec", seed.week3, before2), 0);
  assert.equal(await lineupOf("ann", seed.week3), null);
});

test("after the lock, a member who never opened week 2 plays it with the copied week-1 lineup, and it scores", async () => {
  const bobWeek2Before = await lineupOf("bob", seed.week2);
  assert.equal(await materializeCarryOver(testDb.sql, "lec", seed.week2, after2), 1);

  const ann = await lineupOf("ann", seed.week2);
  assert.ok(ann);
  assert.equal(ann.copiedFrom, week1Lineups.ann.id);
  assert.equal(ann.mid, seed.player("Alpha", "Mid"));
  assert.equal(ann.support, seed.player("Delta", "Support"), "a card whose team does not play is kept, never changed");
  assert.equal(ann.savedAt.getTime(), after2.getTime());

  // An existing lineup is never overwritten; a member without any lineup gets nothing.
  assert.deepEqual(await lineupOf("bob", seed.week2), bobWeek2Before);
  assert.equal(await lineupOf("cid", seed.week2), null);

  const score = await scoreLineupForWeek(testDb.sql, ann.id);
  const expected = scoreCard({ role: "Mid", games: [alphaMidWeek2], items: [] }, defaultConfig.scoring).total;
  assert.ok(expected > 0);
  assert.equal(score.total, expected);

  const read = await getLineupForWeek(testDb.sql, users.ann, "lec", seed.week2, after2);
  assert.equal(read?.id, ann.id);
  assert.deepEqual(read?.flags, [{ slot: "Support", reason: "TEAM_NOT_PLAYING" }]);
});

test("materializeCarryOver is idempotent: a second call creates nothing", async () => {
  const before = await lineupOf("ann", seed.week2);
  assert.equal(await materializeCarryOver(testDb.sql, "lec", seed.week2, after2), 0);
  assert.equal(await materializeCarryOver(testDb.sql, "lec", seed.week2, after4), 0);
  assert.deepEqual(await lineupOf("ann", seed.week2), before);
});

test("concurrent calls create one copy per member", async () => {
  const results = await Promise.all([1, 2, 3].map(() => materializeCarryOver(testDb.sql, "lec", seed.week3, after4)));
  assert.equal(results.reduce((a, b) => a + b, 0), 2);
  assert.ok(await lineupOf("ann", seed.week3));
  assert.ok(await lineupOf("bob", seed.week3));
});

test("a member who skipped weeks 2 and 3 carries the last lineup into week 4", async () => {
  const dee = await findOrCreateUserByIdentity(testDb.sql, { provider: "google", subject: "dee", displayName: "dee", avatarUrl: null });
  users.dee = dee.id;
  await joinCompetition(testDb.sql, dee.id, "lec");
  const week1 = await saveLineup(testDb.sql, dee.id, "lec", seed.week1, { slots: { Bot: seed.player("Charlie", "Bot") } }, before1);
  assert.equal(week1.ok, true);
  if (!week1.ok) return;

  assert.equal(await materializeCarryOver(testDb.sql, "lec", seed.week4, after4), 3);
  const deeWeek4 = await lineupOf("dee", seed.week4);
  assert.equal(deeWeek4?.copiedFrom, week1.lineup.id, "no week 2 or 3 lineup: the week 1 lineup is the latest");
  assert.equal(await lineupOf("dee", seed.week2), null);
  // The latest earlier lineup is used, whether saved or itself a copy.
  assert.equal((await lineupOf("bob", seed.week4))?.copiedFrom, (await lineupOf("bob", seed.week3))?.id);
  assert.equal((await lineupOf("bob", seed.week4))?.top, seed.player("Charlie", "Top"));
});

test("materializeCarryOver throws for a week outside the competition's calendar", async () => {
  await assert.rejects(
    materializeCarryOver(testDb.sql, "lec", { tournamentId: seed.tournamentId, weekLabel: "Week 99" }, after4),
    LineupWeekNotFoundError,
  );
});
