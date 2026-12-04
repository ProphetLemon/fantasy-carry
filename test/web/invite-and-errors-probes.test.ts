/** Verifier recheck probes: invite-only sign-up (M2), safe 5xx bodies (A1). */
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { DEFAULT_ENDPOINTS } from '../../src/web/auth/index.ts';
import { createTestDb, type TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import { Browser, startApp, signIn as pagesSignIn } from './pages/helpers.ts';
import { testAuthConfig } from './helpers.ts';

const CODE = 'Open-Sesame-42';
/** Fake providers: authorization code `<id>-<name>` signs in that identity on either provider. */
const fake: typeof fetch = async (input, init) => {
  const url = String(input);
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url === DEFAULT_ENDPOINTS.discord.token || url === DEFAULT_ENDPOINTS.google.token) {
    return json({ access_token: `at-${new URLSearchParams(String(init?.body)).get('code')}`, token_type: 'Bearer' });
  }
  const [, id = '', name = ''] = /^Bearer at-(\d+)-(.+)$/.exec(new Headers(init?.headers).get('authorization') ?? '') ?? [];
  if (url === DEFAULT_ENDPOINTS.discord.profile) return json({ id, username: name, global_name: name, avatar: null });
  if (url === DEFAULT_ENDPOINTS.google.profile) return json({ sub: id, name });
  return new Response('{}', { status: 599 });
};

