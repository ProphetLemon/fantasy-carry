/** Independent verifier probes for odd/tasks/web-alpha.md (S2, S4, S5; items 2 and 5). */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { DEFAULT_ENDPOINTS } from '../../src/web/auth/index.ts';
import { joinCompetition } from '../../src/accounts/index.ts';
import { createLeague, joinLeagueByCode } from '../../src/leagues/index.ts';
import { createTestDb, type TestDb } from '../helpers/db.ts';
import { seedLec, WEEK1_LOCK, WEEK2_LOCK, type Seed } from '../lineups/seed.ts';
import { Browser, signIn, startApp, textOf, type Clock } from './pages/helpers.ts';
import { testAuthConfig } from './helpers.ts';

const BEFORE_W1 = new Date('2027-01-10T12:00:00Z');

async function digest(db: TestDb, table: string): Promise<string> {
  const rows = await db.sql.unsafe(`select * from ${table} order by 1`);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/** Full paths of the router's POST routes. `printRoutes` draws a tree: a route that extends another is nested under it. */
function postRoutes(app: FastifyInstance): string[] {
  const path: string[] = [];
  const routes: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false, method: 'POST' }).split('\n')) {
    const match = /^([│ ]*)[├└]── (\/\S*)( \(POST\))?$/.exec(line);
    if (!match) continue;
    path.length = (match[1] ?? '').length / 4;
    path.push(match[2] ?? '');
    if (match[3]) routes.push(path.join(''));
  }
  return routes.sort();
}

function fullLineup(seed: Seed, coach = seed.team.Charlie) {
  return {
    Top: String(seed.player('Alpha', 'Top')),
    Jungle: String(seed.player('Alpha', 'Jungle')),
    Mid: String(seed.player('Bravo', 'Mid')),
    Bot: String(seed.player('Charlie', 'Bot')),
    Support: String(seed.player('Delta', 'Support')),
    coach: String(coach),
  };
}

