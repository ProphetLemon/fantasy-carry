/** Read-only DB adapter for competition weeks. */
import type { Db } from "../../esports/repository.ts";
import { buildCompetitionWeeks, type CompetitionWeek, type WeekMatch } from "./weeks.ts";

/** Weeks of a competition's season, ordered by lock. Matches without a week label are ignored. */
export async function loadCompetitionWeeks(db: Db, competitionSlug: string, season: number): Promise<CompetitionWeek[]> {
  const rows = await db<WeekMatch[]>`
    select m.tournament_id as "tournamentId", m.week_label as "weekLabel",
           m.scheduled_at as "scheduledAt", m.team1_id as "team1Id", m.team2_id as "team2Id"
    from matches m
    join tournaments t on t.id = m.tournament_id
    join competitions c on c.id = t.competition_id
    where c.slug = ${competitionSlug} and t.season = ${season} and m.week_label is not null
  `;
  return buildCompetitionWeeks(rows);
}

/** The first week whose last match is not before `now` (ongoing or upcoming), else null. */
export async function findCurrentOrNextWeek(
  db: Db,
  competitionSlug: string,
  season: number,
  now: Date,
): Promise<CompetitionWeek | null> {
  const weeks = await loadCompetitionWeeks(db, competitionSlug, season);
  return weeks.find((w) => w.lastMatchAt !== null && w.lastMatchAt.getTime() >= now.getTime()) ?? null;
}
