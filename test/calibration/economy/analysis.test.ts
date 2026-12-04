import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { economyTargetsMet, mean, median, quantile, TARGETS, type Evaluation } from "../../../src/calibration/economy/analysis.ts";
import { pickCosts, pickEconomy, type CostCandidate, type EconomyCandidate } from "../../../src/calibration/economy/search.ts";
import type { CostModel } from "../../../src/calibration/economy/model.ts";

const evalOf = (o: Partial<Evaluation>): Evaluation => ({
  fillShare: 0.15,
  discardShare: 0.01,
  lateRatio: 0.8,
  lateTenureRatio: 1,
  casualBestSlotsEnd: 8,
  vetBestSlotsEnd: 12,
  highWithItemsEnd: 2,
  highWithItemsMeanEnd: 2,
  maxedShare: 0,
  illegalLineups: 0,
  cohorts: {},
  ...o,
});

describe("stats helpers", () => {
  it("computes mean, median and interpolated quantiles", () => {
    assert.equal(mean([1, 2, 3, 4]), 2.5);
    assert.equal(median([5, 1, 3]), 3);
    assert.equal(median([1, 2, 3, 4]), 2.5);
    assert.equal(quantile([0, 10], 0.25), 2.5);
    assert.ok(Number.isNaN(median([])));
  });
});

describe("economyTargetsMet", () => {
  it("flags scarcity outside the [min, max] fill band and low late-joiner ratios", () => {
    assert.deepEqual(economyTargetsMet(evalOf({})), { scarcity: true, discards: true, lateJoiner: true });
    assert.equal(economyTargetsMet(evalOf({ fillShare: 0.6 })).scarcity, false);
    assert.equal(economyTargetsMet(evalOf({ fillShare: 0.01 })).scarcity, false);
    assert.equal(economyTargetsMet(evalOf({ lateRatio: 0.3 })).lateJoiner, false);
    assert.equal(economyTargetsMet(evalOf({ discardShare: 0.2 })).discards, false);
  });
});

describe("pickEconomy", () => {
  const cand = (fill: number, late = 0.8): EconomyCandidate => ({
    packSize: 3,
    itemShare: 0.3,
    weights: [50, 25, 15, 7, 3],
    evaluation: evalOf({ fillShare: fill, lateRatio: late }),
  });

  it("prefers a fully passing candidate closest to the middle of the fill band", () => {
    const best = pickEconomy([cand(0.6), cand(0.2), cand(0.14), cand(0.07)]);
    assert.equal(best?.evaluation.fillShare, 0.14);
  });

  it("falls back to the candidate meeting the most targets", () => {
    const best = pickEconomy([cand(0.6, 0.3), cand(0.6, 0.9)]);
    assert.equal(best?.evaluation.lateRatio, 0.9);
  });

  it("returns undefined for no candidates", () => {
    assert.equal(pickEconomy([]), undefined);
  });
});

describe("pickCosts", () => {
  const costs = (cap: number): CostModel => ({ card: [1, 2, 3, 5, 7], item: [0, 1, 2, 3, 4], cap });
  const cand = (cap: number, mean: number, med: number, maxed = 0): CostCandidate => ({
    costs: costs(cap),
    highWithItemsMedian: med,
    highWithItemsMean: mean,
    maxedShare: maxed,
  });

  it("requires no maxed lineups and a median inside the target, then picks the mean closest to 2", () => {
    const best = pickCosts([cand(20, 2.1, 2, 0.5), cand(30, 2.4, 2), cand(28, 1.9, 2), cand(25, 0.4, 0)], TARGETS);
    assert.equal(best?.costs.cap, 28);
  });

  it("returns undefined when nothing satisfies the targets", () => {
    assert.equal(pickCosts([cand(25, 0.4, 0)], TARGETS), undefined);
  });
});
