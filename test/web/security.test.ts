import { gunzipSync } from 'node:zlib';
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { clientIpKey, RATE_LIMITS } from '../../src/web/auth/index.ts';
import { getUser } from '../../src/accounts/index.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { accountCsrf, fakeProviders, isSignedIn, Jar, signIn, testAuthConfig } from './helpers.ts';
import type { FakeProviders } from './helpers.ts';

describe('rate limits (NFR-SEC-4)', () => {
  let db: TestDb;
  let fake: FakeProviders;
  let app: FastifyInstance;
  /** Side effects of the test-only mutation route. */
  let mutations: number;

  async function newApp(options: { trustProxy?: boolean } = {}): Promise<FastifyInstance> {
    const instance = buildApp({ ...options, auth: { config: testAuthConfig(), db: db.sql, fetch: fake.fetch } });
    // Test-only mutation standing in for the pages' POST routes (join, lineup save).
    instance.after(() => {
      instance.post('/__mutation', { preHandler: instance.csrfProtection }, async () => {
        mutations += 1;
        return { ok: true };
      });
    });
    await instance.ready();
    return instance;
  }

  async function count(table: 'sessions' | 'oauth_states' | 'users'): Promise<number> {
    const [row] = await db.sql<{ n: number }[]>`select count(*)::int as n from ${db.sql(table)}`;
    return row?.n ?? 0;
  }

  async function mutate(jar: Jar, token: string, remoteAddress?: string) {
    return app.inject({ method: 'POST', url: '/__mutation', remoteAddress, headers: { cookie: jar.header() }, payload: { _csrf: token } });
  }

  before(async () => {
    db = await createTestDb({ migrate: true });
  });

  beforeEach(async () => {
    await app?.close();
    await db.sql`delete from users`;
    await db.sql`delete from oauth_states`;
    fake = fakeProviders();
    mutations = 0;
    app = await newApp();
  });

  after(async () => {
    await app?.close();
    await db.cleanup();
  });

  test('the limits are the proposed values', () => {
    assert.deepEqual(RATE_LIMITS, {
      auth: { max: 20, timeWindow: 60_000 },
      mutation: { max: 30, timeWindow: 60_000 },
      accountDeletion: { max: 5, timeWindow: 3_600_000 },
      dataExport: { max: 5, timeWindow: 3_600_000 },
    });
  });

  test('/auth/* allows 20 requests per minute per IP, then answers 429 without creating a sign-in attempt', async () => {
    for (let i = 0; i < 20; i += 1) {
      const res = await app.inject({ method: 'GET', url: '/auth/discord', remoteAddress: '203.0.113.1' });
      assert.equal(res.statusCode, 302, `request ${i + 1}`);
    }
    assert.equal(await count('oauth_states'), 20);
    const limited = await app.inject({ method: 'GET', url: '/auth/google', remoteAddress: '203.0.113.1' });
    assert.equal(limited.statusCode, 429);
    assert.ok(Number(limited.headers['retry-after']) > 0, 'Retry-After is sent');
    assert.equal(limited.headers['set-cookie'], undefined, 'no state cookie');
    assert.equal(await count('oauth_states'), 20, 'no side effect');

    const callback = await app.inject({ method: 'GET', url: '/auth/discord/callback?code=c&state=s', remoteAddress: '203.0.113.1' });
    assert.equal(callback.statusCode, 429, 'the callback shares the budget');
    assert.equal(fake.calls, 0);
    assert.equal(await count('users'), 0);

    const otherIp = await app.inject({ method: 'GET', url: '/auth/discord', remoteAddress: '203.0.113.2' });
    assert.equal(otherIp.statusCode, 302, 'other IPs keep their own budget');
  });

  test('POST mutations allow 30 per minute per user (IP for anonymous visitors), then 429 without side effects', async () => {
    const alice = await signIn(app);
    const aliceToken = await accountCsrf(app, alice);
    fake.googleUser = { sub: '9', name: 'Bob', picture: null };
    const bob = await signIn(app, 'google');
    const bobToken = await accountCsrf(app, bob);

    for (let i = 0; i < 30; i += 1) {
      // Different IPs: the budget follows the user, not the address.
      const res = await mutate(alice, aliceToken, `198.51.100.${i + 1}`);
      assert.equal(res.statusCode, 200, `request ${i + 1}`);
    }
    const limited = await mutate(alice, aliceToken, '198.51.100.200');
    assert.equal(limited.statusCode, 429);
    assert.equal(mutations, 30, 'the rejected request did nothing');
    assert.equal((await mutate(bob, bobToken)).statusCode, 200, 'another user from the same IP is not limited');
    assert.equal(mutations, 31);

    const home = await app.inject({ method: 'GET', url: '/', headers: { cookie: alice.header() } });
    assert.equal(home.statusCode, 200, 'GET requests are not limited by the mutation budget');
  });

  test('anonymous POST requests are limited per IP', async () => {
    const anonymous = new Jar();
    for (let i = 0; i < 30; i += 1) {
      const res = await app.inject({ method: 'POST', url: '/__mutation', remoteAddress: '192.0.2.9', payload: {} });
      assert.equal(res.statusCode, 403, 'no CSRF token');
    }
    const limited = await app.inject({ method: 'POST', url: '/__mutation', remoteAddress: '192.0.2.9', headers: { cookie: anonymous.header() }, payload: {} });
    assert.equal(limited.statusCode, 429);
    const otherIp = await app.inject({ method: 'POST', url: '/__mutation', remoteAddress: '192.0.2.10', payload: {} });
    assert.equal(otherIp.statusCode, 403);
  });

  test('account deletion allows 5 attempts per hour per user; the 6th is 429 and deletes nothing', async () => {
    const jar = await signIn(app);
    const [user] = await db.sql<{ id: number }[]>`select id from users`;
    const token = await accountCsrf(app, jar);
    for (let i = 0; i < 5; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/account/delete?lang=en',
        headers: { cookie: jar.header() },
        payload: { _csrf: token, confirmation: 'nope' },
      });
      assert.equal(res.statusCode, 400, `attempt ${i + 1}`);
    }
    const limited = await app.inject({
      method: 'POST',
      url: '/account/delete?lang=en',
      headers: { cookie: jar.header() },
      payload: { _csrf: token, confirmation: 'DELETE' },
    });
    assert.equal(limited.statusCode, 429);
    assert.ok(await getUser(db.sql, user?.id as number), 'the account still exists');
    assert.equal(await count('sessions'), 1);
    assert.equal(await isSignedIn(app, jar), true, 'still signed in');
    assert.equal((await mutate(jar, token)).statusCode, 200, 'deletion has its own budget');
  });

  test('IPv6 clients are keyed by their /64; IPv4-mapped addresses by their IPv4 address', () => {
    assert.equal(clientIpKey('2001:db8:1:2::1'), clientIpKey('2001:db8:1:2:ffff:ffff:ffff:ffff'));
    assert.equal(clientIpKey('2001:db8:1:2::1'), 'ip6:2001:db8:1:2::/64');
    assert.notEqual(clientIpKey('2001:db8:1:2::1'), clientIpKey('2001:db8:1:3::1'));
    assert.equal(clientIpKey('::1'), 'ip6:0:0:0:0::/64');
    assert.equal(clientIpKey('::ffff:203.0.113.7'), 'ip:203.0.113.7');
    assert.equal(clientIpKey('203.0.113.7'), 'ip:203.0.113.7');
  });

  test('behind a trusted proxy the client IP comes from X-Forwarded-For', async () => {
    await app.close();
    app = await newApp({ trustProxy: true });
    for (let i = 0; i < 20; i += 1) {
      await app.inject({ method: 'GET', url: '/auth/discord', headers: { 'x-forwarded-for': '203.0.113.50' } });
    }
    const limited = await app.inject({ method: 'GET', url: '/auth/discord', headers: { 'x-forwarded-for': '203.0.113.50' } });
    assert.equal(limited.statusCode, 429);
    const other = await app.inject({ method: 'GET', url: '/auth/discord', headers: { 'x-forwarded-for': '203.0.113.51' } });
    assert.equal(other.statusCode, 302);
  });
});

