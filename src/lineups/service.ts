/**
 * Weekly lineup service (odd/tasks/web-alpha.md, S2; game design §4 and §7).
 *
 * - Locks come from the competition calendar (src/game/weeks); saving from the lock on is rejected (NFR-FAIR-1).
 * - Validation is src/game/lineup's `validateLineup` with `defaultConfig`. Card roles and teams come from the
 *   tournament roster, never from the client. Missing cards do not block a save: a draft is allowed (U3).
 * - Carry-over (U4): once the previous week is locked, a member without a lineup for a week plays it with a copy of
 *   their latest earlier lineup of the same competition season (`materializeCarryOver`); cards whose team does not
 *   play are flagged, never changed. Reads that need it (a user's week, the ranking) materialize it themselves, so
 *   correctness never depends on a scheduler.
 * - Points come from src/game/scoring (`loadWeekStats` + `scoreCard`); empty slots score 0 (U3).
 */
import type postgres from "postgres";
import { getCompetitionBySlug, type Db } from "../esports/repository.ts";
import type { Role } from "../esports/types.ts";
import { defaultConfig } from "../game/config.ts";
import { validateLineup, type Lineup, type PlayerCard, type Violation } from "../game/lineup/index.ts";
import { loadWeekStats, scoreCard, type WeekPlayerGame, type WeekTeamGame } from "../game/scoring/index.ts";
import { isLocked, loadCompetitionWeeks, teamPlaysInWeek, type CompetitionWeek } from "../game/weeks/index.ts";
import {
  LineupWeekNotFoundError,
  ROLES,
  type LineupFlag,
  type LineupInput,
  type LineupScore,
  type RankingEntry,
  type RosterViolation,
  type SaveLineupResult,
  type SlotScore,
  type StoredLineup,
  type WeekLineup,
  type WeekRef,
} from "./types.ts";

/** M2 alpha: every card is gray (roadmap M2). */
const M2_TIER = "gray" as const;

/** Violations that only mean "incomplete": a draft can still be saved (U3). */
const DRAFT_CODES: ReadonlySet<Violation["code"]> = new Set(["MISSING_ROLE", "MISSING_COACH"]);

interface ResolvedWeek {
  competitionId: number;
  competitionSlug: string;
  week: CompetitionWeek;
  /** The weeks before it in the competition's season calendar, oldest first. */
  earlier: CompetitionWeek[];
}

/** Finds the week in the competition's season calendar; throws LineupWeekNotFoundError when it is not there. */
async function resolveWeek(db: Db, competitionSlug: string, ref: WeekRef): Promise<ResolvedWeek> {
  const competition = await getCompetitionBySlug(db, competitionSlug);
  const [tournament] = competition
    ? await db<{ season: number }[]>`
        select season from tournaments where id = ${ref.tournamentId} and competition_id = ${competition.id}`
    : [];
  if (!competition || !tournament) throw new LineupWeekNotFoundError(competitionSlug, ref);
  const weeks = await loadCompetitionWeeks(db, competitionSlug, tournament.season);
  const index = weeks.findIndex((w) => w.tournamentId === ref.tournamentId && w.weekLabel === ref.weekLabel);
  if (index === -1) throw new LineupWeekNotFoundError(competitionSlug, ref);
  return {
    competitionId: competition.id,
    competitionSlug,
    week: weeks[index],
    earlier: weeks.slice(0, index),
  };
}

async function isCompetitionMember(db: Db, userId: number, competitionId: number): Promise<boolean> {
  const rows = await db`
    select 1 from competition_members where user_id = ${userId} and competition_id = ${competitionId}`;
  return rows.length > 0;
}

// --- Storage ----------------------------------------------------------------------------

type LineupRow = Omit<StoredLineup, "slots"> & Record<Role, number | null>;

async function selectLineups(db: Db, where: postgres.Fragment): Promise<StoredLineup[]> {
  const rows = await db<LineupRow[]>`
    select l.id,
           l.user_id as "userId",
           c.slug as "competitionSlug",
           l.tournament_id as "tournamentId",
           l.week_label as "weekLabel",
           l.top_player_id as "Top",
           l.jungle_player_id as "Jungle",
           l.mid_player_id as "Mid",
           l.bot_player_id as "Bot",
           l.support_player_id as "Support",
           l.coach_team_id as "coachTeamId",
           l.card_tier as "cardTier",
           l.saved_at as "savedAt",
           l.copied_from_lineup_id as "copiedFromLineupId"
    from lineups l
    join competitions c on c.id = l.competition_id
    where ${where}
    order by l.id`;
  return rows.map(({ Top, Jungle, Mid, Bot, Support, ...rest }) => ({ ...rest, slots: { Top, Jungle, Mid, Bot, Support } }));
}

