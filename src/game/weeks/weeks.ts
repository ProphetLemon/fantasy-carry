/**
 * Competition weeks (game design: lineups are per week and per competition,
 * locking before the first series of that week). Pure functions, no I/O.
 */

/** The match fields the week logic needs. */
export interface WeekMatch {
  tournamentId: number;
  weekLabel: string;
  scheduledAt: Date | null;
  /** null while the team is still TBD. */
  team1Id: number | null;
  team2Id: number | null;
}

export interface CompetitionWeek {
  tournamentId: number;
  weekLabel: string;
  /** Earliest scheduled match; null when no match of the week is scheduled. */
  lockAt: Date | null;
  firstMatchAt: Date | null;
  lastMatchAt: Date | null;
  /** Distinct known teams playing that week, ascending. */
  teamIds: number[];
  matchCount: number;
}

/** Groups matches by tournament + week label; weeks without a lock go last. */
export function buildCompetitionWeeks(matches: readonly WeekMatch[]): CompetitionWeek[] {
  const groups = new Map<string, WeekMatch[]>();
  for (const match of matches) {
    const key = JSON.stringify([match.tournamentId, match.weekLabel]);
    const group = groups.get(key);
    if (group) group.push(match);
    else groups.set(key, [match]);
  }

  const weeks = [...groups.values()].map((group): CompetitionWeek => {
    const times = group.flatMap((m) => (m.scheduledAt ? [m.scheduledAt.getTime()] : []));
    const first = times.length > 0 ? new Date(Math.min(...times)) : null;
    const last = times.length > 0 ? new Date(Math.max(...times)) : null;
    const teamIds = new Set<number>();
    for (const m of group) {
      if (m.team1Id !== null) teamIds.add(m.team1Id);
      if (m.team2Id !== null) teamIds.add(m.team2Id);
    }
    return {
      tournamentId: group[0].tournamentId,
      weekLabel: group[0].weekLabel,
      lockAt: first,
      firstMatchAt: first,
      lastMatchAt: last,
      teamIds: [...teamIds].sort((a, b) => a - b),
      matchCount: group.length,
    };
  });

  return weeks.sort((a, b) => {
    if (a.lockAt && b.lockAt) {
      const diff = a.lockAt.getTime() - b.lockAt.getTime();
      if (diff !== 0) return diff;
    } else if (a.lockAt || b.lockAt) {
      return a.lockAt ? -1 : 1;
    }
    return a.tournamentId - b.tournamentId || (a.weekLabel < b.weekLabel ? -1 : a.weekLabel > b.weekLabel ? 1 : 0);
  });
}

/** A week is locked from its lock time on (inclusive); a null lock never locks. */
export function isLocked(week: Pick<CompetitionWeek, "lockAt">, now: Date): boolean {
  return week.lockAt !== null && now.getTime() >= week.lockAt.getTime();
}

export function teamPlaysInWeek(week: Pick<CompetitionWeek, "teamIds">, teamId: number): boolean {
  return week.teamIds.includes(teamId);
}

/**
 * Points of a week become final this long after its last match (decided 2026-12-04, game-design §7).
 * Single source of the rule for lineups (item settlement), packs (weekly grants) and pages.
 */
export const WEEK_FINAL_AFTER_MS = 48 * 60 * 60 * 1000;

/** True once the week's last match is more than {@link WEEK_FINAL_AFTER_MS} old; never for a week without matches. */
export function isWeekFinal(week: Pick<CompetitionWeek, "lastMatchAt">, now: Date): boolean {
  return week.lastMatchAt !== null && now.getTime() - week.lastMatchAt.getTime() > WEEK_FINAL_AFTER_MS;
}
