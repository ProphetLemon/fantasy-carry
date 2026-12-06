/**
 * Invite return path (odd/tasks/m4-public-beta.md S6(a), rule L2): a signed-out invitee signs in and lands back on the
 * invite page. The return target is chosen when the sign-in starts, validated there against a strict allowlist
 * (`/leagues/join/<code>` only), carried in the signed state cookie and validated again at the callback; it is never
 * read from the callback request, and the invite code never reaches the logs.
 */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { createLeague } from '../../src/leagues/index.ts';
import { buildApp } from '../../src/web/app.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec, WEEK1_LOCK } from '../lineups/seed.ts';
import { beginSignIn, csrfTokenIn, fakeProviders, finishSignIn, Jar, SESSION_COOKIE, STATE_COOKIE, testAuthConfig } from './helpers.ts';
import { signIn as pagesSignIn, startApp, textOf } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

const NOW = new Date(WEEK1_LOCK.getTime() - 5 * 86_400_000);
const clock: Clock = { now: NOW };
const UNLIMITED = { max: 1_000_000, timeWindow: 60_000 };
const ALPHA = 'alpha-invite-7Q2k9';

let db: TestDb;
let owners: FastifyInstance;
let code = '';
let fake: ReturnType<typeof fakeProviders>;
const apps: FastifyInstance[] = [];

/** An app with both fake providers (the pages helper only fakes Discord); closed after the test. */
async function appWith(env: Record<string, string | undefined> = {}, logStream?: Writable): Promise<FastifyInstance> {
  const app = buildApp({
    logger: logStream ? { level: 'trace', stream: logStream } : false,
    auth: { config: testAuthConfig(env), db: db.sql, fetch: fake.fetch },
    pages: { now: () => clock.now },
    rateLimits: { auth: UNLIMITED, mutation: UNLIMITED },
  });
  await app.ready();
  apps.push(app);
  return app;
}

const invitePath = () => `/leagues/join/${code}`;

/** Starts a sign-in with raw query pairs (a key may repeat); returns the jar and the provider `state`. */
async function start(app: FastifyInstance, provider: 'discord' | 'google', pairs: [string, string][], jar = new Jar()) {
  const query = new URLSearchParams();
  for (const [key, value] of pairs) query.append(key, value);
  const res = await app.inject({ method: 'GET', url: `/auth/${provider}${query.size ? `?${query}` : ''}`, headers: { cookie: jar.header() } });
  assert.equal(res.statusCode, 302, res.body);
  jar.store(res);
  const state = new URL(String(res.headers.location)).searchParams.get('state') ?? '';
  return { jar, state, res };
}

before(async () => {
  db = await createTestDb({ migrate: true });
  await seedLec(db.sql);
  owners = await startApp(db.sql, clock, {}, { rateLimits: { mutation: UNLIMITED } });
});
after(async () => {
  await owners.close();
  await db.cleanup();
});
beforeEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  await db.sql`delete from users`;
  await db.sql`delete from oauth_states`;
  fake = fakeProviders();
  const owner = await pagesSignIn(owners, 'Invite Owner');
  assert.equal((await owner.post('/competitions/lec/join', {})).statusCode, 303);
  const [user] = await db.sql<{ id: number }[]>`select id from users where display_name = 'Invite Owner'`;
  const created = await createLeague(db.sql, { userId: user?.id ?? 0, competitionSlug: 'lec', name: 'Return league', now: NOW });
  assert.ok(created.ok);
  code = created.ok ? (created.league.inviteCode ?? '') : '';
  assert.match(code, /^[A-Za-z0-9_-]{16}$/);
});

