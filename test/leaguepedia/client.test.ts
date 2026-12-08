import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LeaguepediaError,
  cargoString,
  createLeaguepediaClient,
} from "../../src/leaguepedia/client.ts";
import type { LeaguepediaClientOptions } from "../../src/leaguepedia/client.ts";

type Responder = Response | Error | (() => Response | Error);

interface RecordedCall {
  url: URL;
  headers: Headers;
  at: number;
}

/** Fake fetch/sleep/now trio: a virtual clock that only advances through sleep(). */
function harness(responders: Responder[], options: LeaguepediaClientOptions = {}) {
  let clock = 1_000_000;
  const calls: RecordedCall[] = [];
  const sleeps: number[] = [];
  const queue = [...responders];

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
      at: clock,
    });
    const next = queue.shift();
    if (next === undefined) throw new Error("fake fetch: no response queued");
    const result = typeof next === "function" ? next() : next;
    if (result instanceof Error) throw result;
    return result;
  }) as typeof fetch;

  const client = createLeaguepediaClient({
    minIntervalMs: 0,
    fetch: fakeFetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    ...options,
  });
  return { client, calls, sleeps, remaining: () => queue.length };
}

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function page(rows: Array<Record<string, string>>): Response {
  return json({ cargoquery: rows.map((title) => ({ title })) });
}

function rows(count: number, prefix = "r"): Array<Record<string, string>> {
  return Array.from({ length: count }, (_, i) => ({ Id: `${prefix}${i}` }));
}

const QUERY = { tables: "MatchSchedule=MS", fields: "MS.MatchId=MatchId" };

describe("createLeaguepediaClient request", () => {
  it("sends a GET with cargo params, paging params and a descriptive User-Agent", async () => {
    const h = harness([page([])]);
    await h.client.cargoQuery({
      tables: "MatchSchedule=MS,Tournaments=T",
      fields: "MS.MatchId=MatchId,MS.Team1=Team1",
      where: 'T.Year="2026"',
      joinOn: "MS.OverviewPage=T.OverviewPage",
      groupBy: "MS.MatchId",
      orderBy: "MS.DateTime_UTC",
    });

    assert.equal(h.calls.length, 1);
    const { url, headers } = h.calls[0]!;
    assert.equal(url.origin + url.pathname, "https://lol.fandom.com/api.php");
    const p = url.searchParams;
    assert.equal(p.get("action"), "cargoquery");
    assert.equal(p.get("format"), "json");
    assert.equal(p.get("tables"), "MatchSchedule=MS,Tournaments=T");
    assert.equal(p.get("fields"), "MS.MatchId=MatchId,MS.Team1=Team1");
    assert.equal(p.get("where"), 'T.Year="2026"');
    assert.equal(p.get("join_on"), "MS.OverviewPage=T.OverviewPage");
    assert.equal(p.get("group_by"), "MS.MatchId");
    assert.equal(p.get("order_by"), "MS.DateTime_UTC");
    assert.equal(p.get("limit"), "500");
    assert.equal(p.get("offset"), "0");
    assert.equal(
      headers.get("user-agent"),
      "FantasyCarry/0.1 (open-source fan project; esports data ingestion)",
    );
  });

  it("omits optional params that were not given and honors baseUrl, userAgent and pageSize", async () => {
    const h = harness([page([])], {
      baseUrl: "https://example.test/api.php",
      userAgent: "TestAgent/1.0",
      pageSize: 50,
    });
    await h.client.cargoQuery(QUERY);

    const { url, headers } = h.calls[0]!;
    assert.equal(url.origin + url.pathname, "https://example.test/api.php");
    for (const key of ["where", "join_on", "group_by", "order_by"]) {
      assert.equal(url.searchParams.has(key), false, `${key} must be absent`);
    }
    assert.equal(url.searchParams.get("limit"), "50");
    assert.equal(headers.get("user-agent"), "TestAgent/1.0");
  });
});

describe("createLeaguepediaClient response", () => {
  it("unwraps title objects, drops __precision keys and keeps values as strings", async () => {
    const h = harness([
      page([
        { MatchId: "LES_1", Team1: "Movistar KOI Fénix", DateTimeUTC__precision: "0", BestOf: "3" },
        { MatchId: "LES_2", Team1: "Karmine Corp Blue", DateTimeUTC__precision: "0", BestOf: "" },
      ]),
    ]);
    const result = await h.client.cargoQuery(QUERY);

    assert.deepEqual(result, [
      { MatchId: "LES_1", Team1: "Movistar KOI Fénix", BestOf: "3" },
      { MatchId: "LES_2", Team1: "Karmine Corp Blue", BestOf: "" },
    ]);
  });

  it("throws unexpected_response when a 200 body has no cargoquery array", async () => {
    const h = harness([json({ batchcomplete: "" })]);
    await assert.rejects(
      () => h.client.cargoQuery(QUERY),
      (err: unknown) => {
        assert.ok(err instanceof LeaguepediaError);
        assert.equal(err.code, "unexpected_response");
        return true;
      },
    );
    assert.equal(h.calls.length, 1, "must not retry");
  });
});

