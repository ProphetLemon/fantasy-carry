import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { DEFAULT_ENDPOINTS, loadAuthConfig } from '../../src/web/auth/index.ts';
import type { AuthConfig } from '../../src/web/auth/index.ts';
import { getUser } from '../../src/accounts/index.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { TEST_IDENTITY_HASH_SECRET, TEST_SESSION_SECRET, testAuthConfig } from './helpers.ts';

// ---------------------------------------------------------------------------
// Fake providers (no network): a fetch that answers the documented endpoints.

interface RecordedRequest {
  url: URL;
  method: string;
  headers: Headers;
  body: URLSearchParams;
}

interface FakeProviders {
  fetch: typeof fetch;
  requests: RecordedRequest[];
  discordUser: Record<string, unknown>;
  googleUser: Record<string, unknown>;
  failToken: boolean;
  hang: boolean;
}

function fakeProviders(): FakeProviders {
  const fake: FakeProviders = {
    requests: [],
    discordUser: { id: '80351110224678912', username: 'nelly', global_name: 'Nelly', avatar: '8342729096ea3675442027381ff50dfe' },
    googleUser: { sub: '110169484474386276334', name: 'Ana García', picture: 'https://lh3.googleusercontent.com/a/photo123' },
    failToken: false,
    hang: false,
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : init?.body ? String(init.body) : '');
      fake.requests.push({ url, method: init?.method ?? 'GET', headers, body });
      if (fake.hang) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        });
      }
      const json = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
      if (url.href === DEFAULT_ENDPOINTS.discord.token || url.href === DEFAULT_ENDPOINTS.google.token) {
        if (fake.failToken) return json({ error: 'invalid_grant' }, 400);
        const provider = url.href === DEFAULT_ENDPOINTS.discord.token ? 'discord' : 'google';
        return json({ access_token: `${provider}-access-token`, token_type: 'Bearer', expires_in: 3600, scope: 'x' });
      }
      if (url.href === DEFAULT_ENDPOINTS.discord.profile) {
        if (headers.get('authorization') !== 'Bearer discord-access-token') return json({ message: '401' }, 401);
        return json(fake.discordUser);
      }
      if (url.href === DEFAULT_ENDPOINTS.google.profile) {
        if (headers.get('authorization') !== 'Bearer google-access-token') return json({ error: 'invalid_token' }, 401);
        return json(fake.googleUser);
      }
      return json({ error: 'unexpected request' }, 599);
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// Minimal cookie jar over fastify.inject responses.

interface SetCookie {
  name: string;
  value: string;
  attributes: Map<string, string | true>;
}

function setCookies(res: LightMyRequestResponse): SetCookie[] {
  const raw = res.headers['set-cookie'];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return list.map((line) => {
    const [pair = '', ...attrs] = line.split(';');
    const eq = pair.indexOf('=');
    const attributes = new Map<string, string | true>();
    for (const attr of attrs) {
      const [key = '', ...rest] = attr.trim().split('=');
      attributes.set(key.toLowerCase(), rest.length ? rest.join('=') : true);
    }
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), attributes };
  });
}

function findCookie(res: LightMyRequestResponse, name: string): SetCookie | undefined {
  return setCookies(res).find((cookie) => cookie.name === name);
}

function isCleared(cookie: SetCookie | undefined): boolean {
  if (!cookie) return false;
  const expires = cookie.attributes.get('expires');
  return cookie.attributes.get('max-age') === '0' || (typeof expires === 'string' && Date.parse(expires) <= Date.now());
}

class Jar {
  cookies = new Map<string, string>();
  store(res: LightMyRequestResponse): void {
    for (const cookie of setCookies(res)) {
      if (isCleared(cookie)) this.cookies.delete(cookie.name);
      else this.cookies.set(cookie.name, cookie.value);
    }
  }
  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

const SESSION_COOKIE = 'fc_session';
const STATE_COOKIE = 'fc_oauth';

function csrfTokenIn(html: string): string {
  const match = html.match(/name="_csrf" value="([^"]+)"/);
  assert.ok(match, 'page contains a CSRF token field');
  return match[1] as string;
}

