import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ITEM_TIERS } from "../../src/game/config.ts";
import { drawWelcomePack, loadPackPool, type PackPool } from "../../src/packs/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedPacks } from "./helpers.ts";

/**
 * Decided 2026-12-04 (user, after a welcome pack drew three Jungle players): the three welcome-pack players come from
 * three different roles, since a lineup has one slot per role.
 */
const ROLES = ["Top", "Jungle", "Mid", "Bot", "Support"] as const;
const items = ITEM_TIERS.flatMap((tier, t) => Array.from({ length: 3 }, (_, i) => ({ id: t * 10 + i + 1, tier })));
const ids = Array.from({ length: 50 }, (_, i) => i + 1);

function poolWith(roleOf: (id: number) => string): PackPool {
  return {
    cards: ids.map((playerId) => ({ kind: "player" as const, playerId })),
    items,
    playerRoles: new Map(ids.map((id) => [id, roleOf(id)])),
  };
}

function welcomePlayers(seed: number, pool: PackPool): number[] {
  return drawWelcomePack(seed, pool).flatMap((drawn) =>
    drawn.kind === "card" && drawn.card.kind === "player" ? [drawn.card.playerId] : [],
  );
}

describe("welcome pack: players of distinct roles", () => {
  it("draws three players of three different roles, even when one role dominates the pool", () => {
    // 42 junglers and 2 players of each other role: a role-blind draw almost always repeats Jungle.
    const pool = poolWith((id) => (id <= 42 ? "Jungle" : ROLES[id % 5]!));
    for (let seed = 0; seed < 500; seed++) {
      const players = welcomePlayers(seed, pool);
      assert.equal(players.length, 3);
      const roles = players.map((id) => pool.playerRoles!.get(id));
      assert.equal(new Set(roles).size, 3, `seed ${seed}: ${roles.join(", ")}`);
    }
  });

  it("still draws three different players when the pool has fewer than three roles", () => {
    const pool = poolWith((id) => (id % 2 === 0 ? "Jungle" : "Top"));
    for (let seed = 0; seed < 200; seed++) {
      const players = welcomePlayers(seed, pool);
      assert.equal(new Set(players).size, 3);
      assert.equal(new Set(players.map((id) => pool.playerRoles!.get(id))).size, 2);
    }
  });

  it("is deterministic for a seed (audit)", () => {
    const pool = poolWith((id) => ROLES[id % 5]!);
    for (const seed of [0, 1, 2027, 4294967295]) assert.deepEqual(drawWelcomePack(seed, pool), drawWelcomePack(seed, pool));
  });
});

describe("loadPackPool: player roles", () => {
  let db: TestDb;
  before(async () => {
    db = await createTestDb({ migrate: true });
    await seedPacks(db.sql);
  });
  after(async () => {
    await db?.cleanup();
  });

  it("knows the roster role of every player card in the pool", async () => {
    const pool = await loadPackPool(db.sql, "lec");
    const players = pool.cards.flatMap((card) => (card.kind === "player" ? [card.playerId] : []));
    assert.ok(players.length > 0);
    for (const id of players) assert.ok(ROLES.includes(pool.playerRoles?.get(id) as (typeof ROLES)[number]), `player ${id}`);
  });
});
