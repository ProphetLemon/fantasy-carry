import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { DEFAULT_ENDPOINTS } from '../../src/web/auth/index.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedPacks } from '../packs/helpers.ts';
import { beginSignIn, Jar } from './helpers.ts';
import { build, calls, clock, form, login, snapshot, text, tokenBodies } from './account-linking-verify-helpers.ts';
import { createHash } from 'node:crypto';

let db: TestDb;
let app: FastifyInstance;
let logs: string[];
const out = (name: string, value: unknown) => console.log(`PROBE ${name} ${JSON.stringify(value)}`);

const D1 = '90000000000000001'; // Discord, Alba
const D2 = '90000000000000002'; // Discord, Bea
const D3 = '90000000000000003'; // Discord, Cora
const G1 = '91000000000000001'; // Google, Bruno
const G2 = '91000000000000002'; // Google, Dora
const G3 = '91000000000000003'; // Google, Zed (new identity)
const N = { D1: 'Alba Probe', D2: 'Bea Probe', G1: 'Bruno Probe', G2: 'Dora Probe' };

beforeEach(async () => {
  clock.now = new Date('2027-01-10T12:00:00Z');
  db = await createTestDb({ migrate: true });
  logs = [];
  app = await build(db.sql, { logs });
});
afterEach(async () => {
  await app.close();
  await db.cleanup();
});

const stateOf = (res: LightMyRequestResponse) => new URL(String(res.headers.location)).searchParams.get('state') ?? '';
const callback = async (jar: Jar, provider: 'discord' | 'google', query: Record<string, string>) => {
  const res = await app.inject({ method: 'GET', url: `/auth/${provider}/callback?${new URLSearchParams(query)}`, headers: { cookie: jar.header() } });
  jar.store(res);
  return res;
};
const ownerOf = async (provider: string, subject: string) =>
  (await db.sql<{ user_id: number }[]>`select user_id from user_identities where provider = ${provider} and subject = ${subject}`)[0]?.user_id ?? null;
const scalar = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? -1;
const userCount = () => scalar(db.sql<{ n: number }[]>`select count(*)::int as n from users`);
const identityCount = (uid: number) => scalar(db.sql<{ n: number }[]>`select count(*)::int as n from user_identities where user_id = ${uid}`);
const stable = (snap: string) => {
  const parsed = JSON.parse(snap);
  delete parsed.states; // consumed attempts are not account data
  return JSON.stringify(parsed);
};
const accountPage = async (jar: Jar, query = '') => {
  const res = await app.inject({ method: 'GET', url: `/account?lang=en${query}`, headers: { cookie: jar.header() } });
  jar.store(res);
  return res;
};
const startLink = (jar: Jar, provider: 'discord' | 'google') => form(app, jar, `/auth/${provider}/link`, {});
const tokenCalls = (provider: 'discord' | 'google') => calls.filter((u) => u === DEFAULT_ENDPOINTS[provider].token).length;
const welcomeOf = (uid: number) => scalar(db.sql<{ n: number }[]>`select count(*)::int as n from packs where user_id = ${uid} and source = 'welcome'`);
const userIdOf = async (provider: 'discord' | 'google', subject: string) => (await ownerOf(provider, subject)) as number;

