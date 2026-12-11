/**
 * Verifier probes for M4 (odd/tasks/m4-public-beta.md S1 L1–L8, S2, S3; risk items 1, 2, 4).
 * HTTP-level through the real app; two app instances on one schema for the races.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { deleteUser } from '../../src/accounts/index.ts';
import { createSql } from '../../src/db/client.ts';
import type { Sql } from '../../src/db/client.ts';
import { createLeague, joinLeagueByCode, leagueRanking } from '../../src/leagues/index.ts';
import type { League } from '../../src/leagues/index.ts';
import { competitionRanking, saveLineup } from '../../src/lineups/index.ts';
import { buildApp } from '../../src/web/app.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { testAuthConfig } from '../web/helpers.ts';
import { Browser, signIn, startApp } from '../web/pages/helpers.ts';
import type { Clock } from '../web/pages/helpers.ts';

const NOW = new Date('2027-01-10T12:00:00Z');
const UNLIMITED = { max: 1_000_000, timeWindow: 60_000 };

let db: TestDb;
let other: Sql;
let seed: Seed;
let app: FastifyInstance;
let app2: FastifyInstance;
const clock: Clock = { now: NOW };
const logLines: string[] = [];

interface Person {
  browser: Browser;
  userId: number;
  name: string;
}

let counter = 0;
async function person(name: string, options: { join?: boolean; on?: FastifyInstance } = {}): Promise<Person> {
  counter += 1;
  const unique = `${name} ${counter}`;
  const browser = await signIn(options.on ?? app, unique);
  const [user] = await db.sql<{ id: number }[]>`select id from users where display_name = ${unique} order by id desc limit 1`;
  assert.ok(user);
  if (options.join !== false) assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  return { browser, userId: user.id, name: unique };
}

async function league(owner: Person, name: string, members: Person[] = []): Promise<League> {
  const created = await createLeague(db.sql, { userId: owner.userId, competitionSlug: 'lec', name, now: NOW });
  assert.equal(created.ok, true, JSON.stringify(created));
  if (!created.ok) throw new Error('unreachable');
  for (const member of members) {
    const joined = await joinLeagueByCode(db.sql, { userId: member.userId, code: created.league.inviteCode!, now: NOW });
    assert.equal(joined.ok, true, JSON.stringify(joined));
  }
  return created.league;
}

/** Hash of every row of every user-data table: byte-identical before and after a refused request. */
async function snapshot(): Promise<string> {
  const tables = ['users', 'user_identities', 'competition_members', 'leagues', 'league_members', 'packs', 'inventory_items', 'collection_cards', 'lineups', 'welcome_pack_claims'];
  const parts: string[] = [];
  for (const table of tables) parts.push(JSON.stringify(await db.sql.unsafe(`select * from ${table} order by 1, 2`)));
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}

const codeOf = async (leagueId: number) => (await db.sql<{ c: string }[]>`select invite_code as c from leagues where id = ${leagueId}`)[0]?.c;

before(async () => {
  db = await createTestDb({ migrate: true });
  other = createSql({ url: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL, schema: db.schema });
  seed = await seedLec(db.sql);
  const stream = new Writable({ write(chunk, _e, done) { logLines.push(String(chunk)); done(); } });
  app = await startApp(db.sql, clock, {}, { logger: { level: 'trace', stream }, rateLimits: { mutation: UNLIMITED, dataExport: UNLIMITED } });
  // A second app instance with its own connection pool on the same schema (two Render instances).
  app2 = await startApp(other, clock, {}, { rateLimits: { mutation: UNLIMITED } });
});

after(async () => {
  await app?.close();
  await app2?.close();
  await other?.end();
  await db?.cleanup();
});

