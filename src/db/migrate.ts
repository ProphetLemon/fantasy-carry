import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSql, type Sql } from "./client.ts";
import type { TransactionSql } from "postgres";

const DEFAULT_DIR = new URL("../../db/migrations/", import.meta.url);

export interface MigrateOptions {
  /** Directory with `*.sql` files. Defaults to the repo's db/migrations/. */
  dir?: URL | string;
}

/**
 * Applies every `*.sql` file in `dir` that is not yet recorded in `schema_migrations`,
 * in file-name order. Each file runs in its own transaction together with its
 * `schema_migrations` insert, so a failure leaves no partial state. Returns the
 * names applied in this run. Errors propagate to the caller.
 */
export async function migrate(sql: Sql, options: MigrateOptions = {}): Promise<string[]> {
  const dir = options.dir === undefined ? fileURLToPath(DEFAULT_DIR) : toPath(options.dir);

  // Concurrent runs (Render's start command and the scheduled ingest workflow) are serialized with a
  // transaction-level advisory lock per schema; each file is re-checked inside the lock, so a run that
  // waited sees what the other one applied. Transaction locks need no reserved connection and are
  // released on commit or rollback.
  await sql.begin(async (tx) => {
    await lock(tx);
    await tx`
      create table if not exists schema_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )
    `;
  });

  const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  const ran: string[] = [];
  for (const name of files) {
    const text = await readFile(join(dir, name), "utf8");
    const appliedNow = await sql.begin(async (tx) => {
      await lock(tx);
      const [done] = await tx`select 1 from schema_migrations where name = ${name}`;
      if (done) return false;
      await tx.unsafe(text);
      await tx`insert into schema_migrations (name) values (${name})`;
      return true;
    });
    if (appliedNow) ran.push(name);
  }
  return ran;
}

const LOCK_NAMESPACE = "fantasy-carry:migrate:";

async function lock(tx: TransactionSql): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${LOCK_NAMESPACE} || current_schema()))`;
}

function toPath(dir: URL | string): string {
  return dir instanceof URL ? fileURLToPath(dir) : dir;
}

if (import.meta.main) {
  const run = async (): Promise<void> => {
    const sql = createSql();
    try {
      const applied = await migrate(sql);
      if (applied.length === 0) {
        console.log("No pending migrations");
      } else {
        for (const name of applied) console.log(`Applied ${name}`);
      }
    } finally {
      await sql.end();
    }
  };

  run().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
