import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SCORING_PARAMS } from "../../../src/game/scoring/params.ts";
import {
  coachWeeklyScore,
  evaluateItem,
  playerGamePoints,
  playerWeeklyAverages,
  playerWeeklyScore,
  scoreCard,
  teamWeeklyAverages,
  type ScoringItem,
  type TeamGameStats,
} from "../../../src/game/scoring/score.ts";
import { playerPoints, type PlayerStatLine } from "../../../src/calibration/scoring/points.ts";
import { PROPOSED_WEIGHTS } from "../../../src/calibration/scoring/weights.ts";
import type { Role } from "../../../src/esports/types.ts";

const params = DEFAULT_SCORING_PARAMS;
const ROLES: readonly Role[] = ["Top", "Jungle", "Mid", "Bot", "Support"];

function assertClose(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);
}

function line(overrides: Partial<PlayerStatLine> = {}): PlayerStatLine {
  return { kills: 0, deaths: 0, assists: 0, cs: 0, gold: 0, visionScore: 0, damageToChampions: 0, ...overrides };
}

const sample = line({ kills: 3, deaths: 2, assists: 5, cs: 300, gold: 14000, visionScore: 30, damageToChampions: 21000 });

// Bot points: game 1 = 10 - 12 + 12 = 10, game 2 = 25 - 6 + 8 = 27.
const week = [
  line({ kills: 2, deaths: 4, assists: 6, cs: 280, gold: 12000, visionScore: 20, damageToChampions: 15000 }),
  line({ kills: 5, deaths: 2, assists: 4, cs: 320, gold: 15000, visionScore: 30, damageToChampions: 25000 }),
];

// Coach points: game 1 = 5 + 9 + 4 + 2 + 4 + 3 = 27, game 2 = -5 + 4 + 2 = 1.
const teamWeek: TeamGameStats[] = [
  { won: true, kills: 20, towers: 9, dragons: 2, riftHeralds: 1, inhibitors: 2, barons: 1, voidGrubs: 6 },
  { won: false, kills: 8, towers: 4, dragons: 1, riftHeralds: 0, inhibitors: 0, barons: 0, voidGrubs: 0 },
];

function item(tier: ScoringItem["tier"], stat: string, op: ">=" | "<=", value: number): ScoringItem {
  return { tier, goal: { stat, op, value } };
}

describe("playerGamePoints", () => {
  it("applies kill +5, assist +2, death -3 plus the Top line, fractional per 2,000 damage (not floored)", () => {
    assertClose(playerGamePoints(sample, "Top", params), 15 - 6 + 10 + 10.5);
  });

  it("adds +1 per 20 vision score for Jungle", () => {
    assertClose(playerGamePoints(sample, "Jungle", params), 19 + 1.5);
  });

  it("adds +1 per 100 CS for Mid", () => {
    assertClose(playerGamePoints(sample, "Mid", params), 19 + 3);
  });

  it("gives Bot no role line: cs, gold, vision and damage add nothing", () => {
    assertClose(playerGamePoints(sample, "Bot", params), 19);
    assertClose(playerGamePoints(line({ kills: 3, deaths: 2, assists: 5 }), "Bot", params), 19);
  });

  it("gives Support +3 per assist instead of +2", () => {
    assertClose(playerGamePoints(sample, "Support", params), 15 - 6 + 15);
  });

  it("equals the calibration's points function for the same inputs", () => {
    const lines = [sample, ...week, line(), line({ kills: 11, deaths: 0, assists: 17, cs: 412, gold: 19876, visionScore: 133, damageToChampions: 40321 })];
    for (const role of ROLES) {
      for (const stats of lines) {
        assert.equal(playerGamePoints(stats, role, params), playerPoints(stats, PROPOSED_WEIGHTS[role]), `${role}`);
      }
    }
  });
});

describe("playerWeeklyScore", () => {
  it("is the average per game played, not the sum", () => {
    const result = playerWeeklyScore(week, "Bot", params);
    assert.equal(result.gamesPlayed, 2);
    assertClose(result.average, 18.5);
  });

  it("is 0 with 0 games played when the player did not play", () => {
    assert.deepEqual(playerWeeklyScore([], "Mid", params), { gamesPlayed: 0, average: 0 });
  });
});

describe("coachWeeklyScore", () => {
  it("sums the per-game coach points over the week and multiplies by the LEC factor", () => {
    assertClose(coachWeeklyScore(teamWeek, "lec", params), (27 + 1) * 0.4);
  });

  it("uses the factor of the competition (LES 0.6)", () => {
    assertClose(coachWeeklyScore(teamWeek, "les", params), (27 + 1) * 0.6);
  });

  it("is 0 when the team played no games", () => {
    assert.equal(coachWeeklyScore([], "lec", params), 0);
  });

  it("throws for a competition without a coach factor", () => {
    assert.throws(() => coachWeeklyScore(teamWeek, "lcs", params), {
      message: 'No coach factor for competition "lcs"',
    });
  });
});

