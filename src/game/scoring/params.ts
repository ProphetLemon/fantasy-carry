/**
 * Scoring parameters of the game engine (odd/tasks/game-core.md, S3 and S4).
 *
 * Player weights, coach values and the LEC coach factor: DECIDED by the maintainer for the M2 alpha
 * (2026-12-04), to be recalibrated with early 2027 data. LES coach factor and item bonuses: proposals.
 * Source: docs/calibration/scoring-2026.md.
 *
 * Player weights reuse the calibration shape (`RoleWeights`, points per `STAT_UNITS` of each stat) so the
 * game scores exactly what the calibration measured: role lines are fractional, e.g. Top gets +0.5 per
 * 1,000 damage to champions (= +1 per 2,000), never a floor of whole 2,000 blocks.
 */
import type { CoachWeights, RoleWeights } from "../../calibration/scoring/points.ts";
import type { Role } from "../../esports/types.ts";

import type { ItemTier } from "../config.ts";

/** Item tiers that can be equipped (gray cards have no item slots); single source: src/game/config.ts. */
export type { ItemTier };

export interface ScoringParams {
  /** Points per `STAT_UNITS` of each stat (cs per 10, vision per 10, gold and damage per 1,000). */
  roleWeights: Readonly<Record<Role, RoleWeights>>;
  /** Coach / team card points per game. */
  coach: Readonly<CoachWeights>;
  /** Multiplier of the coach weekly sum, keyed by competition slug. */
  coachFactor: Readonly<Record<string, number>>;
  /** Bonus when an item goal is met. */
  itemBonus: Readonly<Record<ItemTier, number>>;
}

const roleWeights = (overrides: Partial<RoleWeights>): RoleWeights => ({
  kills: 5,
  deaths: -3,
  assists: 2,
  cs: 0,
  gold: 0,
  visionScore: 0,
  damageToChampions: 0,
  ...overrides,
});

/** Calibrated defaults (docs/calibration/scoring-2026.md); see the header for what is decided. */
export const DEFAULT_SCORING_PARAMS: ScoringParams = {
  roleWeights: {
    // +1 per 2,000 damage to champions.
    Top: roleWeights({ damageToChampions: 0.5 }),
    // +1 per 20 vision score.
    Jungle: roleWeights({ visionScore: 0.5 }),
    // +1 per 100 CS.
    Mid: roleWeights({ cs: 0.1 }),
    // No role line.
    Bot: roleWeights({}),
    // Assist +3 instead of +2.
    Support: roleWeights({ assists: 3 }),
  },
  coach: { win: 5, loss: -5, tower: 1, dragon: 2, riftHerald: 2, inhibitor: 2, baron: 3 },
  coachFactor: { lec: 0.4, les: 0.6 },
  itemBonus: { green: 3, blue: 5, purple: 9, gold: 25 },
};
