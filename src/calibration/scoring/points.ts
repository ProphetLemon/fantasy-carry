/**
 * Fantasy point formulas used by the calibration report (odd/tasks/calibration.md, S2 and S3).
 * Pure functions: no I/O. Points are not rounded here; round when displaying.
 */

/** The verified per-player scoreboard fields (design doc §8). */
export interface PlayerStatLine {
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  gold: number;
  visionScore: number;
  damageToChampions: number;
}

export type PlayerStat = keyof PlayerStatLine;

export const PLAYER_STATS: readonly PlayerStat[] = [
  "kills",
  "deaths",
  "assists",
  "cs",
  "gold",
  "visionScore",
  "damageToChampions",
];

/**
 * How many raw units one weight applies to, so weights stay small readable numbers:
 * a `cs` weight of 0.1 means "+0.1 per 10 CS", a `damageToChampions` weight of 0.5 means "+0.5 per 1000 damage".
 */
export const STAT_UNITS: Readonly<Record<PlayerStat, number>> = {
  kills: 1,
  deaths: 1,
  assists: 1,
  cs: 10,
  gold: 1000,
  visionScore: 10,
  damageToChampions: 1000,
};

/** Points per `STAT_UNITS` of each stat. Penalties are negative (deaths: -3). */
export type RoleWeights = Readonly<Record<PlayerStat, number>>;

/** Points of one game for one player. */
export function playerPoints(stats: PlayerStatLine, weights: RoleWeights): number {
  let points = 0;
  for (const stat of PLAYER_STATS) {
    if (weights[stat] !== 0) points += (stats[stat] / STAT_UNITS[stat]) * weights[stat];
  }
  return points;
}

export interface PlayerWeek {
  playerId: number;
  weekKey: string;
  games: number;
  average: number;
}

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Average of `valueOf(row)` per player and week over the games played (design doc §7: players score
 * the average per game played over the week). A player with no games in a week has no entry.
 * The result is sorted by player id, then week key.
 */
export function weeklyAverages<Row extends { playerId: number; weekKey: string }>(
  rows: readonly Row[],
  valueOf: (row: Row) => number,
): PlayerWeek[] {
  const weeks = new Map<string, { playerId: number; weekKey: string; games: number; total: number }>();
  for (const row of rows) {
    const key = `${row.playerId}\u0000${row.weekKey}`;
    let week = weeks.get(key);
    if (!week) {
      week = { playerId: row.playerId, weekKey: row.weekKey, games: 0, total: 0 };
      weeks.set(key, week);
    }
    week.games += 1;
    week.total += valueOf(row);
  }
  return [...weeks.values()]
    .sort((a, b) => a.playerId - b.playerId || compareKeys(a.weekKey, b.weekKey))
    .map(({ playerId, weekKey, games, total }) => ({ playerId, weekKey, games, average: total / games }));
}

/** Team result and objectives of one game (verified `ScoreboardGames` fields, design doc §8). */
export interface TeamGameLine {
  won: boolean;
  towers: number;
  dragons: number;
  riftHeralds: number;
  inhibitors: number;
  barons: number;
}

export interface CoachWeights {
  win: number;
  /** Negative for a penalty (reference: -5). */
  loss: number;
  tower: number;
  dragon: number;
  riftHerald: number;
  inhibitor: number;
  baron: number;
}

/** Points of one game for a coach / team card. */
export function coachGamePoints(game: TeamGameLine, weights: CoachWeights): number {
  return (
    (game.won ? weights.win : weights.loss) +
    game.towers * weights.tower +
    game.dragons * weights.dragon +
    game.riftHeralds * weights.riftHerald +
    game.inhibitors * weights.inhibitor +
    game.barons * weights.baron
  );
}

export interface TeamWeek {
  teamId: number;
  weekKey: string;
  games: number;
  sum: number;
}

/**
 * Sum of the coach points per team and week (design doc §7: the coach / team card scores the sum of the
 * week's results). The result is sorted by team id, then week key.
 */
export function coachWeeklySums<Row extends TeamGameLine & { teamId: number; weekKey: string }>(
  rows: readonly Row[],
  weights: CoachWeights,
): TeamWeek[] {
  const weeks = new Map<string, TeamWeek>();
  for (const row of rows) {
    const key = `${row.teamId}\u0000${row.weekKey}`;
    let week = weeks.get(key);
    if (!week) {
      week = { teamId: row.teamId, weekKey: row.weekKey, games: 0, sum: 0 };
      weeks.set(key, week);
    }
    week.games += 1;
    week.sum += coachGamePoints(row, weights);
  }
  return [...weeks.values()].sort((a, b) => a.teamId - b.teamId || compareKeys(a.weekKey, b.weekKey));
}
