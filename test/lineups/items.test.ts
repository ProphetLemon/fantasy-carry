/** S5: per-slot card tiers, equipped items, consumption at the lock, refunds and item scoring (M3-3). */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { addCardCopies, type CardRef } from "../../src/collection/index.ts";
import { replaceGamePlayerStats, upsertGame } from "../../src/esports/repository.ts";
import type { Role } from "../../src/esports/types.ts";
import { defaultConfig, type Tier } from "../../src/game/config.ts";
import { scoreCard } from "../../src/game/scoring/index.ts";
import { addInventoryItems, listInventory, listItemDefinitions, replaceItemCatalog, type ItemStatus } from "../../src/items/index.ts";
import {
  competitionRanking,
  equipItem,
  getLineupForWeek,
  LineupWeekNotFoundError,
  materializeCarryOver,
  materializeItemSettlement,
  saveLineup,
  scoreLineupForWeek,
  unequipItem,
  WEEK_FINAL_AFTER_MS,
  type EquipResult,
  type LineupInput,
  type SlotName,
  type WeekLineup,
} from "../../src/lineups/index.ts";
import { FINAL_AFTER_MS } from "../../src/web/pages/format.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, WEEK1_LOCK, WEEK2_LOCK, type Seed } from "./seed.ts";

let testDb: TestDb;
let seed: Seed;
let subjects = 0;
const def: Record<string, number> = {};

const before1 = new Date(WEEK1_LOCK.getTime() - 1);
const between1and2 = new Date(WEEK1_LOCK.getTime() + 86_400_000);
const week1LastMatch = new Date(WEEK1_LOCK.getTime() + 2 * 3_600_000);
const final1 = new Date(week1LastMatch.getTime() + FINAL_AFTER_MS + 1);
const SPLIT_END = new Date("2027-03-31T00:00:00Z");
const GRANT_AT = new Date("2027-01-10T12:00:00Z");

/** Alpha's Top line in the seed's only week-1 game with stats. */
const alphaTopGame = { kills: 4, deaths: 1, assists: 6, cs: 250, gold: 12000, visionScore: 30, damageToChampions: 20000 };

before(async () => {
  testDb = await createTestDb({ migrate: true });
  const db = testDb.sql;
  seed = await seedLec(db);
  await replaceItemCatalog(db, { competitionSlug: "lec", season: 2027 }, [
    { target: "player", role: "Top", stat: "kills", op: ">=", threshold: 3, tier: "green" },
    { target: "player", role: "Top", stat: "kills", op: ">=", threshold: 10, tier: "gold" },
    { target: "player", role: "Mid", stat: "assists", op: ">=", threshold: 2, tier: "blue" },
    { target: "player", role: null, stat: "deaths", op: "<=", threshold: 2, tier: "green" },
    { target: "player", role: null, stat: "deaths", op: "<=", threshold: 1, tier: "purple" },
    { target: "coach", role: null, stat: "kills", op: ">=", threshold: 10, tier: "green" },
  ]);
  const byKey: Record<string, string> = {
    topKills3: "player:Top:kills:>=3:green",
    topKills10: "player:Top:kills:>=10:gold",
    midAssists2: "player:Mid:assists:>=2:blue",
    anyDeaths2: "player:any:deaths:<=2:green",
    anyDeaths1: "player:any:deaths:<=1:purple",
    coachKills10: "coach:any:kills:>=10:green",
  };
  const defs = await listItemDefinitions(db, { competitionSlug: "lec" });
  for (const [name, suffix] of Object.entries(byKey)) {
    def[name] = defs.find((d) => d.key.endsWith(suffix))!.id;
    assert.ok(def[name], `definition ${name}`);
  }

  // Week 1, Charlie–Delta: Charlie's Bot has one game whose stats are still unknown on Leaguepedia.
  const [{ id: matchId }] = await db<{ id: number }[]>`select id from matches where leaguepedia_match_id = 'w1b'`;
  const gameId = await upsertGame(db, {
    leaguepediaGameId: "w1b-g1",
    matchId,
    gameNumber: 1,
    playedAt: week1LastMatch,
    winnerSide: 1,
    durationSeconds: 1700,
    patch: "27.1",
    teams: [
      { side: 1, teamId: seed.team.Charlie, kills: 10, towers: 6, dragons: 2, barons: 1, riftHeralds: 1, inhibitors: 1, voidGrubs: 3 },
      { side: 2, teamId: seed.team.Delta, kills: 5, towers: 2, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 1 },
    ],
  });
  await replaceGamePlayerStats(db, gameId, [
    { playerId: seed.player("Charlie", "Bot"), teamId: seed.team.Charlie, role: "Bot", champion: "Champion", won: true, kills: null, deaths: 1, assists: 2, cs: 200, gold: 10000, visionScore: 20, damageToChampions: 15000 },
  ]);
});

