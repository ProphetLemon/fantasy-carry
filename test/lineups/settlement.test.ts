/**
 * S5/U6 refunds and item scoring integrity (M3-5 corrections A3 and B1 defense in depth):
 * - no refund while a match of the card's team in the week has no ingested games (late ingestion);
 * - a team without a match that week (bye) is refunded;
 * - only items in a lineup status (equipped, consumed, refunded) are read with the lineup and scored.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { addCardCopies, type CardRef } from "../../src/collection/index.ts";
import { replaceGamePlayerStats, upsertGame } from "../../src/esports/repository.ts";
import { addInventoryItems, listItemDefinitions, replaceItemCatalog } from "../../src/items/index.ts";
import {
  equipItem,
  getLineupForWeek,
  materializeItemSettlement,
  saveLineup,
  scoreLineupForWeek,
  type SlotName,
} from "../../src/lineups/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, WEEK1_LOCK, WEEK2_LOCK, WEEK4_LOCK, type Seed } from "./seed.ts";

let testDb: TestDb;
let seed: Seed;
let subjects = 0;
const def: Record<"topKills3" | "anyDeaths2" | "coachKills10", number> = { topKills3: 0, anyDeaths2: 0, coachKills10: 0 };

const HOUR = 3_600_000;
const FAR = new Date("2027-12-31T00:00:00Z");
const BEFORE_W1 = new Date(WEEK1_LOCK.getTime() - HOUR);
const BETWEEN_1_AND_2 = new Date(WEEK1_LOCK.getTime() + 86_400_000);
/** Week 2's last match is 2 h after its lock; the week is final 48 h later. */
const W2_FINAL = new Date(WEEK2_LOCK.getTime() + 2 * HOUR + 48 * HOUR + 60_000);

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  await replaceItemCatalog(testDb.sql, { competitionSlug: "lec", season: 2027 }, [
    { target: "player", role: "Top", stat: "kills", op: ">=", threshold: 3, tier: "green" },
    { target: "player", role: null, stat: "deaths", op: "<=", threshold: 2, tier: "green" },
    { target: "coach", role: null, stat: "kills", op: ">=", threshold: 10, tier: "green" },
  ]);
  const defs = await listItemDefinitions(testDb.sql, { competitionSlug: "lec" });
  def.topKills3 = defs.find((d) => d.role === "Top" && d.stat === "kills")!.id;
  def.anyDeaths2 = defs.find((d) => d.target === "player" && d.role === null)!.id;
  def.coachKills10 = defs.find((d) => d.target === "coach")!.id;
});

after(async () => {
  await testDb.cleanup();
});

async function member(): Promise<number> {
  const user = await findOrCreateUserByIdentity(testDb.sql, {
    provider: "discord",
    subject: `settlement-${subjects++}`,
    displayName: "Player",
    avatarUrl: null,
  });
  await joinCompetition(testDb.sql, user.id, "lec");
  return user.id;
}

/** Green copies of the cards, so each has one item slot. */
async function ownGreen(userId: number, cards: CardRef[]): Promise<void> {
  await addCardCopies(testDb.sql, { userId, competitionSlug: "lec" }, cards.map((card) => ({ card, tier: "green" as const })));
}

async function give(userId: number, definitionId: number): Promise<number> {
  const r = await addInventoryItems(testDb.sql, { userId, competitionSlug: "lec", now: BEFORE_W1 }, [
    { definitionId, source: "weekly", expiresAt: FAR },
  ]);
  return r.added[0].id;
}

async function equip(userId: number, week: Seed["week1"], slot: SlotName, item: number, now: Date): Promise<void> {
  const r = await equipItem(testDb.sql, userId, "lec", week, slot, item, now);
  assert.ok(r.ok, JSON.stringify(r));
}

async function statusOf(itemId: number): Promise<string> {
  const [row] = await testDb.sql<{ status: string }[]>`select status from inventory_items where id = ${itemId}`;
  return row.status;
}

async function refundsOf(userId: number): Promise<number> {
  const [{ n }] = await testDb.sql<{ n: number }[]>`
    select count(*)::int as n from inventory_items where user_id = ${userId} and source = 'refund'`;
  return n;
}

