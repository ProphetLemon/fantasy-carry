import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ingestCompetitionSeason } from "../../src/ingest/pipeline.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { createFakeClient, type FakeData } from "../fixtures/ingest/fake-client.ts";
import { buildSampleData, TOURNAMENT, UNRESOLVED_LINK } from "../fixtures/ingest/sample.ts";

const EXPECTED_COUNTS = {
  tournaments: 1,
  matches: 3,
  games: 4,
  playerGameStats: 40,
  rosterEntries: 21,
  unresolvedPlayers: 1,
  warnings: 2,
};

let testDb: TestDb;
let data: FakeData;

beforeEach(async () => {
  testDb = await createTestDb({ migrate: true });
  data = buildSampleData();
  // These runs ingest lec: point the sample's tournament rows at the LEC
  // Leaguepedia league (other-league rows stay untouched).
  data.Tournaments = data.Tournaments.map((row) =>
    row.League === "Liga Española de League of Legends" ? { ...row, League: "LoL EMEA Championship" } : row,
  );
});

afterEach(async () => {
  await testDb.cleanup();
});

function run(options: { season?: number; competitionSlug?: string; log?: (line: string) => void } = {}) {
  const client = createFakeClient(() => data);
  const promise = ingestCompetitionSeason({
    db: testDb.sql,
    client,
    competitionSlug: options.competitionSlug ?? "lec",
    season: options.season ?? 2026,
    log: options.log,
  });
  return { client, promise };
}

const TABLES = ["tournaments", "teams", "players", "tournament_roster", "matches", "games", "game_team_stats", "player_game_stats"];

async function snapshot(): Promise<Record<string, unknown[]>> {
  const result: Record<string, unknown[]> = {};
  for (const table of TABLES) {
    result[table] = await testDb.sql.unsafe(`select * from ${table} order by 1, 2, 3, 4`);
  }
  return result;
}

