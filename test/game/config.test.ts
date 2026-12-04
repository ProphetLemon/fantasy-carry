import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  type GameConfig,
  defaultConfig,
  validateConfig,
} from "../../src/game/config.ts";
import { DEFAULT_SCORING_PARAMS } from "../../src/game/scoring/params.ts";

function clone(): GameConfig {
  return structuredClone(defaultConfig) as GameConfig;
}

describe("scoring section (seam with src/game/scoring)", () => {
  it("defaults to the scoring engine's calibrated parameters without freezing them", () => {
    assert.deepEqual(defaultConfig.scoring, DEFAULT_SCORING_PARAMS);
    assert.notEqual(defaultConfig.scoring, DEFAULT_SCORING_PARAMS);
    assert.equal(Object.isFrozen(DEFAULT_SCORING_PARAMS), false);
  });

  it("rejects a negative item bonus and a non-positive coach factor", () => {
    const config = clone();
    (config.scoring.itemBonus as Record<string, number>).gold = -1;
    (config.scoring.coachFactor as Record<string, number>).lec = 0;
    assert.throws(
      () => validateConfig(config),
      (error: Error) =>
        error.message.includes("scoring.itemBonus.gold") && error.message.includes("scoring.coachFactor.lec"),
    );
  });
});

describe("defaultConfig", () => {
  it("holds the decided slots per tier", () => {
    assert.deepEqual(defaultConfig.slotsPerTier, {
      gray: 0,
      green: 1,
      blue: 2,
      purple: 3,
      gold: 3,
    });
  });

  it("holds the calibrated cost proposals", () => {
    assert.deepEqual(defaultConfig.cardCost, {
      gray: 2,
      green: 3,
      blue: 5,
      purple: 8,
      gold: 12,
    });
    assert.deepEqual(defaultConfig.itemCost, {
      green: 1,
      blue: 2,
      purple: 3,
      gold: 4,
    });
    assert.equal(defaultConfig.lineupCap, 48);
  });

  it("holds the decided same-team limits", () => {
    assert.equal(defaultConfig.maxPlayersPerTeam.regular, 2);
    assert.equal(defaultConfig.maxPlayersPerTeam.semifinalsOrLater, 3);
  });

  it("is valid and deeply frozen", () => {
    assert.doesNotThrow(() => validateConfig(defaultConfig));
    assert.ok(Object.isFrozen(defaultConfig));
    assert.ok(Object.isFrozen(defaultConfig.slotsPerTier));
    assert.ok(Object.isFrozen(defaultConfig.cardCost));
    assert.ok(Object.isFrozen(defaultConfig.itemCost));
    assert.ok(Object.isFrozen(defaultConfig.maxPlayersPerTeam));
  });
});

describe("validateConfig", () => {
  it("accepts a copy of the defaults", () => {
    assert.doesNotThrow(() => validateConfig(clone()));
  });

  it("rejects a negative card cost", () => {
    const c = clone();
    c.cardCost.blue = -1;
    assert.throws(() => validateConfig(c), /cardCost\.blue/);
  });

  it("rejects a negative item cost", () => {
    const c = clone();
    c.itemCost.gold = -4;
    assert.throws(() => validateConfig(c), /itemCost\.gold/);
  });

  it("rejects a missing tier in slots", () => {
    const c = clone() as unknown as { slotsPerTier: Record<string, number> };
    delete c.slotsPerTier.purple;
    assert.throws(() => validateConfig(c as unknown as GameConfig), /slotsPerTier\.purple/);
  });

  it("rejects a missing tier in card costs and item costs", () => {
    const c = clone() as unknown as {
      cardCost: Record<string, number>;
      itemCost: Record<string, number>;
    };
    delete c.cardCost.gold;
    delete c.itemCost.green;
    assert.throws(() => validateConfig(c as unknown as GameConfig), (err: Error) => {
      assert.match(err.message, /cardCost\.gold/);
      assert.match(err.message, /itemCost\.green/);
      return true;
    });
  });

  it("rejects non-integer or negative slots", () => {
    const c = clone();
    c.slotsPerTier.green = 1.5;
    assert.throws(() => validateConfig(c), /slotsPerTier\.green/);
    const d = clone();
    d.slotsPerTier.blue = -1;
    assert.throws(() => validateConfig(d), /slotsPerTier\.blue/);
  });

  it("rejects a cap below the all-gray lineup cost (6 x gray cost)", () => {
    const c = clone();
    c.lineupCap = 6 * c.cardCost.gray - 1;
    assert.throws(() => validateConfig(c), /lineupCap/);
  });

  it("accepts a cap exactly at the all-gray lineup cost", () => {
    const c = clone();
    c.lineupCap = 6 * c.cardCost.gray;
    assert.doesNotThrow(() => validateConfig(c));
  });

  it("rejects an invalid same-team limit", () => {
    const c = clone();
    c.maxPlayersPerTeam.regular = 0;
    assert.throws(() => validateConfig(c), /maxPlayersPerTeam\.regular/);
  });

  it("reports every problem together", () => {
    const c = clone();
    c.cardCost.gray = -1;
    c.itemCost.green = -1;
    assert.throws(() => validateConfig(c), (err: Error) => {
      assert.match(err.message, /cardCost\.gray/);
      assert.match(err.message, /itemCost\.green/);
      return true;
    });
  });
});
