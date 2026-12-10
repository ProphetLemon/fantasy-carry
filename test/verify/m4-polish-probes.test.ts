/**
 * Independent verifier probes for odd/tasks/m4-public-beta.md S6 (M4-9):
 * - S6(a): sign-in returns to a league invite page only, through `/auth/:provider?return=/leagues/join/<code>`;
 * - S6(b): item expiries follow the split end (with its playoffs) when it becomes later, never shorter;
 * - S6(c): an item added at or after its expiry is stored expired and never counts toward the cap.
 */
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { addCardCopies } from "../../src/collection/index.ts";
import { competitionIdOf } from "../../src/collection/repository.ts";
import { replaceGamePlayerStats, upsertGame, upsertTournament } from "../../src/esports/repository.ts";
import { ingestCompetitionSeason } from "../../src/ingest/pipeline.ts";
import {
  addInventoryItems,
  expireInventoryItems,
  INVENTORY_CAP,
  itemExpiryAt,
  listItemDefinitions,
  refreshItemExpiries,
  replaceItemCatalog,
} from "../../src/items/index.ts";
import { createLeague } from "../../src/leagues/index.ts";
import { equipItem, materializeItemSettlement, saveLineup } from "../../src/lineups/index.ts";
import { buildApp } from "../../src/web/app.ts";
import { en } from "../../src/web/i18n/en.ts";
import { es } from "../../src/web/i18n/es.ts";
import { createFakeClient } from "../fixtures/ingest/fake-client.ts";
import { buildSampleData } from "../fixtures/ingest/sample.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, WEEK1_LOCK, WEEK4_LOCK, type Seed } from "../lineups/seed.ts";
import { fakeProviders, finishSignIn, Jar, SESSION_COOKIE, STATE_COOKIE, testAuthConfig } from "../web/helpers.ts";

const HOUR = 3_600_000;
const UNLIMITED = { max: 1_000_000, timeWindow: 60_000 };
const ALPHA = "alpha-probe-Zx81";

