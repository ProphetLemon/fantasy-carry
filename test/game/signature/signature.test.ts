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
import { signatureChampions } from "../../../src/game/signature/repository.ts";

interface Fixture {
  db: Db;
  teamA: number;
  teamB: number;
  playerA: number;
  playerB: number;
  tournament: (competitionSlug: string, season: number) => Promise<number>;
  /** Seeds one game where the chosen player played `champion`. */
  game: (opts: {
    id: string;
    tournamentId: number;
    champion: string;
    playedAt: Date | null;
    player?: "A" | "B";
  }) => Promise<number>;
}

async function fixture(db: Db): Promise<Fixture> {
  const teams = await upsertTeams(db, [
    { leaguepediaName: "Alpha", shortName: "ALP", region: "EMEA" },
    { leaguepediaName: "Bravo", shortName: "BRV", region: "EMEA" },
  ]);
  const teamA = teams.get("Alpha")!;
  const teamB = teams.get("Bravo")!;
  const players = await upsertPlayers(db, [
    { leaguepediaPage: "Alpha Top", displayName: "AT", realName: null, country: null },
    { leaguepediaPage: "Bravo Top", displayName: "BT", realName: null, country: null },
  ]);
  const playerA = players.get("Alpha Top")!;
  const playerB = players.get("Bravo Top")!;

  const tournament = (competitionSlug: string, season: number) =>
    upsertTournament(db, {
      competitionSlug,
      overviewPage: `${competitionSlug.toUpperCase()}/${season} Season/Spring`,
      name: `${competitionSlug} ${season}`,
      season,
      startDate: `${season}-03-01`,
      endDate: null,
    });

  const game: Fixture["game"] = async ({ id, tournamentId, champion, playedAt, player = "A" }) => {
    const matches = await upsertMatches(db, [
      {
        leaguepediaMatchId: `match-${id}`,
        tournamentId,
        team1Id: teamA,
        team2Id: teamB,
        team1Score: null,
        team2Score: null,
        winner: null,
        bestOf: 1,
        scheduledAt: playedAt,
        weekLabel: "Week 1",
      },
    ]);
    const gameId = await upsertGame(db, {
      leaguepediaGameId: id,
      matchId: matches.get(`match-${id}`)!,
      gameNumber: 1,
      playedAt,
      winnerSide: 1,
      durationSeconds: 1800,
      patch: "26.1",
      teams: [
        { side: 1, teamId: teamA, kills: 10, towers: 8, dragons: 2, barons: 1, riftHeralds: 1, inhibitors: 1, voidGrubs: 3 },
        { side: 2, teamId: teamB, kills: 5, towers: 2, dragons: 1, barons: 0, riftHeralds: 1, inhibitors: 0, voidGrubs: 3 },
      ],
    });
    await replaceGamePlayerStats(db, gameId, [
      {
        playerId: player === "A" ? playerA : playerB,
        teamId: player === "A" ? teamA : teamB,
        role: "Top",
        champion,
        won: true,
        kills: 1,
        deaths: 1,
        assists: 1,
        cs: 200,
        gold: 10000,
        visionScore: 30,
        damageToChampions: 15000,
      },
    ]);
    return gameId;
  };

  return { db, teamA, teamB, playerA, playerB, tournament, game };
}

async function withDb(fn: (f: Fixture) => Promise<void>): Promise<void> {
  const testDb = await createTestDb({ migrate: true });
  try {
    await fn(await fixture(testDb.sql));
  } finally {
    await testDb.cleanup();
  }
}

const day = (n: number) => new Date(Date.UTC(2026, 2, n, 16));

