import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  coachGamePoints,
  coachWeeklySums,
  playerPoints,
  weeklyAverages,
  type CoachWeights,
  type PlayerStatLine,
  type RoleWeights,
} from "../../../src/calibration/scoring/points.ts";

const REFERENCE: RoleWeights = { kills: 5, deaths: -3, assists: 2, cs: 0, gold: 0, visionScore: 0, damageToChampions: 0 };

const COACH: CoachWeights = { win: 5, loss: -5, tower: 1, dragon: 2, riftHerald: 2, inhibitor: 2, baron: 3 };

const line = (overrides: Partial<PlayerStatLine> = {}): PlayerStatLine => ({
  kills: 0,
  deaths: 0,
  assists: 0,
  cs: 0,
  gold: 0,
  visionScore: 0,
  damageToChampions: 0,
  ...overrides,
});

describe("playerPoints", () => {
  it("applies the reference kill / assist / death weights", () => {
    assert.equal(playerPoints(line({ kills: 4, deaths: 2, assists: 7 }), REFERENCE), 4 * 5 - 2 * 3 + 7 * 2);
  });

  it("scores cs per 10, vision per 10, gold and damage per 1000", () => {
    const weights: RoleWeights = { kills: 0, deaths: 0, assists: 0, cs: 0.5, gold: 0.2, visionScore: 0.7, damageToChampions: 0.4 };
    const stats = line({ cs: 300, gold: 15000, visionScore: 150, damageToChampions: 20000 });
    // 300/10*0.5 + 15000/1000*0.2 + 150/10*0.7 + 20000/1000*0.4
    assert.ok(Math.abs(playerPoints(stats, weights) - (15 + 3 + 10.5 + 8)) < 1e-9);
  });

  it("is 0 for an empty stat line and can be negative", () => {
    assert.equal(playerPoints(line(), REFERENCE), 0);
    assert.equal(playerPoints(line({ deaths: 4 }), REFERENCE), -12);
  });
});

describe("weeklyAverages", () => {
  it("averages a value per player and week over the games played", () => {
    const rows = [
      { playerId: 1, weekKey: "t1|Week 1", points: 10 },
      { playerId: 1, weekKey: "t1|Week 1", points: 20 },
      { playerId: 1, weekKey: "t1|Week 1", points: 30 },
      { playerId: 1, weekKey: "t1|Week 2", points: 4 },
      { playerId: 2, weekKey: "t1|Week 1", points: 7 },
    ];
    assert.deepEqual(
      weeklyAverages(rows, (row) => row.points),
      [
        { playerId: 1, weekKey: "t1|Week 1", games: 3, average: 20 },
        { playerId: 1, weekKey: "t1|Week 2", games: 1, average: 4 },
        { playerId: 2, weekKey: "t1|Week 1", games: 1, average: 7 },
      ],
    );
  });

  it("returns a deterministic order regardless of the input order", () => {
    const rows = [
      { playerId: 2, weekKey: "b", points: 1 },
      { playerId: 1, weekKey: "b", points: 2 },
      { playerId: 1, weekKey: "a", points: 3 },
    ];
    const keys = weeklyAverages(rows, (row) => row.points).map((week) => `${week.playerId}/${week.weekKey}`);
    assert.deepEqual(keys, ["1/a", "1/b", "2/b"]);
  });

  it("returns no weeks for no games", () => {
    assert.deepEqual(weeklyAverages([], () => 1), []);
  });
});

describe("coachGamePoints", () => {
  it("scores a win with its objectives using the reference values", () => {
    const game = { won: true, towers: 9, dragons: 3, riftHeralds: 1, inhibitors: 2, barons: 1 };
    assert.equal(coachGamePoints(game, COACH), 5 + 9 + 6 + 2 + 4 + 3);
  });

  it("scores a loss with -5 plus the objectives taken", () => {
    const game = { won: false, towers: 2, dragons: 1, riftHeralds: 0, inhibitors: 0, barons: 0 };
    assert.equal(coachGamePoints(game, COACH), -5 + 2 + 2);
  });
});

describe("coachWeeklySums", () => {
  it("sums the game points per team and week", () => {
    const win = { won: true, towers: 9, dragons: 3, riftHeralds: 1, inhibitors: 2, barons: 1 }; // 29
    const loss = { won: false, towers: 2, dragons: 1, riftHeralds: 0, inhibitors: 0, barons: 0 }; // -1
    const rows = [
      { teamId: 7, weekKey: "t1|Week 1", ...win },
      { teamId: 7, weekKey: "t1|Week 1", ...loss },
      { teamId: 7, weekKey: "t1|Week 1", ...win },
      { teamId: 7, weekKey: "t1|Week 2", ...loss },
      { teamId: 3, weekKey: "t1|Week 1", ...loss },
    ];
    assert.deepEqual(coachWeeklySums(rows, COACH), [
      { teamId: 3, weekKey: "t1|Week 1", games: 1, sum: -1 },
      { teamId: 7, weekKey: "t1|Week 1", games: 3, sum: 57 },
      { teamId: 7, weekKey: "t1|Week 2", games: 1, sum: -1 },
    ]);
  });

  it("returns no weeks for no games", () => {
    assert.deepEqual(coachWeeklySums([], COACH), []);
  });
});
