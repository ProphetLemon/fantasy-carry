/**
 * L3 caps under concurrency (high-risk item 4): each test races two separate connection pools on the same schema,
 * like two app instances.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteUser } from "../../src/accounts/index.ts";
import { createSql, type Sql } from "../../src/db/client.ts";
import { createLeague, joinLeagueByCode, leaveLeague, listMyLeagues } from "../../src/leagues/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { newLeague, newUser, NOW, readAs, storedLeagueCount } from "./helpers.ts";

let db: TestDb;
let other: Sql;

before(async () => {
  db = await createTestDb({ migrate: true });
  other = createSql({ url: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL, schema: db.schema });
});

after(async () => {
  await other?.end();
  await db?.cleanup();
});

/** Alternates the two instances. */
const instance = (i: number): Sql => (i % 2 === 0 ? db.sql : other);

describe("concurrent joins", () => {
  it("racing joins into a league at 19 members end at exactly 20", async () => {
    const owner = await newUser(db.sql, "Owner");
    const league = await newLeague(db.sql, owner);
    for (let i = 1; i < 19; i += 1) {
      assert.equal((await joinLeagueByCode(db.sql, { userId: await newUser(db.sql, `M${i}`), code: league.inviteCode!, now: NOW })).ok, true);
    }
    // Half of the racers are not in the competition yet: the losers must not join it either.
    const racers = await Promise.all(Array.from({ length: 6 }, (_, i) => newUser(db.sql, `Racer ${i}`, i % 2 === 0 ? ["lec"] : [])));
    const results = await Promise.all(racers.map((userId, i) => joinLeagueByCode(instance(i), { userId, code: league.inviteCode!, now: NOW })));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(results.filter((r) => !r.ok && r.reason === "FULL").length, 5);
    assert.deepEqual(await storedLeagueCount(db.sql, league.id), { leagues: 1, members: 20 });
    const [{ count }] = await db.sql<{ count: number }[]>`
      select count(*)::int as count from competition_members where user_id in ${db.sql(racers)}`;
    assert.equal(count, 3 + (results.findIndex((r) => r.ok) % 2 === 1 ? 1 : 0), "only the winner joined the competition");
  });

  it("one user racing into a 5th and 6th league (joins and a create) ends in exactly 5", async () => {
    const user = await newUser(db.sql, "Busy");
    const host = await newUser(db.sql, "Host");
    for (let i = 1; i <= 4; i += 1) await newLeague(db.sql, user, `Mine ${i}`);
    const targets = await Promise.all(Array.from({ length: 4 }, (_, i) => newLeague(db.sql, host, `Target ${i}`)));
    const results = await Promise.all([
      ...targets.map((league, i) => joinLeagueByCode(instance(i), { userId: user, code: league.inviteCode!, now: NOW })),
      createLeague(other, { userId: user, competitionSlug: "lec", name: "Racing create", now: NOW }),
    ]);
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(results.filter((r) => !r.ok && r.reason === "TOO_MANY_LEAGUES").length, 4);
    assert.equal((await listMyLeagues(db.sql, { userId: user, competitionSlug: "lec" })).length, 5);
  });

  it("the same user joining one league twice at once is a single membership", async () => {
    const owner = await newUser(db.sql, "Owner");
    const user = await newUser(db.sql, "Double click", []);
    const league = await newLeague(db.sql, owner);
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) => joinLeagueByCode(instance(i), { userId: user, code: league.inviteCode!, now: NOW })),
    );
    assert.equal(results.every((r) => r.ok), true);
    assert.equal(results.filter((r) => r.ok && !r.alreadyMember).length, 1);
    assert.deepEqual(await storedLeagueCount(db.sql, league.id), { leagues: 1, members: 2 });
  });

  it("a join racing the last member's leave either joins a live league or finds the code gone", async () => {
    for (let round = 0; round < 5; round += 1) {
      const owner = await newUser(db.sql, "Owner");
      const joiner = await newUser(db.sql, "Joiner");
      const league = await newLeague(db.sql, owner);
      const [left, joined] = await Promise.all([
        leaveLeague(db.sql, { userId: owner, leagueId: league.id }),
        joinLeagueByCode(other, { userId: joiner, code: league.inviteCode!, now: NOW }),
      ]);
      assert.equal(left.ok, true);
      const stored = await storedLeagueCount(db.sql, league.id);
      if (joined.ok) {
        assert.deepEqual(stored, { leagues: 1, members: 1 }, "a successful join never lands in a deleted league");
        assert.equal((await readAs(db.sql, joiner, league.id)).ownerId, joiner);
      } else {
        assert.deepEqual(joined, { ok: false, reason: "INVALID_CODE" });
        assert.deepEqual(stored, { leagues: 0, members: 0 });
      }
    }
  });

  it("an account deletion racing a join keeps the league whenever the join succeeded", async () => {
    for (let round = 0; round < 5; round += 1) {
      const owner = await newUser(db.sql, "Owner");
      const joiner = await newUser(db.sql, "Joiner");
      const league = await newLeague(db.sql, owner);
      const [, joined] = await Promise.all([
        deleteUser(db.sql, owner),
        joinLeagueByCode(other, { userId: joiner, code: league.inviteCode!, now: NOW }),
      ]);
      const stored = await storedLeagueCount(db.sql, league.id);
      if (joined.ok) assert.deepEqual(stored, { leagues: 1, members: 1 });
      else assert.deepEqual(stored, { leagues: 0, members: 0 });
    }
  });
});
