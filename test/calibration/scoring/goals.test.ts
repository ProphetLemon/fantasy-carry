import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findThreshold, findTierThresholds, hitRate, hitRateInterval } from "../../../src/calibration/scoring/goals.ts";

// 1..10: P(value >= t) = (11 - t) / 10 for an integer t in 1..10.
const ONE_TO_TEN = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe("hitRate", () => {
  it("measures the share of values at or above the threshold", () => {
    assert.equal(hitRate(ONE_TO_TEN, 7, "atLeast"), 0.4);
    assert.equal(hitRate(ONE_TO_TEN, 1, "atLeast"), 1);
    assert.equal(hitRate(ONE_TO_TEN, 10.5, "atLeast"), 0);
  });

  it("measures the share of values at or below the threshold", () => {
    assert.equal(hitRate(ONE_TO_TEN, 3, "atMost"), 0.3);
    assert.equal(hitRate(ONE_TO_TEN, 0, "atMost"), 0);
  });

  it("counts a value equal to the threshold as a hit in both directions", () => {
    assert.equal(hitRate([5], 5, "atLeast"), 1);
    assert.equal(hitRate([5], 5, "atMost"), 1);
  });

  it("rejects an empty sample", () => {
    assert.throws(() => hitRate([], 1, "atLeast"), /empty sample/);
  });
});

describe("hitRateInterval", () => {
  it("returns the 95% Wilson score interval", () => {
    const { low, high } = hitRateInterval(40, 100);
    assert.ok(Math.abs(low - 0.3094) < 5e-4, `low ${low}`);
    assert.ok(Math.abs(high - 0.4980) < 5e-4, `high ${high}`);
  });

  it("stays inside [0, 1] at the extremes", () => {
    assert.equal(hitRateInterval(0, 20).low, 0);
    assert.equal(hitRateInterval(20, 20).high, 1);
  });

  it("rejects an empty sample and impossible counts", () => {
    assert.throws(() => hitRateInterval(0, 0), /empty sample/);
    assert.throws(() => hitRateInterval(5, 4), /hits/);
  });
});

describe("findThreshold", () => {
  it("finds the grid threshold whose hit rate is closest to the target (at least)", () => {
    assert.deepEqual(findThreshold(ONE_TO_TEN, 0.4, { direction: "atLeast", step: 1 }), { threshold: 7, hitRate: 0.4 });
    assert.deepEqual(findThreshold(ONE_TO_TEN, 0.1, { direction: "atLeast", step: 1 }), { threshold: 10, hitRate: 0.1 });
  });

  it("finds the grid threshold whose hit rate is closest to the target (at most)", () => {
    assert.deepEqual(findThreshold(ONE_TO_TEN, 0.3, { direction: "atMost", step: 1 }), { threshold: 3, hitRate: 0.3 });
  });

  it("only proposes multiples of the step", () => {
    // Candidates 0, 2, 4, 6, 8, 10 give 1, 0.9, 0.7, 0.5, 0.3, 0.1; 7 would be closer but is not on the grid.
    const found = findThreshold(ONE_TO_TEN, 0.25, { direction: "atLeast", step: 2 });
    assert.deepEqual(found, { threshold: 8, hitRate: 0.3 });
  });

  it("breaks ties toward the harder threshold", () => {
    // At least: 4 gives 0.7 and 6 gives 0.5, both 0.1 away from 0.6.
    assert.deepEqual(findThreshold(ONE_TO_TEN, 0.6, { direction: "atLeast", step: 2 }), { threshold: 6, hitRate: 0.5 });
    // atMost candidates 2, 4, 6, 8, 10 give 0.2, 0.4, 0.6, 0.8, 1; 0.5 ties between 4 and 6.
    assert.deepEqual(findThreshold(ONE_TO_TEN, 0.5, { direction: "atMost", step: 2 }), { threshold: 4, hitRate: 0.4 });
  });

  it("supports fractional steps without floating point noise in the threshold", () => {
    // 3 * 0.1 is 0.30000000000000004 in floating point; the candidate must be exactly 0.3 so 0.3 counts as a hit.
    const tenths = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
    assert.deepEqual(findThreshold(tenths, 0.8, { direction: "atLeast", step: 0.1 }), { threshold: 0.3, hitRate: 0.8 });
    assert.deepEqual(findThreshold(tenths, 0.3, { direction: "atMost", step: 0.1 }), { threshold: 0.3, hitRate: 0.3 });
  });

  it("picks the hardest threshold among several with the same hit rate", () => {
    // 6, 7, 8, 9 and 10 all leave only the value 10 above them.
    assert.deepEqual(findThreshold([1, 2, 3, 4, 5, 10], 1 / 6, { direction: "atLeast", step: 1 }), {
      threshold: 10,
      hitRate: 1 / 6,
    });
  });

  it("rejects an empty sample, a bad target and a bad step", () => {
    assert.throws(() => findThreshold([], 0.5, { direction: "atLeast", step: 1 }), /empty sample/);
    assert.throws(() => findThreshold([1], 1.5, { direction: "atLeast", step: 1 }), /target/);
    assert.throws(() => findThreshold([1], 0.5, { direction: "atLeast", step: 0 }), /step/);
  });
});

describe("findTierThresholds", () => {
  it("returns one threshold per target, each strictly harder than the previous", () => {
    const tiers = findTierThresholds(ONE_TO_TEN, [0.6, 0.4, 0.3, 0.1], { direction: "atLeast", step: 1 });
    assert.deepEqual(tiers, [
      { threshold: 5, hitRate: 0.6 },
      { threshold: 7, hitRate: 0.4 },
      { threshold: 8, hitRate: 0.3 },
      { threshold: 10, hitRate: 0.1 },
    ]);
  });

  it("goes down for at-most goals", () => {
    const tiers = findTierThresholds(ONE_TO_TEN, [0.6, 0.4, 0.1], { direction: "atMost", step: 1 });
    assert.deepEqual(tiers.map((tier) => tier?.threshold), [6, 4, 1]);
  });

  it("never repeats a threshold when the data is too coarse: only the closest tier keeps it", () => {
    // Values 0/1/2 with step 1: at-least candidates are 0 (100%), 1 (50%), 2 (10%).
    // Green and blue both land on 1 (tie, the easier tier keeps it); purple and gold both land on 2 (gold is exact).
    const coarse = [0, 0, 0, 0, 0, 1, 1, 1, 1, 2];
    const tiers = findTierThresholds(coarse, [0.6, 0.4, 0.25, 0.1], { direction: "atLeast", step: 1 });
    assert.deepEqual(tiers, [{ threshold: 1, hitRate: 0.5 }, null, null, { threshold: 2, hitRate: 0.1 }]);
  });

  it("drops a tier whose closest threshold misses the target by more than the tolerance", () => {
    // Green lands on 1 (50%, 10 points away from 60%); gold lands on 2 (exactly 10%).
    const coarse = [0, 0, 0, 0, 0, 1, 1, 1, 1, 2];
    const options = { direction: "atLeast", step: 1 } as const;
    assert.deepEqual(findTierThresholds(coarse, [0.6, 0.1], { ...options, tolerance: 0.05 }), [
      null,
      { threshold: 2, hitRate: 0.1 },
    ]);
    // A gap equal to the tolerance is still accepted.
    assert.deepEqual(findTierThresholds(coarse, [0.6, 0.1], { ...options, tolerance: 0.1 }), [
      { threshold: 1, hitRate: 0.5 },
      { threshold: 2, hitRate: 0.1 },
    ]);
  });
});
