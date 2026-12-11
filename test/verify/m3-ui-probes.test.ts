/**
 * Verifier probes for M3-4 (odd/tasks/m3-cards-packs.md S6, A2): authorization (IDOR) and double submits through the
 * HTTP layer, and the lazy welcome / weekly grants across two app instances sharing one database.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { addCardCopies, getCardTiers, hashProviderIdentity, hasWelcomeClaim } from '../../src/collection/index.ts';
import type { CardRef } from '../../src/collection/index.ts';
import { addInventoryItems, listInventory, listItemDefinitions } from '../../src/items/index.ts';
import type { ItemStatus } from '../../src/items/index.ts';
import { saveLineup } from '../../src/lineups/index.ts';
import { listPacks } from '../../src/packs/index.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { WEEK1_LOCK } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { seedPacks } from '../packs/helpers.ts';
import { TEST_IDENTITY_HASH_SECRET } from '../web/helpers.ts';
import { Browser, signIn, startApp } from '../web/pages/helpers.ts';
import type { Clock } from '../web/pages/helpers.ts';

const HOUR = 3_600_000;
const DAY1 = new Date('2027-01-10T12:00:00Z');
const WEEK1_FINAL = new Date(WEEK1_LOCK.getTime() + 2 * HOUR + 48 * HOUR + 60_000);
const EXPIRES = new Date('2027-03-01T00:00:00Z');

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
let app2: FastifyInstance;
const clock: Clock = { now: DAY1 };
let counter = 0;
const def: Record<string, number> = {};

const scope = (userId: number, competitionSlug = 'lec') => ({ userId, competitionSlug });
const player = (playerId: number): CardRef => ({ kind: 'player', playerId });

async function userIdOf(name: string): Promise<number> {
  const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name} order by id desc limit 1`;
  return row?.id ?? assert.fail(`no user ${name}`);
}
async function visitor() {
  const name = `probe${counter++}`;
  const browser = await signIn(app, name);
  return { browser, userId: await userIdOf(name) };
}
async function member() {
  const user = await visitor();
  assert.equal((await user.browser.post('/competitions/lec/join', {})).statusCode, 303);
  return user;
}
/** The same signed-in session on the second app instance. */
function onApp2(browser: Browser): Browser {
  const other = new Browser(app2);
  for (const [name, value] of browser.cookies) other.cookies.set(name, value);
  return other;
}
async function give(userId: number, ids: number[]): Promise<number[]> {
  const result = await addInventoryItems(
    testDb.sql,
    { ...scope(userId), now: clock.now },
    ids.map((definitionId) => ({ definitionId, source: 'weekly' as const, expiresAt: EXPIRES })),
  );
  return result.added.map((item) => item.id);
}
async function statusOf(userId: number, itemId: number): Promise<ItemStatus | undefined> {
  const statuses: ItemStatus[] = ['available', 'equipped', 'consumed', 'discarded', 'expired', 'refunded'];
  return (await listInventory(testDb.sql, { ...scope(userId), statuses })).find((entry) => entry.id === itemId)?.status;
}
async function snapshot(): Promise<string> {
  const tables = ['packs', 'inventory_items', 'collection_cards', 'lineup_items', 'lineup_slots', 'welcome_pack_claims'];
  const parts: string[] = [];
  for (const table of tables) parts.push(JSON.stringify(await testDb.sql.unsafe(`select * from ${table} order by 1, 2`)));
  return parts.join('\n');
}
const week1Form = (fields: Record<string, string>) => ({ tournamentId: String(seed.tournamentId), weekLabel: 'Week 1', ...fields });
async function lineupWithBlueTop(userId: number) {
  await addCardCopies(testDb.sql, scope(userId), [{ card: player(seed.player('Alpha', 'Top')), tier: 'green' }]);
  const saved = await saveLineup(
    testDb.sql,
    userId,
    'lec',
    seed.week1,
    {
      slots: {
        Top: seed.player('Alpha', 'Top'),
        Jungle: seed.player('Bravo', 'Jungle'),
        Mid: seed.player('Alpha', 'Mid'),
        Bot: seed.player('Bravo', 'Bot'),
        Support: seed.player('Charlie', 'Support'),
      },
      coachTeamId: seed.team.Delta,
    },
    clock.now,
  );
  assert.equal(saved.ok, true, JSON.stringify(saved));
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  console.log(`probe schema: ${testDb.schema}`);
  seed = await seedPacks(testDb.sql);
  for (const d of await listItemDefinitions(testDb.sql, { competitionSlug: 'lec' })) {
    def[`${d.target === 'coach' ? 'coach' : (d.role ?? 'any')}:${d.tier}`] = d.id;
  }
  app = await startApp(testDb.sql, clock);
  app2 = await startApp(testDb.sql, clock);
});
after(async () => {
  await app?.close();
  await app2?.close();
  await testDb?.cleanup();
});

