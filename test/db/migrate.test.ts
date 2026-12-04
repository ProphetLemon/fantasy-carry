import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../helpers/db.ts";
import { migrate } from "../../src/db/migrate.ts";

const okDir = new URL("../fixtures/migrations/", import.meta.url);
const brokenDir = new URL("../fixtures/migrations-broken/", import.meta.url);

describe("migrate", () => {
  it("applies pending files in name order and records them", async () => {
    const db = await createTestDb();
    try {
      const applied = await migrate(db.sql, { dir: okDir });

      assert.deepEqual(applied, ["001_create_a.sql", "002_create_b.sql"]);
      const rows = await db.sql<{ name: string }[]>`select name from schema_migrations order by name`;
      assert.deepEqual(
        rows.map((row) => row.name),
        ["001_create_a.sql", "002_create_b.sql"],
      );
      const [{ a }] = await db.sql<{ a: number }[]>`select count(*)::int as a from a`;
      assert.equal(a, 1);
    } finally {
      await db.cleanup();
    }
  });

  it("applies nothing on a second run", async () => {
    const db = await createTestDb({ migrate: true, migrationsDir: okDir });
    try {
      const applied = await migrate(db.sql, { dir: okDir });

      assert.deepEqual(applied, []);
      const [{ n }] = await db.sql<{ n: number }[]>`select count(*)::int as n from schema_migrations`;
      assert.equal(n, 2);
    } finally {
      await db.cleanup();
    }
  });

  it("rolls back a failing migration, does not record it, and propagates the error", async () => {
    const db = await createTestDb();
    try {
      await assert.rejects(migrate(db.sql, { dir: brokenDir }), /table_that_does_not_exist/);

      const rows = await db.sql<{ name: string }[]>`select name from schema_migrations order by name`;
      assert.deepEqual(
        rows.map((row) => row.name),
        ["001_create_ok.sql"],
      );
      const [{ rolledBack }] = await db.sql<{ rolledBack: string | null }[]>`
        select to_regclass('should_roll_back')::text as "rolledBack"
      `;
      assert.equal(rolledBack, null);
    } finally {
      await db.cleanup();
    }
  });
});
