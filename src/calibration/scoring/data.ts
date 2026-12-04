/**
 * Read-only loader of the calibration sample: every game of a season with complete scoreboards, for all
 * competitions. Runs inside a READ ONLY transaction so the script cannot write to the database.
 */
import type { Sql } from "../../db/client.ts";
import type { PlayerStatLine, TeamGameLine } from "./points.ts";

export type Role = "Top" | "Jungle" | "Mid" | "Bot" | "Support";

export const ROLES: readonly Role[] = ["Top", "Jungle", "Mid", "Bot", "Support"];

export interface TournamentScope {
  competition: string;
  overviewPage: string;
  startDate: string | null;
  endDate: string | null;
  series: number;
  games: number;
  weeks: number;
  /** Distinct series lengths, e.g. "Bo3" or "Bo3/Bo5". */
  format: string;
}

export interface PlayerGameRow extends PlayerStatLine {
  competition: string;
  /** Tournament overview page + Leaguepedia tab (`matches.week_label`): one fantasy week. */
  weekKey: string;
  gameId: number;
  playerId: number;
  /** Role played in that game (`player_game_stats.role`). */
  role: Role;
}

export interface TeamGameRow extends TeamGameLine {
  competition: string;
  weekKey: string;
  gameId: number;
  teamId: number;
  kills: number;
  voidGrubs: number;
}

export interface CalibrationData {
  tournaments: TournamentScope[];
  playerGames: PlayerGameRow[];
  teamGames: TeamGameRow[];
  /** Scoreboard rows left out because a stat is NULL (unknown on Leaguepedia). */
  excludedPlayerRows: number;
  excludedTeamRows: number;
  /** Player rows whose played role is not one of the player's roster roles in that tournament. */
  roleMismatchRows: number;
}

export async function loadCalibrationData(sql: Sql, season: number): Promise<CalibrationData> {
  return await sql.begin("read only", async (tx) => {
    const tournaments = await tx<TournamentScope[]>`
      select c.slug as competition,
             t.overview_page as "overviewPage",
             to_char(t.start_date, 'YYYY-MM-DD') as "startDate",
             to_char(t.end_date, 'YYYY-MM-DD') as "endDate",
             count(distinct m.id)::int as series,
             count(distinct g.id)::int as games,
             count(distinct m.week_label)::int as weeks,
             coalesce(string_agg(distinct 'Bo' || m.best_of, '/' order by 'Bo' || m.best_of), '') as format
      from tournaments t
      join competitions c on c.id = t.competition_id
      join matches m on m.tournament_id = t.id
      join games g on g.match_id = m.id
      where t.season = ${season}
      group by c.slug, t.id
      order by c.slug, t.start_date, t.overview_page`;

    const playerGames = await tx<PlayerGameRow[]>`
      select c.slug as competition,
             t.overview_page || ' | ' || coalesce(m.week_label, '(no tab)') as "weekKey",
             g.id as "gameId",
             p.player_id as "playerId",
             p.role,
             p.kills, p.deaths, p.assists, p.cs, p.gold,
             p.vision_score as "visionScore",
             p.damage_to_champions as "damageToChampions"
      from player_game_stats p
      join games g on g.id = p.game_id
      join matches m on m.id = g.match_id
      join tournaments t on t.id = m.tournament_id
      join competitions c on c.id = t.competition_id
      where t.season = ${season}
        and num_nulls(p.kills, p.deaths, p.assists, p.cs, p.gold, p.vision_score, p.damage_to_champions) = 0
      order by g.id, p.player_id`;

    const teamGames = await tx<TeamGameRow[]>`
      select c.slug as competition,
             t.overview_page || ' | ' || coalesce(m.week_label, '(no tab)') as "weekKey",
             g.id as "gameId",
             s.team_id as "teamId",
             (s.side = g.winner_side) as won,
             s.kills, s.towers, s.dragons, s.barons, s.inhibitors,
             s.rift_heralds as "riftHeralds",
             s.void_grubs as "voidGrubs"
      from game_team_stats s
      join games g on g.id = s.game_id
      join matches m on m.id = g.match_id
      join tournaments t on t.id = m.tournament_id
      join competitions c on c.id = t.competition_id
      where t.season = ${season}
        and g.winner_side is not null
        and num_nulls(s.kills, s.towers, s.dragons, s.barons, s.rift_heralds, s.inhibitors, s.void_grubs) = 0
      order by g.id, s.team_id`;

    const [totals] = await tx<{ players: number; teams: number; mismatches: number }[]>`
      select (select count(*)::int
              from player_game_stats p
              join games g on g.id = p.game_id
              join matches m on m.id = g.match_id
              join tournaments t on t.id = m.tournament_id
              where t.season = ${season}) as players,
             (select count(*)::int
              from game_team_stats s
              join games g on g.id = s.game_id
              join matches m on m.id = g.match_id
              join tournaments t on t.id = m.tournament_id
              where t.season = ${season}) as teams,
             (select count(*)::int
              from player_game_stats p
              join games g on g.id = p.game_id
              join matches m on m.id = g.match_id
              join tournaments t on t.id = m.tournament_id
              where t.season = ${season}
                and not exists (
                  select 1 from tournament_roster r
                  where r.tournament_id = t.id and r.player_id = p.player_id and r.role = p.role
                )) as mismatches`;

    return {
      tournaments: [...tournaments],
      playerGames: [...playerGames],
      teamGames: [...teamGames],
      excludedPlayerRows: (totals?.players ?? 0) - playerGames.length,
      excludedTeamRows: (totals?.teams ?? 0) - teamGames.length,
      roleMismatchRows: totals?.mismatches ?? 0,
    };
  });
}