describe('compression (NFR-PERF-3)', () => {
  let app: FastifyInstance;

  before(async () => {
    app = buildApp({ auth: { config: testAuthConfig() } });
    app.after(() => {
      app.get('/__large', async (_request, reply) => reply.type('text/html; charset=utf-8').send(`<!doctype html><p>${'fantasy '.repeat(5000)}</p>`));
    });
    await app.ready();
  });

  after(async () => {
    await app.close();
  });

  test('a large HTML response is gzip-compressed when the client accepts gzip', async () => {
    const res = await app.inject({ method: 'GET', url: '/__large', headers: { 'accept-encoding': 'gzip' } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], 'gzip');
    assert.match(String(res.headers.vary), /accept-encoding/i);
    const body = gunzipSync(res.rawPayload).toString('utf8');
    assert.ok(body.startsWith('<!doctype html><p>fantasy'));
    assert.ok(res.rawPayload.length < body.length / 10);
  });

  test('static JavaScript (htmx) is compressed too', async () => {
    const res = await app.inject({ method: 'GET', url: '/vendor/htmx.min.js', headers: { 'accept-encoding': 'gzip' } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], 'gzip');
    assert.ok(gunzipSync(res.rawPayload).toString('utf8').includes('htmx'));
  });

  test('without Accept-Encoding the response is sent uncompressed', async () => {
    const res = await app.inject({ method: 'GET', url: '/__large' });
    assert.equal(res.headers['content-encoding'], undefined);
    assert.ok(res.body.startsWith('<!doctype html>'));
  });
});
