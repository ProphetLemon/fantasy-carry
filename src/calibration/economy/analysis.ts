import type { CostModel } from "./model.ts";
import { simulateCohort, type CohortSpec, type EconomyParams, type UserWeek } from "./simulate.ts";

export function mean(xs: readonly number[]): number {
  return xs.length === 0 ? NaN : xs.reduce((s, v) => s + v, 0) / xs.length;
}

/** Linear-interpolated quantile, q in [0, 1]. */
export function quantile(xs: readonly number[], q: number): number {
  if (xs.length === 0) return NaN;
  const sorted = [...xs].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export const median = (xs: readonly number[]) => quantile(xs, 0.5);

export const COHORTS: readonly CohortSpec[] = [
  { name: "engaged", users: 1000, joinWeek: 1, loginProb: 0.9, lineupProb: 1 },
  { name: "casual", users: 1000, joinWeek: 1, loginProb: 0.5, lineupProb: 0.8 },
  { name: "late-engaged", users: 1000, joinWeek: 4, loginProb: 0.9, lineupProb: 1 },
  { name: "late-casual", users: 1000, joinWeek: 4, loginProb: 0.5, lineupProb: 0.8 },
];

/** Records of one week across a cohort (users that already joined). */
export function weekRecords(cohort: UserWeek[][], week: number): UserWeek[] {
  return cohort.map((u) => u.find((r) => r.week === week)).filter((r): r is UserWeek => r !== undefined);
}

export interface Targets {
  /** Share of user-weeks where owned items fill every slot of the best collection: [min, max]. Too low = items useless. */
  minFillShare: number;
  maxFillShare: number;
  /** Max share of received items lost to the inventory cap. */
  maxDiscardShare: number;
  /** Min late joiner / veteran ratio of median best slots at the end of the split. */
  minLateRatio: number;
  /** Veteran median high-tier cards with items at the end of the split (S6): [min, max]. */
  highWithItems: readonly [number, number];
  /** Max share of user-weeks with a fully maxed lineup. */
  maxMaxedShare: number;
}

export const TARGETS: Targets = {
  minFillShare: 0.05,
  maxFillShare: 0.25,
  maxDiscardShare: 0.05,
  minLateRatio: 0.6,
  highWithItems: [1.5, 2.5],
  maxMaxedShare: 0.001,
};

export interface Evaluation {
  /** Engaged veteran, weeks 2..end: share of user-weeks where items owned >= best slots (> 0). */
  fillShare: number;
  discardShare: number;
  /** Late engaged / engaged veteran median best slots at the last week. */
  lateRatio: number;
  /** Late engaged at week 7 vs engaged veteran at week 4 (same tenure). */
  lateTenureRatio: number;
  casualBestSlotsEnd: number;
  vetBestSlotsEnd: number;
  highWithItemsEnd: number;
  highWithItemsMeanEnd: number;
  maxedShare: number;
  illegalLineups: number;
  cohorts: Record<string, UserWeek[][]>;
}

export function evaluate(seed: number, p: EconomyParams, costs: CostModel, users = 1000, only?: readonly string[]): Evaluation {
  const cohorts: Record<string, UserWeek[][]> = {};
  for (const spec of COHORTS) {
    if (only && !only.includes(spec.name)) continue;
    cohorts[spec.name] = simulateCohort(seed, p, costs, { ...spec, users });
  }
  const end = p.weeks;
  const engaged = cohorts.engaged ?? [];
  const late = cohorts["late-engaged"] ?? [];
  const casual = cohorts.casual ?? [];

  const rows = engaged.flatMap((u) => u.filter((r) => r.week >= 2));
  const fillShare = rows.filter((r) => r.bestSlots > 0 && r.itemsOwned >= r.bestSlots).length / Math.max(1, rows.length);
  const last = engaged.map((u) => u[u.length - 1]);
  const received = last.reduce((s, r) => s + r.itemsReceivedCum, 0);
  const discarded = last.reduce((s, r) => s + r.discardedCum, 0);
  const all = Object.values(cohorts).flatMap((c) => c.flatMap((u) => u));
  const vetEnd = weekRecords(engaged, end);
  const lateEnd = weekRecords(late, end);
  const vetBest = median(vetEnd.map((r) => r.bestSlots));
  return {
    fillShare,
    discardShare: discarded / Math.max(1, received),
    lateRatio: median(lateEnd.map((r) => r.bestSlots)) / vetBest,
    lateTenureRatio: median(lateEnd.map((r) => r.bestSlots)) / median(weekRecords(engaged, 4).map((r) => r.bestSlots)),
    casualBestSlotsEnd: median(weekRecords(casual, end).map((r) => r.bestSlots)),
    vetBestSlotsEnd: vetBest,
    highWithItemsEnd: median(vetEnd.map((r) => r.highWithItems)),
    highWithItemsMeanEnd: mean(vetEnd.map((r) => r.highWithItems)),
    maxedShare: all.filter((r) => r.maxed).length / Math.max(1, all.length),
    illegalLineups: all.filter((r) => !r.legal).length,
    cohorts,
  };
}

export function economyTargetsMet(e: Evaluation, t: Targets = TARGETS) {
  return {
    scarcity: e.fillShare >= t.minFillShare && e.fillShare <= t.maxFillShare,
    discards: e.discardShare <= t.maxDiscardShare,
    lateJoiner: e.lateRatio >= t.minLateRatio,
  };
}