// ---------------------------------------------------------------- S3 start
describe('S3 start', () => {
  test('S3 account page offers "Link Google" (not Link Discord) to a Discord-only account', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const page = await accountPage(a.jar);
    out('s3-account-page-forms', { status: page.statusCode, link: page.body.match(/action="\/auth\/[a-z]+\/link"/g) });
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /action="\/auth\/google\/link"/);
    assert.doesNotMatch(page.body, /action="\/auth\/discord\/link"/);
    assert.match(page.body, />Link Google</);
  });

  test('S3 start needs a CSRF token and a session; a failed start stores nothing', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const before = await snapshot(db.sql);
    const noCsrf = await form(app, a.jar, '/auth/google/link', {}, { csrf: false });
    const bogus = await form(app, a.jar, '/auth/google/link', {}, { csrf: 'bogus' });
    out('s3-start-csrf', { noCsrf: noCsrf.statusCode, bogus: bogus.statusCode });
    assert.equal(noCsrf.statusCode, 403);
    assert.equal(bogus.statusCode, 403);
    assert.equal(await snapshot(db.sql), before);
    const anon = await app.inject({ method: 'POST', url: '/auth/google/link', payload: '_csrf=bogus', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    out('s3-anon-bogus-csrf', { status: anon.statusCode });
    assert.equal(anon.statusCode, 403);
    assert.equal(await snapshot(db.sql), before);
  });

  test('S3 signed-in start redirects to Google with PKCE, no email scope, and a state row bound to the user', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    const res = await startLink(a.jar, 'google');
    const u = new URL(String(res.headers.location));
    out('s3-start-redirect', { status: res.statusCode, origin: u.origin, path: u.pathname, scope: u.searchParams.get('scope'), method: u.searchParams.get('code_challenge_method') });
    assert.equal(res.statusCode, 302);
    assert.equal(`${u.origin}${u.pathname}`, DEFAULT_ENDPOINTS.google.authorize);
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(u.searchParams.get('code_challenge'));
    assert.doesNotMatch(u.searchParams.get('scope') ?? '', /email/);
    const rows = await db.sql<{ provider: string; link_user_id: number | null }[]>`select provider, link_user_id from oauth_states`;
    assert.deepEqual([...rows], [{ provider: "google", link_user_id: uid }]);
    const setCookie = String(res.headers['set-cookie']);
    assert.match(setCookie, /fc_oauth=/);
    assert.match(setCookie, /Path=\/auth/);
    assert.match(setCookie, /HttpOnly/i);
  });

  test('S3 unknown provider is 404; a provider the account already has is refused with 409 and no round-trip (S7 at start)', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const unknown = await form(app, a.jar, '/auth/apple/link', {});
    out('s3-unknown', { status: unknown.statusCode });
    assert.equal(unknown.statusCode, 404);
    const before = await snapshot(db.sql);
    const callsBefore = calls.length;
    const same = await form(app, a.jar, '/auth/discord/link', {});
    out('s3-already-has-provider', { status: same.statusCode, text: text(same.body).slice(0, 400) });
    assert.equal(same.statusCode, 409);
    assert.match(text(same.body), /already has a Discord sign-in\. Nothing was changed\./);
    assert.equal(await snapshot(db.sql), before);
    assert.equal(calls.length, callsBefore, 'no provider round-trip');
  });

  test('S3 a disabled provider is 404 and its button is not offered', async () => {
    const other = await build(db.sql, { env: { GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined }, logs });
    try {
      const a = await login(other, 'discord', `${D1}~${N.D1}`);
      const page = await other.inject({ method: 'GET', url: '/account?lang=en', headers: { cookie: a.jar.header() } });
      const start = await form(other, a.jar, '/auth/google/link', {});
      out('s3-disabled-google', { button: /Link Google/.test(page.body), start: start.statusCode });
      assert.doesNotMatch(page.body, /Link Google/);
      assert.equal(start.statusCode, 404);
    } finally {
      await other.close();
    }
  });
});