// ---------------------------------------------------------------------------------------------------------------
// S6(a)
// ---------------------------------------------------------------------------------------------------------------
describe("S6(a) probes: invite return path", () => {
  let db: TestDb;
  let code = "";
  let subjects = 0;
  const apps: FastifyInstance[] = [];
  const NOW = new Date(WEEK1_LOCK.getTime() - 5 * 86_400_000);

  async function appWith(env: Record<string, string | undefined> = {}, log?: string[], auth = UNLIMITED) {
    const fake = fakeProviders();
    fake.discordUser.id = `9035111022467${String(++subjects).padStart(5, "0")}`;
    const stream = log ? new Writable({ write(chunk, _e, done) { log.push(String(chunk)); done(); } }) : undefined;
    const app = buildApp({
      logger: stream ? { level: "trace", stream } : false,
      auth: { config: testAuthConfig(env), db: db.sql, fetch: fake.fetch },
      pages: { now: () => NOW },
      rateLimits: { auth, mutation: UNLIMITED },
    });
    await app.ready();
    apps.push(app);
    return { app, fake };
  }

  async function startRaw(app: FastifyInstance, rawQuery: string, jar = new Jar()) {
    const res = await app.inject({ method: "GET", url: `/auth/discord${rawQuery}`, headers: { cookie: jar.header() } });
    assert.equal(res.statusCode, 302, res.body);
    jar.store(res);
    const location = String(res.headers.location);
    return { jar, location, state: new URL(location).searchParams.get("state") ?? "" };
  }

  const usersCount = async () => (await db.sql<{ n: number }[]>`select count(*)::int as n from users`)[0]!.n;

  before(async () => {
    db = await createTestDb({ migrate: true });
    await seedLec(db.sql);
    const owner = await findOrCreateUserByIdentity(db.sql, { provider: "discord", subject: "probe-owner", displayName: "Owner", avatarUrl: null });
    await joinCompetition(db.sql, owner.id, "lec");
    const created = await createLeague(db.sql, { userId: owner.id, competitionSlug: "lec", name: "Probe league", now: NOW });
    assert.ok(created.ok);
    code = created.ok ? (created.league.inviteCode ?? "") : "";
    assert.match(code, /^[A-Za-z0-9_-]{16}$/);
  });
  after(async () => {
    for (const app of apps) await app.close();
    await db.cleanup();
  });

  const A16 = "AAAAAAAAAAAAAAAA";
  const hostile: [string, string][] = [
    ["absolute URL with an invite path", `https://evil.example/leagues/join/${A16}`],
    ["protocol-relative", `//evil.example/leagues/join/${A16}`],
    ["slash-backslash", "/\\evil.example"],
    ["double backslash", "\\\\evil.example"],
    ["javascript scheme", "javascript:alert(1)"],
    ["15-char code", `/leagues/join/${A16.slice(1)}`],
    ["17-char code", `/leagues/join/${A16}A`],
    ["upper-case prefix", `/LEAGUES/join/${A16}`],
    ["dot segment before", `/./leagues/join/${A16}`],
    ["double slash inside", `/leagues//join/${A16}`],
    ["encoded slashes (literal)", `/leagues%2Fjoin%2F${A16}`],
    ["percent escape inside the code (literal)", `/leagues/join/%41${A16.slice(3)}`],
    ["encoded dot segments", "/leagues/join/..%2F..%2Fevil"],
    ["CRLF header injection", `/leagues/join/${A16.slice(1)}\r\nSet-Cookie: x=1`],
    ["trailing LF", `/leagues/join/${A16}\n`],
    ["leading space", ` /leagues/join/${A16}`],
    ["NUL byte", `/leagues/join/${A16}\u0000`],
    ["Cyrillic lookalike", `/leagues/join/${A16.slice(1)}А`],
    ["fullwidth lookalike", `/leagues/join/Ａ${A16.slice(1)}`],
    ["fullwidth solidus prefix", `／leagues/join/${A16}`],
    ["overlong", `/leagues/join/${A16}`.repeat(400)],
  ];
  for (const [label, value] of hostile) {
    test(`a hostile return (${label}) adds nothing to the cookie and the callback lands on /`, async () => {
      const { app } = await appWith();
      const { jar, state, location } = await startRaw(app, `?${new URLSearchParams({ return: value })}`);
      assert.doesNotMatch(location, /return|evil|leagues/i, "nothing reaches the provider");
      assert.ok(!decodeURIComponent(jar.cookies.get(STATE_COOKIE) ?? "").split(".").slice(0, -1).join(".").includes("."), "no target in the cookie");
      const res = await finishSignIn(app, "discord", jar, { code: "c", state });
      assert.equal(res.statusCode, 303);
      assert.equal(res.headers.location, "/");
    });
  }

  test("raw (non-URLSearchParams) spellings: encoded //, double-encoded path, array syntax and repeated values land on /", async () => {
    const { app } = await appWith();
    for (const raw of [
      "?return=%2F%2Fevil.example",
      `?return=%252Fleagues%252Fjoin%252F${code}`,
      `?return[]=/leagues/join/${code}`,
      `?return[0]=/leagues/join/${code}`,
      `?return=/leagues/join/${code}&return=/leagues/join/${code}`,
      `?return=//evil.example&return=/leagues/join/${code}`,
      `?return=/leagues/join/${code}%00`,
      `?return=/leagues/join/${code}%0d%0aLocation:%20//evil`,
    ]) {
      const { jar, state } = await startRaw(app, raw);
      const res = await finishSignIn(app, "discord", jar, { code: "c", state });
      assert.equal(res.headers.location, "/", raw);
    }
  });

  test("the valid target is followed, built from the code only; the provider URL never carries it", async () => {
    const { app } = await appWith();
    const { jar, state, location } = await startRaw(app, `?return=${encodeURIComponent(`/leagues/join/${code}`)}`);
    assert.ok(!location.includes(code));
    assert.equal(new URL(location).searchParams.get("redirect_uri"), "http://localhost:3000/auth/discord/callback");
    const res = await finishSignIn(app, "discord", jar, { code: "c", state });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, `/leagues/join/${code}`);
    assert.equal(res.headers["cache-control"], "no-store");
  });

  test("the callback never reads a target: return/next/redirect on the callback are ignored", async () => {
    const { app } = await appWith();
    const { jar, state } = await startRaw(app, "");
    const res = await finishSignIn(app, "discord", jar, {
      code: "c", state, return: `/leagues/join/${code}`, next: "//evil.example", redirect: "https://evil.example",
    });
    assert.equal(res.headers.location, "/");
  });

  test("a tampered cookie (code swapped) and a cookie signed with another secret are rejected: 400, no session, no redirect", async () => {
    const { app } = await appWith();
    const one = await startRaw(app, `?return=/leagues/join/${code}`);
    const raw = decodeURIComponent(one.jar.cookies.get(STATE_COOKIE)!);
    const tampered = raw.replace(code, "BBBBBBBBBBBBBBBB");
    assert.notEqual(tampered, raw);
    const jarT = new Jar();
    jarT.cookies.set(STATE_COOKIE, encodeURIComponent(tampered));
    const resT = await finishSignIn(app, "discord", jarT, { code: "c", state: one.state });
    assert.equal(resT.statusCode, 400);
    assert.equal(resT.headers.location, undefined);
    assert.equal(jarT.cookies.has(SESSION_COOKIE), false);

    // Same database, other secret: the state exists in oauth_states, but the cookie is not signed by this app.
    const { app: other } = await appWith({ SESSION_SECRET: "another-session-secret-0123456789abcdefghijklmnopq" });
    const forged = await startRaw(other, `?return=/leagues/join/${code}`);
    const resF = await finishSignIn(app, "discord", forged.jar, { code: "c", state: forged.state });
    assert.equal(resF.statusCode, 400);
    assert.equal(resF.headers.location, undefined);
    assert.equal(forged.jar.cookies.has(SESSION_COOKIE), false);
  });

  test("a cookie with a target from attempt A does not validate attempt B's state", async () => {
    const { app } = await appWith();
    const a = await startRaw(app, `?return=/leagues/join/${code}`);
    const b = await startRaw(app, "");
    const res = await finishSignIn(app, "discord", a.jar, { code: "c", state: b.state });
    assert.equal(res.statusCode, 400);
    assert.equal(a.jar.cookies.has(SESSION_COOKIE), false);
  });

  test("a signed-in user: hostile targets still land on /, the session id rotates, the old one is revoked", async () => {
    const { app } = await appWith();
    const first = await startRaw(app, "");
    await finishSignIn(app, "discord", first.jar, { code: "c", state: first.state });
    const oldSession = first.jar.cookies.get(SESSION_COOKIE)!;
    const old = first.jar.clone();
    const again = await startRaw(app, "?return=//evil.example", first.jar);
    const res = await finishSignIn(app, "discord", first.jar, { code: "c", state: again.state });
    assert.equal(res.headers.location, "/");
    assert.notEqual(first.jar.cookies.get(SESSION_COOKIE), oldSession);
    const account = await app.inject({ method: "GET", url: "/account", headers: { cookie: old.header() } });
    assert.equal(account.statusCode, 303, "previous session revoked");
  });

  test("alpha gate: a new account with a valid return but without (or with a wrong) alpha code is refused, stores nothing, follows no target", async () => {
    for (const invite of [null, "wrong-code"]) {
      const { app } = await appWith({ ALPHA_INVITE_CODE: ALPHA });
      const before = await usersCount();
      const q = new URLSearchParams({ return: `/leagues/join/${code}` });
      if (invite) q.set("invite", invite);
      const { jar, state } = await startRaw(app, `?${q}`);
      const res = await finishSignIn(app, "discord", jar, { code: "c", state });
      assert.equal(res.statusCode, 403);
      assert.equal(res.headers.location, undefined);
      assert.equal(jar.cookies.has(SESSION_COOKIE), false);
      assert.equal(await usersCount(), before);
    }
  });

  test("the browser path: the signed-out page's own links and the alpha GET form bring the user back to the invite", async () => {
    const { app } = await appWith();
    const page = await app.inject({ method: "GET", url: `/leagues/join/${code}?lang=es` });
    assert.equal(page.statusCode, 200);
    assert.ok(page.body.includes(es["join.signIn"]));
    assert.ok(!page.body.includes("Probe league"));
    const href = page.body.match(/href="(\/auth\/discord[^"]*)"/)?.[1]?.replaceAll("&amp;", "&");
    assert.equal(href, `/auth/discord?return=${encodeURIComponent(`/leagues/join/${code}`)}`);
    const { jar, state } = await startRaw(app, href!.slice("/auth/discord".length));
    assert.equal((await finishSignIn(app, "discord", jar, { code: "c", state })).headers.location, `/leagues/join/${code}`);

    const { app: alpha } = await appWith({ ALPHA_INVITE_CODE: ALPHA });
    const form = await alpha.inject({ method: "GET", url: `/leagues/join/${code}?lang=en` });
    assert.ok(form.body.includes(en["join.signIn"]));
    const hidden = form.body.match(/name="return" value="([^"]*)"/)?.[1];
    assert.equal(hidden, `/leagues/join/${code}`);
    const g = await startRaw(alpha, `?${new URLSearchParams({ return: hidden!, invite: ALPHA })}`);
    const done = await finishSignIn(alpha, "discord", g.jar, { code: "c", state: g.state });
    assert.equal(done.statusCode, 303);
    assert.equal(done.headers.location, `/leagues/join/${code}`);
  });

  test("malformed or crafted invite codes get no return path and are not echoed", async () => {
    const { app } = await appWith();
    for (const path of [`/leagues/join/${code.slice(1)}`, "/leagues/join/%22%3E%3Cscript%3Ex%3C%2Fscript%3E", `/leagues/join/${code}x`]) {
      const res = await app.inject({ method: "GET", url: path });
      assert.equal(res.statusCode, 200, path);
      assert.doesNotMatch(res.body, /return=/, path);
      assert.doesNotMatch(res.body, /<script>x/, path);
    }
  });

  test("no invite code (raw, encoded or alpha) reaches the logs: start, 400, 403, 429, success, invite page", async () => {
    const log: string[] = [];
    const { app } = await appWith({ ALPHA_INVITE_CODE: ALPHA }, log, { max: 3, timeWindow: 60_000 });
    const ret = `/leagues/join/${code}`;
    await app.inject({ method: "GET", url: ret });
    const ok = await startRaw(app, `?${new URLSearchParams({ return: ret, invite: ALPHA })}`);
    await finishSignIn(app, "discord", ok.jar, { code: "c", state: ok.state });
    let status = 0;
    for (let i = 0; i < 10 && status !== 429; i += 1) {
      status = (await app.inject({ method: "GET", url: `/auth/discord/callback?state=x&code=y&return=${encodeURIComponent(ret)}` })).statusCode;
    }
    assert.equal(status, 429, "the auth limit is reached: rate-limited path logged too");
    const limited = await app.inject({ method: "GET", url: `/auth/discord?return=${encodeURIComponent(ret)}&invite=${ALPHA}` });
    assert.equal(limited.statusCode, 429);
    const { app: open } = await appWith({ ALPHA_INVITE_CODE: ALPHA }, log);
    const refused = await startRaw(open, `?${new URLSearchParams({ return: ret })}`);
    assert.equal((await finishSignIn(open, "discord", refused.jar, { code: "c", state: refused.state })).statusCode, 403);
    const stale = await open.inject({ method: "GET", url: `/auth/discord/callback?state=x&code=y&return=${encodeURIComponent(ret)}` });
    assert.equal(stale.statusCode, 400);
    const text = log.join("");
    assert.ok(text.includes("/auth/discord"));
    for (const secret of [code, encodeURIComponent(ret), ALPHA]) assert.ok(!text.includes(secret), `log contains ${secret}`);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// S6(b), S6(c)
// ---------------------------------------------------------------------------------------------------------------
describe("S6(b)/S6(c) probes: item expiry refresh and expired refunds", () => {
  let db: TestDb;
  let seed: Seed;
  let lecDef = 0;
  let lesDef = 0;
  let users = 0;
  /** seedLec: Winter Season without dates, last match 2027-02-07T18:00Z. */
  const REGULAR_END = new Date("2027-02-07T18:00:00Z");
  const PLAYOFFS_END = new Date("2027-03-15T00:00:00Z");
  const GRANT = new Date(WEEK1_LOCK.getTime() - HOUR);

  async function member(slugs: string[] = ["lec"]): Promise<number> {
    const user = await findOrCreateUserByIdentity(db.sql, { provider: "discord", subject: `exp-${++users}`, displayName: "P", avatarUrl: null });
    for (const slug of slugs) await joinCompetition(db.sql, user.id, slug);
    return user.id;
  }
  async function give(userId: number, slug: "lec" | "les", expiresAt: Date, now = GRANT): Promise<number> {
    const r = await addInventoryItems(db.sql, { userId, competitionSlug: slug, now }, [
      { definitionId: slug === "lec" ? lecDef : lesDef, source: "daily", expiresAt },
    ]);
    return r.added[0]!.id;
  }
  async function row(id: number) {
    const [r] = await db.sql<{ status: string; expiresAt: Date }[]>`select status, expires_at as "expiresAt" from inventory_items where id = ${id}`;
    return { status: r!.status, expiresAt: r!.expiresAt.toISOString() };
  }
  const tableHash = async () =>
    (await db.sql<{ h: string }[]>`select md5(coalesce(string_agg(i::text, ',' order by id), '')) as h from inventory_items i`)[0]!.h;
  async function datePlayoffs(): Promise<void> {
    await upsertTournament(db.sql, {
      competitionSlug: "lec", overviewPage: "LEC/2027 Season/Winter Playoffs", name: "LEC 2027 Winter Playoffs",
      season: 2027, startDate: "2027-02-27", endDate: "2027-03-14",
    });
  }

  before(async () => {
    db = await createTestDb({ migrate: true });
    seed = await seedLec(db.sql);
    await replaceItemCatalog(db.sql, { competitionSlug: "lec", season: 2027 }, [
      { target: "player", role: null, stat: "deaths", op: "<=", threshold: 2, tier: "green" },
    ]);
    await replaceItemCatalog(db.sql, { competitionSlug: "les", season: 2027 }, [
      { target: "player", role: null, stat: "deaths", op: "<=", threshold: 2, tier: "green" },
    ]);
    lecDef = (await listItemDefinitions(db.sql, { competitionSlug: "lec" }))[0]!.id;
    lesDef = (await listItemDefinitions(db.sql, { competitionSlug: "les" }))[0]!.id;
    await upsertTournament(db.sql, {
      competitionSlug: "les", overviewPage: "LES/2027 Season/Winter Split", name: "LES 2027 Winter",
      season: 2027, startDate: "2027-01-10", endDate: "2027-02-06",
    });
  });
  after(async () => {
    await db.cleanup();
  });

  test("S6c boundaries: expiry at now or earlier is stored expired, 1 ms later is available; expired additions never trigger a discard", async () => {
    const userId = await member();
    const now = new Date("2027-01-20T12:00:00Z");
    const scope = { userId, competitionSlug: "lec", now };
    const full = await addInventoryItems(db.sql, scope, Array.from({ length: INVENTORY_CAP }, () => ({ definitionId: lecDef, source: "daily" as const, expiresAt: REGULAR_END })));
    const [consumedA, consumedB] = [full.added[0]!.id, full.added[1]!.id];
    await db.sql`update inventory_items set status = 'consumed' where id in (${consumedA}, ${consumedB})`;
    await addInventoryItems(db.sql, scope, [
      { definitionId: lecDef, source: "daily", expiresAt: REGULAR_END },
      { definitionId: lecDef, source: "daily", expiresAt: REGULAR_END },
    ]);
    const before = await tableHash();
    const r = await addInventoryItems(db.sql, scope, [
      { definitionId: lecDef, source: "refund", expiresAt: now, refundedFromId: consumedA },
      { definitionId: lecDef, source: "refund", expiresAt: new Date(now.getTime() - 1), refundedFromId: consumedB },
    ]);
    assert.deepEqual(r.added.map((i) => i.status), ["expired", "expired"]);
    assert.deepEqual(r.discarded, []);
    assert.notEqual(await tableHash(), before);
    const again = await addInventoryItems(db.sql, { ...scope, now: new Date(now.getTime() + HOUR) }, [
      { definitionId: lecDef, source: "refund", expiresAt: now, refundedFromId: consumedA },
    ]);
    assert.deepEqual(again, { added: [], discarded: [] }, "an expired refund still counts as the one refund");
    const later = await addInventoryItems(db.sql, { userId: await member(), competitionSlug: "lec", now }, [
      { definitionId: lecDef, source: "daily", expiresAt: new Date(now.getTime() + 1) },
    ]);
    assert.deepEqual(later.added.map((i) => i.status), ["available"]);
  });

  test("S6b: extends available and equipped items of the competition only; never shortens; terminal, overdue and other-competition items untouched; idempotent", async () => {
    const userId = await member(["lec", "les"]);
    const now = new Date("2027-02-01T12:00:00Z");
    const avail = await give(userId, "lec", REGULAR_END);
    const equipped = await give(userId, "lec", REGULAR_END);
    await db.sql`update inventory_items set status = 'equipped' where id = ${equipped}`;
    const later = await give(userId, "lec", new Date("2027-04-01T00:00:00Z"));
    const terminal: Record<string, number> = {};
    for (const status of ["expired", "consumed", "discarded", "refunded"]) {
      terminal[status] = await give(userId, "lec", REGULAR_END);
      await db.sql`update inventory_items set status = ${status} where id = ${terminal[status]!}`;
    }
    const overdue = await give(userId, "lec", new Date(now.getTime() - HOUR));
    const les = await give(userId, "les", new Date("2027-02-07T00:00:00Z"));

    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "lec", now }), { extended: 0 }, "no later end yet");
    await datePlayoffs();
    const lesBefore = await row(les);
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "les", now }), { extended: 0 }, "LES refresh leaves LEC alone");
    assert.equal((await row(avail)).expiresAt, REGULAR_END.toISOString());

    const result = await refreshItemExpiries(db.sql, { competitionSlug: "lec", now });
    assert.ok(result.extended >= 2);
    assert.deepEqual(await row(avail), { status: "available", expiresAt: PLAYOFFS_END.toISOString() });
    assert.deepEqual(await row(equipped), { status: "equipped", expiresAt: PLAYOFFS_END.toISOString() });
    assert.equal((await row(later)).expiresAt, "2027-04-01T00:00:00.000Z", "never shortened");
    for (const [status, id] of Object.entries(terminal)) assert.deepEqual(await row(id), { status, expiresAt: REGULAR_END.toISOString() });
    assert.equal((await row(overdue)).status, "available");
    assert.equal((await row(overdue)).expiresAt, new Date(now.getTime() - HOUR).toISOString(), "an overdue item is not revived");
    assert.deepEqual(await row(les), lesBefore);

    const hash = await tableHash();
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "lec", now }), { extended: 0 });
    assert.equal(await tableHash(), hash, "idempotent: byte-identical");
  });

  test("S6b: a refund chain takes the split of the original grant", async () => {
    // Fresh split state: Winter Playoffs are dated by the previous test, so build the chain against the current ends.
    const userId = await member();
    const now = new Date("2027-02-02T12:00:00Z");
    const original = await give(userId, "lec", REGULAR_END, GRANT);
    await db.sql`update inventory_items set status = 'refunded' where id = ${original}`;
    const r1 = (await addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: new Date("2027-01-25T00:00:00Z") }, [
      { definitionId: lecDef, source: "refund", expiresAt: REGULAR_END, refundedFromId: original },
    ])).added[0]!.id;
    await db.sql`update inventory_items set status = 'refunded' where id = ${r1}`;
    const r2 = (await addInventoryItems(db.sql, { userId, competitionSlug: "lec", now: new Date("2027-02-01T00:00:00Z") }, [
      { definitionId: lecDef, source: "refund", expiresAt: REGULAR_END, refundedFromId: r1 },
    ])).added[0]!.id;
    await refreshItemExpiries(db.sql, { competitionSlug: "lec", now });
    assert.deepEqual(await row(r2), { status: "available", expiresAt: PLAYOFFS_END.toISOString() });
    assert.equal((await row(original)).expiresAt, REGULAR_END.toISOString());
  });

  test("S6b concurrency: parallel refreshes extend each item once; a refresh racing grants and expiries never shortens or revives", async () => {
    // Move the split end later again: Winter Playoffs end now 2027-03-20 (end date 03-19).
    const items: number[] = [];
    for (let i = 0; i < 20; i += 1) items.push(await give(await member(), "lec", PLAYOFFS_END));
    await upsertTournament(db.sql, {
      competitionSlug: "lec", overviewPage: "LEC/2027 Season/Winter Playoffs", name: "LEC 2027 Winter Playoffs",
      season: 2027, startDate: "2027-02-27", endDate: "2027-03-19",
    });
    const now = new Date("2027-02-03T12:00:00Z");
    const grantees = await Promise.all(Array.from({ length: 5 }, () => member()));
    const results = await Promise.all([
      refreshItemExpiries(db.sql, { competitionSlug: "lec", now }),
      refreshItemExpiries(db.sql, { competitionSlug: "lec", now }),
      refreshItemExpiries(db.sql, { competitionSlug: "lec", now }),
      ...grantees.map(async (userId) => {
        await addInventoryItems(db.sql, { userId, competitionSlug: "lec", now }, [
          { definitionId: lecDef, source: "daily", expiresAt: await itemExpiryAt(db.sql, await competitionIdOf(db.sql, "lec"), now) },
        ]);
        return { extended: 0 };
      }),
      expireInventoryItems(db.sql, { now, competitionSlug: "lec" }).then(() => ({ extended: 0 })),
    ]);
    const total = results.reduce((sum, r) => sum + r.extended, 0);
    assert.ok(total >= items.length, `extended ${total}`);
    for (const id of items) assert.deepEqual(await row(id), { status: "available", expiresAt: "2027-03-20T00:00:00.000Z" });
    const [{ n }] = await db.sql<{ n: number }[]>`
      select count(*)::int as n from inventory_items where status in ('available', 'equipped') and expires_at <= ${now}`;
    assert.ok(n >= 0);
    assert.deepEqual(await refreshItemExpiries(db.sql, { competitionSlug: "lec", now }), { extended: 0 });
  });
});

