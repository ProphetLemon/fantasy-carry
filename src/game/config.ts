/**
 * Game configuration (spec S4): typed defaults, deeply frozen and validated at load.
 *
 * Every number below is either DECIDED by the maintainer (docs/game-design.md ✅) or a
 * calibrated PROPOSAL that can be changed here without touching any logic. The scoring
 * section reuses the scoring engine's parameters (src/game/scoring/params.ts).
 */

import { DEFAULT_SCORING_PARAMS, type ScoringParams } from "./scoring/params.ts";

export const TIERS = ["gray", "green", "blue", "purple", "gold"] as const;
export type Tier = (typeof TIERS)[number];

/** Items have no gray tier. */
export const ITEM_TIERS = ["green", "blue", "purple", "gold"] as const;
export type ItemTier = (typeof ITEM_TIERS)[number];

export interface GameConfig {
  /** Item slots per card tier (coach cards follow the same slots). */
  slotsPerTier: Record<Tier, number>;
  /** Lineup cost of a card (player or coach) by tier. */
  cardCost: Record<Tier, number>;
  /** Lineup cost of an equipped item by item tier. */
  itemCost: Record<ItemTier, number>;
  /** Maximum total cost of cards + equipped items in a lineup. */
  lineupCap: number;
  /** Maximum players from the same real team; the coach card does not count. */
  maxPlayersPerTeam: { regular: number; semifinalsOrLater: number };
  /** Player weights, coach values and factors, item bonuses. */
  scoring: ScoringParams;
}

/** A lineup has five player cards and one coach card. */
const LINEUP_CARD_COUNT = 6;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * Throws an Error listing every problem found: negative or non-finite costs, missing tiers,
 * non-integer slots, a cap below the all-gray lineup cost, invalid same-team limits.
 */
export function validateConfig(config: GameConfig): void {
  const problems: string[] = [];

  const checkNumber = (path: string, value: unknown, integer: boolean) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      problems.push(`${path} is missing or not a number`);
    } else if (value < 0) {
      problems.push(`${path} must not be negative (got ${value})`);
    } else if (integer && !Number.isInteger(value)) {
      problems.push(`${path} must be an integer (got ${value})`);
    }
  };

  for (const tier of TIERS) checkNumber(`slotsPerTier.${tier}`, config.slotsPerTier?.[tier], true);
  for (const tier of TIERS) checkNumber(`cardCost.${tier}`, config.cardCost?.[tier], false);
  for (const tier of ITEM_TIERS) checkNumber(`itemCost.${tier}`, config.itemCost?.[tier], false);
  checkNumber("lineupCap", config.lineupCap, false);

  for (const key of ["regular", "semifinalsOrLater"] as const) {
    const value = config.maxPlayersPerTeam?.[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
      problems.push(`maxPlayersPerTeam.${key} must be an integer >= 1 (got ${String(value)})`);
    }
  }

  for (const tier of ITEM_TIERS) checkNumber(`scoring.itemBonus.${tier}`, config.scoring?.itemBonus?.[tier], false);
  for (const [competition, factor] of Object.entries(config.scoring?.coachFactor ?? {})) {
    if (typeof factor !== "number" || !Number.isFinite(factor) || factor <= 0) {
      problems.push(`scoring.coachFactor.${competition} must be a positive number (got ${String(factor)})`);
    }
  }

  const grayCost = config.cardCost?.gray;
  if (
    typeof grayCost === "number" &&
    typeof config.lineupCap === "number" &&
    config.lineupCap < LINEUP_CARD_COUNT * grayCost
  ) {
    problems.push(
      `lineupCap (${config.lineupCap}) is below the all-gray lineup cost (${LINEUP_CARD_COUNT * grayCost})`,
    );
  }

  if (problems.length > 0) {
    throw new Error(`Invalid game config: ${problems.join("; ")}`);
  }
}

export const defaultConfig: Readonly<GameConfig> = (() => {
  const config: GameConfig = {
    // DECIDED — docs/game-design.md §3: gray 0, green 1, blue 2, purple / gold 3.
    slotsPerTier: { gray: 0, green: 1, blue: 2, purple: 3, gold: 3 },

    // Proposal — see docs/calibration/economy.md; not yet decided by the maintainer.
    cardCost: { gray: 2, green: 3, blue: 5, purple: 8, gold: 12 },

    // Proposal — see docs/calibration/economy.md; not yet decided by the maintainer.
    itemCost: { green: 1, blue: 2, purple: 3, gold: 4 },

    // Proposal — see docs/calibration/economy.md; not yet decided by the maintainer.
    lineupCap: 48,

    // DECIDED — docs/game-design.md §4: at most 2 from the same real team, 3 from semifinals.
    maxPlayersPerTeam: { regular: 2, semifinalsOrLater: 3 },

    // Player weights, coach values and the LEC coach factor: DECIDED for the M2 alpha (2026-12-04),
    // to be recalibrated with early 2027 data. LES factor and item bonuses: proposals.
    // See docs/calibration/scoring-2026.md.
    // Cloned so freezing the config never freezes the scoring module's own defaults.
    scoring: structuredClone(DEFAULT_SCORING_PARAMS),
  };
  validateConfig(config);
  return deepFreeze(config);
})();
