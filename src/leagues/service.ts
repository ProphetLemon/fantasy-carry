/**
 * Private leagues (odd/tasks/m4-public-beta.md S1, rules L1–L8; schema in db/migrations/009_leagues.sql).
 *
 * Concurrency (two app instances): every write that changes a league's members runs in one transaction and takes
 * row locks in a fixed order, the same order an account deletion's cascade takes them:
 *   1. the user's competition_members row (FOR NO KEY UPDATE: serializes one user's joins and creates in a
 *      competition, so the per-user cap holds; lineup inserts only take KEY SHARE and are not blocked);
 *   2. league_members rows;
 *   3. the leagues row (FOR UPDATE: serializes joins into one league, so the member cap holds, and pairs with the
 *      lock the empty-league trigger takes before deleting a league).
 * Counts are read after the locks, in new statements, so they see every committed join (READ COMMITTED).
 *
 * Leagues grant nothing (L4): nothing here touches packs, cards or items.
 */
import { randomBytes } from "node:crypto";
import { joinCompetition } from "../accounts/index.ts";
import type { Sql } from "../db/client.ts";
import { getCompetitionBySlug, type Db } from "../esports/repository.ts";
import { competitionRanking, LineupWeekNotFoundError, scoreLineupForWeek, type RankingEntry } from "../lineups/index.ts";
import {
  LEAGUE_MAX_MEMBERS,
  LEAGUE_NAME_MAX_LENGTH,
  LEAGUE_NAME_MIN_LENGTH,
  LEAGUES_PER_USER_PER_COMPETITION,
  type CreateLeagueResult,
  type GetLeagueResult,
  type JoinLeagueResult,
  type League,
  type LeagueNotFound,
  type LeagueRankingResult,
  type LeagueRankingScope,
  type LeagueSummary,
  type LeaveLeagueResult,
  type RegenerateInviteCodeResult,
  type RemoveMemberResult,
  type RenameLeagueResult,
} from "./types.ts";

const NOT_FOUND: LeagueNotFound = { ok: false, reason: "NOT_FOUND" };

/** 12 random bytes = 96 bits, 16 base64url characters (URL-safe, no padding). */
const INVITE_CODE_BYTES = 12;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{16}$/;

/** A new invite code (L2): random, never derived from ids. */
function newInviteCode(): string {
  return randomBytes(INVITE_CODE_BYTES).toString("base64url");
}

/**
 * Characters a plain-text name cannot contain (L5): control characters (including tab and newline), line and
 * paragraph separators, bidirectional overrides and isolates (they can disguise a name), and lone surrogates.
 */
const FORBIDDEN_NAME_CHARACTERS = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}‎‏‪-‮⁦-⁩]/u;

/** L5: the trimmed name when it is 3–40 characters (code points) of plain text; null otherwise. */
function validLeagueName(input: string): string | null {
  if (typeof input !== "string") return null;
  const name = input.trim();
  const length = [...name].length;
  if (length < LEAGUE_NAME_MIN_LENGTH || length > LEAGUE_NAME_MAX_LENGTH) return null;
  if (FORBIDDEN_NAME_CHARACTERS.test(name)) return null;
  return name;
}

/** Ids outside the integer column's range can never exist; answering NOT_FOUND keeps them from erroring. */
function isIdValue(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= 2_147_483_647;
}

/** Thrown inside a transaction to roll it back and return `result` instead. */
class Rollback extends Error {
  result: unknown;
  constructor(result: unknown) {
    super("rollback");
    this.result = result;
  }
}

async function transaction<T>(db: Db, work: (tx: Db) => Promise<T>): Promise<T> {
  try {
    return (await (db as Sql).begin((tx) => work(tx))) as T;
  } catch (error) {
    if (error instanceof Rollback) return error.result as T;
    throw error;
  }
}

/** Lock order step 1. False when the user is not a member of the competition. */
async function lockCompetitionMembership(tx: Db, userId: number, competitionId: number): Promise<boolean> {
  const rows = await tx`
    select 1 from competition_members
    where user_id = ${userId} and competition_id = ${competitionId}
    for no key update`;
  return rows.length > 0;
}

/** Leagues the user is in within a competition (L3), read after lock step 1. */
async function countUserLeagues(tx: Db, userId: number, competitionId: number): Promise<number> {
  const [{ count }] = await tx<{ count: number }[]>`
    select count(*)::int as count from league_members where user_id = ${userId} and competition_id = ${competitionId}`;
  return count;
}

/**
 * Lock order step 3, then the reader's role. Null when the league does not exist or the user is not a member (L8).
 */