after(async () => {
  await testDb.cleanup();
});

// --- Helpers ------------------------------------------------------------------------------

async function member(): Promise<number> {
  const user = await findOrCreateUserByIdentity(testDb.sql, {
    provider: "discord",
    subject: `items-${subjects++}`,
    displayName: "Player",
    avatarUrl: null,
  });
  await joinCompetition(testDb.sql, user.id, "lec");
  return user.id;
}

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

const playerCard = (team: "Alpha" | "Bravo" | "Charlie" | "Delta", role: Role): CardRef => ({ kind: "player", playerId: seed.player(team, role) });

async function own(userId: number, cards: [CardRef, Tier][]): Promise<void> {
  await addCardCopies(testDb.sql, { userId, competitionSlug: "lec" }, cards.map(([card, tier]) => ({ card, tier })));
}

/** A member with a complete week-1 lineup; `cards` are owned at the given tier before saving. */
async function lineupOwner(cards: [CardRef, Tier][] = []): Promise<number> {
  const userId = await member();
  await own(userId, cards);
  const saved = await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  return userId;
}

async function give(userId: number, name: string, count = 1, expiresAt = SPLIT_END): Promise<number[]> {
  const { added } = await addInventoryItems(
    testDb.sql,
    { userId, competitionSlug: "lec", now: GRANT_AT },
    Array.from({ length: count }, () => ({ definitionId: def[name], source: "daily" as const, expiresAt })),
  );
  return added.map((i) => i.id);
}

const equip = (userId: number, slot: SlotName, itemId: number, now = before1) =>
  equipItem(testDb.sql, userId, "lec", seed.week1, slot, itemId, now);
const unequip = (userId: number, itemId: number, now = before1) =>
  unequipItem(testDb.sql, userId, "lec", seed.week1, itemId, now);

function lineupOf(result: EquipResult): WeekLineup {
  assert.equal(result.ok, true, `expected success, got ${JSON.stringify(result)}`);
  if (!result.ok) throw new Error("unreachable");
  return result.lineup;
}

function rejected(result: EquipResult): string[] {
  assert.equal(result.ok, false, "expected a rejection");
  if (result.ok || result.reason !== "INVALID") throw new Error(`expected INVALID, got ${JSON.stringify(result)}`);
  return result.violations.map((v) => `${v.code}:${v.slot ?? ""}`).sort();
}

async function statusOf(userId: number, itemId: number): Promise<ItemStatus> {
  const all = await listInventory(testDb.sql, {
    userId,
    competitionSlug: "lec",
    statuses: ["available", "equipped", "consumed", "discarded", "expired", "refunded"],
  });
  return all.find((i) => i.id === itemId)!.status;
}

async function equippedCount(userId: number): Promise<number> {
  const [{ count }] = await testDb.sql<{ count: number }[]>`
    select count(*)::int as count from lineup_items li join lineups l on l.id = li.lineup_id where l.user_id = ${userId}`;
  return count;
}

// --- Per-slot card tier (S1 + S5) ---------------------------------------------------------

