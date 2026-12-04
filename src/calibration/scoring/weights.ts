/**
 * The values the calibration report evaluates: the reference scoring (design doc §12) and the proposal.
 * The proposed values are recommendations; the report measures them against the season data and marks
 * every check PASS or FAIL, so a change here (or new data) is verified by re-running the script.
 */
import type { Role } from "./data.ts";
import type { GoalDirection } from "./goals.ts";
import type { CoachWeights, PlayerStat, RoleWeights } from "./points.ts";

const weights = (overrides: Partial<Record<PlayerStat, number>>): RoleWeights => ({
  kills: 5,
  deaths: -3,
  assists: 2,
  cs: 0,
  gold: 0,
  visionScore: 0,
  damageToChampions: 0,
  ...overrides,
});

/** Reference game: kills +5, assists +2, deaths -3 for every role (design doc §12). */
export const REFERENCE_WEIGHTS: Readonly<Record<Role, RoleWeights>> = {
  Top: weights({}),
  Jungle: weights({}),
  Mid: weights({}),
  Bot: weights({}),
  Support: weights({}),
};

/**
 * Proposal: every role keeps the reference kill / death values and gets one role line.
 * Units follow STAT_UNITS: cs per 10, vision per 10, damage per 1000.
 */
export const PROPOSED_WEIGHTS: Readonly<Record<Role, RoleWeights>> = {
  Top: weights({ damageToChampions: 0.5 }),
  Jungle: weights({ visionScore: 0.5 }),
  Mid: weights({ cs: 0.1 }),
  Bot: weights({}),
  Support: weights({ assists: 3 }),
};

/** How the role line reads on a card. */
export const PROPOSED_ROLE_LINES: Readonly<Record<Role, string>> = {
  Top: "+1 per 2,000 damage to champions",
  Jungle: "+1 per 20 vision score",
  Mid: "+1 per 100 CS",
  Bot: "none (the reference values already put Bot on target)",
  Support: "assist +3 instead of +2",
};

/** S2 acceptance: every role mean within this share of the average of the five role means. */
export const ROLE_BALANCE_TOLERANCE = 0.1;

/** Reference coach values (design doc §7 and §12), applied per game. */
export const REFERENCE_COACH_WEIGHTS: CoachWeights = {
  win: 5,
  loss: -5,
  tower: 1,
  dragon: 2,
  riftHerald: 2,
  inhibitor: 2,
  baron: 3,
};

export interface ItemTier {
  name: string;
  /** Target probability of meeting the goal on a player-week (S4). */
  targetRate: number;
  /** Proposed bonus when the goal is met. */
  bonus: number;
}

/** The four item tiers above gray, from the easiest goal to the hardest. */
export const ITEM_TIERS: readonly ItemTier[] = [
  { name: "Green", targetRate: 0.6, bonus: 3 },
  { name: "Blue", targetRate: 0.4, bonus: 5 },
  { name: "Purple", targetRate: 0.25, bonus: 9 },
  { name: "Gold", targetRate: 0.1, bonus: 25 },
];

/**
 * A tier gets no threshold for a stat when the closest readable one misses the target hit rate by more
 * than this (the stat is too coarse for that tier).
 */
export const GOAL_RATE_TOLERANCE = 0.1;

export interface GoalStat<Key extends string> {
  key: Key;
  label: string;
  direction: GoalDirection;
  /** Thresholds are multiples of this step. */
  step: number;
  decimals: number;
}

/** Single-stat player goals, evaluated on the weekly average per game. */
export const PLAYER_GOAL_STATS: readonly GoalStat<PlayerStat>[] = [
  { key: "visionScore", label: "Vision score", direction: "atLeast", step: 1, decimals: 0 },
  { key: "cs", label: "CS", direction: "atLeast", step: 5, decimals: 0 },
  { key: "kills", label: "Kills", direction: "atLeast", step: 0.5, decimals: 1 },
  { key: "assists", label: "Assists", direction: "atLeast", step: 0.5, decimals: 1 },
  { key: "deaths", label: "Deaths", direction: "atMost", step: 0.5, decimals: 1 },
  { key: "damageToChampions", label: "Damage to champions", direction: "atLeast", step: 500, decimals: 0 },
  { key: "gold", label: "Gold", direction: "atLeast", step: 500, decimals: 0 },
];

export type TeamGoalStat = "kills" | "towers" | "dragons" | "barons" | "inhibitors" | "voidGrubs";

/**
 * Coach goals: weekly average of per-game team totals. Only columns that exist in `game_team_stats`
 * (no team gold, no first-objective fields). Rift heralds are left out: at most one per game.
 */
export const COACH_GOAL_STATS: readonly GoalStat<TeamGoalStat>[] = [
  { key: "kills", label: "Team kills", direction: "atLeast", step: 1, decimals: 0 },
  { key: "towers", label: "Towers", direction: "atLeast", step: 0.5, decimals: 1 },
  { key: "dragons", label: "Dragons", direction: "atLeast", step: 0.5, decimals: 1 },
  { key: "barons", label: "Barons", direction: "atLeast", step: 0.5, decimals: 1 },
  { key: "inhibitors", label: "Inhibitors", direction: "atLeast", step: 0.5, decimals: 1 },
  { key: "voidGrubs", label: "Void grubs", direction: "atLeast", step: 0.5, decimals: 1 },
];

/** A player needs this many games in the sample to enter the "best vs median player" comparison. */
export const MIN_GAMES_FOR_SEASON_AVERAGE = 10;