describe("createLeaguepediaClient pagination", () => {
  it("keeps requesting with offset += pageSize until a short page and concatenates rows", async () => {
    const h = harness([page(rows(3, "a")), page(rows(3, "b")), page(rows(1, "c"))], {
      pageSize: 3,
    });
    const result = await h.client.cargoQuery(QUERY);

    assert.deepEqual(
      h.calls.map((c) => c.url.searchParams.get("offset")),
      ["0", "3", "6"],
    );
    assert.deepEqual(
      result.map((r) => r.Id),
      ["a0", "a1", "a2", "b0", "b1", "b2", "c0"],
    );
  });

  it("requests one more page when the last page is exactly full, then stops on the empty page", async () => {
    const h = harness([page(rows(2)), page([])], { pageSize: 2 });
    const result = await h.client.cargoQuery(QUERY);

    assert.equal(result.length, 2);
    assert.equal(h.calls.length, 2);
  });

  it("stops after a single request when the first page is short", async () => {
    const h = harness([page(rows(2))], { pageSize: 5 });
    await h.client.cargoQuery(QUERY);
    assert.equal(h.calls.length, 1);
  });
});

describe("createLeaguepediaClient throttling", () => {
  it("spaces the start of consecutive requests by at least minIntervalMs, across calls", async () => {
    const h = harness([page(rows(1)), page([]), page(rows(1)), page([])], {
      minIntervalMs: 1500,
      pageSize: 1,
    });
    await h.client.cargoQuery(QUERY); // two requests (full page, then empty page)
    await h.client.cargoQuery(QUERY); // two more requests in a separate call

    assert.equal(h.calls.length, 4);
    for (let i = 1; i < h.calls.length; i++) {
      assert.ok(
        h.calls[i]!.at - h.calls[i - 1]!.at >= 1500,
        `request ${i} started ${h.calls[i]!.at - h.calls[i - 1]!.at}ms after the previous one`,
      );
    }
  });

  it("does not sleep when enough time already passed since the last request start", async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const client = createLeaguepediaClient({
      minIntervalMs: 1000,
      fetch: (async () => page([])) as typeof fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
    });
    await client.cargoQuery(QUERY);
    clock += 5000;
    await client.cargoQuery(QUERY);
    assert.deepEqual(sleeps, []);
  });

  it("serializes overlapping calls so request starts stay spaced", async () => {
    const h = harness([page([]), page([])], { minIntervalMs: 1500 });
    await Promise.all([h.client.cargoQuery(QUERY), h.client.cargoQuery(QUERY)]);

    assert.equal(h.calls.length, 2);
    assert.ok(h.calls[1]!.at - h.calls[0]!.at >= 1500);
  });
});

