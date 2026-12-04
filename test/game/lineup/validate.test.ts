import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { defaultConfig, type GameConfig, type ItemTier, type Tier } from "../../../src/game/config.ts";
import {
  type CoachCard,
  type Item,
  type Lineup,
  type LineupContext,
  type PlayerCard,
  type Violation,
  lineupCost,
  validateLineup,
} from "../../../src/game/lineup/index.ts";
import type { Role } from "../../../src/esports/types.ts";

const ROLES: Role[] = ["Top", "Jungle", "Mid", "Bot", "Support"];

function card(role: Role, teamId: number, tier: Tier = "gray", playerId?: number): PlayerCard {
  return { playerId: playerId ?? teamId * 10 + ROLES.indexOf(role), teamId, rosterRole: role, tier };
}

let itemSeq = 0;
function item(tier: ItemTier = "green", value = 100, stat = "vision_score"): Item {
  return { id: `item-${itemSeq++}`, tier, goal: { stat, op: ">=", value } };
}

/** Valid lineup: five different teams (1..5), all gray, plus gray coach of team 6. */
function baseLineup(): Lineup {
  return {
    slots: {
      Top: { card: card("Top", 1), items: [] },
      Jungle: { card: card("Jungle", 2), items: [] },
      Mid: { card: card("Mid", 3), items: [] },
      Bot: { card: card("Bot", 4), items: [] },
      Support: { card: card("Support", 5), items: [] },
    },
    coach: { card: { teamId: 6, tier: "gray" }, items: [] },
  };
}

const ctx: LineupContext = {
  teamsPlayingThisWeek: new Set([1, 2, 3, 4, 5, 6, 7, 8]),
  stage: "regular",
};

function codes(result: ReturnType<typeof validateLineup>): string[] {
  return result.ok ? [] : result.violations.map((v) => v.code);
}

function violations(result: ReturnType<typeof validateLineup>): Violation[] {
  assert.equal(result.ok, false);
  return result.ok ? [] : result.violations;
}

describe("validateLineup — valid", () => {
  it("accepts a complete valid lineup", () => {
    assert.deepEqual(validateLineup(baseLineup(), ctx, defaultConfig), { ok: true });
  });
});

describe("validateLineup — MISSING_ROLE / MISSING_COACH", () => {
  it("reports each missing role with its slot", () => {
    const l = baseLineup();
    delete l.slots.Jungle;
    delete l.slots.Support;
    const v = violations(validateLineup(l, ctx, defaultConfig));
    assert.deepEqual(
      v.map((x) => [x.code, x.slot]),
      [
        ["MISSING_ROLE", "Jungle"],
        ["MISSING_ROLE", "Support"],
      ],
    );
    assert.equal(typeof v[0].message, "string");
  });

  it("reports a missing coach", () => {
    const l = baseLineup();
    delete l.coach;
    assert.deepEqual(codes(validateLineup(l, ctx, defaultConfig)), ["MISSING_COACH"]);
  });

  it("reports an entirely empty lineup", () => {
    const result = validateLineup({ slots: {} }, ctx, defaultConfig);
    assert.deepEqual(codes(result), [
      "MISSING_ROLE",
      "MISSING_ROLE",
      "MISSING_ROLE",
      "MISSING_ROLE",
      "MISSING_ROLE",
      "MISSING_COACH",
    ]);
  });
});

describe("validateLineup — ROLE_MISMATCH", () => {
  it("rejects a card whose roster role differs from the slot", () => {
    const l = baseLineup();
    l.slots.Mid = { card: card("Top", 3, "gray", 999), items: [] };
    const v = violations(validateLineup(l, ctx, defaultConfig));
    assert.deepEqual(
      v.map((x) => [x.code, x.slot]),
      [["ROLE_MISMATCH", "Mid"]],
    );
  });
});

