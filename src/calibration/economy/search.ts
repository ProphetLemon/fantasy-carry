import {
  TARGETS,
  economyTargetsMet,
  evaluate,
  mean,
  median,
  weekRecords,
  type Evaluation,
  type Targets,
} from "./analysis.ts";
import { cheapestMaxedLineupCost, validateCosts, type CostModel, type RarityWeights } from "./model.ts";
import { simulateCohort, type CohortSpec, type EconomyParams } from "./simulate.ts";

export const PACK_SIZES = [3, 5] as const;
export const ITEM_SHARES = [0.2, 0.35, 0.5] as const;
export const WEIGHT_SETS: readonly RarityWeights[] = [
  [55, 25, 12, 6, 2],
  [45, 28, 16, 8, 3],
  [38, 30, 18, 10, 4],
];

export interface EconomyCandidate {
  packSize: number;
  itemShare: number;
  weights: RarityWeights;
  evaluation: Evaluation;
}

export function sweepEconomy(seed: number, base: EconomyParams, costs: CostModel, users: number): EconomyCandidate[] {
  const out: EconomyCandidate[] = [];
  for (const packSize of PACK_SIZES) {
    for (const itemShare of ITEM_SHARES) {
      for (const weights of WEIGHT_SETS) {
        const e = evaluate(seed, { ...base, packSize, itemShare, weights }, costs, users, ["engaged", "late-engaged"]);
        out.push({ packSize, itemShare, weights, evaluation: { ...e, cohorts: {} } });
      }
    }
  }
  return out;
}

const FILL_MIDDLE = (TARGETS.minFillShare + TARGETS.maxFillShare) / 2;

/** Picks the candidate meeting the most economy targets; ties go to the fill share closest to the band middle. */
export function pickEconomy(cands: readonly EconomyCandidate[], t: Targets = TARGETS): EconomyCandidate | undefined {
  let best: EconomyCandidate | undefined;
  let bestKey: [number, number] | undefined;
  for (const c of cands) {
    const met = Object.values(economyTargetsMet(c.evaluation, t)).filter(Boolean).length;
    const key: [number, number] = [met, -Math.abs(c.evaluation.fillShare - FILL_MIDDLE)];
    if (!bestKey || key[0] > bestKey[0] || (key[0] === bestKey[0] && key[1] > bestKey[1])) {
      best = c;
      bestKey = key;
    }
  }
  return best;
}

export const CARD_COST_SETS: readonly (readonly number[])[] = [
  [1, 2, 3, 5, 7],
  [1, 2, 4, 6, 8],
  [2, 3, 5, 8, 12],
];
export const ITEM_COST_SETS: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4],
  [0, 1, 2, 3, 5],
  [0, 2, 3, 5, 8],
];

export interface CostCandidate {
  costs: CostModel;
  highWithItemsMedian: number;
  highWithItemsMean: number;
  maxedShare: number;
}

const VETERAN: CohortSpec = { name: "engaged", users: 0, joinWeek: 1, loginProb: 0.9, lineupProb: 1 };

export function measureCosts(seed: number, p: EconomyParams, costs: CostModel, users: number): CostCandidate {
  const cohort = simulateCohort(seed, p, costs, { ...VETERAN, users });
  const end = weekRecords(cohort, p.weeks);
  const all = cohort.flat();
  return {
    costs,
    highWithItemsMedian: median(end.map((r) => r.highWithItems)),
    highWithItemsMean: mean(end.map((r) => r.highWithItems)),
    maxedShare: all.filter((r) => r.maxed).length / Math.max(1, all.length),
  };
}

/** Every valid (card costs x item costs x cap) combination, evaluated on the engaged veteran cohort. */
export function searchCosts(seed: number, p: EconomyParams, users: number, capStep = 2): CostCandidate[] {
  const out: CostCandidate[] = [];
  for (const card of CARD_COST_SETS) {
    for (const item of ITEM_COST_SETS) {
      const top = cheapestMaxedLineupCost({ card, item, cap: 0 });
      for (let cap = card[0] * 6; cap < top; cap += capStep) {
        const costs: CostModel = { card, item, cap };
        if (validateCosts(costs).length === 0) out.push(measureCosts(seed, p, costs, users));
      }
    }
  }
  return out;
}

/** Valid, no maxed lineups, median high-tier-with-items inside the target; closest mean to the target centre. */
export function pickCosts(cands: readonly CostCandidate[], t: Targets = TARGETS): CostCandidate | undefined {
  const centre = (t.highWithItems[0] + t.highWithItems[1]) / 2;
  let best: CostCandidate | undefined;
  for (const c of cands) {
    if (c.maxedShare > t.maxMaxedShare) continue;
    if (c.highWithItemsMedian < t.highWithItems[0] || c.highWithItemsMedian > t.highWithItems[1]) continue;
    if (!best || Math.abs(c.highWithItemsMean - centre) < Math.abs(best.highWithItemsMean - centre)) best = c;
  }
  return best;
}
