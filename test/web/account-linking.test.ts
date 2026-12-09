/**
 * Account linking (odd/tasks/account-linking.md, S3-S13): a signed-in player links another provider's identity to
 * their account from the account page. Everything goes through the public HTTP interface with fake providers.
 */
import { Writable } from 'node:stream';
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import type { RateLimits } from '../../src/web/auth/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedPacks } from '../packs/helpers.ts';
import {
  accountCsrf,
  beginSignIn,
  csrfTokenIn,
  fakeProviders,
  finishSignIn,
  isSignedIn,
  Jar,
  SESSION_COOKIE,
  STATE_COOKIE,
  testAuthConfig,
} from './helpers.ts';
import type { FakeProviders } from './helpers.ts';
import { elementById, textOf } from './pages/helpers.ts';

const DISCORD_A = { id: '111111111111111111', username: 'alba', global_name: 'Alba', avatar: null };
const DISCORD_C = { id: '333333333333333333', username: 'carla', global_name: 'Carla', avatar: null };
const GOOGLE_B = { sub: '222222222222222222222', name: 'Bruno Google', picture: null };
const GOOGLE_D = { sub: '444444444444444444444', name: 'Dora Google', picture: null };

let db: TestDb;
let fake: FakeProviders;
let app: FastifyInstance;
let logs: string[];
const clock = { now: new Date('2027-01-10T12:00:00Z') };

async function startApp(env: Record<string, string | undefined> = {}, rateLimits: Partial<RateLimits> = {}): Promise<FastifyInstance> {
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logs.push(String(chunk));
      callback();
    },
  });
  const unlimited = { max: 1_000_000, timeWindow: 60_000 };
  const instance = buildApp({
    logger: { level: 'info', stream },
    auth: { config: testAuthConfig(env), db: db.sql, fetch: fake.fetch, now: () => clock.now },
    pages: { now: () => clock.now },
    rateLimits: { auth: unlimited, mutation: unlimited, accountDeletion: unlimited, ...rateLimits },
  });
  await instance.ready();
  return instance;
}

async function restart(env: Record<string, string | undefined> = {}, rateLimits: Partial<RateLimits> = {}): Promise<void> {
  await app?.close();
  app = await startApp(env, rateLimits);
}

/** Signs in with the fake provider's current profile; returns the jar holding the session. */
async function signInAs(provider: 'discord' | 'google', profile: Record<string, unknown>, query = ''): Promise<Jar> {
  if (provider === 'discord') fake.discordUser = profile;
  else fake.googleUser = profile;
  const jar = new Jar();
  const start = await app.inject({ method: 'GET', url: `/auth/${provider}${query}`, headers: { cookie: jar.header() } });
  assert.equal(start.statusCode, 302, start.body);
  jar.store(start);
  const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
  const res = await finishSignIn(app, provider, jar, { code: 'auth-code', state });
  assert.equal(res.statusCode, 303, res.body);
  return jar;
}

async function post(jar: Jar, url: string, form: Record<string, string>): Promise<LightMyRequestResponse> {
  const res = await app.inject({
    method: 'POST',
    url,
    payload: new URLSearchParams(form).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() },
  });
  jar.store(res);
  return res;
}

/** POST /auth/:provider/link with a valid CSRF token from the account page. */
async function startLink(jar: Jar, provider: 'discord' | 'google'): Promise<LightMyRequestResponse> {
  const csrf = await accountCsrf(app, jar);
  return post(jar, `/auth/${provider}/link`, { _csrf: csrf });
}

/** Starts a link and completes it at the provider as `profile`; returns the callback response. */
async function link(jar: Jar, provider: 'discord' | 'google', profile: Record<string, unknown>): Promise<LightMyRequestResponse> {
  const start = await startLink(jar, provider);
  assert.equal(start.statusCode, 302, start.body);
  const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
  if (provider === 'discord') fake.discordUser = profile;
  else fake.googleUser = profile;
  return finishSignIn(app, provider, jar, { code: 'link-code', state });
}

function hidden(html: string, name: string): string {
  const match = new RegExp(`name="${name}" value="([^"]+)"`).exec(html);
  assert.ok(match, `page has a hidden ${name} field`);
  return match[1] as string;
}

async function confirm(jar: Jar, page: LightMyRequestResponse, phrase: string, token = hidden(page.body, 'token')) {
  return post(jar, '/account/link/confirm', { _csrf: csrfTokenIn(page.body), token, confirmation: phrase });
}

