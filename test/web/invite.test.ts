/** Invite-only alpha (roadmap M2 "Invited users only"): `ALPHA_INVITE_CODE` gates new accounts only. */
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { inviteCodeMatches } from '../../src/web/auth/index.ts';
import { createTestDb, type TestDb } from '../helpers/db.ts';
import { fakeProviders, finishSignIn, isSignedIn, Jar, SESSION_COOKIE, testAuthConfig } from './helpers.ts';

const INVITE = 'alpha-invite-7Q2k9';

async function counts(db: TestDb) {
  const [row] = await db.sql<{ users: number; identities: number; sessions: number }[]>`
    select (select count(*)::int from users) as users,
           (select count(*)::int from user_identities) as identities,
           (select count(*)::int from sessions) as sessions`;
  return row;
}

/** Starts a sign-in with an optional invite query; returns the jar and the provider `state`. */
async function begin(app: FastifyInstance, provider: 'discord' | 'google', invite?: string | string[], jar = new Jar()) {
  const query = new URLSearchParams();
  for (const value of invite === undefined ? [] : [invite].flat()) query.append('invite', value);
  const url = `/auth/${provider}${query.size ? `?${query}` : ''}`;
  const res = await app.inject({ method: 'GET', url, headers: { cookie: jar.header() } });
  assert.equal(res.statusCode, 302, res.body);
  jar.store(res);
  const location = String(res.headers.location);
  const state = new URL(location).searchParams.get('state') ?? '';
  return { jar, state, location };
}

describe('invite-only alpha: ALPHA_INVITE_CODE set', () => {
  let db: TestDb;
  let app: FastifyInstance;
  let fake: ReturnType<typeof fakeProviders>;
  const lines: string[] = [];

  before(async () => {
    db = await createTestDb({ migrate: true });
  });
  after(async () => db.cleanup());
  beforeEach(async () => {
    await app?.close();
    await db.sql`delete from users`;
    await db.sql`delete from oauth_states`;
    lines.length = 0;
    fake = fakeProviders();
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(String(chunk));
        callback();
      },
    });
    app = buildApp({
      logger: { level: 'trace', stream },
      auth: { config: testAuthConfig({ ALPHA_INVITE_CODE: INVITE }), db: db.sql, fetch: fake.fetch },
    });
    await app.ready();
  });

  test('the landing page shows an invite code field that submits to the provider routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /<form[^>]*method="get"[^>]*>/);
    assert.match(res.body, /<input[^>]*name="invite"/);
    assert.match(res.body, /<label[^>]*for="invite"[^>]*>Invite code<\/label>/);
    assert.match(res.body, /formaction="\/auth\/discord"/);
    assert.match(res.body, /formaction="\/auth\/google"/);
  });

  test('a new user without an invite code gets 403 and no account, identity or session is created', async () => {
    const { jar, state } = await begin(app, 'discord');
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /An invite code is required to create an account during the closed alpha\./);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(jar.cookies.has(SESSION_COOKIE), false);
    assert.deepEqual(await counts(db), { users: 0, identities: 0, sessions: 0 });
    assert.equal(await isSignedIn(app, jar), false);
  });

  test('a new user with a wrong invite code gets 403 and no account is created', async () => {
    for (const wrong of ['nope', INVITE.slice(0, -1), `${INVITE}x`, INVITE.toUpperCase(), '', [INVITE, INVITE]]) {
      const { jar, state } = await begin(app, 'discord', wrong);
      const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
      assert.equal(res.statusCode, 403, `invite=${JSON.stringify(wrong)}`);
      assert.deepEqual(await counts(db), { users: 0, identities: 0, sessions: 0 });
    }
  });

  test('the invite-required page is translated (Spanish)', async () => {
    const { jar, state } = await begin(app, 'google');
    const res = await app.inject({
      method: 'GET',
      url: `/auth/google/callback?${new URLSearchParams({ code: 'auth-code', state })}`,
      headers: { cookie: jar.header(), 'accept-language': 'es' },
    });
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /Necesitas un código de invitación para crear una cuenta durante la alfa cerrada\./);
  });

  test('a new user with the right invite code is created and signed in', async () => {
    const { jar, state, location } = await begin(app, 'discord', ` ${INVITE} `);
    assert.equal(new URL(location).searchParams.has('invite'), false, 'the code is not sent to the provider');
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/');
    assert.deepEqual(await counts(db), { users: 1, identities: 1, sessions: 1 });
    assert.equal(await isSignedIn(app, jar), true);
  });

  test('an existing user signs in again without any invite code (and with a wrong one)', async () => {
    const first = await begin(app, 'discord', INVITE);
    assert.equal((await finishSignIn(app, 'discord', first.jar, { code: 'auth-code', state: first.state })).statusCode, 303);
    for (const invite of [undefined, 'wrong']) {
      const { jar, state } = await begin(app, 'discord', invite);
      const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
      assert.equal(res.statusCode, 303, `invite=${String(invite)}`);
      assert.equal(await isSignedIn(app, jar), true);
    }
    const { users, identities } = await counts(db);
    assert.deepEqual({ users, identities }, { users: 1, identities: 1 });
  });

  test('the invite code is never stored in the database or written to the logs', async () => {
    const { jar, state } = await begin(app, 'discord', INVITE);
    const stored = JSON.stringify(await db.sql`select * from oauth_states`);
    assert.ok(!stored.includes(INVITE), 'oauth_states does not hold the code');
    await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    const wrong = await begin(app, 'google', `${INVITE}-wrong`);
    await finishSignIn(app, 'google', wrong.jar, { code: 'auth-code', state: wrong.state });
    const log = lines.join('');
    assert.ok(log.length > 0, 'logger produced output');
    assert.ok(!log.includes(INVITE), 'logs do not contain the invite code');
  });
});

describe('invite-only alpha: ALPHA_INVITE_CODE unset (open sign-up)', () => {
  let db: TestDb;
  let app: FastifyInstance;

  before(async () => {
    db = await createTestDb({ migrate: true });
    app = buildApp({ auth: { config: testAuthConfig(), db: db.sql, fetch: fakeProviders().fetch } });
    await app.ready();
  });
  after(async () => {
    await app.close();
    await db.cleanup();
  });

  test('a new user signs up without a code and the landing page has no invite field', async () => {
    const home = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.doesNotMatch(home.body, /name="invite"/);
    assert.match(home.body, /href="\/auth\/discord"/);
    const { jar, state } = await begin(app, 'discord');
    const res = await finishSignIn(app, 'discord', jar, { code: 'auth-code', state });
    assert.equal(res.statusCode, 303);
    assert.equal((await counts(db)).users, 1);
  });

  test('a blank ALPHA_INVITE_CODE means open sign-up', () => {
    assert.equal(testAuthConfig({ ALPHA_INVITE_CODE: '   ' }).inviteCode, undefined);
    assert.equal(testAuthConfig({ ALPHA_INVITE_CODE: INVITE }).inviteCode, INVITE);
  });
});

describe('inviteCodeMatches (constant-time comparison)', () => {
  test('accepts only the exact code, whatever the lengths', () => {
    assert.equal(inviteCodeMatches(INVITE, INVITE), true);
    assert.equal(inviteCodeMatches(` ${INVITE}\n`, INVITE), true, 'surrounding whitespace is ignored');
    for (const candidate of [undefined, null, 42, [INVITE], '', 'a', INVITE.slice(1), `${INVITE}${INVITE}`, 'x'.repeat(10_000)]) {
      assert.equal(inviteCodeMatches(candidate, INVITE), false, JSON.stringify(candidate)?.slice(0, 20));
    }
  });
});
