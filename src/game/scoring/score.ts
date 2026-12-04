/**
 * Weekly scoring of player and coach cards (odd/tasks/game-core.md, S3; design doc §5 and §7).
 * Pure functions over stats rows: no I/O. Points are not rounded here; round when displaying.
 *
 * The per-game formulas are the calibration's (`playerPoints`, `coachGamePoints`), so the game scores
 * exactly what docs/calibration/scoring-2026.md measured.
 */
import {
  coachGamePoints,
  playerPoints,
  type PlayerStatLine,
  type TeamGameLine,
} from "../../calibration/scoring/points.ts";
import type { Role } from "../../esports/types.ts";
import type { ItemTier, ScoringParams } from "./params.ts";

/** Team result and per-game totals used by coach scoring and coach item goals. */
export interface TeamGameStats extends TeamGameLine {
  kills: number;
  voidGrubs: number;
}

/** Verified player fields an item goal may use (design doc §8), by database column name. */
export type PlayerGoalStat = "kills" | "deaths" | "assists" | "cs" | "gold" | "vision_score" | "damage_to_champions";

/** Verified team totals a coach item goal may use (design doc §8), by database column name. */
export type CoachGoalStat = "kills" | "towers" | "dragons" | "barons" | "rift_heralds" | "inhibitors" | "void_grubs";

export type GoalOp = ">=" | "<=";

export interface ItemGoal {
  /** A `PlayerGoalStat` for player items, a `CoachGoalStat` for coach items; anything else throws. */
  stat: string;
  op: GoalOp;
  value: number;
}

export interface ScoringItem {
  tier: ItemTier;
  goal: ItemGoal;
}

export interface ItemResult {
  hit: boolean;
  bonus: number;
}

/** Weekly averages per game of a player or of a team; the kind picks which stats a goal may use. */
export type WeeklyAverages =
  | { kind: "player"; values: Readonly<Record<PlayerGoalStat, number>> }
  | { kind: "coach"; values: Readonly<Record<CoachGoalStat, number>> };

const PLAYER_GOAL_FIELDS: Readonly<Record<PlayerGoalStat, keyof PlayerStatLine>> = {
  kills: "kills",
  deaths: "deaths",
  assists: "assists",
  cs: "cs",
  gold: "gold",
  vision_score: "visionScore",
  damage_to_champions: "damageToChampions",
};

const COACH_GOAL_FIELDS: Readonly<Record<CoachGoalStat, keyof TeamGameStats>> = {
  kills: "kills",
  towers: "towers",
  dragons: "dragons",
  barons: "barons",
  rift_heralds: "riftHeralds",
  inhibitors: "inhibitors",
  void_grubs: "voidGrubs",
};

/** Points of one game for a player card of `role`. */
export function playerGamePoints(stats: PlayerStatLine, role: Role, params: ScoringParams): number {
  return playerPoints(stats, params.roleWeights[role]);
}

/** Decided rule: the average per game played; 0 (with 0 games) when the player did not play. */
export function playerWeeklyScore(
  games: readonly PlayerStatLine[],
  role: Role,
  params: ScoringParams,
): { gamesPlayed: number; average: number } {
  if (games.length === 0) return { gamesPlayed: 0, average: 0 };
  let total = 0;
  for (const game of games) total += playerGamePoints(game, role, params);
  return { gamesPlayed: games.length, average: total / games.length };
}

function coachFactor(competitionSlug: string, params: ScoringParams): number {
  const factor = Object.hasOwn(params.coachFactor, competitionSlug) ? params.coachFactor[competitionSlug] : undefined;
  if (factor === undefined) throw new Error(`No coach factor for competition "${competitionSlug}"`);
  return factor;
}

/** Decided rule: the sum of the week's per-game coach points, times the competition factor (proposal). */
export function coachWeeklyScore(games: readonly TeamGameStats[], competitionSlug: string, params: ScoringParams): number {
  const factor = coachFactor(competitionSlug, params);
  let sum = 0;
  for (const game of games) sum += coachGamePoints(game, params.coach);
  return sum * factor;
}

function averages<Stat extends string, Row>(
  games: readonly Row[],
  fields: Readonly<Record<Stat, keyof Row>>,
): Record<Stat, number> {
  if (games.length === 0) throw new Error("Cannot average a week without games");
  const result = {} as Record<Stat, number>;
  for (const stat of Object.keys(fields) as Stat[]) {
    let total = 0;
    for (const game of games) total += game[fields[stat]] as number;
    result[stat] = total / games.length;
  }
  return result;
}

/** Weekly average per game of every player goal stat. Throws when there are no games. */
export function playerWeeklyAverages(games: readonly PlayerStatLine[]): WeeklyAverages {
  return { kind: "player", values: averages(games, PLAYER_GOAL_FIELDS) };
}

/** Weekly average per game of every coach goal stat (team totals). Throws when there are no games. */
export function teamWeeklyAverages(games: readonly TeamGameStats[]): WeeklyAverages {
  return { kind: "coach", values: averages(games, COACH_GOAL_FIELDS) };
}

/** Decided rule: an item goal is evaluated on the weekly average; a value equal to the goal is a hit. */
export function evaluateItem(item: ScoringItem, weeklyAverages: WeeklyAverages, params: ScoringParams): ItemResult {
  const { stat, op, value } = item.goal;
  const values: Readonly<Record<string, number>> = weeklyAverages.values;
  if (!Object.hasOwn(values, stat)) throw new Error(`Unknown ${weeklyAverages.kind} goal stat "${stat}"`);
  const average = values[stat] as number;
  let hit: boolean;
  if (op === ">=") hit = average >= value;
  else if (op === "<=") hit = average <= value;
  else throw new Error(`Unknown goal operator "${String(op)}"`);
  return { hit, bonus: hit ? params.itemBonus[item.tier] : 0 };
}

export type CardInput =
  | { role: Role; games: readonly PlayerStatLine[]; items: readonly ScoringItem[] }
  | { role: "Coach"; competitionSlug: string; games: readonly TeamGameStats[]; items: readonly ScoringItem[] };

export interface CardScore {
  base: number;
  /** One result per equipped item, in the same order. */
  itemResults: ItemResult[];
  total: number;
  /** True when the card played 0 games: base 0 and the equipped items are refunded. */
  refundItems: boolean;
}

/** Weekly score of one lineup card with its equipped items. */
export function scoreCard(card: CardInput, params: ScoringParams): CardScore {
  if (card.games.length === 0) {
    return { base: 0, itemResults: card.items.map(() => ({ hit: false, bonus: 0 })), total: 0, refundItems: true };
  }
  let base: number;
  let weeklyAverages: WeeklyAverages;
  if (card.role === "Coach") {
    base = coachWeeklyScore(card.games, card.competitionSlug, params);
    weeklyAverages = teamWeeklyAverages(card.games);
  } else {
    base = playerWeeklyScore(card.games, card.role, params).average;
    weeklyAverages = playerWeeklyAverages(card.games);
  }
  const itemResults = card.items.map((item) => evaluateItem(item, weeklyAverages, params));
  const total = itemResults.reduce((sum, result) => sum + result.bonus, base);
  return { base, itemResults, total, refundItems: false };
}
