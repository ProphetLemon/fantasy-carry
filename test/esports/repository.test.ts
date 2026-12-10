import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../helpers/db.ts";
import type { Sql } from "../../src/db/client.ts";
import {
  type Db,
  finishIngestionRun,
  getCompetitionBySlug,
  replaceGamePlayerStats,
  replaceTournamentRoster,
  startIngestionRun,
  upsertGame,
  upsertMatch,
  upsertMatches,
  upsertPlayer,
  upsertPlayers,
  upsertTeam,
  upsertTeams,
  upsertTournament,
} from "../../src/esports/repository.ts";
import type {
  GameInput,
  MatchInput,
  PlayerGameStatsInput,
  TournamentInput,
} from "../../src/esports/types.ts";

async function withDb(fn: (sql: Sql) => Promise<void>): Promise<void> {
  const db = await createTestDb({ migrate: true });
  try {
    await fn(db.sql);
  } finally {
    await db.cleanup();
  }
}

async function count(sql: Sql, table: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from ${sql(table)}`;
  return n;
}

const spring: TournamentInput = {
  competitionSlug: "les",
  overviewPage: "LES/2026 Season/Spring Split",
  name: "LES 2026 Spring",
  season: 2026,
  startDate: "2026-01-14",
  endDate: null,
};

/** Seeds a tournament, two teams, a match and returns their ids. */
async function seedMatch(sql: Db) {
  const tournamentId = await upsertTournament(sql, spring);
  const teams = await upsertTeams(sql, [
    { leaguepediaName: "Movistar KOI Fénix", shortName: "MKF", region: "EMEA" },
    { leaguepediaName: "Los Heretics", shortName: "LH", region: "EMEA" },
  ]);
  const blue = teams.get("Movistar KOI Fénix")!;
  const red = teams.get("Los Heretics")!;
  const match: MatchInput = {
    leaguepediaMatchId: "LES/2026 Season/Spring Split_Week 1_1",
    tournamentId,
    team1Id: blue,
    team2Id: red,
    team1Score: 2,
    team2Score: 1,
    winner: 1,
    bestOf: 3,
    scheduledAt: new Date("2026-01-14T17:00:00Z"),
    weekLabel: "Week 1",
  };
  const matchId = await upsertMatch(sql, match);
  return { tournamentId, blue, red, match, matchId };
}

function gameInput(matchId: number, blue: number, red: number): GameInput {
  return {
    leaguepediaGameId: "LES/2026 Season/Spring Split_Week 1_1_1",
    matchId,
    gameNumber: 1,
    playedAt: new Date("2026-01-14T17:10:00Z"),
    winnerSide: 1,
    durationSeconds: 1845,
    patch: "26.1",
    teams: [
      { side: 1, teamId: blue, kills: 18, towers: 9, dragons: 3, barons: 1, riftHeralds: 1, inhibitors: 2, voidGrubs: 4 },
      { side: 2, teamId: red, kills: 7, towers: 2, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 2 },
    ],
  };
}

describe("esports schema", () => {
  it("seeds the LEC, LES and LGC competitions", async () => {
    await withDb(async (sql) => {
      const lec = await getCompetitionBySlug(sql, "lec");
      assert.equal(typeof lec?.id, "number");
      assert.deepEqual(lec, {
        id: lec?.id,
        slug: "lec",
        name: "LEC",
        leaguepediaLeague: "LoL EMEA Championship",
      });
      const les = await getCompetitionBySlug(sql, "les");
      assert.equal(les?.name, "LES");
      assert.equal(les?.leaguepediaLeague, "Liga Española de League of Legends");
      const lgc = await getCompetitionBySlug(sql, "lgc");
      assert.equal(lgc?.name, "LGC Rising");
      assert.equal(lgc?.leaguepediaLeague, "League of Legends Game Changers");
      assert.equal(await getCompetitionBySlug(sql, "lcs"), null);
      assert.equal(await count(sql, "competitions"), 3);
    });
  });

  it("rejects a roster role outside Top/Jungle/Mid/Bot/Support/Coach and leaves the roster unchanged", async () => {
    await withDb(async (sql) => {
      const { tournamentId, blue } = await seedMatch(sql);
      const playerId = await upsertPlayer(sql, { leaguepediaPage: "Alvaro", displayName: "Alvaro", realName: null, country: null });
      await replaceTournamentRoster(sql, tournamentId, [{ teamId: blue, playerId, role: "Support" }]);

      await assert.rejects(
        replaceTournamentRoster(sql, tournamentId, [{ teamId: blue, playerId, role: "ADC" as never }]),
        /check constraint/,
      );
      const rows = await sql`select role from tournament_roster`;
      assert.deepEqual(rows.map((r) => r.role), ["Support"]);
    });
  });

  it("rejects Coach as an in-game role in player stats", async () => {
    await withDb(async (sql) => {
      const { matchId, blue, red } = await seedMatch(sql);
      const gameId = await upsertGame(sql, gameInput(matchId, blue, red));
      const playerId = await upsertPlayer(sql, { leaguepediaPage: "Coachy", displayName: "Coachy", realName: null, country: null });
      await assert.rejects(
        replaceGamePlayerStats(sql, gameId, [statRow(playerId, blue, "Coach" as never)]),
        /check constraint/,
      );
      assert.equal(await count(sql, "player_game_stats"), 0);
    });
  });
});

describe("esports repository: idempotent upserts and corrections", () => {
  it("upsertTournament is idempotent, overwrites corrections and rejects an unknown competition", async () => {
    await withDb(async (sql) => {
      const id1 = await upsertTournament(sql, spring);
      const id2 = await upsertTournament(sql, spring);
      assert.equal(id1, id2);
      assert.equal(await count(sql, "tournaments"), 1);

      await upsertTournament(sql, { ...spring, name: "LES Spring 2026", endDate: "2026-03-05" });
      const [row] = await sql`select name, season, start_date::text as start, end_date::text as "end" from tournaments`;
      assert.deepEqual({ ...row }, { name: "LES Spring 2026", season: 2026, start: "2026-01-14", end: "2026-03-05" });

      await assert.rejects(upsertTournament(sql, { ...spring, competitionSlug: "nope", overviewPage: "X" }), /Unknown competition "nope"/);
      assert.equal(await count(sql, "tournaments"), 1);
    });
  });

  it("upsertTeams / upsertTeam are idempotent and overwrite corrections", async () => {
    await withDb(async (sql) => {
      const input = [
        { leaguepediaName: "G2 Esports", shortName: "G2", region: "EMEA" },
        { leaguepediaName: "Fnatic", shortName: "FNC", region: null },
      ];
      const first = await upsertTeams(sql, input);
      const second = await upsertTeams(sql, input);
      assert.deepEqual(second, first);
      assert.equal(first.size, 2);
      assert.equal(await count(sql, "teams"), 2);

      const fnc = await upsertTeam(sql, { leaguepediaName: "Fnatic", shortName: "FNC", region: "EMEA" });
      assert.equal(fnc, first.get("Fnatic"));
      const [row] = await sql`select short_name, region from teams where leaguepedia_name = 'Fnatic'`;
      assert.equal(row.region, "EMEA");
      assert.deepEqual(await upsertTeams(sql, []), new Map());
    });
  });

  it("upsertPlayers / upsertPlayer key on the Leaguepedia page, so a nickname change updates the same player", async () => {
    await withDb(async (sql) => {
      const input = [
        { leaguepediaPage: "Caps", displayName: "Caps", realName: "Rasmus Winther", country: "Denmark" },
        { leaguepediaPage: "Hans Sama", displayName: "Hans Sama", realName: null, country: "France" },
      ];
      const first = await upsertPlayers(sql, input);
      assert.deepEqual(await upsertPlayers(sql, input), first);
      assert.equal(await count(sql, "players"), 2);

      const id = await upsertPlayer(sql, { leaguepediaPage: "Hans Sama", displayName: "Hans", realName: "Steven Liv", country: "France" });
      assert.equal(id, first.get("Hans Sama"));
      const [row] = await sql`select display_name, real_name from players where id = ${id}`;
      assert.deepEqual({ ...row }, { display_name: "Hans", real_name: "Steven Liv" });
      assert.equal(await count(sql, "players"), 2);
    });
  });

  it("upsertMatch / upsertMatches are idempotent and overwrite corrected scores", async () => {
    await withDb(async (sql) => {
      const { match, matchId } = await seedMatch(sql);
      assert.equal(await upsertMatch(sql, match), matchId);
      const map = await upsertMatches(sql, [match]);
      assert.equal(map.get(match.leaguepediaMatchId), matchId);
      assert.equal(await count(sql, "matches"), 1);

      await upsertMatch(sql, { ...match, team1Score: 1, team2Score: 2, winner: 2 });
      const [row] = await sql`
        select team1_score, team2_score, winner, best_of, week_label, scheduled_at from matches
      `;
      assert.deepEqual({ ...row }, {
        team1_score: 1,
        team2_score: 2,
        winner: 2,
        best_of: 3,
        week_label: "Week 1",
        scheduled_at: new Date("2026-01-14T17:00:00Z"),
      });
    });
  });

  it("upsertMatch accepts TBD teams and unknown results as null", async () => {
    await withDb(async (sql) => {
      const { tournamentId } = await seedMatch(sql);
      await upsertMatch(sql, {
        leaguepediaMatchId: "LES/2026 Season/Spring Playoffs_Final_1",
        tournamentId,
        team1Id: null,
        team2Id: null,
        team1Score: null,
        team2Score: null,
        winner: null,
        bestOf: 5,
        scheduledAt: null,
        weekLabel: null,
      });
      assert.equal(await count(sql, "matches"), 2);
    });
  });

  it("upsertGame is idempotent and replaces both teams' stats, including a side swap correction", async () => {
    await withDb(async (sql) => {
      const { matchId, blue, red } = await seedMatch(sql);
      const input = gameInput(matchId, blue, red);
      const gameId = await upsertGame(sql, input);
      assert.equal(await upsertGame(sql, input), gameId);
      assert.equal(await count(sql, "games"), 1);
      assert.equal(await count(sql, "game_team_stats"), 2);

      // Correction: sides were swapped and an unknown stat became known.
      await upsertGame(sql, {
        ...input,
        winnerSide: 2,
        durationSeconds: 1900,
        teams: [
          { ...input.teams[1], side: 1, voidGrubs: null },
          { ...input.teams[0], side: 2 },
        ],
      });
      const [game] = await sql`select winner_side, duration_seconds, patch from games where id = ${gameId}`;
      assert.deepEqual({ ...game }, { winner_side: 2, duration_seconds: 1900, patch: "26.1" });
      const stats = await sql`select side, team_id, kills, void_grubs from game_team_stats order by side`;
      assert.deepEqual(stats.map((r) => ({ ...r })), [
        { side: 1, team_id: red, kills: 7, void_grubs: null },
        { side: 2, team_id: blue, kills: 18, void_grubs: 4 },
      ]);
    });
  });
});

function statRow(playerId: number, teamId: number, role: PlayerGameStatsInput["role"]): PlayerGameStatsInput {
  return {
    playerId,
    teamId,
    role,
    champion: "Rell",
    won: true,
    kills: 1,
    deaths: 2,
    assists: 15,
    cs: 40,
    gold: 9000,
    visionScore: 136,
    damageToChampions: null,
  };
}

describe("esports repository: transactional replaces", () => {
  it("replaceTournamentRoster is idempotent, keeps multi-role entries and removes entries absent from the new set", async () => {
    await withDb(async (sql) => {
      const { tournamentId, blue, red } = await seedMatch(sql);
      const players = await upsertPlayers(sql, [
        { leaguepediaPage: "A", displayName: "A", realName: null, country: null },
        { leaguepediaPage: "B", displayName: "B", realName: null, country: null },
      ]);
      const a = players.get("A")!;
      const b = players.get("B")!;
      // Another tournament's roster must survive the replace.
      const otherId = await upsertTournament(sql, { ...spring, overviewPage: "LES/2026 Season/Summer Split" });
      await replaceTournamentRoster(sql, otherId, [{ teamId: red, playerId: b, role: "Mid" }]);

      const roster = [
        { teamId: blue, playerId: a, role: "Top" as const },
        { teamId: blue, playerId: a, role: "Jungle" as const },
        { teamId: blue, playerId: b, role: "Coach" as const },
      ];
      await replaceTournamentRoster(sql, tournamentId, roster);
      await replaceTournamentRoster(sql, tournamentId, roster);
      assert.equal(await count(sql, "tournament_roster"), 4);

      await replaceTournamentRoster(sql, tournamentId, [{ teamId: blue, playerId: a, role: "Top" }]);
      const rows = await sql`
        select tournament_id, player_id, role from tournament_roster order by tournament_id, role
      `;
      assert.deepEqual(rows.map((r) => ({ ...r })), [
        { tournament_id: tournamentId, player_id: a, role: "Top" },
        { tournament_id: otherId, player_id: b, role: "Mid" },
      ]);
    });
  });

  it("replaceGamePlayerStats is idempotent, overwrites corrections and removes a stale player row for that game only", async () => {
    await withDb(async (sql) => {
      const { matchId, blue, red } = await seedMatch(sql);
      const game1 = await upsertGame(sql, gameInput(matchId, blue, red));
      const game2 = await upsertGame(sql, {
        ...gameInput(matchId, blue, red),
        leaguepediaGameId: "LES/2026 Season/Spring Split_Week 1_1_2",
        gameNumber: 2,
      });
      const players = await upsertPlayers(sql, [
        { leaguepediaPage: "Wrong", displayName: "Wrong", realName: null, country: null },
        { leaguepediaPage: "Right", displayName: "Right", realName: null, country: null },
      ]);
      const wrong = players.get("Wrong")!;
      const right = players.get("Right")!;

      await replaceGamePlayerStats(sql, game1, [statRow(wrong, blue, "Support")]);
      await replaceGamePlayerStats(sql, game1, [statRow(wrong, blue, "Support")]);
      await replaceGamePlayerStats(sql, game2, [statRow(wrong, blue, "Support")]);
      assert.equal(await count(sql, "player_game_stats"), 2);

      // Leaguepedia corrects the attribution in game 1 and a stat value.
      await replaceGamePlayerStats(sql, game1, [{ ...statRow(right, blue, "Support"), visionScore: 144 }]);
      const rows = await sql`
        select game_id, player_id, vision_score, won, damage_to_champions
        from player_game_stats order by game_id
      `;
      assert.deepEqual(rows.map((r) => ({ ...r })), [
        { game_id: game1, player_id: right, vision_score: 144, won: true, damage_to_champions: null },
        { game_id: game2, player_id: wrong, vision_score: 136, won: true, damage_to_champions: null },
      ]);
    });
  });
});

describe("esports repository: caller transactions", () => {
  it("runs inside a caller transaction and rolls back with it", async () => {
    await withDb(async (sql) => {
      await assert.rejects(
        sql.begin(async (tx) => {
          const { tournamentId, blue, matchId, red } = await seedMatch(tx);
          const playerId = await upsertPlayer(tx, { leaguepediaPage: "A", displayName: "A", realName: null, country: null });
          await replaceTournamentRoster(tx, tournamentId, [{ teamId: blue, playerId, role: "Mid" }]);
          await upsertGame(tx, gameInput(matchId, blue, red));
          throw new Error("abort ingestion");
        }),
        /abort ingestion/,
      );
      for (const table of ["tournaments", "teams", "players", "tournament_roster", "matches", "games", "game_team_stats"]) {
        assert.equal(await count(sql, table), 0, table);
      }
    });
  });
});

describe("esports repository: ingestion runs", () => {
  it("starts a run as running and finishes it as succeeded with counts", async () => {
    await withDb(async (sql) => {
      const runId = await startIngestionRun(sql, { competitionSlug: "les", season: 2026 });
      const [running] = await sql`select status, finished_at, counts, error from ingestion_runs where id = ${runId}`;
      assert.deepEqual({ ...running }, { status: "running", finished_at: null, counts: null, error: null });

      await finishIngestionRun(sql, runId, { status: "succeeded", counts: { matches: 28, games: 63 } });
      const [done] = await sql`
        select status, finished_at is not null as finished, counts, error from ingestion_runs where id = ${runId}
      `;
      assert.deepEqual({ ...done }, { status: "succeeded", finished: true, counts: { matches: 28, games: 63 }, error: null });

      await assert.rejects(
        finishIngestionRun(sql, runId, { status: "failed", error: "again" }),
        new RegExp(`Ingestion run ${runId} is not running`),
      );
    });
  });

  it("finishes a run as failed with the error message and partial counts", async () => {
    await withDb(async (sql) => {
      const runId = await startIngestionRun(sql, { competitionSlug: "lec", season: 2026 });
      await finishIngestionRun(sql, runId, { status: "failed", error: "HTTP 503", counts: { matches: 3 } });
      const [row] = await sql`
        select status, finished_at is not null as finished, counts, error from ingestion_runs where id = ${runId}
      `;
      assert.deepEqual({ ...row }, { status: "failed", finished: true, counts: { matches: 3 }, error: "HTTP 503" });

      await assert.rejects(startIngestionRun(sql, { competitionSlug: "nope", season: 2026 }), /Unknown competition "nope"/);
      assert.equal(await count(sql, "ingestion_runs"), 1);
    });
  });
});