describe('recheck: invite-only sign-up', () => {
  let db: TestDb;
  let app: FastifyInstance;
  const logs: string[] = [];
  const setCookies: string[] = [];
  const locations: string[] = [];
  before(async () => {
    db = await createTestDb({ migrate: true });
    const stream = new Writable({ write(c, _e, cb) { logs.push(String(c)); cb(); } });
    app = buildApp({
      logger: { level: 'trace', stream },
      auth: { config: testAuthConfig({ ALPHA_INVITE_CODE: CODE }), db: db.sql, fetch: fake },
      rateLimits: { auth: { max: 1_000_000, timeWindow: 60_000 } },
    });
    app.addHook('onSend', async (_req, reply) => {
      const sc = reply.getHeader('set-cookie');
      if (sc) setCookies.push(...(Array.isArray(sc) ? sc.map(String) : [String(sc)]));
      const loc = reply.getHeader('location');
      if (loc) locations.push(String(loc));
    });
    await app.ready();
  });
  after(async () => {
    await app.close();
    await db.cleanup();
  });

  const counts = async () =>
    (await db.sql`select (select count(*) from users)::int u, (select count(*) from user_identities)::int i, (select count(*) from sessions)::int s`)[0];
  const start = async (b: Browser, provider: string, query = '') => {
    const res = await b.get(`/auth/${provider}${query}`);
    assert.equal(res.statusCode, 302);
    return new URL(String(res.headers.location)).searchParams.get('state')!;
  };
  const attempt = async (provider: string, query: string, code: string, cbExtra = '') => {
    const b = new Browser(app);
    const state = await start(b, provider, query);
    return { b, res: await b.get(`/auth/${provider}/callback?code=${encodeURIComponent(code)}&state=${state}${cbExtra}`) };
  };
  const rejected = async (why: string, provider: string, query: string, code: string, cbExtra = '') => {
    const before = await counts();
    const { b, res } = await attempt(provider, query, code, cbExtra);
    assert.equal(res.statusCode, 403, `${why}: ${res.statusCode}`);
    assert.match(res.body, /Invite required/);
    assert.ok(!b.cookies.has('fc_session'), `${why}: no session cookie`);
    assert.deepEqual(await counts(), before, `${why}: no user/identity/session row`);
  };

  test('new identities without the exact code are rejected with 403 and nothing stored', async () => {
    await rejected('no code', 'discord', '', '5001-Nina');
    await rejected('wrong code', 'discord', '?invite=nope', '5001-Nina');
    await rejected('empty code', 'google', '?invite=', '5001-Nina');
    await rejected('code only on callback', 'discord', '', '5001-Nina', `&invite=${CODE}`);
    await rejected('lowercase variant', 'discord', `?invite=${CODE.toLowerCase()}`, '5001-Nina');
    await rejected('code prefix', 'discord', `?invite=${CODE.slice(0, -1)}`, '5001-Nina');
    await rejected('code with suffix', 'discord', `?invite=${CODE}x`, '5001-Nina');
    await rejected('repeated param', 'discord', `?invite=nope&invite=${CODE}`, '5001-Nina');
    await rejected('array param', 'discord', `?invite[]=${CODE}`, '5001-Nina');
  });

  test('valid code creates the account; whitespace around it is accepted; existing users need no code', async () => {
    const ok = await attempt('discord', `?invite=${encodeURIComponent(CODE)}`, '5002-Olga');
    assert.equal(ok.res.statusCode, 303);
    const ws = await attempt('google', `?invite=${encodeURIComponent(`  ${CODE}\t`)}`, '5003-Pia');
    assert.equal(ws.res.statusCode, 303, 'surrounding whitespace trimmed');
    const before = await counts();
    const again = await attempt('discord', '', '5002-Olga');
    assert.equal(again.res.statusCode, 303, 'existing user signs in without code');
    const wrong = await attempt('discord', '?invite=wrong', '5002-Olga');
    assert.equal(wrong.res.statusCode, 303, 'existing user with a wrong code still signs in');
    const after = await counts();
    assert.equal(after.u, before.u);
    assert.equal(after.i, before.i);
    // Same subject on the other provider is a new identity: needs the code.
    await rejected('same subject on other provider', 'google', '', '5002-Olga');
  });

  test('an invited state cannot be reused from another browser or on the other provider', async () => {
    const before = await counts();
    const a = new Browser(app);
    const invitedState = await start(a, 'discord', `?invite=${CODE}`);
    // Browser B: no binding cookie.
    const b = new Browser(app);
    const r1 = await b.get(`/auth/discord/callback?code=5004-Quin&state=${invitedState}`);
    assert.equal(r1.statusCode, 400);
    // Browser C with its own (uninvited) attempt cookie, using A's invited state.
    const c = new Browser(app);
    await start(c, 'discord');
    const r2 = await c.get(`/auth/discord/callback?code=5004-Quin&state=${invitedState}`);
    assert.equal(r2.statusCode, 400);
    // Invited discord attempt finished on the google callback.
    const d = new Browser(app);
    const s = await start(d, 'discord', `?invite=${CODE}`);
    const r3 = await d.get(`/auth/google/callback?code=5004-Quin&state=${s}`);
    assert.equal(r3.statusCode, 400);
    assert.deepEqual(await counts(), before);
  });

  test('a deleted account needs the code again', async () => {
    const ok = await attempt('discord', `?invite=${CODE}`, '5005-Rui');
    assert.equal(ok.res.statusCode, 303);
    await db.sql`delete from users where id = (select user_id from user_identities where provider = 'discord' and subject = '5005')`;
    await rejected('re-sign-up after deletion', 'discord', '', '5005-Rui');
  });

  test('the code never reaches logs, cookies, redirects or the database; only a boolean is stored', async () => {
    const b = new Browser(app);
    await start(b, 'discord', `?invite=${CODE}`);
    const [row] = await db.sql`select invited from oauth_states order by expires_at desc limit 1`;
    assert.equal(row.invited, true);
    const [{ data_type }] = await db.sql`select data_type from information_schema.columns where table_schema = ${db.schema} and table_name = 'oauth_states' and column_name = 'invited'`;
    assert.equal(data_type, 'boolean');
    const tables = await db.sql`select table_name from information_schema.tables where table_schema = ${db.schema}`;
    for (const { table_name } of tables) {
      const dump = JSON.stringify(await db.sql.unsafe(`select * from "${table_name}"`));
      assert.ok(!dump.includes(CODE) && !dump.toLowerCase().includes(CODE.toLowerCase()), `table ${table_name} holds the code`);
    }
    const log = logs.join('');
    assert.ok(log.length > 0);
    assert.ok(!log.includes(CODE) && !log.includes(CODE.toLowerCase()) && !log.includes(CODE.slice(0, -1)), 'log leaks the code');
    assert.ok(!setCookies.join('\n').includes(CODE), 'cookie holds the code');
    assert.ok(locations.length > 0 && !locations.join('\n').includes(CODE), 'redirect carries the code');
  });

  test('home page shows the invite field only for signed-out visitors', async () => {
    const res = await new Browser(app).get('/');
    assert.match(res.body, /name="invite"/);
  });
});

