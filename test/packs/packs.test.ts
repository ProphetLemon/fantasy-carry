import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteUser, findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { getCardTiers, getCollection, hashProviderIdentity, hasWelcomeClaim } from "../../src/collection/index.ts";
import { addInventoryItems, INVENTORY_CAP, listInventory, listItemDefinitions } from "../../src/items/index.ts";
import { saveLineup } from "../../src/lineups/index.ts";
import {
  claimDailyCard,
  drawDailyCard,
  drawPack,
  drawWelcomePack,
  grantFinalWeeklyPacks,
  grantWeeklyPacks,
  grantWelcomePack,
  listPacks,
  loadPackPool,
  openPack,
  type DrawnCard,
  type PackCard,
} from "../../src/packs/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { WEEK1_LOCK, WEEK2_LOCK, type Seed } from "../lineups/seed.ts";
import { newMember, SECRET, seedPacks } from "./helpers.ts";

let db: TestDb;
let seed: Seed;

const HOUR = 3_600_000;
/** Week 1's last match is 2 h after its lock; it is final 48 h later. */
const WEEK1_LAST = new Date(WEEK1_LOCK.getTime() + 2 * HOUR);
/** The split (seeded tournament) ends with its last match: week 4, 2 h after its lock. */
const SPLIT_END = new Date("2027-02-07T18:00:00Z");
const BEFORE_SPLIT = new Date("2027-01-10T12:00:00Z");

const drawnOf = (cards: readonly PackCard[]): DrawnCard[] =>
  cards.map((c) => (c.kind === "item" ? { kind: "item", definitionId: c.definitionId, tier: c.tier } : c));

async function packCount(userId: number): Promise<number> {
  const [{ n }] = await db.sql<{ n: number }[]>`select count(*)::int as n from packs where user_id = ${userId}`;
  return n;
}

before(async () => {
  db = await createTestDb({ migrate: true });
  seed = await seedPacks(db.sql);
});

after(async () => {
  await db?.cleanup();
});

describe("welcome pack (S4, U11)", () => {
  it("grants one unopened welcome pack; opening gives 1 blue + 2 green roster players and 1 green item", async () => {
    const user = await newMember(db.sql);
    const identityHash = hashProviderIdentity("discord", user.subject, SECRET);
    const granted = await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "lec", identityHash, now: BEFORE_SPLIT });
    assert.equal(granted.granted, true);
    if (!granted.granted) return;
    assert.equal(granted.pack.source, "welcome");
    assert.equal(granted.pack.openedAt, null);
    assert.equal(granted.pack.contents, null);
    // Nothing is granted before opening.
    assert.deepEqual(await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" }), []);

    const opened = await openPack(db.sql, { userId: user.id, competitionSlug: "lec", packId: granted.pack.id, now: BEFORE_SPLIT });
    assert.ok(opened.ok);
    assert.equal(opened.opened, true);
    const cards = opened.pack.contents.cards;
    assert.deepEqual(cards.map((c) => [c.kind, c.tier]), [["card", "blue"], ["card", "green"], ["card", "green"], ["item", "green"]]);
    const playerCards = cards.flatMap((c) => (c.kind === "card" ? [c.card] : []));
    const rosterPlayers = new Set((["Alpha", "Bravo", "Charlie", "Delta"] as const).flatMap((t) => (["Top", "Jungle", "Mid", "Bot", "Support"] as const).map((r) => seed.player(t, r))));
    for (const card of playerCards) assert.ok(card.kind === "player" && rosterPlayers.has(card.playerId));
    assert.deepEqual(await getCardTiers(db.sql, { userId: user.id, competitionSlug: "lec" }, playerCards), ["blue", "green", "green"]);

    const inventory = await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" });
    assert.equal(inventory.length, 1);
    const item = cards[3];
    assert.equal(item.kind, "item");
    assert.equal(inventory[0].id, item.kind === "item" ? item.inventoryItemId : -1);
    assert.equal(inventory[0].source, "welcome");
    assert.equal(inventory[0].definition.tier, "green");
    assert.deepEqual(inventory[0].expiresAt, SPLIT_END);
  });

  it("never grants a second welcome pack to the same identity, even after deleting the account", async () => {
    const user = await newMember(db.sql, ["lec", "les"]);
    const identityHash = hashProviderIdentity("discord", user.subject, SECRET);
    const first = await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "lec", identityHash, now: BEFORE_SPLIT });
    assert.equal(first.granted, true);
    assert.deepEqual(await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "lec", identityHash, now: BEFORE_SPLIT }), {
      granted: false,
      reason: "ALREADY_CLAIMED",
    });
    // Per competition: LES still gets its own.
    assert.equal((await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "les", identityHash, now: BEFORE_SPLIT })).granted, true);
    assert.equal(await packCount(user.id), 2);

    await deleteUser(db.sql, user.id);
    const again = await findOrCreateUserByIdentity(db.sql, { provider: "discord", subject: user.subject, displayName: "Back", avatarUrl: null });
    await joinCompetition(db.sql, again.id, "lec");
    assert.deepEqual(await grantWelcomePack(db.sql, { userId: again.id, competitionSlug: "lec", identityHash, now: BEFORE_SPLIT }), {
      granted: false,
      reason: "ALREADY_CLAIMED",
    });
    assert.equal(await packCount(again.id), 0);
  });

  it("rejects a non-member without recording the identity", async () => {
    const user = await newMember(db.sql, []);
    const identityHash = hashProviderIdentity("discord", user.subject, SECRET);
    assert.deepEqual(await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "lec", identityHash, now: BEFORE_SPLIT }), {
      granted: false,
      reason: "NOT_MEMBER",
    });
    assert.equal(await hasWelcomeClaim(db.sql, identityHash, "lec"), false);
  });
});

