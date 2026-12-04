import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mulberry32 } from "../../../src/calibration/economy/prng.ts";
import {
  addItem,
  applyCard,
  cheapestMaxedLineupCost,
  newCollection,
  openPack,
  rollTier,
  slotsForTier,
  validateCosts,
  type CostModel,
  type PackParams,
} from "../../../src/calibration/economy/model.ts";

const packParams: PackParams = {
  poolSize: 60,
  packSize: 5,
  itemShare: 0.4,
  weights: [50, 25, 15, 7, 3],
  itemCap: 15,
  dupesForTierUp: 3,
};

describe("slotsForTier", () => {
  it("follows the decided table: gray 0, green 1, blue 2, purple 3, gold 3", () => {
    assert.deepEqual([0, 1, 2, 3, 4].map(slotsForTier), [0, 1, 2, 3, 3]);
  });
});

describe("applyCard (tier-up rule)", () => {
  it("a higher-tier pull replaces the owned tier and resets duplicates", () => {
    const c = newCollection(60);
    c.dupes[5] = 2;
    assert.equal(applyCard(c, 5, 2, 3), "new-tier");
    assert.equal(c.tier[5], 2);
    assert.equal(c.dupes[5], 0);
  });

  it("three duplicates of the current tier raise one tier", () => {
    const c = newCollection(60);
    assert.equal(applyCard(c, 0, 0, 3), "duplicate");
    assert.equal(applyCard(c, 0, 0, 3), "duplicate");
    assert.equal(c.tier[0], 0);
    assert.equal(applyCard(c, 0, 0, 3), "tier-up");
    assert.equal(c.tier[0], 1);
    assert.equal(c.dupes[0], 0);
  });

  it("a lower-tier pull than the owned tier is wasted and changes nothing", () => {
    const c = newCollection(60);
    c.tier[3] = 3;
    assert.equal(applyCard(c, 3, 1, 3), "wasted");
    assert.equal(c.tier[3], 3);
    assert.equal(c.dupes[3], 0);
    assert.equal(c.wasted, 1);
  });

  it("gold duplicates never raise the tier past gold", () => {
    const c = newCollection(60);
    c.tier[1] = 4;
    for (let i = 0; i < 6; i++) applyCard(c, 1, 4, 3);
    assert.equal(c.tier[1], 4);
  });
});

describe("addItem (inventory cap)", () => {
  it("adds below the cap", () => {
    const c = newCollection(60);
    assert.equal(addItem(c, 2, 15), null);
    assert.equal(c.items[2], 1);
  });

  it("at the cap, discards the incoming item when it is the lowest tier", () => {
    const c = newCollection(60);
    c.items[2] = 15;
    assert.equal(addItem(c, 1, 15), 1);
    assert.equal(c.items[1], 0);
    assert.equal(c.items[2], 15);
    assert.equal(c.discarded, 1);
  });

  it("at the cap, discards the lowest owned item to keep a better incoming one", () => {
    const c = newCollection(60);
    c.items[1] = 5;
    c.items[2] = 10;
    assert.equal(addItem(c, 4, 15), 1);
    assert.equal(c.items[1], 4);
    assert.equal(c.items[4], 1);
    assert.equal(c.discarded, 1);
  });
});

describe("rollTier and openPack distributions", () => {
  it("item tiers are never gray", () => {
    const rng = mulberry32(5);
    for (let i = 0; i < 5000; i++) assert.ok(rollTier(rng, packParams.weights, true) >= 1);
  });

  it("player tiers follow the rarity weights", () => {
    const rng = mulberry32(6);
    const counts = [0, 0, 0, 0, 0];
    const n = 40000;
    for (let i = 0; i < n; i++) counts[rollTier(rng, packParams.weights, false)]++;
    [0.5, 0.25, 0.15, 0.07, 0.03].forEach((p, t) => assert.ok(Math.abs(counts[t] / n - p) < 0.01, `tier ${t}`));
  });

  it("a pack holds packSize cards and the item share matches the parameter", () => {
    const rng = mulberry32(8);
    const c = newCollection(60);
    let items = 0;
    let players = 0;
    const packs = 4000;
    for (let i = 0; i < packs; i++) {
      const r = openPack(rng, c, packParams);
      assert.equal(r.items + r.players, packParams.packSize);
      items += r.items;
      players += r.players;
    }
    assert.ok(Math.abs(items / (items + players) - 0.4) < 0.02);
  });

  it("the same seed opens identical packs", () => {
    const a = newCollection(60);
    const b = newCollection(60);
    const ra = mulberry32(3);
    const rb = mulberry32(3);
    for (let i = 0; i < 50; i++) {
      openPack(ra, a, packParams);
      openPack(rb, b, packParams);
    }
    assert.deepEqual(a.tier, b.tier);
    assert.deepEqual(a.items, b.items);
  });
});

describe("validateCosts", () => {
  const ok: CostModel = { card: [1, 2, 3, 5, 7], item: [0, 1, 2, 3, 4], cap: 20 };

  it("accepts a coherent cost model", () => {
    assert.deepEqual(validateCosts(ok), []);
  });

  it("rejects a cap that makes the gray-only lineup illegal", () => {
    assert.ok(validateCosts({ ...ok, cap: 5 }).some((e) => e.includes("gray-only")));
  });

  it("rejects a cap that allows a fully maxed lineup", () => {
    const loose = { ...ok, cap: cheapestMaxedLineupCost(ok) };
    assert.ok(validateCosts(loose).some((e) => e.includes("maxed")));
    assert.deepEqual(validateCosts({ ...ok, cap: cheapestMaxedLineupCost(ok) - 1 }), []);
  });

  it("rejects costs that do not grow with the tier", () => {
    assert.ok(validateCosts({ ...ok, card: [1, 2, 2, 5, 7] }).some((e) => e.includes("card costs")));
    assert.ok(validateCosts({ ...ok, item: [0, 2, 1, 3, 4] }).some((e) => e.includes("item costs")));
  });

  it("rejects non-integer or non-positive costs", () => {
    assert.ok(validateCosts({ ...ok, card: [0, 2, 3, 5, 7] }).length > 0);
    assert.ok(validateCosts({ ...ok, item: [0, 1.5, 2, 3, 4] }).length > 0);
  });
});