/** Ingests a game of a week-2 match where Charlie fields only its Mid (complete stats): Charlie's Top plays 0 games. */
async function ingestWeek2Game(leaguepediaMatchId: "w2a" | "w2b", opponent: "Alpha" | "Bravo"): Promise<void> {
  const [{ id: matchId }] = await testDb.sql<{ id: number }[]>`
    select id from matches where leaguepedia_match_id = ${leaguepediaMatchId}`;
  const gameId = await upsertGame(testDb.sql, {
    leaguepediaGameId: `${leaguepediaMatchId}-g1`,
    matchId,
    gameNumber: 1,
    playedAt: WEEK2_LOCK,
    winnerSide: 1,
    durationSeconds: 1800,
    patch: "27.2",
    teams: [
      { side: 1, teamId: seed.team[opponent], kills: 9, towers: 8, dragons: 2, barons: 1, riftHeralds: 1, inhibitors: 1, voidGrubs: 3 },
      { side: 2, teamId: seed.team.Charlie, kills: 4, towers: 2, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 1 },
    ],
  });
  await replaceGamePlayerStats(testDb.sql, gameId, [
    { playerId: seed.player("Charlie", "Mid"), teamId: seed.team.Charlie, role: "Mid", champion: "Champion", won: false,
      kills: 1, deaths: 3, assists: 2, cs: 220, gold: 9000, visionScore: 20, damageToChampions: 12000 },
  ]);
}

test("A3: no refund while a match of the card's team in the week has no ingested games; refunded once all are ingested", async () => {
  const userId = await member();
  const charlieTop = seed.player("Charlie", "Top");
  const beforeW2 = new Date(WEEK2_LOCK.getTime() - HOUR);
  await ownGreen(userId, [{ kind: "player", playerId: charlieTop }, { kind: "coach", teamId: seed.team.Charlie }]);
  assert.ok((await saveLineup(testDb.sql, userId, "lec", seed.week2, { slots: { Top: charlieTop }, coachTeamId: seed.team.Charlie }, beforeW2)).ok);
  const top = await give(userId, def.topKills3);
  const coach = await give(userId, def.coachKills10);
  await equip(userId, seed.week2, "Top", top, beforeW2);
  await equip(userId, seed.week2, "Coach", coach, beforeW2);

  // Week 2 is final but neither of Charlie's matches (w2a, w2b) has games yet: late ingestion, not 0 games.
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week2, W2_FINAL, userId), { consumed: 2, refunded: 0 });
  assert.equal(await statusOf(top), "consumed");
  assert.equal(await statusOf(coach), "consumed");
  assert.equal(await refundsOf(userId), 0);

  // One match ingested, the other still missing: still pending.
  await ingestWeek2Game("w2a", "Alpha");
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week2, W2_FINAL, userId), { consumed: 0, refunded: 0 });
  assert.equal(await statusOf(top), "consumed");
  assert.equal(await refundsOf(userId), 0);

  // Every match ingested: Charlie's Top really played 0 games (refunded); the coach's team played (kept consumed).
  await ingestWeek2Game("w2b", "Bravo");
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week2, W2_FINAL, userId), { consumed: 0, refunded: 1 });
  assert.equal(await statusOf(top), "refunded");
  assert.equal(await statusOf(coach), "consumed");
  assert.equal(await refundsOf(userId), 1);
});

test("A3: a card whose team has no match that week (bye) is refunded once the week is final", async () => {
  const userId = await member();
  await ownGreen(userId, [{ kind: "player", playerId: seed.player("Delta", "Support") }]);
  // Delta does not play week 2: a week-1 lineup carried over to week 2 keeps Delta's Support (flagged, not blocking).
  assert.ok((await saveLineup(testDb.sql, userId, "lec", seed.week1, { slots: { Support: seed.player("Delta", "Support") } }, BEFORE_W1)).ok);
  const item = await give(userId, def.anyDeaths2);
  await equip(userId, seed.week2, "Support", item, BETWEEN_1_AND_2);

  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week2, W2_FINAL, userId), { consumed: 1, refunded: 1 });
  assert.equal(await statusOf(item), "refunded");
  assert.equal(await refundsOf(userId), 1);
});