describe("openPack (S4)", () => {
  it("opens a weekly pack into 5 cards from the stored seed, adding copies and items (audit: re-deriving matches)", async () => {
    const user = await newMember(db.sql);
    const [pack] = await db.sql<{ id: number }[]>`
      insert into packs (user_id, competition_id, source, period, seed, created_at)
      select ${user.id}, id, 'weekly', 'audit', 2027, ${BEFORE_SPLIT} from competitions where slug = 'lec'
      returning id`;
    const opened = await openPack(db.sql, { userId: user.id, competitionSlug: "lec", packId: pack.id, now: BEFORE_SPLIT });
    assert.ok(opened.ok && opened.opened);
    assert.equal(opened.pack.seed, 2027);
    assert.deepEqual(opened.pack.openedAt, BEFORE_SPLIT);
    const pool = await loadPackPool(db.sql, "lec");
    assert.deepEqual(drawnOf(opened.pack.contents.cards), drawPack(2027, pool));

    const cards = opened.pack.contents.cards.flatMap((c) => (c.kind === "card" ? [c] : []));
    const items = opened.pack.contents.cards.flatMap((c) => (c.kind === "item" ? [c] : []));
    const collection = await getCollection(db.sql, { userId: user.id, competitionSlug: "lec", season: 2027 });
    const copies = collection.reduce((sum, c) => sum + Object.values(c.copies).reduce((a, b) => a + b, 0), 0);
    assert.equal(copies, cards.length);
    const inventory = await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" });
    assert.deepEqual(inventory.map((i) => i.id).sort(), items.map((i) => i.inventoryItemId).sort());
    for (const item of inventory) assert.equal(item.source, "weekly");
  });

  it("returns the same result when opened twice and grants nothing more", async () => {
    const user = await newMember(db.sql);
    const identityHash = hashProviderIdentity("discord", user.subject, SECRET);
    const granted = await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "lec", identityHash, now: BEFORE_SPLIT });
    assert.ok(granted.granted);
    const first = await openPack(db.sql, { userId: user.id, competitionSlug: "lec", packId: granted.pack.id, now: BEFORE_SPLIT });
    const second = await openPack(db.sql, { userId: user.id, competitionSlug: "lec", packId: granted.pack.id, now: new Date(BEFORE_SPLIT.getTime() + HOUR) });
    assert.ok(first.ok && second.ok);
    assert.equal(second.opened, false);
    assert.deepEqual(second.pack, first.pack);
    assert.equal((await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" })).length, 1);
    const collection = await getCollection(db.sql, { userId: user.id, competitionSlug: "lec", season: 2027 });
    assert.equal(collection.reduce((sum, c) => sum + c.copies.blue + c.copies.green, 0), 3);
  });

  it("reports the items discarded by the 15-item cap (U10)", async () => {
    const user = await newMember(db.sql);
    const blue = (await listItemDefinitions(db.sql, { competitionSlug: "lec" })).find((d) => d.tier === "blue")!;
    await addInventoryItems(
      db.sql,
      { userId: user.id, competitionSlug: "lec", now: BEFORE_SPLIT },
      Array.from({ length: INVENTORY_CAP }, () => ({ definitionId: blue.id, source: "daily" as const, expiresAt: SPLIT_END })),
    );
    const granted = await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "lec", identityHash: hashProviderIdentity("discord", user.subject, SECRET), now: BEFORE_SPLIT });
    assert.ok(granted.granted);
    const opened = await openPack(db.sql, { userId: user.id, competitionSlug: "lec", packId: granted.pack.id, now: BEFORE_SPLIT });
    assert.ok(opened.ok);
    const item = opened.pack.contents.cards[3];
    assert.ok(item.kind === "item");
    // The new green item is the lowest tier: it is the one discarded.
    assert.deepEqual(opened.pack.contents.discarded, [{ inventoryItemId: item.inventoryItemId, definitionId: item.definitionId, tier: "green" }]);
    assert.equal((await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" })).length, INVENTORY_CAP);
  });

  it("does not open another user's pack", async () => {
    const owner = await newMember(db.sql);
    const other = await newMember(db.sql);
    const granted = await grantWelcomePack(db.sql, { userId: owner.id, competitionSlug: "lec", identityHash: hashProviderIdentity("discord", owner.subject, SECRET), now: BEFORE_SPLIT });
    assert.ok(granted.granted);
    assert.deepEqual(await openPack(db.sql, { userId: other.id, competitionSlug: "lec", packId: granted.pack.id, now: BEFORE_SPLIT }), { ok: false, reason: "NOT_FOUND" });
    assert.deepEqual(await openPack(db.sql, { userId: owner.id, competitionSlug: "les", packId: granted.pack.id, now: BEFORE_SPLIT }), { ok: false, reason: "NOT_FOUND" });
    const [pack] = await listPacks(db.sql, { userId: owner.id, competitionSlug: "lec" });
    assert.equal(pack.openedAt, null);
  });
});