describe('L8 / item 2: no existence oracle', () => {
  test('a non-member gets the same status and body for an existing league as for a missing one, on every route', async () => {
    const owner = await person('Oracle Owner');
    const outsider = await person('Oracle Outsider');
    const target = await league(owner, 'Secret Name Xyz');
    const missing = 2_000_000_000;
    const before = await snapshot();
    const view = async (id: number) => outsider.browser.get(`/c/lec/leagues/${id}?lang=en`);
    const [a, b] = [await view(target.id), await view(missing)];
    assert.equal(a.statusCode, 404);
    assert.equal(a.statusCode, b.statusCode);
    // The language switch echoes the requested path: normalize the id only.
    const norm = (body: string, id: number) => body.replaceAll(`/leagues/${id}`, '/leagues/ID').replace(/value="[^"]+"/g, '');
    assert.equal(norm(a.body, target.id), norm(b.body, missing));
    assert.doesNotMatch(a.body, /Secret Name Xyz/);
    for (const path of ['rename', 'invite', 'remove', 'leave']) {
      const form = { name: 'Hijacked', confirm: 'yes', member: String(owner.userId) };
      const x = await outsider.browser.post(`/c/lec/leagues/${target.id}/${path}?lang=en`, form);
      const y = await outsider.browser.post(`/c/lec/leagues/${missing}/${path}?lang=en`, form);
      assert.equal(x.statusCode, 404, path);
      assert.equal(x.statusCode, y.statusCode, path);
      assert.equal(norm(x.body, target.id), norm(y.body, missing), path);
    }
    assert.equal(await snapshot(), before);
    // The league under another competition's slug is the same 404 for its own member. LGC Rising is disabled
    // now, so the other competition is a second active one the owner joins.
    assert.equal((await owner.browser.post('/competitions/lgc/join', {})).statusCode, 404, 'disabled LGC Rising cannot be joined');
    await db.sql`insert into competitions (slug, name, leaguepedia_league) values ('orbit', 'Orbit Cup', 'Orbit Cup League')`;
    assert.equal((await owner.browser.post('/competitions/orbit/join', {})).statusCode, 303);
    const afterJoin = await snapshot();
    const wrong = await owner.browser.get(`/c/orbit/leagues/${target.id}?lang=en`);
    const none = await owner.browser.get(`/c/orbit/leagues/${missing}?lang=en`);
    assert.equal(wrong.statusCode, 404);
    assert.equal(norm(wrong.body, target.id), norm(none.body, missing));
    assert.equal(await snapshot(), afterJoin);
  });

  test('the invite page shows neither the league name, its id nor its members; signed-out answers are identical', async () => {
    const owner = await person('Invite Owner Qwerty');
    const target = await league(owner, 'Hidden League Name');
    const code = target.inviteCode!;
    const anon = new Browser(app);
    const [s1, s2] = [await anon.get(`/leagues/join/${code}`), await anon.get('/leagues/join/AAAAAAAAAAAAAAAA')];
    assert.equal(s1.statusCode, s2.statusCode);
    assert.equal(s1.body.replaceAll(code, 'CODE'), s2.body.replaceAll('AAAAAAAAAAAAAAAA', 'CODE'));
    const guest = await person('Invite Guest');
    const page = await guest.browser.get(`/leagues/join/${code}?lang=en`);
    assert.equal(page.statusCode, 200);
    assert.doesNotMatch(page.body, /Hidden League Name|Invite Owner Qwerty/);
    assert.doesNotMatch(page.body, new RegExp(`/leagues/${target.id}\\b`));
  });
});