function s256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

// ---------------------------------------------------------------------------

describe('auth configuration', () => {
  const secrets = { SESSION_SECRET: TEST_SESSION_SECRET, IDENTITY_HASH_SECRET: TEST_IDENTITY_HASH_SECRET };
  const base = { PUBLIC_BASE_URL: 'https://fantasy.example', ...secrets };

  test('SESSION_SECRET is required and must be at least 32 bytes; the error never echoes it', () => {
    assert.throws(
      () => loadAuthConfig({ PUBLIC_BASE_URL: 'http://localhost:3000', IDENTITY_HASH_SECRET: TEST_IDENTITY_HASH_SECRET }),
      /SESSION_SECRET is required/,
    );
    const short = 'too-short-secret-value';
    assert.throws(
      () => loadAuthConfig({ ...secrets, SESSION_SECRET: short }),
      (error: Error) => /at least 32 bytes/.test(error.message) && !error.message.includes(short),
    );
  });

  test('IDENTITY_HASH_SECRET is required and must be at least 32 bytes; the error never echoes it', () => {
    assert.throws(() => loadAuthConfig({ SESSION_SECRET: TEST_SESSION_SECRET }), /IDENTITY_HASH_SECRET is required/);
    assert.throws(() => loadAuthConfig({ ...secrets, IDENTITY_HASH_SECRET: '   ' }), /IDENTITY_HASH_SECRET is required/);
    const short = 'short-identity-secret';
    assert.throws(
      () => loadAuthConfig({ ...secrets, IDENTITY_HASH_SECRET: short }),
      (error: Error) => /IDENTITY_HASH_SECRET must be at least 32 bytes/.test(error.message) && !error.message.includes(short),
    );
    assert.equal(loadAuthConfig(secrets).identityHashSecret, TEST_IDENTITY_HASH_SECRET);
  });

  test('IDENTITY_HASH_SECRET must differ from SESSION_SECRET (README); the error never echoes either', () => {
    assert.throws(
      () => loadAuthConfig({ SESSION_SECRET: TEST_SESSION_SECRET, IDENTITY_HASH_SECRET: ` ${TEST_SESSION_SECRET} ` }),
      (error: Error) =>
        /IDENTITY_HASH_SECRET must differ from SESSION_SECRET/.test(error.message) && !error.message.includes(TEST_SESSION_SECRET),
    );
  });

  test('a provider without credentials is disabled; the app config is still valid', () => {
    const config = loadAuthConfig(secrets);
    assert.deepEqual(config.providers, {});
    assert.equal(config.secureCookies, false);
  });

  test('a half-configured provider is a startup error', () => {
    assert.throws(() => loadAuthConfig({ ...base, DISCORD_CLIENT_ID: 'id' }), /DISCORD_CLIENT_SECRET/);
    assert.throws(() => loadAuthConfig({ ...base, GOOGLE_CLIENT_SECRET: 'secret' }), /GOOGLE_CLIENT_ID/);
  });

  test('PUBLIC_BASE_URL is required with an enabled provider and must be http(s)', () => {
    assert.throws(
      () => loadAuthConfig({ ...secrets, DISCORD_CLIENT_ID: 'id', DISCORD_CLIENT_SECRET: 's' }),
      /PUBLIC_BASE_URL/,
    );
    assert.throws(() => loadAuthConfig({ ...base, PUBLIC_BASE_URL: 'ftp://x' }), /PUBLIC_BASE_URL/);
  });

  test('cookies are Secure when PUBLIC_BASE_URL is https', () => {
    const config = loadAuthConfig({ ...base, DISCORD_CLIENT_ID: 'id', DISCORD_CLIENT_SECRET: 's' });
    assert.equal(config.secureCookies, true);
    assert.equal(config.publicBaseUrl, 'https://fantasy.example');
  });

  test('default endpoints are the documented provider URLs', () => {
    assert.deepEqual(DEFAULT_ENDPOINTS, {
      discord: {
        authorize: 'https://discord.com/oauth2/authorize',
        token: 'https://discord.com/api/oauth2/token',
        profile: 'https://discord.com/api/v10/users/@me',
        issuer: 'https://discord.com',
      },
      google: {
        authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
        profile: 'https://openidconnect.googleapis.com/v1/userinfo',
        issuer: 'https://accounts.google.com',
      },
    });
  });
});