describe("signatureChampions", () => {
  it("picks the champion with the most games in the season", async () => {
    await withDb(async (f) => {
      const t = await f.tournament("lec", 2026);
      await f.game({ id: "g1", tournamentId: t, champion: "Ahri", playedAt: day(1) });
      await f.game({ id: "g2", tournamentId: t, champion: "Azir", playedAt: day(2) });
      await f.game({ id: "g3", tournamentId: t, champion: "Ahri", playedAt: day(3) });
      await f.game({ id: "g4", tournamentId: t, champion: "Azir", playedAt: day(4) });
      await f.game({ id: "g5", tournamentId: t, champion: "Ahri", playedAt: day(5) });
      await f.game({ id: "g6", tournamentId: t, champion: "Azir", playedAt: day(6) });
      await f.game({ id: "g7", tournamentId: t, champion: "Ahri", playedAt: day(0) });

      const result = await signatureChampions(f.db, { competitionSlug: "lec", season: 2026, playerIds: [f.playerA] });
      assert.deepEqual(result.get(f.playerA), { champion: "Ahri", games: 4, season: 2026 });
      assert.equal(result.size, 1);
    });
  });

  it("breaks a tie with the champion of the most recent game", async () => {
    await withDb(async (f) => {
      const t = await f.tournament("lec", 2026);
      await f.game({ id: "g1", tournamentId: t, champion: "Ahri", playedAt: day(1) });
      await f.game({ id: "g2", tournamentId: t, champion: "Azir", playedAt: day(2) });
      await f.game({ id: "g3", tournamentId: t, champion: "Ahri", playedAt: day(5) });
      await f.game({ id: "g4", tournamentId: t, champion: "Azir", playedAt: day(3) });
      await f.game({ id: "g5", tournamentId: t, champion: "Sion", playedAt: day(9) }); // most recent but fewer games

      const result = await signatureChampions(f.db, { competitionSlug: "lec", season: 2026, playerIds: [f.playerA] });
      assert.deepEqual(result.get(f.playerA), { champion: "Ahri", games: 2, season: 2026 });
    });
  });

  it("falls back to the previous season of the same competition when there are no games in the season", async () => {
    await withDb(async (f) => {
      const prev = await f.tournament("lec", 2026);
      await f.tournament("lec", 2027); // current season exists but has no games yet
      await f.game({ id: "g1", tournamentId: prev, champion: "Ahri", playedAt: day(1) });
      await f.game({ id: "g2", tournamentId: prev, champion: "Ahri", playedAt: day(2) });
      await f.game({ id: "g3", tournamentId: prev, champion: "Azir", playedAt: day(3) });

      const result = await signatureChampions(f.db, { competitionSlug: "lec", season: 2027, playerIds: [f.playerA] });
      assert.deepEqual(result.get(f.playerA), { champion: "Ahri", games: 2, season: 2026 });
    });
  });

  it("prefers the current season over the previous one when both have games", async () => {
    await withDb(async (f) => {
      const prev = await f.tournament("lec", 2026);
      const cur = await f.tournament("lec", 2027);
      await f.game({ id: "g1", tournamentId: prev, champion: "Ahri", playedAt: day(1) });
      await f.game({ id: "g2", tournamentId: prev, champion: "Ahri", playedAt: day(2) });
      await f.game({ id: "g3", tournamentId: cur, champion: "Azir", playedAt: new Date("2027-03-01T16:00:00Z") });

      const result = await signatureChampions(f.db, { competitionSlug: "lec", season: 2027, playerIds: [f.playerA] });
      assert.deepEqual(result.get(f.playerA), { champion: "Azir", games: 1, season: 2027 });
    });
  });

  it("omits players without games in the season or the previous one", async () => {
    await withDb(async (f) => {
      const old = await f.tournament("lec", 2024);
      const t = await f.tournament("lec", 2026);
      await f.game({ id: "g1", tournamentId: old, champion: "Ahri", playedAt: day(1) }); // two seasons back
      await f.game({ id: "g2", tournamentId: t, champion: "Azir", playedAt: day(2), player: "B" });

      const result = await signatureChampions(f.db, {
        competitionSlug: "lec",
        season: 2026,
        playerIds: [f.playerA, f.playerB, 999999],
      });
      assert.equal(result.has(f.playerA), false);
      assert.equal(result.has(999999), false);
      assert.deepEqual(result.get(f.playerB), { champion: "Azir", games: 1, season: 2026 });
      assert.equal(result.size, 1);
    });
  });

  it("ignores games of other competitions", async () => {
    await withDb(async (f) => {
      const lec = await f.tournament("lec", 2026);
      const les = await f.tournament("les", 2026);
      await f.game({ id: "g1", tournamentId: lec, champion: "Ahri", playedAt: day(1) });
      await f.game({ id: "g2", tournamentId: les, champion: "Sion", playedAt: day(2) });
      await f.game({ id: "g3", tournamentId: les, champion: "Sion", playedAt: day(3) });

      const lecResult = await signatureChampions(f.db, { competitionSlug: "lec", season: 2026, playerIds: [f.playerA] });
      assert.deepEqual(lecResult.get(f.playerA), { champion: "Ahri", games: 1, season: 2026 });
      const lesResult = await signatureChampions(f.db, { competitionSlug: "les", season: 2026, playerIds: [f.playerA] });
      assert.deepEqual(lesResult.get(f.playerA), { champion: "Sion", games: 2, season: 2026 });
    });
  });

  it("breaks a tie by game id when played_at is missing", async () => {
    await withDb(async (f) => {
      const t = await f.tournament("lec", 2026);
      await f.game({ id: "g1", tournamentId: t, champion: "Ahri", playedAt: null });
      await f.game({ id: "g2", tournamentId: t, champion: "Azir", playedAt: null });

      const result = await signatureChampions(f.db, { competitionSlug: "lec", season: 2026, playerIds: [f.playerA] });
      assert.deepEqual(result.get(f.playerA), { champion: "Azir", games: 1, season: 2026 });
    });
  });

  it("returns an empty map for an empty player list", async () => {
    await withDb(async (f) => {
      const result = await signatureChampions(f.db, { competitionSlug: "lec", season: 2026, playerIds: [] });
      assert.equal(result.size, 0);
    });
  });
});