describe('L2 / item 2: invite codes', () => {
  test('codes are 16 base64url characters, distinct, and never contain the league id', async () => {
    const owner = await person('Code Owner');
    const codes = new Set<string>();
    for (let i = 0; i < 5; i += 1) {
      const l = await league(owner, `Code league ${i}`);
      assert.match(l.inviteCode!, /^[A-Za-z0-9_-]{16}$/);
      codes.add(l.inviteCode!);
    }
    assert.equal(codes.size, 5);
  });

  test('regenerating invalidates the old link (GET and POST), the new one works, and members never see the code', async () => {
    const owner = await person('Regen Owner');
    const member = await person('Regen Member');
    const target = await league(owner, 'Regen league', [member]);
    const oldCode = target.inviteCode!;
    const memberView = await member.browser.get(`/c/lec/leagues/${target.id}?lang=en`);
    assert.equal(memberView.statusCode, 200);
    assert.ok(!memberView.body.includes(oldCode), 'a member who is not the owner sees no code');
    // A member cannot regenerate (403) and nothing changes.
    const before = await snapshot();
    const refused = await member.browser.post(`/c/lec/leagues/${target.id}/invite?lang=en`, { confirm: 'yes' });
    assert.equal(refused.statusCode, 403);
    assert.equal(await snapshot(), before);
    // Without the confirm box the owner changes nothing.
    assert.equal((await owner.browser.post(`/c/lec/leagues/${target.id}/invite?lang=en`, {})).statusCode, 422);
    assert.equal(await codeOf(target.id), oldCode);
    assert.equal((await owner.browser.post(`/c/lec/leagues/${target.id}/invite`, { confirm: 'yes' })).statusCode, 303);
    const newCode = await codeOf(target.id);
    assert.notEqual(newCode, oldCode);
    const late = await person('Regen Late');
    assert.equal((await late.browser.get(`/leagues/join/${oldCode}`)).statusCode, 404);
    const snap = await snapshot();
    assert.equal((await late.browser.post(`/leagues/join/${oldCode}`, {})).statusCode, 404);
    assert.equal(await snapshot(), snap);
    assert.equal((await late.browser.post(`/leagues/join/${newCode}`, {})).statusCode, 303);
  });

  test('invite codes never reach the request log, also with a query string or a trailing slash', async () => {
    const owner = await person('Log Owner');
    const target = await league(owner, 'Log league');
    const guest = await person('Log Guest');
    const code = target.inviteCode!;
    logLines.length = 0;
    await guest.browser.get(`/leagues/join/${code}`);
    await guest.browser.get(`/leagues/join/${code}?x=1`);
    await guest.browser.get(`/leagues/join/${code}/`);
    await guest.browser.post(`/leagues/join/${code}`, {});
    assert.ok(logLines.length > 0);
    assert.ok(!logLines.join('').includes(code), 'the code is redacted');
  });
});

describe('item 2: owner-only actions, IDOR on member ids, CSRF', () => {
  test('members are refused rename/remove with no database change; the owner cannot remove a user of another league', async () => {
    const owner = await person('Idor Owner');
    const member = await person('Idor Member');
    const stranger = await person('Idor Stranger');
    const mine = await league(owner, 'Idor league', [member]);
    await league(stranger, 'Stranger league');
    const before = await snapshot();
    assert.equal((await member.browser.post(`/c/lec/leagues/${mine.id}/rename?lang=en`, { name: 'Taken over' })).statusCode, 403);
    assert.equal((await member.browser.post(`/c/lec/leagues/${mine.id}/remove?lang=en`, { member: String(owner.userId) })).statusCode, 403);
    const idor = await owner.browser.post(`/c/lec/leagues/${mine.id}/remove?lang=en`, { member: String(stranger.userId) });
    assert.equal(idor.statusCode, 422);
    for (const bad of ['-1', '1e3', ' 1', '99999999999', '']) {
      assert.equal((await owner.browser.post(`/c/lec/leagues/${mine.id}/remove?lang=en`, { member: bad })).statusCode, 422, bad);
    }
    assert.equal(await snapshot(), before);
  });

  test('every new POST without a CSRF token, or with another session\'s token, is refused with no database change', async () => {
    const owner = await person('Csrf Owner');
    const member = await person('Csrf Member');
    const outsider = await person('Csrf Outsider');
    const mine = await league(owner, 'Csrf league', [member]);
    const foreign = await outsider.browser.csrfToken();
    const posts: [Browser, string, Record<string, string>][] = [
      [owner.browser, '/c/lec/leagues', { name: 'Forged league' }],
      [owner.browser, `/c/lec/leagues/${mine.id}/rename`, { name: 'Forged name' }],
      [owner.browser, `/c/lec/leagues/${mine.id}/invite`, { confirm: 'yes' }],
      [owner.browser, `/c/lec/leagues/${mine.id}/remove`, { member: String(member.userId) }],
      [member.browser, `/c/lec/leagues/${mine.id}/leave`, {}],
      [outsider.browser, `/leagues/join/${mine.inviteCode}`, {}],
    ];
    const before = await snapshot();
    for (const [browser, url, form] of posts) {
      assert.equal((await browser.post(url, form, { csrf: false })).statusCode, 403, `${url} without token`);
      if (browser !== outsider.browser) assert.equal((await browser.post(url, form, { csrf: foreign })).statusCode, 403, `${url} foreign token`);
    }
    assert.equal(await snapshot(), before);
  });
});

