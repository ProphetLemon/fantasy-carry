/**
 * Descriptive statistics for the calibration reports (odd/tasks/calibration.md, S1).
 * Pure functions: no I/O, inputs are never mutated.
 */

export interface Summary {
  n: number;
  mean: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

function assertNotEmpty(values: readonly number[]): void {
  if (values.length === 0) throw new Error("Cannot compute a statistic of an empty sample");
}

export function mean(values: readonly number[]): number {
  assertNotEmpty(values);
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

/** Sample standard deviation (n - 1 denominator); 0 for a single value. */
export function standardDeviation(values: readonly number[]): number {
  assertNotEmpty(values);
  if (values.length === 1) return 0;
  const average = mean(values);
  let squares = 0;
  for (const value of values) squares += (value - average) ** 2;
  return Math.sqrt(squares / (values.length - 1));
}

function percentileOfSorted(sorted: readonly number[], p: number): number {
  const rank = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const low = sorted[lower] as number;
  const high = sorted[upper] as number;
  return low + (rank - lower) * (high - low);
}

/**
 * Percentile with linear interpolation between the two closest ranks (the default of
 * NumPy and of PostgreSQL's percentile_cont). `p` is in [0, 100].
 */
export function percentile(values: readonly number[], p: number): number {
  assertNotEmpty(values);
  if (!(p >= 0 && p <= 100)) throw new Error(`Percentile must be between 0 and 100, got ${p}`);
  return percentileOfSorted([...values].sort((a, b) => a - b), p);
}

/** The per-sample figures every baseline table of the report shows. */
export function summarize(values: readonly number[]): Summary {
  assertNotEmpty(values);
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: sorted.length,
    mean: mean(sorted),
    p25: percentileOfSorted(sorted, 25),
    p50: percentileOfSorted(sorted, 50),
    p75: percentileOfSorted(sorted, 75),
    p90: percentileOfSorted(sorted, 90),
  };
}
