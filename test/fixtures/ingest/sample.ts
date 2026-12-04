import type { CargoRow } from "../../../src/leaguepedia/client.ts";
import type { FakeData } from "./fake-client.ts";

export const LEAGUE = "Liga Española de League of Legends";
export const TOURNAMENT = "LES/2026 Season/Spring Split";
export const SHOWMATCH_PAGE = `${TOURNAMENT}/Classic Showmatch`;

export const ROLES = ["Top", "Jungle", "Mid", "Bot", "Support"] as const;
export const TEAMS = ["Alpha", "Bravo", "Charlie", "Delta"] as const;

/** Link used by scoreboards: Alpha's top laner appears under an old nickname in game 1. */
export const OLD_ALPHA_TOP = "Old Alpha Top";
/** Delta's support has no PlayerRedirects row, so it is unresolved. */
export const UNRESOLVED_LINK = "Delta-Support";

function playerRows(gameId: string, matchId: string, page: string, team1: string, team2: string, winner: 1 | 2): CargoRow[] {
  const rows: CargoRow[] = [];
  for (const [index, team] of [team1, team2].entries()) {
    const side = index + 1;
    for (const [roleIndex, role] of ROLES.entries()) {
      const link = gameId === "G1" && team === "Alpha" && role === "Top" ? OLD_ALPHA_TOP : `${team}-${role}`;
      rows.push({
        GameId: gameId,
        MatchId: matchId,
        OverviewPage: page,
        Link: link,
        Name: `${team}${role}`,
        Team: team,
        Role: role,
        Champion: `Champ${roleIndex}`,
        PlayerWin: side === winner ? "Yes" : "No",
        Side: String(side),
        Kills: String(roleIndex + side),
        Deaths: String(roleIndex),
        Assists: String(roleIndex + 10),
        CS: String(200 + roleIndex),
        Gold: String(12000 + roleIndex * 100),
        VisionScore: roleIndex === 0 ? "" : String(20 + roleIndex),
        DamageToChampions: String(15000 + roleIndex * 1000),
      });
    }
  }
  return rows;
}

function gameRow(
  gameId: string,
  matchId: string,
  page: string,
  gameNumber: number,
  team1: string,
  team2: string,
  winner: 1 | 2,
): CargoRow {
  return {
    GameId: gameId,
    MatchId: matchId,
    OverviewPage: page,
    N_GameInMatch: String(gameNumber),
    DateTime_UTC: `2026-04-08 1${gameNumber}:00:00`,
    Team1: team1,
    Team2: team2,
    WinTeam: winner === 1 ? team1 : team2,
    Winner: String(winner),
    Gamelength_Number: "30.5",
    Patch: "26.07",
    Team1Kills: "10",
    Team1Towers: "7",
    Team1Dragons: "3",
    Team1Barons: "1",
    Team1RiftHeralds: "1",
    Team1Inhibitors: "1",
    Team1VoidGrubs: "3",
    Team2Kills: "5",
    Team2Towers: "2",
    Team2Dragons: "1",
    Team2Barons: "0",
    Team2RiftHeralds: "1",
    Team2Inhibitors: "0",
    Team2VoidGrubs: "3",
  };
}

function matchRow(matchId: string, page: string, team1: string, team2: string, extra: CargoRow): CargoRow {
  return {
    MatchId: matchId,
    OverviewPage: page,
    Team1: team1,
    Team2: team2,
    Team1Score: "",
    Team2Score: "",
    Winner: "",
    BestOf: "3",
    DateTime_UTC: "2026-04-08 15:00:00",
    Tab: "Week 1",
    ...extra,
  };
}

/**
 * One tournament with three series (two played, one TBD), four games, forty
 * player lines, a coach, an old-nickname link, an unresolved link, an orphan
 * game and a showmatch sub-page that must never be ingested.
 */