describe("validateLineup — DUPLICATE_PLAYER", () => {
  it("rejects the same player in two slots", () => {
    const l = baseLineup();
    // Same playerId in Top and Mid (role mismatch is also reported for Mid).
    l.slots.Mid = { card: { ...card("Mid", 3), playerId: l.slots.Top!.card.playerId }, items: [] };
    const v = violations(validateLineup(l, ctx, defaultConfig));
    assert.deepEqual(
      v.map((x) => [x.code, x.slot]),
      [["DUPLICATE_PLAYER", "Mid"]],
    );
  });
});

describe("validateLineup — TOO_MANY_FROM_TEAM", () => {
  function twoFromTeam1(): Lineup {
    const l = baseLineup();
    l.slots.Jungle = { card: card("Jungle", 1), items: [] };
    return l;
  }

  it("exactly 2 from the same team passes", () => {
    assert.deepEqual(validateLineup(twoFromTeam1(), ctx, defaultConfig), { ok: true });
  });

  it("3 from the same team fails in the regular stage", () => {
    const l = twoFromTeam1();
    l.slots.Mid = { card: card("Mid", 1), items: [] };
    const result = validateLineup(l, ctx, defaultConfig);
    assert.deepEqual(codes(result), ["TOO_MANY_FROM_TEAM"]);
  });

  it("3 from the same team passes from semifinals onward", () => {
    const l = twoFromTeam1();
    l.slots.Mid = { card: card("Mid", 1), items: [] };
    const result = validateLineup(l, { ...ctx, stage: "semifinals_or_later" }, defaultConfig);
    assert.deepEqual(result, { ok: true });
  });

  it("4 from the same team fails even from semifinals onward", () => {
    const l = twoFromTeam1();
    l.slots.Mid = { card: card("Mid", 1), items: [] };
    l.slots.Bot = { card: card("Bot", 1), items: [] };
    const result = validateLineup(l, { ...ctx, stage: "semifinals_or_later" }, defaultConfig);
    assert.deepEqual(codes(result), ["TOO_MANY_FROM_TEAM"]);
  });

  it("the coach does not count toward the team limit", () => {
    const l = twoFromTeam1();
    l.coach = { card: { teamId: 1, tier: "gray" }, items: [] };
    assert.deepEqual(validateLineup(l, ctx, defaultConfig), { ok: true });
  });
});

describe("validateLineup — TEAM_NOT_PLAYING", () => {
  it("rejects a player whose team does not play this week", () => {
    const l = baseLineup();
    const c = { ...ctx, teamsPlayingThisWeek: new Set([1, 2, 4, 5, 6]) };
    const v = violations(validateLineup(l, c, defaultConfig));
    assert.deepEqual(
      v.map((x) => [x.code, x.slot]),
      [["TEAM_NOT_PLAYING", "Mid"]],
    );
  });

  it("rejects a coach whose team does not play this week", () => {
    const l = baseLineup();
    const c = { ...ctx, teamsPlayingThisWeek: new Set([1, 2, 3, 4, 5]) };
    const v = violations(validateLineup(l, c, defaultConfig));
    assert.deepEqual(
      v.map((x) => [x.code, x.slot]),
      [["TEAM_NOT_PLAYING", "Coach"]],
    );
  });
});