describe('verifier probes: web alpha', () => {
  let db: TestDb;
  let seed: Seed;
  let app: FastifyInstance;
  const clock: Clock = { now: BEFORE_W1 };
  const week1 = (extra: Record<string, string>) => ({ tournamentId: String(seed.tournamentId), weekLabel: 'Week 1', ...extra });

  before(async () => {
    db = await createTestDb({ migrate: true });
    seed = await seedLec(db.sql);
    app = await startApp(db.sql, clock);
  });
  after(async () => {
    await app.close();
    await db.cleanup();
  });

  test('item 2: every POST route rejects a missing or foreign CSRF token with 403 and no side effect', async () => {
    clock.now = BEFORE_W1;
    // The whole mutation surface, enumerated from the router: the four M2 routes, the six of M3 (cards, packs, items)
    // and the seven of private leagues.
    const posts = postRoutes(app);
    assert.deepEqual(posts, [
      '/account/delete',
      '/account/link/confirm',
      '/auth/:provider/link',
      '/auth/sign-out',
      '/c/:slug/cards/tier-up/:kind/:id',
      '/c/:slug/leagues',
      '/c/:slug/leagues/:id/invite',
      '/c/:slug/leagues/:id/leave',
      '/c/:slug/leagues/:id/remove',
      '/c/:slug/leagues/:id/rename',
      '/c/:slug/lineup',
      '/c/:slug/lineup/equip',
      '/c/:slug/lineup/unequip',
      '/c/:slug/packs/:id/open',
      '/c/:slug/packs/daily',
      '/competitions/:slug/join',
      '/leagues/join',
      '/leagues/join/:code',
    ]);
    const alice = await signIn(app, 'Alice');
    const mallory = await signIn(app, 'Mallory');
    const foreign = await mallory.csrfToken();
    await alice.csrfToken(); // alice has her own _csrf cookie
    // League actions that would change something without the CSRF check: Olga owns a league with Mallory in it, and
    // Alice (not a member of the competition, so the join case above keeps its effect) holds a valid invite code.
    const olga = await signIn(app, 'Olga');
    await olga.csrfToken();
    const idOf = async (name: string) => (await db.sql<{ id: number }[]>`select id from users where display_name = ${name}`)[0]!.id;
    const [olgaId, malloryId] = [await idOf('Olga'), await idOf('Mallory')];
    await joinCompetition(db.sql, olgaId, 'lec');
    const owned = await createLeague(db.sql, { userId: olgaId, competitionSlug: 'lec', name: 'Olga league', now: clock.now });
    assert.ok(owned.ok);
    const code = owned.league.inviteCode ?? '';
    assert.ok((await joinLeagueByCode(db.sql, { userId: malloryId, code, now: clock.now })).ok);
    const tables = ['users', 'sessions', 'competition_members', 'lineups', 'packs', 'collection_cards', 'inventory_items', 'lineup_items', 'leagues', 'league_members', 'user_identities', 'oauth_states', 'account_link_confirmations'];
    const before = await Promise.all(tables.map((t) => digest(db, t)));
    for (const csrf of [false, foreign, 'garbage'] as const) {
      const cases: [string, Record<string, string>, Browser?][] = [
        ['/competitions/lec/join', {}],
        ['/c/lec/lineup', week1(fullLineup(seed))],
        ['/account/delete', { confirmation: 'DELETE' }],
        ['/auth/sign-out', {}],
        ['/auth/google/link', {}],
        ['/account/link/confirm', { token: 'A'.repeat(43), confirmation: 'DELETE' }],
        ['/c/lec/packs/daily', {}],
        ['/c/lec/packs/1/open', { reveal: '1' }],
        [`/c/lec/cards/tier-up/player/${seed.player('Alpha', 'Top')}`, {}],
        ['/c/lec/lineup/equip', { tournamentId: String(seed.tournamentId), weekLabel: 'Week 1', slot: 'Top', itemId: '1' }],
        ['/c/lec/lineup/unequip', { tournamentId: String(seed.tournamentId), weekLabel: 'Week 1', itemId: '1' }],
        ['/c/lec/leagues', { name: 'Forged league' }, olga],
        [`/c/lec/leagues/${owned.league.id}/rename`, { name: 'Forged name' }, olga],
        [`/c/lec/leagues/${owned.league.id}/invite`, { confirm: 'yes' }, olga],
        [`/c/lec/leagues/${owned.league.id}/remove`, { member: String(malloryId) }, olga],
        [`/c/lec/leagues/${owned.league.id}/leave`, {}, olga],
        [`/leagues/join/${code}`, {}],
        ['/leagues/join', { code }],
      ];
      for (const [url, form, browser = alice] of cases) {
        const res = await browser.post(url, form, { csrf });
        assert.equal(res.statusCode, 403, `${url} csrf=${String(csrf)} -> ${res.statusCode}`);
      }
    }
    const afterDigest = await Promise.all(tables.map((t) => digest(db, t)));
    assert.deepEqual(afterDigest, before);
    assert.equal((await alice.get('/account')).statusCode, 200, 'still signed in');
  });

  test('item 2: session cookie replay after sign-out, tampered cookie and re-sign-in rotation', async () => {
    const bob = await signIn(app, 'Bob');
    const stolen = bob.cookies.get('fc_session')!;
    const res = await bob.post('/auth/sign-out', {}, { csrf: await bob.csrfToken() });
    assert.equal(res.statusCode, 303);
    const replay = await app.inject({ method: 'GET', url: '/account', headers: { cookie: `fc_session=${stolen}` } });
    assert.equal(replay.statusCode, 303, 'revoked session no longer works');

    const carol = await signIn(app, 'Carol');
    const cookie = carol.cookies.get('fc_session')!;
    const [value, sig] = decodeURIComponent(cookie).split('.');
    const flipped = value.slice(0, -1) + (value.endsWith('A') ? 'B' : 'A');
    for (const forged of [`${flipped}.${sig}`, value, `${value}.`, `${value}.${sig}x`]) {
      const r = await app.inject({ method: 'GET', url: '/account', headers: { cookie: `fc_session=${encodeURIComponent(forged)}` } });
      assert.equal(r.statusCode, 303, `forged cookie ${forged.slice(0, 8)}… rejected`);
    }
    // Same browser signs in again: old cookie must stop working.
    const start = await carol.get('/auth/discord');
    const state = new URL(String(start.headers.location)).searchParams.get('state')!;
    const cb = await carol.get(`/auth/discord/callback?code=${encodeURIComponent('1999-Carol')}&state=${state}`);
    assert.equal(cb.statusCode, 303);
    assert.notEqual(carol.cookies.get('fc_session'), cookie);
    const old = await app.inject({ method: 'GET', url: '/account', headers: { cookie: `fc_session=${cookie}` } });
    assert.equal(old.statusCode, 303, 'rotated-out session rejected');
  });

  test('item 2: OAuth state replay, missing binding cookie and cross-provider state are rejected', async () => {
    const b = new Browser(app);
    const start = await b.get('/auth/discord');
    const state = new URL(String(start.headers.location)).searchParams.get('state')!;
    assert.match(String(start.headers.location), /code_challenge_method=S256/);
    // Other browser (no fc_oauth cookie) using the state.
    const other = await app.inject({ method: 'GET', url: `/auth/discord/callback?code=2001-Eve&state=${state}` });
    assert.equal(other.statusCode, 400);
    // Cross-provider: discord state on google callback.
    const g = await app.inject({ method: 'GET', url: `/auth/google/callback?code=x&state=${state}`, headers: { cookie: [...b.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    assert.equal(g.statusCode, 400);
    // Wrong iss.
    const b2 = new Browser(app);
    const s2 = new URL(String((await b2.get('/auth/discord')).headers.location)).searchParams.get('state')!;
    const bad = await b2.get(`/auth/discord/callback?code=2002-Iss&state=${s2}&iss=${encodeURIComponent('https://evil.example')}`);
    assert.equal(bad.statusCode, 400);
    // Replay of a used state with the cookie restored.
    const b3 = new Browser(app);
    const s3 = new URL(String((await b3.get('/auth/discord')).headers.location)).searchParams.get('state')!;
    const jar = new Map(b3.cookies);
    assert.equal((await b3.get(`/auth/discord/callback?code=2003-Once&state=${s3}`)).statusCode, 303);
    const replay = await app.inject({ method: 'GET', url: `/auth/discord/callback?code=2003-Once&state=${s3}`, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    assert.equal(replay.statusCode, 400);
  });

  test('item 2 / S5: display names with HTML are escaped on ranking, home and account pages', async () => {
    clock.now = BEFORE_W1;
    const evil = await signIn(app, '<script>alert(1)</script>"><img src=x onerror=alert(2)>');
    await evil.post('/competitions/lec/join', {});
    for (const url of ['/', '/account', '/c/lec/ranking']) {
      const res = await evil.get(url);
      assert.equal(res.statusCode, 200, url);
      assert.ok(!res.body.includes('<script>alert(1)'), `${url} raw script`);
      assert.ok(!res.body.includes('<img src=x'), `${url} raw img`);
      assert.ok(res.body.includes('&lt;script&gt;alert(1)'), `${url} escaped name shown`);
      const csp = String(res.headers['content-security-policy']);
      assert.match(csp, /script-src 'self'/);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    }
  });

  test('item 2: no open redirect; every Location is same-site or the provider authorize URL', async () => {
    const b = new Browser(app);
    for (const url of ['//evil.example/', '/auth/discord?next=https://evil.example', '/\\evil.example', '/c/lec/lineup?redirect=https://evil.example']) {
      const res = await b.get(url);
      const loc = res.headers.location ? String(res.headers.location) : '';
      assert.ok(loc === '' || loc.startsWith('/') && !loc.startsWith('//') || loc.startsWith(DEFAULT_ENDPOINTS.discord.authorize), `${url} -> ${loc}`);
      if (loc.startsWith(DEFAULT_ENDPOINTS.discord.authorize)) {
        assert.equal(new URL(loc).searchParams.get('redirect_uri'), 'http://localhost:3000/auth/discord/callback');
      }
    }
  });

  test('S2: lineup save — lock, roster, role, team limit, foreign tournament, malformed ids; rejects leave lineups byte-identical', async () => {
    clock.now = BEFORE_W1;
    const dana = await signIn(app, 'Dana');
    await dana.post('/competitions/lec/join', {});
    // Draft (U3).
    const draft = await dana.post('/c/lec/lineup', week1({ Top: String(seed.player('Alpha', 'Top')) }));
    assert.equal(draft.statusCode, 200);
    const full = await dana.post('/c/lec/lineup', week1(fullLineup(seed)));
    assert.equal(full.statusCode, 200);
    const base = await digest(db, 'lineups');
    const reject = async (form: Record<string, string>, status: number, why: string) => {
      const res = await dana.post('/c/lec/lineup', form);
      assert.equal(res.statusCode, status, `${why}: ${res.statusCode} ${textOf(res.body).slice(0, 200)}`);
      assert.equal(await digest(db, 'lineups'), base, `${why}: lineups unchanged`);
    };
    await reject(week1({ ...fullLineup(seed), Mid: String(seed.player('Alpha', 'Top')) }), 422, 'wrong role');
    await reject(week1({ ...fullLineup(seed), Mid: String(seed.player('Alpha', 'Mid')) }), 422, 'third Alpha player');
    await reject(week1({ ...fullLineup(seed), Top: '999999' }), 422, 'unknown player');
    await reject(week1({ ...fullLineup(seed), coach: '999999' }), 422, 'unknown coach team');
    await reject(week1({ ...fullLineup(seed), Top: '-1' }), 422, 'negative id');
    await reject({ ...week1(fullLineup(seed)), weekLabel: 'Week 99' }, 404, 'unknown week');
    await reject({ ...week1(fullLineup(seed)), tournamentId: '999999' }, 404, 'unknown tournament');
    // After lock, crafted POST.
    clock.now = WEEK1_LOCK;
    await reject(week1({ ...fullLineup(seed), coach: String(seed.team.Delta) }), 409, 'exactly at lock');
    clock.now = new Date(WEEK1_LOCK.getTime() + 3_600_000);
    await reject(week1({ Top: '' }), 409, 'after lock, empty draft');
    // Non-member cannot save.
    const eve = await signIn(app, 'Eve');
    clock.now = BEFORE_W1;
    const res = await eve.post('/c/lec/lineup', week1(fullLineup(seed)));
    assert.equal(res.statusCode, 303);
    assert.equal(await digest(db, 'lineups'), base);
  });

  test('S2 advisory: out-of-int4-range player id answers 422, not 500', async () => {
    clock.now = BEFORE_W1;
    const fay = await signIn(app, 'Fay');
    await fay.post('/competitions/lec/join', {});
    const res = await fay.post('/c/lec/lineup', week1({ Top: '999999999999' }));
    assert.equal(res.statusCode, 422, `got ${res.statusCode}`);
  });

  test('S5: results page shows only the viewer\'s own lineup; non-member redirected; foreign week 404', async () => {
    clock.now = BEFORE_W1;
    const gus = await signIn(app, 'Gus');
    await gus.post('/competitions/lec/join', {});
    await gus.post('/c/lec/lineup', week1(fullLineup(seed)));
    const hal = await signIn(app, 'Hal');
    await hal.post('/competitions/lec/join', {});
    const url = `/c/lec/weeks/${seed.tournamentId}/Week%201`;
    const halRes = await hal.get(url);
    assert.equal(halRes.statusCode, 200);
    assert.ok(!textOf(halRes.body).includes('Alpha Top'), 'Hal does not see Gus cards');
    const ivy = await signIn(app, 'Ivy');
    assert.equal((await ivy.get(url)).statusCode, 303);
    assert.equal((await gus.get(`/c/lec/weeks/${seed.tournamentId}/Week%2099`)).statusCode, 404);
    assert.equal((await gus.get(`/c/lec/weeks/abc/Week%201`)).statusCode, 404);
  });

  test('S2/U4: carry-over is unchanged, flagged, editable until lock, and counts in the ranking for a member who never visits', async () => {
    clock.now = BEFORE_W1;
    const jo = await signIn(app, 'Jo');
    await jo.post('/competitions/lec/join', {});
    // Delta Support: Delta does not play week 2.
    assert.equal((await jo.post('/c/lec/lineup', week1(fullLineup(seed)))).statusCode, 200);
    const [{ id: w1 }] = await db.sql`select l.id from lineups l join users u on u.id = l.user_id where u.display_name = 'Jo' and week_label = 'Week 1'`;
    // Before week 1 lock: no copy into week 2.
    const before = await jo.post('/c/lec/lineup', { tournamentId: String(seed.tournamentId), weekLabel: 'Week 2', Top: '' });
    assert.equal(before.statusCode, 200, 'week 2 draft allowed before week 1 lock');
    await db.sql`delete from lineups where week_label = 'Week 2' and user_id = (select id from users where display_name = 'Jo')`;
    // After week 2 lock without any visit: ranking materializes the copy.
    clock.now = new Date(WEEK2_LOCK.getTime() + 1000);
    const ranking = await jo.get('/c/lec/ranking');
    assert.equal(ranking.statusCode, 200);
    const [copy] = await db.sql`select * from lineups where week_label = 'Week 2' and user_id = (select id from users where display_name = 'Jo')`;
    assert.ok(copy, 'copy materialized');
    assert.equal(copy.copied_from_lineup_id, w1);
    assert.equal(copy.support_player_id, seed.player('Delta', 'Support'), 'card never changed');
    // Between week 1 lock and week 2 lock, the copy is editable.
    const kim = await signIn(app, 'Kim');
    clock.now = BEFORE_W1;
    await kim.post('/competitions/lec/join', {});
    await kim.post('/c/lec/lineup', week1(fullLineup(seed)));
    clock.now = new Date(WEEK1_LOCK.getTime() + 6 * 3_600_000); // after week 1's last match
    const page = await kim.get('/c/lec/lineup');
    assert.equal(page.statusCode, 200);
    assert.match(textOf(page.body), /Week 2/);
    const replace = { tournamentId: String(seed.tournamentId), weekLabel: 'Week 2', ...fullLineup(seed), Support: String(seed.player('Charlie', 'Support')) };
    assert.equal((await kim.post('/c/lec/lineup', replace)).statusCode, 200, 'copied lineup editable before week 2 lock');
  });

  test('item 2: account deletion removes every row of the user and nothing of others', async () => {
    clock.now = BEFORE_W1;
    const leo = await signIn(app, 'Leo');
    const max = await signIn(app, 'Max');
    for (const b of [leo, max]) {
      await b.post('/competitions/lec/join', {});
      await b.post('/c/lec/lineup', week1(fullLineup(seed)));
    }
    const [{ id }] = await db.sql`select id from users where display_name = 'Leo'`;
    const [{ id: maxId }] = await db.sql`select id from users where display_name = 'Max'`;
    const count = async (uid: number) => {
      const out: Record<string, number> = {};
      for (const t of ['user_identities', 'competition_members', 'lineups', 'sessions']) {
        out[t] = (await db.sql.unsafe(`select count(*)::int as n from ${t} where user_id = $1`, [uid]))[0].n;
      }
      return out;
    };
    const maxBefore = await count(maxId);
    const res = await leo.post('/account/delete', { confirmation: 'delete' }, { csrf: await (async () => {
      const page = await leo.get('/account');
      return /name="_csrf" value="([^"]+)"/.exec(page.body)![1];
    })() });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(await count(id), { user_identities: 0, competition_members: 0, lineups: 0, sessions: 0 });
    assert.equal((await db.sql`select count(*)::int as n from users where id = ${id}`)[0].n, 0);
    assert.deepEqual(await count(maxId), maxBefore);
  });
});

describe('verifier probes: rate limits, expiry and logs', () => {
  let db: TestDb;
  before(async () => {
    db = await createTestDb({ migrate: true });
  });
  after(async () => db.cleanup());

  const fakeFetch = (secretSeen: string[]): typeof fetch => async (input, init) => {
    const url = String(input);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url === DEFAULT_ENDPOINTS.discord.token) return json({ access_token: 'ACCESS-TOKEN-SECRET-123', token_type: 'Bearer' });
    if (url === DEFAULT_ENDPOINTS.discord.profile) return json({ id: '424242', username: 'logcheck', global_name: 'Log Check', avatar: null });
    secretSeen.push(url);
    return new Response('{}', { status: 500 });
  };

  test('item 2: auth limit answers 429 with no oauth_states row, X-Forwarded-For ignored when trustProxy is off', async () => {
    const app = buildApp({ auth: { config: testAuthConfig(), db: db.sql, fetch: fakeFetch([]) }, rateLimits: { auth: { max: 3, timeWindow: 60_000 } } });
    await app.ready();
    try {
      for (let i = 0; i < 3; i++) {
        const r = await app.inject({ method: 'GET', url: '/auth/discord', headers: { 'x-forwarded-for': `10.0.0.${i}` } });
        assert.equal(r.statusCode, 302);
      }
      const rows = (await db.sql`select count(*)::int as n from oauth_states`)[0].n;
      const r = await app.inject({ method: 'GET', url: '/auth/discord', headers: { 'x-forwarded-for': '10.9.9.9' } });
      assert.equal(r.statusCode, 429);
      assert.equal((await db.sql`select count(*)::int as n from oauth_states`)[0].n, rows);
    } finally {
      await app.close();
    }
  });

  test('item 2: mutation limit 429 leaves membership unchanged', async () => {
    const app = buildApp({ auth: { config: testAuthConfig(), db: db.sql, fetch: fakeFetch([]) }, rateLimits: { mutation: { max: 2, timeWindow: 60_000 } } });
    await app.ready();
    try {
      // Anonymous POSTs to a mutation route count per IP; the 3rd is 429 before CSRF.
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await app.inject({ method: 'POST', url: '/competitions/lec/join', payload: '' })).statusCode);
      assert.deepEqual(codes, [403, 403, 429]);
    } finally {
      await app.close();
    }
  });

  test('item 2: session expires after 30 days (server-side expiry, not only cookie max-age)', async () => {
    const at = { now: new Date('2027-01-01T00:00:00Z') };
    const app = buildApp({ auth: { config: testAuthConfig(), db: db.sql, fetch: fakeFetch([]), now: () => at.now } });
    await app.ready();
    try {
      const b = new Browser(app);
      const s = new URL(String((await b.get('/auth/discord')).headers.location)).searchParams.get('state')!;
      assert.equal((await b.get(`/auth/discord/callback?code=c&state=${s}`)).statusCode, 303);
      const cookie = b.cookies.get('fc_session')!;
      assert.equal((await app.inject({ method: 'GET', url: '/account', headers: { cookie: `fc_session=${cookie}` } })).statusCode, 200);
      at.now = new Date(at.now.getTime() + 30 * 86_400_000 + 1);
      assert.equal((await app.inject({ method: 'GET', url: '/account', headers: { cookie: `fc_session=${cookie}` } })).statusCode, 303);
    } finally {
      await app.close();
    }
  });

  test('item 2: logs never contain the code, state, access token, client secret or session id', async () => {
    const lines: string[] = [];
    const stream = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
    const app = buildApp({ logger: { level: 'trace', stream }, auth: { config: testAuthConfig(), db: db.sql, fetch: fakeFetch([]) } });
    await app.ready();
    try {
      const b = new Browser(app);
      const s = new URL(String((await b.get('/auth/discord')).headers.location)).searchParams.get('state')!;
      await b.get(`/auth/discord/callback?code=AUTHCODE-SECRET-XYZ&state=${s}`);
      await b.get(`/auth/discord/callback?code=AUTHCODE-SECRET-XYZ&state=${s}`); // replay -> warn path
      await b.get(`/auth/nope/callback?code=AUTHCODE-SECRET-XYZ&state=${s}`); // 404 path
      await b.get(`/auth/google/callback?error=access_denied&code=AUTHCODE-SECRET-XYZ&state=${s}`);
      const session = decodeURIComponent(b.cookies.get('fc_session') ?? '').split('.')[0];
      const log = lines.join('');
      assert.ok(log.length > 0, 'logger produced output');
      for (const secret of ['AUTHCODE-SECRET-XYZ', s, 'ACCESS-TOKEN-SECRET-123', 'discord-client-secret', session]) {
        assert.ok(secret && !log.includes(secret), `log leaks ${secret.slice(0, 10)}`);
      }
    } finally {
      await app.close();
    }
  });
});
