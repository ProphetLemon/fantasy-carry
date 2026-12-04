import { createHash } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { getUser, revokeAllSessions } from '../../src/accounts/index.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import {
  accountCsrf,
  beginSignIn,
  fakeProviders,
  finishSignIn,
  isSignedIn,
  Jar,
  SESSION_COOKIE,
  signIn,
  testAuthConfig,
} from './helpers.ts';
import type { FakeProviders } from './helpers.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The opaque session id inside a signed cookie value (`<id>.<signature>`, URL-encoded). */
function sessionIdOf(jar: Jar): string {
  const raw = decodeURIComponent(jar.cookies.get(SESSION_COOKIE) ?? '');
  return raw.slice(0, raw.lastIndexOf('.'));
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

describe('server-side sessions (NFR-SEC-2) and OAuth state in the database', () => {
  let db: TestDb;
  let fake: FakeProviders;
  let clock: number;
  const apps: FastifyInstance[] = [];

  async function newApp(): Promise<FastifyInstance> {
    const app = buildApp({ auth: { config: testAuthConfig(), db: db.sql, fetch: fake.fetch, now: () => new Date(clock) } });
    await app.ready();
    apps.push(app);
    return app;
  }

  async function count(table: 'sessions' | 'oauth_states'): Promise<number> {
    const [row] = await db.sql<{ n: number }[]>`select count(*)::int as n from ${db.sql(table)}`;
    return row?.n ?? 0;
  }

  async function latestUserId(): Promise<number> {
    const [row] = await db.sql<{ id: number }[]>`select id from users order by id desc limit 1`;
    assert.ok(row);
    return row.id;
  }

  async function signOut(app: FastifyInstance, jar: Jar) {
    const token = await accountCsrf(app, jar);
    const res = await app.inject({ method: 'POST', url: '/auth/sign-out', headers: { cookie: jar.header() }, payload: { _csrf: token } });
    assert.equal(res.statusCode, 303);
    jar.store(res);
  }

  before(async () => {
    db = await createTestDb({ migrate: true });
  });

  beforeEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await db.sql`delete from users`;
    await db.sql`delete from oauth_states`;
    fake = fakeProviders();
    clock = Date.parse('2027-01-15T12:00:00Z');
  });

  after(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await db.cleanup();
  });

  test('the session cookie holds only a random opaque id; the database stores its SHA-256 hash', async () => {
    const app = await newApp();
    const jar = await signIn(app);
    const id = sessionIdOf(jar);
    assert.match(id, /^[A-Za-z0-9_-]{43}$/, '32 random bytes, base64url');
    assert.equal(decodeURIComponent(jar.cookies.get(SESSION_COOKIE) ?? '').split('.').length, 2, 'only <id>.<signature>');
    const userId = await latestUserId();
    const rows = await db.sql<{ idHash: Buffer; userId: number; provider: string; expiresAt: Date; revokedAt: Date | null }[]>`
      select id_hash as "idHash", user_id as "userId", provider, expires_at as "expiresAt", revoked_at as "revokedAt" from sessions`;
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.deepEqual(row?.idHash, sha256(id));
    assert.equal(row?.userId, userId);
    assert.equal(row?.provider, 'discord');
    assert.equal(row?.revokedAt, null);
    assert.equal(row?.expiresAt.getTime(), clock + 30 * DAY_MS);
    const raw = await db.sql`select 1 from sessions where encode(id_hash, 'escape') like ${`%${id}%`}`;
    assert.equal(raw.length, 0, 'the raw id is never stored');
  });

  test('a copied (stolen) cookie stops working after sign-out', async () => {
    const app = await newApp();
    const jar = await signIn(app);
    const stolen = jar.clone();
    assert.equal(await isSignedIn(app, stolen), true);
    await signOut(app, jar);
    assert.equal(await isSignedIn(app, jar), false);
    assert.equal(await isSignedIn(app, stolen), false, 'the server revoked the session');
  });

  test('signing in again rotates the session: the previous id is invalid, the new one works', async () => {
    const app = await newApp();
    const jar = await signIn(app);
    const old = jar.clone();
    await signIn(app, 'discord', jar);
    assert.notEqual(sessionIdOf(jar), sessionIdOf(old));
    assert.equal(await isSignedIn(app, jar), true);
    assert.equal(await isSignedIn(app, old), false, 'the old session id was revoked at sign-in');
  });

  test('account deletion invalidates every session of the user, on every device', async () => {
    const app = await newApp();
    const phone = await signIn(app);
    const laptop = await signIn(app);
    fake.googleUser = { sub: '5', name: 'Other', picture: null };
    const other = await signIn(app, 'google');
    const userId = (await db.sql<{ userId: number }[]>`select user_id as "userId" from user_identities where provider = 'discord'`)[0]?.userId;
    assert.ok(userId);

    const token = await accountCsrf(app, phone);
    const res = await app.inject({
      method: 'POST',
      url: '/account/delete?lang=en',
      headers: { cookie: phone.header() },
      payload: { _csrf: token, confirmation: 'DELETE' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(await getUser(db.sql, userId), null);
    assert.equal(await isSignedIn(app, laptop), false, 'other devices are signed out');
    const left = await db.sql`select 1 from sessions where user_id = ${userId}`;
    assert.equal(left.length, 0, 'sessions cascade with the user');
    assert.equal(await isSignedIn(app, other), true, 'other users are not affected');
  });

  test('revokeAllSessions signs a user out everywhere and leaves other users signed in', async () => {
    const app = await newApp();
    const a = await signIn(app);
    const b = await signIn(app);
    fake.googleUser = { sub: '6', name: 'Other', picture: null };
    const other = await signIn(app, 'google');
    const userId = (await db.sql<{ userId: number }[]>`select user_id as "userId" from user_identities where provider = 'discord'`)[0]?.userId;
    assert.equal(await revokeAllSessions(db.sql, userId as number, new Date(clock)), 2);
    assert.equal(await isSignedIn(app, a), false);
    assert.equal(await isSignedIn(app, b), false);
    assert.equal(await isSignedIn(app, other), true);
  });

  test('an expired session is rejected even when the cookie is still sent', async () => {
    const app = await newApp();
    const jar = await signIn(app);
    clock += 30 * DAY_MS - 1000;
    assert.equal(await isSignedIn(app, jar), true, 'valid just before expiry');
    clock += 2000;
    assert.equal(await isSignedIn(app, jar), false, 'rejected after expiry');
  });

  test('a session cookie with a tampered signature or an unknown id is rejected', async () => {
    const app = await newApp();
    const jar = await signIn(app);
    const value = jar.cookies.get(SESSION_COOKIE) ?? '';
    const tampered = jar.clone();
    tampered.cookies.set(SESSION_COOKIE, `${value.slice(0, -2)}${value.endsWith('A') ? 'BB' : 'AA'}`);
    assert.equal(await isSignedIn(app, tampered), false);
    const swapped = jar.clone();
    swapped.cookies.set(SESSION_COOKIE, value.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')));
    assert.equal(await isSignedIn(app, swapped), false);
    const legacy = jar.clone();
    legacy.cookies.set(SESSION_COOKIE, '1.discord.9999999999.nonce');
    assert.equal(await isSignedIn(app, legacy), false);
    assert.equal(await isSignedIn(app, jar), true);
  });

  test('a CSRF token is bound to the session, not only to the user', async () => {
    const app = await newApp();
    const first = await signIn(app);
    const second = await signIn(app);
    const token = await accountCsrf(app, first);
    second.cookies.set('_csrf', first.cookies.get('_csrf') ?? '');
    const res = await app.inject({ method: 'POST', url: '/auth/sign-out', headers: { cookie: second.header() }, payload: { _csrf: token } });
    assert.equal(res.statusCode, 403);
    assert.equal(await isSignedIn(app, second), true);
  });

  test('the OAuth state is stored hashed with its PKCE verifier and consumed by the callback', async () => {
    const app = await newApp();
    const { jar, state } = await beginSignIn(app, 'google');
    const rows = await db.sql<{ stateHash: Buffer; provider: string; expiresAt: Date }[]>`
      select state_hash as "stateHash", provider, expires_at as "expiresAt" from oauth_states`;
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0]?.stateHash, sha256(state));
    assert.equal(rows[0]?.provider, 'google');
    assert.equal(rows[0]?.expiresAt.getTime(), clock + 10 * 60 * 1000);
    const res = await finishSignIn(app, 'google', jar, { code: 'c', state });
    assert.equal(res.statusCode, 303);
    assert.equal(await count('oauth_states'), 0, 'single use');
  });

  test('an OAuth state is single use across two app instances sharing the database', async () => {
    const appA = await newApp();
    const appB = await newApp();
    const { jar, state } = await beginSignIn(appA);
    const replay = jar.clone();
    const first = await finishSignIn(appB, 'discord', jar, { code: 'c1', state });
    assert.equal(first.statusCode, 303, 'a state issued by one instance is accepted by another');
    const calls = fake.calls;
    const again = await finishSignIn(appA, 'discord', replay, { code: 'c2', state });
    assert.equal(again.statusCode, 400);
    assert.equal(fake.calls, calls, 'the replay never reached the provider');
    assert.equal(replay.cookies.has(SESSION_COOKIE), false);
  });

  test('an expired OAuth state is rejected and nothing is created', async () => {
    const app = await newApp();
    const { jar, state } = await beginSignIn(app);
    clock += 10 * 60 * 1000 + 1000;
    const res = await finishSignIn(app, 'discord', jar, { code: 'c', state });
    assert.equal(res.statusCode, 400);
    assert.equal(fake.calls, 0);
    assert.equal(await count('sessions'), 0);
  });

  test('expired and revoked rows are cleaned up opportunistically on sign-in', async () => {
    const app = await newApp();
    const old = await signIn(app);
    const revoked = await signIn(app);
    await signOut(app, revoked);
    await beginSignIn(app);
    clock += 31 * DAY_MS;
    fake.googleUser = { sub: '7', name: 'Later', picture: null };
    const later = await signIn(app, 'google');
    assert.equal(await isSignedIn(app, old), false);
    assert.equal(await count('sessions'), 1, 'only the new session is left');
    assert.equal(await count('oauth_states'), 0, 'the abandoned attempt is gone');
    assert.equal(await isSignedIn(app, later), true);
  });
});
