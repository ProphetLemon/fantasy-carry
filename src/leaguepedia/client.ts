// Leaguepedia Cargo API client: throttled, paginated, time-limited, retrying.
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
  /** How long one attempt may take, body included, before it is abandoned and retried (default 30 s). */
  timeoutMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** A thumbnail of a wiki file (MediaWiki `imageinfo`), as served by Leaguepedia's image host. */
export interface ImageThumbnail {
  /** https URL of the thumbnail. */
  url: string;
  width: number;
  height: number;
}

export interface LeaguepediaClient {
  cargoQuery(query: CargoQuery): Promise<CargoRow[]>;
}

/** The client of `createLeaguepediaClient`: Cargo queries plus MediaWiki image thumbnails (ADR 0013). */
export interface LeaguepediaImageClient extends LeaguepediaClient {
  /**
   * Thumbnail URLs of wiki files (`File:` titles without the prefix, e.g. a `PlayerImages.FileName` value), requested
   * `width` pixels wide, 50 files per request (the MediaWiki limit). Files that do not exist or have no https
   * thumbnail are absent from the result. Keys are the names as requested.
   */
  imageThumbnails(files: readonly string[], width: number): Promise<Map<string, ImageThumbnail>>;
}

const DEFAULT_BASE_URL = "https://lol.fandom.com/api.php";
const DEFAULT_USER_AGENT = "FantasyCarry/0.1 (open-source fan project; esports data ingestion)";
const BACKOFF_BASE_MS = 2000;
const BACKOFF_MAX_MS = 60_000;
/** MediaWiki accepts at most 50 titles per `titles` parameter for ordinary clients. */
const IMAGE_BATCH_SIZE = 50;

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

/** Whether a request failed because its `AbortSignal.timeout` deadline passed (worth retrying). */
function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null || !/^\d+(\.\d+)?$/.test(header.trim())) return undefined;
  return Math.round(Number(header) * 1000);
}

export function createLeaguepediaClient(options: LeaguepediaClientOptions = {}): LeaguepediaImageClient {
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const minIntervalMs = options.minIntervalMs ?? 1500;
  const maxRetries = options.maxRetries ?? 5;
  const pageSize = options.pageSize ?? 500;
  const timeoutMs = options.timeoutMs ?? 30_000;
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

  /**
   * One attempt: the value `extract` reads from the JSON body, or a Retryable failure; throws LeaguepediaError when
   * fatal. `context` only labels errors.
   */
  async function attempt<T>(
    url: string,
    context: CargoQuery,
    extract: (body: unknown) => T,
  ): Promise<{ value: T } | Retryable> {
    // One deadline for the whole attempt: the answer and its body.
    const signal = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await doFetch(url, {
        method: "GET",
        headers: { "User-Agent": userAgent, Accept: "application/json" },
        signal,
      });
    } catch (error) {
      if (isTimeout(error)) return { code: "timeout", info: `no answer within ${timeoutMs} ms` };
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
      throw new LeaguepediaError(`http_${response.status}`, response.statusText || "HTTP error", context);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      if (isTimeout(error)) return { code: "timeout", info: `no answer within ${timeoutMs} ms` };
      throw new LeaguepediaError("unexpected_response", "response body is not valid JSON", context, {
        cause: error,
      });
    }

    const apiError = (body as { error?: { code?: unknown; info?: unknown } } | null)?.error;
    if (apiError !== undefined && apiError !== null) {
      const code = typeof apiError.code === "string" ? apiError.code : "unknown_error";
      const info = typeof apiError.info === "string" ? apiError.info : "";
      if (code === "ratelimited") return { code, info, retryAfterMs };
      throw new LeaguepediaError(code, info, context);
    }

    return { value: extract(body) };
  }

  /** Throttled request with retries and backoff; the same policy for every kind of request. */
  async function request<T>(url: string, context: CargoQuery, extract: (body: unknown) => T): Promise<T> {
    for (let retries = 0; ; retries++) {
      const result = await throttled(() => attempt(url, context, extract));
      if ("value" in result) return result.value;
      if (retries >= maxRetries) throw new LeaguepediaError(result.code, result.info, context);
      const backoff = Math.min(BACKOFF_BASE_MS * 2 ** retries, BACKOFF_MAX_MS);
      await sleep(result.retryAfterMs ?? backoff);
    }
  }

  function fetchPage(query: CargoQuery, offset: number): Promise<CargoRow[]> {
    return request(buildUrl(query, offset), query, (body) => {
      const entries = (body as { cargoquery?: unknown } | null)?.cargoquery;
      if (!Array.isArray(entries)) {
        throw new LeaguepediaError("unexpected_response", "response has no cargoquery array", query);
      }
      return entries.map(unwrapRow);
    });
  }

  async function imageBatch(files: readonly string[], width: number, found: Map<string, ImageThumbnail>): Promise<void> {
    const titles = files.map((file) => `File:${file}`).join("|");
    const context: CargoQuery = { tables: "imageinfo", fields: "thumburl", where: titles };
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      prop: "imageinfo",
      iiprop: "url",
      iiurlwidth: String(width),
      titles,
    });
    const byTitle = await request(`${baseUrl}?${params.toString()}`, context, (body) =>
      readThumbnails(body, context),
    );
    for (const file of files) {
      let title = `File:${file}`;
      // The wiki reports how it rewrote a title (underscores, redirects); follow the chain back to ours.
      for (const step of byTitle.renames.get(title) ?? []) title = step;
      const thumbnail = byTitle.thumbnails.get(title);
      if (thumbnail !== undefined) found.set(file, thumbnail);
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
    async imageThumbnails(files, width) {
      const found = new Map<string, ImageThumbnail>();
      for (let start = 0; start < files.length; start += IMAGE_BATCH_SIZE) {
        await imageBatch(files.slice(start, start + IMAGE_BATCH_SIZE), width, found);
      }
      return found;
    },
  };
}

