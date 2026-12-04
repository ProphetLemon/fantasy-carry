/**
 * Read-only loader of one competition week's stats for scoring (odd/tasks/game-core.md, S3).
 * A week is a tournament plus `matches.week_label`. Only SELECT statements.
 */
import type { PlayerStatLine } from "../../calibration/scoring/points.ts";
import type { Db } from "../../esports/repository.ts";
import type { Role } from "../../esports/types.ts";
import type { TeamGameStats } from "./score.ts";

export interface WeekPlayerGame extends PlayerStatLine {
  gameId: number;
  playerId: number;
  teamId: number;
  /** Role played in that game (`player_game_stats.role`); cards score with their roster role. */
  role: Role;
}

export interface WeekTeamGame extends TeamGameStats {
  gameId: number;
  teamId: number;
}

export interface WeekStats {
  /** Complete rows of the requested players, ordered by game, then player. */
  playerGames: WeekPlayerGame[];
  /** Complete rows of the requested teams (won = the team's side won), ordered by game, then team. */
  teamGames: WeekTeamGame[];
  /**
   * Rows of the requested players / teams left out because a stat (or the game winner) is still unknown on
   * Leaguepedia, as in the calibration. A non-zero count means the week's points are provisional.
   */
  incompletePlayerRows: number;
  incompleteTeamRows: number;
}

export interface WeekStatsQuery {
  tournamentId: number;
  weekLabel: string;
  playerIds: readonly number[];
  teamIds: readonly number[];
}

export async function loadWeekStats(db: Db, query: WeekStatsQuery): Promise<WeekStats> {
  const { tournamentId, weekLabel, playerIds, teamIds } = query;
  const stats: WeekStats = { playerGames: [], teamGames: [], incompletePlayerRows: 0, incompleteTeamRows: 0 };

  if (playerIds.length > 0) {
    const rows = await db<(WeekPlayerGame & { complete: boolean })[]>`
      select g.id as "gameId",
             p.player_id as "playerId",
             p.team_id as "teamId",
             p.role,
             p.kills, p.deaths, p.assists, p.cs, p.gold,
             p.vision_score as "visionScore",
             p.damage_to_champions as "damageToChampions",
             num_nulls(p.kills, p.deaths, p.assists, p.cs, p.gold, p.vision_score, p.damage_to_champions) = 0 as complete
      from player_game_stats p
      join games g on g.id = p.game_id
      join matches m on m.id = g.match_id
      where m.tournament_id = ${tournamentId}
        and m.week_label = ${weekLabel}
        and p.player_id in ${db(playerIds as number[])}
      order by g.id, p.player_id`;
    for (const { complete, ...row } of rows) {
      if (complete) stats.playerGames.push(row);
      else stats.incompletePlayerRows += 1;
    }
  }

  if (teamIds.length > 0) {
    const rows = await db<(WeekTeamGame & { complete: boolean })[]>`
      select g.id as "gameId",
             s.team_id as "teamId",
             (s.side = g.winner_side) as won,
             s.kills, s.towers, s.dragons, s.barons, s.inhibitors,
             s.rift_heralds as "riftHeralds",
             s.void_grubs as "voidGrubs",
             g.winner_side is not null
               and num_nulls(s.kills, s.towers, s.dragons, s.barons, s.rift_heralds, s.inhibitors, s.void_grubs) = 0 as complete
      from game_team_stats s
      join games g on g.id = s.game_id
      join matches m on m.id = g.match_id
      where m.tournament_id = ${tournamentId}
        and m.week_label = ${weekLabel}
        and s.team_id in ${db(teamIds as number[])}
      order by g.id, s.team_id`;
    for (const { complete, ...row } of rows) {
      if (complete) stats.teamGames.push(row);
      else stats.incompleteTeamRows += 1;
    }
  }

  return stats;
}
