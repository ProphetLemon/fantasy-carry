/**
 * Item goal calibration (odd/tasks/calibration.md, S4): how often a "stat >= X" / "stat <= X" goal is hit
 * in a sample, and which readable threshold gets closest to a target hit probability.
 * Pure functions: no I/O.
 */

/** `atLeast`: hit when value >= threshold. `atMost`: hit when value <= threshold (e.g. deaths). */
export type GoalDirection = "atLeast" | "atMost";

export interface ThresholdOptions {
  direction: GoalDirection;
  /** Thresholds are multiples of this step, so they read well on a card (e.g. 0.5 kills, 5 CS). */
  step: number;
}

export interface ThresholdResult {
  threshold: number;
  /** Hit rate measured on the sample, in [0, 1]. */
  hitRate: number;
}

/** Differences below this are floating point noise, not a real preference between two thresholds. */
const EPSILON = 1e-12;

function assertNotEmpty(values: readonly number[]): void {
  if (values.length === 0) throw new Error("Cannot measure a hit rate on an empty sample");
}

/** Share of the sample that meets the goal; a value equal to the threshold is a hit. */
export function hitRate(values: readonly number[], threshold: number, direction: GoalDirection): number {
  assertNotEmpty(values);
  let hits = 0;
  for (const value of values) {
    if (direction === "atLeast" ? value >= threshold : value <= threshold) hits += 1;
  }
  return hits / values.length;
}

/**
 * 95% Wilson score interval of a measured hit rate. It assumes independent observations; player-weeks of
 * the same player are correlated, so the real uncertainty is wider than this.
 */
export function hitRateInterval(hits: number, n: number): { low: number; high: number } {
  if (n <= 0) throw new Error("Cannot measure a hit rate on an empty sample");
  if (hits < 0 || hits > n) throw new Error(`hits must be between 0 and n (${n}), got ${hits}`);
  const z = 1.959963984540054;
  const p = hits / n;
  const denominator = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  return { low: hits === 0 ? 0 : Math.max(0, center - half), high: hits === n ? 1 : Math.min(1, center + half) };
}

function decimalsOf(step: number): number {
  const text = String(step);
  if (text.includes("e-")) return Number(text.split("e-")[1]);
  return text.includes(".") ? (text.split(".")[1] as string).length : 0;
}

/**
 * The multiple of `step` whose measured hit rate is closest to `targetRate` (in [0, 1]). Candidates span
 * the sample range. Ties go to the harder threshold, which keeps item bonuses scarce.
 */
export function findThreshold(
  values: readonly number[],
  targetRate: number,
  options: ThresholdOptions,
): ThresholdResult {
  assertNotEmpty(values);
  if (!(targetRate >= 0 && targetRate <= 1)) throw new Error(`target rate must be between 0 and 1, got ${targetRate}`);
  const { direction, step } = options;
  if (!(step > 0) || !Number.isFinite(step)) throw new Error(`step must be a positive number, got ${step}`);

  const decimals = decimalsOf(step);
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);

  let best: ThresholdResult | undefined;
  let bestDistance = Infinity;
  for (let index = first; index <= last; index += 1) {
    // Rounding removes multiplication noise such as 3 * 0.1 = 0.30000000000000004.
    const threshold = Number((index * step).toFixed(decimals));
    const rate = hitRate(values, threshold, direction);
    const distance = Math.abs(rate - targetRate);
    const closer = distance < bestDistance - EPSILON;
    const tied = Math.abs(distance - bestDistance) <= EPSILON;
    // Candidates grow with the index: for "at least" a later candidate is harder, for "at most" an earlier one.
    if (closer || (tied && direction === "atLeast")) {
      best = { threshold, hitRate: rate };
      bestDistance = distance;
    }
  }
  return best as ThresholdResult;
}

export interface TierThresholdOptions extends ThresholdOptions {
  /** Largest accepted |measured hit rate - target|, in [0, 1]. Default: no limit. */
  tolerance?: number;
}

/**
 * One threshold per target hit rate (targets ordered from the easiest tier to the hardest). When the data is
 * too coarse for two tiers to differ, the tier whose target is closest to the measured rate keeps the
 * threshold (ties: the easier tier) and the other gets `null`: there is no distinct goal for it. A tier whose
 * best threshold misses its target by more than `tolerance` also gets `null`.
 */
export function findTierThresholds(
  values: readonly number[],
  targetRates: readonly number[],
  options: TierThresholdOptions,
): (ThresholdResult | null)[] {
  const tolerance = options.tolerance ?? Infinity;
  const found = targetRates.map((target) => findThreshold(values, target, options));
  return found.map((result, tier) => {
    const distance = Math.abs(result.hitRate - (targetRates[tier] as number));
    if (distance > tolerance + EPSILON) return null;
    const beaten = found.some((other, otherTier) => {
      if (otherTier === tier || other.threshold !== result.threshold) return false;
      const otherDistance = Math.abs(other.hitRate - (targetRates[otherTier] as number));
      if (Math.abs(otherDistance - distance) <= EPSILON) return otherTier < tier;
      return otherDistance < distance;
    });
    return beaten ? null : result;
  });
}
