import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSql, type Sql } from "./client.ts";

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

  await sql`
    create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `;

  const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  const applied = new Set(
    (await sql<{ name: string }[]>`select name from schema_migrations`).map((row) => row.name),
  );

  const ran: string[] = [];
  for (const name of files) {
    if (applied.has(name)) continue;
    const text = await readFile(join(dir, name), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into schema_migrations (name) values (${name})`;
    });
    ran.push(name);
  }
  return ran;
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
