import type { CargoQuery, CargoRow, LeaguepediaClient } from "../../../src/leaguepedia/client.ts";

/** In-memory rows per Cargo table name (e.g. "MatchSchedule"). */
export type FakeData = Record<string, CargoRow[]>;

export interface FakeClient extends LeaguepediaClient {
  queries: CargoQuery[];
}

function parseLiterals(text: string): string[] {
  return [...text.matchAll(/"((?:[^"\\]|\\.)*)"|(\d+)/g)].map((m) => (m[1] ?? m[2]).replace(/\\(["\\])/g, "$1"));
}

/** Supports `Field = literal` and `Field IN (literals)` clauses joined by AND. */
function matches(row: CargoRow, where: string | undefined): boolean {
  if (!where) return true;
  return where.split(/\s+AND\s+/).every((clause) => {
    const parsed = /^\(?(?:\w+\.)?(\w+)\s*(=|IN)\s*(.+?)\)?$/i.exec(clause.trim());
    if (!parsed) throw new Error(`FakeClient cannot parse where clause: ${clause}`);
    const [, field, operator, rest] = parsed;
    const values = parseLiterals(rest);
    if (!(field in row)) return false;
    return operator === "=" ? row[field] === values[0] : values.includes(row[field]);
  });
}

/**
 * Fake Leaguepedia client: answers queries from `data()` (read on every call so
 * tests can change it between runs). Rows keep their own field names, so the
 * pipeline must alias Cargo fields to the same names it reads.
 */
export function createFakeClient(
  data: () => FakeData,
  options: { failOn?: string; failWith?: Error } = {},
): FakeClient {
  const queries: CargoQuery[] = [];
  return {
    queries,
    async cargoQuery(query) {
      queries.push(query);
      const table = query.tables.split("=")[0];
      if (table === options.failOn) throw options.failWith ?? new Error(`boom on ${table}`);
      return (data()[table] ?? []).filter((row) => matches(row, query.where)).map((row) => ({ ...row }));
    },
  };
}