export function buildSampleData(): FakeData {
  const tournaments: CargoRow[] = [
    { OverviewPage: TOURNAMENT, Name: "LES 2026 Spring", DateStart: "2026-04-08", Date: "2026-05-21", Year: "2026", League: LEAGUE },
    { OverviewPage: "LES/2025 Season/Spring Split", Name: "LES 2025 Spring", DateStart: "2025-04-08", Date: "2025-05-21", Year: "2025", League: LEAGUE },
    { OverviewPage: SHOWMATCH_PAGE, Name: "LES 2026 Showmatch", DateStart: "2026-06-01", Date: "2026-06-01", Year: "2026", League: "LoL Classic Showmatch" },
  ];

  const matchSchedule: CargoRow[] = [
    matchRow("M1", TOURNAMENT, "Alpha", "Bravo", { Team1Score: "2", Team2Score: "1", Winner: "1" }),
    matchRow("M2", TOURNAMENT, "Charlie", "Delta", { Team1Score: "1", Team2Score: "0", Winner: "1", BestOf: "1" }),
    matchRow("M3", TOURNAMENT, "TBD", "TBD", { Tab: "Week 2", DateTime_UTC: "" }),
    matchRow("MS1", SHOWMATCH_PAGE, "Alpha", "Delta", { Team1Score: "1", Team2Score: "0", Winner: "1" }),
  ];

  const scoreboardGames: CargoRow[] = [
    gameRow("G1", "M1", TOURNAMENT, 1, "Alpha", "Bravo", 1),
    gameRow("G2", "M1", TOURNAMENT, 2, "Bravo", "Alpha", 1),
    gameRow("G3", "M1", TOURNAMENT, 3, "Alpha", "Bravo", 1),
    gameRow("G4", "M2", TOURNAMENT, 1, "Charlie", "Delta", 1),
    gameRow("G-ghost", "M-ghost", TOURNAMENT, 1, "Alpha", "Bravo", 1),
    gameRow("GS1", "MS1", SHOWMATCH_PAGE, 1, "Alpha", "Delta", 1),
  ];

  const scoreboardPlayers: CargoRow[] = [
    ...playerRows("G1", "M1", TOURNAMENT, "Alpha", "Bravo", 1),
    ...playerRows("G2", "M1", TOURNAMENT, "Bravo", "Alpha", 1),
    ...playerRows("G3", "M1", TOURNAMENT, "Alpha", "Bravo", 1),
    ...playerRows("G4", "M2", TOURNAMENT, "Charlie", "Delta", 1),
    ...playerRows("G-ghost", "M-ghost", TOURNAMENT, "Alpha", "Bravo", 1),
    ...playerRows("GS1", "MS1", SHOWMATCH_PAGE, "Alpha", "Delta", 1),
  ];

  const tournamentPlayers: CargoRow[] = [
    ...TEAMS.flatMap((team) =>
      ROLES.map((role) => ({ OverviewPage: TOURNAMENT, Team: team, Link: `${team}-${role}`, Player: `${team}${role}`, Role: role })),
    ),
    { OverviewPage: TOURNAMENT, Team: "Alpha", Link: "Alpha-Coach", Player: "AlphaCoach", Role: "Coach" },
    { OverviewPage: TOURNAMENT, Team: "Alpha", Link: "Alpha-Sub", Player: "AlphaSub", Role: "Substitute" },
    { OverviewPage: SHOWMATCH_PAGE, Team: "Alpha", Link: "Showman", Player: "Showman", Role: "Top" },
  ];

  const links = new Set(
    [...scoreboardPlayers, ...tournamentPlayers].map((row) => row.Link).filter((link) => link !== UNRESOLVED_LINK),
  );
  const playerRedirects: CargoRow[] = [...links].map((link) => ({
    AllName: link,
    OverviewPage: link === OLD_ALPHA_TOP ? "Alpha-Top" : link,
    ID: link,
  }));

  const canonicalPages = new Set(playerRedirects.map((row) => row.OverviewPage));
  const players: CargoRow[] = [...canonicalPages].map((page) => ({
    OverviewPage: page,
    ID: page.replace("-", ""),
    Name: `Real ${page}`,
    Country: page === "Alpha-Coach" ? "" : "Spain",
  }));

  const teams: CargoRow[] = TEAMS.map((team) => ({ Name: team, Short: team.slice(0, 3).toUpperCase(), Region: "Spain" }));

  return {
    Tournaments: tournaments,
    MatchSchedule: matchSchedule,
    ScoreboardGames: scoreboardGames,
    ScoreboardPlayers: scoreboardPlayers,
    TournamentPlayers: tournamentPlayers,
    PlayerRedirects: playerRedirects,
    Players: players,
    Teams: teams,
  };
}