interface ThumbnailAnswer {
  /** `File:` title as requested -> the titles the wiki turned it into, in order (normalization, then redirect). */
  renames: Map<string, string[]>;
  /** Thumbnails by the title the wiki answers with. */
  thumbnails: Map<string, ImageThumbnail>;
}

/** Reads a MediaWiki `action=query&prop=imageinfo` body. Only https thumbnails with a real size are kept. */
function readThumbnails(body: unknown, context: CargoQuery): ThumbnailAnswer {
  const query = (body as { query?: Record<string, unknown> } | null)?.query;
  if (typeof query !== "object" || query === null) {
    throw new LeaguepediaError("unexpected_response", "response has no query object", context);
  }
  const renames = new Map<string, string[]>();
  for (const list of [query["normalized"], query["redirects"]]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list as { from?: unknown; to?: unknown }[]) {
      if (typeof entry?.from !== "string" || typeof entry.to !== "string") continue;
      renames.set(entry.from, [...(renames.get(entry.from) ?? []), entry.to]);
    }
  }
  // A redirect names the title that was normalized before it, so chain them: A -> B (normalized) -> C (redirect).
  for (const [from, steps] of renames) {
    const chain = [...steps];
    for (let next = renames.get(chain.at(-1) as string); next !== undefined && chain.length < 5; next = renames.get(chain.at(-1) as string)) {
      chain.push(...next);
    }
    renames.set(from, chain);
  }
  const thumbnails = new Map<string, ImageThumbnail>();
  const pages = query["pages"];
  for (const entry of Object.values(typeof pages === "object" && pages !== null ? pages : {})) {
    const page = entry as { title?: unknown; imageinfo?: { thumburl?: unknown; thumbwidth?: unknown; thumbheight?: unknown }[] };
    const info = page?.imageinfo?.[0];
    if (typeof page?.title !== "string" || info === undefined) continue;
    const { thumburl, thumbwidth, thumbheight } = info;
    if (typeof thumburl !== "string" || !thumburl.startsWith("https://")) continue;
    if (!Number.isInteger(thumbwidth) || !Number.isInteger(thumbheight) || (thumbwidth as number) <= 0 || (thumbheight as number) <= 0) continue;
    thumbnails.set(page.title, { url: thumburl, width: thumbwidth as number, height: thumbheight as number });
  }
  return { renames, thumbnails };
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