describe('item 2: authorization through the HTTP layer', () => {
  test("another member cannot see or open someone else's pack (GET and POST), nor across competitions", async () => {
    clock.now = DAY1;
    const owner = await member();
    const [pack] = await listPacks(testDb.sql, scope(owner.userId));
    assert.ok(pack && pack.openedAt === null);
    const other = await member();
    const before = await snapshot();
    const get = await other.browser.get(`/c/lec/packs/${pack.id}`);
    assert.equal(get.statusCode, 404);
    assert.match(get.body, /Page not found/);
    const open = await other.browser.post(`/c/lec/packs/${pack.id}/open`, { reveal: '1' });
    assert.equal(open.statusCode, 404);
    assert.doesNotMatch(open.body, /stack|Error:|at \//);
    // The owner's own pack through the wrong competition's URL. LGC Rising is disabled now, so it cannot be
    // joined to get a pack there; the owner joins a second active competition instead.
    assert.equal((await owner.browser.post('/competitions/lgc/join', {})).statusCode, 404, 'disabled LGC Rising cannot be joined');
    await testDb.sql`insert into competitions (slug, name, leaguepedia_league) values ('orbit', 'Orbit Cup', 'Orbit Cup League')`;
    assert.equal((await owner.browser.post('/competitions/orbit/join', {})).statusCode, 303);
    const [orbitPack] = await listPacks(testDb.sql, scope(owner.userId, 'orbit'));
    assert.ok(orbitPack, 'the Orbit join granted a welcome pack');
    const after1 = await snapshot();
    assert.equal((await owner.browser.get(`/c/lec/packs/${orbitPack.id}`)).statusCode, 404);
    const token = /name="_csrf" value="([^"]+)"/.exec((await owner.browser.get('/c/lec/packs')).body)?.[1] ?? assert.fail('no token');
    assert.equal((await owner.browser.post(`/c/lec/packs/${orbitPack.id}/open`, {}, { csrf: token })).statusCode, 404);
    assert.equal(await snapshot(), after1);
    // Nothing of the owner's changed by the other member's attempts.
    assert.equal((await listPacks(testDb.sql, scope(owner.userId)))[0]?.openedAt, null);
    assert.ok(before.length > 0);
  });

  test('a non-member and a signed-out visitor get nothing from any new route', async () => {
    clock.now = DAY1;
    const owner = await member();
    const [pack] = await listPacks(testDb.sql, scope(owner.userId));
    const outsider = await visitor();
    const anon = new Browser(app);
    const csrf = await outsider.browser.csrfToken();
    const before = await snapshot();
    const gets = ['/c/lec/cards', '/c/lec/packs', `/c/lec/packs/${pack?.id}`, `/c/lec/cards/tier-up/player/${seed.player('Alpha', 'Top')}`];
    for (const url of gets) {
      const res = await outsider.browser.get(url);
      assert.equal(res.statusCode, 303, url);
      assert.equal(res.headers.location, '/competitions', url);
      const signedOut = await anon.get(url);
      assert.ok([302, 303, 401].includes(signedOut.statusCode), `${url} signed out: ${signedOut.statusCode}`);
    }
    const posts: [string, Record<string, string>][] = [
      ['/c/lec/packs/daily', {}],
      [`/c/lec/packs/${pack?.id}/open`, {}],
      [`/c/lec/cards/tier-up/player/${seed.player('Alpha', 'Top')}`, {}],
      ['/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: '1' })],
      ['/c/lec/lineup/unequip', week1Form({ itemId: '1' })],
    ];
    for (const [url, form] of posts) {
      const res = await outsider.browser.post(url, form, { csrf });
      assert.equal(res.statusCode, 303, url);
      assert.equal(res.headers.location, '/competitions', url);
      // A token of another session is refused.
      const forged = await owner.browser.post(url, form, { csrf });
      assert.equal(forged.statusCode, 403, `${url} with another session's token`);
      const signedOut = await anon.post(url, form, { csrf: false });
      assert.ok([302, 303, 401, 403].includes(signedOut.statusCode), `${url} signed out: ${signedOut.statusCode}`);
    }
    assert.equal(await snapshot(), before);
  });

  test("equip and unequip never touch another user's item; tier-up only spends one's own copies", async () => {
    clock.now = DAY1;
    const a = await member();
    const b = await member();
    await lineupWithBlueTop(a.userId);
    await lineupWithBlueTop(b.userId);
    const [aItem = 0] = await give(a.userId, [def['Top:green'] ?? 0]);
    const before = await snapshot();
    const equip = await b.browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(aItem) }));
    assert.equal(equip.statusCode, 422);
    assert.equal(await snapshot(), before);
    assert.equal(await statusOf(a.userId, aItem), 'available');

    assert.equal((await a.browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(aItem) }))).statusCode, 200);
    assert.equal(await statusOf(a.userId, aItem), 'equipped');
    const equipped = await snapshot();
    const unequip = await b.browser.post('/c/lec/lineup/unequip', week1Form({ slot: 'Top', itemId: String(aItem) }));
    assert.equal(unequip.statusCode, 422);
    assert.equal(await snapshot(), equipped);
    assert.equal(await statusOf(a.userId, aItem), 'equipped');

    // Tier-up: A owns 3 green copies, B owns none of that card.
    const cardId = seed.player('Charlie', 'Mid');
    await addCardCopies(testDb.sql, scope(a.userId), [{ card: player(cardId), tier: 'green', count: 3 }]);
    const beforeTier = await snapshot();
    const res = await b.browser.post(`/c/lec/cards/tier-up/player/${cardId}`, {});
    assert.ok([404, 409].includes(res.statusCode), String(res.statusCode));
    assert.equal(await snapshot(), beforeTier);
    assert.deepEqual(await getCardTiers(testDb.sql, scope(a.userId), [player(cardId)]), ['green']);
  });
});

