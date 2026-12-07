/** Leaguepedia MediaWiki `imageinfo` thumbnails (ADR 0013): parsing, batching and the shared throttle/backoff. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LeaguepediaError, createLeaguepediaClient } from "../../src/leaguepedia/client.ts";

const json = (value: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" }, ...init });

interface Call {
  url: URL;
  headers: Headers;
  at: number;
}

function harness(responders: (Response | Error | ((url: URL) => Response))[], minIntervalMs = 0) {
  let clock = 5_000_000;
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const queue = [...responders];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, headers: new Headers(init?.headers), at: clock });
    const next = queue.shift();
    if (next === undefined) throw new Error("fake fetch: no response queued");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(url) : next;
  }) as typeof fetch;
  const client = createLeaguepediaClient({
    minIntervalMs,
    fetch: fakeFetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  return { client, calls, sleeps };
}

const page = (title: string, width: number, height: number, url = `https://static.wikia.nocookie.net/thumb/${encodeURIComponent(title)}.png`) => ({
  title,
  imageinfo: [{ thumburl: url, thumbwidth: width, thumbheight: height, url: "https://static.wikia.nocookie.net/full.png" }],
});

describe("imageThumbnails", () => {
  it("asks imageinfo for the thumbnail URL at the given width and maps the answer to the requested file names", async () => {
    const { client, calls } = harness([
      json({ query: { pages: { "10": page("File:Caps 2026 Summer.png", 400, 533), "11": page("File:Rekkles.jpg", 400, 400) } } }),
    ]);
    const result = await client.imageThumbnails(["Caps 2026 Summer.png", "Rekkles.jpg"], 400);

    assert.equal(calls.length, 1);
    const params = calls[0]!.url.searchParams;
    assert.equal(calls[0]!.url.origin + calls[0]!.url.pathname, "https://lol.fandom.com/api.php");
    assert.equal(params.get("action"), "query");
    assert.equal(params.get("format"), "json");
    assert.equal(params.get("prop"), "imageinfo");
    assert.equal(params.get("iiprop"), "url");
    assert.equal(params.get("iiurlwidth"), "400");
    assert.equal(params.get("titles"), "File:Caps 2026 Summer.png|File:Rekkles.jpg");
    assert.match(calls[0]!.headers.get("user-agent") ?? "", /FantasyCarry/);

    assert.deepEqual([...result.keys()].sort(), ["Caps 2026 Summer.png", "Rekkles.jpg"]);
    assert.deepEqual(result.get("Caps 2026 Summer.png"), {
      url: "https://static.wikia.nocookie.net/thumb/File%3ACaps%202026%20Summer.png.png",
      width: 400,
      height: 533,
    });
    assert.equal(result.get("Rekkles.jpg")?.height, 400);
  });

  it("follows normalized and redirected titles back to the requested name, and skips missing files", async () => {
    const { client } = harness([
      json({
        query: {
          normalized: [{ from: "File:Some_Player.png", to: "File:Some Player.png" }],
          redirects: [{ from: "File:Old Name.png", to: "File:New Name.png" }],
          pages: {
            "20": page("File:Some Player.png", 400, 500),
            "21": page("File:New Name.png", 400, 450),
            "-1": { title: "File:Gone.png", missing: "" },
            "22": { title: "File:No Info.png", known: "" },
          },
        },
      }),
    ]);
    const result = await client.imageThumbnails(["Some_Player.png", "Old Name.png", "Gone.png", "No Info.png"], 400);
    assert.deepEqual([...result.keys()].sort(), ["Old Name.png", "Some_Player.png"]);
    assert.equal(result.get("Some_Player.png")?.height, 500);
    assert.equal(result.get("Old Name.png")?.height, 450);
  });

  it("splits more than 50 files into batches of 50 and answers an empty list without a request", async () => {
    const files = Array.from({ length: 120 }, (_, i) => `P${i}.png`);
    const { client, calls } = harness(
      [0, 1, 2].map(() => (url: URL) => {
        const titles = (url.searchParams.get("titles") ?? "").split("|");
        return json({ query: { pages: Object.fromEntries(titles.map((title, i) => [String(i + 1), page(title, 400, 500)])) } });
      }),
    );
    const result = await client.imageThumbnails(files, 400);
    assert.deepEqual(calls.map((call) => (call.url.searchParams.get("titles") ?? "").split("|").length), [50, 50, 20]);
    assert.equal(result.size, 120);

    const none = harness([]);
    assert.equal((await none.client.imageThumbnails([], 400)).size, 0);
    assert.equal(none.calls.length, 0);
  });

  it("shares the client's throttle and retries 429 with Retry-After like cargo queries", async () => {
    const { client, calls, sleeps } = harness(
      [
        new Response("slow down", { status: 429, headers: { "retry-after": "3" } }),
        json({ query: { pages: { "1": page("File:A.png", 400, 500) } } }),
        json({ query: { pages: { "2": page("File:B.png", 400, 500) } } }),
      ],
      1500,
    );
    await client.imageThumbnails(["A.png"], 400);
    assert.deepEqual(sleeps, [3000], "the Retry-After wait, which already exceeds the minimum interval");
    assert.equal(calls.length, 2);
    await client.imageThumbnails(["B.png"], 400);
    assert.deepEqual(sleeps, [3000, 1500], "the next request waits for the minimum interval");
    assert.equal(calls[2]!.at - calls[1]!.at, 1500);
  });

  it("rejects a thumbnail that is not an https URL and an API error with a LeaguepediaError", async () => {
    const { client } = harness([json({ query: { pages: { "1": page("File:A.png", 400, 500, "http://example.test/a.png") } } })]);
    assert.equal((await client.imageThumbnails(["A.png"], 400)).size, 0, "non-https thumbnails are ignored");

    const failing = harness([json({ error: { code: "badtitle", info: "Bad title" } })]);
    await assert.rejects(failing.client.imageThumbnails(["A.png"], 400), (error: unknown) => {
      assert.ok(error instanceof LeaguepediaError);
      assert.equal(error.code, "badtitle");
      return true;
    });

    const malformed = harness([json({ nothing: true })]);
    await assert.rejects(malformed.client.imageThumbnails(["A.png"], 400), /unexpected_response/);
  });
});
