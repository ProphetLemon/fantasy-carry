import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../../helpers/db.ts";
import {
  type Db,
  replaceGamePlayerStats,
  upsertGame,
  upsertMatches,
  upsertPlayers,
  upsertTeams,
  upsertTournament,
} from "../../../src/esports/repository.ts";
import type { GameTeamStatsInput, PlayerGameStatsInput, Role, Side } from "../../../src/esports/types.ts";
import { loadWeekStats } from "../../../src/game/scoring/repository.ts";

function teamStats(side: Side, teamId: number, base: number, nulls = false): GameTeamStatsInput {
  return {
    side,
    teamId,
    kills: nulls ? null : base + 10,
    towers: base,
    dragons: base % 5,
    barons: base % 2,
    riftHeralds: 1 - (base % 2),
    inhibitors: base % 3,
    voidGrubs: base % 7,
  };
}

function playerStats(playerId: number, teamId: number, role: Role, won: boolean, kills: number | null): PlayerGameStatsInput {
  return {
    playerId,
    teamId,
    role,
    champion: "Champion",
    won,
    kills,
    deaths: 2,
    assists: 7,
    cs: 250,
    gold: 12000,
    visionScore: 40,
    damageToChampions: 18000,
  };
}

async function seed(db: Db) {
  const lec = await upsertTournament(db, {
    competitionSlug: "lec",
    overviewPage: "LEC/2026 Season/Spring Season",
    name: "LEC 2026 Spring",
    season: 2026,
    startDate: "2026-03-28",
    endDate: null,
  });
  const les = await upsertTournament(db, {
    competitionSlug: "les",
    overviewPage: "LES/2026 Season/Spring Split",
    name: "LES 2026 Spring",
    season: 2026,
    startDate: "2026-04-08",
    endDate: null,
  });
  const teams = await upsertTeams(db, [
    { leaguepediaName: "Alpha", shortName: "ALP", region: "EMEA" },
    { leaguepediaName: "Bravo", shortName: "BRV", region: "EMEA" },
    { leaguepediaName: "Charlie", shortName: "CHA", region: "EMEA" },
  ]);
  const [a, b, c] = ["Alpha", "Bravo", "Charlie"].map((name) => teams.get(name)!) as [number, number, number];
  const players = await upsertPlayers(db, [
    { leaguepediaPage: "Alpha Top", displayName: "AT", realName: null, country: null },
    { leaguepediaPage: "Bravo Top", displayName: "BT", realName: null, country: null },
    { leaguepediaPage: "Charlie Top", displayName: "CT", realName: null, country: null },
  ]);
  const [pa, pb, pc] = ["Alpha Top", "Bravo Top", "Charlie Top"].map((page) => players.get(page)!) as [number, number, number];

  const match = (id: string, tournamentId: number, team1Id: number, team2Id: number, weekLabel: string) => ({
    leaguepediaMatchId: id,
    tournamentId,
    team1Id,
    team2Id,
    team1Score: null,
    team2Score: null,
    winner: null,
    bestOf: 3,
    scheduledAt: new Date("2026-03-28T16:00:00Z"),
    weekLabel,
  });
  const matches = await upsertMatches(db, [
    match("m1", lec, a, b, "Week 1"),
    match("m2", lec, a, c, "Week 2"),
    match("m3", lec, b, c, "Week 1"),
    match("m4", les, a, b, "Week 1"),
  ]);

  const game = async (id: string, matchKey: string, gameNumber: number, winnerSide: Side | null, t1: number, t2: number, nullKills = false) =>
    upsertGame(db, {
      leaguepediaGameId: id,
      matchId: matches.get(matchKey)!,
      gameNumber,
      playedAt: null,
      winnerSide,
      durationSeconds: 1800,
      patch: "26.1",
      teams: [teamStats(1, t1, 9), teamStats(2, t2, 4, nullKills)],
    });

  // Week 1 of LEC: Alpha vs Bravo, two games (Alpha wins game 1, Bravo wins game 2).
  const g1 = await game("g1", "m1", 1, 1, a, b);
  await replaceGamePlayerStats(db, g1, [playerStats(pa, a, "Top", true, 4), playerStats(pb, b, "Top", false, 1)]);
  const g2 = await game("g2", "m1", 2, 2, a, b);
  await replaceGamePlayerStats(db, g2, [playerStats(pa, a, "Top", false, 2), playerStats(pb, b, "Top", true, 6)]);
  // Week 1 of LEC: Bravo vs Charlie, winner unknown and an unknown player stat.
  const g3 = await game("g3", "m3", 1, null, b, c, true);
  await replaceGamePlayerStats(db, g3, [playerStats(pb, b, "Top", false, null), playerStats(pc, c, "Top", false, 3)]);
  // Week 2 of LEC and Week 1 of another tournament: never part of the requested week.
  const g4 = await game("g4", "m2", 1, 1, a, c);
  await replaceGamePlayerStats(db, g4, [playerStats(pa, a, "Top", true, 9)]);
  const g5 = await game("g5", "m4", 1, 1, a, b);
  await replaceGamePlayerStats(db, g5, [playerStats(pa, a, "Top", true, 8)]);

  return { lec, a, b, c, pa, pb, pc, g1, g2, g3 };
}

describe("loadWeekStats", () => {
  it("returns the complete stat rows of the requested players and teams for one tournament week", async () => {
    const testDb = await createTestDb({ migrate: true });
    try {
      const { lec, a, b, pa, pb, g1, g2 } = await seed(testDb.sql);
      const stats = await loadWeekStats(testDb.sql, { tournamentId: lec, weekLabel: "Week 1", playerIds: [pa, pb], teamIds: [a, b] });

      const statLine = { deaths: 2, assists: 7, cs: 250, gold: 12000, visionScore: 40, damageToChampions: 18000 };
      assert.deepEqual(stats.playerGames, [
        { gameId: g1, playerId: pa, teamId: a, role: "Top", kills: 4, ...statLine },
        { gameId: g1, playerId: pb, teamId: b, role: "Top", kills: 1, ...statLine },
        { gameId: g2, playerId: pa, teamId: a, role: "Top", kills: 2, ...statLine },
        { gameId: g2, playerId: pb, teamId: b, role: "Top", kills: 6, ...statLine },
      ]);

      const blue = { kills: 19, towers: 9, dragons: 4, barons: 1, riftHeralds: 0, inhibitors: 0, voidGrubs: 2 };
      const red = { kills: 14, towers: 4, dragons: 4, barons: 0, riftHeralds: 1, inhibitors: 1, voidGrubs: 4 };
      assert.deepEqual(stats.teamGames, [
        { gameId: g1, teamId: a, won: true, ...blue },
        { gameId: g1, teamId: b, won: false, ...red },
        { gameId: g2, teamId: a, won: false, ...blue },
        { gameId: g2, teamId: b, won: true, ...red },
      ]);

      // Bravo's game 3 has an unknown winner (team row) and an unknown kill count (player row).
      assert.equal(stats.incompletePlayerRows, 1);
      assert.equal(stats.incompleteTeamRows, 1);
    } finally {
      await testDb.cleanup();
    }
  });

  it("returns nothing for empty id lists", async () => {
    const testDb = await createTestDb({ migrate: true });
    try {
      const { lec } = await seed(testDb.sql);
      const stats = await loadWeekStats(testDb.sql, { tournamentId: lec, weekLabel: "Week 1", playerIds: [], teamIds: [] });
      assert.deepEqual(stats, { playerGames: [], teamGames: [], incompletePlayerRows: 0, incompleteTeamRows: 0 });
    } finally {
      await testDb.cleanup();
    }
  });
});