describe('item 1: double submits through the UI grant once', () => {
  test('8 concurrent daily claims, split over two instances: one card', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const b2 = onApp2(browser);
    const token = await browser.csrfToken();
    const res = await Promise.all(
      Array.from({ length: 8 }, (_, i) => (i % 2 ? b2 : browser).post('/c/lec/packs/daily', {}, { csrf: token })),
    );
    assert.deepEqual([...new Set(res.map((r) => r.statusCode))], [303]);
    const daily = (await listPacks(testDb.sql, scope(userId))).filter((pack) => pack.source === 'daily');
    assert.equal(daily.length, 1);
    assert.equal(res.filter((r) => r.headers.location === '/c/lec/packs?claimed=1').length, 1, 'exactly one request says it claimed');
  });

  test('8 concurrent opens of one pack over two instances: opened once, items added once', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const [pack] = await listPacks(testDb.sql, scope(userId));
    const b2 = onApp2(browser);
    const token = await browser.csrfToken();
    const res = await Promise.all(
      Array.from({ length: 8 }, (_, i) => (i % 2 ? b2 : browser).post(`/c/lec/packs/${pack?.id}/open`, { reveal: '1' }, { csrf: token })),
    );
    assert.deepEqual([...new Set(res.map((r) => r.statusCode))], [303]);
    assert.equal(res.filter((r) => String(r.headers.location).endsWith('?reveal=1')).length, 1, 'one reveal');
    const [opened] = await listPacks(testDb.sql, scope(userId));
    const items = (opened?.contents?.cards ?? []).filter((card) => card.kind === 'item').length;
    assert.equal((await listInventory(testDb.sql, scope(userId))).length, items);
    const [{ copies }] = await testDb.sql<{ copies: number }[]>`
      select coalesce(sum(copies), 0)::int as copies from collection_cards where user_id = ${userId}`;
    assert.equal(copies, (opened?.contents?.cards.length ?? 0) - items);
  });

  test('6 concurrent tier-ups with exactly 3 copies: one raise', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const cardId = seed.player('Delta', 'Support');
    await addCardCopies(testDb.sql, scope(userId), [{ card: player(cardId), tier: 'green', count: 3 }]);
    const b2 = onApp2(browser);
    const token = await browser.csrfToken();
    const res = await Promise.all(
      Array.from({ length: 6 }, (_, i) => (i % 2 ? b2 : browser).post(`/c/lec/cards/tier-up/player/${cardId}`, {}, { csrf: token })),
    );
    assert.deepEqual(res.map((r) => r.statusCode).sort(), [303, 409, 409, 409, 409, 409]);
    const rows = await testDb.sql<{ tier: string; copies: number }[]>`
      select tier, copies from collection_cards where user_id = ${userId} and player_id = ${cardId} order by tier`;
    assert.deepEqual(rows.map((row) => [row.tier, row.copies]), [['blue', 1], ['green', 0]]);
  });

  test('concurrent equips: one item equipped once; two items into one free slot: only one fits', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await lineupWithBlueTop(userId); // green Top: 1 item slot
    const [one = 0, two = 0] = await give(userId, [def['Top:green'] ?? 0, def['any:green'] ?? 0]);
    const b2 = onApp2(browser);
    const token = await browser.csrfToken();
    const res = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        (i % 2 ? b2 : browser).post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(i < 3 ? one : two) }), { csrf: token }),
      ),
    );
    assert.equal(res.filter((r) => r.statusCode === 200).length >= 1, true);
    const [{ n }] = await testDb.sql<{ n: number }[]>`
      select count(*)::int as n from lineup_items li join lineups l on l.id = li.lineup_id where l.user_id = ${userId}`;
    assert.equal(n, 1, 'one item slot, one item');
    const statuses = [await statusOf(userId, one), await statusOf(userId, two)].sort();
    assert.deepEqual(statuses, ['available', 'equipped']);
  });
});

