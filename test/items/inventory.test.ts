import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteUser, findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { addCardCopies } from "../../src/collection/index.ts";
import type { ItemTier } from "../../src/game/config.ts";
import {
  addInventoryItems,
  expireInventoryItems,
  INVENTORY_CAP,
  listInventory,
  listItemDefinitions,
  replaceItemCatalog,
  type InventoryItem,
} from "../../src/items/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";

let db: TestDb;
let definition: Record<ItemTier, number>;
let userCount = 0;

const SPLIT_END = new Date("2027-03-31T00:00:00Z");
const day = (n: number) => new Date(Date.UTC(2027, 0, n, 12));

async function newMember(): Promise<number> {
  userCount += 1;
  const user = await findOrCreateUserByIdentity(db.sql, {
    provider: "google",
    subject: `inventory-${userCount}`,
    displayName: `Hoarder ${userCount}`,
    avatarUrl: null,
  });
  await joinCompetition(db.sql, user.id, "lec");
  return user.id;
}

const summary = (items: readonly InventoryItem[]) => items.map((i) => ({ tier: i.definition.tier, acquiredAt: i.acquiredAt, status: i.status }));

before(async () => {
  db = await createTestDb({ migrate: true });
  await replaceItemCatalog(db.sql, { competitionSlug: "lec", season: 2026 }, [
    { target: "player", role: "Top", stat: "kills", op: ">=", threshold: 2, tier: "green" },
    { target: "player", role: "Top", stat: "kills", op: ">=", threshold: 3, tier: "blue" },
    { target: "player", role: "Top", stat: "kills", op: ">=", threshold: 3.5, tier: "purple" },
    { target: "player", role: "Top", stat: "kills", op: ">=", threshold: 4.5, tier: "gold" },
  ]);
  const defs = await listItemDefinitions(db.sql, { competitionSlug: "lec" });
  definition = Object.fromEntries(defs.map((d) => [d.tier, d.id])) as Record<ItemTier, number>;
});

after(async () => {
  await db?.cleanup();
});

