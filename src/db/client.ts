import postgres, { type Sql } from "postgres";

export type { Sql };

export interface CreateSqlOptions {
  /** Connection URL. Defaults to process.env.DATABASE_URL. */
  url?: string;
  /** Schema to use as search_path for every connection. */
  schema?: string;
}

/**
 * Creates a postgres.js client. Connections are lazy; call `sql.end()` when done.
 */
export function createSql(options: CreateSqlOptions = {}): Sql {
  const url = options.url ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env or pass { url } explicitly.",
    );
  }
  return postgres(url, {
    onnotice: () => undefined,
    ...(options.schema ? { connection: { search_path: options.schema } } : {}),
  });
}