describe("validateLineup — items per tier", () => {
  it("a gray card with 1 item fails", () => {
    const l = baseLineup();
    l.slots.Top!.items = [item("green")];
    const v = violations(validateLineup(l, ctx, defaultConfig));
    assert.deepEqual(
      v.map((x) => [x.code, x.slot]),
      [["TOO_MANY_ITEMS", "Top"]],
    );
  });

  it("each tier accepts exactly its slots and rejects one more", () => {
    const cases: Array<[Tier, number]> = [
      ["green", 1],
      ["blue", 2],
      ["purple", 3],
      ["gold", 3],
    ];
    // Generous cap so only the item count is under test.
    const config: GameConfig = { ...defaultConfig, lineupCap: 1000 };
    for (const [tier, slots] of cases) {
      const ok = baseLineup();
      ok.slots.Top = {
        card: card("Top", 1, tier),
        items: Array.from({ length: slots }, (_, i) => item("green", i)),
      };
      assert.deepEqual(validateLineup(ok, ctx, config), { ok: true }, `${tier} x${slots}`);

      const over = baseLineup();
      over.slots.Top = {
        card: card("Top", 1, tier),
        items: Array.from({ length: slots + 1 }, (_, i) => item("green", i)),
      };
      const v = violations(validateLineup(over, ctx, config));
      assert.deepEqual(
        v.map((x) => [x.code, x.slot]),
        [["TOO_MANY_ITEMS", "Top"]],
        `${tier} x${slots + 1}`,
      );
    }
  });

  it("applies the same slots to the coach card", () => {
    const config: GameConfig = { ...defaultConfig, lineupCap: 1000 };
    const l = baseLineup();
    l.coach = { card: { teamId: 6, tier: "blue" }, items: [item("green", 1), item("green", 2)] };
    assert.deepEqual(validateLineup(l, ctx, config), { ok: true });
    l.coach.items.push(item("green", 3));
    const v = violations(validateLineup(l, ctx, config));
    assert.deepEqual(
      v.map((x) => [x.code, x.slot]),
      [["TOO_MANY_ITEMS", "Coach"]],
    );
  });
});

describe("validateLineup — DUPLICATE_ITEM_ON_CARD", () => {
  it("rejects two identical items (same tier and goal) on one card", () => {
    const config: GameConfig = { ...defaultConfig, lineupCap: 1000 };
    const l = baseLineup();
    l.slots.Support = {
      card: card("Support", 5, "blue"),
      items: [item("green", 100), item("green", 100)],
    };
    const v = violations(validateLineup(l, ctx, config));
    assert.deepEqual(
      v.map((x) => [x.code, x.slot]),
      [["DUPLICATE_ITEM_ON_CARD", "Support"]],
    );
  });

  it("accepts items that differ in tier, stat, op or value", () => {
    const config: GameConfig = { ...defaultConfig, lineupCap: 1000 };
    const l = baseLineup();
    const a = item("green", 100);
    const variants: Item[] = [
      { ...a, id: "b", tier: "blue" },
      { ...a, id: "c", goal: { ...a.goal, value: 101 } },
      { ...a, id: "d", goal: { ...a.goal, op: "<=" } },
      { ...a, id: "e", goal: { ...a.goal, stat: "kills" } },
    ];
    for (const other of variants) {
      l.slots.Support = { card: card("Support", 5, "blue"), items: [a, other] };
      assert.deepEqual(validateLineup(l, ctx, config), { ok: true }, other.id);
    }
  });

  it("allows the same item on different cards", () => {
    const config: GameConfig = { ...defaultConfig, lineupCap: 1000 };
    const l = baseLineup();
    l.slots.Top = { card: card("Top", 1, "green"), items: [item("green", 100)] };
    l.slots.Mid = { card: card("Mid", 3, "green"), items: [item("green", 100)] };
    assert.deepEqual(validateLineup(l, ctx, config), { ok: true });
  });
});