describe("daily card (S4, U8)", () => {
  const at = (iso: string) => new Date(iso);

  it("grants one card per UTC day, stored for audit and added to the collection or inventory", async () => {
    const user = await newMember(db.sql);
    const claim = await claimDailyCard(db.sql, { userId: user.id, competitionSlug: "lec", now: at("2027-01-10T23:59:00Z") });
    assert.ok(claim.granted);
    assert.equal(claim.streak, 1);
    assert.deepEqual(await claimDailyCard(db.sql, { userId: user.id, competitionSlug: "lec", now: at("2027-01-10T00:00:00Z") }), {
      granted: false,
      reason: "ALREADY_CLAIMED",
      streak: 1,
    });

    const [pack] = await listPacks(db.sql, { userId: user.id, competitionSlug: "lec" });
    assert.equal(pack.id, claim.packId);
    assert.equal(pack.source, "daily");
    assert.equal(pack.period, "2027-01-10");
    assert.deepEqual(pack.contents?.cards, [claim.card]);
    assert.deepEqual(drawnOf([claim.card]), [drawDailyCard(pack.seed, await loadPackPool(db.sql, "lec"))]);
    if (claim.card.kind === "item") {
      const [item] = await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" });
      assert.equal(item.id, claim.card.inventoryItemId);
      assert.equal(item.source, "daily");
    } else {
      assert.deepEqual(await getCardTiers(db.sql, { userId: user.id, competitionSlug: "lec" }, [claim.card.card]), [claim.card.tier]);
    }

    // The next UTC day starts at 00:00 UTC.
    const next = await claimDailyCard(db.sql, { userId: user.id, competitionSlug: "lec", now: at("2027-01-11T00:00:00Z") });
    assert.ok(next.granted);
    assert.equal(next.streak, 2);
    assert.equal(await packCount(user.id), 2);
  });

  it("keeps the streak over one missed day and resets it after two", async () => {
    const user = await newMember(db.sql);
    const streak = async (iso: string) => {
      const claim = await claimDailyCard(db.sql, { userId: user.id, competitionSlug: "lec", now: at(iso) });
      assert.ok(claim.granted);
      return claim.streak;
    };
    assert.equal(await streak("2027-01-01T08:00:00Z"), 1);
    assert.equal(await streak("2027-01-02T08:00:00Z"), 2);
    assert.equal(await streak("2027-01-04T08:00:00Z"), 3); // 3rd missed: tolerated
    assert.equal(await streak("2027-01-07T08:00:00Z"), 1); // 5th and 6th missed: reset
  });

  it("rejects a non-member", async () => {
    const user = await newMember(db.sql, []);
    assert.deepEqual(await claimDailyCard(db.sql, { userId: user.id, competitionSlug: "lec", now: BEFORE_SPLIT }), { granted: false, reason: "NOT_MEMBER" });
  });
});

