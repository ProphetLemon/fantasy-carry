import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { hashProviderIdentity } from "../../src/collection/index.ts";
import { upsertTournament } from "../../src/esports/repository.ts";
import { listInventory } from "../../src/items/index.ts";
import { grantWelcomePack, openPack } from "../../src/packs/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { newMember, SECRET, seedPacks } from "./helpers.ts";

/**
 * Decided 2026-12-04 (game-design §10b): items expire at the end of the split INCLUDING its playoffs.
 * On Leaguepedia a split's playoffs are a separate tournament named after it ("Winter Season" ↔ "Winter Playoffs",
 * "Spring Split" ↔ "Spring Playoffs").
 */
let db: TestDb;

before(async () => {
  db = await createTestDb({ migrate: true });
  await seedPacks(db.sql); // LEC/2027 Season/Winter Season, last match 2027-02-07T18:00:00Z
});

after(async () => {
  await db?.cleanup();
});

async function welcomeItemExpiry(now: Date): Promise<Date> {
  const user = await newMember(db.sql);
  const identityHash = hashProviderIdentity("discord", user.subject, SECRET);
  const granted = await grantWelcomePack(db.sql, { userId: user.id, competitionSlug: "lec", identityHash, now });
  assert.ok(granted.granted);
  if (!granted.granted) throw new Error("not granted");
  const opened = await openPack(db.sql, { userId: user.id, competitionSlug: "lec", packId: granted.pack.id, now });
  assert.ok(opened.ok);
  const [item] = await listInventory(db.sql, { userId: user.id, competitionSlug: "lec" });
  return item.expiresAt;
}

describe("item expiry: end of the split including its playoffs", () => {
  it("an item earned in the regular season lasts until the end of that split's playoffs", async () => {
    await upsertTournament(db.sql, {
      competitionSlug: "lec",
      overviewPage: "LEC/2027 Season/Winter Playoffs",
      name: "LEC 2027 Winter Playoffs",
      season: 2027,
      startDate: "2027-02-27",
      endDate: "2027-03-14",
    });
    assert.deepEqual(await welcomeItemExpiry(new Date("2027-02-01T12:00:00Z")), new Date("2027-03-15T00:00:00Z"));
  });

  it("pairs 'Split' with 'Playoffs' too, and never merges different splits", async () => {
    for (const [page, start, end] of [
      ["LEC/2028 Season/Spring Split", "2028-04-01", "2028-05-20"],
      ["LEC/2028 Season/Spring Playoffs", "2028-06-01", "2028-06-10"],
      ["LEC/2028 Season/Summer Split", "2028-07-01", "2028-08-20"],
    ] as const) {
      await upsertTournament(db.sql, { competitionSlug: "lec", overviewPage: page, name: page, season: 2028, startDate: start, endDate: end });
    }
    assert.deepEqual(await welcomeItemExpiry(new Date("2028-04-10T12:00:00Z")), new Date("2028-06-11T00:00:00Z"));
  });
});