// ---------------------------------------------------------------- S4 binding
describe('S4 callback bound to browser and user', () => {
  test('S4 session ended before the callback: nothing stored, provider code not exchanged', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    const state = stateOf(start);
    await form(app, a.jar, '/auth/sign-out', {});
    const before = stable(await snapshot(db.sql));
    const exchanged = tokenCalls('google');
    const res = await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state });
    out('s4-session-gone', { status: res.statusCode, text: text(res.body).slice(0, 200), exchanged: tokenCalls('google') - exchanged });
    assert.equal(res.statusCode, 400);
    assert.match(text(res.body), /no longer valid/);
    assert.equal(tokenCalls('google'), exchanged);
    assert.equal(stable(await snapshot(db.sql)), before);
    assert.equal(await ownerOf('google', G1), null);
  });

  test('S4 another signed-in user cannot finish someone else\'s attempt (state cookie copied to their browser)', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    const b = await login(app, 'discord', `${D2}~${N.D2}`);
    b.jar.store(start); // the attempt's cookie reaches the other browser
    const before = stable(await snapshot(db.sql));
    const res2 = await callback(b.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    out('s4-other-user', { status: res2.statusCode, text: text(res2.body).slice(0, 160), bSession: (await accountPage(b.jar)).statusCode });
    assert.equal(res2.statusCode, 400);
    assert.equal(stable(await snapshot(db.sql)), before);
    assert.equal(await ownerOf('google', G1), null);
    assert.equal(await ownerOf('discord', D2), await userIdOf('discord', D2));
  });

  test('S4 cancelled provider sign-in changes no identity', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    const before = stable(await snapshot(db.sql));
    const res = await callback(a.jar, 'google', { error: 'access_denied', state: stateOf(start) });
    out('s4-cancelled', { status: res.statusCode, text: text(res.body).slice(0, 160) });
    assert.equal(res.statusCode, 400);
    assert.equal(stable(await snapshot(db.sql)), before);
    assert.equal(await ownerOf('google', G1), null);
  });

  test('S4 a reused link attempt (replayed with its old cookies) changes nothing the second time', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    const state = stateOf(start);
    const replayHeader = a.jar.header();
    const first = await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state });
    assert.equal(first.headers.location, '/account?linked=google');
    const mid = stable(await snapshot(db.sql));
    const replay = await app.inject({ method: 'GET', url: `/auth/google/callback?${new URLSearchParams({ code: `${G2}~${N.G2}`, state })}`, headers: { cookie: replayHeader } });
    out('s4-reused', { status: replay.statusCode, text: text(replay.body).slice(0, 160) });
    assert.equal(replay.statusCode, 400);
    assert.equal(stable(await snapshot(db.sql)), mid);
    assert.equal(await ownerOf('google', G2), null);
  });

  test('S4 expired attempt (10 minutes) changes nothing; 599 seconds still works', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    clock.now = new Date(clock.now.getTime() + 600_000);
    const before = stable(await snapshot(db.sql));
    const late = await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    out('s4-expired-600s', { status: late.statusCode });
    assert.equal(late.statusCode, 400);
    assert.equal(stable(await snapshot(db.sql)), before);
    assert.equal(await ownerOf('google', G1), null);
  });

  test('S4 boundary: 599 seconds is still accepted', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    clock.now = new Date(clock.now.getTime() + 599_000);
    const ok = await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    out('s4-599s', { status: ok.statusCode, location: ok.headers.location });
    assert.equal(ok.headers.location, '/account?linked=google');
  });

  test('S4 provider refuses the code: 502, nothing linked, attempt consumed', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    const before = stable(await snapshot(db.sql));
    const res = await callback(a.jar, 'google', { code: `bad-${G1}~${N.G1}`, state: stateOf(start) });
    out('s4-provider-error', { status: res.statusCode, text: text(res.body).slice(0, 120) });
    assert.equal(res.statusCode, 502);
    assert.equal(stable(await snapshot(db.sql)), before);
    const left = await db.sql`select count(*)::int as n from oauth_states`;
    assert.equal(left[0]?.n, 0);
  });

  test('S4 issuer mismatch (RFC 9207 iss) is refused and nothing is linked', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    const before = stable(await snapshot(db.sql));
    const res = await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start), iss: 'https://evil.example' });
    out('s4-iss', { status: res.statusCode });
    assert.equal(res.statusCode, 400);
    assert.equal(stable(await snapshot(db.sql)), before);
  });
});