test("the lineup uses each card's current tier from the collection (gray by default) for slots and cost, and stores it per slot", async () => {
  const userId = await member();
  await own(userId, [[playerCard("Alpha", "Top"), "purple"], [playerCard("Bravo", "Mid"), "green"]]);
  const result = await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.lineup.slotTiers, { Top: "purple", Jungle: "gray", Mid: "green", Bot: "gray", Support: "gray", Coach: "gray" });
  assert.equal(result.lineup.cost, 8 + 2 + 3 + 2 + 2 + 2);

  const stored = await testDb.sql<{ slot: string; tier: string }[]>`
    select slot, tier from lineup_slots where lineup_id = ${result.lineup.id} order by slot`;
  assert.deepEqual([...stored], [
    { slot: "Bot", tier: "gray" },
    { slot: "Coach", tier: "gray" },
    { slot: "Jungle", tier: "gray" },
    { slot: "Mid", tier: "green" },
    { slot: "Support", tier: "gray" },
    { slot: "Top", tier: "purple" },
  ]);
  const read = await getLineupForWeek(testDb.sql, userId, "lec", seed.week1, before1);
  assert.deepEqual(read?.slotTiers, result.lineup.slotTiers);

  // A coach card is a collection card too.
  await own(userId, [[{ kind: "coach", teamId: seed.team.Delta }, "blue"]]);
  const again = await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1);
  assert.equal(again.ok && again.lineup.slotTiers.Coach, "blue");
});

test("the card tiers count towards the cost cap of 48: a lineup of high tiers is rejected with OVER_COST_CAP", async () => {
  const userId = await member();
  await own(userId, [
    [playerCard("Alpha", "Top"), "gold"],
    [playerCard("Alpha", "Jungle"), "gold"],
    [playerCard("Bravo", "Mid"), "gold"],
    [playerCard("Charlie", "Bot"), "gold"],
  ]);
  const result = await saveLineup(testDb.sql, userId, "lec", seed.week1, fullWeek1(), before1);
  assert.equal(result.ok, false);
  if (result.ok || result.reason !== "INVALID") return assert.fail(JSON.stringify(result));
  assert.deepEqual(result.violations.map((v) => v.code), ["OVER_COST_CAP"]);
  assert.equal(await getLineupForWeek(testDb.sql, userId, "lec", seed.week1, before1), null, "a rejected save stores nothing");
});

// --- Item slots by tier, role restriction, duplicates, cost cap ---------------------------

test("slots per tier: a gray card has none, green 1, blue 2; a rejected equip changes nothing", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "green"], [playerCard("Bravo", "Mid"), "blue"]]);
  const [a, c] = await give(userId, "anyDeaths2", 2);
  const [b] = await give(userId, "topKills3");
  const [assists] = await give(userId, "midAssists2");

  assert.deepEqual(rejected(await equip(userId, "Jungle", a)), ["TOO_MANY_ITEMS:Jungle"]);
  assert.equal(await statusOf(userId, a), "available");
  assert.equal(await equippedCount(userId), 0);

  assert.deepEqual(lineupOf(await equip(userId, "Top", a)).items.Top.map((i) => i.inventoryItemId), [a]);
  assert.deepEqual(rejected(await equip(userId, "Top", b)), ["TOO_MANY_ITEMS:Top"]);

  lineupOf(await equip(userId, "Mid", c));
  const midLineup = lineupOf(await equip(userId, "Mid", assists));
  assert.deepEqual(midLineup.items.Mid.map((i) => i.inventoryItemId), [c, assists]);
});