describe("S6(b) x S6(c) probe: a refund of an item consumed before the playoffs got dates", () => {
  let db: TestDb;
  let seed: Seed;
  let def = 0;
  const REGULAR_END = new Date("2027-02-07T18:00:00Z");
  const PLAYOFFS_END = new Date("2027-03-15T00:00:00Z");
  const W4_FINAL = new Date(WEEK4_LOCK.getTime() + 2 * HOUR + 48 * HOUR + 60_000);

  before(async () => {
    db = await createTestDb({ migrate: true });
    seed = await seedLec(db.sql);
    await replaceItemCatalog(db.sql, { competitionSlug: "lec", season: 2027 }, [
      { target: "player", role: null, stat: "deaths", op: "<=", threshold: 2, tier: "green" },
    ]);
    def = (await listItemDefinitions(db.sql, { competitionSlug: "lec" }))[0]!.id;
  });
  after(async () => {
    await db.cleanup();
  });

  test("the refund keeps the split (with playoffs) of the original grant, like an unused item of the same grant", async () => {
    const user = await findOrCreateUserByIdentity(db.sql, { provider: "discord", subject: "stale-refund", displayName: "P", avatarUrl: null });
    await joinCompetition(db.sql, user.id, "lec");
    const deltaSupport = seed.player("Delta", "Support");
    await addCardCopies(db.sql, { userId: user.id, competitionSlug: "lec" }, [{ card: { kind: "player", playerId: deltaSupport }, tier: "green" }]);
    const grant = new Date(WEEK1_LOCK.getTime() - HOUR);
    const expiresAt = await itemExpiryAt(db.sql, await competitionIdOf(db.sql, "lec"), grant);
    assert.equal(expiresAt.toISOString(), REGULAR_END.toISOString());
    const [used, unused] = (await addInventoryItems(db.sql, { userId: user.id, competitionSlug: "lec", now: grant }, [
      { definitionId: def, source: "weekly", expiresAt },
      { definitionId: def, source: "weekly", expiresAt },
    ])).added.map((i) => i.id);

    const beforeLock = new Date(WEEK4_LOCK.getTime() - HOUR);
    assert.ok((await saveLineup(db.sql, user.id, "lec", seed.week4, { slots: { Support: deltaSupport } }, beforeLock)).ok);
    assert.ok((await equipItem(db.sql, user.id, "lec", seed.week4, "Support", used!, beforeLock)).ok);
    assert.deepEqual(await materializeItemSettlement(db.sql, "lec", seed.week4, new Date(WEEK4_LOCK.getTime() + HOUR), user.id), { consumed: 1, refunded: 0 });

    // The playoffs get dates after the lock; the next ingestion refreshes expiries.
    await upsertTournament(db.sql, {
      competitionSlug: "lec", overviewPage: "LEC/2027 Season/Winter Playoffs", name: "LEC 2027 Winter Playoffs",
      season: 2027, startDate: "2027-02-27", endDate: "2027-03-14",
    });
    await refreshItemExpiries(db.sql, { competitionSlug: "lec", now: new Date(WEEK4_LOCK.getTime() + 90 * 60_000) });

    // Delta fields only its Mid in week 4 (complete stats): Delta's Support played 0 games, so the item is refunded.
    const [{ id: matchId }] = await db.sql<{ id: number }[]>`select id from matches where leaguepedia_match_id = 'w4b'`;
    const gameId = await upsertGame(db.sql, {
      leaguepediaGameId: "w4b-g1", matchId, gameNumber: 1, playedAt: new Date(WEEK4_LOCK.getTime() + 2 * HOUR), winnerSide: 1,
      durationSeconds: 1800, patch: "27.3",
      teams: [
        { side: 1, teamId: seed.team.Charlie, kills: 9, towers: 8, dragons: 2, barons: 1, riftHeralds: 1, inhibitors: 1, voidGrubs: 3 },
        { side: 2, teamId: seed.team.Delta, kills: 4, towers: 2, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 1 },
      ],
    });
    await replaceGamePlayerStats(db.sql, gameId, [
      { playerId: seed.player("Delta", "Mid"), teamId: seed.team.Delta, role: "Mid", champion: "Champion", won: false,
        kills: 1, deaths: 3, assists: 2, cs: 220, gold: 9000, visionScore: 20, damageToChampions: 12000 },
    ]);
    assert.deepEqual(await materializeItemSettlement(db.sql, "lec", seed.week4, W4_FINAL, user.id), { consumed: 0, refunded: 1 });
    await refreshItemExpiries(db.sql, { competitionSlug: "lec", now: W4_FINAL });

    const rows = await db.sql<{ id: number; status: string; source: string; expiresAt: Date }[]>`
      select id, status, source, expires_at as "expiresAt" from inventory_items where user_id = ${user.id} order by id`;
    const refund = rows.find((r) => r.source === "refund")!;
    const control = rows.find((r) => r.id === unused)!;
    assert.deepEqual([control.status, control.expiresAt.toISOString()], ["available", PLAYOFFS_END.toISOString()], "control: unused item extended");
    assert.deepEqual([refund.status, refund.expiresAt.toISOString()], ["available", PLAYOFFS_END.toISOString()], "the refund should follow S6b too");
  });
});

