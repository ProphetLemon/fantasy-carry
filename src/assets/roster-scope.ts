import type { Sql } from '../db/client.ts';

/**
 * SQL condition on a tournament `t`: its roster is one the build downloads pictures for (portraits, ADR 0013; team
 * logos, ADR 0014). Each competition's latest season and the one before it, except the promotion and showmatch pages:
 * those people and teams are on no announced roster of the season unless another tournament lists them.
 */
export const picturedTournament = (sql: Sql) => sql`
  t.season >= (select max(latest.season) - 1 from tournaments latest where latest.competition_id = t.competition_id)
  and t.overview_page !~ '/(Promotion|Classic Showmatch)$'`;
