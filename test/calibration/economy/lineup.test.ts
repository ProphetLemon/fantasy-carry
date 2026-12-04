import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chooseLineup } from "../../../src/calibration/economy/lineup.ts";
import type { CostModel } from "../../../src/calibration/economy/model.ts";

const costs: CostModel = { card: [1, 2, 3, 5, 7], item: [0, 1, 2, 3, 4], cap: 20 };

/** Every role owns only gray cards except the given tiers. */
function present(extra: number[][] = []): boolean[][] {
  return Array.from({ length: 6 }, (_, role) => {
    const row = [true, false, false, false, false];
    for (const t of extra[role] ?? []) row[t] = true;
    return row;
  });
}

describe("chooseLineup", () => {
  it("a gray-only collection fields six gray cards with no items and is legal", () => {
    const l = chooseLineup({ present: present(), items: [0, 3, 0, 0, 0], costs });
    assert.deepEqual(l.cardTiers, [0, 0, 0, 0, 0, 0]);
    assert.equal(l.itemCount, 0);
    assert.equal(l.totalCost, 6);
    assert.ok(l.legal);
  });

  it("equips the best items into the slots of the fielded cards and consumes counts", () => {
    // Role 0 owns a purple card (3 slots); everything else is gray.
    const l = chooseLineup({ present: present([[3]]), items: [0, 1, 1, 1, 1], costs });
    assert.equal(l.cardTiers[0], 3);
    assert.equal(l.itemCount, 3);
    assert.deepEqual(l.equipped, [0, 0, 1, 1, 1]);
    assert.ok(l.totalCost <= costs.cap);
    assert.deepEqual(l.equipped.map((n, t) => n <= [0, 1, 1, 1, 1][t]), [true, true, true, true, true]);
  });

  it("never exceeds the cap even when slots and items are available", () => {
    const tight = { ...costs, cap: 12 };
    const l = chooseLineup({ present: present([[4], [4], [4], [4], [4], [4]]), items: [0, 4, 4, 4, 4], costs: tight });
    assert.ok(l.totalCost <= 12);
    assert.ok(l.legal);
  });

  it("when the cap cannot afford a card it falls back to cheaper tiers of the same role", () => {
    const tight = { ...costs, cap: 8 };
    const l = chooseLineup({ present: present([[1, 2, 4]]), items: [0, 0, 0, 0, 0], costs: tight });
    assert.ok(l.totalCost <= 8);
    // 5 gray (5) leaves 3 for role 0: blue (3) is the best affordable.
    assert.equal(l.cardTiers[0], 2);
  });

  it("is deterministic", () => {
    const input = { present: present([[2, 3], [1], [4]]), items: [0, 2, 2, 2, 2], costs };
    assert.deepEqual(chooseLineup(input), chooseLineup(input));
  });

  it("reports an illegal lineup instead of crashing when no combination fits the cap", () => {
    const l = chooseLineup({ present: present(), items: [0, 0, 0, 0, 0], costs: { ...costs, cap: 3 } });
    assert.equal(l.legal, false);
  });
});
