import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ingestCompetitionSeason } from "../../src/ingest/pipeline.ts";
import type { CargoQuery, CargoRow, LeaguepediaClient } from "../../src/leaguepedia/client.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";

type Data = Record<string, CargoRow[]>;

/** Minimal fake: supports `A.F="x"`, `A.F=123` and `A.F IN ("x","y")` joined by AND. */
function fakeClient(data: () => Data, failOn?: { table: string; error: Error }): LeaguepediaClient {
  return {
    async cargoQuery(q: CargoQuery) {
      const table = q.tables.split("=")[0];
      if (failOn && failOn.table === table) throw failOn.error;
      const clauses = (q.where ?? "").split(/ AND /).filter(Boolean).map((c) => {
        const m = /^\w+\.(\w+)\s*(=|IN)\s*(.+)$/.exec(c.trim());
        if (!m) throw new Error(`unparsed ${c}`);
        const values = [...m[3].matchAll(/"((?:[^"\\]|\\.)*)"|(\d+)/g)].map((v) => (v[1] ?? v[2]).replace(/\\(.)/g, "$1"));
        return { field: m[1], values };
      });
      return (data()[table] ?? [])
        .filter((r) => clauses.every((c) => c.values.includes(r[c.field] ?? "")))
        .map((r) => ({ ...r }));
    },
  };
}

const PAGE = "LES/2026 Season/Spring Split";
const PAGE2 = "LES/2026 Season/Spring Playoffs";
const SHOW = `${PAGE}/Classic Showmatch`;
const ROLES = ["Top", "Jungle", "Mid", "Bot", "Support"];

function players(gameId: string, matchId: string, page: string, t1: string, t2: string, win: 1 | 2): CargoRow[] {
  return [t1, t2].flatMap((team, i) =>
    ROLES.map((role, r) => ({
      GameId: gameId, MatchId: matchId, OverviewPage: page, Link: `${team} ${role}`, Name: `${team}${role}`,
      Team: team, Role: role, Champion: `C${r}`, PlayerWin: i + 1 === win ? "Yes" : "No", Side: String(i + 1),
      Kills: "1", Deaths: "2", Assists: "3", CS: "200", Gold: "10000", VisionScore: r === 0 ? "" : "30",
      DamageToChampions: "12000",
    })),
  );
}

function game(id: string, matchId: string, page: string, n: number, t1: string, t2: string, len = "31.5166667"): CargoRow {
  const row: CargoRow = {
    GameId: id, MatchId: matchId, OverviewPage: page, N_GameInMatch: String(n), DateTime_UTC: "2026-03-01 18:00:00",
    Team1: t1, Team2: t2, WinTeam: t1, Winner: "1", Gamelength_Number: len, Patch: "26.5",
  };
  for (const s of ["Team1", "Team2"]) for (const f of ["Kills", "Towers", "Dragons", "Barons", "RiftHeralds", "Inhibitors", "VoidGrubs"]) row[`${s}${f}`] = "2";
  row.Team1VoidGrubs = "";
  return row;
}