describe("weekly packs (S4, U9)", () => {
  it("grants nothing until the week is final (48 h after its last match), then 1 pack per member with a lineup + 1 extra above the average, once", async () => {
    const strong = await newMember(db.sql);
    const weak = await newMember(db.sql);
    const idle = await newMember(db.sql);
    const beforeLock = new Date(WEEK1_LOCK.getTime() - HOUR);
    // Alpha played (and won) the week's only game with stats; Bravo lost it.
    assert.ok((await saveLineup(db.sql, strong.id, "lec", seed.week1, { slots: { Top: seed.player("Alpha", "Top") } }, beforeLock)).ok);
    assert.ok((await saveLineup(db.sql, weak.id, "lec", seed.week1, { slots: { Top: seed.player("Bravo", "Top") } }, beforeLock)).ok);

    const notFinal = new Date(WEEK1_LAST.getTime() + 48 * HOUR);
    assert.deepEqual(await grantWeeklyPacks(db.sql, { competitionSlug: "lec", week: seed.week1, now: notFinal }), { status: "NOT_FINAL" });
    assert.equal(await packCount(strong.id), 0);

    const final = new Date(WEEK1_LAST.getTime() + 48 * HOUR + 1);
    const result = await grantWeeklyPacks(db.sql, { competitionSlug: "lec", week: seed.week1, now: final });
    assert.equal(result.status, "GRANTED");
    if (result.status !== "GRANTED") return;
    // Other tests' members may also have week 1 lineups; these three are checked by user.
    assert.ok(result.weekly >= 2 && result.extra >= 1);
    const sources = async (userId: number) =>
      (await listPacks(db.sql, { userId, competitionSlug: "lec" })).map((p) => [p.source, p.period, p.openedAt]);
    const period = `${seed.tournamentId}:Week 1`;
    assert.deepEqual(await sources(strong.id), [["weekly", period, null], ["extra", period, null]]);
    assert.deepEqual(await sources(weak.id), [["weekly", period, null]]);
    assert.deepEqual(await sources(idle.id), []);

    // Re-runs grant nothing new.
    assert.deepEqual(await grantWeeklyPacks(db.sql, { competitionSlug: "lec", week: seed.week1, now: final }), { status: "ALREADY_GRANTED" });
    assert.deepEqual(await grantFinalWeeklyPacks(db.sql, { competitionSlug: "lec", season: 2027, now: final }), []);
    assert.equal(await packCount(strong.id), 2);
  });

  it("grants every final week of a season lazily, skipping weeks already granted", async () => {
    const member = await newMember(db.sql);
    const beforeLock = new Date(WEEK2_LOCK.getTime() - HOUR);
    assert.ok((await saveLineup(db.sql, member.id, "lec", seed.week2, { slots: { Top: seed.player("Alpha", "Top") } }, beforeLock)).ok);
    const week2Final = new Date(WEEK2_LOCK.getTime() + 2 * HOUR + 48 * HOUR + 1);
    const granted = await grantFinalWeeklyPacks(db.sql, { competitionSlug: "lec", season: 2027, now: week2Final });
    assert.deepEqual(granted.map((g) => g.week), [seed.week2]);
    // Week 2 has no stats: every lineup (carried-over ones too) scores 0, nobody is above the average.
    assert.deepEqual((await listPacks(db.sql, { userId: member.id, competitionSlug: "lec" })).map((p) => p.source), ["weekly"]);
  });
});