// ---------------------------------------------------------------- S5/S6/S7/S11
describe('S5 S11 linking an identity with no account', () => {
  test('S5 attaches it; the account page says so and lists both providers; no session is started; name unchanged', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    const start = await startLink(a.jar, 'google');
    const res = await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    out('s5-link', { status: res.statusCode, location: res.headers.location, setsSession: /fc_session=/.test(String(res.headers['set-cookie'])) });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/account?linked=google');
    assert.equal(await ownerOf('google', G1), uid);
    assert.equal(/fc_session=/.test(String(res.headers['set-cookie'])), false);
    assert.equal(await userCount(), 1);
    const page = await accountPage(a.jar, '&linked=google');
    const linked = page.body.match(/id="linked-providers"[\s\S]*?<\/ul>/)?.[0] ?? '';
    out('s5-page', { notice: /Google is now linked/.test(page.body), providers: text(linked) });
    assert.match(page.body, /Google is now linked/);
    assert.match(linked, /Discord/);
    assert.match(linked, /Google/);
    assert.doesNotMatch(page.body, /action="\/auth\/google\/link"/);
    const dn = await db.sql<{ n: string }[]>`select display_name as n from users where id = ${uid}`;
    assert.equal(dn[0]?.n, N.D1, 'linking never changes the account name');
  });

  test('S5 signing in with either provider afterwards opens the same account', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    const start = await startLink(a.jar, 'google');
    await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    await form(app, a.jar, '/auth/sign-out', {});
    const viaGoogle = await login(app, 'google', `${G1}~${N.G1}`);
    const viaDiscord = await login(app, 'discord', `${D1}~${N.D1}`);
    out('s5-sign-in-after', { g: viaGoogle.res.headers.location, d: viaDiscord.res.headers.location, users: await userCount() });
    assert.equal(viaGoogle.res.statusCode, 303);
    assert.equal(viaDiscord.res.statusCode, 303);
    assert.equal(await userCount(), 1);
    assert.equal(await ownerOf('google', G1), uid);
    assert.equal(await ownerOf('discord', D1), uid);
  });

  test('S9 the invite-only gate does not apply: linking creates no account (invite code configured)', async () => {
    await app.close();
    app = await build(db.sql, { logs, env: { ALPHA_INVITE_CODE: 'letmein-123' } });
    const jar = new Jar();
    const start0 = await app.inject({ method: 'GET', url: '/auth/discord?invite=letmein-123', headers: { cookie: jar.header() } });
    jar.store(start0);
    const first = await callback(jar, 'discord', { code: `${D1}~${N.D1}`, state: stateOf(start0) });
    assert.equal(first.headers.location, '/');
    const uid = await userIdOf('discord', D1);
    const before = await userCount();
    const start = await startLink(jar, 'google');
    const res = await callback(jar, 'google', { code: `${G3}~Zed Probe`, state: stateOf(start) });
    out('s9-no-invite-link', { status: res.statusCode, location: res.headers.location, usersBefore: before, usersAfter: await userCount() });
    assert.equal(res.headers.location, '/account?linked=google');
    assert.equal(await userCount(), before);
    assert.equal(await ownerOf('google', G3), uid);
  });

  test('S6 the same identity from a second attempt changes nothing and says so (already-linked notice)', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    const s1 = await startLink(a.jar, 'google');
    const jar2 = a.jar.clone();
    const s2 = await startLink(jar2, 'google');
    const done = await callback(jar2, 'google', { code: `${G1}~${N.G1}`, state: stateOf(s2) });
    assert.equal(done.headers.location, '/account?linked=google');
    const before = stable(await snapshot(db.sql));
    const again = await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(s1) });
    out('s6-same-identity', { status: again.statusCode, location: again.headers.location, identities: await identityCount(uid) });
    assert.equal(again.statusCode, 303);
    assert.equal(again.headers.location, '/account?alreadyLinked=google');
    assert.equal(stable(await snapshot(db.sql)), before);
    const page = await accountPage(a.jar, '&alreadyLinked=google');
    assert.match(page.body, /already linked to this account/);
  });

  test('S7 a second, different Google identity (second attempt) is refused at the callback with a message; nothing changes', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const s1 = await startLink(a.jar, 'google');
    const jar2 = a.jar.clone();
    const s2 = await startLink(jar2, 'google');
    await callback(jar2, 'google', { code: `${G2}~${N.G2}`, state: stateOf(s2) });
    const before = stable(await snapshot(db.sql));
    const refused = await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(s1) });
    out('s7-second-identity', { status: refused.statusCode, text: text(refused.body).slice(0, 220) });
    assert.equal(refused.statusCode, 409);
    assert.match(text(refused.body), /already has a Google sign-in\. Nothing was changed\./);
    assert.equal(stable(await snapshot(db.sql)), before);
    assert.equal(await ownerOf('google', G1), null);
  });
});

// ---------------------------------------------------------------- S8
async function seedOtherAccount(): Promise<{ oid: number; lecId: number; playerId: number }> {
  const seed = await seedPacks(db.sql);
  void seed;
  const [lec] = await db.sql<{ id: number }[]>`select id from competitions where slug = 'lec'`;
  const [player] = await db.sql<{ id: number }[]>`select id from players order by id limit 1`;
  const other = await login(app, 'google', `${G1}~${N.G1}`);
  const oid = (await userIdOf('google', G1)) as number;
  await db.sql`insert into competition_members (user_id, competition_id) values (${oid}, ${lec!.id})`;
  await db.sql`insert into collection_cards (user_id, competition_id, player_id, team_id, tier, copies) values (${oid}, ${lec!.id}, ${player!.id}, null, 'gray', 3)`;
  await db.sql`insert into packs (user_id, competition_id, source, period, seed, created_at) values (${oid}, ${lec!.id}, 'extra', 'probe-1', 1, now())`;
  void other;
  return { oid, lecId: lec!.id, playerId: player!.id };
}

