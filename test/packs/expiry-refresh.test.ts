import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { hashProviderIdentity } from "../../src/collection/index.ts";
import { upsertTournament } from "../../src/esports/repository.ts";
import { competitionIdOf } from "../../src/collection/repository.ts";
import {
  addInventoryItems,
  itemExpiryAt,
  listItemDefinitions,
  OFF_SEASON_ITEM_LIFETIME_MS,
  refreshItemExpiries,
  refundExpiryAt,
  replaceItemCatalog,
} from "../../src/items/index.ts";
import { grantWelcomePack, openPack } from "../../src/packs/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { newMember, SECRET, seedPacks } from "./helpers.ts";

/**
 * S6(b) (odd/tasks/m4-public-beta.md): items expire at the end of their split INCLUDING its playoffs (M3 L6). When the
 * playoffs get dates after items were granted, the split ends later and live items of that split are extended, never
 * shortened. seedPacks: LEC "Winter Season" without dates, last match 2027-02-07T18:00Z.
 */
let db: TestDb;
const REGULAR_END = new Date("2027-02-07T18:00:00Z");
const PLAYOFFS_END = new Date("2027-03-15T00:00:00Z");
const SPRING_END = new Date("2027-05-03T00:00:00Z");
const LES_REGULAR_END = new Date("2027-03-02T00:00:00Z");
const LES_PLAYOFFS_END = new Date("2027-03-21T00:00:00Z");
const GRANTED = new Date("2027-02-01T12:00:00Z");
const NOW = new Date("2027-02-02T12:00:00Z");

async function winterPlayoffs(startDate: string | null, endDate: string | null): Promise<void> {
  await upsertTournament(db.sql, {
    competitionSlug: "lec",
    overviewPage: "LEC/2027 Season/Winter Playoffs",
    name: "LEC 2027 Winter Playoffs",
    season: 2027,
    startDate,
    endDate,
  });
}

/** A new member's welcome item, granted and opened at `at`. */
async function welcomeItem(at: Date): Promise<{ userId: number; itemId: number }> {
  const user = await newMember(db.sql);
  const granted = await grantWelcomePack(db.sql, {
    userId: user.id,
    competitionSlug: "lec",
    identityHash: hashProviderIdentity("discord", user.subject, SECRET),
    now: at,
  });
  if (!granted.granted) throw new Error("welcome pack not granted");
  const opened = await openPack(db.sql, { userId: user.id, competitionSlug: "lec", packId: granted.pack.id, now: at });
  if (!opened.ok) throw new Error("welcome pack not opened");
  const item = opened.pack.contents.cards.find((card) => card.kind === "item");
  if (!item || item.kind !== "item") throw new Error("no item in the welcome pack");
  return { userId: user.id, itemId: item.inventoryItemId };
}

async function rowOf(itemId: number): Promise<{ status: string; expiresAt: Date }> {
  const [row] = await db.sql<{ status: string; expiresAt: Date }[]>`
    select status, expires_at as "expiresAt" from inventory_items where id = ${itemId}`;
  return row!;
}

async function expiryOf(itemId: number): Promise<string> {
  return (await rowOf(itemId)).expiresAt.toISOString();
}

let lecGreen: number;
let lesGreen: number;

before(async () => {
  db = await createTestDb({ migrate: true });
  await seedPacks(db.sql);
  await winterPlayoffs(null, null);
  await upsertTournament(db.sql, {
    competitionSlug: "lec",
    overviewPage: "LEC/2027 Season/Spring Season",
    name: "LEC 2027 Spring",
    season: 2027,
    startDate: "2027-03-28",
    endDate: "2027-05-02",
  });
  for (const [page, start, end] of [
    ["LES/2027 Season/Winter Split", "2027-01-20", "2027-03-01"],
    ["LES/2027 Season/Winter Playoffs", "2027-03-05", "2027-03-20"],
  ] as const) {
    await upsertTournament(db.sql, { competitionSlug: "les", overviewPage: page, name: page, season: 2027, startDate: start, endDate: end });
  }
  await replaceItemCatalog(db.sql, { competitionSlug: "les", season: 2027 }, [
    { target: "coach", role: null, stat: "towers", op: ">=", threshold: 5, tier: "green" },
  ]);
  lesGreen = (await listItemDefinitions(db.sql, { competitionSlug: "les" }))[0]!.id;
  lecGreen = (await listItemDefinitions(db.sql, { competitionSlug: "lec" })).find((d) => d.tier === "green")!.id;
});