async function lockLeagueAsMember(tx: Db, leagueId: number, userId: number): Promise<{ ownerId: number } | null> {
  const [league] = await tx`select id from leagues where id = ${leagueId} for update`;
  if (!league) return null;
  const [row] = await tx<{ ownerId: number; member: boolean }[]>`
    select (select user_id from league_members where league_id = ${leagueId} order by join_order limit 1) as "ownerId",
           exists (select 1 from league_members where league_id = ${leagueId} and user_id = ${userId}) as member`;
  return row.member ? { ownerId: row.ownerId } : null;
}

/** The league as `userId` sees it; null when it does not exist or the user is not a member (L8). */
async function readLeague(db: Db, leagueId: number, userId: number): Promise<League | null> {
  if (!isIdValue(leagueId)) return null;
  const [league] = await db<{ id: number; competitionSlug: string; name: string; createdAt: Date; inviteCode: string }[]>`
    select l.id, c.slug as "competitionSlug", l.name, l.created_at as "createdAt", l.invite_code as "inviteCode"
    from leagues l
    join competitions c on c.id = l.competition_id
    where l.id = ${leagueId}
      and exists (select 1 from league_members m where m.league_id = l.id and m.user_id = ${userId})`;
  if (!league) return null;
  const members = await db<{ userId: number; displayName: string; avatarUrl: string | null; joinedAt: Date }[]>`
    select m.user_id as "userId", u.display_name as "displayName", u.avatar_url as "avatarUrl", m.joined_at as "joinedAt"
    from league_members m
    join users u on u.id = m.user_id
    where m.league_id = ${leagueId}
    order by m.join_order`;
  // The reader left between the two reads.
  if (!members.some((m) => m.userId === userId)) return null;
  const ownerId = members[0].userId;
  return {
    id: league.id,
    competitionSlug: league.competitionSlug,
    name: league.name,
    createdAt: league.createdAt,
    ownerId,
    isOwner: ownerId === userId,
    inviteCode: ownerId === userId ? league.inviteCode : null,
    members: members.map((m) => ({ ...m, isOwner: m.userId === ownerId })),
  };
}

/**
 * Creates a league in a competition the user is a member of (L1); the creator is its first member and owner. The
 * name follows L5; the creator's leagues in the competition count toward the cap of 5 (L3). Never joins the
 * competition.
 */
export async function createLeague(
  db: Db,
  input: { userId: number; competitionSlug: string; name: string; now: Date },
): Promise<CreateLeagueResult> {
  const { userId, competitionSlug, now } = input;
  const competition = await getCompetitionBySlug(db, competitionSlug);
  if (!competition) return { ok: false, reason: "NOT_MEMBER" };
  const name = validLeagueName(input.name);
  return transaction(db, async (tx): Promise<CreateLeagueResult> => {
    if (!(await lockCompetitionMembership(tx, userId, competition.id))) return { ok: false, reason: "NOT_MEMBER" };
    if (name === null) return { ok: false, reason: "INVALID_NAME" };
    if ((await countUserLeagues(tx, userId, competition.id)) >= LEAGUES_PER_USER_PER_COMPETITION) {
      return { ok: false, reason: "TOO_MANY_LEAGUES" };
    }
    const [league] = await tx<{ id: number }[]>`
      insert into leagues (competition_id, name, invite_code, created_at)
      values (${competition.id}, ${name}, ${newInviteCode()}, ${now})
      returning id`;
    await tx`
      insert into league_members (league_id, competition_id, user_id, joined_at)
      values (${league.id}, ${competition.id}, ${userId}, ${now})`;
    return { ok: true, league: (await readLeague(tx, league.id, userId))! };
  });
}

/**
 * Joins the league of an invite code (L2). A user outside the league's competition joins it too, in the same
 * transaction, so a rejected join leaves no competition membership behind. Caps (L3): 20 members per league and 5
 * leagues per user and competition, enforced under concurrent joins from several app instances. Joining a league the
 * user is already in is a no-op that succeeds.
 */
