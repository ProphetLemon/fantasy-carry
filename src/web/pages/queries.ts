/**
 * Read-only lookups the pages need that no domain module offers: the competition list, the season to show, the
 * week roster and display names. Everything else goes through `src/accounts`, `src/lineups` and `src/game/weeks`.
 */
import type { Provider } from '../../accounts/index.ts';
import type { Db } from '../../esports/repository.ts';
import type { Role } from '../../esports/types.ts';
import { ROLES } from '../../lineups/index.ts';
import { teamEmblem } from './card-views.ts';

export interface CompetitionRow {
  slug: string;
  name: string;
}

export async function listCompetitions(db: Db): Promise<CompetitionRow[]> {
  return db<CompetitionRow[]>`select slug, name from competitions where blocked_at is null order by id`;
}

export interface CompetitionSplit {
  tournamentId: number;
  /** Tournament name as published ("LEC 2027 Winter"). */
  name: string;
  /** Calendar dates "YYYY-MM-DD"; either may be unknown. */
  startDate: string | null;
  endDate: string | null;
  /** Distinct teams in the tournament's roster or schedule; 0 while neither names a team. */
  teams: number;
}

export interface CompetitionSummary {
  /** How many users joined the competition. An aggregate only: never names (NFR-PRIV-6). */
  participants: number;
  /** The current or next split; null when no tournament with dates is running or upcoming. */
  split: CompetitionSplit | null;
}

/**
 * The figures of every competition card, by slug, in one query.
 *
 * The split is the first tournament, by start date, that has not ended on the calendar day of `now` (UTC). A
 * split and its playoffs are separate tournaments on Leaguepedia, so this is the regular split until its last
 * day and the playoffs after it. Tournaments without dates are never chosen: their order is unknown. Teams are
 * counted from the roster and the schedule together, because rosters are published team by team.
 */
export async function loadCompetitionSummaries(db: Db, now: Date): Promise<Map<string, CompetitionSummary>> {
  const today = now.toISOString().slice(0, 10);
  const rows = await db<
    { slug: string; participants: number; tournamentId: number | null; name: string | null; startDate: string | null; endDate: string | null; teams: number | null }[]
  >`
    select c.slug,
           (select count(*)::int from competition_members m where m.competition_id = c.id) as participants,
           s.id as "tournamentId", s.name, s.start_date::text as "startDate", s.end_date::text as "endDate", s.teams
    from competitions c
    left join lateral (
      select t.id, t.name, t.start_date, t.end_date,
             (select count(*)::int from (
                select r.team_id from tournament_roster r where r.tournament_id = t.id
                union
                select m.team1_id from matches m where m.tournament_id = t.id and m.team1_id is not null
                union
                select m.team2_id from matches m where m.tournament_id = t.id and m.team2_id is not null
              ) as team) as teams
      from tournaments t
      where t.competition_id = c.id and coalesce(t.end_date, t.start_date) >= ${today}::date
      order by t.start_date nulls last, t.id
      limit 1
    ) s on true
    where c.blocked_at is null
    order by c.id`;
  return new Map(
    rows.map((row) => [
      row.slug,
      {
        participants: row.participants,
        split:
          row.tournamentId === null || row.name === null
            ? null
            : { tournamentId: row.tournamentId, name: row.name, startDate: row.startDate, endDate: row.endDate, teams: row.teams ?? 0 },
      },
    ]),
  );
}

/** The newest season with a tournament in the competition, or null when nothing was ingested yet. */
export async function latestSeason(db: Db, competitionSlug: string): Promise<number | null> {
  const [row] = await db<{ season: number | null }[]>`
    select max(t.season) as season
    from tournaments t join competitions c on c.id = t.competition_id
    where c.slug = ${competitionSlug}`;
  return row?.season ?? null;
}

/** The players on a roster of the competition in that season (coaches aside): the ones confirmed to play it. */
export async function seasonPlayerIds(db: Db, competitionSlug: string, season: number): Promise<Set<number>> {
  const rows = await db<{ playerId: number }[]>`
    select distinct r.player_id as "playerId"
    from tournament_roster r
    join tournaments t on t.id = r.tournament_id
    join competitions c on c.id = t.competition_id
    where c.slug = ${competitionSlug} and t.season = ${season} and r.role <> 'Coach'`;
  return new Set(rows.map((row) => row.playerId));
}

export async function tournamentSeason(db: Db, tournamentId: number): Promise<number | null> {
  const [row] = await db<{ season: number }[]>`select season from tournaments where id = ${tournamentId}`;
  return row?.season ?? null;
}

export interface RosterProgress {
  /** Tournament name as published ("LEC 2027 Winter"). */
  name: string;
  /** Teams of the tournament, from its roster and its schedule together (rosters are published team by team). */
  teams: number;
  /** Teams with a player in every role of a lineup. */
  confirmed: number;
}