function base(): Data {
  return {
    Tournaments: [
      { OverviewPage: PAGE, Name: "Spring Split", DateStart: "2026-01-10", Date: "2026-03-30", Year: "2026", League: "Liga Española de League of Legends" },
      { OverviewPage: SHOW, Name: "Showmatch", DateStart: "2026-02-01", Date: "", Year: "2026", League: "LoL Classic Showmatch" },
    ],
    MatchSchedule: [
      { MatchId: "M1", Team1: "Alpha", Team2: "Bravo", Team1Score: "2", Team2Score: "1", Winner: "1", BestOf: "3", DateTime_UTC: "2026-03-01 18:00:00", Tab: "Week 1", OverviewPage: PAGE },
      { MatchId: "M2", Team1: "TBD", Team2: "", Team1Score: "", Team2Score: "", Winner: "", BestOf: "3", DateTime_UTC: "", Tab: "Week 2", OverviewPage: PAGE },
      { MatchId: "S1", Team1: "Alpha", Team2: "Bravo", Team1Score: "1", Team2Score: "0", Winner: "1", BestOf: "1", DateTime_UTC: "2026-03-02 18:00:00", Tab: "Show", OverviewPage: SHOW },
    ],
    ScoreboardGames: [
      game("G1", "M1", PAGE, 1, "Alpha", "Bravo"),
      game("G2", "M1", PAGE, 2, "Bravo", "Alpha"),
      game("G3", "M1", PAGE, 3, "Alpha", "Bravo"),
      game("SG1", "S1", SHOW, 1, "Alpha", "Bravo"),
    ],
    ScoreboardPlayers: [
      ...players("G1", "M1", PAGE, "Alpha", "Bravo", 1),
      ...players("G2", "M1", PAGE, "Bravo", "Alpha", 1),
      ...players("G3", "M1", PAGE, "Alpha", "Bravo", 1),
      ...players("SG1", "S1", SHOW, "Alpha", "Bravo", 1),
    ],
    TournamentPlayers: [
      ...ROLES.map((role) => ({ OverviewPage: PAGE, Team: "Alpha", Link: `Alpha ${role}`, Player: `Alpha${role}`, Role: role })),
      ...ROLES.map((role) => ({ OverviewPage: PAGE, Team: "Bravo", Link: `Bravo ${role}`, Player: `Bravo${role}`, Role: role })),
      { OverviewPage: PAGE, Team: "Alpha", Link: "Alpha Coach", Player: "AlphaCoach", Role: "Coach,Support" },
      { OverviewPage: PAGE, Team: "Bravo", Link: "Bravo Analyst", Player: "BravoAnalyst", Role: "Analyst" },
      { OverviewPage: SHOW, Team: "Alpha", Link: "Show Guy", Player: "ShowGuy", Role: "Mid" },
    ],
    PlayerRedirects: [
      ...["Alpha", "Bravo"].flatMap((t) => ROLES.map((r) => ({ AllName: `${t} ${r}`, OverviewPage: `${t} ${r}` }))),
      { AllName: "Alpha Coach", OverviewPage: "Alpha Coach" },
    ],
    Teams: [
      { Name: "Alpha", Short: "ALP", Region: "EMEA" },
      { Name: "Bravo", Short: "BRV", Region: "EMEA" },
    ],
    Players: [],
  };
}

const TABLES = ["tournaments", "teams", "players", "tournament_roster", "matches", "games", "game_team_stats", "player_game_stats"];

let db: TestDb;
let data: Data;
beforeEach(async () => {
  db = await createTestDb({ migrate: true });
  data = base();
});
afterEach(async () => db.cleanup());

const run = (client = fakeClient(() => data)) =>
  ingestCompetitionSeason({ db: db.sql, client, competitionSlug: "les", season: 2026 });

async function snapshot() {
  const out: Record<string, unknown> = {};
  for (const t of TABLES) out[t] = await db.sql.unsafe(`select * from ${t} order by 1, 2, 3`);
  return JSON.stringify(out);
}