async function userIdOf(provider: string, subject: string): Promise<number | null> {
  const [row] = await db.sql<{ userId: number }[]>`
    select user_id as "userId" from user_identities where provider = ${provider} and subject = ${subject}`;
  return row?.userId ?? null;
}

async function identitiesOf(userId: number): Promise<string[]> {
  const rows = await db.sql<{ provider: string; subject: string }[]>`
    select provider, subject from user_identities where user_id = ${userId} order by provider`;
  return rows.map((row) => `${row.provider}:${row.subject}`);
}

async function count(table: string): Promise<number> {
  const [row] = await db.sql<{ n: number }[]>`select count(*)::int as n from ${db.sql(table)}`;
  return row?.n ?? 0;
}

async function userExists(userId: number): Promise<boolean> {
  const [row] = await db.sql<{ n: number }[]>`select count(*)::int as n from users where id = ${userId}`;
  return row?.n === 1;
}

async function sessionUsers(): Promise<number[]> {
  const rows = await db.sql<{ userId: number }[]>`
    select distinct user_id as "userId" from sessions where revoked_at is null order by user_id`;
  return rows.map((row) => row.userId);
}

/** A's account (Discord) and B's account (Google) that has joined LEC and received its welcome pack. */
async function twoAccounts(): Promise<{ a: Jar; b: Jar; aId: number; bId: number }> {
  const a = await signInAs('discord', DISCORD_A);
  const b = await signInAs('google', GOOGLE_B);
  const join = await post(b, '/competitions/lec/join', { _csrf: await accountCsrf(app, b) });
  assert.equal(join.statusCode, 303, join.body);
  const packs = await app.inject({ method: 'GET', url: '/c/lec/packs', headers: { cookie: b.header() } });
  assert.equal(packs.statusCode, 200);
  const aId = (await userIdOf('discord', DISCORD_A.id)) ?? assert.fail('no account A');
  const bId = (await userIdOf('google', GOOGLE_B.sub)) ?? assert.fail('no account B');
  return { a, b, aId, bId };
}

before(async () => {
  db = await createTestDb({ migrate: true });
  await seedPacks(db.sql);
});

after(async () => {
  await app?.close();
  await db.cleanup();
});

beforeEach(async () => {
  await db.sql`delete from users`;
  await db.sql`delete from welcome_pack_claims`;
  await db.sql`delete from oauth_states`;
  clock.now = new Date('2027-01-10T12:00:00Z');
  fake = fakeProviders();
  logs = [];
  await restart();
});

