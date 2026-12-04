/** U9: the extra weekly pack goes only to scores strictly above the average, compared exactly (no float drift). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { saveLineup } from "../../src/lineups/index.ts";
import { grantWeeklyPacks, listPacks } from "../../src/packs/index.ts";
import { createTestDb } from "../helpers/db.ts";
import { WEEK1_LOCK } from "../lineups/seed.ts";
import { newMember, seedPacks } from "./helpers.ts";

const HOUR = 3_600_000;
const BEFORE_LOCK = new Date(WEEK1_LOCK.getTime() - HOUR);
const WEEK1_FINAL = new Date(WEEK1_LOCK.getTime() + 2 * HOUR + 48 * HOUR + 1);

test("members with identical lineups score exactly the average: one weekly pack each and no extra pack", async () => {
  const db = await createTestDb({ migrate: true });
  try {
    const seed = await seedPacks(db.sql);
    // Alpha won the week's only game with stats and Bravo lost it: an unrounded total whose float mean of three
    // copies is not equal to itself (103.6 vs 103.59999999999998).
    const lineup = {
      slots: {
        Top: seed.player("Alpha", "Top"),
        Jungle: seed.player("Alpha", "Jungle"),
        Mid: seed.player("Bravo", "Mid"),
        Bot: seed.player("Bravo", "Bot"),
        Support: seed.player("Charlie", "Support"),
      },
      coachTeamId: seed.team.Alpha,
    };
    const members = [await newMember(db.sql), await newMember(db.sql), await newMember(db.sql)];
    for (const m of members) assert.ok((await saveLineup(db.sql, m.id, "lec", seed.week1, lineup, BEFORE_LOCK)).ok);

    const result = await grantWeeklyPacks(db.sql, { competitionSlug: "lec", week: seed.week1, now: WEEK1_FINAL });
    assert.equal(result.status, "GRANTED");
    if (result.status !== "GRANTED") return;
    assert.equal(result.membersWithLineup, 3);
    assert.equal(result.weekly, 3);
    assert.equal(result.extra, 0);
    for (const m of members) {
      assert.deepEqual((await listPacks(db.sql, { userId: m.id, competitionSlug: "lec" })).map((p) => p.source), ["weekly"]);
    }
    const [{ n }] = await db.sql<{ n: number }[]>`select count(*)::int as n from packs where source = 'extra'`;
    assert.equal(n, 0);
  } finally {
    await db.cleanup();
  }
});