test("S6c: a refund whose original expiry has passed is stored expired, once, outside the cap; before expiry it stays available", async () => {
  const W2_LOCKED = new Date(WEEK2_LOCK.getTime() + HOUR);
  const refundOf = async (userId: number) => [
    ...(await testDb.sql<{ status: string; refundedFromId: number }[]>`
      select status, refunded_from_id as "refundedFromId" from inventory_items where user_id = ${userId} and source = 'refund'`),
  ];

  // Week 4 is the split's last week: the split (no playoffs) ends with its last match, 2027-02-07T18:00Z, and the week
  // is final 48 h later. An item granted in the split expires at that end; refunded after it, it arrives expired.
  const SPLIT_END = new Date(WEEK4_LOCK.getTime() + 2 * HOUR);
  const W4_LOCKED = new Date(WEEK4_LOCK.getTime() + HOUR);
  const W4_FINAL = new Date(SPLIT_END.getTime() + 48 * HOUR + 60_000);
  const late = await member();
  const deltaSupport = seed.player("Delta", "Support");
  await ownGreen(late, [{ kind: "player", playerId: deltaSupport }]);
  const beforeW4 = new Date(WEEK4_LOCK.getTime() - HOUR);
  assert.ok((await saveLineup(testDb.sql, late, "lec", seed.week4, { slots: { Support: deltaSupport } }, beforeW4)).ok);
  const [lateItem] = (await addInventoryItems(testDb.sql, { userId: late, competitionSlug: "lec", now: BEFORE_W1 }, [
    { definitionId: def.anyDeaths2, source: "weekly", expiresAt: SPLIT_END },
  ])).added;
  await equip(late, seed.week4, "Support", lateItem!.id, beforeW4);
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week4, W4_LOCKED, late), { consumed: 1, refunded: 0 });
  await addInventoryItems(
    testDb.sql,
    { userId: late, competitionSlug: "lec", now: W4_LOCKED },
    Array.from({ length: 15 }, () => ({ definitionId: def.topKills3, source: "daily" as const, expiresAt: FAR })),
  );
  // Delta fields only its Mid in week 4 (complete stats): Delta's Support played 0 games.
  const [{ id: matchId }] = await testDb.sql<{ id: number }[]>`select id from matches where leaguepedia_match_id = 'w4b'`;
  const gameId = await upsertGame(testDb.sql, {
    leaguepediaGameId: "w4b-g1", matchId, gameNumber: 1, playedAt: SPLIT_END, winnerSide: 1, durationSeconds: 1800, patch: "27.4",
    teams: [
      { side: 1, teamId: seed.team.Charlie, kills: 9, towers: 8, dragons: 2, barons: 1, riftHeralds: 1, inhibitors: 1, voidGrubs: 3 },
      { side: 2, teamId: seed.team.Delta, kills: 4, towers: 2, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 1 },
    ],
  });
  await replaceGamePlayerStats(testDb.sql, gameId, [
    { playerId: seed.player("Delta", "Mid"), teamId: seed.team.Delta, role: "Mid", champion: "Champion", won: false,
      kills: 1, deaths: 3, assists: 2, cs: 220, gold: 9000, visionScore: 20, damageToChampions: 12000 },
  ]);
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week4, W4_FINAL, late), { consumed: 0, refunded: 1 });
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week4, W4_FINAL, late), { consumed: 0, refunded: 0 });
  assert.equal(await statusOf(lateItem!.id), "refunded");
  assert.deepEqual(await refundOf(late), [{ status: "expired", refundedFromId: lateItem!.id }]);
  const [counts] = await testDb.sql<{ owned: number; discarded: number }[]>`
    select count(*) filter (where status in ('available', 'equipped'))::int as owned,
           count(*) filter (where status = 'discarded')::int as discarded
    from inventory_items where user_id = ${late}`;
  assert.deepEqual(counts, { owned: 15, discarded: 0 });

  // Delta has a bye in week 2 (refunded, as in the A3 bye case) and the item expires after the week is final: the
  // refund is available, as before.
  const early = await member();
  await ownGreen(early, [{ kind: "player", playerId: deltaSupport }]);
  assert.ok((await saveLineup(testDb.sql, early, "lec", seed.week1, { slots: { Support: deltaSupport } }, BEFORE_W1)).ok);
  const earlyItem = await give(early, def.anyDeaths2);
  await equip(early, seed.week2, "Support", earlyItem, BETWEEN_1_AND_2);
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week2, W2_LOCKED, early), { consumed: 1, refunded: 0 });
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week2, W2_FINAL, early), { consumed: 0, refunded: 1 });
  assert.deepEqual(await refundOf(early), [{ status: "available", refundedFromId: earlyItem }]);
});

test("B1 defense in depth: an item that is no longer in a lineup status is neither listed on the lineup nor scored", async () => {
  const userId = await member();
  const alphaTop = seed.player("Alpha", "Top");
  await ownGreen(userId, [{ kind: "player", playerId: alphaTop }]);
  const saved = await saveLineup(testDb.sql, userId, "lec", seed.week1, { slots: { Top: alphaTop } }, BEFORE_W1);
  assert.ok(saved.ok);
  const item = await give(userId, def.topKills3);
  await equip(userId, seed.week1, "Top", item, BEFORE_W1);
  const withItem = await scoreLineupForWeek(testDb.sql, saved.lineup.id);
  assert.equal(withItem.slots[0].items.length, 1, "Alpha's Top (4 kills) meets the goal while equipped");

  // A corrupted row (what the old discard race produced): the lineup still points to a discarded item.
  await testDb.sql`update inventory_items set status = 'discarded' where id = ${item}`;
  const read = await getLineupForWeek(testDb.sql, userId, "lec", seed.week1, BEFORE_W1);
  assert.deepEqual(read!.items.Top, []);
  const scored = await scoreLineupForWeek(testDb.sql, saved.lineup.id);
  assert.deepEqual(scored.slots[0].items, []);
  assert.ok(scored.slots[0].points < withItem.slots[0].points, "the discarded item's bonus is not counted");
});
