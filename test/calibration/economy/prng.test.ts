import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { deriveSeed, mulberry32, weightedIndex } from "../../../src/calibration/economy/prng.ts";

describe("mulberry32", () => {
  it("produces the same sequence for the same seed", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 100; i++) assert.equal(a(), b());
  });

  it("produces different sequences for different seeds", () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    const same = Array.from({ length: 20 }, () => a() === b()).filter(Boolean).length;
    assert.ok(same < 20);
  });

  it("stays inside [0, 1) with a mean near 0.5", () => {
    const rng = mulberry32(7);
    let sum = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const v = rng();
      assert.ok(v >= 0 && v < 1);
      sum += v;
    }
    assert.ok(Math.abs(sum / n - 0.5) < 0.01);
  });
});

describe("deriveSeed", () => {
  it("is deterministic and depends on every part", () => {
    assert.equal(deriveSeed(1, 2, 3), deriveSeed(1, 2, 3));
    assert.notEqual(deriveSeed(1, 2, 3), deriveSeed(1, 3, 2));
    assert.notEqual(deriveSeed(1, 2, 3), deriveSeed(2, 2, 3));
  });
});

describe("weightedIndex", () => {
  it("follows the weights and never picks a zero weight", () => {
    const rng = mulberry32(99);
    const weights = [0, 1, 3, 0, 6];
    const counts = [0, 0, 0, 0, 0];
    const n = 20000;
    for (let i = 0; i < n; i++) counts[weightedIndex(rng, weights)]++;
    assert.equal(counts[0], 0);
    assert.equal(counts[3], 0);
    assert.ok(Math.abs(counts[1] / n - 0.1) < 0.01);
    assert.ok(Math.abs(counts[2] / n - 0.3) < 0.015);
    assert.ok(Math.abs(counts[4] / n - 0.6) < 0.015);
  });
});