describe("createLeaguepediaClient retries", () => {
  const rateLimited = () =>
    json({ error: { code: "ratelimited", info: "You've exceeded your rate limit." } });

  it("retries on an API-level ratelimited error with exponential backoff, then succeeds", async () => {
    const h = harness([rateLimited(), rateLimited(), page(rows(1))]);
    const result = await h.client.cargoQuery(QUERY);

    assert.equal(result.length, 1);
    assert.equal(h.calls.length, 3);
    assert.deepEqual(h.sleeps, [2000, 4000]);
  });

  it("retries on HTTP 429", async () => {
    const h = harness([new Response("slow down", { status: 429 }), page(rows(1))]);
    const result = await h.client.cargoQuery(QUERY);
    assert.equal(result.length, 1);
    assert.deepEqual(h.sleeps, [2000]);
  });

  it("retries on HTTP 5xx", async () => {
    const h = harness([
      new Response("bad gateway", { status: 502 }),
      new Response("unavailable", { status: 503 }),
      page(rows(1)),
    ]);
    const result = await h.client.cargoQuery(QUERY);
    assert.equal(result.length, 1);
    assert.equal(h.calls.length, 3);
  });

  it("retries on network errors from fetch", async () => {
    const h = harness([new TypeError("fetch failed"), page(rows(1))]);
    const result = await h.client.cargoQuery(QUERY);
    assert.equal(result.length, 1);
    assert.deepEqual(h.sleeps, [2000]);
  });

  it("caps the backoff at 60 seconds", async () => {
    const h = harness(
      [...Array.from({ length: 7 }, rateLimited), page(rows(1))],
      { maxRetries: 7 },
    );
    await h.client.cargoQuery(QUERY);
    assert.deepEqual(h.sleeps, [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  });

  it("honors a numeric Retry-After header (seconds) instead of the computed backoff", async () => {
    const h = harness([
      new Response("slow down", { status: 429, headers: { "retry-after": "7" } }),
      page(rows(1)),
    ]);
    await h.client.cargoQuery(QUERY);
    assert.deepEqual(h.sleeps, [7000]);
  });

  it("gives up on a request that does not answer within timeoutMs, retries it, then fails with a timeout", async () => {
    let calls = 0;
    // A server that never answers: the request ends only when its signal aborts.
    const hanging = ((_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return; // no signal: hangs for good, and the test times out
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }) as typeof fetch;
    const client = createLeaguepediaClient({ minIntervalMs: 0, maxRetries: 1, timeoutMs: 20, fetch: hanging, sleep: async () => {} });
    await assert.rejects(
      () => client.cargoQuery(QUERY),
      (err: unknown) => {
        assert.ok(err instanceof LeaguepediaError);
        assert.equal(err.code, "timeout");
        assert.equal(err.tables, "MatchSchedule=MS");
        return true;
      },
    );
    assert.equal(calls, 2, "1 initial attempt + 1 retry");
  });

  it("gives up after maxRetries retries with a LeaguepediaError carrying code and query context", async () => {
    const h = harness(
      Array.from({ length: 3 }, rateLimited),
      { maxRetries: 2 },
    );
    await assert.rejects(
      () => h.client.cargoQuery({ ...QUERY, where: 'MS.Tab="Week 1"' }),
      (err: unknown) => {
        assert.ok(err instanceof LeaguepediaError);
        assert.equal(err.code, "ratelimited");
        assert.match(err.info, /rate limit/);
        assert.equal(err.tables, "MatchSchedule=MS");
        assert.equal(err.where, 'MS.Tab="Week 1"');
        return true;
      },
    );
    assert.equal(h.calls.length, 3, "1 initial attempt + 2 retries");
    assert.equal(h.remaining(), 0);
  });

  it("gives up on persistent network errors with a LeaguepediaError", async () => {
    const h = harness(
      [new TypeError("fetch failed"), new TypeError("fetch failed")],
      { maxRetries: 1 },
    );
    await assert.rejects(
      () => h.client.cargoQuery(QUERY),
      (err: unknown) => {
        assert.ok(err instanceof LeaguepediaError);
        assert.equal(err.code, "network_error");
        return true;
      },
    );
  });

  it("throws immediately on a non-retryable API error, without retrying", async () => {
    const h = harness([
      json({ error: { code: "mwexception", info: 'Unknown field "Nope"' } }),
    ]);
    await assert.rejects(
      () => h.client.cargoQuery({ ...QUERY, where: 'MS.Nope="x"' }),
      (err: unknown) => {
        assert.ok(err instanceof LeaguepediaError);
        assert.equal(err.code, "mwexception");
        assert.equal(err.info, 'Unknown field "Nope"');
        assert.equal(err.tables, "MatchSchedule=MS");
        assert.equal(err.where, 'MS.Nope="x"');
        assert.match(err.message, /mwexception/);
        return true;
      },
    );
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.sleeps, []);
  });

  it("throws immediately on a non-retryable 4xx", async () => {
    const h = harness([new Response("forbidden", { status: 403 })]);
    await assert.rejects(
      () => h.client.cargoQuery(QUERY),
      (err: unknown) => {
        assert.ok(err instanceof LeaguepediaError);
        assert.equal(err.code, "http_403");
        return true;
      },
    );
    assert.equal(h.calls.length, 1);
  });
});

describe("cargoString", () => {
  it("wraps plain text in double quotes", () => {
    assert.equal(cargoString("LES/2026 Season/Spring Split"), '"LES/2026 Season/Spring Split"');
  });

  it("escapes double quotes and backslashes", () => {
    assert.equal(cargoString('a"b\\c'), '"a\\"b\\\\c"');
  });

  it("leaves non-ASCII characters and apostrophes untouched", () => {
    assert.equal(cargoString("Fénix d'Ça"), `"Fénix d'Ça"`);
  });
});