async function findLineup(db: Db, userId: number, competitionId: number, week: WeekRef): Promise<StoredLineup | null> {
  const [lineup] = await selectLineups(
    db,
    db`l.user_id = ${userId} and l.competition_id = ${competitionId}
       and l.tournament_id = ${week.tournamentId} and l.week_label = ${week.weekLabel}`,
  );
  return lineup ?? null;
}

// --- Cards from the tournament roster ---------------------------------------------------

/** Largest Postgres `integer` (int4), the type of player and team ids. */
const MAX_INT4 = 2_147_483_647;

/** A possible player or team id: an integer in 1..2147483647. Anything else can never be in a roster. */
function isRowId(id: number): boolean {
  return Number.isInteger(id) && id >= 1 && id <= MAX_INT4;
}

interface Cards {
  /** Resolved player cards by slot; absent when the slot is empty or the player is not in the roster. */
  players: Partial<Record<Role, PlayerCard>>;
  /** Filled slots whose player or coach team is not in the week's tournament roster. */
  notInRoster: (Role | "Coach")[];
}

/**
 * Resolves each player's card from the week's tournament roster: the roster entry for the slot's role if there is
 * one (else another of their roles, which then fails ROLE_MISMATCH), preferring a team that plays that week, then
 * the lowest team id. The coach slot's team must be in the same roster. Ids outside 1..2147483647 (not an int4 id)
 * are NOT_IN_ROSTER without reaching the database.
 */
async function resolveCards(
  db: Db,
  week: CompetitionWeek,
  slots: Partial<Record<Role, number | null>>,
  coachTeamId: number | null,
): Promise<Cards> {
  const notInRoster: (Role | "Coach")[] = [];
  const wanted: [Role, number][] = [];
  for (const role of ROLES) {
    const playerId = slots[role];
    if (playerId === null || playerId === undefined) continue;
    if (isRowId(playerId)) wanted.push([role, playerId]);
    else notInRoster.push(role);
  }
  const playerIds = [...new Set(wanted.map(([, id]) => id))];
  const coachId = coachTeamId !== null && isRowId(coachTeamId) ? coachTeamId : null;

  const roster =
    playerIds.length > 0 || coachId !== null
      ? await db<{ playerId: number; teamId: number; role: Role | "Coach" }[]>`
          select player_id as "playerId", team_id as "teamId", role
          from tournament_roster
          where tournament_id = ${week.tournamentId}
            and (player_id = any(${playerIds}::int[]) or team_id = ${coachId})
          order by team_id`
      : [];

  const players: Partial<Record<Role, PlayerCard>> = {};
  for (const [role, playerId] of wanted) {
    const entries = roster.flatMap((e) =>
      e.playerId === playerId && e.role !== "Coach" ? [{ teamId: e.teamId, role: e.role }] : [],
    );
    if (entries.length === 0) {
      notInRoster.push(role);
      continue;
    }
    const sameRole = entries.filter((e) => e.role === role);
    const candidates = sameRole.length > 0 ? sameRole : entries;
    const entry = candidates.find((e) => teamPlaysInWeek(week, e.teamId)) ?? candidates[0];
    players[role] = { playerId, teamId: entry.teamId, rosterRole: entry.role, tier: M2_TIER };
  }
  if (coachTeamId !== null && (coachId === null || !roster.some((e) => e.teamId === coachId))) notInRoster.push("Coach");

  notInRoster.sort((a, b) => slotOrder(a) - slotOrder(b));
  return { players, notInRoster };
}

function slotOrder(slot: Role | "Coach"): number {
  return slot === "Coach" ? ROLES.length : ROLES.indexOf(slot);
}

/** Flags cards that need attention; the lineup itself is never changed (U4). */
async function flagsFor(db: Db, week: CompetitionWeek, lineup: StoredLineup): Promise<LineupFlag[]> {
  const cards = await resolveCards(db, week, lineup.slots, lineup.coachTeamId);
  const flags: LineupFlag[] = [];
  for (const slot of [...ROLES, "Coach" as const]) {
    if (cards.notInRoster.includes(slot)) {
      flags.push({ slot, reason: "NOT_IN_ROSTER" });
      continue;
    }
    const teamId = slot === "Coach" ? lineup.coachTeamId : (cards.players[slot]?.teamId ?? null);
    if (teamId !== null && !teamPlaysInWeek(week, teamId)) flags.push({ slot, reason: "TEAM_NOT_PLAYING" });
  }
  return flags;
}