describe('recheck: open sign-up when ALPHA_INVITE_CODE is unset or blank', () => {
  test('unset and blank both allow new accounts', async () => {
    const db = await createTestDb({ migrate: true });
    try {
      for (const env of [{}, { ALPHA_INVITE_CODE: '   ' }]) {
        const app = buildApp({ auth: { config: testAuthConfig(env), db: db.sql, fetch: fake } });
        await app.ready();
        const b = new Browser(app);
        const s = new URL(String((await b.get('/auth/discord')).headers.location)).searchParams.get('state')!;
        const res = await b.get(`/auth/discord/callback?code=${6000 + Object.keys(env).length}-Open&state=${s}`);
        assert.equal(res.statusCode, 303, JSON.stringify(env));
        assert.doesNotMatch((await new Browser(app).get('/')).body, /name="invite"/);
        await app.close();
      }
    } finally {
      await db.cleanup();
    }
  });
});

describe('recheck: A1 int4 ids and safe 5xx bodies', () => {
  let db: TestDb;
  before(async () => { db = await createTestDb({ migrate: true }); });
  after(async () => db.cleanup());

  test('out-of-int4 ids answer 422 with no write', async () => {
    const seed = await seedLec(db.sql);
    const clock = { now: new Date('2027-01-10T00:00:00Z') };
    const app = await startApp(db.sql, clock);
    try {
      const u = await pagesSignIn(app, 'Int4');
      await u.post('/competitions/lec/join', {});
      const base = JSON.stringify(await db.sql`select * from lineups order by id`);
      for (const [slot, value] of [['Top', '999999999999'], ['Top', '2147483648'], ['coach', '2147483648'], ['Mid', '0'], ['Bot', '000000000001x']]) {
        const res = await u.post('/c/lec/lineup', { tournamentId: String(seed.tournamentId), weekLabel: 'Week 1', [slot]: value });
        assert.equal(res.statusCode, 422, `${slot}=${value}: ${res.statusCode}`);
        assert.equal(JSON.stringify(await db.sql`select * from lineups order by id`), base);
      }
      // Boundary: 2147483647 is a valid int4 but not in the roster: 422, not 500.
      const edge = await u.post('/c/lec/lineup', { tournamentId: String(seed.tournamentId), weekLabel: 'Week 1', Top: '2147483647' });
      assert.equal(edge.statusCode, 422);
    } finally {
      await app.close();
    }
  });

  test('a database error answers 500 without its text (HTML, htmx and JSON)', async () => {
    const lines: string[] = [];
    const stream = new Writable({ write(c, _e, cb) { lines.push(String(c)); cb(); } });
    const clock = { now: new Date('2027-01-10T00:00:00Z') };
    const app = buildApp({ logger: { level: 'error', stream }, auth: { config: testAuthConfig(), db: db.sql, fetch: fake }, pages: { now: () => clock.now } });
    await app.ready();
    try {
      const u = await pagesSignIn(app, 'Boom');
      await db.sql`alter table competitions rename to competitions_gone`;
      for (const headers of [{ accept: 'text/html' }, { 'hx-request': 'true' }, { accept: 'application/json' }, {}] as Record<string, string>[]) {
        const res = await u.get('/competitions', headers);
        assert.equal(res.statusCode, 500, JSON.stringify(headers));
        assert.doesNotMatch(res.body, /competitions_gone|relation|does not exist|42P01|postgres|select /i, JSON.stringify(headers));
        assert.equal(res.headers['cache-control'], 'no-store');
      }
      const json = await u.get('/competitions', { accept: 'application/json' });
      assert.deepEqual(JSON.parse(json.body), { statusCode: 500, error: 'Internal Server Error', message: 'Internal Server Error' });
      assert.match(lines.join(''), /request failed with an unexpected error/);
      await db.sql`alter table competitions_gone rename to competitions`;
    } finally {
      await app.close();
    }
  });

  test('415 for an unknown content type is unchanged (Fastify default)', async () => {
    const app = buildApp({ auth: { config: testAuthConfig(), db: db.sql, fetch: fake } });
    await app.ready();
    try {
      const res = await app.inject({ method: 'POST', url: '/auth/sign-out', headers: { 'content-type': 'application/xml' }, payload: '<a/>' });
      assert.equal(res.statusCode, 415);
      assert.equal(JSON.parse(res.body).code, 'FST_ERR_CTP_INVALID_MEDIA_TYPE');
    } finally {
      await app.close();
    }
  });
});