describe('starting a link (S3, S7, S13)', () => {
  test('needs a signed-in user and a CSRF token, and stores nothing otherwise', async () => {
    const anonymous = new Jar();
    const signedOut = await post(anonymous, '/auth/google/link', { _csrf: 'x' });
    assert.ok([303, 403].includes(signedOut.statusCode), `status ${signedOut.statusCode}`);
    assert.notEqual(signedOut.statusCode, 302);

    const a = await signInAs('discord', DISCORD_A);
    const noCsrf = await post(a, '/auth/google/link', {});
    assert.equal(noCsrf.statusCode, 403);
    assert.equal(await count('oauth_states'), 0);
    assert.equal(fake.calls, 2, 'only the sign-in reached the provider');
  });

  test('redirects to the provider with a state bound to this browser', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const res = await startLink(a, 'google');
    assert.equal(res.statusCode, 302);
    const location = new URL(String(res.headers.location));
    assert.equal(`${location.origin}${location.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(location.searchParams.get('scope'), 'openid profile');
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(a.cookies.has(STATE_COOKIE));
    const [row] = await db.sql<{ linkUserId: number }[]>`select link_user_id as "linkUserId" from oauth_states`;
    assert.equal(row?.linkUserId, await userIdOf('discord', DISCORD_A.id));
  });

  test('is refused when the account already has that provider (S7), with no provider round-trip', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const calls = fake.calls;
    const res = await startLink(a, 'discord');
    assert.equal(res.statusCode, 409);
    assert.ok(textOf(res.body).includes(en['link.providerTaken'].replace('{provider}', 'Discord')));
    assert.equal(await count('oauth_states'), 0);
    assert.equal(fake.calls, calls);
  });

  test('is rate limited like sign-in (S13)', async () => {
    await restart({}, { auth: { max: 4, timeWindow: 60_000 } });
    const a = await signInAs('discord', DISCORD_A); // two auth requests
    assert.equal((await startLink(a, 'google')).statusCode, 302);
    assert.equal((await startLink(a, 'google')).statusCode, 302);
    const limited = await startLink(a, 'google');
    assert.equal(limited.statusCode, 429);
  });
});

describe('linking an identity without an account (S5, S9, S11)', () => {
  test('attaches it to the current account; signing in with it later opens the same account', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const aId = (await userIdOf('discord', DISCORD_A.id)) as number;
    const res = await link(a, 'google', GOOGLE_D);
    assert.equal(res.statusCode, 303, res.body);
    assert.equal(res.headers.location, '/account?linked=google');
    assert.equal(await count('users'), 1);
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`, `google:${GOOGLE_D.sub}`]);
    assert.deepEqual(await sessionUsers(), [aId], 'no new session for another account');

    const page = await app.inject({ method: 'GET', url: '/account?linked=google', headers: { cookie: a.header() } });
    const text = textOf(page.body);
    assert.ok(text.includes(en['link.linked'].replace('{provider}', 'Google')), text);
    const linked = textOf(elementById(page.body, 'linked-providers') ?? '');
    assert.ok(linked.includes('Discord') && linked.includes('Google'), linked);
    assert.ok(!page.body.includes('action="/auth/google/link"'), 'no link button for a linked provider');

    const viaGoogle = await signInAs('google', GOOGLE_D);
    assert.ok(await isSignedIn(app, viaGoogle));
    assert.equal(await count('users'), 1);
    assert.deepEqual(await sessionUsers(), [aId]);
  });

  test('the account page offers a link button for each enabled, unlinked provider (S3, S11)', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const page = await app.inject({ method: 'GET', url: '/account', headers: { cookie: a.header() } });
    assert.ok(page.body.includes('action="/auth/google/link"'));
    assert.ok(!page.body.includes('action="/auth/discord/link"'));
    assert.ok(textOf(page.body).includes(en['link.button'].replace('{provider}', 'Google')));
    const linked = textOf(elementById(page.body, 'linked-providers') ?? '');
    assert.ok(linked.includes('Discord') && !linked.includes('Google'), linked);
  });

  test('the invite-only gate does not apply: linking never creates an account (S9)', async () => {
    await restart({ ALPHA_INVITE_CODE: 'secret-invite' });
    const a = await signInAs('discord', DISCORD_A, '?invite=secret-invite');
    const aId = (await userIdOf('discord', DISCORD_A.id)) as number;
    const res = await link(a, 'google', GOOGLE_D);
    assert.equal(res.statusCode, 303, res.body);
    assert.equal(res.headers.location, '/account?linked=google');
    assert.equal(await count('users'), 1);
    assert.equal(await userIdOf('google', GOOGLE_D.sub), aId);
  });
});

describe('linking an identity already on the account or another of the same provider (S6, S7)', () => {
  test('the same identity changes nothing and says so', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const aId = (await userIdOf('discord', DISCORD_A.id)) as number;
    // Two attempts started before either finished (the start check cannot see the other one).
    const first = a.clone();
    const second = a.clone();
    const s1 = await startLink(first, 'google');
    const s2 = await startLink(second, 'google');
    fake.googleUser = GOOGLE_D;
    const state1 = new URL(String(s1.headers.location)).searchParams.get('state') ?? '';
    const state2 = new URL(String(s2.headers.location)).searchParams.get('state') ?? '';
    assert.equal((await finishSignIn(app, 'google', first, { code: 'c', state: state1 })).statusCode, 303);
    const again = await finishSignIn(app, 'google', second, { code: 'c', state: state2 });
    assert.equal(again.statusCode, 303);
    assert.equal(again.headers.location, '/account?alreadyLinked=google');
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`, `google:${GOOGLE_D.sub}`]);
    const page = await app.inject({ method: 'GET', url: '/account?alreadyLinked=google', headers: { cookie: a.header() } });
    assert.ok(textOf(page.body).includes(en['link.alreadyLinked'].replace('{provider}', 'Google')));
  });

  test('a second, different identity of a provider the account has is refused at the callback too', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const aId = (await userIdOf('discord', DISCORD_A.id)) as number;
    const first = a.clone();
    const second = a.clone();
    const s1 = await startLink(first, 'google');
    const s2 = await startLink(second, 'google');
    fake.googleUser = GOOGLE_D;
    await finishSignIn(app, 'google', first, { code: 'c', state: new URL(String(s1.headers.location)).searchParams.get('state') ?? '' });
    fake.googleUser = GOOGLE_B;
    const res = await finishSignIn(app, 'google', second, {
      code: 'c',
      state: new URL(String(s2.headers.location)).searchParams.get('state') ?? '',
    });
    assert.equal(res.statusCode, 409);
    assert.ok(textOf(res.body).includes(en['link.providerTaken'].replace('{provider}', 'Google')));
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`, `google:${GOOGLE_D.sub}`]);
    assert.equal(await userIdOf('google', GOOGLE_B.sub), null);
    assert.equal(await count('users'), 1);
  });
});