describe('auth flows', () => {
  let db: TestDb;
  let fake: FakeProviders;
  let app: FastifyInstance;
  let logs: string[];

  async function startApp(config: AuthConfig = testAuthConfig()): Promise<FastifyInstance> {
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        logs.push(String(chunk));
        callback();
      },
    });
    const instance = buildApp({
      logger: { level: 'info', stream },
      auth: { config, db: db.sql, fetch: fake.fetch, timeoutMs: 200 },
    });
    await instance.ready();
    return instance;
  }

  /** Runs the redirect step and returns the authorize URL and the jar holding the state cookie. */
  async function begin(provider: 'discord' | 'google', jar = new Jar()) {
    const res = await app.inject({ method: 'GET', url: `/auth/${provider}`, headers: { cookie: jar.header() } });
    assert.equal(res.statusCode, 302);
    jar.store(res);
    return { res, jar, location: new URL(String(res.headers.location)) };
  }

  async function callback(provider: 'discord' | 'google', query: Record<string, string>, jar: Jar) {
    const res = await app.inject({
      method: 'GET',
      url: `/auth/${provider}/callback?${new URLSearchParams(query)}`,
      headers: { cookie: jar.header() },
    });
    jar.store(res);
    return res;
  }

  async function signIn(provider: 'discord' | 'google' = 'discord'): Promise<Jar> {
    const { jar, location } = await begin(provider);
    const res = await callback(provider, { code: 'auth-code-1', state: location.searchParams.get('state') ?? '' }, jar);
    assert.equal(res.statusCode, 303, res.body);
    return jar;
  }

  async function userCount(): Promise<number> {
    const [row] = await db.sql<{ n: number }[]>`select count(*)::int as n from users`;
    return row?.n ?? 0;
  }

  async function sessionUserId(jar: Jar): Promise<number> {
    const [row] = await db.sql<{ id: number }[]>`select id from users order by id desc limit 1`;
    assert.ok(jar.cookies.has(SESSION_COOKIE));
    return row?.id ?? -1;
  }

  before(async () => {
    db = await createTestDb({ migrate: true });
  });

  after(async () => {
    await db.cleanup();
  });

  beforeEach(async () => {
    if (app) await app.close();
    await db.sql`delete from users`;
    fake = fakeProviders();
    logs = [];
    app = await startApp();
  });

  after(async () => {
    await app?.close();
  });

  test('GET /auth/discord redirects with scope identify, state and PKCE S256 in a signed HttpOnly cookie', async () => {
    const { res, location } = await begin('discord');
    assert.equal(`${location.origin}${location.pathname}`, 'https://discord.com/oauth2/authorize');
    const params = location.searchParams;
    assert.equal(params.get('response_type'), 'code');
    assert.equal(params.get('client_id'), 'discord-client-id');
    assert.equal(params.get('scope'), 'identify');
    assert.equal(params.get('redirect_uri'), 'http://localhost:3000/auth/discord/callback');
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert.match(params.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/);
    const state = params.get('state') ?? '';
    assert.ok(state.length >= 32, 'state has at least 32 characters');
    assert.equal(String(res.headers['cache-control']), 'no-store');

    const cookie = findCookie(res, STATE_COOKIE);
    assert.ok(cookie, 'state cookie set');
    assert.equal(cookie.attributes.get('httponly'), true);
    assert.equal(cookie.attributes.get('samesite'), 'Lax');
    assert.equal(cookie.attributes.get('path'), '/auth');
    assert.ok(Number(cookie.attributes.get('max-age')) <= 600);
    assert.equal(cookie.attributes.has('secure'), false, 'not Secure on http');
    assert.ok(!cookie.value.includes(state), 'state is not readable as plain text next to other data');

    const second = await begin('discord');
    assert.notEqual(second.location.searchParams.get('state'), state, 'a fresh state per attempt');
  });

  test('GET /auth/google redirects with scope "openid profile" (no email) and PKCE S256', async () => {
    const { location } = await begin('google');
    assert.equal(`${location.origin}${location.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(location.searchParams.get('scope'), 'openid profile');
    assert.equal(location.searchParams.get('client_id'), 'google-client-id');
    assert.equal(location.searchParams.get('redirect_uri'), 'http://localhost:3000/auth/google/callback');
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(!location.search.includes('email'));
  });

  test('Discord happy path: code exchange with PKCE, profile fetch, account created, session started', async () => {
    const { jar, location } = await begin('discord');
    const state = location.searchParams.get('state') ?? '';
    const res = await callback('discord', { code: 'discord-code', state, iss: 'https://discord.com' }, jar);
    assert.equal(res.statusCode, 303, res.body);
    assert.equal(res.headers.location, '/');

    const [token, profile] = fake.requests;
    assert.equal(fake.requests.length, 2);
    assert.equal(token?.url.href, 'https://discord.com/api/oauth2/token');
    assert.equal(token?.method, 'POST');
    assert.equal(token?.headers.get('content-type'), 'application/x-www-form-urlencoded');
    assert.equal(token?.body.get('grant_type'), 'authorization_code');
    assert.equal(token?.body.get('code'), 'discord-code');
    assert.equal(token?.body.get('redirect_uri'), 'http://localhost:3000/auth/discord/callback');
    assert.equal(token?.body.get('client_id'), 'discord-client-id');
    assert.equal(token?.body.get('client_secret'), 'discord-client-secret');
    assert.equal(s256(token?.body.get('code_verifier') ?? ''), location.searchParams.get('code_challenge'));
    assert.equal(profile?.url.href, 'https://discord.com/api/v10/users/@me');
    assert.equal(profile?.headers.get('authorization'), 'Bearer discord-access-token');

    const userId = await sessionUserId(jar);
    const user = await getUser(db.sql, userId);
    assert.equal(user?.displayName, 'Nelly');
    assert.equal(user?.avatarUrl, 'https://cdn.discordapp.com/avatars/80351110224678912/8342729096ea3675442027381ff50dfe.png');
    const [identity] = await db.sql`select provider, subject from user_identities where user_id = ${userId}`;
    assert.deepEqual({ ...identity }, { provider: 'discord', subject: '80351110224678912' });

    const session = findCookie(res, SESSION_COOKIE);
    assert.ok(session);
    assert.equal(session.attributes.get('httponly'), true);
    assert.equal(session.attributes.get('samesite'), 'Lax');
    assert.equal(session.attributes.get('path'), '/');
    assert.equal(Number(session.attributes.get('max-age')), 30 * 24 * 60 * 60);
    assert.ok(isCleared(findCookie(res, STATE_COOKIE)), 'state cookie consumed');

    const home = await app.inject({ method: 'GET', url: '/?lang=en', headers: { cookie: jar.header() } });
    assert.match(home.body, /Signed in as <strong>Nelly<\/strong>/);
    assert.match(home.body, /<form method="post" action="\/auth\/sign-out">/);
    assert.doesNotMatch(home.body, /href="\/auth\/discord"/);
  });

  test('a Discord user without global name or avatar uses the username and no avatar', async () => {
    fake.discordUser = { id: '42', username: 'plainuser', global_name: null, avatar: null };
    const jar = await signIn('discord');
    const user = await getUser(db.sql, await sessionUserId(jar));
    assert.equal(user?.displayName, 'plainuser');
    assert.equal(user?.avatarUrl, null);
  });

  test('Google happy path: PKCE verifier sent, userinfo read with the access token, no email stored', async () => {
    const { jar, location } = await begin('google');
    const res = await callback('google', { code: 'google-code', state: location.searchParams.get('state') ?? '' }, jar);
    assert.equal(res.statusCode, 303, res.body);
    const [token, profile] = fake.requests;
    assert.equal(token?.url.href, 'https://oauth2.googleapis.com/token');
    assert.equal(token?.body.get('code'), 'google-code');
    assert.equal(token?.body.get('client_id'), 'google-client-id');
    assert.equal(token?.body.get('client_secret'), 'google-client-secret');
    assert.equal(token?.body.get('redirect_uri'), 'http://localhost:3000/auth/google/callback');
    assert.equal(s256(token?.body.get('code_verifier') ?? ''), location.searchParams.get('code_challenge'));
    assert.equal(profile?.url.href, 'https://openidconnect.googleapis.com/v1/userinfo');
    assert.equal(profile?.headers.get('authorization'), 'Bearer google-access-token');

    const user = await getUser(db.sql, await sessionUserId(jar));
    assert.equal(user?.displayName, 'Ana García');
    assert.equal(user?.avatarUrl, 'https://lh3.googleusercontent.com/a/photo123');
    const columns = await db.sql`select column_name from information_schema.columns where table_schema = ${db.schema} and column_name ilike '%email%'`;
    assert.equal(columns.length, 0);
  });

  test('an avatar URL outside the provider CDN is not stored', async () => {
    fake.googleUser = { sub: '7', name: 'Eve', picture: 'javascript:alert(1)' };
    const jar = await signIn('google');
    assert.equal((await getUser(db.sql, await sessionUserId(jar)))?.avatarUrl, null);
  });

  test('a second sign-in refreshes display name and avatar on the same account', async () => {
    const first = await signIn('discord');
    const id = await sessionUserId(first);
    fake.discordUser = { ...fake.discordUser, global_name: 'Nelly Renamed', avatar: 'a_ffff' };
    const second = await signIn('discord');
    assert.equal(await sessionUserId(second), id);
    assert.equal(await userCount(), 1);
    const user = await getUser(db.sql, id);
    assert.equal(user?.displayName, 'Nelly Renamed');
    assert.equal(user?.avatarUrl, 'https://cdn.discordapp.com/avatars/80351110224678912/a_ffff.png');
    assert.notEqual(first.cookies.get(SESSION_COOKIE), second.cookies.get(SESSION_COOKIE), 'session rotated on login');
  });

  test('callback without the state cookie is rejected with 400 and no session', async () => {
    const { location } = await begin('discord');
    const res = await callback('discord', { code: 'c', state: location.searchParams.get('state') ?? '' }, new Jar());
    assert.equal(res.statusCode, 400);
    assert.match(res.body, /Sign-in failed, try again/);
    assert.equal(findCookie(res, SESSION_COOKIE), undefined);
    assert.equal(fake.requests.length, 0, 'no code exchange');
    assert.equal(await userCount(), 0);
  });

  test('callback with a missing or mismatched state is rejected', async () => {
    const missing = await begin('discord');
    const noState = await callback('discord', { code: 'c' }, missing.jar);
    assert.equal(noState.statusCode, 400);
    const mismatched = await begin('discord');
    const wrong = await callback('discord', { code: 'c', state: 'x'.repeat(43) }, mismatched.jar);
    assert.equal(wrong.statusCode, 400);
    assert.equal(findCookie(wrong, SESSION_COOKIE), undefined);
    assert.equal(fake.requests.length, 0);
    assert.equal(await userCount(), 0);
  });

  test('a reused state is rejected even when the old cookie is replayed', async () => {
    const { jar, location } = await begin('discord');
    const stateCookie = jar.header();
    const query = { code: 'c1', state: location.searchParams.get('state') ?? '' };
    const first = await callback('discord', query, jar);
    assert.equal(first.statusCode, 303);
    const replayJar = new Jar();
    replayJar.cookies.set(STATE_COOKIE, stateCookie.slice(`${STATE_COOKIE}=`.length));
    const replay = await callback('discord', { ...query, code: 'c2' }, replayJar);
    assert.equal(replay.statusCode, 400);
    assert.equal(findCookie(replay, SESSION_COOKIE), undefined);
    assert.equal(fake.requests.length, 2, 'only the first callback reached the provider');
  });

  test('a state issued for one provider is rejected by the other provider callback', async () => {
    const { jar, location } = await begin('discord');
    const res = await callback('google', { code: 'c', state: location.searchParams.get('state') ?? '' }, jar);
    assert.equal(res.statusCode, 400);
    assert.equal(fake.requests.length, 0);
  });

  test('a tampered state cookie is rejected', async () => {
    const { jar, location } = await begin('discord');
    const value = jar.cookies.get(STATE_COOKIE) ?? '';
    jar.cookies.set(STATE_COOKIE, `${value.slice(0, -2)}xx`);
    const res = await callback('discord', { code: 'c', state: location.searchParams.get('state') ?? '' }, jar);
    assert.equal(res.statusCode, 400);
  });

  test('an authorization response from another issuer is rejected (RFC 9207 iss)', async () => {
    const { jar, location } = await begin('discord');
    const res = await callback('discord', { code: 'c', state: location.searchParams.get('state') ?? '', iss: 'https://evil.example' }, jar);
    assert.equal(res.statusCode, 400);
    assert.equal(fake.requests.length, 0);
  });

  test('denied consent shows a plain message and stores nothing', async () => {
    const { jar, location } = await begin('discord');
    const res = await callback('discord', { error: 'access_denied', state: location.searchParams.get('state') ?? '' }, jar);
    assert.equal(res.statusCode, 400);
    assert.match(res.body, /Sign-in was cancelled/);
    assert.equal(fake.requests.length, 0);
    assert.equal(await userCount(), 0);
  });

  test('a failed or timed-out token exchange shows an error page and creates nothing', async () => {
    fake.failToken = true;
    const failed = await begin('discord');
    const res = await callback('discord', { code: 'c', state: failed.location.searchParams.get('state') ?? '' }, failed.jar);
    assert.equal(res.statusCode, 502);
    assert.match(res.body, /Sign-in failed, try again/);
    assert.equal(findCookie(res, SESSION_COOKIE), undefined);

    fake.failToken = false;
    fake.hang = true;
    const hung = await begin('google');
    const slow = await callback('google', { code: 'c', state: hung.location.searchParams.get('state') ?? '' }, hung.jar);
    assert.equal(slow.statusCode, 502);
    assert.equal(await userCount(), 0);
  });

  test('logs never contain the authorization code, state or access token', async () => {
    const { jar, location } = await begin('discord');
    const state = location.searchParams.get('state') ?? '';
    await callback('discord', { code: 'secret-code-xyz', state }, jar);
    const text = logs.join('');
    assert.ok(text.length > 0, 'the logger is active');
    assert.ok(!text.includes('secret-code-xyz'));
    assert.ok(!text.includes(state));
    assert.ok(!text.includes('discord-access-token'));
  });

  test('unknown and disabled providers return 404; the landing page shows the disabled one as unavailable', async () => {
    await app.close();
    app = await startApp(testAuthConfig({ GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined }));
    for (const url of ['/auth/google', '/auth/google/callback?code=c&state=s', '/auth/twitter', '/auth/twitter/callback']) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 404, url);
    }
    const home = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.match(home.body, /href="\/auth\/discord"[^>]*>Sign in with Discord</);
    assert.doesNotMatch(home.body, /href="\/auth\/google"/);
    assert.match(home.body, /Sign in with Google \(unavailable\)/);
    const es = await app.inject({ method: 'GET', url: '/?lang=es' });
    assert.match(es.body, /Iniciar sesión con Google \(no disponible\)/);
  });

  test('session and state cookies are Secure when PUBLIC_BASE_URL is https', async () => {
    await app.close();
    app = await startApp(testAuthConfig({ PUBLIC_BASE_URL: 'https://fantasy.example' }));
    const { jar, location, res } = await begin('discord');
    assert.equal(location.searchParams.get('redirect_uri'), 'https://fantasy.example/auth/discord/callback');
    assert.equal(findCookie(res, STATE_COOKIE)?.attributes.get('secure'), true);
    const done = await callback('discord', { code: 'c', state: location.searchParams.get('state') ?? '' }, jar);
    const session = findCookie(done, SESSION_COOKIE);
    assert.equal(session?.attributes.get('secure'), true);
    assert.equal(session?.attributes.get('httponly'), true);
    assert.equal(session?.attributes.get('samesite'), 'Lax');
  });

  test('a tampered session cookie is treated as signed out', async () => {
    const jar = await signIn('discord');
    const value = jar.cookies.get(SESSION_COOKIE) ?? '';
    const [id = '', ...rest] = value.split('.');
    jar.cookies.set(SESSION_COOKIE, [String(Number(id) + 1), ...rest].join('.'));
    const account = await app.inject({ method: 'GET', url: '/account', headers: { cookie: jar.header() } });
    assert.equal(account.statusCode, 303);
    assert.equal(account.headers.location, '/');
  });

  test('GET /account requires a session and shows name, avatar, provider and a delete form', async () => {
    const signedOut = await app.inject({ method: 'GET', url: '/account' });
    assert.equal(signedOut.statusCode, 303);
    assert.equal(signedOut.headers.location, '/');

    const jar = await signIn('discord');
    const res = await app.inject({ method: 'GET', url: '/account?lang=en', headers: { cookie: jar.header() } });
    assert.equal(res.statusCode, 200);
    assert.equal(String(res.headers['cache-control']), 'no-store');
    assert.match(res.body, /Nelly/);
    assert.match(res.body, /<img src="https:\/\/cdn\.discordapp\.com\/avatars\/80351110224678912\/8342729096ea3675442027381ff50dfe\.png"/);
    assert.match(res.body, /Discord/);
    assert.match(res.body, /<form method="post" action="\/account\/delete">/);
    assert.match(res.body, /name="confirmation"/);
    csrfTokenIn(res.body);
  });

  test('avatar hosts are allowed by the CSP img-src', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    const csp = String(res.headers['content-security-policy']);
    const imgSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('img-src')) ?? '';
    assert.ok(imgSrc.includes('https://cdn.discordapp.com'));
    assert.ok(imgSrc.includes('https://*.googleusercontent.com'));
  });

  test('sign-out requires a CSRF token; with it the session is cleared', async () => {
    const jar = await signIn('discord');
    const noToken = await app.inject({ method: 'POST', url: '/auth/sign-out', headers: { cookie: jar.header() }, payload: {} });
    assert.equal(noToken.statusCode, 403);
    assert.equal(findCookie(noToken, SESSION_COOKIE), undefined);
    const stillIn = await app.inject({ method: 'GET', url: '/account', headers: { cookie: jar.header() } });
    assert.equal(stillIn.statusCode, 200, 'session unchanged after a rejected sign-out');

    const anonymous = new Jar();
    const anonymousHome = await app.inject({ method: 'GET', url: '/account', headers: { cookie: anonymous.header() } });
    assert.equal(anonymousHome.statusCode, 303);
    const wrongUserToken = await app.inject({
      method: 'POST',
      url: '/auth/sign-out',
      headers: { cookie: jar.header() },
      payload: { _csrf: 'forged-token' },
    });
    assert.equal(wrongUserToken.statusCode, 403);

    const home = await app.inject({ method: 'GET', url: '/', headers: { cookie: jar.header() } });
    jar.store(home);
    const res = await app.inject({
      method: 'POST',
      url: '/auth/sign-out',
      headers: { cookie: jar.header() },
      payload: { _csrf: csrfTokenIn(home.body) },
    });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/');
    assert.ok(isCleared(findCookie(res, SESSION_COOKIE)), 'session cookie cleared');
    jar.store(res);
    const after = await app.inject({ method: 'GET', url: '/account', headers: { cookie: jar.header() } });
    assert.equal(after.statusCode, 303);
  });

  test('a CSRF token issued to one user is rejected for another user', async () => {
    const alice = await signIn('discord');
    const aliceHome = await app.inject({ method: 'GET', url: '/', headers: { cookie: alice.header() } });
    alice.store(aliceHome);
    const token = csrfTokenIn(aliceHome.body);
    fake.googleUser = { sub: '99', name: 'Bob', picture: null };
    const bob = await signIn('google');
    bob.cookies.set('_csrf', alice.cookies.get('_csrf') ?? '');
    const res = await app.inject({ method: 'POST', url: '/auth/sign-out', headers: { cookie: bob.header() }, payload: { _csrf: token } });
    assert.equal(res.statusCode, 403);
  });

  test('account deletion requires CSRF and confirmation, then deletes the user and its identities and signs out', async () => {
    const jar = await signIn('discord');
    const userId = await sessionUserId(jar);
    const page = await app.inject({ method: 'GET', url: '/account?lang=en', headers: { cookie: jar.header() } });
    jar.store(page);
    const token = csrfTokenIn(page.body);

    const noToken = await app.inject({ method: 'POST', url: '/account/delete', headers: { cookie: jar.header() }, payload: { confirmation: 'DELETE' } });
    assert.equal(noToken.statusCode, 403);
    assert.ok(await getUser(db.sql, userId), 'user kept without CSRF token');

    const noConfirmation = await app.inject({
      method: 'POST',
      url: '/account/delete?lang=en',
      headers: { cookie: jar.header() },
      payload: { _csrf: token, confirmation: 'nope' },
    });
    assert.equal(noConfirmation.statusCode, 400);
    assert.match(noConfirmation.body, /Type DELETE to confirm/);
    assert.ok(await getUser(db.sql, userId), 'user kept without confirmation');

    const res = await app.inject({
      method: 'POST',
      url: '/account/delete?lang=en',
      headers: { cookie: jar.header() },
      payload: { _csrf: token, confirmation: ' delete ' },
    });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /Your account has been deleted/);
    assert.ok(isCleared(findCookie(res, SESSION_COOKIE)));
    assert.equal(await getUser(db.sql, userId), null);
    const identities = await db.sql`select 1 from user_identities where user_id = ${userId}`;
    assert.equal(identities.length, 0, 'identities cascade');

    jar.store(res);
    const again = await signIn('discord');
    assert.notEqual(await sessionUserId(again), userId, 'signing in again creates a new account');
  });

  test('the Spanish confirmation phrase is accepted', async () => {
    const jar = await signIn('google');
    const userId = await sessionUserId(jar);
    const page = await app.inject({ method: 'GET', url: '/account?lang=es', headers: { cookie: jar.header() } });
    jar.store(page);
    assert.match(page.body, /BORRAR/);
    const res = await app.inject({
      method: 'POST',
      url: '/account/delete?lang=es',
      headers: { cookie: jar.header() },
      payload: { _csrf: csrfTokenIn(page.body), confirmation: 'BORRAR' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(await getUser(db.sql, userId), null);
  });

  test('signed-out account deletion is redirected to sign in', async () => {
    const res = await app.inject({ method: 'POST', url: '/account/delete', payload: {} });
    assert.ok([303, 403].includes(res.statusCode));
    assert.equal(await userCount(), 0);
  });

  test('injected provider endpoints are used', async () => {
    await app.close();
    const custom = 'https://discord.test/authorize';
    const instance = buildApp({
      auth: { config: testAuthConfig(), db: db.sql, fetch: fake.fetch, endpoints: { discord: { authorize: custom } } },
    });
    await instance.ready();
    app = instance;
    const { location } = await begin('discord');
    assert.equal(`${location.origin}${location.pathname}`, '/authorize'.replace(/^/, 'https://discord.test'));
  });
});