async function toWeekLineup(db: Db, week: CompetitionWeek, lineup: StoredLineup, now: Date): Promise<WeekLineup> {
  return { ...lineup, lockAt: week.lockAt, locked: isLocked(week, now), flags: await flagsFor(db, week, lineup) };
}

// --- Public API -------------------------------------------------------------------------

/**
 * Copies each member's latest earlier lineup into `week` (U4), for members (or only `userId`) without a lineup there.
 * Runs only once the previous week is locked, so the source can no longer change; before that it copies nothing.
 * Insert-only (`on conflict do nothing`): existing lineups are never overwritten and concurrent calls are safe.
 */
async function copyCarryOver(db: Db, resolved: ResolvedWeek, now: Date, userId: number | null): Promise<number> {
  const previous = resolved.earlier.at(-1);
  if (!previous || !isLocked(previous, now)) return 0;
  const { tournamentId, weekLabel } = resolved.week;
  const copied = await db`
    insert into lineups (user_id, competition_id, tournament_id, week_label,
                         top_player_id, jungle_player_id, mid_player_id, bot_player_id, support_player_id,
                         coach_team_id, card_tier, saved_at, copied_from_lineup_id)
    select distinct on (l.user_id)
           l.user_id, l.competition_id, ${tournamentId}, ${weekLabel},
           l.top_player_id, l.jungle_player_id, l.mid_player_id, l.bot_player_id, l.support_player_id,
           l.coach_team_id, l.card_tier, ${now}, l.id
    from lineups l
    join unnest(${resolved.earlier.map((w) => w.tournamentId)}::int[],
                ${resolved.earlier.map((w) => w.weekLabel)}::text[]) with ordinality as w (tournament_id, week_label, ord)
      on w.tournament_id = l.tournament_id and w.week_label = l.week_label
    where l.competition_id = ${resolved.competitionId}
      and (${userId}::int is null or l.user_id = ${userId}::int)
      and not exists (
        select 1 from lineups x
        where x.user_id = l.user_id and x.competition_id = l.competition_id
          and x.tournament_id = ${tournamentId} and x.week_label = ${weekLabel})
    order by l.user_id, w.ord desc
    on conflict (user_id, competition_id, tournament_id, week_label) do nothing
    returning id`;
  return copied.length;
}

/**
 * Carry-over for a whole competition week (U4): every member without a lineup for `week` gets a copy of their latest
 * earlier lineup of the same competition season (saved or itself carried over), with `copied_from_lineup_id` set and
 * the cards unchanged. Does nothing until the previous week is locked; works after `week`'s own lock (the main case:
 * members who never opened the week still play it). Idempotent; returns how many lineups were created.
 * Throws LineupWeekNotFoundError for a week outside the competition's calendar.
 */
export async function materializeCarryOver(db: Db, competitionSlug: string, week: WeekRef, now: Date): Promise<number> {
  return copyCarryOver(db, await resolveWeek(db, competitionSlug, week), now, null);
}

/**
 * The user's lineup for a week, or null. Without a saved lineup, the carry-over (`materializeCarryOver` rules) is
 * applied for this user first, so a carried-over lineup is returned once the previous week is locked, also after
 * this week's lock. Non-members get null. Throws LineupWeekNotFoundError for a week outside the competition's
 * calendar.
 */
export async function getLineupForWeek(
  db: Db,
  userId: number,
  competitionSlug: string,
  week: WeekRef,
  now: Date,
): Promise<WeekLineup | null> {
  const resolved = await resolveWeek(db, competitionSlug, week);
  if (!(await isCompetitionMember(db, userId, resolved.competitionId))) return null;

  const existing = await findLineup(db, userId, resolved.competitionId, week);
  if (existing) return toWeekLineup(db, resolved.week, existing, now);
  await copyCarryOver(db, resolved, now, userId);
  const copy = await findLineup(db, userId, resolved.competitionId, week);
  return copy ? toWeekLineup(db, resolved.week, copy, now) : null;
}

/**
 * Validates and stores the user's lineup for a week (one per week; a new save replaces the previous one).
 * Rejected when the user is not a member, when the week is locked (from `lockAt` on), or on any violation other than
 * MISSING_ROLE / MISSING_COACH, which are returned as non-blocking (a draft, U3). A rejected save changes nothing.
 * Throws LineupWeekNotFoundError for a week outside the competition's calendar.
 */