describe('a signed-out invitee returns to the invite page after signing in', () => {
  for (const provider of ['discord', 'google'] as const) {
    test(`${provider}: start with the return path, callback redirects to the same invite page, which asks to confirm`, async () => {
      const app = await appWith();
      const { jar, state } = await start(app, provider, [['return', invitePath()]]);
      const res = await finishSignIn(app, provider, jar, { code: 'auth-code', state });
      assert.equal(res.statusCode, 303);
      assert.equal(res.headers.location, invitePath());
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.ok(jar.cookies.has(SESSION_COOKIE), 'signed in');
      assert.equal(jar.cookies.has(STATE_COOKIE), false, 'the attempt is consumed');

      const page = await app.inject({ method: 'GET', url: `${invitePath()}?lang=en`, headers: { cookie: jar.header() } });
      jar.store(page);
      assert.equal(page.statusCode, 200);
      assert.ok(textOf(page.body).includes(en['join.text'].replace('{name}', 'LEC')));
      assert.ok(textOf(page.body).includes(en['join.button']));

      // The join itself is unchanged: CSRF token, then 303 to the league.
      const joined = await app.inject({
        method: 'POST',
        url: invitePath(),
        payload: new URLSearchParams({ _csrf: csrfTokenIn(page.body) }).toString(),
        headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() },
      });
      assert.equal(joined.statusCode, 303);
      assert.match(String(joined.headers.location), /^\/c\/lec\/leagues\/\d+$/);
    });
  }

  test('without a return path the sign-in lands on / as before', async () => {
    const app = await appWith();
    const { jar, state } = await beginSignIn(app, 'discord');
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/');
  });

  test('the percent-encoded form a browser submits is the same path and is accepted', async () => {
    const app = await appWith();
    const res = await app.inject({ method: 'GET', url: `/auth/discord?return=${encodeURIComponent(invitePath())}` });
    const jar = new Jar();
    jar.store(res);
    const state = new URL(String(res.headers.location)).searchParams.get('state') ?? '';
    const done = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(done.headers.location, invitePath());
  });
});

describe('only /leagues/join/<code> is a return path', () => {
  const attempts: [string, string][] = [
    ['an absolute URL', 'https://evil.example'],
    ['a protocol-relative URL', '//evil.example'],
    ['a backslash host', '/\\evil.example'],
    ['dot segments', '/leagues/join/../../x'],
    ['an encoded protocol-relative URL', '%2F%2Fevil.example'],
    ['a query on the invite path', `/leagues/join/AAAAAAAAAAAAAAAA?next=//evil`],
    ['a fragment on the invite path', `/leagues/join/AAAAAAAAAAAAAAAA#x`],
    ['a trailing slash', `/leagues/join/AAAAAAAAAAAAAAAA/`],
    ['another case', `/Leagues/Join/AAAAAAAAAAAAAAAA`],
    ['another page', '/c/lec/lineup'],
    ['the account page', '/account'],
    ['a short code', '/leagues/join/short'],
    ['a long code', `/leagues/join/${'A'.repeat(17)}`],
    ['an encoded slash in the code', '/leagues/join/AAAAAAAA%2FAAAAAAA'],
    ['an encoded dot segment', '/leagues/join/%2e%2e%2f%2e%2e%2fxxxx'],
    ['a backslash in the code', '/leagues/join/AAAAAAAA\\AAAAAAA'],
    ['a CR and LF', '/leagues/join/AAAAAAAAAAAAAAAA\r\nSet-Cookie: x=1'],
    ['a leading space', ' /leagues/join/AAAAAAAAAAAAAAAA'],
    ['a trailing space', '/leagues/join/AAAAAAAAAAAAAAAA '],
    ['a 500-character value', `/leagues/join/${'A'.repeat(500)}`],
    ['an empty value', ''],
  ];

  for (const provider of ['discord', 'google'] as const) {
    for (const [label, value] of attempts) {
      test(`${provider}: ${label} is ignored and the user lands on /`, async () => {
        const app = await appWith();
        const { jar, state } = await start(app, provider, [['return', value]]);
        const res = await finishSignIn(app, provider, jar, { code: 'auth-code', state });
        assert.equal(res.statusCode, 303);
        assert.equal(res.headers.location, '/');
        assert.ok(jar.cookies.has(SESSION_COOKIE), 'the sign-in itself still works');
      });
    }
  }

  test('a repeated return parameter is ignored, even when one value is valid', async () => {
    const app = await appWith();
    const { jar, state } = await start(app, 'discord', [
      ['return', invitePath()],
      ['return', '//evil.example'],
    ]);
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.headers.location, '/');
  });

  test('a return or next parameter on the callback request is never used', async () => {
    const app = await appWith();
    const { jar, state } = await beginSignIn(app, 'discord');
    const res = await finishSignIn(app, 'discord', jar, {
      code: 'auth-code',
      state,
      return: invitePath(),
      next: invitePath(),
      redirect: '//evil.example',
    });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/');
  });

  test('a new attempt without a return path replaces the one with it: no stale target', async () => {
    const app = await appWith();
    const jar = new Jar();
    await start(app, 'discord', [['return', invitePath()]], jar);
    const second = await start(app, 'discord', [], jar);
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state: second.state });
    assert.equal(res.headers.location, '/');
  });
});

