/**
 * Read-only lookups the pages need that no domain module offers: the competition list, the season to show, the
 * week roster and display names. Everything else goes through `src/accounts`, `src/lineups` and `src/game/weeks`.
 */
import type { Db } from '../../esports/repository.ts';
import type { Role } from '../../esports/types.ts';

export interface CompetitionRow {
  slug: string;
  name: string;
}

export async function listCompetitions(db: Db): Promise<CompetitionRow[]> {
  return db<CompetitionRow[]>`select slug, name from competitions order by id`;
}

/** The newest season with a tournament in the competition, or null when nothing was ingested yet. */
export async function latestSeason(db: Db, competitionSlug: string): Promise<number | null> {
  const [row] = await db<{ season: number | null }[]>`
    select max(t.season) as season
    from tournaments t join competitions c on c.id = t.competition_id
    where c.slug = ${competitionSlug}`;
  return row?.season ?? null;
}

export async function tournamentSeason(db: Db, tournamentId: number): Promise<number | null> {
  const [row] = await db<{ season: number }[]>`select season from tournaments where id = ${tournamentId}`;
  return row?.season ?? null;
}

export interface RosterEntry {
  playerId: number;
  playerName: string;
  teamId: number;
  teamName: string;
  role: Role | 'Coach';
}

/** The tournament's official roster, ordered for display (team, then player). Names are shown as published. */
export async function loadRoster(db: Db, tournamentId: number): Promise<RosterEntry[]> {
  return db<RosterEntry[]>`
    select r.player_id as "playerId", p.display_name as "playerName",
           r.team_id as "teamId", t.leaguepedia_name as "teamName", r.role
    from tournament_roster r
    join players p on p.id = r.player_id
    join teams t on t.id = r.team_id
    where r.tournament_id = ${tournamentId}
    order by t.leaguepedia_name, p.display_name, r.role`;
}

export interface Names {
  players: Map<number, { name: string; teamName: string | null }>;
  teams: Map<number, string>;
}

/** Display names of players (with their team in the tournament roster) and teams. */
export async function loadNames(db: Db, tournamentId: number, playerIds: number[], teamIds: number[]): Promise<Names> {
  const players = new Map<number, { name: string; teamName: string | null }>();
  if (playerIds.length > 0) {
    const rows = await db<{ id: number; name: string; teamName: string | null }[]>`
      select p.id, p.display_name as name,
             (select t.leaguepedia_name from tournament_roster r join teams t on t.id = r.team_id
              where r.tournament_id = ${tournamentId} and r.player_id = p.id and r.role <> 'Coach'
              order by r.team_id limit 1) as "teamName"
      from players p where p.id = any(${playerIds}::int[])`;
    for (const row of rows) players.set(row.id, { name: row.name, teamName: row.teamName });
  }
  const teams = new Map<number, string>();
  if (teamIds.length > 0) {
    const rows = await db<{ id: number; name: string }[]>`
      select id, leaguepedia_name as name from teams where id = any(${teamIds}::int[])`;
    for (const row of rows) teams.set(row.id, row.name);
  }
  return { players, teams };
}