/** How far the tournament's roster is published: before a split, Leaguepedia completes it team by team. */
export async function loadRosterProgress(db: Db, tournamentId: number): Promise<RosterProgress | null> {
  const [row] = await db<RosterProgress[]>`
    with team as (
      select r.team_id as id from tournament_roster r where r.tournament_id = ${tournamentId}
      union
      select m.team1_id from matches m where m.tournament_id = ${tournamentId} and m.team1_id is not null
      union
      select m.team2_id from matches m where m.tournament_id = ${tournamentId} and m.team2_id is not null
    )
    select t.name,
           (select count(*)::int from team) as teams,
           (select count(*)::int from team
            where (select count(distinct r.role) from tournament_roster r
                   where r.tournament_id = ${tournamentId} and r.team_id = team.id and r.role = any(${[...ROLES]}::text[])
                  ) = ${ROLES.length}) as confirmed
    from tournaments t where t.id = ${tournamentId}`;
  return row ?? null;
}

export interface RosterEntry {
  playerId: number;
  playerName: string;
  teamId: number;
  teamName: string;
  /** Text of the team's own emblem (its short name or initials). */
  teamEmblem: string;
  role: Role | 'Coach';
}

/** The tournament's official roster, ordered for display (team, then player). Names are shown as published. */
export async function loadRoster(db: Db, tournamentId: number): Promise<RosterEntry[]> {
  const rows = await db<(Omit<RosterEntry, 'teamEmblem'> & { teamShort: string | null })[]>`
    select r.player_id as "playerId", p.display_name as "playerName",
           r.team_id as "teamId", t.leaguepedia_name as "teamName", t.short_name as "teamShort", r.role
    from tournament_roster r
    join players p on p.id = r.player_id
    join teams t on t.id = r.team_id
    where r.tournament_id = ${tournamentId}
    order by t.leaguepedia_name, p.display_name, r.role`;
  return rows.map(({ teamShort, ...entry }) => ({ ...entry, teamEmblem: teamEmblem(teamShort, entry.teamName) }));
}

export interface Names {
  players: Map<number, { name: string; teamName: string | null }>;
  teams: Map<number, string>;
  /** Emblem text of each team in `teams`. */
  emblems: Map<number, string>;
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
  const emblems = new Map<number, string>();
  if (teamIds.length > 0) {
    const rows = await db<{ id: number; name: string; shortName: string | null }[]>`
      select id, leaguepedia_name as name, short_name as "shortName" from teams where id = any(${teamIds}::int[])`;
    for (const row of rows) {
      teams.set(row.id, row.name);
      emblems.set(row.id, teamEmblem(row.shortName, row.name));
    }
  }
  return { players, teams, emblems };
}

export interface Identity {
  provider: Provider;
  subject: string;
}

/**
 * The sign-in identities linked to an account. `user_identities` keeps no link date, so the order is the stable
 * (provider, subject) order: every caller sees the same first identity.
 */
export async function listIdentities(db: Db, userId: number): Promise<Identity[]> {
  return db<Identity[]>`
    select provider, subject from user_identities where user_id = ${userId} order by provider, subject`;
}

export interface CardCatalog {
  /** Every player ever rostered in the competition, with the role and team of their newest roster entry. */
  players: Map<number, { name: string; role: Role; teamId: number; teamName: string }>;
  /** Every team with a roster in the competition (the coach cards). */
  teams: Map<number, { name: string; emblem: string }>;
}

/** What the cards of a competition are called: the display data of player cards (by player id) and coach cards (by team id). */
export async function loadCardCatalog(db: Db, competitionSlug: string): Promise<CardCatalog> {
  const players = await db<{ playerId: number; name: string; role: Role; teamId: number; teamName: string }[]>`
    select distinct on (r.player_id)
           r.player_id as "playerId", p.display_name as name, r.role, r.team_id as "teamId", tm.leaguepedia_name as "teamName"
    from tournament_roster r
    join tournaments t on t.id = r.tournament_id
    join competitions c on c.id = t.competition_id
    join players p on p.id = r.player_id
    join teams tm on tm.id = r.team_id
    where c.slug = ${competitionSlug} and r.role <> 'Coach'
    order by r.player_id, t.season desc, t.start_date desc nulls last, t.id desc, r.role`;
  const teams = await db<{ id: number; name: string; shortName: string | null }[]>`
    select distinct tm.id, tm.leaguepedia_name as name, tm.short_name as "shortName"
    from tournament_roster r
    join tournaments t on t.id = r.tournament_id
    join competitions c on c.id = t.competition_id
    join teams tm on tm.id = r.team_id
    where c.slug = ${competitionSlug}`;
  return {
    players: new Map(players.map(({ playerId, ...player }) => [playerId, player])),
    teams: new Map(teams.map((team) => [team.id, { name: team.name, emblem: teamEmblem(team.shortName, team.name) }])),
  };
}