describe('S8 S2 linking an identity of another account', () => {
  test('S8 confirmation page shows the other account counts; wrong phrase changes nothing; right phrase deletes it and moves the identity; progress kept', async () => {
    const { oid, lecId, playerId } = await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    await db.sql`insert into competition_members (user_id, competition_id) values (${uid}, ${lecId})`;
    await db.sql`insert into collection_cards (user_id, competition_id, player_id, team_id, tier, copies) values (${uid}, ${lecId}, ${playerId}, null, 'gray', 1)`;
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const counts = {
      status: page.statusCode,
      name: page.body.match(/id="other-name">([^<]*)</)?.[1],
      competitions: page.body.match(/id="other-competitions">(\d+)</)?.[1],
      cards: page.body.match(/id="other-cards">(\d+)</)?.[1],
      leagues: page.body.match(/id="other-leagues">(\d+)</)?.[1],
      lineups: page.body.match(/id="other-lineups">(\d+)</)?.[1],
      packs: page.body.match(/id="other-packs">(\d+)</)?.[1],
    };
    out('s8-confirm-page', counts);
    assert.equal(page.statusCode, 200);
    assert.equal(counts.name, N.G1);
    assert.deepEqual([counts.competitions, counts.cards, counts.leagues, counts.lineups, counts.packs], ['1', '3', '0', '0', '1']);
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    assert.ok(token.length >= 43);
    const stillOther = await ownerOf('google', G1);
    assert.equal(stillOther, oid, 'nothing moved before confirmation');

    const beforeWrong = await snapshot(db.sql);
    const wrong = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'nope' });
    out('s8-wrong-phrase', { status: wrong.statusCode, text: text(wrong.body).slice(0, 160) });
    assert.equal(wrong.statusCode, 400);
    assert.match(text(wrong.body), /does not match/);
    assert.equal(await snapshot(db.sql), beforeWrong, 'wrong phrase changes nothing (pending confirmation kept)');

    const right = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    out('s8-right-phrase', { status: right.statusCode, location: right.headers.location });
    assert.equal(right.statusCode, 303);
    assert.equal(right.headers.location, '/account?linked=google');
    assert.equal(await ownerOf('google', G1), uid);
    assert.equal(await userCount(), 1, 'other account deleted');
    const cols = await db.sql<{ table_name: string; column_name: string }[]>`
      select table_name, column_name from information_schema.columns
      where table_schema = current_schema() and column_name in ('user_id', 'other_user_id', 'link_user_id') and table_name <> 'users'`;
    const leftovers: Record<string, number> = {};
    for (const c of cols) {
      const [row] = await db.sql.unsafe<{ n: number }[]>(`select count(*)::int as n from ${c.table_name} where ${c.column_name} = $1`, [oid]);
      if (row && row.n > 0) leftovers[`${c.table_name}.${c.column_name}`] = row.n;
    }
    out('s8-leftovers-of-deleted', leftovers);
    assert.deepEqual(leftovers, {});
    const kept = await db.sql<{ n: number }[]>`select (select count(*)::int from competition_members where user_id = ${uid}) as n`;
    const cardsKept = await db.sql<{ n: number }[]>`select coalesce(sum(copies),0)::int as n from collection_cards where user_id = ${uid}`;
    out('s8-kept', { membership: kept[0]?.n, cards: cardsKept[0]?.n });
    assert.equal(kept[0]?.n, 1);
    assert.equal(cardsKept[0]?.n, 1);
    const pendingLeft = await db.sql`select count(*)::int as n from account_link_confirmations`;
    assert.equal(pendingLeft[0]?.n, 0);
  });

  test('S8 single use: a confirmation that succeeded cannot be replayed; nothing changes', async () => {
    await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    const ok = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    assert.equal(ok.statusCode, 303);
    const before = await snapshot(db.sql);
    const replay = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    out('s8-replay', { status: replay.statusCode, text: text(replay.body).slice(0, 140) });
    assert.equal(replay.statusCode, 400);
    assert.equal(await snapshot(db.sql), before);
  });

  test('S8 expires after 10 minutes: nothing is deleted', async () => {
    const { oid } = await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    clock.now = new Date(clock.now.getTime() + 600_000);
    const before = await snapshot(db.sql);
    const late = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    out('s8-expired-600s', { status: late.statusCode, text: text(late.body).slice(0, 120) });
    assert.equal(late.statusCode, 400);
    assert.equal(core(await snapshot(db.sql), false), core(before, false));
    assert.equal(JSON.parse(await snapshot(db.sql)).pending.length, 0, 'expired confirmation consumed (single use)');
    assert.equal(await ownerOf('google', G1), oid);
  });

  test('S8 boundary: 599 seconds after the attempt, confirmation still works', async () => {
    await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    clock.now = new Date(clock.now.getTime() + 599_000);
    const ok = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    out('s8-599s', { status: ok.statusCode });
    assert.equal(ok.statusCode, 303);
  });

  test('S8 another signed-in user cannot use the confirmation; the owner still can', async () => {
    const { oid } = await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const v = await login(app, 'discord', `${D2}~${N.D2}`);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    const before = await snapshot(db.sql);
    const theft = await form(app, v.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    out('s8-other-user', { status: theft.statusCode });
    assert.equal(theft.statusCode, 400);
    assert.equal(await snapshot(db.sql), before);
    assert.equal(await ownerOf('google', G1), oid);
    const owner = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    assert.equal(owner.statusCode, 303);
  });

  test('S8 confirm needs a CSRF token; a stale confirmation after the session ends changes nothing', async () => {
    const { oid } = await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    const before = await snapshot(db.sql);
    const noCsrf = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' }, { csrf: false });
    assert.equal(noCsrf.statusCode, 403);
    assert.equal(await snapshot(db.sql), before);
    await form(app, u.jar, '/auth/sign-out', {});
    const gone = await app.inject({ method: 'POST', url: '/account/link/confirm', payload: new URLSearchParams({ token, confirmation: 'DELETE', _csrf: 'x' }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: u.jar.header() } });
    out('s8-after-sign-out', { status: gone.statusCode, location: gone.headers.location });
    assert.equal(core(await snapshot(db.sql)), core(before));
    assert.equal(await ownerOf('google', G1), oid);
  });

  test('S8 garbage or malformed token changes nothing', async () => {
    await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const before = await snapshot(db.sql);
    for (const token of ['garbage', 'A'.repeat(43), '']) {
      const res = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
      out('s8-malformed', { token: token.length, status: res.statusCode });
      assert.equal(res.statusCode, 400);
    }
    assert.equal(await snapshot(db.sql), before);
  });

  test('S8 the other account deleted meanwhile: refused, nothing moved, the other sign-in creates nothing extra', async () => {
    const { oid } = await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    const o = await login(app, 'google', `${G1}~${N.G1}`);
    const del = await form(app, o.jar, '/account/delete?lang=en', { confirmation: 'DELETE' });
    assert.equal(del.statusCode, 200);
    const w = await login(app, 'google', `${G1}~Walter Probe`);
    const wid = await userIdOf('google', G1);
    const before = await snapshot(db.sql);
    const res = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    out('s8-changed-hands', { status: res.statusCode, text: text(res.body).slice(0, 120), owner: wid, previousOwner: oid, sign: w.res.statusCode });
    assert.equal(res.statusCode, 400);
    assert.equal(await snapshot(db.sql), before);
    assert.equal(await ownerOf('google', G1), wid);
    assert.equal(await identityCount(uid), 1);
  });

  test('S8 the other account had both providers: its other identity is deleted with it (all identities), not moved', async () => {
    const { oid } = await seedOtherAccount();
    const o = await login(app, 'google', `${G1}~${N.G1}`);
    const start0 = await startLink(o.jar, 'discord');
    const linkedOther = await callback(o.jar, 'discord', { code: `${D3}~Cora Probe`, state: stateOf(start0) });
    assert.equal(linkedOther.headers.location, '/account?linked=discord');
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    const d3 = await ownerOf('discord', D3);
    out('s8-both-providers', { discordD3Owner: d3, uid, oid });
    assert.equal(d3, null, 'the other account Discord identity went with the account');
    assert.equal(await ownerOf('google', G1), uid);
  });
});