describe("ingestCompetitionSeason", () => {
  it("ingests the tournament and reports counts", async () => {
    const warnings: string[] = [];
    const { promise } = run({ log: (line) => warnings.push(line) });
    const { counts } = await promise;
    assert.deepEqual(counts, EXPECTED_COUNTS);
    assert.equal(warnings.filter((line) => line.startsWith("warning:")).length, 2);

    const sql = testDb.sql;
    const [tournament] = await sql`select * from tournaments`;
    assert.equal(tournament.overview_page, TOURNAMENT);
    assert.equal(tournament.name, "LES 2026 Spring");
    assert.equal(tournament.season, 2026);
    assert.equal(new Date(tournament.start_date).toISOString().slice(0, 10), "2026-04-08");

    const [tbd] = await sql`select * from matches where leaguepedia_match_id = 'M3'`;
    assert.equal(tbd.team1_id, null);
    assert.equal(tbd.week_label, "Week 2");
    assert.equal(tbd.scheduled_at, null);
    const [m1] = await sql`select * from matches where leaguepedia_match_id = 'M1'`;
    assert.equal(m1.team1_score, 2);
    assert.equal(m1.winner, 1);
    assert.equal(m1.scheduled_at.toISOString(), "2026-04-08T15:00:00.000Z");

    const [game] = await sql`select * from games where leaguepedia_game_id = 'G1'`;
    assert.equal(game.duration_seconds, 1830);
    assert.equal(game.winner_side, 1);
    assert.equal(game.game_number, 1);
    const [{ count: teamStats }] = await sql`select count(*)::int as count from game_team_stats`;
    assert.equal(teamStats, 8);

    const [{ count: perGame }] = await sql`
      select count(*)::int as count from player_game_stats pgs join games g on g.id = pgs.game_id
      where g.leaguepedia_game_id = 'G4'`;
    assert.equal(perGame, 10);
    const [stat] = await sql`
      select pgs.* from player_game_stats pgs
      join games g on g.id = pgs.game_id join players p on p.id = pgs.player_id
      where g.leaguepedia_game_id = 'G1' and p.leaguepedia_page = 'Alpha-Top'`;
    assert.equal(stat.role, "Top");
    assert.equal(stat.won, true);
    assert.equal(stat.vision_score, null);
    assert.equal(stat.kills, 1);

    const [{ count: roster }] = await sql`select count(*)::int as count from tournament_roster where role = 'Coach'`;
    assert.equal(roster, 1);
  });

  it("records a succeeded run with the counts", async () => {
    const { runId } = await run().promise;
    const [row] = await testDb.sql`select * from ingestion_runs where id = ${runId}`;
    assert.equal(row.status, "succeeded");
    assert.deepEqual(row.counts, EXPECTED_COUNTS);
    assert.equal(row.error, null);
    assert.notEqual(row.finished_at, null);
  });

  it("resolves player links through PlayerRedirects and falls back for unresolved ones", async () => {
    await run().promise;
    const sql = testDb.sql;
    const [{ count: alphaTop }] = await sql`
      select count(*)::int as count from player_game_stats pgs join players p on p.id = pgs.player_id
      where p.leaguepedia_page = 'Alpha-Top'`;
    assert.equal(alphaTop, 3); // game 1 under the old nickname, games 2 and 3 under the canonical page
    const [{ count: oldLink }] = await sql`select count(*)::int as count from players where leaguepedia_page = 'Old Alpha Top'`;
    assert.equal(oldLink, 0);

    const [known] = await sql`select * from players where leaguepedia_page = 'Alpha-Top'`;
    assert.equal(known.display_name, "AlphaTop");
    assert.equal(known.real_name, "Real Alpha-Top");
    assert.equal(known.country, "Spain");
    const [coach] = await sql`select * from players where leaguepedia_page = 'Alpha-Coach'`;
    assert.equal(coach.country, null);

    const [unresolved] = await sql`select * from players where leaguepedia_page = ${UNRESOLVED_LINK}`;
    assert.equal(unresolved.display_name, "DeltaSupport");
    assert.equal(unresolved.real_name, null);

    const [team] = await sql`select * from teams where leaguepedia_name = 'Alpha'`;
    assert.equal(team.short_name, "ALP");
    assert.equal(team.region, "Spain");
  });

  it("never ingests rows of other leagues, years, sub-pages or games outside the schedule", async () => {
    await run().promise;
    const sql = testDb.sql;
    assert.deepEqual(
      (await sql`select overview_page from tournaments`).map((r) => r.overview_page),
      [TOURNAMENT],
    );
    assert.equal((await sql`select 1 from matches where leaguepedia_match_id = 'MS1'`).length, 0);
    assert.equal((await sql`select 1 from games where leaguepedia_game_id in ('GS1', 'G-ghost')`).length, 0);
    assert.equal((await sql`select 1 from players where leaguepedia_page = 'Showman'`).length, 0);
    assert.equal((await sql`select 1 from tournaments where name ilike '%showmatch%'`).length, 0);
  });

  it("only queries child tables by the exact OverviewPage", async () => {
    const { client, promise } = run();
    await promise;
    for (const table of ["MatchSchedule", "ScoreboardGames", "ScoreboardPlayers", "TournamentPlayers"]) {
      const queries = client.queries.filter((q) => q.tables.startsWith(`${table}=`));
      assert.equal(queries.length, 1, table);
      assert.match(queries[0].where ?? "", new RegExp(`OverviewPage\\s*=\\s*"${TOURNAMENT}"`), table);
    }
  });

  it("batches PlayerRedirects lookups in groups of at most 50 names", async () => {
    for (let i = 0; i < 120; i++) {
      data.TournamentPlayers.push({ OverviewPage: TOURNAMENT, Team: "Alpha", Link: `Extra${i}`, Player: `Extra${i}`, Role: "Top" });
    }
    const { client, promise } = run();
    const { counts } = await promise;
    assert.equal(counts.rosterEntries, 141);
    assert.equal(counts.unresolvedPlayers, 121);
    const lookups = client.queries.filter((q) => q.tables.startsWith("PlayerRedirects"));
    assert.ok(lookups.length >= 3);
    for (const query of lookups) {
      assert.ok((query.where?.match(/"/g)?.length ?? 0) / 2 <= 50);
    }
  });

  it("is idempotent: a second run leaves the same rows", async () => {
    await run().promise;
    const first = await snapshot();
    const { counts } = await run().promise;
    assert.deepEqual(counts, EXPECTED_COUNTS);
    assert.deepEqual(await snapshot(), first);
    const [{ count }] = await testDb.sql`select count(*)::int as count from ingestion_runs where status = 'succeeded'`;
    assert.equal(count, 2);
  });

  it("overwrites stored values with corrections from Leaguepedia", async () => {
    await run().promise;
    data.ScoreboardPlayers = data.ScoreboardPlayers.map((row) =>
      row.GameId === "G1" && row.Link === "Bravo-Mid" ? { ...row, Kills: "99" } : row,
    );
    data.MatchSchedule = data.MatchSchedule.map((row) => (row.MatchId === "M1" ? { ...row, Team2Score: "0" } : row));
    data.ScoreboardGames = data.ScoreboardGames.map((row) => (row.GameId === "G1" ? { ...row, Team1Kills: "" } : row));
    await run().promise;

    const [stat] = await testDb.sql`
      select pgs.kills from player_game_stats pgs join games g on g.id = pgs.game_id
      join players p on p.id = pgs.player_id where g.leaguepedia_game_id = 'G1' and p.leaguepedia_page = 'Bravo-Mid'`;
    assert.equal(stat.kills, 99);
    const [match] = await testDb.sql`select team2_score from matches where leaguepedia_match_id = 'M1'`;
    assert.equal(match.team2_score, 0);
    const [teamStat] = await testDb.sql`
      select gts.kills from game_team_stats gts join games g on g.id = gts.game_id
      where g.leaguepedia_game_id = 'G1' and gts.side = 1`;
    assert.equal(teamStat.kills, null);
  });

  it("marks the run failed with the error and rethrows", async () => {
    const client = createFakeClient(() => data, { failOn: "ScoreboardPlayers", failWith: new Error("boom") });
    await assert.rejects(
      ingestCompetitionSeason({ db: testDb.sql, client, competitionSlug: "lec", season: 2026 }),
      /boom/,
    );
    const [row] = await testDb.sql`select * from ingestion_runs`;
    assert.equal(row.status, "failed");
    assert.match(row.error, /boom/);
    assert.notEqual(row.finished_at, null);
    assert.equal((await testDb.sql`select 1 from tournaments`).length, 0);
  });

  it("rejects an unknown competition without recording a run", async () => {
    await assert.rejects(run({ competitionSlug: "nope" }).promise, /Unknown competition "nope"/);
    assert.equal((await testDb.sql`select 1 from ingestion_runs`).length, 0);
  });

  it("ingests a disabled competition: an lgc season is not refused (S5, S7)", async () => {
    // Point the sample (already rewritten to the LEC league) at LGC Rising's Leaguepedia league.
    data.Tournaments = data.Tournaments.map((row) =>
      row.League === "LoL EMEA Championship" ? { ...row, League: "League of Legends Game Changers" } : row,
    );
    const { client, promise } = run({ competitionSlug: "lgc" });
    const { counts } = await promise;
    assert.ok(client.queries.length > 0, 'the disabled lgc was queried, not refused');
    assert.deepEqual(counts, EXPECTED_COUNTS);
    const [tournament] = await testDb.sql`select name from tournaments`;
    assert.equal(tournament.name, "LES 2026 Spring");
  });

  it("has disabled_reason in the schema, no blocked_at, les=rosters, lgc=season, and the lgc row with its Leaguepedia league (S4, S7)", async () => {
    const [les] = await testDb.sql`select disabled_reason from competitions where slug = 'les'`;
    assert.equal(les.disabled_reason, "rosters", 'les disabled_reason is rosters');
    const [lgc] = await testDb.sql`select name, leaguepedia_league, disabled_reason from competitions where slug = 'lgc'`;
    assert.equal(lgc.name, "LGC Rising");
    assert.equal(lgc.leaguepedia_league, "League of Legends Game Changers");
    assert.equal(lgc.disabled_reason, "season");
    const [lec] = await testDb.sql`select disabled_reason from competitions where slug = 'lec'`;
    assert.equal(lec.disabled_reason, null, 'lec is active');
    const [{ n }] = await testDb.sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = current_schema() and table_name = 'competitions' and column_name = 'blocked_at'`;
    assert.equal(n, 0, 'no blocked_at column');
  });

  it("succeeds with zero counts when the season has no tournaments", async () => {
    const { counts } = await run({ season: 2030 }).promise;
    assert.deepEqual(counts, {
      tournaments: 0,
      matches: 0,
      games: 0,
      playerGameStats: 0,
      rosterEntries: 0,
      unresolvedPlayers: 0,
      warnings: 0,
    });
  });
});
