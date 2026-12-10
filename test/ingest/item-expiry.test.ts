import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { hashProviderIdentity } from "../../src/collection/index.ts";
import { ingestCompetitionSeason } from "../../src/ingest/pipeline.ts";
import { listInventory, replaceItemCatalog } from "../../src/items/index.ts";
import { grantWelcomePack, openPack } from "../../src/packs/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { createFakeClient, type FakeData } from "../fixtures/ingest/fake-client.ts";
import { buildSampleData } from "../fixtures/ingest/sample.ts";

/**
 * S6(b): a successful ingestion refreshes the competition's item expiries, so production (every 3 h) extends items
 * when a split's playoffs get dates. Sample: "Spring Split" 2026-04-08 → 2026-05-21 (ends 2026-05-22);
 * ingested as lgc (the blocked les is refused by ingestion), so the sample league is rewritten below.
 */
const PLAYOFFS = "LES/2026 Season/Spring Playoffs";
const SECRET = "test-identity-secret-of-32-bytes!";
const NOW = new Date("2026-04-10T12:00:00Z");

let testDb: TestDb;
let data: FakeData;

function playoffs(dateStart: string, date: string): void {
  data.Tournaments = [
    ...data.Tournaments!.filter((row) => row.OverviewPage !== PLAYOFFS),
    { OverviewPage: PLAYOFFS, Name: "LES 2026 Spring Playoffs", DateStart: dateStart, Date: date, Year: "2026", League: "League of Legends Game Changers" },
  ];
}

function ingest() {
  return ingestCompetitionSeason({ db: testDb.sql, client: createFakeClient(() => data), competitionSlug: "lgc", season: 2026, now: NOW });
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  data = buildSampleData();
  data.Tournaments = data.Tournaments.map((row) =>
    row.League === "Liga Española de League of Legends" ? { ...row, League: "League of Legends Game Changers" } : row,
  );
});

after(async () => {
  await testDb?.cleanup();
});

describe("ingestion refreshes item expiries", () => {
  it("extends the competition's items when the playoffs get dates, and reports it", async () => {
    playoffs("", "");
    const first = await ingest();
    assert.equal(first.itemExpiriesExtended, 0);
    assert.equal(first.counts.tournaments, 2);

    await replaceItemCatalog(testDb.sql, { competitionSlug: "lgc", season: 2026 }, [
      { target: "coach", role: null, stat: "towers", op: ">=", threshold: 5, tier: "green" },
    ]);
    const user = await findOrCreateUserByIdentity(testDb.sql, { provider: "discord", subject: "ingest-expiry", displayName: "Fan", avatarUrl: null });
    await joinCompetition(testDb.sql, user.id, "lgc");
    const welcome = await grantWelcomePack(testDb.sql, {
      userId: user.id,
      competitionSlug: "lgc",
      identityHash: hashProviderIdentity("discord", "ingest-expiry", SECRET),
      now: NOW,
    });
    assert.ok(welcome.granted);
    if (!welcome.granted) return;
    assert.ok((await openPack(testDb.sql, { userId: user.id, competitionSlug: "lgc", packId: welcome.pack.id, now: NOW })).ok);
    const expiry = async () => (await listInventory(testDb.sql, { userId: user.id, competitionSlug: "lgc" })).map((i) => i.expiresAt.toISOString());
    assert.deepEqual(await expiry(), ["2026-05-22T00:00:00.000Z"]);

    playoffs("2026-05-30", "2026-06-07");
    const second = await ingest();
    assert.equal(second.itemExpiriesExtended, 1);
    assert.deepEqual(await expiry(), ["2026-06-08T00:00:00.000Z"]);
    const [run] = await testDb.sql`select status, counts from ingestion_runs where id = ${second.runId}`;
    assert.equal(run!.status, "succeeded");
    assert.deepEqual(run!.counts, second.counts);
    assert.equal("itemExpiriesExtended" in second.counts, false);

    assert.equal((await ingest()).itemExpiriesExtended, 0);
  });
});