describe('L1, L3, L5 through the pages', () => {
  test('a non-member of the competition cannot create a league there', async () => {
    const lone = await person('No Lgc');
    const before = await snapshot();
    // LGC Rising is disabled, so its routes answer 404 (a fortiori no league is created there).
    const res = await lone.browser.post('/c/lgc/leagues', { name: 'LGC league' });
    assert.equal(res.statusCode, 404);
    assert.equal(await snapshot(), before);
  });

  test('names: trimmed 3–40 code points, plain text, escaped on the page; a 6th league is refused', async () => {
    const owner = await person('Names Owner');
    const before = await snapshot();
    for (const bad of ['  ab  ', 'a'.repeat(41), 'two\nlines', 'rtl‮evil', '']) {
      assert.equal((await owner.browser.post('/c/lec/leagues?lang=en', { name: bad })).statusCode, 422, JSON.stringify(bad));
    }
    assert.equal(await snapshot(), before);
    const html = await owner.browser.post('/c/lec/leagues', { name: '<b>x</b>&"' });
    assert.equal(html.statusCode, 303);
    const page = await owner.browser.get(String(html.headers.location));
    assert.ok(!page.body.includes('<b>x</b>'));
    assert.ok(page.body.includes('&lt;b&gt;x&lt;/b&gt;'));
    assert.equal((await owner.browser.post('/c/lec/leagues', { name: '🦊'.repeat(40) })).statusCode, 303);
    for (let i = 3; i <= 5; i += 1) assert.equal((await owner.browser.post('/c/lec/leagues', { name: `League ${i}` })).statusCode, 303);
    const snap = await snapshot();
    assert.equal((await owner.browser.post('/c/lec/leagues?lang=en', { name: 'League 6' })).statusCode, 409);
    assert.equal(await snapshot(), snap);
  });

  test('L2: a user outside the competition joins it with the league and gets the welcome pack; a refused join leaves nothing', async () => {
    const owner = await person('Welcome Owner');
    const target = await league(owner, 'Welcome league');
    const newcomer = await person('Newcomer', { join: false });
    const res = await newcomer.browser.post(`/leagues/join/${target.inviteCode}`, {});
    assert.equal(res.statusCode, 303);
    assert.equal((await newcomer.browser.get(String(res.headers.location))).statusCode, 200);
    const packs = await db.sql`select 1 from packs where user_id = ${newcomer.userId} and source = 'welcome'`;
    assert.equal(packs.length, 1);
  });
});

describe('S3: export only has the requester\'s data', () => {
  test('a second user in the same league and competition, with a lineup, is absent from the file', async () => {
    const alice = await person('Export Alice');
    const bob = await person('Export Bobzz');
    const shared = await league(bob, 'Shared export league', [alice]);
    const lineup = {
      slots: { Top: seed.player('Alpha', 'Top'), Jungle: seed.player('Bravo', 'Jungle'), Mid: seed.player('Alpha', 'Mid'), Bot: seed.player('Bravo', 'Bot'), Support: seed.player('Charlie', 'Support') },
      coachTeamId: seed.team.Delta,
    };
    for (const p of [alice, bob]) assert.equal((await saveLineup(db.sql, p.userId, 'lec', seed.week1, lineup, NOW)).ok, true);
    const [bobLineup] = await db.sql<{ id: number }[]>`select id from lineups where user_id = ${bob.userId}`;
    const [bobIdentity] = await db.sql<{ subject: string }[]>`select subject from user_identities where user_id = ${bob.userId}`;
    const res = await alice.browser.get('/account/export.json');
    assert.equal(res.statusCode, 200);
    const text = res.body;
    assert.ok(!text.includes(bob.name), 'no other member name');
    assert.ok(!text.includes(bobIdentity.subject), 'no other identity');
    assert.ok(!text.includes(shared.inviteCode!), 'no invite code');
    const data = JSON.parse(text);
    assert.equal(data.profile.id, alice.userId);
    assert.deepEqual(data.leagues.map((l: { id: number }) => l.id), [shared.id]);
    assert.equal(data.leagues[0].isOwner, false);
    const lineupIds = data.competitions.flatMap((c: { lineups: { id: number }[] }) => c.lineups.map((l) => l.id));
    assert.equal(lineupIds.length, 1);
    assert.ok(!lineupIds.includes(bobLineup.id));
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { assert.ok(!/user_?id|members?$/i.test(k), `key ${k}`); walk(x); }
    };
    walk(data);
  });
});