describe("lineupCost / OVER_COST_CAP", () => {
  it("costs cards (including the coach) plus equipped items", () => {
    const l = baseLineup();
    // 5 players + coach, all gray: 6 * 2
    assert.equal(lineupCost(l, defaultConfig), 12);
    l.slots.Top = { card: card("Top", 1, "blue"), items: [item("green", 1), item("gold", 2)] };
    // blue 5 replaces gray 2 (+3), items 1 + 4
    assert.equal(lineupCost(l, defaultConfig), 12 + 3 + 5);
    l.coach = { card: { teamId: 6, tier: "gold" }, items: [item("purple", 3)] };
    // coach gold 12 replaces gray 2 (+10), item 3
    assert.equal(lineupCost(l, defaultConfig), 12 + 3 + 5 + 10 + 3);
  });

  it("counts only the present cards of an incomplete lineup", () => {
    assert.equal(lineupCost({ slots: {} }, defaultConfig), 0);
  });

  it("a lineup exactly at the cap passes and one over fails", () => {
    const config: GameConfig = { ...defaultConfig, lineupCap: 13 };
    const atCap = baseLineup();
    atCap.slots.Top = { card: card("Top", 1, "green"), items: [] }; // 12 + 1 = 13
    assert.equal(lineupCost(atCap, config), 13);
    assert.deepEqual(validateLineup(atCap, ctx, config), { ok: true });

    const over = baseLineup();
    over.slots.Top = { card: card("Top", 1, "green"), items: [] };
    over.slots.Jungle = { card: card("Jungle", 2, "green"), items: [] }; // 14
    assert.equal(lineupCost(over, config), 14);
    assert.deepEqual(codes(validateLineup(over, ctx, config)), ["OVER_COST_CAP"]);
  });

  it("includes equipped item costs in the cap check", () => {
    const config: GameConfig = { ...defaultConfig, lineupCap: 48 };
    const l = baseLineup();
    // gold x2 = 24, gold coach 12 -> 36 + 3 gray = 42; add 3 gold items (3 slots) on one card
    l.slots.Top = { card: card("Top", 1, "gold"), items: [item("gold", 1), item("gold", 2), item("gold", 3)] }; // 12+12
    l.slots.Jungle = { card: card("Jungle", 2, "gold"), items: [] }; // 12
    l.coach = { card: { teamId: 6, tier: "gray" }, items: [] }; // 2
    // 12+12 + 12 + 2 (coach) + 3 gray (Mid, Bot, Support) * 2 = 44 -> under cap
    assert.equal(lineupCost(l, config), 44);
    assert.deepEqual(validateLineup(l, ctx, config), { ok: true });
    l.slots.Mid = { card: card("Mid", 3, "green"), items: [item("blue", 1)] }; // +1 +2 = 47
    assert.equal(lineupCost(l, config), 47);
    assert.deepEqual(validateLineup(l, ctx, config), { ok: true });
    l.slots.Bot = { card: card("Bot", 4, "green"), items: [] }; // +1 = 48 (at cap)
    assert.equal(lineupCost(l, config), 48);
    assert.deepEqual(validateLineup(l, ctx, config), { ok: true });
    l.slots.Support = { card: card("Support", 5, "green"), items: [] }; // 49 over
    assert.equal(lineupCost(l, config), 49);
    assert.deepEqual(codes(validateLineup(l, ctx, config)), ["OVER_COST_CAP"]);
  });
});

describe("validateLineup — multiple violations", () => {
  it("reports every violation together, not just the first", () => {
    const l = baseLineup();
    delete l.coach;
    l.slots.Top = { card: card("Top", 1, "gray"), items: [item("green")] }; // TOO_MANY_ITEMS
    l.slots.Jungle = { card: card("Jungle", 1), items: [] };
    l.slots.Mid = { card: card("Mid", 1), items: [] }; // 3 from team 1
    l.slots.Bot = { card: card("Support", 4, "gray", 777), items: [] }; // ROLE_MISMATCH
    const c = { ...ctx, teamsPlayingThisWeek: new Set([1, 2, 3, 5]) }; // team 4 not playing
    const found = new Set(codes(validateLineup(l, c, defaultConfig)));
    assert.deepEqual(
      [...found].sort(),
      ["MISSING_COACH", "ROLE_MISMATCH", "TEAM_NOT_PLAYING", "TOO_MANY_FROM_TEAM", "TOO_MANY_ITEMS"].sort(),
    );
  });

  it("does not mutate its inputs", () => {
    const l = baseLineup();
    const snapshot = structuredClone(l);
    validateLineup(l, ctx, defaultConfig);
    assert.deepEqual(l, snapshot);
  });
});

// Type-level sanity: CoachCard is exported.
const _coach: CoachCard = { teamId: 1, tier: "gray" };
void _coach;