describe('a link callback bound to the browser and the user (S4)', () => {
  test('changes nothing once the session that started it is gone', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const start = await startLink(a, 'google');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const out = await post(a, '/auth/sign-out', { _csrf: await accountCsrf(app, a) });
    assert.equal(out.statusCode, 303);
    fake.googleUser = GOOGLE_D;
    const calls = fake.calls;
    const res = await finishSignIn(app, 'google', a, { code: 'c', state });
    assert.equal(res.statusCode, 400);
    assert.equal(fake.calls, calls, 'the code is never exchanged');
    assert.equal(await count('users'), 1);
    assert.equal(await userIdOf('google', GOOGLE_D.sub), null);
    assert.ok(!a.cookies.has(SESSION_COOKIE));
  });

  test('changes nothing when another user finishes it', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const c = await signInAs('discord', DISCORD_C);
    const cId = (await userIdOf('discord', DISCORD_C.id)) as number;
    const start = await startLink(a, 'google');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    c.cookies.set(STATE_COOKIE, a.cookies.get(STATE_COOKIE) as string);
    fake.googleUser = GOOGLE_D;
    const res = await finishSignIn(app, 'google', c, { code: 'c', state });
    assert.equal(res.statusCode, 400);
    assert.equal(await count('users'), 2);
    assert.equal(await userIdOf('google', GOOGLE_D.sub), null);
    assert.deepEqual(await identitiesOf(cId), [`discord:${DISCORD_C.id}`]);
  });

  test('a cancelled provider sign-in changes nothing', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const aId = (await userIdOf('discord', DISCORD_A.id)) as number;
    const start = await startLink(a, 'google');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const res = await finishSignIn(app, 'google', a, { error: 'access_denied', state });
    assert.equal(res.statusCode, 400);
    assert.ok(textOf(res.body).includes(en['auth.cancelled']));
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`]);
    assert.ok(await isSignedIn(app, a), 'still signed in');
  });

  test('a reused link attempt changes nothing', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const aId = (await userIdOf('discord', DISCORD_A.id)) as number;
    const start = await startLink(a, 'google');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const cookie = a.cookies.get(STATE_COOKIE) as string;
    fake.googleUser = GOOGLE_D;
    assert.equal((await finishSignIn(app, 'google', a, { code: 'c', state })).statusCode, 303);
    await db.sql`delete from user_identities where provider = 'google'`;
    a.cookies.set(STATE_COOKIE, cookie);
    const replay = await finishSignIn(app, 'google', a, { code: 'c', state });
    assert.equal(replay.statusCode, 400);
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`]);
  });
});