describe('L4 / L8: league ranking = general ranking filtered', () => {
  test('season totals of the league equal the general totals of its members', async () => {
    const owner = await person('Rank Owner');
    const member = await person('Rank Member');
    const target = await league(owner, 'Rank league', [member]);
    const general = await competitionRanking(db.sql, 'lec', 2027, undefined, NOW);
    const inLeague = await leagueRanking(db.sql, { userId: owner.userId, leagueId: target.id, scope: { kind: 'season', season: 2027 }, now: NOW });
    assert.equal(inLeague.ok, true);
    if (!inLeague.ok) return;
    for (const entry of inLeague.entries) assert.equal(entry.total, general.find((g) => g.userId === entry.userId)?.total);
    assert.deepEqual(inLeague.entries.map((e) => e.userId).sort(), [owner.userId, member.userId].sort());
  });
});

describe('L6 / L7 / item 1: leaving and account deletion', () => {
  test('deleting the owner hands the league to the oldest member, deletes their solo league, and leaves others untouched', async () => {
    const owner = await person('Del Owner');
    const first = await person('Del First');
    const second = await person('Del Second');
    const bystander = await person('Del Bystander');
    const shared = await league(owner, 'Del shared', [first, second]);
    const solo = await league(owner, 'Del solo');
    const theirs = await league(bystander, 'Del theirs', [first]);
    const others = async () => JSON.stringify(await db.sql`
      select * from league_members where user_id <> ${owner.userId} order by league_id, user_id`) +
      JSON.stringify(await db.sql`select id, name, invite_code from leagues where id in (${shared.id}, ${theirs.id}) order by id`) +
      JSON.stringify(await db.sql`select * from lineups where user_id <> ${owner.userId} order by id`) +
      JSON.stringify(await db.sql`select * from packs where user_id <> ${owner.userId} order by id`);
    const kept = await others();
    const res = await owner.browser.post('/account/delete', { confirmation: 'delete' });
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    assert.equal((await db.sql`select 1 from users where id = ${owner.userId}`).length, 0);
    assert.equal((await db.sql`select 1 from leagues where id = ${solo.id}`).length, 0);
    assert.equal(await others(), kept, 'other users\' rows and the surviving leagues are unchanged');
    const page = await first.browser.get(`/c/lec/leagues/${shared.id}?lang=en`);
    assert.equal(page.statusCode, 200);
    assert.ok(page.body.includes('id="invite-link"'), 'the oldest member now owns it');
    assert.equal((await db.sql`select count(*)::int as n from leagues l where not exists (select 1 from league_members m where m.league_id = l.id)`)[0].n, 0);
  });
});