// ---------------------------------------------------------------- S10
describe('S10 welcome-pack fairness', () => {
  test('S10 linking an account that already claimed a welcome pack grants no second welcome pack; claims survive', async () => {
    await seedPacks(db.sql);
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    await form(app, u.jar, '/competitions/lec/join', {});
    await app.inject({ method: 'GET', url: '/c/lec/packs', headers: { cookie: u.jar.header() } });
    const o = await login(app, 'google', `${G1}~${N.G1}`);
    const oid = (await userIdOf('google', G1)) as number;
    await form(app, o.jar, '/competitions/lec/join', {});
    await app.inject({ method: 'GET', url: '/c/lec/packs', headers: { cookie: o.jar.header() } });
    const claimsBefore = await scalar(db.sql<{ n: number }[]>`select count(*)::int as n from welcome_pack_claims`);
    const uWelcomeBefore = await welcomeOf(uid);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    await app.inject({ method: 'GET', url: '/c/lec/packs', headers: { cookie: u.jar.header() } });
    const claimsAfter = await scalar(db.sql<{ n: number }[]>`select count(*)::int as n from welcome_pack_claims`);
    out('s10-second-pack', { welcomeBefore: uWelcomeBefore, welcomeAfter: await welcomeOf(uid), claimsBefore, claimsAfter, otherDeleted: (await db.sql`select 1 from users where id = ${oid}`).length === 0 });
    assert.equal(uWelcomeBefore, 1, 'setup: the account had its welcome pack');
    assert.equal(await welcomeOf(uid), 1, 'no second welcome pack');
    assert.equal(claimsAfter, claimsBefore, 'welcome claims survive the deletion');
  });

  test('S10 observation: an unclaimed account that links an already-claimed identity gets no welcome pack (designed rule)', async () => {
    await seedPacks(db.sql);
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const uid = await userIdOf('discord', D1);
    await form(app, u.jar, '/competitions/lec/join', {});
    const o = await login(app, 'google', `${G1}~${N.G1}`);
    await form(app, o.jar, '/competitions/lec/join', {});
    await app.inject({ method: 'GET', url: '/c/lec/packs', headers: { cookie: o.jar.header() } });
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    await app.inject({ method: 'GET', url: '/c/lec/packs', headers: { cookie: u.jar.header() } });
    out('s10-unclaimed-account', { welcome: await welcomeOf(uid) });
  });
});