describe("S3/S6 mapping into the database", () => {
  it("stores exact-page data only, TBD as NULL, empty stats as NULL, rounded duration", async () => {
    const { counts } = await run();
    assert.equal(counts.tournaments, 1);
    assert.equal(counts.matches, 2);
    assert.equal(counts.games, 3);
    assert.equal(counts.playerGameStats, 30);
    const [t] = await db.sql`select overview_page, start_date::text, end_date::text from tournaments`;
    assert.deepEqual({ ...t }, { overview_page: PAGE, start_date: "2026-01-10", end_date: "2026-03-30" });
    const m2 = await db.sql`select team1_id, team2_id, week_label, scheduled_at from matches where leaguepedia_match_id = 'M2'`;
    assert.deepEqual({ ...m2[0] }, { team1_id: null, team2_id: null, week_label: "Week 2", scheduled_at: null });
    assert.equal((await db.sql`select count(*)::int as n from matches where leaguepedia_match_id = 'S1'`)[0].n, 0);
    assert.equal((await db.sql`select count(*)::int as n from players where leaguepedia_page = 'Show Guy'`)[0].n, 0);
    const [g] = await db.sql`select duration_seconds, winner_side, patch from games where leaguepedia_game_id = 'G1'`;
    assert.deepEqual({ ...g }, { duration_seconds: 1891, winner_side: 1, patch: "26.5" });
    const [gts] = await db.sql`select void_grubs, dragons from game_team_stats gts join games g on g.id = gts.game_id where g.leaguepedia_game_id = 'G1' and side = 1`;
    assert.deepEqual({ ...gts }, { void_grubs: null, dragons: 2 });
    const vis = await db.sql`select count(*)::int as n from player_game_stats where vision_score is null`;
    assert.equal(vis[0].n, 6);
  });

  it("splits combined roster roles and skips unknown roles", async () => {
    const { counts } = await run();
    const coach = await db.sql`select r.role from tournament_roster r join players p on p.id = r.player_id where p.leaguepedia_page = 'Alpha Coach' order by 1`;
    assert.deepEqual(coach.map((r) => r.role), ["Coach", "Support"]);
    assert.equal((await db.sql`select count(*)::int as n from players where leaguepedia_page = 'Bravo Analyst'`)[0].n, 0);
    assert.equal(counts.rosterEntries, 12);
    assert.ok(counts.warnings >= 1);
  });
});

describe("S4 idempotency and corrections", () => {
  it("re-running yields byte-identical tables and equal run counts", async () => {
    const a = await run();
    const before = await snapshot();
    const b = await run();
    assert.equal(await snapshot(), before);
    assert.deepEqual(b.counts, a.counts);
    const runs = await db.sql`select status, counts, finished_at is not null as done from ingestion_runs order by id`;
    assert.deepEqual(runs.map((r) => [r.status, r.done]), [["succeeded", true], ["succeeded", true]]);
  });

  it("overwrites corrected values and removes vanished roster and stat rows", async () => {
    await run();
    data.ScoreboardPlayers.find((r) => r.GameId === "G1" && r.Link === "Alpha Top")!.Kills = "9";
    data.ScoreboardPlayers = data.ScoreboardPlayers.filter((r) => !(r.GameId === "G1" && r.Link === "Bravo Mid"));
    data.TournamentPlayers = data.TournamentPlayers.filter((r) => r.Link !== "Alpha Coach");
    data.MatchSchedule[0].Team1Score = "1";
    data.ScoreboardGames[0].Gamelength_Number = "";
    await run();
    const k = await db.sql`select s.kills from player_game_stats s join players p on p.id = s.player_id join games g on g.id = s.game_id where p.leaguepedia_page = 'Alpha Top' and g.leaguepedia_game_id = 'G1'`;
    assert.equal(k[0].kills, 9);
    assert.equal((await db.sql`select count(*)::int as n from player_game_stats s join games g on g.id = s.game_id where g.leaguepedia_game_id = 'G1'`)[0].n, 9);
    assert.equal((await db.sql`select count(*)::int as n from tournament_roster r join players p on p.id = r.player_id where p.leaguepedia_page = 'Alpha Coach'`)[0].n, 0);
    assert.equal((await db.sql`select team1_score from matches where leaguepedia_match_id = 'M1'`)[0].team1_score, 1);
    assert.equal((await db.sql`select duration_seconds from games where leaguepedia_game_id = 'G1'`)[0].duration_seconds, null);
  });

  it("accepts a corrected game order within a match (N_GameInMatch swap)", async () => {
    await run();
    data.ScoreboardGames[0].N_GameInMatch = "2";
    data.ScoreboardGames[1].N_GameInMatch = "1";
    await run();
    const rows = await db.sql`select leaguepedia_game_id as id, game_number as n from games where leaguepedia_game_id in ('G1','G2') order by 1`;
    assert.deepEqual(rows.map((r) => [r.id, r.n]), [["G1", 2], ["G2", 1]]);
  });

  it("mirrors a GameId rename within a match: the old game is removed with its stats", async () => {
    await run();
    data.ScoreboardGames[2].GameId = "G3b";
    for (const r of data.ScoreboardPlayers) if (r.GameId === "G3") r.GameId = "G3b";
    const { counts } = await run();
    const games = await db.sql`select leaguepedia_game_id as id, game_number as n from games order by 1`;
    assert.deepEqual(games.map((g) => [g.id, g.n]), [["G1", 1], ["G2", 2], ["G3b", 3]]);
    assert.equal((await db.sql`select count(*)::int as n from game_team_stats`)[0].n, 6);
    assert.equal((await db.sql`select count(*)::int as n from player_game_stats`)[0].n, 30);
    assert.equal(counts.games, 3);
  });

  it("keeps a stored game that is still upstream but skipped this run (unmappable row)", async () => {
    await run();
    data.ScoreboardGames[2].Team2 = "";
    const { counts } = await run();
    const games = await db.sql`select leaguepedia_game_id as id from games order by 1`;
    assert.deepEqual(games.map((g) => g.id), ["G1", "G2", "G3"]);
    assert.equal((await db.sql`select count(*)::int as n from player_game_stats`)[0].n, 30);
    assert.ok(counts.warnings >= 1);
  });

  it("does not prune any game when Leaguepedia returns no games for the tournament", async () => {
    await run();
    data.ScoreboardGames = [];
    data.ScoreboardPlayers = [];
    await run();
    assert.equal((await db.sql`select count(*)::int as n from games`)[0].n, 3);
    assert.equal((await db.sql`select count(*)::int as n from player_game_stats`)[0].n, 30);
  });
});