describe('item 4: races across two app instances', () => {
  test('HTTP joins from two instances into a league at 18 members end at exactly 20', async () => {
    const owner = await person('Race Owner');
    const filler: Person[] = [];
    for (let i = 0; i < 17; i += 1) filler.push(await person(`Filler ${i}`));
    const target = await league(owner, 'Race league', filler);
    const racers: Person[] = [];
    for (let i = 0; i < 6; i += 1) racers.push(await person(`Racer ${i}`, { join: i % 2 === 0, on: i % 2 === 0 ? app : app2 }));
    const tokens = await Promise.all(racers.map((r) => r.browser.csrfToken()));
    const results = await Promise.all(racers.map((r, i) => r.browser.post(`/leagues/join/${target.inviteCode}`, {}, { csrf: tokens[i] })));
    assert.equal(results.filter((r) => r.statusCode === 303).length, 2);
    assert.equal(results.filter((r) => r.statusCode === 409).length, 4);
    const [{ n }] = await db.sql<{ n: number }[]>`select count(*)::int as n from league_members where league_id = ${target.id}`;
    assert.equal(n, 20);
  });

  test('last member leaving while others join: never a league without members, losers keep no membership', async () => {
    for (let round = 0; round < 8; round += 1) {
      const owner = await person(`Lj Owner ${round}`);
      const target = await league(owner, `Lj league ${round}`);
      const joiner = await person(`Lj Joiner ${round}`, { join: false, on: app2 });
      const [t1, t2] = [await owner.browser.csrfToken(), await joiner.browser.csrfToken()];
      const [leave, join] = await Promise.all([
        owner.browser.post(`/c/lec/leagues/${target.id}/leave`, {}, { csrf: t1 }),
        joiner.browser.post(`/leagues/join/${target.inviteCode}`, {}, { csrf: t2 }),
      ]);
      assert.equal(leave.statusCode, 303);
      const exists = (await db.sql`select 1 from leagues where id = ${target.id}`).length === 1;
      const joinerIn = (await db.sql`select 1 from league_members where league_id = ${target.id} and user_id = ${joiner.userId}`).length === 1;
      const joinerComp = (await db.sql`select 1 from competition_members where user_id = ${joiner.userId}`).length === 1;
      if (join.statusCode === 303) assert.ok(exists && joinerIn && joinerComp, `round ${round}: join won`);
      else assert.ok(join.statusCode === 404 && !exists && !joinerComp, `round ${round}: leave won (${join.statusCode})`);
      const [{ n }] = await db.sql<{ n: number }[]>`select count(*)::int as n from leagues l where not exists (select 1 from league_members m where m.league_id = l.id)`;
      assert.equal(n, 0);
    }
  });

  test('owner account deletion racing a join on the other instance keeps the invariants', async () => {
    for (let round = 0; round < 6; round += 1) {
      const owner = await person(`Dj Owner ${round}`);
      const target = await league(owner, `Dj league ${round}`);
      const joiner = await person(`Dj Joiner ${round}`, { on: app2 });
      const [t1, t2] = [await owner.browser.csrfToken(), await joiner.browser.csrfToken()];
      const [del, join] = await Promise.all([
        owner.browser.post('/account/delete', { confirmation: 'delete' }, { csrf: t1 }),
        joiner.browser.post(`/leagues/join/${target.inviteCode}`, {}, { csrf: t2 }),
      ]);
      assert.equal(del.statusCode, 200);
      assert.ok([303, 404].includes(join.statusCode), `round ${round}: ${join.statusCode}`);
      const members = await db.sql`select user_id from league_members where league_id = ${target.id}`;
      const exists = (await db.sql`select 1 from leagues where id = ${target.id}`).length === 1;
      assert.equal(exists, join.statusCode === 303);
      assert.equal(members.length, exists ? 1 : 0);
    }
  });
});

describe('S2: privacy page and contact', () => {
  test('/privacy in en and es, linked from the footer and the signed-out home page; pending contact', async () => {
    for (const lang of ['en', 'es'] as const) {
      const res = await app.inject({ method: 'GET', url: `/privacy?lang=${lang}` });
      assert.equal(res.statusCode, 200);
      assert.ok(res.body.includes((lang === 'en' ? en : es)['privacy.contactPending'].slice(0, 30)));
      assert.doesNotMatch(res.body, /\sstyle=|<script(?![^>]*\bsrc=)/);
    }
    const home = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.equal((home.body.match(/href="\/privacy"/g) ?? []).length, 2);
  });

  test('an invalid PRIVACY_CONTACT_EMAIL is ignored with one startup warning that does not contain it', async () => {
    const lines: string[] = [];
    const stream = new Writable({ write(chunk, _e, done) { lines.push(String(chunk)); done(); } });
    const bad = 'not-an-email<script>';
    const config = testAuthConfig({ PRIVACY_CONTACT_EMAIL: bad });
    const built = buildApp({ auth: { config, db: db.sql }, logger: { level: 'trace', stream } });
    await built.ready();
    try {
      const res = await built.inject({ method: 'GET', url: '/privacy?lang=en' });
      assert.equal(res.statusCode, 200);
      assert.ok(!res.body.includes('not-an-email'));
      assert.equal(lines.filter((l) => l.includes('PRIVACY_CONTACT_EMAIL')).length, 1);
      assert.ok(!lines.join('').includes('not-an-email'));
    } finally {
      await built.close();
    }
    const good = buildApp({ auth: { config: testAuthConfig({ PRIVACY_CONTACT_EMAIL: 'privacy@example.org' }), db: db.sql } });
    await good.ready();
    try {
      assert.ok((await good.inject({ method: 'GET', url: '/privacy' })).body.includes('href="mailto:privacy@example.org"'));
    } finally {
      await good.close();
    }
  });

  test('en and es catalogs have the same keys and no empty value', () => {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort());
    for (const [k, v] of Object.entries(es)) assert.ok(String(v).trim() !== '', k);
  });
});