describe("evaluateItem", () => {
  const playerAverages = playerWeeklyAverages(week);
  const teamAverages = teamWeeklyAverages(teamWeek);

  it("evaluates a player goal on the weekly average (kills average 3.5, sum 7)", () => {
    assert.deepEqual(evaluateItem(item("green", "kills", ">=", 4), playerAverages, params), { hit: false, bonus: 0 });
  });

  it("hits a '>=' goal exactly at the value and misses just above it", () => {
    assert.deepEqual(evaluateItem(item("green", "kills", ">=", 3.5), playerAverages, params), { hit: true, bonus: 3 });
    assert.deepEqual(evaluateItem(item("green", "kills", ">=", 3.6), playerAverages, params), { hit: false, bonus: 0 });
  });

  it("hits a '<=' goal exactly at the value and misses just below it", () => {
    assert.deepEqual(evaluateItem(item("blue", "deaths", "<=", 3), playerAverages, params), { hit: true, bonus: 5 });
    assert.deepEqual(evaluateItem(item("blue", "deaths", "<=", 2.9), playerAverages, params), { hit: false, bonus: 0 });
  });

  it("reads every verified player field by its column name", () => {
    const exact: Record<string, number> = {
      kills: 3.5,
      deaths: 3,
      assists: 5,
      cs: 300,
      gold: 13500,
      vision_score: 25,
      damage_to_champions: 20000,
    };
    for (const [stat, value] of Object.entries(exact)) {
      assert.deepEqual(evaluateItem(item("purple", stat, ">=", value), playerAverages, params), { hit: true, bonus: 9 }, stat);
      assert.deepEqual(evaluateItem(item("purple", stat, ">=", value + 0.01), playerAverages, params), { hit: false, bonus: 0 }, stat);
    }
  });

  it("evaluates a coach goal on the weekly average of team totals", () => {
    const exact: Record<string, number> = {
      kills: 14,
      towers: 6.5,
      dragons: 1.5,
      barons: 0.5,
      rift_heralds: 0.5,
      inhibitors: 1,
      void_grubs: 3,
    };
    for (const [stat, value] of Object.entries(exact)) {
      assert.deepEqual(evaluateItem(item("gold", stat, ">=", value), teamAverages, params), { hit: true, bonus: 25 }, stat);
      assert.deepEqual(evaluateItem(item("gold", stat, ">=", value + 0.01), teamAverages, params), { hit: false, bonus: 0 }, stat);
    }
  });

  it("throws for a stat that is not a verified field of that card kind", () => {
    assert.throws(() => evaluateItem(item("green", "towers", ">=", 1), playerAverages, params), {
      message: 'Unknown player goal stat "towers"',
    });
    assert.throws(() => evaluateItem(item("green", "triple_kills", ">=", 1), playerAverages, params), {
      message: 'Unknown player goal stat "triple_kills"',
    });
    assert.throws(() => evaluateItem(item("green", "gold", ">=", 1), teamAverages, params), {
      message: 'Unknown coach goal stat "gold"',
    });
    assert.throws(() => evaluateItem(item("green", "vision_score", ">=", 1), teamAverages, params), {
      message: 'Unknown coach goal stat "vision_score"',
    });
  });

  it("throws for an unknown operator", () => {
    const bad = { tier: "green", goal: { stat: "kills", op: "==", value: 1 } } as unknown as ScoringItem;
    assert.throws(() => evaluateItem(bad, playerAverages, params), { message: 'Unknown goal operator "=="' });
  });
});

describe("scoreCard", () => {
  it("scores a player card: average base plus the bonus of every goal hit on the weekly average", () => {
    const result = scoreCard(
      { role: "Bot", games: week, items: [item("green", "kills", ">=", 3.5), item("gold", "deaths", "<=", 2.5)] },
      params,
    );
    assertClose(result.base, 18.5);
    assert.deepEqual(result.itemResults, [
      { hit: true, bonus: 3 },
      { hit: false, bonus: 0 },
    ]);
    assertClose(result.total, 21.5);
    assert.equal(result.refundItems, false);
  });

  it("scores 0 and refunds the items when the player played 0 games", () => {
    const result = scoreCard({ role: "Support", games: [], items: [item("blue", "deaths", "<=", 10)] }, params);
    assert.deepEqual(result, { base: 0, itemResults: [{ hit: false, bonus: 0 }], total: 0, refundItems: true });
  });

  it("scores a coach card: weekly sum times the competition factor plus team-goal bonuses", () => {
    const result = scoreCard(
      { role: "Coach", competitionSlug: "lec", games: teamWeek, items: [item("blue", "towers", ">=", 6.5)] },
      params,
    );
    assertClose(result.base, 28 * 0.4);
    assert.deepEqual(result.itemResults, [{ hit: true, bonus: 5 }]);
    assertClose(result.total, 28 * 0.4 + 5);
    assert.equal(result.refundItems, false);
  });

  it("scores 0 and refunds the items when the coach's team played 0 games", () => {
    const result = scoreCard({ role: "Coach", competitionSlug: "les", games: [], items: [item("green", "kills", ">=", 1)] }, params);
    assert.deepEqual(result, { base: 0, itemResults: [{ hit: false, bonus: 0 }], total: 0, refundItems: true });
  });
});
