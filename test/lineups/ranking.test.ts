import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { replaceGamePlayerStats, upsertGame } from "../../src/esports/repository.ts";
import { competitionRanking, saveLineup, scoreLineupForWeek, type LineupInput } from "../../src/lineups/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, WEEK1_LOCK, WEEK2_LOCK, type Seed } from "./seed.ts";

let testDb: TestDb;
let seed: Seed;
const users: Record<string, number> = {};
const lineupIds: Record<string, number[]> = {};

const before1 = new Date(WEEK1_LOCK.getTime() - 1);

/**
 * Week 1 stats (seed): Alpha beat Bravo. Week 2 (added here): Charlie's mid has a huge game.
 * ann: week 1 Alpha mid (high), week 2 empty.
 * bob: week 1 Bravo mid (low), week 2 Charlie mid (huge).
 * cid and dee: week 1 Bravo mid (low), equal totals → shared rank.
 * eve: member without lineups (0). les-only: member of LES only (absent).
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
    winnerSide: 2,
    durationSeconds: 1900,
    patch: "27.1",
    teams: [
      { side: 1, teamId: seed.team.Alpha, kills: 5, towers: 2, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 1 },
      { side: 2, teamId: seed.team.Charlie, kills: 30, towers: 10, dragons: 4, barons: 2, riftHeralds: 1, inhibitors: 3, voidGrubs: 5 },
    ],
  });
  await replaceGamePlayerStats(db, gameId, [
    {
      playerId: seed.player("Charlie", "Mid"),
      teamId: seed.team.Charlie,
      role: "Mid",
      champion: "Champion",
      won: true,
      kills: 15,
      deaths: 0,
      assists: 10,
      cs: 300,
      gold: 16000,
      visionScore: 20,
      damageToChampions: 40000,
    },
  ]);

  for (const name of ["ann", "bob", "cid", "dee", "eve", "les-only"]) {
    const user = await findOrCreateUserByIdentity(db, { provider: "discord", subject: name, displayName: name, avatarUrl: `https://cdn.example/${name}.png` });
    users[name] = user.id;
    lineupIds[name] = [];
    await joinCompetition(db, user.id, name === "les-only" ? "les" : "lec");
  }
  const save = async (name: string, week: Seed["week1"], input: LineupInput) => {
    const result = await saveLineup(db, users[name], "lec", week, input, before1);
    assert.equal(result.ok, true);
    if (result.ok) lineupIds[name].push(result.lineup.id);
  };
  await save("ann", seed.week1, { slots: { Mid: seed.player("Alpha", "Mid") } });
  await save("bob", seed.week1, { slots: { Mid: seed.player("Bravo", "Mid") } });
  await save("bob", seed.week2, { slots: { Mid: seed.player("Charlie", "Mid") } });
  await save("cid", seed.week1, { slots: { Mid: seed.player("Bravo", "Mid") } });
  await save("dee", seed.week1, { slots: { Mid: seed.player("Bravo", "Mid") } });
});

after(async () => {
  await testDb.cleanup();
});

async function totalOf(name: string, upTo = Infinity): Promise<number> {
  let total = 0;
  for (const id of lineupIds[name].slice(0, upTo)) total += (await scoreLineupForWeek(testDb.sql, id)).total;
  return total;
}

test("competitionRanking sums weekly totals per member, best first, with shared ranks on ties", async () => {
  const ranking = await competitionRanking(testDb.sql, "lec", 2027);
  assert.deepEqual(
    ranking.map((r) => [r.rank, r.displayName]),
    [
      [1, "bob"],
      [2, "ann"],
      [3, "cid"],
      [3, "dee"],
      [5, "eve"],
    ],
  );
  assert.equal(ranking[0].total, await totalOf("bob"));
  assert.equal(ranking[1].total, await totalOf("ann"));
  assert.equal(ranking[2].total, ranking[3].total);
  assert.equal(ranking[4].total, 0);
  assert.deepEqual(Object.keys(ranking[0]).sort(), ["avatarUrl", "displayName", "rank", "total", "userId"]);
  assert.equal(ranking[0].userId, users.bob);
  assert.equal(ranking[0].avatarUrl, "https://cdn.example/bob.png");
});

test("competitionRanking up to a week only counts weeks up to and including it", async () => {
  const ranking = await competitionRanking(testDb.sql, "lec", 2027, seed.week1);
  assert.deepEqual(
    ranking.map((r) => [r.rank, r.displayName]),
    [
      [1, "ann"],
      [2, "bob"],
      [2, "cid"],
      [2, "dee"],
      [5, "eve"],
    ],
  );
  assert.equal(ranking[1].total, await totalOf("bob", 1));
});

test("competitionRanking of another season or competition does not mix members or lineups", async () => {
  const other = await competitionRanking(testDb.sql, "lec", 2026);
  assert.deepEqual(
    other.map((r) => [r.rank, r.displayName, r.total]),
    ["ann", "bob", "cid", "dee", "eve"].map((name) => [1, name, 0]),
  );
  const les = await competitionRanking(testDb.sql, "les", 2027);
  assert.deepEqual(les.map((r) => [r.displayName, r.total]), [["les-only", 0]]);
});