describe('A2: lazy grants across two instances', () => {
  test('welcome pack: concurrent first page loads on two instances, two identities, grant once and record both', async () => {
    clock.now = DAY1;
    const { browser, userId } = await visitor();
    await testDb.sql`insert into user_identities (provider, subject, user_id) values ('google', ${`probe-g-${userId}`}, ${userId})`;
    const { joinCompetition } = await import('../../src/accounts/index.ts');
    await joinCompetition(testDb.sql, userId, 'lec');
    const b2 = onApp2(browser);
    const urls = ['/c/lec/lineup', '/c/lec/packs', '/c/lec/cards', '/c/lec/ranking'];
    await Promise.all([...urls.map((url) => browser.get(url)), ...urls.map((url) => b2.get(url))]);
    assert.deepEqual((await listPacks(testDb.sql, scope(userId))).map((pack) => pack.source), ['welcome']);
    const identities = await testDb.sql<{ provider: 'discord' | 'google'; subject: string }[]>`
      select provider, subject from user_identities where user_id = ${userId}`;
    for (const identity of identities) {
      assert.equal(await hasWelcomeClaim(testDb.sql, hashProviderIdentity(identity.provider, identity.subject, TEST_IDENTITY_HASH_SECRET), 'lec'), true);
    }
  });

  test('weekly packs: concurrent page loads on two instances at the final week grant once per member', async () => {
    clock.now = DAY1;
    const users = [await member(), await member(), await member()];
    for (const user of users) await lineupWithBlueTop(user.userId);
    // Instance 2 looks first while the week is not final (its memo stores an empty set).
    clock.now = new Date(WEEK1_FINAL.getTime() - 10_000);
    assert.equal((await onApp2(users[0]!.browser).get('/c/lec/packs')).statusCode, 200);
    clock.now = WEEK1_FINAL;
    await Promise.all(
      users.flatMap((user) => [user.browser.get('/c/lec/packs'), onApp2(user.browser).get('/c/lec/ranking'), user.browser.get('/c/lec/lineup')]),
    );
    const [{ n }] = await testDb.sql<{ n: number }[]>`select count(*)::int as n from weekly_pack_grants`;
    assert.equal(n, 1);
    for (const user of users) {
      const weekly = (await listPacks(testDb.sql, scope(user.userId))).filter((pack) => pack.source === 'weekly');
      assert.equal(weekly.length, 1, `user ${user.userId}`);
    }
    // The weekly pack is announced: welcome + weekly unopened (extra packs only above the average).
    const { en } = await import('../../src/web/i18n/en.ts');
    const unopened = (await listPacks(testDb.sql, scope(users[0]!.userId))).filter((pack) => pack.openedAt === null).length;
    assert.ok(unopened >= 2);
    const page = await users[0]!.browser.get('/c/lec/lineup');
    assert.ok(page.body.includes(en['notify.packs'].replace('{count}', String(unopened))), 'weekly pack announced');
  });
});