describe("S5 run records and transactional writes", () => {
  it("a mid-write failure rolls the tournament back and records a failed run", async () => {
    await run();
    const before = await snapshot();
    data.ScoreboardPlayers.find((r) => r.GameId === "G3" && r.Link === "Bravo Bot")!.Kills = "-1";
    data.MatchSchedule[0].Team1Score = "0";
    await assert.rejects(run());
    assert.equal(await snapshot(), before);
    const [last] = await db.sql`select status, error, counts, finished_at is not null as done from ingestion_runs order by id desc limit 1`;
    assert.equal(last.status, "failed");
    assert.equal(last.done, true);
    assert.match(last.error, /check constraint|violates/);
  });

  it("a failure in a later tournament keeps earlier tournaments and records failed", async () => {
    data.Tournaments.push({ OverviewPage: PAGE2, Name: "Playoffs", DateStart: "2026-04-01", Date: "", Year: "2026", League: "Liga Española de League of Legends" });
    data.MatchSchedule.push({ MatchId: "P1", Team1: "Alpha", Team2: "Bravo", Team1Score: "", Team2Score: "", Winner: "", BestOf: "5", DateTime_UTC: "", Tab: "Final", OverviewPage: PAGE2 });
    data.ScoreboardGames.push(game("PG1", "P1", PAGE2, 1, "Alpha", "Alpha"));
    await assert.rejects(run());
    assert.equal((await db.sql`select count(*)::int as n from tournaments`)[0].n, 1);
    assert.equal((await db.sql`select count(*)::int as n from matches where leaguepedia_match_id = 'P1'`)[0].n, 0);
    const [last] = await db.sql`select status from ingestion_runs order by id desc limit 1`;
    assert.equal(last.status, "failed");
  });

  it("a Leaguepedia error is recorded verbatim on the failed run", async () => {
    await assert.rejects(run(fakeClient(() => data, { table: "ScoreboardPlayers", error: new Error("Leaguepedia ratelimited: x") })), /ratelimited/);
    const [last] = await db.sql`select status, error from ingestion_runs order by id desc limit 1`;
    assert.deepEqual({ ...last }, { status: "failed", error: "Leaguepedia ratelimited: x" });
    assert.equal((await db.sql`select count(*)::int as n from tournaments`)[0].n, 0);
  });

  it("an unknown competition throws without a run row", async () => {
    await assert.rejects(
      ingestCompetitionSeason({ db: db.sql, client: fakeClient(() => data), competitionSlug: "xyz", season: 2026 }),
      /Unknown competition "xyz"/,
    );
    assert.equal((await db.sql`select count(*)::int as n from ingestion_runs`)[0].n, 0);
  });
});