after(async () => {
  await db?.cleanup();
});

describe("refreshItemExpiries: the expiry follows the split end, never shorter (S6b)", () => {
  const ids: Record<string, number> = {};

  it("extends live items of the split to the playoffs end once they get dates; nothing else changes", async () => {
    // Granted while the playoffs have no dates: the regular-season end (M3 L7).
    const available = await welcomeItem(GRANTED);
    ids.available = available.itemId;
    assert.equal(await expiryOf(ids.available), REGULAR_END.toISOString());
    ids.equipped = (await welcomeItem(GRANTED)).itemId;
    await db.sql`update inventory_items set status = 'equipped' where id = ${ids.equipped}`;

    // Terminal items of the same split.
    const terminal = await newMember(db.sql);
    const added = await addInventoryItems(
      db.sql,
      { userId: terminal.id, competitionSlug: "lec", now: GRANTED },
      Array.from({ length: 4 }, () => ({ definitionId: lecGreen, source: "daily" as const, expiresAt: REGULAR_END })),
    );
    const terminalIds = added.added.map((item) => item.id);
    for (const [index, status] of (["expired", "consumed", "discarded", "refunded"] as const).entries()) {
      await db.sql`update inventory_items set status = ${status} where id = ${terminalIds[index]!}`;
    }
    // A refund of the refunded one (same split as its original).
    const refund = await addInventoryItems(db.sql, { userId: terminal.id, competitionSlug: "lec", now: new Date("2027-02-02T00:00:00Z") }, [
      { definitionId: lecGreen, source: "refund", expiresAt: REGULAR_END, refundedFromId: terminalIds[3]! },
    ]);
    ids.refund = refund.added[0]!.id;

    // An item of another split (Spring), one of another competition, and one already overdue at `NOW`.
    ids.spring = (await welcomeItem(new Date("2027-03-30T12:00:00Z"))).itemId;
    assert.equal(await expiryOf(ids.spring), SPRING_END.toISOString());
    const lesMember = await findOrCreateUserByIdentity(db.sql, { provider: "google", subject: "expiry-les", displayName: "Les", avatarUrl: null });
    await joinCompetition(db.sql, lesMember.id, "les");
    ids.les = (await addInventoryItems(db.sql, { userId: lesMember.id, competitionSlug: "les", now: GRANTED }, [
      { definitionId: lesGreen, source: "daily", expiresAt: LES_REGULAR_END },
    ])).added[0]!.id;
    const overdue = await newMember(db.sql);
    ids.overdue = (await addInventoryItems(db.sql, { userId: overdue.id, competitionSlug: "lec", now: new Date("2027-01-20T12:00:00Z") }, [
      { definitionId: lecGreen, source: "daily", expiresAt: new Date("2027-02-01T00:00:00Z") },
    ])).added[0]!.id;

    // Nothing to extend while the playoffs have no dates.
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "lec", now: NOW }), { extended: 0 });
    assert.equal(await expiryOf(ids.available), REGULAR_END.toISOString());

    await winterPlayoffs("2027-02-27", "2027-03-14");
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "lec", now: NOW }), { extended: 3 });
    assert.deepEqual(await rowOf(ids.available), { status: "available", expiresAt: PLAYOFFS_END });
    assert.deepEqual(await rowOf(ids.equipped), { status: "equipped", expiresAt: PLAYOFFS_END });
    assert.deepEqual(await rowOf(ids.refund), { status: "available", expiresAt: PLAYOFFS_END });
    for (const [index, status] of (["expired", "consumed", "discarded", "refunded"] as const).entries()) {
      assert.deepEqual(await rowOf(terminalIds[index]!), { status, expiresAt: REGULAR_END });
    }
    assert.equal(await expiryOf(ids.spring), SPRING_END.toISOString());
    assert.equal(await expiryOf(ids.les), LES_REGULAR_END.toISOString());
    assert.deepEqual(await rowOf(ids.overdue), { status: "available", expiresAt: new Date("2027-02-01T00:00:00Z") });

    // A refund of a consumed item of the same grant gets the same, later end (B1); never an earlier one.
    const lec = await competitionIdOf(db.sql, "lec");
    assert.equal((await refundExpiryAt(db.sql, lec, terminalIds[1]!)).toISOString(), PLAYOFFS_END.toISOString());
    assert.equal((await refundExpiryAt(db.sql, lec, ids.refund)).toISOString(), PLAYOFFS_END.toISOString());
    const longer = (await addInventoryItems(db.sql, { userId: terminal.id, competitionSlug: "lec", now: GRANTED }, [
      { definitionId: lecGreen, source: "daily", expiresAt: new Date("2027-12-31T00:00:00Z") },
    ])).added[0]!.id;
    await db.sql`update inventory_items set status = 'consumed' where id = ${longer}`;
    assert.equal((await refundExpiryAt(db.sql, lec, longer)).toISOString(), "2027-12-31T00:00:00.000Z");
    await assert.rejects(refundExpiryAt(db.sql, await competitionIdOf(db.sql, "les"), terminalIds[1]!), /not an item of competition/);

    // The other competition is refreshed on its own.
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "les", now: NOW }), { extended: 1 });
    assert.equal(await expiryOf(ids.les), LES_PLAYOFFS_END.toISOString());
  });

  it("a second refresh changes nothing, and an earlier end never shortens an expiry", async () => {
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "lec", now: NOW }), { extended: 0 });
    await winterPlayoffs("2027-02-27", "2027-03-07");
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "lec", now: NOW }), { extended: 0 });
    for (const name of ["available", "equipped", "refund"]) assert.equal(await expiryOf(ids[name]!), PLAYOFFS_END.toISOString());
    // A new grant uses the current (earlier) end; the refresh never touches older, longer expiries.
    const late = await welcomeItem(GRANTED);
    assert.equal(await expiryOf(late.itemId), "2027-03-08T00:00:00.000Z");
  });

  it("concurrent refreshes reach the same final state with no errors and no double effects", async () => {
    await winterPlayoffs("2027-02-27", "2027-03-20");
    const results = await Promise.all(Array.from({ length: 6 }, () => refreshItemExpiries(db.sql, { competitionSlug: "lec", now: NOW })));
    // available, equipped, refund and the late item of the previous test.
    assert.equal(results.reduce((sum, r) => sum + r.extended, 0), 4);
    for (const name of ["available", "equipped", "refund"]) assert.equal(await expiryOf(ids[name]!), "2027-03-21T00:00:00.000Z");
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "lec", now: NOW }), { extended: 0 });
  });

  it("A1: an item granted off-season (90 days) is extended to the end of the next split once it is dated and later", async () => {
    const les = await competitionIdOf(db.sql, "les");
    const offSeason = new Date("2027-04-01T12:00:00Z"); // after the LES Winter playoffs (end 2027-03-21)
    const expiresAt = await itemExpiryAt(db.sql, les, offSeason);
    assert.equal(expiresAt.getTime(), offSeason.getTime() + OFF_SEASON_ITEM_LIFETIME_MS);
    const member = await findOrCreateUserByIdentity(db.sql, { provider: "google", subject: "expiry-les-off", displayName: "Off", avatarUrl: null });
    await joinCompetition(db.sql, member.id, "les");
    const item = (await addInventoryItems(db.sql, { userId: member.id, competitionSlug: "les", now: offSeason }, [
      { definitionId: lesGreen, source: "daily", expiresAt },
    ])).added[0]!.id;
    const refreshAt = new Date("2027-04-02T12:00:00Z");

    // A split ending before the 90 days never shortens it.
    await upsertTournament(db.sql, { competitionSlug: "les", overviewPage: "LES/2027 Season/Spring Split", name: "LES 2027 Spring", season: 2027, startDate: "2027-04-10", endDate: "2027-06-01" });
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "les", now: refreshAt }), { extended: 0 });
    assert.equal(await expiryOf(item), expiresAt.toISOString());

    // Its playoffs get dates and the split now ends after the 90 days: extended.
    await upsertTournament(db.sql, { competitionSlug: "les", overviewPage: "LES/2027 Season/Spring Playoffs", name: "LES 2027 Spring Playoffs", season: 2027, startDate: "2027-07-01", endDate: "2027-07-20" });
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "les", now: refreshAt }), { extended: 1 });
    assert.equal(await expiryOf(item), "2027-07-21T00:00:00.000Z");
  });
});