export async function saveLineup(
  db: Db,
  userId: number,
  competitionSlug: string,
  week: WeekRef,
  input: LineupInput,
  now: Date,
): Promise<SaveLineupResult> {
  const resolved = await resolveWeek(db, competitionSlug, week);
  if (!(await isCompetitionMember(db, userId, resolved.competitionId))) return { ok: false, reason: "NOT_MEMBER" };
  if (isLocked(resolved.week, now)) return { ok: false, reason: "LOCKED", lockAt: resolved.week.lockAt! };

  const coachTeamId = input.coachTeamId ?? null;
  const cards = await resolveCards(db, resolved.week, input.slots, coachTeamId);
  const lineup: Lineup = { slots: {} };
  for (const role of ROLES) {
    const card = cards.players[role];
    if (card) lineup.slots[role] = { card, items: [] };
  }
  if (coachTeamId !== null && !cards.notInRoster.includes("Coach")) {
    lineup.coach = { card: { teamId: coachTeamId, tier: M2_TIER }, items: [] };
  }

  const validation = validateLineup(
    lineup,
    // Stage detection is not available yet: M2 applies the regular-season team limit.
    { teamsPlayingThisWeek: new Set(resolved.week.teamIds), stage: "regular" },
    defaultConfig,
  );
  const violations = validation.ok ? [] : validation.violations;
  const rosterViolations: RosterViolation[] = cards.notInRoster.map((slot) => ({
    code: "NOT_IN_ROSTER",
    slot,
    message:
      slot === "Coach"
        ? "Coach: the team is not in this week's tournament roster"
        : `${slot}: the player is not in this week's tournament roster`,
  }));
  const blocking = violations.filter((v) => !DRAFT_CODES.has(v.code));
  if (rosterViolations.length > 0 || blocking.length > 0) {
    return { ok: false, reason: "INVALID", violations: [...rosterViolations, ...blocking] };
  }

  const slot = (role: Role) => input.slots[role] ?? null;
  await db`
    insert into lineups (user_id, competition_id, tournament_id, week_label,
                         top_player_id, jungle_player_id, mid_player_id, bot_player_id, support_player_id,
                         coach_team_id, card_tier, saved_at)
    values (${userId}, ${resolved.competitionId}, ${week.tournamentId}, ${week.weekLabel},
            ${slot("Top")}, ${slot("Jungle")}, ${slot("Mid")}, ${slot("Bot")}, ${slot("Support")},
            ${coachTeamId}, ${M2_TIER}, ${now})
    on conflict (user_id, competition_id, tournament_id, week_label) do update set
      top_player_id = excluded.top_player_id,
      jungle_player_id = excluded.jungle_player_id,
      mid_player_id = excluded.mid_player_id,
      bot_player_id = excluded.bot_player_id,
      support_player_id = excluded.support_player_id,
      coach_team_id = excluded.coach_team_id,
      card_tier = excluded.card_tier,
      saved_at = excluded.saved_at`;
  const stored = (await findLineup(db, userId, resolved.competitionId, week))!;
  return { ok: true, lineup: await toWeekLineup(db, resolved.week, stored, now), violations };
}

/**
 * Scores lineups of one competition week with a single stats load. `provisional` is true when any requested card
 * still has unknown stats (exact per lineup when scoring one lineup).
 */
async function scoreLineups(db: Db, competitionSlug: string, week: WeekRef, lineups: readonly StoredLineup[]): Promise<LineupScore[]> {
  if (lineups.length === 0) return [];
  const playerIds = new Set<number>();
  const teamIds = new Set<number>();
  for (const lineup of lineups) {
    for (const role of ROLES) if (lineup.slots[role] !== null) playerIds.add(lineup.slots[role]!);
    if (lineup.coachTeamId !== null) teamIds.add(lineup.coachTeamId);
  }
  const stats = await loadWeekStats(db, { ...week, playerIds: [...playerIds], teamIds: [...teamIds] });
  const byPlayer = groupBy(stats.playerGames, (g) => g.playerId);
  const byTeam = groupBy(stats.teamGames, (g) => g.teamId);
  const provisional = stats.incompletePlayerRows + stats.incompleteTeamRows > 0;
  const params = defaultConfig.scoring;

  return lineups.map((lineup) => {
    const slots: SlotScore[] = ROLES.map((role) => {
      const playerId = lineup.slots[role];
      if (playerId === null) return { slot: role, cardId: null, score: null, points: 0 };
      const score = scoreCard({ role, games: byPlayer.get(playerId) ?? [], items: [] }, params);
      return { slot: role, cardId: playerId, score, points: score.total };
    });
    if (lineup.coachTeamId === null) {
      slots.push({ slot: "Coach", cardId: null, score: null, points: 0 });
    } else {
      const games = byTeam.get(lineup.coachTeamId) ?? [];
      const score = scoreCard({ role: "Coach", competitionSlug, games, items: [] }, params);
      slots.push({ slot: "Coach", cardId: lineup.coachTeamId, score, points: score.total });
    }
    const total = slots.reduce((sum, s) => sum + s.points, 0);
    return { lineupId: lineup.id, slots, total, provisional };
  });
}