test("U5: a role item only goes on its role; a null-role item on any player slot; coach items only on the coach slot", async () => {
  const userId = await lineupOwner([
    [playerCard("Alpha", "Top"), "green"],
    [playerCard("Bravo", "Mid"), "green"],
    [{ kind: "coach", teamId: seed.team.Delta }, "green"],
  ]);
  const [topItem] = await give(userId, "topKills3");
  const [coachItem] = await give(userId, "coachKills10");
  const [anyItem, anyItem2] = await give(userId, "anyDeaths2", 2);

  assert.deepEqual(rejected(await equip(userId, "Mid", topItem)), ["ITEM_ROLE_MISMATCH:Mid"]);
  assert.deepEqual(rejected(await equip(userId, "Coach", topItem)), ["ITEM_ROLE_MISMATCH:Coach"]);
  assert.deepEqual(rejected(await equip(userId, "Top", coachItem)), ["ITEM_ROLE_MISMATCH:Top"]);
  assert.deepEqual(rejected(await equip(userId, "Coach", anyItem)), ["ITEM_ROLE_MISMATCH:Coach"]);
  assert.equal(await equippedCount(userId), 0);

  lineupOf(await equip(userId, "Top", topItem));
  lineupOf(await equip(userId, "Coach", coachItem));
  lineupOf(await equip(userId, "Mid", anyItem));
  assert.equal(await statusOf(userId, anyItem2), "available");
});

test("the same item definition cannot be equipped twice on one card (but may be on two cards)", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "blue"], [playerCard("Alpha", "Jungle"), "green"]]);
  const [first, second, third] = await give(userId, "anyDeaths2", 3);
  lineupOf(await equip(userId, "Top", first));
  assert.deepEqual(rejected(await equip(userId, "Top", second)), ["DUPLICATE_ITEM_ON_CARD:Top"]);
  assert.equal(await statusOf(userId, second), "available");
  lineupOf(await equip(userId, "Jungle", third));
});

test("cost cap: card + item costs count; reaching exactly 48 is allowed, going over is OVER_COST_CAP", async () => {
  // gold 12 x3 + blue 5 + gray 2 + gray 2 = 45
  const userId = await lineupOwner([
    [playerCard("Alpha", "Top"), "gold"],
    [playerCard("Alpha", "Jungle"), "gold"],
    [playerCard("Bravo", "Mid"), "gold"],
    [playerCard("Charlie", "Bot"), "blue"],
  ]);
  const [purple] = await give(userId, "anyDeaths1"); // cost 3 -> 48
  const [green] = await give(userId, "anyDeaths2"); // cost 1 -> 49
  const opened = lineupOf(await equip(userId, "Top", purple));
  assert.equal(opened.cost, 48);
  assert.deepEqual(rejected(await equip(userId, "Jungle", green)), ["OVER_COST_CAP:"]);
  assert.equal(await statusOf(userId, green), "available");
  assert.equal(await equippedCount(userId), 1);
});

test("equipping needs an owned, available, unexpired item on a filled slot; every rejection changes nothing", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "blue"]]);
  const other = await lineupOwner([[playerCard("Alpha", "Top"), "blue"]]);
  const [mine] = await give(userId, "anyDeaths2");
  const [theirs] = await give(other, "anyDeaths2");
  const [soonExpired] = await give(userId, "topKills3", 1, new Date("2027-01-15T00:00:00Z"));

  assert.deepEqual(rejected(await equip(userId, "Top", theirs)), ["ITEM_NOT_FOUND:Top"]);
  assert.deepEqual(rejected(await equip(userId, "Top", 2_000_000_000)), ["ITEM_NOT_FOUND:Top"]);
  assert.deepEqual(rejected(await equip(userId, "Top", soonExpired)), ["ITEM_EXPIRED:Top"]);
  assert.equal(await statusOf(other, theirs), "available");

  const outsider = await findOrCreateUserByIdentity(testDb.sql, { provider: "google", subject: "items-outsider", displayName: "O", avatarUrl: null });
  assert.deepEqual(await equip(outsider.id, "Top", mine), { ok: false, reason: "NOT_MEMBER" });

  const noLineup = await member();
  const [stray] = await give(noLineup, "anyDeaths2");
  assert.deepEqual(rejected(await equip(noLineup, "Top", stray)), ["EMPTY_SLOT:Top"]);

  const draft = await member();
  await saveLineup(testDb.sql, draft, "lec", seed.week1, { slots: { Top: seed.player("Alpha", "Top") } }, before1);
  const [forBot] = await give(draft, "anyDeaths2");
  assert.deepEqual(rejected(await equip(draft, "Bot", forBot)), ["EMPTY_SLOT:Bot"]);

  assert.equal(await statusOf(userId, mine), "available");
  await assert.rejects(
    equipItem(testDb.sql, userId, "lec", { tournamentId: seed.tournamentId, weekLabel: "Week 99" }, "Top", mine, before1),
    LineupWeekNotFoundError,
  );
});