describe('the carried target cannot be tampered with or reused', () => {
  test('a modified state cookie is rejected: no session and no redirect', async () => {
    const app = await appWith();
    const { jar, state } = await start(app, 'discord', [['return', invitePath()]]);
    const value = jar.cookies.get(STATE_COOKIE) ?? '';
    jar.cookies.set(STATE_COOKIE, `${value.slice(0, -2)}xx`);
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.statusCode, 400);
    assert.equal(res.headers.location, undefined);
    assert.equal(jar.cookies.has(SESSION_COOKIE), false);
  });

  test('an attacker-chosen target put into the cookie value is rejected (unsigned)', async () => {
    const app = await appWith();
    const { jar, state } = await start(app, 'discord', [['return', invitePath()]]);
    const value = decodeURIComponent(jar.cookies.get(STATE_COOKIE) ?? '');
    const forged = `${value.slice(0, value.lastIndexOf('.'))}.${'B'.repeat(16)}${value.slice(value.lastIndexOf('.'))}`;
    jar.cookies.set(STATE_COOKIE, encodeURIComponent(forged));
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.statusCode, 400);
    assert.equal(res.headers.location, undefined);
  });

  test('the state is single use: a replayed callback neither signs in nor redirects', async () => {
    const app = await appWith();
    const { jar, state } = await start(app, 'discord', [['return', invitePath()]]);
    const replay = jar.clone();
    assert.equal((await finishSignIn(app, 'discord', jar, { code: 'auth-code', state })).statusCode, 303);
    const again = await finishSignIn(app, 'discord', replay, { code: 'auth-code', state });
    assert.equal(again.statusCode, 400);
    assert.equal(again.headers.location, undefined);
  });

  test('a failed provider exchange does not redirect to the target either', async () => {
    const app = await appWith();
    const { jar, state } = await start(app, 'discord', [['return', invitePath()]]);
    const res = await finishSignIn(app, 'discord', jar, { error: 'access_denied', state });
    assert.equal(res.statusCode, 400);
    assert.equal(res.headers.location, undefined);
  });

  test('session rotation is unchanged: the previous session of the browser is revoked', async () => {
    const app = await appWith();
    const first = await start(app, 'discord', []);
    await finishSignIn(app, 'discord', first.jar, { code: 'auth-code', state: first.state });
    const before = first.jar.cookies.get(SESSION_COOKIE);
    const second = await start(app, 'discord', [['return', invitePath()]], first.jar);
    const res = await finishSignIn(app, 'discord', second.jar, { code: 'auth-code', state: second.state });
    assert.equal(res.headers.location, invitePath());
    assert.notEqual(second.jar.cookies.get(SESSION_COOKIE), before);
    const old = await app.inject({ method: 'GET', url: '/account', headers: { cookie: `${SESSION_COOKIE}=${before}` } });
    assert.equal(old.statusCode, 303, 'the old session no longer works');
  });
});

describe('the closed-alpha gate for new accounts keeps working', () => {
  test('a new account without the alpha code is refused and no return target is followed', async () => {
    const app = await appWith({ ALPHA_INVITE_CODE: ALPHA });
    const { jar, state } = await start(app, 'discord', [['return', invitePath()]]);
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.statusCode, 403);
    assert.equal(res.headers.location, undefined);
    assert.equal(jar.cookies.has(SESSION_COOKIE), false);
    assert.ok(!res.body.includes(code), 'the code is not echoed');
    const [{ users } = { users: -1 }] = await db.sql<{ users: number }[]>`select count(*)::int as users from users where display_name <> 'Invite Owner'`;
    assert.equal(users, 0, 'nothing was stored');
  });

  test('a new account with the alpha code returns to the invite page', async () => {
    const app = await appWith({ ALPHA_INVITE_CODE: ALPHA });
    const { jar, state } = await start(app, 'google', [
      ['invite', ALPHA],
      ['return', invitePath()],
    ]);
    const res = await finishSignIn(app, 'google', jar, { code: 'auth-code', state });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, invitePath());
  });

  test('an existing account returns without the alpha code', async () => {
    const app = await appWith({ ALPHA_INVITE_CODE: ALPHA });
    const first = await start(app, 'discord', [['invite', ALPHA]]);
    assert.equal((await finishSignIn(app, 'discord', first.jar, { code: 'auth-code', state: first.state })).statusCode, 303);
    const again = await start(app, 'discord', [['return', invitePath()]]);
    const res = await finishSignIn(app, 'discord', again.jar, { code: 'auth-code', state: again.state });
    assert.equal(res.headers.location, invitePath());
  });
});