export async function joinLeagueByCode(db: Db, input: { userId: number; code: string; now: Date }): Promise<JoinLeagueResult> {
  const { userId, code, now } = input;
  const invalid: JoinLeagueResult = { ok: false, reason: "INVALID_CODE" };
  if (typeof code !== "string" || !INVITE_CODE_PATTERN.test(code)) return invalid;
  return transaction(db, async (tx): Promise<JoinLeagueResult> => {
    const [target] = await tx<{ id: number; competitionId: number; competitionSlug: string }[]>`
      select l.id, l.competition_id as "competitionId", c.slug as "competitionSlug"
      from leagues l
      join competitions c on c.id = l.competition_id
      where l.invite_code = ${code}`;
    if (!target) return invalid;
    const membership = await joinCompetition(tx, userId, target.competitionSlug);
    await lockCompetitionMembership(tx, userId, target.competitionId);
    // Re-checks the code under the lock: a regeneration or a deletion that committed meanwhile wins.
    const [league] = await tx`select id from leagues where id = ${target.id} and invite_code = ${code} for update`;
    if (!league) throw new Rollback(invalid);

    const [existing] = await tx`select 1 from league_members where league_id = ${target.id} and user_id = ${userId}`;
    const joined = { ok: true, leagueId: target.id, competitionSlug: target.competitionSlug } as const;
    if (existing) return { ...joined, alreadyMember: true, joinedCompetition: false };

    const [{ count }] = await tx<{ count: number }[]>`
      select count(*)::int as count from league_members where league_id = ${target.id}`;
    if (count >= LEAGUE_MAX_MEMBERS) throw new Rollback({ ok: false, reason: "FULL" });
    if ((await countUserLeagues(tx, userId, target.competitionId)) >= LEAGUES_PER_USER_PER_COMPETITION) {
      throw new Rollback({ ok: false, reason: "TOO_MANY_LEAGUES" });
    }
    await tx`
      insert into league_members (league_id, competition_id, user_id, joined_at)
      values (${target.id}, ${target.competitionId}, ${userId}, ${now})`;
    return { ...joined, alreadyMember: false, joinedCompetition: membership.created };
  });
}

/** Owner only: replaces the invite code, so links with the old one stop working (L2). */
export async function regenerateInviteCode(db: Db, input: { userId: number; leagueId: number }): Promise<RegenerateInviteCodeResult> {
  const { userId, leagueId } = input;
  if (!isIdValue(leagueId)) return NOT_FOUND;
  return transaction(db, async (tx): Promise<RegenerateInviteCodeResult> => {
    const league = await lockLeagueAsMember(tx, leagueId, userId);
    if (!league) return NOT_FOUND;
    if (league.ownerId !== userId) return { ok: false, reason: "NOT_OWNER" };
    const inviteCode = newInviteCode();
    await tx`update leagues set invite_code = ${inviteCode} where id = ${leagueId}`;
    return { ok: true, inviteCode };
  });
}

/** Owner only: renames the league with the L5 name rules. */
export async function renameLeague(db: Db, input: { userId: number; leagueId: number; name: string }): Promise<RenameLeagueResult> {
  const { userId, leagueId } = input;
  if (!isIdValue(leagueId)) return NOT_FOUND;
  const name = validLeagueName(input.name);
  return transaction(db, async (tx): Promise<RenameLeagueResult> => {
    const league = await lockLeagueAsMember(tx, leagueId, userId);
    if (!league) return NOT_FOUND;
    if (league.ownerId !== userId) return { ok: false, reason: "NOT_OWNER" };
    if (name === null) return { ok: false, reason: "INVALID_NAME" };
    await tx`update leagues set name = ${name} where id = ${leagueId}`;
    return { ok: true, name };
  });
}

/**
 * Leaves a league (L6). When the owner leaves, the oldest remaining member owns it; when the last member leaves, the
 * league is deleted (by the database trigger, in the same statement). The competition membership is kept.
 */
export async function leaveLeague(db: Db, input: { userId: number; leagueId: number }): Promise<LeaveLeagueResult> {
  const { userId, leagueId } = input;
  if (!isIdValue(leagueId)) return NOT_FOUND;
  return transaction(db, async (tx): Promise<LeaveLeagueResult> => {
    const deleted = await tx`delete from league_members where league_id = ${leagueId} and user_id = ${userId} returning 1`;
    if (deleted.length === 0) return NOT_FOUND;
    const [league] = await tx`select 1 from leagues where id = ${leagueId}`;
    return { ok: true, leagueDeleted: !league };
  });
}

/** Owner only: removes another member (L6). The owner leaves with leaveLeague instead. */
export async function removeMember(
  db: Db,
  input: { userId: number; leagueId: number; memberId: number },
): Promise<RemoveMemberResult> {
  const { userId, leagueId, memberId } = input;
  if (!isIdValue(leagueId)) return NOT_FOUND;
  return transaction(db, async (tx): Promise<RemoveMemberResult> => {
    // Lock order step 2 (the target's membership), then step 3 (the league).
    const [target] = isIdValue(memberId)
      ? await tx`select 1 from league_members where league_id = ${leagueId} and user_id = ${memberId} for update`
      : [];
    const league = await lockLeagueAsMember(tx, leagueId, userId);
    if (!league) return NOT_FOUND;
    if (league.ownerId !== userId) return { ok: false, reason: "NOT_OWNER" };
    if (memberId === userId) return { ok: false, reason: "CANNOT_REMOVE_SELF" };
    if (!target) return { ok: false, reason: "NOT_MEMBER" };
    await tx`delete from league_members where league_id = ${leagueId} and user_id = ${memberId}`;
    return { ok: true };
  });
}

