import { randomBytes } from "node:crypto";
import { createSql, type Sql } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";

/**
 * Test database helper. Each call creates an isolated schema `test_<hex>` in
 * TEST_DATABASE_URL (or DATABASE_URL) and returns a client whose search_path is
 * that schema. Call `cleanup()` in a `finally` or `after` hook.
 *
 * Usage:
 *   const db = await createTestDb({ migrate: true });
 *   try { await db.sql`select 1`; } finally { await db.cleanup(); }
 */
export interface TestDb {
  sql: Sql;
  schema: string;
  cleanup: () => Promise<void>;
}

export interface CreateTestDbOptions {
  /** Migrations directory to apply when `migrate` is true. */
  migrationsDir?: URL | string;
  /** Run migrations into the test schema. Default: false. */
  migrate?: boolean;
}

export async function createTestDb(options: CreateTestDbOptions = {}): Promise<TestDb> {
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error("No test database configured. Set TEST_DATABASE_URL or DATABASE_URL (see .env.example).");
  }

  const schema = `test_${randomBytes(8).toString("hex")}`;
  const admin = createSql({ url });
  try {
    await admin.unsafe(`create schema ${schema}`);
  } catch (error) {
    await admin.end({ timeout: 1 }).catch(() => undefined);
    throw new Error(
      "Cannot reach the test database. Start it with \"npm run db:up\" and check TEST_DATABASE_URL / DATABASE_URL.",
      { cause: error },
    );
  }

  const sql = createSql({ url, schema });
  const cleanup = async (): Promise<void> => {
    try {
      await sql.end({ timeout: 1 });
      await admin.unsafe(`drop schema if exists ${schema} cascade`);
    } finally {
      await admin.end({ timeout: 1 });
    }
  };

  try {
    if (options.migrate) {
      await migrate(sql, { dir: options.migrationsDir });
    }
  } catch (error) {
    await cleanup();
    throw error;
  }

  return { sql, schema, cleanup };
}