describe('linking an identity of another account (S2, S8, S10)', () => {
  test('shows what the other account has, then deletes it and moves the identity on confirmation', async () => {
    const { a, b, aId, bId } = await twoAccounts();
    const [packs] = await db.sql<{ n: number }[]>`select count(*)::int as n from packs where user_id = ${bId} and opened_at is null`;
    assert.ok((packs?.n ?? 0) > 0, 'B received the welcome pack');

    const page = await link(a, 'google', GOOGLE_B);
    assert.equal(page.statusCode, 200, page.body);
    assert.equal(page.headers['cache-control'], 'no-store');
    const text = textOf(page.body);
    assert.ok(text.includes('Bruno Google'), text);
    assert.equal(textOf(elementById(page.body, 'other-competitions') ?? ''), '1');
    assert.equal(textOf(elementById(page.body, 'other-packs') ?? ''), String(packs?.n));
    assert.equal(textOf(elementById(page.body, 'other-cards') ?? ''), '0');
    assert.equal(textOf(elementById(page.body, 'other-leagues') ?? ''), '0');
    assert.equal(textOf(elementById(page.body, 'other-lineups') ?? ''), '0');
    assert.equal(await userIdOf('google', GOOGLE_B.sub), bId, 'nothing changed yet');
    assert.equal(await count('account_link_confirmations'), 1);

    const done = await confirm(a, page, 'DELETE');
    assert.equal(done.statusCode, 303, done.body);
    assert.equal(done.headers.location, '/account?linked=google');
    assert.equal(await userExists(bId), false);
    assert.equal(await userIdOf('google', GOOGLE_B.sub), aId);
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`, `google:${GOOGLE_B.sub}`]);
    const [left] = await db.sql<{ n: number }[]>`
      select (select count(*) from packs where user_id = ${bId})
           + (select count(*) from competition_members where user_id = ${bId})
           + (select count(*) from sessions where user_id = ${bId})::int as n`;
    assert.equal(Number(left?.n), 0, "B's data is gone");
    assert.equal(await isSignedIn(app, b), false, 'B is signed out everywhere');
    assert.ok(await isSignedIn(app, a));
    assert.equal(await count('account_link_confirmations'), 0);

    const viaGoogle = await signInAs('google', GOOGLE_B);
    assert.ok(await isSignedIn(app, viaGoogle));
    assert.deepEqual(await sessionUsers(), [aId]);

    const log = logs.join('');
    assert.ok(!log.includes(GOOGLE_B.sub) && !log.includes('Bruno Google'), 'no subject or name in the logs');
    assert.ok(!log.includes(hidden(page.body, 'token')), 'no token in the logs');
  });

  test('a wrong phrase changes nothing and asks again; the confirmation still works afterwards', async () => {
    const { a, aId, bId } = await twoAccounts();
    const page = await link(a, 'google', GOOGLE_B);
    const wrong = await confirm(a, page, 'NOPE');
    assert.equal(wrong.statusCode, 400);
    assert.ok(textOf(wrong.body).includes(en['account.confirmError']));
    assert.ok(await userExists(bId));
    assert.equal(await userIdOf('google', GOOGLE_B.sub), bId);
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`]);
    const ok = await confirm(a, wrong, 'borrar');
    assert.equal(ok.statusCode, 303, ok.body);
    assert.equal(await userIdOf('google', GOOGLE_B.sub), aId);
  });

  test('the confirmation is single-use', async () => {
    const { a, aId } = await twoAccounts();
    const page = await link(a, 'google', GOOGLE_B);
    assert.equal((await confirm(a, page, 'DELETE')).statusCode, 303);
    const users = await count('users');
    const again = await confirm(a, page, 'DELETE');
    assert.equal(again.statusCode, 400);
    assert.equal(await count('users'), users);
    assert.ok(await userExists(aId));
  });

  test('the confirmation expires after 10 minutes', async () => {
    const { a, aId, bId } = await twoAccounts();
    const page = await link(a, 'google', GOOGLE_B);
    clock.now = new Date(clock.now.getTime() + 10 * 60_000 + 1);
    const late = await confirm(a, page, 'DELETE');
    assert.equal(late.statusCode, 400);
    assert.ok(await userExists(bId));
    assert.equal(await userIdOf('google', GOOGLE_B.sub), bId);
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`]);
  });

  test('an expired confirmation is deleted by the next sign-in or link start, and by a posted confirmation (B1)', async () => {
    const { a } = await twoAccounts();
    await link(a, 'google', GOOGLE_B);
    assert.equal(await count('account_link_confirmations'), 1);
    clock.now = new Date(clock.now.getTime() + 10 * 60_000 + 1);
    await beginSignIn(app, 'discord');
    assert.equal(await count('account_link_confirmations'), 0, 'swept by a sign-in start');

    clock.now = new Date('2027-01-10T12:00:00Z');
    const page = await link(a, 'google', GOOGLE_B);
    assert.equal(await count('account_link_confirmations'), 1);
    clock.now = new Date(clock.now.getTime() + 10 * 60_000 + 1);
    const late = await confirm(a, page, 'NOPE');
    assert.equal(late.statusCode, 400);
    assert.equal(await count('account_link_confirmations'), 0, 'swept by a posted confirmation');
  });

  test('another signed-in user cannot use it, and it stays usable by its owner', async () => {
    const { a, aId, bId } = await twoAccounts();
    const page = await link(a, 'google', GOOGLE_B);
    const c = await signInAs('discord', DISCORD_C);
    const cId = (await userIdOf('discord', DISCORD_C.id)) as number;
    const csrf = await accountCsrf(app, c);
    const stolen = await post(c, '/account/link/confirm', { _csrf: csrf, token: hidden(page.body, 'token'), confirmation: 'DELETE' });
    assert.equal(stolen.statusCode, 400);
    assert.ok(await userExists(bId));
    assert.equal(await userIdOf('google', GOOGLE_B.sub), bId);
    assert.deepEqual(await identitiesOf(cId), [`discord:${DISCORD_C.id}`]);
    assert.equal((await confirm(a, page, 'DELETE')).statusCode, 303);
    assert.equal(await userIdOf('google', GOOGLE_B.sub), aId);
  });

  test('needs a CSRF token', async () => {
    const { a, bId } = await twoAccounts();
    const page = await link(a, 'google', GOOGLE_B);
    const res = await post(a, '/account/link/confirm', { token: hidden(page.body, 'token'), confirmation: 'DELETE' });
    assert.equal(res.statusCode, 403);
    assert.ok(await userExists(bId));
  });

  test('an identity that changed hands meanwhile changes nothing', async () => {
    const { a, b, aId, bId } = await twoAccounts();
    const page = await link(a, 'google', GOOGLE_B);
    const del = await post(b, '/account/delete', { _csrf: await accountCsrf(app, b), confirmation: 'DELETE' });
    assert.equal(del.statusCode, 200);
    assert.equal(await userExists(bId), false);
    const res = await confirm(a, page, 'DELETE');
    assert.equal(res.statusCode, 400);
    assert.equal(await userIdOf('google', GOOGLE_B.sub), null);
    assert.deepEqual(await identitiesOf(aId), [`discord:${DISCORD_A.id}`]);
  });

  test('is rate limited like account deletion (S13)', async () => {
    await restart({}, { accountDeletion: { max: 2, timeWindow: 60_000 } });
    const { a, bId } = await twoAccounts();
    const page = await link(a, 'google', GOOGLE_B);
    assert.equal((await confirm(a, page, 'x')).statusCode, 400);
    assert.equal((await confirm(a, page, 'y')).statusCode, 400);
    assert.equal((await confirm(a, page, 'DELETE')).statusCode, 429);
    assert.ok(await userExists(bId));
  });

  test('linking never grants a second welcome pack (S10)', async () => {
    const { a, aId } = await twoAccounts();
    const page = await link(a, 'google', GOOGLE_B);
    assert.equal((await confirm(a, page, 'DELETE')).statusCode, 303);
    const join = await post(a, '/competitions/lec/join', { _csrf: await accountCsrf(app, a) });
    assert.equal(join.statusCode, 303, join.body);
    const packs = await app.inject({ method: 'GET', url: '/c/lec/packs', headers: { cookie: a.header() } });
    assert.equal(packs.statusCode, 200);
    const [welcome] = await db.sql<{ n: number }[]>`
      select count(*)::int as n from packs where user_id = ${aId} and source = 'welcome'`;
    assert.equal(welcome?.n, 0);
  });
});

describe('plain sign-in is unchanged (shared start and callback)', () => {
  test('a sign-in still creates one account per identity and opens it; nothing is linked automatically', async () => {
    const a = await signInAs('discord', DISCORD_A);
    const res = await beginSignIn(app, 'google');
    fake.googleUser = GOOGLE_D;
    const done = await finishSignIn(app, 'google', res.jar, { code: 'c', state: res.state });
    assert.equal(done.statusCode, 303);
    assert.equal(done.headers.location, '/');
    assert.equal(await count('users'), 2);
    assert.notEqual(await userIdOf('google', GOOGLE_D.sub), await userIdOf('discord', DISCORD_A.id));
    assert.ok(await isSignedIn(app, a));
    const [state] = await db.sql<{ n: number }[]>`select count(*)::int as n from oauth_states`;
    assert.equal(state?.n, 0);
  });

  test('the invite gate still applies to a new account', async () => {
    await restart({ ALPHA_INVITE_CODE: 'secret-invite' });
    const { jar, state } = await beginSignIn(app, 'google');
    fake.googleUser = GOOGLE_D;
    const res = await finishSignIn(app, 'google', jar, { code: 'c', state });
    assert.equal(res.statusCode, 403);
    assert.equal(await count('users'), 0);
  });
});