/** The league as a member sees it; non-members get NOT_FOUND, exactly like a missing league (L8). */
export async function getLeague(db: Db, input: { userId: number; leagueId: number }): Promise<GetLeagueResult> {
  const league = await readLeague(db, input.leagueId, input.userId);
  return league ? { ok: true, league } : NOT_FOUND;
}

/** The user's leagues, by competition slug then join order; optionally of one competition. */
export async function listMyLeagues(db: Db, input: { userId: number; competitionSlug?: string }): Promise<LeagueSummary[]> {
  const { userId, competitionSlug } = input;
  const rows = await db<LeagueSummary[]>`
    select l.id,
           c.slug as "competitionSlug",
           l.name,
           (select count(*)::int from league_members x where x.league_id = l.id) as "memberCount",
           (select x.user_id from league_members x where x.league_id = l.id order by x.join_order limit 1) = ${userId} as "isOwner"
    from league_members m
    join leagues l on l.id = m.league_id
    join competitions c on c.id = l.competition_id
    where m.user_id = ${userId}
      ${competitionSlug === undefined ? db`` : db`and c.slug = ${competitionSlug}`}
    order by c.slug, m.join_order`;
  return [...rows];
}

/**
 * The league ranking (L4): the competition ranking, same points, restricted to the league's members and ranked again
 * among them (equal totals share a rank; ties listed by user id). `season` sums the season's weeks; `week` counts
 * only that week's lineups, after the same carry-over and item settlement the competition ranking materializes up to
 * that week. Non-members get NOT_FOUND (L8).
 */
export async function leagueRanking(
  db: Db,
  input: { userId: number; leagueId: number; scope: LeagueRankingScope; now?: Date },
): Promise<LeagueRankingResult> {
  const { userId, leagueId, scope, now = new Date() } = input;
  const league = await readLeague(db, leagueId, userId);
  if (!league) return NOT_FOUND;
  const memberIds = new Set(league.members.map((m) => m.userId));
  const slug = league.competitionSlug;

  if (scope.kind === "season") {
    const ranking = await competitionRanking(db, slug, scope.season, undefined, now);
    return { ok: true, entries: rank(ranking.filter((e) => memberIds.has(e.userId))) };
  }

  const weekNotFound: LeagueRankingResult = { ok: false, reason: "WEEK_NOT_FOUND" };
  const { week } = scope;
  if (!isIdValue(week.tournamentId)) return weekNotFound;
  const [tournament] = await db<{ season: number; competitionId: number }[]>`
    select t.season, t.competition_id as "competitionId"
    from tournaments t
    join competitions c on c.id = t.competition_id
    where t.id = ${week.tournamentId} and c.slug = ${slug}`;
  if (!tournament) return weekNotFound;
  let ranking: RankingEntry[];
  try {
    ranking = await competitionRanking(db, slug, tournament.season, week, now);
  } catch (error) {
    if (error instanceof LineupWeekNotFoundError) return weekNotFound;
    throw error;
  }
  const lineups = await db<{ id: number; userId: number }[]>`
    select id, user_id as "userId" from lineups
    where competition_id = ${tournament.competitionId}
      and tournament_id = ${week.tournamentId}
      and week_label = ${week.weekLabel}
      and user_id in ${db([...memberIds])}`;
  const weekly = new Map<number, number>();
  for (const lineup of lineups) weekly.set(lineup.userId, (await scoreLineupForWeek(db, lineup.id)).total);
  const entries = ranking.filter((e) => memberIds.has(e.userId)).map((e) => ({ ...e, total: weekly.get(e.userId) ?? 0 }));
  return { ok: true, entries: rank(entries) };
}

/** Best total first, ties by user id; equal totals share a rank (1, 2, 2, 4), as in competitionRanking. */
function rank(entries: readonly RankingEntry[]): RankingEntry[] {
  const sorted = [...entries].sort((a, b) => b.total - a.total || a.userId - b.userId);
  return sorted.map((entry) => ({
    rank: sorted.findIndex((other) => other.total === entry.total) + 1,
    userId: entry.userId,
    displayName: entry.displayName,
    avatarUrl: entry.avatarUrl,
    total: entry.total,
  }));
}
