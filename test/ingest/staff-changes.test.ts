import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { CargoRow } from "../../src/leaguepedia/client.ts";
import { ingestCompetitionSeason } from "../../src/ingest/pipeline.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { createFakeClient, type FakeData } from "../fixtures/ingest/fake-client.ts";
import { buildSampleData } from "../fixtures/ingest/sample.ts";

let testDb: TestDb;
let data: FakeData;

beforeEach(async () => {
  testDb = await createTestDb({ migrate: true });
  data = buildSampleData();
  // Ingestion refuses the blocked les, so these runs ingest lgc: point the sample's
  // tournament rows at the LGC Leaguepedia league (other-league rows stay untouched).
  data.Tournaments = data.Tournaments.map((row) =>
    row.League === "Liga Española de League of Legends" ? { ...row, League: "League of Legends Game Changers" } : row,
  );
});

afterEach(async () => {
  await testDb.cleanup();
});

const change = (player: string, team: string, direction: string, date: string, role = "Head Coach"): CargoRow => ({
  Player: player,
  Team: team,
  Role: role,
  Direction: direction,
  Date_Sort: `${date} 00:00:00`,
});

/** "Coach Nick" is an old nickname of Alpha-Coach; "Old Boss" has no PlayerRedirects row. */
function addStaffData(): void {
  data.PlayerRedirects.push({ AllName: "Coach Nick", OverviewPage: "Alpha-Coach", ID: "Coach Nick" });
  data.RosterChanges = [
    change("Alpha-Coach", "Alpha", "Join", "2026-03-01"),
    change("Old Boss", "Alpha", "Leave", "2026-03-01"),
    change("Coach Nick", "Bravo", "Join", "2026-02-01"),
    change("Alpha-Coach", "Zeta", "Join", "2026-02-01"), // team outside the tournament
    change("Bravo-Mid", "Alpha", "Join", "2026-02-01", "Assistant Coach"), // other role
  ];
}

function run() {
  const lines: string[] = [];
  const client = createFakeClient(() => data);
  const promise = ingestCompetitionSeason({
    db: testDb.sql,
    client,
    competitionSlug: "lgc",
    season: 2026,
    log: (line) => lines.push(line),
  });
  return { client, lines, promise };
}

async function stored() {
  const rows = await testDb.sql<{ team: string; page: string; role: string; direction: string; date: string }[]>`
    select t.leaguepedia_name as team, p.leaguepedia_page as page, s.role, s.direction, s.change_date::text as date
    from staff_changes s join teams t on t.id = s.team_id join players p on p.id = s.player_id
    order by 1, 5, 4, 2`;
  return rows.map((row) => ({ ...row }));
}

describe("staff change ingestion (S1)", () => {
  it("stores the head-coach events of the tournament's teams, resolving players through PlayerRedirects", async () => {
    addStaffData();
    const { client, promise } = run();
    await promise;

    assert.deepEqual(await stored(), [
      { team: "Alpha", page: "Alpha-Coach", role: "Head Coach", direction: "join", date: "2026-03-01" },
      { team: "Alpha", page: "Old Boss", role: "Head Coach", direction: "leave", date: "2026-03-01" },
      { team: "Bravo", page: "Alpha-Coach", role: "Head Coach", direction: "join", date: "2026-02-01" },
    ]);
    // Never identified by nickname: the old link resolves to the canonical page, which is the only player row.
    assert.equal((await testDb.sql`select 1 from players where leaguepedia_page = 'Coach Nick'`).length, 0);
    // Unknown players are upserted with the name from the row.
    const [boss] = await testDb.sql`select display_name from players where leaguepedia_page = 'Old Boss'`;
    assert.equal(boss.display_name, "Old Boss");

    const queries = client.queries.filter((q) => q.tables.startsWith("RosterChanges="));
    assert.equal(queries.length, 1);
    assert.match(queries[0].where ?? "", /Role\s*=\s*"Head Coach"/);
    assert.match(queries[0].where ?? "", /Team IN \(/);
    for (const team of ["Alpha", "Bravo", "Charlie", "Delta"]) assert.ok(queries[0].where?.includes(`"${team}"`), team);
  });

  it("is idempotent and applies upstream corrections and removals", async () => {
    addStaffData();
    await run().promise;
    const first = await stored();
    await run().promise;
    assert.deepEqual(await stored(), first);

    data.RosterChanges = [
      change("Alpha-Coach", "Alpha", "Join", "2026-03-02"), // date corrected
      // the Alpha leave and the Bravo join disappeared upstream
    ];
    await run().promise;
    assert.deepEqual(await stored(), [
      { team: "Alpha", page: "Alpha-Coach", role: "Head Coach", direction: "join", date: "2026-03-02" },
    ]);
  });

  it("skips unusable rows with a warning and still ingests the rest", async () => {
    addStaffData();
    data.RosterChanges.push(
      change("Alpha-Coach", "Alpha", "Maybe", "2026-04-01"),
      change("Alpha-Coach", "Alpha", "Join", ""),
      change("", "Alpha", "Join", "2026-04-01"),
    );
    const { lines, promise } = run();
    await promise;
    assert.equal((await stored()).length, 3);
    assert.equal(lines.filter((line) => line.startsWith("warning:") && line.includes("staff")).length, 3);
  });

  it("leaves everything else unchanged when Leaguepedia has no staff changes", async () => {
    const { promise } = run();
    const { counts } = await promise;
    assert.equal(counts.tournaments, 1);
    assert.equal(counts.rosterEntries, 21);
    assert.equal((await stored()).length, 0);
  });
});
