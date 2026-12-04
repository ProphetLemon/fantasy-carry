/**
 * Domain input types for the esports repository. Values are already parsed:
 * numbers, Dates, booleans, and `null` for "unknown on Leaguepedia". Mapping
 * raw Cargo strings into these shapes is the ingestion layer's job.
 *
 * Every input fully describes the row: on re-ingestion each field overwrites
 * the stored value (including `null`), so Leaguepedia corrections win.
 */

/** In-game positions, using Leaguepedia's vocabulary ("Bot" is the ADC). */
export type Role = "Top" | "Jungle" | "Mid" | "Bot" | "Support";

/** Roles a tournament roster entry can have: the five positions plus coach. */
export type RosterRole = Role | "Coach";

/** 1 = Team1 on Leaguepedia, 2 = Team2. In games, side 1 is blue and side 2 is red. */
export type Side = 1 | 2;

export interface Competition {
  id: number;
  slug: string;
  name: string;
  /** Value of `Tournaments.League` on Leaguepedia. */
  leaguepediaLeague: string;
}

export interface TournamentInput {
  competitionSlug: string;
  /** Leaguepedia `OverviewPage`, e.g. "LES/2026 Season/Spring Split". */
  overviewPage: string;
  name: string;
  season: number;
  /** Calendar date "YYYY-MM-DD" (Leaguepedia `DateStart`), or null. */
  startDate: string | null;
  /** Calendar date "YYYY-MM-DD" (Leaguepedia `Date`), or null. */
  endDate: string | null;
}

export interface TeamInput {
  /** Team name as used by MatchSchedule / Scoreboard tables (Teams `OverviewPage`). */
  leaguepediaName: string;
  shortName: string | null;
  region: string | null;
}

export interface PlayerInput {
  /** Canonical player page (PlayerRedirects `OverviewPage`): the stable id. */
  leaguepediaPage: string;
  displayName: string;
  realName: string | null;
  country: string | null;
}

export interface RosterEntryInput {
  teamId: number;
  playerId: number;
  role: RosterRole;
}

/** The staff role ingested today (coach card); the role text is stored so others can follow. */
export const HEAD_COACH_ROLE = "Head Coach";

/** A staff member joining or leaving a team (Leaguepedia `RosterChanges`). */
export interface StaffChangeInput {
  teamId: number;
  playerId: number;
  /** Leaguepedia role text, e.g. "Head Coach". */
  role: string;
  direction: "join" | "leave";
  /** Calendar date "YYYY-MM-DD" (Leaguepedia `Date_Sort`). */
  changeDate: string;
}

export interface MatchInput {
  leaguepediaMatchId: string;
  tournamentId: number;
  /** null while the team is still TBD. */
  team1Id: number | null;
  team2Id: number | null;
  team1Score: number | null;
  team2Score: number | null;
  winner: Side | null;
  bestOf: number | null;
  scheduledAt: Date | null;
  /** Leaguepedia `Tab`, e.g. "Week 1". */
  weekLabel: string | null;
}

export interface GameTeamStatsInput {
  side: Side;
  teamId: number;
  kills: number | null;
  towers: number | null;
  dragons: number | null;
  barons: number | null;
  riftHeralds: number | null;
  inhibitors: number | null;
  voidGrubs: number | null;
}

export interface GameInput {
  leaguepediaGameId: string;
  matchId: number;
  /** Leaguepedia `N_GameInMatch` (1-based). */
  gameNumber: number;
  playedAt: Date | null;
  winnerSide: Side | null;
  /** Whole seconds (Leaguepedia gives `Gamelength_Number` in decimal minutes). */
  durationSeconds: number | null;
  patch: string | null;
  /** Exactly one entry per side. */
  teams: readonly [GameTeamStatsInput, GameTeamStatsInput];
}

export interface PlayerGameStatsInput {
  playerId: number;
  teamId: number;
  role: Role;
  champion: string;
  won: boolean;
  kills: number | null;
  deaths: number | null;
  assists: number | null;
  cs: number | null;
  gold: number | null;
  visionScore: number | null;
  damageToChampions: number | null;
}

export interface IngestionRunInput {
  competitionSlug: string;
  season: number;
}

export type IngestionCounts = Record<string, number>;

export type IngestionRunResult =
  | { status: "succeeded"; counts: IngestionCounts }
  | { status: "failed"; error: string; counts?: IngestionCounts };
