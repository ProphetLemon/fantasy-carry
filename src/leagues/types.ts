/** Private leagues (odd/tasks/m4-public-beta.md S1, rules L1–L8). */
import type { RankingEntry, WeekRef } from "../lineups/types.ts";

/** L3. */
export const LEAGUE_MAX_MEMBERS = 20;
/** L3: leagues a user can be in per competition (created or joined). */
export const LEAGUES_PER_USER_PER_COMPETITION = 5;
/** L5: name length in characters (Unicode code points), after trimming. */
export const LEAGUE_NAME_MIN_LENGTH = 3;
export const LEAGUE_NAME_MAX_LENGTH = 40;

export interface LeagueMember {
  userId: number;
  displayName: string;
  avatarUrl: string | null;
  joinedAt: Date;
  isOwner: boolean;
}

/** A league as one of its members sees it (L8: only members can read it). */
export interface League {
  id: number;
  competitionSlug: string;
  name: string;
  createdAt: Date;
  /** The member who joined first (L6); derived, never stored. */
  ownerId: number;
  /** Whether the reader is the owner. */
  isOwner: boolean;
  /** The current invite code (L2); only the owner sees it, null for other members. */
  inviteCode: string | null;
  /** In join order: the first one is the owner. */
  members: LeagueMember[];
}

export interface LeagueSummary {
  id: number;
  competitionSlug: string;
  name: string;
  memberCount: number;
  isOwner: boolean;
}

/** L8: a league the reader is not a member of looks exactly like a missing one. */
export type LeagueNotFound = { ok: false; reason: "NOT_FOUND" };

export type CreateLeagueResult =
  | { ok: true; league: League }
  /** NOT_MEMBER: the creator is not a member of the competition (L1), or it does not exist. */
  | { ok: false; reason: "NOT_MEMBER" | "INVALID_NAME" | "TOO_MANY_LEAGUES" };

export type JoinLeagueResult =
  | {
      ok: true;
      leagueId: number;
      competitionSlug: string;
      /** The user was already a member (joining is idempotent). */
      alreadyMember: boolean;
      /** The user was not a member of the competition and joined it too (L2). */
      joinedCompetition: boolean;
    }
  /** INVALID_CODE: malformed, unknown or regenerated code, or a deleted league. */
  | { ok: false; reason: "INVALID_CODE" | "FULL" | "TOO_MANY_LEAGUES" };

export type GetLeagueResult = { ok: true; league: League } | LeagueNotFound;

export type RenameLeagueResult = { ok: true; name: string } | LeagueNotFound | { ok: false; reason: "NOT_OWNER" | "INVALID_NAME" };

export type RegenerateInviteCodeResult = { ok: true; inviteCode: string } | LeagueNotFound | { ok: false; reason: "NOT_OWNER" };

export type LeaveLeagueResult = { ok: true; leagueDeleted: boolean } | LeagueNotFound;

export type RemoveMemberResult =
  | { ok: true }
  | LeagueNotFound
  /** CANNOT_REMOVE_SELF: the owner leaves with leaveLeague instead. */
  | { ok: false; reason: "NOT_OWNER" | "NOT_MEMBER" | "CANNOT_REMOVE_SELF" };

/** L4: the points of one week, or of the whole season. */
export type LeagueRankingScope = { kind: "season"; season: number } | { kind: "week"; week: WeekRef };

export type LeagueRankingResult = { ok: true; entries: RankingEntry[] } | LeagueNotFound | { ok: false; reason: "WEEK_NOT_FOUND" };
