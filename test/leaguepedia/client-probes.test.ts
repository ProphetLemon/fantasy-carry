import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLeaguepediaClient, LeaguepediaError } from "../../src/leaguepedia/client.ts";

function rows(n: number, start = 0) {
  return Array.from({ length: n }, (_, i) => ({ title: { N: String(start + i), "N__precision": "0", Empty: null } }));
}

function harness(responses: Array<() => Response>) {
  const urls: URL[] = [];
  const headers: Record<string, string>[] = [];
  const sleeps: number[] = [];
  let clock = 0;
  let i = 0;
  const client = (opts: Record<string, unknown> = {}) =>
    createLeaguepediaClient({
      fetch: (async (url: string, init: RequestInit) => {
        urls.push(new URL(url));
        headers.push(init.headers as Record<string, string>);
        const next = responses[Math.min(i++, responses.length - 1)];
        return next();
      }) as typeof fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
      ...opts,
    });
  return { client, urls, headers, sleeps };
}

const json = (body: unknown, init: ResponseInit = {}) => () => new Response(JSON.stringify(body), init);

describe("S2 client probes", () => {
  it("page exactly full triggers one extra request and stops at the empty page", async () => {
    const h = harness([json({ cargoquery: rows(2) }), json({ cargoquery: rows(2, 2) }), json({ cargoquery: [] })]);
    const out = await h.client({ pageSize: 2 }).cargoQuery({ tables: "T", fields: "T.N=N" });
    assert.equal(out.length, 4);
    assert.deepEqual(h.urls.map((u) => u.searchParams.get("offset")), ["0", "2", "4"]);
    assert.ok(h.urls.every((u) => u.searchParams.get("limit") === "2"));
    assert.ok(h.urls.every((u) => u.origin + u.pathname === "https://lol.fandom.com/api.php"));
    assert.ok(h.urls.every((u) => u.searchParams.get("action") === "cargoquery" && u.searchParams.get("format") === "json"));
    assert.deepEqual(out[0], { N: "0", Empty: "" });
  });

  it("sends a descriptive User-Agent", async () => {
    const h = harness([json({ cargoquery: [] })]);
    await h.client().cargoQuery({ tables: "T", fields: "T.N=N" });
    assert.match(h.headers[0]["User-Agent"], /FantasyCarry/);
  });

  it("enforces the minimum interval between request starts", async () => {
    const h = harness([json({ cargoquery: rows(1) })]);
    const c = h.client({ minIntervalMs: 3000 });
    await c.cargoQuery({ tables: "T", fields: "T.N=N" });
    await c.cargoQuery({ tables: "T", fields: "T.N=N" });
    assert.deepEqual(h.sleeps, [3000]);
  });

  it("retries ratelimited with exponential backoff then succeeds", async () => {
    const rl = json({ error: { code: "ratelimited", info: "slow down" } });
    const h = harness([rl, () => new Response("x", { status: 503 }), json({ cargoquery: rows(1) })]);
    const out = await h.client({ minIntervalMs: 0 }).cargoQuery({ tables: "T", fields: "T.N=N" });
    assert.equal(out.length, 1);
    assert.deepEqual(h.sleeps, [2000, 4000]);
  });

  it("honours Retry-After on 429", async () => {
    const h = harness([() => new Response("", { status: 429, headers: { "retry-after": "7" } }), json({ cargoquery: [] })]);
    await h.client({ minIntervalMs: 0 }).cargoQuery({ tables: "T", fields: "T.N=N" });
    assert.deepEqual(h.sleeps, [7000]);
  });

  it("gives up after maxRetries with the API code", async () => {
    const h = harness([json({ error: { code: "ratelimited", info: "slow" } })]);
    await assert.rejects(
      h.client({ minIntervalMs: 0, maxRetries: 2 }).cargoQuery({ tables: "T", fields: "T.N=N", where: 'T.N="1"' }),
      (e: unknown) => e instanceof LeaguepediaError && e.code === "ratelimited",
    );
    assert.equal(h.urls.length, 3);
    assert.deepEqual(h.sleeps, [2000, 4000]);
  });

  it("backoff is capped at 60 s", async () => {
    const h = harness([() => new Response("", { status: 500 })]);
    await assert.rejects(h.client({ minIntervalMs: 0, maxRetries: 8 }).cargoQuery({ tables: "T", fields: "T.N=N" }));
    assert.deepEqual(h.sleeps, [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  });

  it("does not retry a 4xx other than 429", async () => {
    const h = harness([() => new Response("", { status: 404, statusText: "Not Found" })]);
    await assert.rejects(h.client({ minIntervalMs: 0 }).cargoQuery({ tables: "T", fields: "T.N=N" }), /http_404/);
    assert.equal(h.urls.length, 1);
  });

  it("retries network errors (TypeError)", async () => {
    let n = 0;
    const c = createLeaguepediaClient({
      minIntervalMs: 0,
      sleep: async () => undefined,
      fetch: (async () => {
        if (n++ === 0) throw new TypeError("fetch failed");
        return new Response(JSON.stringify({ cargoquery: [] }));
      }) as typeof fetch,
    });
    assert.deepEqual(await c.cargoQuery({ tables: "T", fields: "T.N=N" }), []);
    assert.equal(n, 2);
  });
});