function groupBy<T extends WeekPlayerGame | WeekTeamGame>(rows: readonly T[], key: (row: T) => number): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** Per-slot and total points of a stored lineup for its week; empty slots score 0 (U3). */
export async function scoreLineupForWeek(db: Db, lineupId: number): Promise<LineupScore> {
  const [lineup] = await selectLineups(db, db`l.id = ${lineupId}`);
  if (!lineup) throw new Error(`Lineup ${lineupId} not found`);
  const [score] = await scoreLineups(db, lineup.competitionSlug, lineup, [lineup]);
  return score;
}

/**
 * Members of a competition ranked by the sum of their weekly lineup totals over the season's weeks (up to and
 * including `upToWeek` when given). The carry-over of each week is materialized first, in calendar order, so a member
 * who never opened a week still scores it with their latest earlier lineup (U4); this is idempotent. Members without
 * lineups score 0. Equal totals share a rank (1, 2, 2, 4); ties are listed by user id. Only the display name and
 * avatar are exposed (NFR-PRIV-6). `now` decides which weeks are locked (defaults to the current time).
 */
export async function competitionRanking(
  db: Db,
  competitionSlug: string,
  season: number,
  upToWeek?: WeekRef,
  now: Date = new Date(),
): Promise<RankingEntry[]> {
  const competition = await getCompetitionBySlug(db, competitionSlug);
  if (!competition) throw new Error(`Unknown competition "${competitionSlug}"`);
  const calendar = await loadCompetitionWeeks(db, competitionSlug, season);
  let weeks = calendar;
  if (upToWeek) {
    const index = weeks.findIndex((w) => w.tournamentId === upToWeek.tournamentId && w.weekLabel === upToWeek.weekLabel);
    if (index === -1) throw new LineupWeekNotFoundError(competitionSlug, upToWeek);
    weeks = weeks.slice(0, index + 1);
  }

  const members = await db<{ userId: number; displayName: string; avatarUrl: string | null }[]>`
    select u.id as "userId", u.display_name as "displayName", u.avatar_url as "avatarUrl"
    from competition_members m
    join users u on u.id = m.user_id
    where m.competition_id = ${competition.id}
    order by u.id`;
  const totals = new Map(members.map((m) => [m.userId, 0]));

  for (const [index, week] of weeks.entries()) {
    await copyCarryOver(
      db,
      { competitionId: competition.id, competitionSlug, week, earlier: calendar.slice(0, index) },
      now,
      null,
    );
  }
  const lineups = await selectLineups(
    db,
    db`l.competition_id = ${competition.id}
       and l.tournament_id in (select id from tournaments where competition_id = ${competition.id} and season = ${season})`,
  );
  for (const week of weeks) {
    const weekLineups = lineups.filter((l) => l.tournamentId === week.tournamentId && l.weekLabel === week.weekLabel);
    for (const score of await scoreLineups(db, competitionSlug, week, weekLineups)) {
      const userId = weekLineups.find((l) => l.id === score.lineupId)!.userId;
      totals.set(userId, (totals.get(userId) ?? 0) + score.total);
    }
  }

  const sorted = members
    .map((m) => ({ ...m, total: totals.get(m.userId) ?? 0 }))
    .sort((a, b) => b.total - a.total || a.userId - b.userId);
  return sorted.map((entry, index) => {
    let rank = index + 1;
    if (index > 0 && sorted[index - 1].total === entry.total) {
      // Same total as the entry above: same rank.
      let first = index;
      while (first > 0 && sorted[first - 1].total === entry.total) first -= 1;
      rank = first + 1;
    }
    return { rank, userId: entry.userId, displayName: entry.displayName, avatarUrl: entry.avatarUrl, total: entry.total };
  });
}
