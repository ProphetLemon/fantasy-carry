import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mean, percentile, standardDeviation, summarize } from "../../../src/calibration/scoring/stats.ts";

const near = (actual: number, expected: number): void => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);
};

describe("mean", () => {
  it("averages the values", () => {
    assert.equal(mean([1, 2, 3, 6]), 3);
  });

  it("rejects an empty sample", () => {
    assert.throws(() => mean([]), /empty sample/);
  });
});

describe("percentile", () => {
  it("interpolates linearly between the two closest ranks", () => {
    const values = [10, 20, 30, 40];
    assert.equal(percentile(values, 0), 10);
    assert.equal(percentile(values, 25), 17.5);
    assert.equal(percentile(values, 50), 25);
    assert.equal(percentile(values, 75), 32.5);
    assert.equal(percentile(values, 100), 40);
  });

  it("returns an exact rank without interpolating", () => {
    assert.equal(percentile([1, 2, 3, 4, 5], 50), 3);
    near(percentile([1, 2, 3, 4, 5], 90), 4.6);
  });

  it("does not depend on the input order and does not mutate it", () => {
    const values = [40, 10, 30, 20];
    assert.equal(percentile(values, 50), 25);
    assert.deepEqual(values, [40, 10, 30, 20]);
  });

  it("returns the only value of a single-element sample", () => {
    assert.equal(percentile([7], 90), 7);
  });

  it("rejects an empty sample and an out-of-range percentile", () => {
    assert.throws(() => percentile([], 50), /empty sample/);
    assert.throws(() => percentile([1], -1), /between 0 and 100/);
    assert.throws(() => percentile([1], 101), /between 0 and 100/);
    assert.throws(() => percentile([1], Number.NaN), /between 0 and 100/);
  });
});

describe("standardDeviation", () => {
  it("computes the sample standard deviation (n - 1)", () => {
    near(standardDeviation([2, 4, 4, 4, 5, 5, 7, 9]), Math.sqrt(32 / 7));
  });

  it("is 0 for a single value", () => {
    assert.equal(standardDeviation([5]), 0);
  });

  it("rejects an empty sample", () => {
    assert.throws(() => standardDeviation([]), /empty sample/);
  });
});

describe("summarize", () => {
  it("returns n, mean and the report percentiles", () => {
    const summary = summarize([10, 20, 30, 40]);
    assert.deepEqual(Object.keys(summary), ["n", "mean", "p25", "p50", "p75", "p90"]);
    assert.equal(summary.n, 4);
    near(summary.mean, 25);
    near(summary.p25, 17.5);
    near(summary.p50, 25);
    near(summary.p75, 32.5);
    near(summary.p90, 37);
  });
});
