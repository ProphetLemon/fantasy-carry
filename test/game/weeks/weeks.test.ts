import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCompetitionWeeks, isLocked, teamPlaysInWeek, type WeekMatch } from "../../../src/game/weeks/weeks.ts";

const at = (iso: string): Date => new Date(iso);

function match(overrides: Partial<WeekMatch> = {}): WeekMatch {
  return {
    tournamentId: 1,
    weekLabel: "Week 1",
    scheduledAt: at("2026-04-08T15:00:00Z"),
    team1Id: 1,
    team2Id: 2,
    ...overrides,
  };
}

test("lock is the earliest scheduled match of the week", () => {
  const [week] = buildCompetitionWeeks([
    match({ scheduledAt: at("2026-04-09T15:00:00Z") }),
    match({ scheduledAt: at("2026-04-08T15:00:00Z"), team1Id: 3, team2Id: 4 }),
    match({ scheduledAt: at("2026-04-10T17:00:00Z"), team1Id: 5, team2Id: 6 }),
  ]);
  assert.deepEqual(week, {
    tournamentId: 1,
    weekLabel: "Week 1",
    lockAt: at("2026-04-08T15:00:00Z"),
    firstMatchAt: at("2026-04-08T15:00:00Z"),
    lastMatchAt: at("2026-04-10T17:00:00Z"),
    teamIds: [1, 2, 3, 4, 5, 6],
    matchCount: 3,
  });
});

test("unscheduled matches never move the lock but still count", () => {
  const [week] = buildCompetitionWeeks([
    match({ scheduledAt: null, team1Id: 7, team2Id: 8 }),
    match({ scheduledAt: at("2026-04-09T15:00:00Z") }),
  ]);
  assert.equal(week.lockAt?.toISOString(), "2026-04-09T15:00:00.000Z");
  assert.equal(week.firstMatchAt?.toISOString(), "2026-04-09T15:00:00.000Z");
  assert.equal(week.lastMatchAt?.toISOString(), "2026-04-09T15:00:00.000Z");
  assert.equal(week.matchCount, 2);
  assert.deepEqual(week.teamIds, [1, 2, 7, 8]);
});

test("a week with only unscheduled matches has a null lock and sorts last", () => {
  const weeks = buildCompetitionWeeks([
    match({ weekLabel: "Playoffs", scheduledAt: null }),
    match({ weekLabel: "Week 2", scheduledAt: at("2026-04-15T15:00:00Z") }),
  ]);
  assert.deepEqual(
    weeks.map((w) => w.weekLabel),
    ["Week 2", "Playoffs"],
  );
  assert.equal(weeks[1].lockAt, null);
  assert.equal(weeks[1].firstMatchAt, null);
  assert.equal(weeks[1].lastMatchAt, null);
  assert.equal(isLocked(weeks[1], at("2030-01-01T00:00:00Z")), false);
});

test("TBD (null) teams are ignored and teams are deduplicated", () => {
  const [week] = buildCompetitionWeeks([
    match({ team1Id: 4, team2Id: null }),
    match({ team1Id: null, team2Id: null, scheduledAt: at("2026-04-09T15:00:00Z") }),
    match({ team1Id: 2, team2Id: 4, scheduledAt: at("2026-04-10T15:00:00Z") }),
  ]);
  assert.deepEqual(week.teamIds, [2, 4]);
  assert.equal(week.matchCount, 3);
});

test("weeks are ordered by lock and split by tournament and label", () => {
  const weeks = buildCompetitionWeeks([
    match({ tournamentId: 2, weekLabel: "Week 1", scheduledAt: at("2026-05-01T15:00:00Z") }),
    match({ tournamentId: 1, weekLabel: "Week 2", scheduledAt: at("2026-04-15T15:00:00Z") }),
    match({ tournamentId: 1, weekLabel: "Week 1", scheduledAt: at("2026-04-08T15:00:00Z") }),
  ]);
  assert.deepEqual(
    weeks.map((w) => [w.tournamentId, w.weekLabel]),
    [
      [1, "Week 1"],
      [1, "Week 2"],
      [2, "Week 1"],
    ],
  );
});

test("no matches yields no weeks", () => {
  assert.deepEqual(buildCompetitionWeeks([]), []);
});

test("isLocked: exactly at the lock is locked, one ms before is open", () => {
  const [week] = buildCompetitionWeeks([match()]);
  assert.equal(isLocked(week, at("2026-04-08T14:59:59.999Z")), false);
  assert.equal(isLocked(week, at("2026-04-08T15:00:00.000Z")), true);
  assert.equal(isLocked(week, at("2026-04-09T00:00:00Z")), true);
});

test("teamPlaysInWeek reflects the teams of the week", () => {
  const [week] = buildCompetitionWeeks([match({ team1Id: 1, team2Id: 2 })]);
  assert.equal(teamPlaysInWeek(week, 1), true);
  assert.equal(teamPlaysInWeek(week, 2), true);
  assert.equal(teamPlaysInWeek(week, 3), false);
});

test("isWeekFinal (single source of the 48 h rule): final strictly after 48 hours from the last match, never without one", async () => {
    const { isWeekFinal, WEEK_FINAL_AFTER_MS } = await import("../../../src/game/weeks/index.ts");
    const last = new Date("2027-01-18T18:00:00Z");
    assert.equal(WEEK_FINAL_AFTER_MS, 48 * 60 * 60 * 1000);
    assert.equal(isWeekFinal({ lastMatchAt: last }, new Date(last.getTime() + WEEK_FINAL_AFTER_MS)), false);
    assert.equal(isWeekFinal({ lastMatchAt: last }, new Date(last.getTime() + WEEK_FINAL_AFTER_MS + 1)), true);
    assert.equal(isWeekFinal({ lastMatchAt: null }, new Date("2030-01-01T00:00:00Z")), false);
});