describe('item 2: rate limiting covers the new POST routes', () => {
  test('the mutation limit answers 429 on the daily claim and the open route, with nothing granted', async () => {
    const { buildApp } = await import('../../src/web/app.ts');
    const { testAuthConfig } = await import('../web/helpers.ts');
    clock.now = DAY1;
    const owner = await member();
    const [pack] = await listPacks(testDb.sql, scope(owner.userId));
    const token = await (async () => /name="_csrf" value="([^"]+)"/.exec((await owner.browser.get('/c/lec/packs')).body)?.[1] ?? '')();
    const limited = buildApp({
      auth: { config: testAuthConfig(), db: testDb.sql },
      rateLimits: { mutation: { max: 2, timeWindow: 60_000 }, auth: { max: 1_000_000, timeWindow: 60_000 } },
      pages: { now: () => clock.now },
    });
    await limited.ready();
    try {
      const b = new Browser(limited);
      for (const [name, value] of owner.browser.cookies) b.cookies.set(name, value);
      const codes: number[] = [];
      for (let i = 0; i < 2; i++) codes.push((await b.post('/c/lec/lineup/unequip', week1Form({ itemId: '0' }), { csrf: token })).statusCode);
      const before = await snapshot();
      const daily = await b.post('/c/lec/packs/daily', {}, { csrf: token });
      const open = await b.post(`/c/lec/packs/${pack?.id}/open`, {}, { csrf: token });
      assert.deepEqual([daily.statusCode, open.statusCode], [429, 429], JSON.stringify(codes));
      assert.doesNotMatch(daily.body, /at \/|stack/i);
      assert.equal(await snapshot(), before);
    } finally {
      await limited.close();
    }
  });
});

describe('A2 / U11: deleted and recreated account, and the weekly notification', () => {
  async function signInAs(target: FastifyInstance, code: string): Promise<Browser> {
    const browser = new Browser(target);
    const start = await browser.get('/auth/discord');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const done = await browser.get(`/auth/discord/callback?${new URLSearchParams({ code, state })}`);
    assert.equal(done.statusCode, 303, done.body);
    return browser;
  }

  test('an identity whose account was deleted gets no second welcome pack on either instance, even under concurrent loads', async () => {
    clock.now = DAY1;
    const first = await signInAs(app, '777001-revenant');
    assert.equal((await first.post('/competitions/lec/join', {})).statusCode, 303);
    const firstId = await userIdOf('revenant');
    assert.deepEqual((await listPacks(testDb.sql, scope(firstId))).map((pack) => pack.source), ['welcome']);
    const csrf = /name="_csrf" value="([^"]+)"/.exec((await first.get('/account')).body)?.[1] ?? assert.fail('no token');
    assert.equal((await first.post('/account/delete', { confirmation: 'DELETE' }, { csrf })).statusCode, 200);

    const second = await signInAs(app2, '777001-revenant');
    const secondId = await userIdOf('revenant');
    assert.notEqual(secondId, firstId);
    const join = await second.post('/competitions/lec/join', {});
    assert.equal(join.statusCode, 303);
    const onOne = new Browser(app);
    for (const [name, value] of second.cookies) onOne.cookies.set(name, value);
    await Promise.all(['/c/lec/lineup', '/c/lec/packs', '/c/lec/cards'].flatMap((url) => [second.get(url), onOne.get(url)]));
    assert.equal((await listPacks(testDb.sql, scope(secondId))).length, 0);
    const [{ n }] = await testDb.sql<{ n: number }[]>`select count(*)::int as n from welcome_pack_claims where identity_hash = ${hashProviderIdentity('discord', '777001', TEST_IDENTITY_HASH_SECRET)}`;
    assert.equal(n, 1);
  });

  test('a waiting pack is announced on the lineup, and the packs page is fully Spanish with ?lang=es', async () => {
    const { en } = await import('../../src/web/i18n/en.ts');
    const { es } = await import('../../src/web/i18n/es.ts');
    clock.now = WEEK1_FINAL;
    // A member of the weekly test above: users with a week-1 lineup already got their weekly pack; a new one has the welcome pack.
    const fresh = await member();
    const page = await fresh.browser.get('/c/lec/lineup');
    assert.ok(page.body.includes(en['notify.packs'].replace('{count}', '1')), 'notify packs (en)');
    const spanish = await fresh.browser.get('/c/lec/packs?lang=es');
    assert.equal(spanish.statusCode, 200);
    assert.ok(spanish.body.includes(es['packs.noTrade']), 'Spanish packs page');
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      if (en[key] !== es[key] && en[key].length > 25) assert.ok(!spanish.body.includes(en[key]), `English text on the Spanish page: ${key}`);
    }
  });
});