describe("inventory (S3)", () => {
  it("adds items as available with their source and expiry, and lists them", async () => {
    const userId = await newMember();
    const scope = { userId, competitionSlug: "lec", now: day(1) };
    const result = await addInventoryItems(db.sql, scope, [
      { definitionId: definition.green, source: "welcome", expiresAt: SPLIT_END },
      { definitionId: definition.gold, source: "daily", expiresAt: SPLIT_END },
    ]);

    assert.deepEqual(result.discarded, []);
    assert.equal(result.added.length, 2);
    const listed = await listInventory(db.sql, { userId, competitionSlug: "lec" });
    assert.deepEqual(listed, result.added);
    assert.deepEqual(
      listed.map((i) => ({ tier: i.definition.tier, source: i.source, status: i.status, acquiredAt: i.acquiredAt, expiresAt: i.expiresAt, refundedFromId: i.refundedFromId })),
      [
        { tier: "green", source: "welcome", status: "available", acquiredAt: day(1), expiresAt: SPLIT_END, refundedFromId: null },
        { tier: "gold", source: "daily", status: "available", acquiredAt: day(1), expiresAt: SPLIT_END, refundedFromId: null },
      ],
    );
  });

  it(`keeps at most ${INVENTORY_CAP} owned items: discards the lowest tier first, then the oldest, and reports them`, async () => {
    const userId = await newMember();
    const add = (n: number, tier: ItemTier) =>
      addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: day(n) }, [{ definitionId: definition[tier], source: "daily", expiresAt: SPLIT_END }]);

    // Day 1-2: two greens; days 3-15: thirteen blues => 15 items, full.
    await add(1, "green");
    await add(2, "green");
    for (let n = 3; n <= 15; n += 1) await add(n, "blue");
    assert.equal((await listInventory(db.sql, { userId, competitionSlug: "lec" })).length, INVENTORY_CAP);

    // A purple arrives: the oldest green goes.
    let result = await add(16, "purple");
    assert.deepEqual(summary(result.discarded), [{ tier: "green", acquiredAt: day(1), status: "discarded" }]);
    assert.deepEqual(summary(result.added), [{ tier: "purple", acquiredAt: day(16), status: "available" }]);

    // Two golds in one batch: the last green, then the oldest blue.
    result = await addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: day(17) }, [
      { definitionId: definition.gold, source: "weekly", expiresAt: SPLIT_END },
      { definitionId: definition.gold, source: "extra", expiresAt: SPLIT_END },
    ]);
    assert.deepEqual(summary(result.discarded), [
      { tier: "green", acquiredAt: day(2), status: "discarded" },
      { tier: "blue", acquiredAt: day(3), status: "discarded" },
    ]);

    // A green arriving at a full inventory of higher tiers is itself the lowest tier: it is discarded.
    result = await add(18, "green");
    assert.deepEqual(summary(result.discarded), [{ tier: "green", acquiredAt: day(18), status: "discarded" }]);
    assert.deepEqual(result.added.map((i) => i.id), result.discarded.map((i) => i.id));

    const owned = await listInventory(db.sql, { userId, competitionSlug: "lec" });
    assert.equal(owned.length, INVENTORY_CAP);
    assert.deepEqual(
      Object.fromEntries((["green", "blue", "purple", "gold"] as const).map((t) => [t, owned.filter((i) => i.definition.tier === t).length])),
      { green: 0, blue: 12, purple: 1, gold: 2 },
    );
    const discarded = await listInventory(db.sql, { userId, competitionSlug: "lec", statuses: ["discarded"] });
    assert.equal(discarded.length, 4);
  });

  it("never discards equipped items, which still count against the cap", async () => {
    const userId = await newMember();
    const scope = { userId, competitionSlug: "lec", now: day(1) };
    const { added } = await addInventoryItems(
      db.sql,
      scope,
      Array.from({ length: INVENTORY_CAP }, () => ({ definitionId: definition.green, source: "daily" as const, expiresAt: SPLIT_END })),
    );
    // Equip the first one (M3-3 owns this transition; set directly here).
    await db.sql`update inventory_items set status = 'equipped' where id = ${added[0].id}`;

    const result = await addInventoryItems(db.sql, { ...scope, now: day(2) }, [{ definitionId: definition.blue, source: "daily", expiresAt: SPLIT_END }]);
    assert.deepEqual(result.discarded.map((i) => i.id), [added[1].id]);
    const owned = await listInventory(db.sql, { userId, competitionSlug: "lec" });
    assert.equal(owned.length, INVENTORY_CAP);
    assert.ok(owned.some((i) => i.id === added[0].id && i.status === "equipped"));
  });

  it("serializes concurrent grants so the cap holds", async () => {
    const userId = await newMember();
    await Promise.all(
      Array.from({ length: 20 }, (_, n) =>
        addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: day(n + 1) }, [{ definitionId: definition.blue, source: "daily", expiresAt: SPLIT_END }]),
      ),
    );
    assert.equal((await listInventory(db.sql, { userId, competitionSlug: "lec" })).length, INVENTORY_CAP);
    assert.equal((await listInventory(db.sql, { userId, competitionSlug: "lec", statuses: ["discarded"] })).length, 5);
  });

  it("expires available items whose expiry has passed; expired items no longer count", async () => {
    const userId = await newMember();
    const scope = { userId, competitionSlug: "lec", now: day(1) };
    const early = new Date("2027-02-01T00:00:00Z");
    const { added } = await addInventoryItems(db.sql, scope, [
      { definitionId: definition.gold, source: "welcome", expiresAt: early },
      { definitionId: definition.green, source: "daily", expiresAt: early },
      { definitionId: definition.blue, source: "daily", expiresAt: SPLIT_END },
    ]);
    await db.sql`update inventory_items set status = 'equipped' where id = ${added[1].id}`;

    assert.equal(await expireInventoryItems(db.sql, { now: new Date("2027-01-31T23:59:59Z"), userId, competitionSlug: "lec" }), 0);
    assert.equal(await expireInventoryItems(db.sql, { now: early, userId, competitionSlug: "lec" }), 1);
    assert.equal(await expireInventoryItems(db.sql, { now: early, userId, competitionSlug: "lec" }), 0);

    const owned = await listInventory(db.sql, { userId, competitionSlug: "lec" });
    assert.deepEqual(owned.map((i) => [i.definition.tier, i.status]), [["green", "equipped"], ["blue", "available"]]);
    const expired = await listInventory(db.sql, { userId, competitionSlug: "lec", statuses: ["expired"] });
    assert.deepEqual(expired.map((i) => [i.id, i.definition.tier]), [[added[0].id, "gold"]]);
  });

  it("expires overdue items before counting a new grant against the cap", async () => {
    const userId = await newMember();
    const early = new Date("2027-01-05T00:00:00Z");
    await addInventoryItems(
      db.sql,
      { userId, competitionSlug: "lec", now: day(1) },
      Array.from({ length: INVENTORY_CAP }, () => ({ definitionId: definition.gold, source: "daily" as const, expiresAt: early })),
    );
    const result = await addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: day(10) }, [
      { definitionId: definition.green, source: "daily", expiresAt: SPLIT_END },
    ]);
    assert.deepEqual(result.discarded, []);
    assert.equal((await listInventory(db.sql, { userId, competitionSlug: "lec", statuses: ["expired"] })).length, INVENTORY_CAP);
  });

  it("grants a refund once per consumed item", async () => {
    const userId = await newMember();
    const scope = { userId, competitionSlug: "lec", now: day(1) };
    const { added } = await addInventoryItems(db.sql, scope, [{ definitionId: definition.purple, source: "weekly", expiresAt: SPLIT_END }]);
    await db.sql`update inventory_items set status = 'consumed' where id = ${added[0].id}`;

    const refund = { definitionId: definition.purple, source: "refund" as const, expiresAt: SPLIT_END, refundedFromId: added[0].id };
    const first = await addInventoryItems(db.sql, { ...scope, now: day(8) }, [refund]);
    const second = await addInventoryItems(db.sql, { ...scope, now: day(9) }, [refund]);
    assert.deepEqual(first.added.map((i) => [i.source, i.refundedFromId, i.status]), [["refund", added[0].id, "available"]]);
    assert.deepEqual(second, { added: [], discarded: [] });
  });

  it("S6c: an item added at or after its expiry is stored expired, once, and never takes a place under the cap", async () => {
    const userId = await newMember();
    const scope = { userId, competitionSlug: "lec", now: day(1) };
    const full = await addInventoryItems(
      db.sql,
      scope,
      Array.from({ length: INVENTORY_CAP }, () => ({ definitionId: definition.green, source: "daily" as const, expiresAt: SPLIT_END })),
    );
    const consumed = full.added[0]!.id;
    await db.sql`update inventory_items set status = 'consumed' where id = ${consumed}`;
    await addInventoryItems(db.sql, scope, [{ definitionId: definition.green, source: "daily", expiresAt: SPLIT_END }]);

    const expiry = new Date("2027-01-10T00:00:00Z");
    const refund = { definitionId: definition.gold, source: "refund" as const, expiresAt: expiry, refundedFromId: consumed };
    const first = await addInventoryItems(db.sql, { ...scope, now: expiry }, [refund]);
    const second = await addInventoryItems(db.sql, { ...scope, now: day(11) }, [refund]);
    assert.deepEqual(first.added.map((i) => [i.source, i.refundedFromId, i.status, i.statusChangedAt]), [["refund", consumed, "expired", expiry]]);
    assert.deepEqual(first.discarded, []);
    assert.deepEqual(second, { added: [], discarded: [] });

    const owned = await listInventory(db.sql, { userId, competitionSlug: "lec" });
    assert.equal(owned.length, INVENTORY_CAP);
    assert.ok(owned.every((i) => i.definition.tier === "green" && i.status === "available"));
    const expired = await listInventory(db.sql, { userId, competitionSlug: "lec", statuses: ["expired"] });
    assert.deepEqual(expired.map((i) => [i.source, i.refundedFromId]), [["refund", consumed]]);
    assert.deepEqual(await listInventory(db.sql, { userId, competitionSlug: "lec", statuses: ["discarded"] }), []);
  });

  it("an item added before its expiry is still available (S6c preserves the normal case)", async () => {
    const userId = await newMember();
    const expiry = new Date("2027-01-10T00:00:00Z");
    const { added } = await addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: new Date(expiry.getTime() - 1) }, [
      { definitionId: definition.blue, source: "daily", expiresAt: expiry },
    ]);
    assert.deepEqual(added.map((i) => i.status), ["available"]);
  });

  it("deleting the account removes its inventory and card copies (NFR-PRIV-3)", async () => {
    const userId = await newMember();
    const { added } = await addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: day(1) }, [
      { definitionId: definition.green, source: "welcome", expiresAt: SPLIT_END },
    ]);
    await db.sql`update inventory_items set status = 'consumed' where id = ${added[0].id}`;
    await addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: day(2) }, [
      { definitionId: definition.green, source: "refund", expiresAt: SPLIT_END, refundedFromId: added[0].id },
    ]);
    const [team] = await db.sql<{ id: number }[]>`insert into teams (leaguepedia_name) values ('Privacy Team') returning id`;
    await addCardCopies(db.sql, { userId, competitionSlug: "lec" }, [{ card: { kind: "coach", teamId: team.id }, tier: "green" }]);

    assert.equal(await deleteUser(db.sql, userId), true);
    const [counts] = await db.sql<{ items: number; cards: number }[]>`
      select (select count(*)::int from inventory_items where user_id = ${userId}) as items,
             (select count(*)::int from collection_cards where user_id = ${userId}) as cards`;
    assert.deepEqual(counts, { items: 0, cards: 0 });
  });

  it("rejects an item of another competition's catalog and stores nothing", async () => {
    const userId = await newMember();
    await replaceItemCatalog(db.sql, { competitionSlug: "les", season: 2026 }, [
      { target: "coach", role: null, stat: "towers", op: ">=", threshold: 5, tier: "green" },
    ]);
    const [les] = await listItemDefinitions(db.sql, { competitionSlug: "les" });
    await assert.rejects(
      addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: day(1) }, [{ definitionId: les.id, source: "daily", expiresAt: SPLIT_END }]),
      /not an item of competition "lec"/,
    );
    assert.deepEqual(await listInventory(db.sql, { userId, competitionSlug: "lec" }), []);
  });
});
