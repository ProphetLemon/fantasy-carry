/**
 * S3/U10 (item 4): a grant over the cap never discards an item that a concurrent equip has just equipped, and the
 * cap (15 owned items, equipped ones included) still holds by discarding the next available victim.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addCardCopies } from "../../src/collection/index.ts";
import { createSql, type Sql } from "../../src/db/client.ts";
import { addInventoryItems, INVENTORY_CAP, listItemDefinitions } from "../../src/items/index.ts";
import { equipItem, saveLineup } from "../../src/lineups/index.ts";
import { createTestDb } from "../helpers/db.ts";
import { WEEK1_LOCK } from "../lineups/seed.ts";
import { newMember, seedPacks } from "../packs/helpers.ts";

const FAR = new Date("2027-12-31T00:00:00Z");
const BEFORE_W1 = new Date(WEEK1_LOCK.getTime() - 86_400_000);

test("a discard racing an equip skips the equipped item, discards the next lowest available one and keeps the cap", async () => {
  const db = await createTestDb({ migrate: true });
  const clients: Sql[] = Array.from({ length: 3 }, () => createSql({ url: process.env.DATABASE_URL, schema: db.schema }));
  try {
    const seed = await seedPacks(db.sql);
    const definitions = await listItemDefinitions(db.sql, { competitionSlug: "lec" });
    const defOf = (role: string | null, stat: string, tier: string) =>
      definitions.find((d) => d.target === "player" && d.role === role && d.stat === stat && d.tier === tier)!.id;
    const user = await newMember(db.sql);
    const scope = { userId: user.id, competitionSlug: "lec" };
    const top = seed.player("Alpha", "Top");
    await addCardCopies(db.sql, scope, [{ card: { kind: "player", playerId: top }, tier: "green" }]);
    const saved = await saveLineup(db.sql, user.id, "lec", seed.week1, { slots: { Top: top } }, BEFORE_W1);
    assert.ok(saved.ok);
    // The oldest, lowest-tier item is the first victim; 14 gold items fill the inventory to 15.
    const [target] = (await addInventoryItems(db.sql, { ...scope, now: new Date("2027-01-01T00:00:00Z") },
      [{ definitionId: defOf("Top", "kills", "green"), source: "weekly", expiresAt: FAR }])).added;
    const gold = defOf(null, "deaths", "gold");
    await addInventoryItems(db.sql, { ...scope, now: new Date("2027-01-02T00:00:00Z") },
      Array.from({ length: 14 }, () => ({ definitionId: gold, source: "weekly" as const, expiresAt: FAR })));

    // Force the interleaving: the equip has taken the item (uncommitted) and waits on a held lineup_slots row while
    // the grant picks the same item as its victim; then the equip commits.
    const [holder, equipper, granter] = clients;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held!: (pid: number) => void;
    const isHeld = new Promise<number>((resolve) => (held = resolve));
    const hold = holder!.begin(async (tx) => {
      await tx`select 1 from lineup_slots where lineup_id = ${saved.lineup.id} for update`;
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      held(pid);
      await gate;
    });
    const holderPid = await isHeld;
    // Other test files share the database: only waits on this test's own backends count.
    const blockedBy = async (pid: number): Promise<number> => {
      for (;;) {
        const [row] = await db.sql<{ pid: number }[]>`
          select pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid)) limit 1`;
        if (row) return row.pid;
      }
    };
    const equip = equipItem(equipper!, user.id, "lec", seed.week1, "Top", target!.id, BEFORE_W1);
    const equipPid = await blockedBy(holderPid);
    const grant = addInventoryItems(granter!, { ...scope, now: BEFORE_W1 }, [{ definitionId: gold, source: "daily", expiresAt: FAR }]);
    await blockedBy(equipPid);
    release();
    await hold;
    const [equipped, granted] = await Promise.all([equip, grant]);

    assert.ok(equipped.ok, JSON.stringify(equipped));
    const statuses = await db.sql<{ id: number; status: string; definitionId: number }[]>`
      select id, status, definition_id as "definitionId" from inventory_items where user_id = ${user.id} order by id`;
    assert.equal(statuses.find((r) => r.id === target!.id)!.status, "equipped");
    assert.equal(statuses.filter((r) => r.status === "available" || r.status === "equipped").length, INVENTORY_CAP);
    assert.equal(granted.added.length, 1);
    assert.equal(granted.discarded.length, 1);
    const [victim] = granted.discarded;
    assert.notEqual(victim!.id, target!.id);
    assert.equal(victim!.status, "discarded");
    assert.equal(victim!.definition.id, gold);
    // The oldest gold item (acquired 2027-01-02) goes, not the new one.
    assert.equal(victim!.acquiredAt.getTime(), new Date("2027-01-02T00:00:00Z").getTime());
    assert.deepEqual(statuses.filter((r) => r.status === "discarded").map((r) => r.id), [victim!.id]);
  } finally {
    await Promise.all(clients.map((c) => c.end({ timeout: 1 })));
    await db.cleanup();
  }
});
