/**
 * Pure mapping from Leaguepedia Cargo rows (all values are strings, "" means
 * unknown) to parsed values. Team and player references stay as names/links
 * here; the pipeline resolves them to database ids.
 */
import type { CargoRow } from "../leaguepedia/client.ts";
import type { Role, RosterRole, Side, TournamentInput } from "../esports/types.ts";

const PLAYER_ROLES: readonly string[] = ["Top", "Jungle", "Mid", "Bot", "Support"];
const ROSTER_ROLES: readonly string[] = [...PLAYER_ROLES, "Coach"];

export type Mapped<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Whole number, or null when empty or not an integer. */
export function parseInteger(value: string | undefined): number | null {
  if (value === undefined || !/^-?\d+$/.test(value.trim())) return null;
  return Number(value);
}

/** "YYYY-MM-DD HH:MM:SS" (Leaguepedia's DateTime_UTC) as a UTC instant, or null. */
export function parseUtcDate(value: string | undefined): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Complete calendar date "YYYY-MM-DD", or null. */
export function parseDate(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

/** Team name, or null when empty or still "TBD". */
export function parseTeamName(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" || trimmed.toUpperCase() === "TBD" ? null : trimmed;
}

function parseText(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

function parseSide(value: string | undefined): Side | null {
  return value === "1" ? 1 : value === "2" ? 2 : null;
}

/** Decimal minutes (`Gamelength_Number`) as whole seconds, or null. */
function parseDurationSeconds(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const minutes = Number(value);
  return Number.isFinite(minutes) && minutes >= 0 ? Math.round(minutes * 60) : null;
}

export function mapTournament(row: CargoRow, competitionSlug: string, season: number): TournamentInput {
  return {
    competitionSlug,
    overviewPage: row.OverviewPage,
    name: row.Name || row.OverviewPage,
    season,
    startDate: parseDate(row.DateStart),
    endDate: parseDate(row.Date),
  };
}

export interface ParsedMatch {
  leaguepediaMatchId: string;
  team1Name: string | null;
  team2Name: string | null;
  team1Score: number | null;
  team2Score: number | null;
  winner: Side | null;
  bestOf: number | null;
  scheduledAt: Date | null;
  weekLabel: string | null;
}

/** Null when the row has no MatchId. */
export function mapMatch(row: CargoRow): ParsedMatch | null {
  if (!row.MatchId) return null;
  return {
    leaguepediaMatchId: row.MatchId,
    team1Name: parseTeamName(row.Team1),
    team2Name: parseTeamName(row.Team2),
    team1Score: parseInteger(row.Team1Score),
    team2Score: parseInteger(row.Team2Score),
    winner: parseSide(row.Winner),
    bestOf: parseInteger(row.BestOf),
    scheduledAt: parseUtcDate(row.DateTime_UTC),
    weekLabel: parseText(row.Tab),
  };
}

export interface ParsedTeamStats {
  side: Side;
  teamName: string;
  kills: number | null;
  towers: number | null;
  dragons: number | null;
  barons: number | null;
  riftHeralds: number | null;
  inhibitors: number | null;
  voidGrubs: number | null;
}

export interface ParsedGame {
  leaguepediaGameId: string;
  leaguepediaMatchId: string;
  gameNumber: number;
  playedAt: Date | null;
  winnerSide: Side | null;
  durationSeconds: number | null;
  patch: string | null;
  teams: [ParsedTeamStats, ParsedTeamStats];
}

function teamStats(row: CargoRow, side: Side, teamName: string): ParsedTeamStats {
  const prefix = `Team${side}`;
  return {
    side,
    teamName,
    kills: parseInteger(row[`${prefix}Kills`]),
    towers: parseInteger(row[`${prefix}Towers`]),
    dragons: parseInteger(row[`${prefix}Dragons`]),
    barons: parseInteger(row[`${prefix}Barons`]),
    riftHeralds: parseInteger(row[`${prefix}RiftHeralds`]),
    inhibitors: parseInteger(row[`${prefix}Inhibitors`]),
    voidGrubs: parseInteger(row[`${prefix}VoidGrubs`]),
  };
}

/** Null when the game lacks an id, a match, a game number or either team. */
export function mapGame(row: CargoRow): ParsedGame | null {
  const gameNumber = parseInteger(row.N_GameInMatch);
  const team1 = parseTeamName(row.Team1);
  const team2 = parseTeamName(row.Team2);
  if (!row.GameId || !row.MatchId || gameNumber === null || gameNumber < 1 || !team1 || !team2) return null;
  return {
    leaguepediaGameId: row.GameId,
    leaguepediaMatchId: row.MatchId,
    gameNumber,
    playedAt: parseUtcDate(row.DateTime_UTC),
    winnerSide: parseSide(row.Winner),
    durationSeconds: parseDurationSeconds(row.Gamelength_Number),
    patch: parseText(row.Patch),
    teams: [teamStats(row, 1, team1), teamStats(row, 2, team2)],
  };
}

export interface ParsedPlayerStat {
  gameId: string;
  link: string;
  name: string;
  teamName: string | null;
  side: Side | null;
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

/** A scoreboard player line, or the reason it is skipped. */
export function mapPlayerStat(row: CargoRow): Mapped<ParsedPlayerStat> {
  const where = `${row.GameId || "?"}/${row.Link || row.Name || "?"}`;
  if (!PLAYER_ROLES.includes(row.Role)) return { ok: false, reason: `${where}: unsupported role "${row.Role}"` };
  if (!row.Link) return { ok: false, reason: `${where}: missing player link` };
  if (!row.Champion) return { ok: false, reason: `${where}: missing champion` };
  if (row.PlayerWin !== "Yes" && row.PlayerWin !== "No") {
    return { ok: false, reason: `${where}: unknown PlayerWin "${row.PlayerWin}"` };
  }
  return {
    ok: true,
    value: {
      gameId: row.GameId,
      link: row.Link,
      name: row.Name || row.Link,
      teamName: parseTeamName(row.Team),
      side: parseSide(row.Side),
      role: row.Role as Role,
      champion: row.Champion,
      won: row.PlayerWin === "Yes",
      kills: parseInteger(row.Kills),
      deaths: parseInteger(row.Deaths),
      assists: parseInteger(row.Assists),
      cs: parseInteger(row.CS),
      gold: parseInteger(row.Gold),
      visionScore: parseInteger(row.VisionScore),
      damageToChampions: parseInteger(row.DamageToChampions),
    },
  };
}

export interface ParsedStaffChange {
  teamName: string;
  link: string;
  role: string;
  direction: "join" | "leave";
  /** Calendar date "YYYY-MM-DD". */
  date: string;
}

/** A `RosterChanges` row (staff join/leave), or the reason it is skipped. */
export function mapStaffChange(row: CargoRow): Mapped<ParsedStaffChange> {
  const where = `${row.Team || "?"}/${row.Player || "?"}`;
  const teamName = parseTeamName(row.Team);
  const role = parseText(row.Role);
  const direction = row.Direction?.trim().toLowerCase();
  const date = /^(\d{4}-\d{2}-\d{2})/.exec(row.Date_Sort?.trim() ?? "")?.[1] ?? null;
  if (!teamName) return { ok: false, reason: `staff change ${where}: missing team` };
  if (!row.Player) return { ok: false, reason: `staff change ${where}: missing player` };
  if (!role) return { ok: false, reason: `staff change ${where}: missing role` };
  if (direction !== "join" && direction !== "leave") {
    return { ok: false, reason: `staff change ${where}: unknown direction "${row.Direction}"` };
  }
  if (!date) return { ok: false, reason: `staff change ${where}: missing or invalid date "${row.Date_Sort}"` };
  return { ok: true, value: { teamName, link: row.Player, role, direction, date } };
}

export interface ParsedRosterEntry {
  teamName: string;
  link: string;
  name: string;
  role: RosterRole;
}

/**
 * Roster rows can hold several roles ("Coach,Support"): one entry per known
 * role; unknown roles and unusable rows come back as `skipped` reasons.
 */
export function mapRosterEntries(row: CargoRow): { entries: ParsedRosterEntry[]; skipped: string[] } {
  const where = `${row.Team || "?"}/${row.Link || row.Player || "?"}`;
  const teamName = parseTeamName(row.Team);
  if (!teamName) return { entries: [], skipped: [`${where}: missing team`] };
  if (!row.Link) return { entries: [], skipped: [`${where}: missing player link`] };
  const entries: ParsedRosterEntry[] = [];
  const skipped: string[] = [];
  for (const role of row.Role.split(",").map((r) => r.trim())) {
    if (ROSTER_ROLES.includes(role)) {
      entries.push({ teamName, link: row.Link, name: row.Player || row.Link, role: role as RosterRole });
    } else {
      skipped.push(`${where}: unsupported roster role "${role}"`);
    }
  }
  return { entries, skipped };
}