test("an equip of a tier-up made after the save uses the new tier", async () => {
  const userId = await lineupOwner();
  const [item] = await give(userId, "anyDeaths2");
  assert.deepEqual(rejected(await equip(userId, "Top", item)), ["TOO_MANY_ITEMS:Top"]);
  await own(userId, [[playerCard("Alpha", "Top"), "green"]]);
  const lineup = lineupOf(await equip(userId, "Top", item));
  assert.equal(lineup.slotTiers.Top, "green");
});

// --- Unequip (U6) and the lock ------------------------------------------------------------

test("U6: unequipping before the lock returns the item to available, and it can be equipped again", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "green"]]);
  const [item] = await give(userId, "anyDeaths2");
  lineupOf(await equip(userId, "Top", item));
  assert.equal(await statusOf(userId, item), "equipped");

  const after = lineupOf(await unequip(userId, item));
  assert.deepEqual(after.items.Top, []);
  assert.equal(await statusOf(userId, item), "available");
  assert.equal(await equippedCount(userId), 0);

  assert.deepEqual(rejected(await unequip(userId, item)), ["ITEM_NOT_EQUIPPED:"], "not equipped any more");
  lineupOf(await equip(userId, "Top", item));
  assert.equal(await statusOf(userId, item), "equipped");
});

test("from the lock on, equipping and unequipping are rejected and nothing changes", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "blue"]]);
  const [equipped, spare] = await give(userId, "anyDeaths2", 2);
  lineupOf(await equip(userId, "Top", equipped));

  for (const now of [WEEK1_LOCK, new Date(WEEK1_LOCK.getTime() + 60_000)]) {
    assert.deepEqual(await equip(userId, "Top", spare, now), { ok: false, reason: "LOCKED", lockAt: WEEK1_LOCK });
    assert.deepEqual(await unequip(userId, equipped, now), { ok: false, reason: "LOCKED", lockAt: WEEK1_LOCK });
  }
  assert.equal(await statusOf(userId, equipped), "equipped");
  assert.equal(await statusOf(userId, spare), "available");
  assert.equal(await equippedCount(userId), 1);
});

test("saving the lineup keeps items on unchanged cards and returns the items of replaced cards to the inventory", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "green"], [playerCard("Alpha", "Jungle"), "green"]]);
  const [onTop, onJungle] = await give(userId, "anyDeaths2", 2);
  lineupOf(await equip(userId, "Top", onTop));
  lineupOf(await equip(userId, "Jungle", onJungle));

  const input = fullWeek1();
  input.slots.Jungle = seed.player("Charlie", "Jungle");
  const saved = await saveLineup(testDb.sql, userId, "lec", seed.week1, input, before1);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  if (!saved.ok) return;
  assert.deepEqual(saved.lineup.items.Top.map((i) => i.inventoryItemId), [onTop]);
  assert.deepEqual(saved.lineup.items.Jungle, []);
  assert.equal(await statusOf(userId, onTop), "equipped");
  assert.equal(await statusOf(userId, onJungle), "available");
  assert.equal(await equippedCount(userId), 1);
});

test("equipping works on a carried-over lineup before its week locks", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "green"]]);
  const [item] = await give(userId, "anyDeaths2");
  const week2 = await equipItem(testDb.sql, userId, "lec", seed.week2, "Top", item, between1and2);
  assert.equal(lineupOf(week2).copiedFromLineupId !== null, true);
  assert.equal(lineupOf(week2).items.Top.length, 1);
});

