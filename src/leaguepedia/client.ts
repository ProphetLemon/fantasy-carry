// Leaguepedia Cargo API client: throttled, paginated, retrying.
// Runtime-only dependency is the global `fetch`; everything time-related is injectable for tests.

export interface CargoQuery {
  /** Cargo tables, e.g. "MatchSchedule=MS". */
  tables: string;
  /** Cargo fields, e.g. "MS.MatchId=MatchId,MS.Team1=Team1". */
  fields: string;
  where?: string;
  joinOn?: string;
  groupBy?: string;
  orderBy?: string;
}

/** One result row. Cargo returns every value as a string; an empty string means unknown. */
export type CargoRow = Record<string, string>;

export interface LeaguepediaClientOptions {
  baseUrl?: string;
  userAgent?: string;
  /** Minimum time between the START of consecutive requests. */
  minIntervalMs?: number;
  /** Retries after the first attempt (so up to maxRetries + 1 attempts per page). */
  maxRetries?: number;
  /** Rows per request; Cargo's maximum is 500. */
  pageSize?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface LeaguepediaClient {
  cargoQuery(query: CargoQuery): Promise<CargoRow[]>;
}

const DEFAULT_BASE_URL = "https://lol.fandom.com/api.php";
const DEFAULT_USER_AGENT = "FantasyCarry/0.1 (open-source fan project; esports data ingestion)";
const BACKOFF_BASE_MS = 2000;
const BACKOFF_MAX_MS = 60_000;

export class LeaguepediaError extends Error {
  code: string;
  info: string;
  tables: string;
  where: string | undefined;

  constructor(code: string, info: string, query: CargoQuery, options?: { cause?: unknown }) {
    const context = query.where === undefined ? query.tables : `${query.tables} where ${query.where}`;
    super(`Leaguepedia ${code}: ${info} (${context})`, options);
    this.name = "LeaguepediaError";
    this.code = code;
    this.info = info;
    this.tables = query.tables;
    this.where = query.where;
  }
}

/** Safe double-quoted literal for Cargo `where` clauses. */
export function cargoString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** A failure worth retrying; `retryAfterMs` comes from a Retry-After header when present. */
interface Retryable {
  code: string;
  info: string;
  retryAfterMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null || !/^\d+(\.\d+)?$/.test(header.trim())) return undefined;
  return Math.round(Number(header) * 1000);
}

export function createLeaguepediaClient(options: LeaguepediaClientOptions = {}): LeaguepediaClient {
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const minIntervalMs = options.minIntervalMs ?? 1500;
  const maxRetries = options.maxRetries ?? 5;
  const pageSize = options.pageSize ?? 500;
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;

  // Serializes request starts across all calls of this client.
  let gate: Promise<unknown> = Promise.resolve();
  let lastStart: number | undefined;

  async function waitForTurn(): Promise<void> {
    if (lastStart !== undefined) {
      const wait = lastStart + minIntervalMs - now();
      if (wait > 0) await sleep(wait);
    }
    lastStart = now();
  }

  function throttled<T>(task: () => Promise<T>): Promise<T> {
    const run = gate.then(async () => {
      await waitForTurn();
      return task();
    });
    gate = run.catch(() => undefined);
    return run;
  }

  function buildUrl(query: CargoQuery, offset: number): string {
    const params = new URLSearchParams({
      action: "cargoquery",
      format: "json",
      tables: query.tables,
      fields: query.fields,
    });
    if (query.where !== undefined) params.set("where", query.where);
    if (query.joinOn !== undefined) params.set("join_on", query.joinOn);
    if (query.groupBy !== undefined) params.set("group_by", query.groupBy);
    if (query.orderBy !== undefined) params.set("order_by", query.orderBy);
    params.set("limit", String(pageSize));
    params.set("offset", String(offset));
    return `${baseUrl}?${params.toString()}`;
  }

  /** One attempt: returns rows, or a Retryable failure; throws LeaguepediaError when fatal. */
  async function attempt(query: CargoQuery, offset: number): Promise<CargoRow[] | Retryable> {
    let response: Response;
    try {
      response = await doFetch(buildUrl(query, offset), {
        method: "GET",
        headers: { "User-Agent": userAgent, Accept: "application/json" },
      });
    } catch (error) {
      if (error instanceof TypeError) {
        return { code: "network_error", info: error.message };
      }
      throw error;
    }

    const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
    if (response.status === 429 || response.status >= 500) {
      return { code: `http_${response.status}`, info: response.statusText || "HTTP error", retryAfterMs };
    }
    if (!response.ok) {
      throw new LeaguepediaError(`http_${response.status}`, response.statusText || "HTTP error", query);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      throw new LeaguepediaError("unexpected_response", "response body is not valid JSON", query, {
        cause: error,
      });
    }

    const apiError = (body as { error?: { code?: unknown; info?: unknown } } | null)?.error;
    if (apiError !== undefined && apiError !== null) {
      const code = typeof apiError.code === "string" ? apiError.code : "unknown_error";
      const info = typeof apiError.info === "string" ? apiError.info : "";
      if (code === "ratelimited") return { code, info, retryAfterMs };
      throw new LeaguepediaError(code, info, query);
    }

    const entries = (body as { cargoquery?: unknown } | null)?.cargoquery;
    if (!Array.isArray(entries)) {
      throw new LeaguepediaError("unexpected_response", "response has no cargoquery array", query);
    }
    return entries.map(unwrapRow);
  }

  async function fetchPage(query: CargoQuery, offset: number): Promise<CargoRow[]> {
    for (let retries = 0; ; retries++) {
      const result = await throttled(() => attempt(query, offset));
      if (Array.isArray(result)) return result;
      if (retries >= maxRetries) throw new LeaguepediaError(result.code, result.info, query);
      const backoff = Math.min(BACKOFF_BASE_MS * 2 ** retries, BACKOFF_MAX_MS);
      await sleep(result.retryAfterMs ?? backoff);
    }
  }

  return {
    async cargoQuery(query) {
      const all: CargoRow[] = [];
      for (let offset = 0; ; offset += pageSize) {
        const rows = await fetchPage(query, offset);
        all.push(...rows);
        if (rows.length < pageSize) return all;
      }
    },
  };
}

function unwrapRow(entry: unknown): CargoRow {
  const title = (entry as { title?: Record<string, unknown> } | null)?.title ?? {};
  const row: CargoRow = {};
  for (const [key, value] of Object.entries(title)) {
    if (key.endsWith("__precision")) continue;
    row[key] = value === null || value === undefined ? "" : String(value);
  }
  return row;
}