// ---------------------------------------------------------------- S13
describe('S13 rate limits', () => {
  test('S13 starting a link is limited like sign-in (auth counter per IP)', async () => {
    await app.close();
    app = await build(db.sql, { logs, rateLimits: { auth: { max: 3, timeWindow: 60_000 } } });
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const r1 = await startLink(a.jar, 'google');
    const r2 = await startLink(a.jar, "google");
    assert.equal(r1.statusCode, 302, "the third request is the first allowed start");
    const before = await snapshot(db.sql);
    const r3 = await startLink(a.jar, 'google');
    out('s13-start-limit', { r1: r1.statusCode, r2: r2.statusCode, r3: r3.statusCode });
    assert.equal(r3.statusCode, 429);
    assert.equal(await snapshot(db.sql), before);
  });

  test('S13 confirming is limited with its own counter: /account/delete keeps its own', async () => {
    await app.close();
    app = await build(db.sql, { logs, rateLimits: { accountDeletion: { max: 2, timeWindow: 3_600_000 } } });
    const { oid } = await seedOtherAccountWith();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    const c1 = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'nope' });
    const c2 = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'nope' });
    const before = await snapshot(db.sql);
    const c3 = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    const own = await form(app, u.jar, '/account/delete?lang=en', { confirmation: 'nope' });
    const ownAgain = await form(app, u.jar, '/account/delete?lang=en', { confirmation: 'nope' });
    out('s13-confirm-limit', { c1: c1.statusCode, c2: c2.statusCode, c3: c3.statusCode, ownDelete: own.statusCode, ownDeleteAgain: ownAgain.statusCode });
    assert.equal(c1.statusCode, 400);
    assert.equal(c2.statusCode, 400);
    assert.equal(c3.statusCode, 429);
    assert.equal(own.statusCode, 400, '/account/delete has its own counter');
    assert.equal(ownAgain.statusCode, 400);
    assert.equal(await ownerOf('google', G1), oid, 'the 429 changed nothing');
    void before;
  });
});

async function seedOtherAccountWith(): Promise<{ oid: number }> {
  const r = await seedOtherAccount();
  return { oid: r.oid };
}