test("two concurrent equips of the same item: exactly one succeeds", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "green"], [playerCard("Alpha", "Jungle"), "green"]]);
  const [item] = await give(userId, "anyDeaths2");
  const results = await Promise.all([equip(userId, "Top", item), equip(userId, "Jungle", item), equip(userId, "Top", item)]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  for (const r of results.filter((r) => !r.ok)) assert.deepEqual(rejected(r).map((c) => c.split(":")[0]), ["ITEM_NOT_AVAILABLE"]);
  assert.equal(await equippedCount(userId), 1);
  assert.equal(await statusOf(userId, item), "equipped");
});

// --- Consumption at the lock and refunds (U6, §5) -----------------------------------------

async function settledOwner(): Promise<{ userId: number; top: number; support: number }> {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "green"], [playerCard("Delta", "Support"), "green"]]);
  const [top] = await give(userId, "topKills3");
  const [support] = await give(userId, "anyDeaths2");
  lineupOf(await equip(userId, "Top", top));
  lineupOf(await equip(userId, "Support", support));
  return { userId, top, support };
}

test("equipped items are consumed at the lock, idempotently, and never before it", async () => {
  const { userId, top, support } = await settledOwner();
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week1, before1, userId), { consumed: 0, refunded: 0 });
  assert.equal(await statusOf(userId, top), "equipped");

  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week1, WEEK1_LOCK, userId), { consumed: 2, refunded: 0 });
  assert.equal(await statusOf(userId, top), "consumed");
  assert.equal(await statusOf(userId, support), "consumed");
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week1, between1and2, userId), { consumed: 0, refunded: 0 });
  const results = await Promise.all([1, 2, 3].map(() => materializeItemSettlement(testDb.sql, "lec", seed.week1, between1and2, userId)));
  assert.deepEqual(results, [1, 2, 3].map(() => ({ consumed: 0, refunded: 0 })));
  assert.equal(await equippedCount(userId), 2, "the lineup keeps its items as history");
});

test("reading the locked week materializes the consumption without a scheduler", async () => {
  const { userId, top } = await settledOwner();
  const read = await getLineupForWeek(testDb.sql, userId, "lec", seed.week1, between1and2);
  assert.equal(read?.items.Top[0].status, "consumed");
  assert.equal(await statusOf(userId, top), "consumed");
});

test("an item on a card whose player played 0 games is refunded once the week is final, exactly once", async () => {
  const { userId, top, support } = await settledOwner();
  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week1, between1and2, userId), { consumed: 2, refunded: 0 });
  assert.equal(await statusOf(userId, support), "consumed", "not refunded before the week is final");

  const results = await Promise.all([1, 2, 3].map(() => materializeItemSettlement(testDb.sql, "lec", seed.week1, final1, userId)));
  assert.equal(results.reduce((sum, r) => sum + r.refunded, 0), 1);
  assert.equal(await statusOf(userId, support), "refunded");
  assert.equal(await statusOf(userId, top), "consumed", "the player played: no refund");

  const available = await listInventory(testDb.sql, { userId, competitionSlug: "lec", statuses: ["available"] });
  assert.equal(available.length, 1);
  assert.equal(available[0].source, "refund");
  assert.equal(available[0].refundedFromId, support);
  assert.equal(available[0].definition.id, def.anyDeaths2);
  assert.equal(available[0].expiresAt.getTime(), SPLIT_END.getTime());

  assert.deepEqual(await materializeItemSettlement(testDb.sql, "lec", seed.week1, final1, userId), { consumed: 0, refunded: 0 });
  assert.equal((await listInventory(testDb.sql, { userId, competitionSlug: "lec", statuses: ["available"] })).length, 1);
});

test("a refund waits while the player's only stats of the week are still unknown", async () => {
  const userId = await lineupOwner([[playerCard("Charlie", "Bot"), "green"]]);
  const [item] = await give(userId, "anyDeaths2");
  lineupOf(await equip(userId, "Bot", item));
  const settled = await materializeItemSettlement(testDb.sql, "lec", seed.week1, final1, userId);
  assert.deepEqual(settled, { consumed: 1, refunded: 0 });
  assert.equal(await statusOf(userId, item), "consumed");
});

