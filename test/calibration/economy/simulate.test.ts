import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  defaultCosts,
  defaultParams,
  simulateCohort,
  simulateUser,
  type CohortSpec,
} from "../../../src/calibration/economy/simulate.ts";
import { mulberry32 } from "../../../src/calibration/economy/prng.ts";

const engaged: CohortSpec = { name: "engaged", users: 40, joinWeek: 1, loginProb: 0.9, lineupProb: 1 };
const late: CohortSpec = { name: "late", users: 40, joinWeek: 4, loginProb: 0.9, lineupProb: 1 };

describe("simulateUser", () => {
  it("week 1 reflects the welcome pack: 1 blue + 2 green players and 1 item, all else gray", () => {
    const rec = simulateUser(mulberry32(1), defaultParams(), defaultCosts(), engaged)[0];
    assert.equal(rec.week, 1);
    assert.deepEqual(rec.tierCounts, [57, 2, 1, 0, 0]);
    assert.equal(rec.itemsOwned, 1);
  });

  it("is deterministic for a given generator seed", () => {
    const a = simulateUser(mulberry32(11), defaultParams(), defaultCosts(), engaged);
    const b = simulateUser(mulberry32(11), defaultParams(), defaultCosts(), engaged);
    assert.deepEqual(a, b);
  });

  it("never holds more items than the inventory cap and never equips more than the slots", () => {
    for (let s = 0; s < 30; s++) {
      for (const r of simulateUser(mulberry32(s), defaultParams(), defaultCosts(), engaged)) {
        assert.ok(r.itemsOwned <= 15);
        assert.ok(r.equipped <= r.fieldedSlots);
        assert.ok(r.cost <= defaultCosts().cap);
      }
    }
  });

  it("a user who sets no lineup equips nothing and keeps the items", () => {
    const none: CohortSpec = { ...engaged, lineupProb: 0 };
    const recs = simulateUser(mulberry32(2), defaultParams(), defaultCosts(), none);
    assert.ok(recs.every((r) => !r.lineupSet && r.equipped === 0));
  });

  it("a late joiner has records only from the join week on, with the welcome pack at join", () => {
    const recs = simulateUser(mulberry32(3), defaultParams(), defaultCosts(), late);
    assert.deepEqual(recs.map((r) => r.week), [4, 5, 6, 7]);
    assert.equal(recs[0].tierCounts[2], 1);
    assert.equal(recs[0].tierCounts[1], 2);
  });

  it("catch-up packs make a late joiner start with more cards", () => {
    const p = { ...defaultParams(), catchUpPacksPerMissedWeek: 1 };
    const total = (counts: number[]) => counts[1] + counts[2] + counts[3] + counts[4];
    let withCatchUp = 0;
    let without = 0;
    for (let s = 0; s < 50; s++) {
      withCatchUp += total(simulateUser(mulberry32(s), p, defaultCosts(), late)[0].tierCounts);
      without += total(simulateUser(mulberry32(s), defaultParams(), defaultCosts(), late)[0].tierCounts);
    }
    assert.ok(withCatchUp > without);
  });
});

describe("simulateCohort", () => {
  it("is reproducible with the same seed and differs with another seed", () => {
    const a = simulateCohort(123, defaultParams(), defaultCosts(), engaged);
    const b = simulateCohort(123, defaultParams(), defaultCosts(), engaged);
    const c = simulateCohort(124, defaultParams(), defaultCosts(), engaged);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
    assert.equal(a.length, engaged.users);
  });
});