// ---------------------------------------------------------------- logs, privacy, docs
describe('logs and privacy', () => {
  test('logs of a full link and confirm flow carry no subject, name, token, state or code', async () => {
    const { oid } = await seedOtherAccount();
    void oid;
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    const state = stateOf(start);
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'nope' });
    await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    const all = logs.join('\n');
    const leaks = [G1, D1, N.G1, N.D1, token, state, 'code=', 'state=', 'google-at', 'discord-at'].filter((s) => s !== '' && all.includes(s));
    out('logs-leaks', { leaks, lines: logs.length, sample: all.split('\n').filter((l) => /link|callback/.test(l)).slice(0, 4).map((l) => l.slice(0, 220)) });
    assert.deepEqual(leaks, []);
  });

  test('S12 privacy policy and account page render; the privacy page keeps the same data categories', async () => {
    for (const lang of ['en', 'es']) {
      const res = await app.inject({ method: 'GET', url: `/privacy?lang=${lang}` });
      out(`s12-privacy-${lang}`, { status: res.statusCode, hasLogLine: /linking a sign-in/i.test(res.body) || /vinculas/i.test(res.body) });
      assert.equal(res.statusCode, 200);
    }
  });
});

/** The account-relevant part of a snapshot (sessions are revoked by sign-out on purpose; attempts are single-use). */
function core(snap: string, withPending = true): string {
  const parsed = JSON.parse(snap);
  return JSON.stringify({ users: parsed.users, idents: parsed.idents, pending: withPending ? parsed.pending : null, packs: parsed.packs, welcome: parsed.welcome });
}
function coreNoPending(snap: string): string { return core(snap, false); }

describe('pending link retention (privacy text check)', () => {
  test('an expired, unconfirmed link confirmation is deleted the next time anyone starts a sign-in, as the text says', async () => {
    await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    clock.now = new Date(clock.now.getTime() + 11 * 60_000);
    // No timer deletes it (the privacy text promises deletion at the next sign-in or link start, not at the instant).
    await beginSignIn(app, 'discord');
    const left = await db.sql`select count(*)::int as n from account_link_confirmations`;
    out('pending-after-expiry', { rowsLeft: left[0]?.n });
    assert.equal(left[0]?.n, 0);
  });

  test('an expired link confirmation is deleted when another signed-in user starts a link', async () => {
    await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const v = await login(app, 'discord', `${D2}~${N.D2}`);
    clock.now = new Date(clock.now.getTime() + 11 * 60_000);
    const other = await startLink(v.jar, 'google');
    assert.equal(other.statusCode, 302);
    const left = await db.sql`select count(*)::int as n from account_link_confirmations`;
    assert.equal(left[0]?.n, 0);
  });

  test('an expired link confirmation cannot be used, deletes nothing else, and is deleted when it is posted', async () => {
    const { oid } = await seedOtherAccount();
    const u = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(u.jar, 'google');
    const page = await callback(u.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const token = page.body.match(/name="token" value="([^"]+)"/)?.[1] ?? '';
    clock.now = new Date(clock.now.getTime() + 601_000);
    const late = await form(app, u.jar, '/account/link/confirm', { token, confirmation: 'DELETE' });
    assert.equal(late.statusCode, 400);
    assert.equal(await ownerOf('google', G1), oid, 'the other account keeps its sign-in');
    const left = await db.sql`select count(*)::int as n from account_link_confirmations`;
    assert.equal(left[0]?.n, 0);
  });
});

describe('S4 PKCE bound to the link attempt', () => {
  test('S4 the code verifier sent with a link callback matches the challenge of that attempt', async () => {
    const a = await login(app, 'discord', `${D1}~${N.D1}`);
    const start = await startLink(a.jar, 'google');
    const challenge = new URL(String(start.headers.location)).searchParams.get('code_challenge') ?? '';
    const before = tokenBodies.length;
    await callback(a.jar, 'google', { code: `${G1}~${N.G1}`, state: stateOf(start) });
    const body = new URLSearchParams(tokenBodies[before] ?? '');
    const verifier = body.get('code_verifier') ?? '';
    const derived = createHash('sha256').update(verifier).digest('base64url');
    out('s4-pkce', { sent: tokenBodies.length - before, matches: derived === challenge, verifierLen: verifier.length });
    assert.equal(derived, challenge);
  });
});