test("the week is final after the same 48 hours as the results pages", () => {
  assert.equal(WEEK_FINAL_AFTER_MS, FINAL_AFTER_MS);
});

// --- Carry-over (U4) copies cards and tiers, not items ------------------------------------

test("carry-over copies the cards and their tiers but never the (consumed) items", async () => {
  const userId = await lineupOwner([[playerCard("Alpha", "Top"), "purple"]]);
  const [item] = await give(userId, "topKills3");
  lineupOf(await equip(userId, "Top", item));

  await materializeItemSettlement(testDb.sql, "lec", seed.week1, between1and2, userId);
  await materializeCarryOver(testDb.sql, "lec", seed.week2, between1and2);
  const week2 = await getLineupForWeek(testDb.sql, userId, "lec", seed.week2, between1and2);
  assert.ok(week2 && week2.copiedFromLineupId !== null);
  assert.equal(week2.slots.Top, seed.player("Alpha", "Top"));
  assert.equal(week2.slotTiers.Top, "purple");
  assert.deepEqual(week2.items, { Top: [], Jungle: [], Mid: [], Bot: [], Support: [], Coach: [] });
  assert.equal(week2.cost, 8 + 2 * 5);
  assert.equal(await statusOf(userId, item), "consumed");
  const [{ count }] = await testDb.sql<{ count: number }[]>`select count(*)::int as count from lineup_items where lineup_id = ${week2.id}`;
  assert.equal(count, 0);
  assert.ok(week2.lockAt!.getTime() === WEEK2_LOCK.getTime());
});

// --- Scoring and ranking with item bonuses ------------------------------------------------

test("scoring adds the bonus of a hit item and nothing for a miss, via scoreCard; the ranking includes it", async () => {
  const withItems = await lineupOwner([[playerCard("Alpha", "Top"), "blue"]]);
  const without = await lineupOwner([[playerCard("Alpha", "Top"), "blue"]]);
  const [hit] = await give(withItems, "topKills3"); // average kills 4 >= 3: +3
  const [miss] = await give(withItems, "topKills10"); // 4 < 10: +0
  lineupOf(await equip(withItems, "Top", hit));
  lineupOf(await equip(withItems, "Top", miss));

  const lineupId = (await getLineupForWeek(testDb.sql, withItems, "lec", seed.week1, before1))!.id;
  const score = await scoreLineupForWeek(testDb.sql, lineupId);
  const expected = scoreCard(
    {
      role: "Top",
      games: [alphaTopGame],
      items: [
        { tier: "green", goal: { stat: "kills", op: ">=", value: 3 } },
        { tier: "gold", goal: { stat: "kills", op: ">=", value: 10 } },
      ],
    },
    defaultConfig.scoring,
  );
  const top = score.slots.find((s) => s.slot === "Top")!;
  assert.equal(top.points, expected.total);
  assert.equal(top.points, expected.base + defaultConfig.scoring.itemBonus.green);
  assert.deepEqual(top.items.map((i) => ({ id: i.inventoryItemId, hit: i.hit, bonus: i.bonus })), [
    { id: hit, hit: true, bonus: defaultConfig.scoring.itemBonus.green },
    { id: miss, hit: false, bonus: 0 },
  ]);

  const plainId = (await getLineupForWeek(testDb.sql, without, "lec", seed.week1, before1))!.id;
  const plain = await scoreLineupForWeek(testDb.sql, plainId);
  assert.equal(score.total - plain.total, defaultConfig.scoring.itemBonus.green);

  const ranking = await competitionRanking(testDb.sql, "lec", 2027, seed.week1, between1and2);
  const totalOf = (userId: number) => ranking.find((r) => r.userId === userId)!.total;
  assert.equal(totalOf(withItems) - totalOf(without), defaultConfig.scoring.itemBonus.green);
});