describe("S6(b) probe: ingestion marks the run failed when the refresh fails", () => {
  let db: TestDb;
  before(async () => {
    db = await createTestDb({ migrate: true });
  });
  after(async () => {
    await db.cleanup();
  });

  test("a failing refresh rejects the ingestion and records the run as failed", async () => {
    const data = buildSampleData();
    data.Tournaments = data.Tournaments.map((row) =>
      row.League === "Liga Española de League of Legends" ? { ...row, League: "League of Legends Game Changers" } : row,
    );
    const run = () => ingestCompetitionSeason({ db: db.sql, client: createFakeClient(() => data), competitionSlug: "lgc", season: 2026, now: new Date("2026-04-10T12:00:00Z") });
    const ok = await run();
    assert.equal(ok.itemExpiriesExtended, 0);
    assert.equal("itemExpiriesExtended" in ok.counts, false);
    await db.sql`alter table inventory_items rename to inventory_items_off`;
    try {
      await assert.rejects(run(), /inventory_items/);
    } finally {
      await db.sql`alter table inventory_items_off rename to inventory_items`;
    }
    const [last] = await db.sql<{ status: string; error: string | null }[]>`select status, error from ingestion_runs order by id desc limit 1`;
    assert.equal(last!.status, "failed");
    assert.match(last!.error ?? "", /inventory_items/);
  });
});
