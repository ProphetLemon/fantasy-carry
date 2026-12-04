import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SCORING_PARAMS } from "../../../src/game/scoring/params.ts";
import { ITEM_TIERS, PROPOSED_WEIGHTS, REFERENCE_COACH_WEIGHTS } from "../../../src/calibration/scoring/weights.ts";

describe("DEFAULT_SCORING_PARAMS", () => {
  it("uses exactly the per-role weights the calibration measured", () => {
    assert.deepEqual(DEFAULT_SCORING_PARAMS.roleWeights, PROPOSED_WEIGHTS);
  });

  it("uses the reference coach values per game", () => {
    assert.deepEqual(DEFAULT_SCORING_PARAMS.coach, REFERENCE_COACH_WEIGHTS);
  });

  it("scales the coach weekly sum by 0.4 in LEC and 0.6 in LES", () => {
    assert.deepEqual(DEFAULT_SCORING_PARAMS.coachFactor, { lec: 0.4, les: 0.6 });
  });

  it("uses the calibrated item bonus per tier", () => {
    assert.deepEqual(DEFAULT_SCORING_PARAMS.itemBonus, { green: 3, blue: 5, purple: 9, gold: 25 });
    assert.deepEqual(
      ITEM_TIERS.map((tier) => tier.bonus),
      [DEFAULT_SCORING_PARAMS.itemBonus.green, DEFAULT_SCORING_PARAMS.itemBonus.blue, DEFAULT_SCORING_PARAMS.itemBonus.purple, DEFAULT_SCORING_PARAMS.itemBonus.gold],
    );
  });
});