describe('the signed-out invite page offers the sign-in buttons that carry the return path', () => {
  const returnParam = (path: string) => `return=${encodeURIComponent(path)}`;

  test('plain links to each enabled provider, no JavaScript needed; the page says nothing about the league', async () => {
    const app = await appWith();
    const res = await app.inject({ method: 'GET', url: `${invitePath()}?lang=en` });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, new RegExp(`href="/auth/discord\\?${returnParam(invitePath())}"`));
    assert.match(res.body, new RegExp(`href="/auth/google\\?${returnParam(invitePath())}"`));
    const text = textOf(res.body);
    assert.ok(text.includes(en['join.signIn']));
    assert.ok(text.includes(en['home.signInDiscord']) && text.includes(en['home.signInGoogle']));
    assert.ok(!text.includes('Return league'));
    assert.doesNotMatch(res.body, /<script[^>]*>[^<]*return/i);
    const spanish = await app.inject({ method: 'GET', url: `${invitePath()}?lang=es` });
    assert.ok(textOf(spanish.body).includes(es['join.signIn']));
    assert.ok(textOf(spanish.body).includes(es['home.signInDiscord']));
  });

  test('with the closed alpha on, a GET form carries the return path and the optional alpha code field', async () => {
    const app = await appWith({ ALPHA_INVITE_CODE: ALPHA });
    const res = await app.inject({ method: 'GET', url: `${invitePath()}?lang=en` });
    assert.match(res.body, /<form[^>]*method="get"/);
    assert.match(res.body, new RegExp(`<input[^>]*type="hidden"[^>]*name="return"[^>]*value="${invitePath()}"`));
    assert.match(res.body, /<input[^>]*name="invite"/);
    assert.match(res.body, /formaction="\/auth\/discord"/);
    assert.match(res.body, /formaction="\/auth\/google"/);
    assert.ok(!res.body.includes(ALPHA));
  });

  test('a code that is not a valid code, and any crafted query, add no return path to the page', async () => {
    const app = await appWith();
    for (const url of ['/leagues/join/short?lang=en', `${invitePath()}?return=//evil.example&next=https://evil.example`]) {
      const res = await app.inject({ method: 'GET', url });
      assert.ok(!res.body.includes('evil.example'), url);
      assert.equal(res.headers.location, undefined, url);
    }
    const short = await app.inject({ method: 'GET', url: '/leagues/join/short' });
    assert.doesNotMatch(short.body, /return=/);
    assert.doesNotMatch(short.body, /name="return"/);
  });

  test('a signed-in visitor still gets the confirmation and no sign-in buttons', async () => {
    const app = await appWith();
    const jar = new Jar();
    const { state } = await start(app, 'discord', [], jar);
    await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    const res = await app.inject({ method: 'GET', url: `${invitePath()}?lang=en`, headers: { cookie: jar.header() } });
    assert.equal(res.statusCode, 200);
    assert.doesNotMatch(res.body, /\/auth\/discord/);
    assert.ok(textOf(res.body).includes(en['join.button']));
  });
});

describe('the invite code never reaches the logs on the way', () => {
  test('start, callback, redirect and the invite page log no code', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const app = await appWith({ ALPHA_INVITE_CODE: ALPHA }, stream);
    const { jar, state } = await start(app, 'discord', [
      ['invite', ALPHA],
      ['return', invitePath()],
    ]);
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.headers.location, invitePath());
    assert.equal((await app.inject({ method: 'GET', url: invitePath(), headers: { cookie: jar.header() } })).statusCode, 200);
    // The signed-out page and a refused attempt too.
    await app.inject({ method: 'GET', url: invitePath() });
    const refused = await start(app, 'discord', [['return', invitePath()]]);
    await finishSignIn(app, 'discord', refused.jar, { code: 'auth-code', state: refused.state });
    const log = lines.join('');
    assert.ok(log.includes('/auth/discord'), 'the sign-in routes are logged');
    assert.ok(!log.includes(code), 'no invite code');
    assert.ok(!log.includes(encodeURIComponent(invitePath())), 'no encoded return path');
    assert.ok(!log.includes(ALPHA), 'no alpha code');
  });
});
