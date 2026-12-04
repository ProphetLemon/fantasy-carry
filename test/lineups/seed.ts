/** Esports seed for account and lineup tests, written through the esports repository. */
import {
  replaceGamePlayerStats,
  replaceTournamentRoster,
  upsertGame,
  upsertMatches,
  upsertPlayers,
  upsertTeams,
  upsertTournament,
} from "../../src/esports/repository.ts";
import type { MatchInput, PlayerGameStatsInput, Role } from "../../src/esports/types.ts";
import type { Db } from "../../src/esports/repository.ts";

export const ROLES: readonly Role[] = ["Top", "Jungle", "Mid", "Bot", "Support"];
export const TEAMS = ["Alpha", "Bravo", "Charlie", "Delta"] as const;
export type TeamName = (typeof TEAMS)[number];

export const WEEK1_LOCK = new Date("2027-01-17T16:00:00Z");
export const WEEK2_LOCK = new Date("2027-01-24T16:00:00Z");
export const WEEK3_LOCK = new Date("2027-01-31T16:00:00Z");
export const WEEK4_LOCK = new Date("2027-02-07T16:00:00Z");

export interface Seed {
  tournamentId: number;
  team: Record<TeamName, number>;
  /** Player id by `${team}:${role}`. */
  player: (team: TeamName, role: Role) => number;
  week1: { tournamentId: number; weekLabel: string };
  week2: { tournamentId: number; weekLabel: string };
  week3: { tournamentId: number; weekLabel: string };
  week4: { tournamentId: number; weekLabel: string };
}

/**
 * LEC 2027 Winter: four teams with a full roster each.
 * Week 1 (lock WEEK1_LOCK): Alpha–Bravo, Charlie–Delta. One game of Alpha–Bravo has stats.
 * Week 2 (lock WEEK2_LOCK): Alpha–Charlie, Bravo–Charlie (Delta does not play).
 * Week 3 (lock WEEK3_LOCK): Alpha–Delta, Bravo–Charlie.
 * Week 4 (lock WEEK4_LOCK): Alpha–Bravo, Charlie–Delta.
 */
export async function seedLec(db: Db): Promise<Seed> {
  const tournamentId = await upsertTournament(db, {
    competitionSlug: "lec",
    overviewPage: "LEC/2027 Season/Winter Season",
    name: "LEC 2027 Winter",
    season: 2027,
    startDate: null,
    endDate: null,
  });
  const teamIds = await upsertTeams(
    db,
    TEAMS.map((leaguepediaName) => ({ leaguepediaName, shortName: null, region: "EMEA" })),
  );
  const team = Object.fromEntries(TEAMS.map((t) => [t, teamIds.get(t)!])) as Record<TeamName, number>;
  const playerIds = await upsertPlayers(
    db,
    TEAMS.flatMap((t) =>
      ROLES.map((r) => ({ leaguepediaPage: `${t} ${r}`, displayName: `${t} ${r}`, realName: null, country: null })),
    ),
  );
  const player = (t: TeamName, r: Role): number => playerIds.get(`${t} ${r}`)!;
  await replaceTournamentRoster(
    db,
    tournamentId,
    TEAMS.flatMap((t) => ROLES.map((r) => ({ teamId: team[t], playerId: player(t, r), role: r }))),
  );

  const hours = (base: Date, h: number) => new Date(base.getTime() + h * 3_600_000);
  const match = (id: string, weekLabel: string, at: Date, a: TeamName, b: TeamName): MatchInput => ({
    leaguepediaMatchId: id,
    tournamentId,
    team1Id: team[a],
    team2Id: team[b],
    team1Score: null,
    team2Score: null,
    winner: null,
    bestOf: 1,
    scheduledAt: at,
    weekLabel,
  });
  const matchIds = await upsertMatches(db, [
    match("w1a", "Week 1", WEEK1_LOCK, "Alpha", "Bravo"),
    match("w1b", "Week 1", hours(WEEK1_LOCK, 2), "Charlie", "Delta"),
    match("w2a", "Week 2", WEEK2_LOCK, "Alpha", "Charlie"),
    match("w2b", "Week 2", hours(WEEK2_LOCK, 2), "Bravo", "Charlie"),
    match("w3a", "Week 3", WEEK3_LOCK, "Alpha", "Delta"),
    match("w3b", "Week 3", hours(WEEK3_LOCK, 2), "Bravo", "Charlie"),
    match("w4a", "Week 4", WEEK4_LOCK, "Alpha", "Bravo"),
    match("w4b", "Week 4", hours(WEEK4_LOCK, 2), "Charlie", "Delta"),
  ]);

  const gameId = await upsertGame(db, {
    leaguepediaGameId: "w1a-g1",
    matchId: matchIds.get("w1a")!,
    gameNumber: 1,
    playedAt: WEEK1_LOCK,
    winnerSide: 1,
    durationSeconds: 1800,
    patch: "27.1",
    teams: [
      { side: 1, teamId: team.Alpha, kills: 20, towers: 9, dragons: 3, barons: 1, riftHeralds: 1, inhibitors: 2, voidGrubs: 4 },
      { side: 2, teamId: team.Bravo, kills: 8, towers: 2, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 2 },
    ],
  });
  const line = (t: TeamName, r: Role, won: boolean, kills: number, deaths: number, assists: number): PlayerGameStatsInput => ({
    playerId: player(t, r),
    teamId: team[t],
    role: r,
    champion: "Champion",
    won,
    kills,
    deaths,
    assists,
    cs: 250,
    gold: 12000,
    visionScore: 30,
    damageToChampions: 20000,
  });
  await replaceGamePlayerStats(db, gameId, [
    ...ROLES.map((r) => line("Alpha", r, true, 4, 1, 6)),
    ...ROLES.map((r) => line("Bravo", r, false, 2, 2, 3)),
  ]);

  return {
    tournamentId,
    team,
    player,
    week1: { tournamentId, weekLabel: "Week 1" },
    week2: { tournamentId, weekLabel: "Week 2" },
    week3: { tournamentId, weekLabel: "Week 3" },
    week4: { tournamentId, weekLabel: "Week 4" },
  };
}
