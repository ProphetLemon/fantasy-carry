/**
 * Concurrency (S4; high-risk item 4): double clicks, two tabs and two app instances. Each test races two separate
 * connection pools on the same schema, like two app instances.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { hashProviderIdentity, getCollection } from "../../src/collection/index.ts";
import { createSql, type Sql } from "../../src/db/client.ts";
import { listInventory } from "../../src/items/index.ts";
import { saveLineup } from "../../src/lineups/index.ts";
import { claimDailyCard, grantWeeklyPacks, grantWelcomePack, listPacks, openPack } from "../../src/packs/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { WEEK1_LOCK, type Seed } from "../lineups/seed.ts";
import { newMember, SECRET, seedPacks } from "./helpers.ts";

let db: TestDb;
let other: Sql;
let seed: Seed;
const NOW = new Date("2027-01-10T12:00:00Z");
const HOUR = 3_600_000;

before(async () => {
  db = await createTestDb({ migrate: true });
  other = createSql({ url: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL, schema: db.schema });
  seed = await seedPacks(db.sql);
});

after(async () => {
  await other?.end();
  await db?.cleanup();
});

/** Alternates the two instances. */
const instance = (i: number): Sql => (i % 2 === 0 ? db.sql : other);

describe("concurrent grants and openings", () => {
  it("concurrent welcome grants for one identity grant one pack", async () => {
    const user = await newMember(db.sql);
    const identityHash = hashProviderIdentity("discord", user.subject, SECRET);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => grantWelcomePack(instance(i), { userId: user.id, competitionSlug: "lec", identityHash, now: NOW })),
    );
    assert.equal(results.filter((r) => r.granted).length, 1);
    assert.equal(results.filter((r) => !r.granted && r.reason === "ALREADY_CLAIMED").length, 5);
    assert.equal((await listPacks(db.sql, { userId: user.id, competitionSlug: "lec" })).length, 1);
  });

  it("concurrent daily claims on the same UTC day grant exactly one card", async () => {
    const user = await newMember(db.sql);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => claimDailyCard(instance(i), { userId: user.id, competitionSlug: "lec", now: NOW })),
    );
    const granted = results.filter((r) => r.granted);
    assert.equal(granted.length, 1);
    for (const r of results) if (!r.granted) assert.deepEqual(r, { granted: false, reason: "ALREADY_CLAIMED", streak: 1 });
    assert.equal((await listPacks(db.sql, { userId: user.id, competitionSlug: "lec" })).length, 1);
    const items = await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" });
    const collection = await getCollection(db.sql, { userId: user.id, competitionSlug: "lec", season: 2027 });
    const copies = collection.reduce((sum, c) => sum + Object.values(c.copies).reduce((a, b) => a + b, 0), 0);
    assert.equal(items.length + copies, 1);
  });

  it("concurrent openings of one pack grant its contents once and all return them", async () => {
    const user = await newMember(db.sql);
    const granted = await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "lec", identityHash: hashProviderIdentity("discord", user.subject, SECRET), now: NOW });
    assert.ok(granted.granted);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => openPack(instance(i), { userId: user.id, competitionSlug: "lec", packId: granted.pack.id, now: NOW })),
    );
    assert.equal(results.filter((r) => r.ok && r.opened).length, 1);
    const contents = results.map((r) => (r.ok ? r.pack.contents : null));
    for (const c of contents) assert.deepEqual(c, contents[0]);
    assert.equal((await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" })).length, 1);
    const collection = await getCollection(db.sql, { userId: user.id, competitionSlug: "lec", season: 2027 });
    assert.equal(collection.reduce((sum, c) => sum + Object.values(c.copies).reduce((a, b) => a + b, 0), 0), 3);
  });

  it("concurrent weekly grants of one week grant one set of packs", async () => {
    const members = [await newMember(db.sql), await newMember(db.sql)];
    const beforeLock = new Date(WEEK1_LOCK.getTime() - HOUR);
    assert.ok((await saveLineup(db.sql, members[0].id, "lec", seed.week1, { slots: { Top: seed.player("Alpha", "Top") } }, beforeLock)).ok);
    assert.ok((await saveLineup(db.sql, members[1].id, "lec", seed.week1, { slots: { Top: seed.player("Bravo", "Top") } }, beforeLock)).ok);
    const final = new Date(WEEK1_LOCK.getTime() + 2 * HOUR + 48 * HOUR + 1);
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) => grantWeeklyPacks(instance(i), { competitionSlug: "lec", week: seed.week1, now: final })),
    );
    assert.equal(results.filter((r) => r.status === "GRANTED").length, 1);
    assert.equal(results.filter((r) => r.status === "ALREADY_GRANTED").length, 3);
    const [{ n }] = await db.sql<{ n: number }[]>`select count(*)::int as n from packs where source in ('weekly', 'extra')`;
    assert.equal(n, 3);
  });
});
