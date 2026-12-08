/**
 * M3 UI and reward wiring (odd/tasks/m3-cards-packs.md S6 and advisory A2): collection, tier-up, packs, the daily card,
 * the inventory, the lineup's equip panel and cost meter, the nav notifications and the lazy welcome / weekly grants.
 * Everything goes through the HTTP surface; the M3 services are only used to set a scene and to read what was stored.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { joinCompetition } from '../../src/accounts/index.ts';
import { addCardCopies, getCardTiers, hashProviderIdentity, hasWelcomeClaim, recordWelcomeClaim } from '../../src/collection/index.ts';
import type { CardRef } from '../../src/collection/index.ts';
import { addInventoryItems, listInventory, listItemDefinitions } from '../../src/items/index.ts';
import type { ItemStatus } from '../../src/items/index.ts';
import { equipItem, getLineupForWeek, saveLineup } from '../../src/lineups/index.ts';
import type { LineupInput } from '../../src/lineups/index.ts';
import { listPacks } from '../../src/packs/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { WEEK1_LOCK } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { seedPacks } from '../packs/helpers.ts';
import { TEST_IDENTITY_HASH_SECRET } from './helpers.ts';
import { Browser, elementById, pickerOptions, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Clock, Option } from './pages/helpers.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A week before week 1 locks: week 1 is the open week. */
const DAY1 = new Date('2027-01-10T12:00:00Z');
const DAY2 = new Date(DAY1.getTime() + DAY);
/** One hour into week 1's lock: locked, still the current week, not final. */
const WEEK1_LOCKED = new Date(WEEK1_LOCK.getTime() + HOUR);
/** Week 1's last match is at lock + 2 h; its points are final 48 h later. */
const WEEK1_FINAL = new Date(WEEK1_LOCK.getTime() + 2 * HOUR + 48 * HOUR + 60_000);
const ITEMS_EXPIRE = new Date('2027-03-01T00:00:00Z');

function say(key: MessageKey, vars: Record<string, string> = {}, catalog: Record<MessageKey, string> = en): string {
  return Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), catalog[key]);
}

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: DAY1 };
let counter = 0;
/** Item definition ids of the seeded catalog, by `<target or role>:<tier>`. */
const def: Record<string, number> = {};

async function userIdOf(name: string): Promise<number> {
  const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name} order by id desc limit 1`;
  return row?.id ?? assert.fail(`no user ${name}`);
}

/** A signed-in browser that is not a member of anything. */
async function visitor(name = `m3user${counter++}`): Promise<{ browser: Browser; userId: number; name: string }> {
  const browser = await signIn(app, name);
  return { browser, userId: await userIdOf(name), name };
}

/** A signed-in browser whose user joined the LEC through the page. */
async function member(name?: string): Promise<{ browser: Browser; userId: number; name: string }> {
  const user = await visitor(name);
  const res = await user.browser.post('/competitions/lec/join', {});
  assert.equal(res.statusCode, 303, res.body);
  return user;
}

const scope = (userId: number) => ({ userId, competitionSlug: 'lec' });
const playerCard = (playerId: number): CardRef => ({ kind: 'player', playerId });
const coachCard = (teamId: number): CardRef => ({ kind: 'coach', teamId });

async function packsOf(userId: number) {
  return listPacks(testDb.sql, scope(userId));
}

async function give(userId: number, definitionIds: number[]): Promise<number[]> {
  const result = await addInventoryItems(
    testDb.sql,
    { ...scope(userId), now: clock.now },
    definitionIds.map((definitionId) => ({ definitionId, source: 'weekly' as const, expiresAt: ITEMS_EXPIRE })),
  );
  return result.added.map((item) => item.id);
}

async function statusOf(userId: number, itemId: number): Promise<ItemStatus> {
  const statuses: ItemStatus[] = ['available', 'equipped', 'consumed', 'discarded', 'expired', 'refunded'];
  const item = (await listInventory(testDb.sql, { ...scope(userId), statuses })).find((entry) => entry.id === itemId);
  return item?.status ?? assert.fail(`no item ${itemId}`);
}

/** Six different cards whose teams all play in week 1; never more than two players of a team. */
function fullLineup(): LineupInput {
  return {
    slots: {
      Top: seed.player('Alpha', 'Top'),
      Jungle: seed.player('Bravo', 'Jungle'),
      Mid: seed.player('Alpha', 'Mid'),
      Bot: seed.player('Bravo', 'Bot'),
      Support: seed.player('Charlie', 'Support'),
    },
    coachTeamId: seed.team.Delta,
  };
}

async function saveWeek1(userId: number, input: LineupInput = fullLineup()): Promise<void> {
  const saved = await saveLineup(testDb.sql, userId, 'lec', seed.week1, input, clock.now);
  assert.equal(saved.ok, true, JSON.stringify(saved));
}

const week1Form = (fields: Record<string, string>) => ({
  tournamentId: String(seed.tournamentId),
  weekLabel: 'Week 1',
  ...fields,
});

/** Inner HTML of the collection's section for one tier. */
function tierSection(html: string, tier: string): string {
  return new RegExp(`<section[^>]*\\bid="tier-${tier}"[^>]*>([\\s\\S]*?)</section>`).exec(html)?.[1] ?? '';
}

/** The item radios of one slot's equip panel. */
function equipOptions(html: string, slot: string): Option[] {
  return (pickerOptions(html, 'itemId') ?? []).filter((option) => option.id.startsWith(`equip-${slot}-`));
}

const tabs = (html: string) => /<nav class="tabs"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? assert.fail('no competition nav');

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedPacks(testDb.sql);
  for (const d of await listItemDefinitions(testDb.sql, { competitionSlug: 'lec' })) {
    def[`${d.target === 'coach' ? 'coach' : (d.role ?? 'any')}:${d.tier}`] = d.id;
  }
  app = await startApp(testDb.sql, clock);
});

after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

describe('welcome pack wiring (A2, U11)', () => {
  test('joining grants one unopened welcome pack and stores only a hash of the identity', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    assert.deepEqual((await packsOf(userId)).map((pack) => [pack.source, pack.openedAt]), [['welcome', null]]);
    const [identity] = await testDb.sql<{ provider: 'discord' | 'google'; subject: string }[]>`
      select provider, subject from user_identities where user_id = ${userId}`;
    assert.ok(identity);
    const hash = hashProviderIdentity(identity.provider, identity.subject, TEST_IDENTITY_HASH_SECRET);
    assert.equal(await hasWelcomeClaim(testDb.sql, hash, 'lec'), true);
    const stored = await testDb.sql<{ hash: string }[]>`select identity_hash as hash from welcome_pack_claims`;
    assert.ok(stored.every((row) => /^[0-9a-f]{64}$/.test(row.hash) && !row.hash.includes(identity.subject)));

    // Joining again and loading pages grants nothing more.
    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    for (const url of ['/c/lec/lineup', '/c/lec/ranking', '/c/lec/packs', '/c/lec/cards']) {
      assert.equal((await browser.get(url)).statusCode, 200, url);
    }
    assert.equal((await packsOf(userId)).length, 1);
  });

  test('a member from before M3 gets the welcome pack on the first competition page they load, once', async () => {
    clock.now = DAY1;
    const { browser, userId } = await visitor();
    await joinCompetition(testDb.sql, userId, 'lec');
    assert.equal((await packsOf(userId)).length, 0);

    assert.equal((await browser.get('/c/lec/ranking')).statusCode, 200);
    assert.deepEqual((await packsOf(userId)).map((pack) => pack.source), ['welcome']);
    await Promise.all([browser.get('/c/lec/lineup'), browser.get('/c/lec/packs'), browser.get('/c/lec/ranking')]);
    assert.deepEqual((await packsOf(userId)).map((pack) => pack.source), ['welcome']);
  });

  test('two linked identities get one welcome pack, and both identities are recorded', async () => {
    clock.now = DAY1;
    const { browser, userId } = await visitor();
    await testDb.sql`insert into user_identities (provider, subject, user_id) values ('google', 'g-second-identity', ${userId})`;
    await joinCompetition(testDb.sql, userId, 'lec');

    await Promise.all([browser.get('/c/lec/lineup'), browser.get('/c/lec/ranking'), browser.get('/c/lec/packs')]);
    assert.deepEqual((await packsOf(userId)).map((pack) => pack.source), ['welcome']);
    const identities = await testDb.sql<{ provider: 'discord' | 'google'; subject: string }[]>`
      select provider, subject from user_identities where user_id = ${userId}`;
    assert.equal(identities.length, 2);
    for (const identity of identities) {
      const hash = hashProviderIdentity(identity.provider, identity.subject, TEST_IDENTITY_HASH_SECRET);
      assert.equal(await hasWelcomeClaim(testDb.sql, hash, 'lec'), true, identity.provider);
    }
  });

  test('when any linked identity already claimed, nothing is granted', async () => {
    clock.now = DAY1;
    const { browser, userId } = await visitor();
    await testDb.sql`insert into user_identities (provider, subject, user_id) values ('google', 'g-claimed-before', ${userId})`;
    await recordWelcomeClaim(testDb.sql, hashProviderIdentity('google', 'g-claimed-before', TEST_IDENTITY_HASH_SECRET), 'lec');

    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    assert.equal((await browser.get('/c/lec/lineup')).statusCode, 200);
    assert.equal((await packsOf(userId)).length, 0);
  });

  test('deleting the account and signing up again with the same identity gives no second welcome pack', async () => {
    clock.now = DAY1;
    const again = async (): Promise<{ browser: Browser; userId: number }> => {
      const browser = new Browser(app);
      const start = await browser.get('/auth/discord');
      const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
      const done = await browser.get(`/auth/discord/callback?${new URLSearchParams({ code: '424242-phoenix', state })}`);
      assert.equal(done.statusCode, 303, done.body);
      return { browser, userId: await userIdOf('phoenix') };
    };
    const first = await again();
    assert.equal((await first.browser.post('/competitions/lec/join', {})).statusCode, 303);
    assert.equal((await packsOf(first.userId)).length, 1);
    const account = await first.browser.get('/account');
    const csrf = /name="_csrf" value="([^"]+)"/.exec(account.body)?.[1] ?? assert.fail('no token');
    assert.equal((await first.browser.post('/account/delete', { confirmation: 'DELETE' }, { csrf })).statusCode, 200);

    const second = await again();
    assert.notEqual(second.userId, first.userId);
    assert.equal((await second.browser.post('/competitions/lec/join', {})).statusCode, 303);
    assert.equal((await second.browser.get('/c/lec/packs')).statusCode, 200);
    assert.equal((await packsOf(second.userId)).length, 0);
  });

  test('a signed-in user who is not a member gets nothing from looking at the ranking', async () => {
    clock.now = DAY1;
    const { browser } = await visitor();
    const count = async () => (await testDb.sql<{ n: number }[]>`select count(*)::int as n from welcome_pack_claims`)[0]?.n;
    const before = await count();
    assert.equal((await browser.get('/c/lec/ranking')).statusCode, 200);
    assert.equal(await count(), before);
  });
});

describe('competition nav: what is waiting', () => {
  test('links Cards and Packs and counts unopened packs and the daily card, in words too', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const page = await browser.get('/c/lec/lineup');
    const nav = tabs(page.body);
    assert.match(nav, /<a href="\/c\/lec\/cards"/);
    assert.match(nav, /<a href="\/c\/lec\/packs"/);
    const text = textOf(nav);
    assert.ok(text.includes(say('nav.cards')) && text.includes(say('nav.packs')), text);
    // One welcome pack and today's card: the badge counts both and hidden text says what they are.
    assert.match(nav, /<span class="badge" aria-hidden="true">2<\/span>/);
    assert.ok(text.includes(say('nav.unopenedPacks', { count: '1' })), text);
    assert.ok(text.includes(say('nav.dailyReady')), text);
    // The lineup also says it at the top, with links to the packs page.
    const body = textOf(page.body);
    assert.ok(body.includes(say('notify.daily')) && body.includes(say('notify.packs', { count: '1' })), body);

    assert.equal((await browser.post('/c/lec/packs/daily', {})).statusCode, 303);
    const [welcome] = (await packsOf(userId)).filter((pack) => pack.source === 'welcome');
    assert.equal((await browser.post(`/c/lec/packs/${welcome?.id}/open`, { reveal: '0' })).statusCode, 303);
    const after = await browser.get('/c/lec/lineup');
    assert.doesNotMatch(tabs(after.body), /class="badge"/);
    assert.ok(!textOf(after.body).includes(say('notify.daily')));
    assert.match(tabs((await browser.get('/c/lec/packs')).body), /<a href="\/c\/lec\/packs" aria-current="page"/);
    assert.match(tabs((await browser.get('/c/lec/cards')).body), /<a href="\/c\/lec\/cards" aria-current="page"/);
  });

  test('a non-member looking at the ranking sees no badge', async () => {
    const { browser } = await visitor();
    assert.doesNotMatch(tabs((await browser.get('/c/lec/ranking')).body), /class="badge"/);
  });
});

describe('packs', () => {
  test('the page lists the unopened welcome pack with its source, its reason and an open form', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const res = await browser.get('/c/lec/packs');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    const [pack] = await packsOf(userId);
    assert.ok(pack);
    const text = textOf(res.body);
    assert.ok(text.includes(say('packs.source.welcome')), text);
    assert.ok(text.includes(say('packs.reason.welcome', { name: 'LEC' })), text);
    assert.match(res.body, new RegExp(`<form method="post" action="/c/lec/packs/${pack.id}/open"`));
    assert.match(res.body, /name="_csrf"/);
    // Two visible ways to open it: with and without the animation.
    assert.ok(text.includes(say('packs.open')) && text.includes(say('packs.openPlain')), text);
    assert.ok(text.includes(say('packs.noTrade')), text);
  });

  test('opening reveals the cards once, adds them to the collection and shows the same result again', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const [pack] = await packsOf(userId);
    assert.ok(pack);
    const opened = await browser.post(`/c/lec/packs/${pack.id}/open`, { reveal: '1' });
    assert.equal(opened.statusCode, 303);
    assert.equal(opened.headers.location, `/c/lec/packs/${pack.id}?reveal=1`);

    const page = await browser.get(String(opened.headers.location));
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /<ol class="reveal reveal-go"/);
    assert.equal(page.body.match(/<li class="reveal-slot">/g)?.length, 4);
    const contents = (await packsOf(userId))[0]?.contents ?? assert.fail('no stored contents');
    assert.deepEqual(contents.cards.map((card) => `${card.kind}:${card.tier}`), ['card:blue', 'card:green', 'card:green', 'item:green']);
    const text = textOf(page.body);
    assert.ok(text.includes(say('pack.openedTitle')), text);
    for (const card of contents.cards) {
      if (card.kind !== 'card' || card.card.kind !== 'player') continue;
      const [player] = await testDb.sql<{ name: string }[]>`select display_name as name from players where id = ${card.card.playerId}`;
      assert.ok(text.includes(player?.name ?? '?'), `${player?.name} is named on the page`);
      assert.deepEqual(await getCardTiers(testDb.sql, scope(userId), [card.card]), [card.tier]);
    }
    assert.match(page.body, /<span class="card t3/);
    assert.match(page.body, /<span class="item t2/);
    assert.ok(text.includes(say('item.tier', { tier: say('tier.2') })), text);
    assert.match(page.body, new RegExp(`<a[^>]*href="/c/lec/packs/${pack.id}"[^>]*>${say('pack.skip')}`));
    assert.match(page.body, /href="\/c\/lec\/lineup"/);

    // Without the animation (the link, a reload later, or the plain button): the same cards, shown at once.
    const plain = await browser.get(`/c/lec/packs/${pack.id}`);
    assert.match(plain.body, /<ol class="reveal"/);
    assert.doesNotMatch(plain.body, /reveal-go|card-back/);
    assert.equal(plain.body.match(/<li class="reveal-slot">/g)?.length, 4);

    // Opening it again draws nothing new.
    const again = await browser.post(`/c/lec/packs/${pack.id}/open`, { reveal: '1' });
    assert.equal(again.statusCode, 303);
    assert.deepEqual((await packsOf(userId))[0]?.contents, contents);
    const [{ copies }] = await testDb.sql<{ copies: number }[]>`
      select coalesce(sum(copies), 0)::int as copies from collection_cards where user_id = ${userId}`;
    assert.equal(copies, 3);
    assert.equal((await listInventory(testDb.sql, scope(userId))).length, 1);
    assert.ok(!textOf((await browser.get('/c/lec/packs')).body).includes(say('packs.open')), 'nothing left to open');
  });

  test('the reveal is CSS only and reduced motion shows the cards at once', async () => {
    const css = (await app.inject({ method: 'GET', url: '/css/packs.css' })).body;
    assert.match(css, /\.reveal-go \.reveal-face\s*\{[^}]*animation:/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.reveal-go \.reveal-face\s*\{[^}]*animation: none/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.reveal-go \.card-back\s*\{[^}]*display: none/);
    const js = (await app.inject({ method: 'GET', url: '/js/app.js' })).body;
    assert.doesNotMatch(js, /reveal/);
  });

  test('a full inventory: the page says which items were discarded (U10)', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await give(userId, Array.from({ length: 15 }, () => def['any:blue'] ?? 0));
    const [pack] = await packsOf(userId);
    const opened = await browser.post(`/c/lec/packs/${pack?.id}/open`, { reveal: '0' });
    assert.equal(opened.headers.location, `/c/lec/packs/${pack?.id}`);
    const contents = (await packsOf(userId))[0]?.contents ?? assert.fail('no stored contents');
    assert.equal(contents.discarded.length, 1);
    const page = await browser.get(String(opened.headers.location));
    const text = textOf(page.body);
    assert.ok(text.includes(say('pack.discardedTitle')), text);
    assert.match(page.body, /<div class="notice notice-warn"[^>]*id="pack-discarded"/);
    assert.ok(textOf(elementById(page.body, 'pack-discarded') ?? '').includes(say('item.tier', { tier: say('tier.2') })));
    assert.equal((await listInventory(testDb.sql, scope(userId))).length, 15);
  });

  test('opening needs a CSRF token; without it nothing is opened', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const [pack] = await packsOf(userId);
    const res = await browser.post(`/c/lec/packs/${pack?.id}/open`, { reveal: '1' }, { csrf: false });
    assert.equal(res.statusCode, 403);
    assert.equal((await packsOf(userId))[0]?.openedAt, null);
  });

  test("another member's pack, an unknown pack and a malformed id answer 404 and open nothing", async () => {
    clock.now = DAY1;
    const owner = await member();
    const other = await member();
    const [pack] = await packsOf(owner.userId);
    for (const url of [`/c/lec/packs/${pack?.id}/open`, '/c/lec/packs/99999999/open', '/c/lec/packs/abc/open']) {
      assert.equal((await other.browser.post(url, { reveal: '1' })).statusCode, 404, url);
    }
    assert.equal((await other.browser.get(`/c/lec/packs/${pack?.id}`)).statusCode, 404);
    assert.equal((await packsOf(owner.userId))[0]?.openedAt, null);
  });

  test('non-members are sent to the competitions list and signed-out visitors to the landing page', async () => {
    clock.now = DAY1;
    const owner = await member();
    const [pack] = await packsOf(owner.userId);
    const { browser } = await visitor();
    for (const url of ['/c/lec/packs', '/c/lec/cards', `/c/lec/packs/${pack?.id}`]) {
      const res = await browser.get(url);
      assert.equal(res.statusCode, 303, url);
      assert.equal(res.headers.location, '/competitions', url);
      const anonymous = await app.inject({ method: 'GET', url });
      assert.equal(anonymous.statusCode, 303, url);
      assert.equal(anonymous.headers.location, '/', url);
    }
    const res = await browser.post(`/c/lec/packs/${pack?.id}/open`, { reveal: '1' });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/competitions');
    assert.equal((await packsOf(owner.userId))[0]?.openedAt, null);
  });
});

describe('daily card (U8)', () => {
  const dailyOf = async (userId: number) => (await packsOf(userId)).filter((pack) => pack.source === 'daily');

  test('claiming gives one card per UTC day with the streak; the claimed state replaces the button', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const ready = await browser.get('/c/lec/packs');
    assert.match(ready.body, /<form method="post" action="\/c\/lec\/packs\/daily"/);
    assert.ok(textOf(ready.body).includes(say('daily.ready')));

    const claim = await browser.post('/c/lec/packs/daily', {});
    assert.equal(claim.statusCode, 303);
    assert.equal(claim.headers.location, '/c/lec/packs?claimed=1');
    assert.deepEqual((await dailyOf(userId)).map((pack) => [pack.period, pack.streak]), [['2027-01-10', 1]]);

    const claimed = await browser.get(String(claim.headers.location));
    assert.equal(claimed.statusCode, 200);
    assert.doesNotMatch(claimed.body, /action="\/c\/lec\/packs\/daily"/);
    const text = textOf(claimed.body);
    assert.ok(text.includes(say('daily.claimedToday')), text);
    assert.ok(text.includes(say('daily.comeBack')), text);
    assert.ok(text.includes(say('daily.streak', { count: '1' })), text);
    assert.ok(text.includes(say('daily.utc')), text);
    // The next card is at the next UTC midnight, as a machine-readable time.
    assert.match(claimed.body, /<time datetime="2027-01-11T00:00:00\.000Z" data-local>/);
    // The card it gave is on the page.
    assert.match(claimed.body, /<span class="(card|item) t\d/);

    // A second claim the same day (a reload, another tab) grants nothing and shows the same state.
    const again = await browser.post('/c/lec/packs/daily', {});
    assert.equal(again.statusCode, 303);
    assert.equal((await dailyOf(userId)).length, 1);
    assert.ok(textOf((await browser.get('/c/lec/packs')).body).includes(say('daily.claimedToday')));

    // The next UTC day there is a new card and the streak grows.
    clock.now = DAY2;
    assert.match((await browser.get('/c/lec/packs')).body, /action="\/c\/lec\/packs\/daily"/);
    assert.equal((await browser.post('/c/lec/packs/daily', {})).statusCode, 303);
    assert.deepEqual((await dailyOf(userId)).map((pack) => [pack.period, pack.streak]), [['2027-01-10', 1], ['2027-01-11', 2]]);
    assert.ok(textOf((await browser.get('/c/lec/packs')).body).includes(say('daily.streak', { count: '2' })));
  });

  test('claiming needs a CSRF token and a membership; otherwise nothing is granted', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    assert.equal((await browser.post('/c/lec/packs/daily', {}, { csrf: false })).statusCode, 403);
    assert.equal((await dailyOf(userId)).length, 0);

    const outsider = await visitor();
    const res = await outsider.browser.post('/c/lec/packs/daily', {});
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/competitions');
    const [{ n }] = await testDb.sql<{ n: number }[]>`select count(*)::int as n from packs where user_id = ${outsider.userId}`;
    assert.equal(n, 0);
  });
});

describe('collection and tier-up', () => {
  test('cards are grouped by tier, highest first, with their copies; coaches have their own view', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await addCardCopies(testDb.sql, scope(userId), [
      { card: playerCard(seed.player('Alpha', 'Mid')), tier: 'blue' },
      { card: playerCard(seed.player('Bravo', 'Top')), tier: 'green', count: 2 },
      { card: coachCard(seed.team.Alpha), tier: 'green' },
    ]);
    const res = await browser.get('/c/lec/cards');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    const blue = tierSection(res.body, 'blue');
    const green = tierSection(res.body, 'green');
    const gray = tierSection(res.body, 'gray');
    assert.ok(res.body.indexOf('id="tier-blue"') < res.body.indexOf('id="tier-green"'));
    assert.ok(res.body.indexOf('id="tier-green"') < res.body.indexOf('id="tier-gray"'));
    assert.ok(textOf(blue).includes('Alpha Mid') && textOf(blue).includes(say('cards.copies', { count: '1', needed: '3' })), textOf(blue));
    assert.match(blue, /<span class="card t3/);
    assert.ok(textOf(green).includes('Bravo Top') && textOf(green).includes(say('cards.copies', { count: '2', needed: '3' })), textOf(green));
    assert.ok(textOf(gray).includes('Alpha Top') && textOf(gray).includes(say('cards.base')), textOf(gray));
    // 20 players, 2 of them above gray.
    assert.equal(gray.match(/<span class="card t1/g)?.length, 18);
    assert.doesNotMatch(res.body, /card-coach/);
    assert.doesNotMatch(res.body, /cards\/tier-up/);

    const byRole = await browser.get('/c/lec/cards?role=Mid');
    assert.ok(textOf(byRole.body).includes('Alpha Mid') && !textOf(byRole.body).includes('Bravo Top'));

    const coaches = await browser.get('/c/lec/cards?show=coaches');
    assert.match(tierSection(coaches.body, 'green'), /<span class="card t2 card-coach/);
    assert.equal(tierSection(coaches.body, 'gray').match(/card-coach/g)?.length, 3);
    assert.match(coaches.body, /<a href="\/c\/lec\/cards\?show=coaches" aria-current="page"/);
  });

  test('three copies: the card offers a tier-up, the confirmation says what changes, and the POST raises it once', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const playerId = seed.player('Charlie', 'Jungle');
    await addCardCopies(testDb.sql, scope(userId), [{ card: playerCard(playerId), tier: 'green', count: 3 }]);
    const path = `/c/lec/cards/tier-up/player/${playerId}`;

    const list = await browser.get('/c/lec/cards');
    assert.match(tierSection(list.body, 'green'), new RegExp(`<a class="button[^"]*" href="${path}"`));
    assert.ok(textOf(list.body).includes(say('cards.canTierUp', { count: '1' })));

    const confirm = await browser.get(path);
    assert.equal(confirm.statusCode, 200);
    assert.match(confirm.body, new RegExp(`<form method="post" action="${path}"`));
    const text = textOf(confirm.body);
    assert.ok(text.includes(say('tierUp.have', { count: '3', name: 'Charlie Jungle', tier: say('tier.2') })), text);
    assert.ok(text.includes(say('tierUp.fromTo', { from: '1', to: '2' })), 'item slots from 1 to 2');
    assert.ok(text.includes(say('tierUp.fromTo', { from: '3', to: '5' })), 'lineup cost from 3 to 5');
    assert.ok(text.includes(say('tierUp.undo')), text);
    assert.ok(text.includes(say('tierUp.confirm', { tier: say('tier.3') })), text);

    const raised = await browser.post(path, {});
    assert.equal(raised.statusCode, 303);
    assert.equal(raised.headers.location, `/c/lec/cards?up=player-${playerId}`);
    assert.deepEqual(await getCardTiers(testDb.sql, scope(userId), [playerCard(playerId)]), ['blue']);
    const done = await browser.get(String(raised.headers.location));
    assert.ok(textOf(done.body).includes(say('tierUp.done', { name: 'Charlie Jungle', tier: say('tier.3') })), textOf(done.body));
    assert.ok(textOf(tierSection(done.body, 'blue')).includes('Charlie Jungle'));

    // A second POST has nothing to spend: it is refused and changes nothing.
    const refused = await browser.post(path, {});
    assert.equal(refused.statusCode, 409);
    assert.ok(
      textOf(refused.body).includes(say('tierUp.error.NOT_ENOUGH_COPIES', { needed: '3', tier: say('tier.3'), count: '1' })),
      textOf(refused.body),
    );
    const rows = await testDb.sql<{ tier: string; copies: number }[]>`
      select tier, copies from collection_cards where user_id = ${userId} and player_id = ${playerId} order by tier`;
    assert.deepEqual(rows.map((row) => [row.tier, row.copies]), [['blue', 1], ['green', 0]]);
  });

  test('the call to action filters to the cards that can be raised; copies sit on the card and a raised card is marked', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const playerId = seed.player('Charlie', 'Jungle');
    await addCardCopies(testDb.sql, scope(userId), [
      { card: playerCard(playerId), tier: 'green', count: 3 },
      { card: playerCard(seed.player('Bravo', 'Top')), tier: 'green' },
    ]);
    const all = (await browser.get('/c/lec/cards')).body;
    assert.match(all, /<a class="vault-cta button button-primary" href="\/c\/lec\/cards\?raise=1">/);
    // The ribbon carries the count of a card ready to rise; the others show how far they are.
    assert.match(tierSection(all, 'green'), /<em aria-hidden="true">&times;3<\/em>/);
    assert.match(tierSection(all, 'green'), /<b>1\/3<\/b>/);
    assert.doesNotMatch(all, /is-new/);

    const ready = (await browser.get('/c/lec/cards?raise=1')).body;
    assert.ok(textOf(ready).includes('Charlie Jungle') && !textOf(ready).includes('Bravo Top'), textOf(ready));
    assert.match(ready, /<a class="vault-cta button" href="\/c\/lec\/cards">/);

    const none = (await browser.get('/c/lec/cards?role=Mid&raise=1')).body;
    assert.ok(textOf(none).includes(say('cards.none')) && textOf(none).includes(say('cards.showAll')), textOf(none));

    const raised = await browser.post(`/c/lec/cards/tier-up/player/${playerId}`, {});
    const done = (await browser.get(String(raised.headers.location))).body;
    assert.equal(done.match(/<li class="vault-card[^"]* is-new"[^>]*>/g)?.length, 1);
    assert.ok(textOf(tierSection(done, 'blue')).includes(say('cards.new')), textOf(done));
  });

  test('a card face carries one stat; spare copies are a detail that hover and keyboard focus reveal', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await addCardCopies(testDb.sql, scope(userId), [
      { card: playerCard(seed.player('Charlie', 'Jungle')), tier: 'green', count: 3 },
      { card: playerCard(seed.player('Bravo', 'Top')), tier: 'blue' },
      { card: playerCard(seed.player('Bravo', 'Top')), tier: 'green' },
    ]);
    const body = (await browser.get('/c/lec/cards')).body;
    const cells = body.match(/<li class="vault-card[\s\S]*?<\/li>/g) ?? [];
    const cell = (name: string) => cells.find((html) => textOf(html).includes(name)) ?? assert.fail(name);
    const detail = (html: string) => textOf(/<span class="vault-detail">([\s\S]*?)<\/span>\s*(?=<span class="vault-copies|<span class="vault-new|<a |<\/li>)/.exec(html)?.[1] ?? '');

    const ready = cell('Charlie Jungle');
    assert.match(ready, /class="button-raise"/);
    assert.doesNotMatch(ready, /vault-copies|vault-spare|tabindex/);

    const spare = cell('Bravo Top');
    assert.match(spare, /^<li class="vault-card[^"]*" tabindex="0">/);
    assert.match(spare, /class="vault-copies"/);
    assert.doesNotMatch(spare, /vault-spare/);
    const list = say('cards.spareEntry', { count: '1', tier: say('tier.2') });
    assert.ok(detail(spare).includes(say('cards.spare', { list })), detail(spare));

    const base = cell('Alpha Top');
    assert.doesNotMatch(base, /vault-copies|tabindex/);
    assert.ok(detail(base).includes(say('cards.base')), detail(base));
  });

  test('each tier header says its share of your cards; a long shelf leads with its most collected card and fills its rows', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const blueOnes: [...Parameters<typeof seed.player>, number][] = [
      ['Alpha', 'Top', 1], ['Alpha', 'Mid', 1], ['Bravo', 'Top', 1], ['Charlie', 'Jungle', 2], ['Delta', 'Bot', 1],
      ['Delta', 'Top', 1], ['Charlie', 'Mid', 1], ['Bravo', 'Bot', 1],
    ];
    await addCardCopies(testDb.sql, scope(userId), [
      ...blueOnes.map(([team, role, count]) => ({ card: playerCard(seed.player(team, role)), tier: 'blue' as const, count })),
      { card: playerCard(seed.player('Bravo', 'Mid')), tier: 'green', count: 3 },
    ]);
    const body = (await browser.get('/c/lec/cards')).body;
    const blue = tierSection(body, 'blue');
    const green = tierSection(body, 'green');
    const heading = (html: string) => textOf(/<h2[\s\S]*?<\/h2>/.exec(html)?.[0] ?? '');
    assert.ok(heading(blue).includes(`8 ${say('cards.share', { total: '20' })}`), heading(blue));
    assert.ok(heading(green).includes(`1 ${say('cards.share', { total: '20' })}`), heading(green));

    // Cost is told once, by the shelf, because the shelf hides the stone of its cards.
    assert.ok(heading(blue).includes(`${say('card.cost')} 5`), heading(blue));
    // Every card still tells a screen reader its name, team and role.
    const hero = /<li class="vault-card[\s\S]*?<\/li>/.exec(blue)?.[0] ?? '';
    assert.ok(['Charlie Jungle', 'Charlie', say('slot.Jungle')].every((word) => textOf(hero).includes(word)), textOf(hero));
    // Hero (two columns by two rows) and 7 cards leave 5 of 16 cells: a bay fills them. The green copies can become blue.
    assert.match(blue, /<li class="vault-bay span-5/);
    assert.doesNotMatch(green, /vault-bay/);
    // The bay is the next card, ghosted: its count on one line and the action in words.
    const bay = /<li class="vault-bay[\s\S]*?<\/li>/.exec(blue)?.[0] ?? '';
    assert.match(bay, /<a href="\/c\/lec\/cards\?raise=1">/);
    // It previews the actual card that can arrive, at the tier of this shelf.
    assert.match(bay, /<span class="bay-preview" aria-hidden="true">\s*<span class="card t3[ "]/);
    assert.ok(bay.includes('Bravo Mid'), bay);
    // The tile counts its tier against the total of the title band's button.
    assert.ok(textOf(bay).includes(`1 ${say('cards.bayReady', { total: '1' })}`), textOf(bay));
    assert.ok(textOf(bay).includes(say('cards.bayTo', { tier: say('tier.3') })), textOf(bay));
    assert.match(bay, new RegExp(`<span class="bay-act">[\\s\\S]*?${say('cards.bayAction')}</span>`));
    // The hero's copies badge is the one callout of the shelf, and it says what the number counts.
    assert.equal(blue.match(/class="vault-copies is-callout"/g)?.length, 1);
    assert.ok(textOf(hero).includes(`2/3 ${say('cards.calloutNext', { tier: say('tier.4') })}`), textOf(hero));
    assert.equal(hero.match(/class="vault-copies/g)?.length, 1);
    // The tier's share is drawn as one engraved meter.
    assert.match(blue, /<span class="vault-meter" aria-hidden="true"><svg class="vault-progress"/);

    // Eight cards or more: the most collected one leads as the hero. Fewer: no hero.
    assert.match(body, /<section class="vault-tier t3 has-hero" id="tier-blue"/);
    assert.match(blue, /<li class="vault-card[^"]* is-featured/);
    assert.ok(blue.indexOf('Charlie Jungle') < blue.indexOf('Alpha Mid'));
    assert.ok(textOf(blue).includes(say('cards.featured')), textOf(blue));
    assert.doesNotMatch(green, /is-featured/);
    // A shelf of base cards has a hero too, without the claim of having copies.
    assert.match(tierSection(body, 'gray'), /is-featured/);
    assert.ok(!textOf(tierSection(body, 'gray')).includes(say('cards.featured')));
    // Two copies or more get the foil finish.
    assert.equal(blue.match(/<li class="vault-card[^"]* is-foil/g)?.length, 1);
    assert.equal(green.match(/<li class="vault-card[^"]* is-foil/g)?.length, 1);
    // The action sits in the shell's title band as its one primary button, and nothing opts the page out of the band.
    assert.match(body, /<div class="title-aside[^"]*">/);
    assert.doesNotMatch(body, /class="vault"|own-title/);
    assert.match(body, /<ul class="segmented"/);

    const mid = (await browser.get('/c/lec/cards?role=Mid')).body;
    assert.ok(textOf(mid).includes(say('cards.shareRole', { total: '4', role: say('slot.Mid') })), textOf(mid));
  });

  test('tier-up needs a CSRF token and a membership, and an unknown card is a 404', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const playerId = seed.player('Delta', 'Bot');
    await addCardCopies(testDb.sql, scope(userId), [{ card: playerCard(playerId), tier: 'green', count: 3 }]);
    const path = `/c/lec/cards/tier-up/player/${playerId}`;
    assert.equal((await browser.post(path, {}, { csrf: false })).statusCode, 403);
    assert.deepEqual(await getCardTiers(testDb.sql, scope(userId), [playerCard(playerId)]), ['green']);

    const outsider = await visitor();
    const res = await outsider.browser.post(path, {});
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/competitions');
    const [{ n }] = await testDb.sql<{ n: number }[]>`select count(*)::int as n from collection_cards where user_id = ${outsider.userId}`;
    assert.equal(n, 0);

    for (const url of ['/c/lec/cards/tier-up/player/99999999', '/c/lec/cards/tier-up/dragon/1', '/c/lec/cards/tier-up/player/abc']) {
      assert.equal((await browser.get(url)).statusCode, 404, url);
      assert.equal((await browser.post(url, {})).statusCode, 404, url);
    }
  });
});

describe('inventory', () => {
  test('lists each item with its tier, role, goal in words, expiry and status, and the 15-item meter', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await give(userId, [def['Top:green'] ?? 0, def['any:blue'] ?? 0, def['coach:gold'] ?? 0]);
    const res = await browser.get('/c/lec/cards?show=items');
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /<a href="\/c\/lec\/cards\?show=items" aria-current="page"/);
    const text = textOf(res.body);
    for (const tier of ['tier.2', 'tier.3', 'tier.5'] as const) assert.ok(text.includes(say('item.tier', { tier: say(tier) })), tier);
    assert.match(res.body, /<span class="item t2/);
    assert.match(res.body, /<span class="item t5/);
    assert.ok(text.includes(say('slot.Top')) && text.includes(say('item.anyRole')) && text.includes(say('slot.Coach')), text);
    // Top kills >= 2 (green, +3), any-role deaths <= 3 (blue, +5), coach dragons >= 4 (gold, +25).
    assert.ok(text.includes(say('item.goal.atLeast', { bonus: '3', stat: say('item.stat.player.kills'), value: '2' })), text);
    assert.ok(text.includes(say('item.goal.atMost', { bonus: '5', stat: say('item.stat.player.deaths'), value: '3' })), text);
    assert.ok(text.includes(say('item.goal.atLeast', { bonus: '25', stat: say('item.stat.coach.dragons'), value: '4' })), text);
    assert.ok(text.includes(say('item.status.available')), text);
    assert.match(res.body, /<time datetime="2027-03-01T00:00:00\.000Z" data-local>/);
    assert.ok(text.includes(`${say('inventory.count')} 3 / 15`), text);
    assert.ok(text.includes(say('inventory.rule', { cap: '15' })), text);
  });

  test('items of a locked week are settled before listing: an equipped item is no longer shown as equipped', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await addCardCopies(testDb.sql, scope(userId), [{ card: playerCard(seed.player('Alpha', 'Top')), tier: 'green' }]);
    await saveWeek1(userId);
    const [itemId = 0] = await give(userId, [def['Top:green'] ?? 0]);
    const equipped = await equipItem(testDb.sql, userId, 'lec', seed.week1, 'Top', itemId, clock.now);
    assert.equal(equipped.ok, true, JSON.stringify(equipped));
    assert.ok(textOf((await browser.get('/c/lec/cards?show=items')).body).includes(say('item.status.equipped')));

    clock.now = WEEK1_LOCKED;
    const after = textOf((await browser.get('/c/lec/cards?show=items')).body);
    assert.ok(!after.includes(say('item.status.equipped')), after);
    assert.ok(after.includes(`${say('inventory.count')} 0 / 15`), after);
    assert.equal(await statusOf(userId, itemId), 'consumed');
  });
});

describe('lineup: equip panel and cost meter', () => {
  /** A member with a blue Top, a green Mid and a green coach in a saved week-1 lineup (cost 5+2+3+2+2+3 = 17). */
  async function withLineup() {
    clock.now = DAY1;
    const user = await member();
    await addCardCopies(testDb.sql, scope(user.userId), [
      { card: playerCard(seed.player('Alpha', 'Top')), tier: 'blue' },
      { card: playerCard(seed.player('Alpha', 'Mid')), tier: 'green' },
      { card: coachCard(seed.team.Delta), tier: 'green' },
    ]);
    await saveWeek1(user.userId);
    return user;
  }

  test('each slot shows its card tier and item slots, and the meter shows the cost against the cap of 48', async () => {
    const { browser } = await withLineup();
    const res = await browser.get('/c/lec/lineup');
    assert.equal(res.statusCode, 200);
    const text = textOf(res.body);
    assert.ok(text.includes(`${say('meter.cost')} 17 / 48`), text);
    assert.ok(text.includes(say('meter.left', { count: '31' })), text);
    const top = textOf(elementById(res.body, 'items-Top') ?? '');
    assert.ok(top.includes(say('equip.slotsUsed', { tier: say('tier.3'), used: '0', total: '2' })), top);
    const mid = textOf(elementById(res.body, 'items-Mid') ?? '');
    assert.ok(mid.includes(say('equip.slotsUsed', { tier: say('tier.2'), used: '0', total: '1' })), mid);
    const jungle = textOf(elementById(res.body, 'items-Jungle') ?? '');
    assert.ok(jungle.includes(say('equip.grayCard')), jungle);
    // The board cards carry the collection's tiers, not gray.
    assert.match(res.body, /id="pick-Top-\d+"[^>]*checked[^>]*>\s*<label class="pick-face t3/);
    assert.ok(text.includes(say('equip.rule')), text);
  });

  test('the item picker of a slot only offers items that fit it: role items on their role, coach items on the coach (U5)', async () => {
    const { browser, userId } = await withLineup();
    const [topItem, anyItem, coachItem] = await give(userId, [def['Top:green'] ?? 0, def['any:green'] ?? 0, def['coach:green'] ?? 0]);
    const res = await browser.get('/c/lec/lineup');
    const values = (slot: string) => equipOptions(res.body, slot).map((option) => Number(option.value)).sort((a, b) => a - b);
    assert.deepEqual(values('Top'), [topItem, anyItem]);
    assert.deepEqual(values('Mid'), [anyItem]);
    assert.deepEqual(values('Coach'), [coachItem]);
    // Gray cards have no slots, so they offer nothing.
    assert.deepEqual(values('Jungle'), []);
    const option = equipOptions(res.body, 'Top').find((entry) => Number(entry.value) === topItem);
    assert.match(option?.html ?? '', /<span class="item t2/);
    assert.ok(option?.text.includes(say('item.goal.atLeast', { bonus: '3', stat: say('item.stat.player.kills'), value: '2' })), option?.text);
    assert.match(res.body, /<form[^>]*method="post"[^>]*action="\/c\/lec\/lineup\/equip"/);
  });

  test('equipping and removing an item go through POST forms, update the meter and say what happened', async () => {
    const { browser, userId } = await withLineup();
    const [itemId = 0] = await give(userId, [def['Top:green'] ?? 0]);

    const equipped = await browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(itemId) }));
    assert.equal(equipped.statusCode, 200);
    assert.equal(await statusOf(userId, itemId), 'equipped');
    const text = textOf(equipped.body);
    assert.ok(text.includes(say('equip.done')), text);
    assert.ok(text.includes(`${say('meter.cost')} 18 / 48`), text);
    const top = elementById(equipped.body, 'items-Top') ?? '';
    assert.ok(textOf(top).includes(say('equip.slotsUsed', { tier: say('tier.3'), used: '1', total: '2' })), textOf(top));
    assert.match(top, /<form[^>]*method="post"[^>]*action="\/c\/lec\/lineup\/unequip"/);
    assert.match(top, new RegExp(`<input type="hidden" name="itemId" value="${itemId}">`));
    assert.match(equipped.body, /<details class="equip-slot[^"]*" id="items-Top" open>/);

    // With htmx the same POST answers with the lineup fragment and the message for the live region.
    const removed = await browser.post('/c/lec/lineup/unequip', week1Form({ itemId: String(itemId) }), { headers: { 'hx-request': 'true' } });
    assert.equal(removed.statusCode, 200);
    assert.doesNotMatch(removed.body, /<html/);
    assert.match(removed.body, /hx-swap-oob="innerHTML:#lineup-status"/);
    assert.ok(textOf(removed.body).includes(say('equip.removed')), textOf(removed.body));
    assert.ok(textOf(removed.body).includes(`${say('meter.cost')} 17 / 48`));
    assert.equal(await statusOf(userId, itemId), 'available');
  });

  test('refused equips say why in words and change nothing', async () => {
    const { browser, userId } = await withLineup();
    const [topItem = 0, anyItem = 0] = await give(userId, [def['Top:green'] ?? 0, def['any:green'] ?? 0]);
    const lineupBefore = JSON.stringify(await getLineupForWeek(testDb.sql, userId, 'lec', seed.week1, clock.now));
    const refuse = async (form: Record<string, string>, message: string) => {
      const res = await browser.post('/c/lec/lineup/equip', week1Form(form));
      assert.equal(res.statusCode, 422, `${JSON.stringify(form)}: ${res.statusCode}`);
      const text = textOf(res.body);
      assert.ok(text.includes(say('equip.errorsHeading')), text);
      assert.ok(text.includes(message), `${message} in: ${text.slice(0, 600)}`);
      assert.match(res.body, /<div class="notice notice-error" role="alert" id="equip-errors"/);
    };
    await refuse({ slot: 'Mid', itemId: String(topItem) }, say('lineup.error.ITEM_ROLE_MISMATCH', { slot: say('slot.Mid') }));
    await refuse({ slot: 'Jungle', itemId: String(anyItem) }, say('lineup.error.TOO_MANY_ITEMS', { slot: say('slot.Jungle') }));
    await refuse({ slot: 'Top', itemId: '99999999' }, say('lineup.error.ITEM_NOT_FOUND'));
    assert.equal(await statusOf(userId, topItem), 'available');
    assert.equal(await statusOf(userId, anyItem), 'available');
    assert.equal(JSON.stringify(await getLineupForWeek(testDb.sql, userId, 'lec', seed.week1, clock.now)), lineupBefore);

    // A slot that is not a slot and a week that does not exist are not found.
    assert.equal((await browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Bench', itemId: String(topItem) }))).statusCode, 404);
    assert.equal(
      (await browser.post('/c/lec/lineup/equip', { tournamentId: '1', weekLabel: 'Week 99', slot: 'Top', itemId: String(topItem) })).statusCode,
      404,
    );
    const notEquipped = await browser.post('/c/lec/lineup/unequip', week1Form({ itemId: String(topItem) }));
    assert.equal(notEquipped.statusCode, 422);
    assert.ok(textOf(notEquipped.body).includes(say('lineup.error.ITEM_NOT_EQUIPPED')));
  });

  test('an equip that would pass the cost cap is refused with the cap in the message', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await saveWeek1(userId);
    // Every card turns gold after the save: 6 x 12 = 72 is over 48 as soon as the tiers are refreshed.
    const lineup = fullLineup();
    await addCardCopies(testDb.sql, scope(userId), [
      ...Object.values(lineup.slots).map((playerId) => ({ card: playerCard(playerId ?? 0), tier: 'gold' as const })),
      { card: coachCard(seed.team.Delta), tier: 'gold' as const },
    ]);
    const [itemId = 0] = await give(userId, [def['Top:green'] ?? 0]);
    const page = await browser.get('/c/lec/lineup');
    assert.ok(textOf(page.body).includes(say('equip.staleTier')), 'the page says the saved tiers are behind');
    const res = await browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(itemId) }));
    assert.equal(res.statusCode, 422);
    assert.ok(textOf(res.body).includes(say('lineup.error.OVER_COST_CAP', { cap: '48' })), textOf(res.body));
    assert.equal(await statusOf(userId, itemId), 'available');
  });

  test('a locked week is read-only: no equip or remove forms, the used items in words, and POSTs are refused', async () => {
    const { browser, userId } = await withLineup();
    const [usedItem = 0, spareItem = 0] = await give(userId, [def['Top:green'] ?? 0, def['any:green'] ?? 0]);
    assert.equal((await browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(usedItem) }))).statusCode, 200);

    clock.now = WEEK1_LOCKED;
    const res = await browser.get('/c/lec/lineup');
    assert.equal(res.statusCode, 200);
    assert.doesNotMatch(res.body, /lineup\/equip|lineup\/unequip|<input[^>]*type="radio"|<fieldset/);
    const text = textOf(res.body);
    assert.ok(text.includes(say('item.status.consumed')), text);
    assert.ok(text.includes(`${say('meter.cost')} 18 / 48`), text);
    assert.equal(await statusOf(userId, usedItem), 'consumed');

    const equip = await browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(spareItem) }));
    assert.equal(equip.statusCode, 409);
    assert.ok(textOf(equip.body).includes(say('lineup.error.LOCKED')));
    const remove = await browser.post('/c/lec/lineup/unequip', week1Form({ itemId: String(usedItem) }));
    assert.equal(remove.statusCode, 409);
    assert.equal(await statusOf(userId, spareItem), 'available');
    assert.equal(await statusOf(userId, usedItem), 'consumed');
  });

  test('equip and remove need a CSRF token and a membership', async () => {
    const { browser, userId } = await withLineup();
    const [itemId = 0] = await give(userId, [def['Top:green'] ?? 0]);
    assert.equal((await browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(itemId) }), { csrf: false })).statusCode, 403);
    assert.equal(await statusOf(userId, itemId), 'available');
    assert.equal((await browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(itemId) }))).statusCode, 200);
    assert.equal((await browser.post('/c/lec/lineup/unequip', week1Form({ itemId: String(itemId) }), { csrf: false })).statusCode, 403);
    assert.equal(await statusOf(userId, itemId), 'equipped');

    const outsider = await visitor();
    for (const [url, form] of [
      ['/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(itemId) })],
      ['/c/lec/lineup/unequip', week1Form({ itemId: String(itemId) })],
    ] as const) {
      const res = await outsider.browser.post(url, form);
      assert.equal(res.statusCode, 303, url);
      assert.equal(res.headers.location, '/competitions', url);
      const viaHtmx = await outsider.browser.post(url, form, { headers: { 'hx-request': 'true' } });
      assert.equal(viaHtmx.headers['hx-redirect'], '/competitions', url);
    }
    assert.equal(await statusOf(userId, itemId), 'equipped');
  });
});

describe('what was there before still works', () => {
  test('saving the lineup form keeps an item on its unchanged card and returns it when the card is replaced (U6)', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await addCardCopies(testDb.sql, scope(userId), [
      { card: playerCard(seed.player('Alpha', 'Top')), tier: 'green' },
      { card: playerCard(seed.player('Charlie', 'Top')), tier: 'green' },
    ]);
    await saveWeek1(userId);
    const [itemId = 0] = await give(userId, [def['Top:green'] ?? 0]);
    assert.equal((await browser.post('/c/lec/lineup/equip', week1Form({ slot: 'Top', itemId: String(itemId) }))).statusCode, 200);

    const lineup = fullLineup();
    const form = (top: number) =>
      week1Form({
        ...Object.fromEntries(Object.entries(lineup.slots).map(([role, id]) => [role, String(id)])),
        Top: String(top),
        coach: String(lineup.coachTeamId),
      });
    const same = await browser.post('/c/lec/lineup', form(seed.player('Alpha', 'Top')));
    assert.equal(same.statusCode, 200);
    assert.ok(textOf(same.body).includes(say('lineup.saved')));
    assert.equal(await statusOf(userId, itemId), 'equipped');
    assert.ok(textOf(elementById(same.body, 'items-Top') ?? '').includes(say('equip.slotsUsed', { tier: say('tier.2'), used: '1', total: '1' })));

    const replaced = await browser.post('/c/lec/lineup', form(seed.player('Charlie', 'Top')));
    assert.equal(replaced.statusCode, 200);
    assert.equal(await statusOf(userId, itemId), 'available');
    assert.deepEqual(equipOptions(replaced.body, 'Top').map((option) => Number(option.value)), [itemId]);
  });

  test('results and ranking still render for a member, now with the Cards and Packs tabs', async () => {
    clock.now = DAY1;
    const { browser, userId, name } = await member();
    await saveWeek1(userId);
    const results = await browser.get(`/c/lec/weeks/${seed.tournamentId}/${encodeURIComponent('Week 1')}`);
    assert.equal(results.statusCode, 200);
    assert.ok(textOf(results.body).includes(say('results.caption')));
    assert.match(tabs(results.body), /href="\/c\/lec\/packs"/);
    const ranking = await browser.get('/c/lec/ranking');
    assert.equal(ranking.statusCode, 200);
    assert.ok(textOf(ranking.body).includes(name));
    assert.match(tabs(ranking.body), /<a href="\/c\/lec\/ranking" aria-current="page"/);
  });

  test('the new POST routes share the mutation rate limit: 30 a minute per user, then 429 and nothing more', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    const token = await browser.csrfToken();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 31; attempt += 1) {
      statuses.push((await browser.post('/c/lec/packs/daily', {}, { csrf: token })).statusCode);
    }
    assert.equal(statuses.at(-1), 429, statuses.join());
    assert.ok(statuses.slice(0, 20).every((status) => status === 303), statuses.join());
    assert.equal((await packsOf(userId)).filter((pack) => pack.source === 'daily').length, 1);
  });
});

describe('strings and constraints', () => {
  test('every equip and lineup violation code has a message in English and Spanish', () => {
    const codes = [
      'EMPTY_SLOT', 'ITEM_NOT_FOUND', 'ITEM_NOT_AVAILABLE', 'ITEM_EXPIRED', 'ITEM_ROLE_MISMATCH', 'ITEM_NOT_EQUIPPED',
      'TOO_MANY_ITEMS', 'DUPLICATE_ITEM_ON_CARD', 'OVER_COST_CAP', 'NOT_IN_ROSTER',
    ];
    for (const code of codes) {
      const key = `lineup.error.${code}` as MessageKey;
      assert.ok(en[key]?.trim(), `en ${key}`);
      assert.ok(es[key]?.trim(), `es ${key}`);
      assert.notEqual(en[key], en['lineup.error.generic'], key);
    }
    for (const stat of ['kills', 'deaths', 'assists', 'cs', 'gold', 'vision_score', 'damage_to_champions']) {
      assert.ok(en[`item.stat.player.${stat}` as MessageKey] && es[`item.stat.player.${stat}` as MessageKey], stat);
    }
    for (const stat of ['kills', 'towers', 'dragons', 'barons', 'rift_heralds', 'inhibitors', 'void_grubs']) {
      assert.ok(en[`item.stat.coach.${stat}` as MessageKey] && es[`item.stat.coach.${stat}` as MessageKey], stat);
    }
  });

  test('the new pages keep the page rules: one h1, landmarks, no inline style or script, Spanish, and a small weight', async () => {
    clock.now = DAY1;
    const { browser, userId } = await withEverything();
    const [welcome] = await packsOf(userId);
    const pages: [string, string][] = [];
    for (const url of [
      '/c/lec/cards', '/c/lec/cards?show=coaches', '/c/lec/cards?show=items', '/c/lec/packs', `/c/lec/packs/${welcome?.id}`,
      `/c/lec/packs/${welcome?.id}?reveal=1`, `/c/lec/cards/tier-up/player/${seed.player('Alpha', 'Top')}`, '/c/lec/lineup',
      '/c/lec/packs?lang=es', '/c/lec/cards?show=items&lang=es', '/c/lec/lineup?lang=es',
    ]) {
      const res = await browser.get(url);
      assert.equal(res.statusCode, 200, url);
      pages.push([url, res.body]);
    }
    for (const [url, html] of pages) {
      assert.equal(html.match(/<h1[ >]/g)?.length, 1, `${url}: one h1`);
      for (const landmark of ['<header', '<main id="main"', '<footer', '<nav class="tabs"']) assert.ok(html.includes(landmark), `${url}: ${landmark}`);
      assert.doesNotMatch(html, /<style\b|\sstyle\s*=|\son[a-z]+\s*=|javascript:/i, url);
      assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/i, url);
      for (const img of html.match(/<img\b[^>]*>/g) ?? []) assert.match(img, /\balt="[^"]*"[^>]*\bwidth="\d+"[^>]*\bheight="\d+"/, url);
      assert.doesNotMatch(html, /\{[a-z]+\}/i, `${url}: an unfilled placeholder`);
      assert.ok(gzipSync(html).length < 14_000, `${url}: ${gzipSync(html).length} bytes gzipped`);
    }
    const spanish = textOf(pages.find(([url]) => url === '/c/lec/packs?lang=es')?.[1] ?? '');
    assert.ok(spanish.includes(say('packs.unopened', {}, es)) && spanish.includes(say('daily.heading', {}, es)), spanish);
    assert.ok(textOf(pages.at(-1)?.[1] ?? '').includes(say('equip.rule', {}, es)));
    // Nothing on these pages offers a purchase or a trade.
    for (const [url, html] of pages) assert.doesNotMatch(textOf(html), /\b(buy now|purchase|price|shop|store|comprar ahora|tienda|precio)\b/i, url);
  });

  /** A member with tiers, items, an equipped item and an opened welcome pack. */
  async function withEverything() {
    const user = await member();
    await addCardCopies(testDb.sql, scope(user.userId), [
      { card: playerCard(seed.player('Alpha', 'Top')), tier: 'green', count: 3 },
      { card: coachCard(seed.team.Delta), tier: 'blue' },
    ]);
    await saveWeek1(user.userId);
    const [itemId = 0] = await give(user.userId, [def['Top:green'] ?? 0, def['any:purple'] ?? 0, def['coach:gold'] ?? 0]);
    assert.equal((await equipItem(testDb.sql, user.userId, 'lec', seed.week1, 'Top', itemId, clock.now)).ok, true);
    const [welcome] = await packsOf(user.userId);
    assert.equal((await user.browser.post(`/c/lec/packs/${welcome?.id}/open`, { reveal: '0' })).statusCode, 303);
    return user;
  }
});

// Last on purpose: it moves the clock past week 1's final time, after which that week's packs are granted for good.
describe('weekly packs wiring (A2, U9)', () => {
  test('once a week is final, loading a competition page grants its packs once and the packs page says why', async () => {
    clock.now = DAY1;
    const { browser, userId } = await member();
    await saveWeek1(userId);
    const idle = await member();

    clock.now = WEEK1_FINAL;
    assert.equal((await browser.get('/c/lec/ranking')).statusCode, 200);
    const sources = async (id: number) => (await packsOf(id)).map((pack) => pack.source).sort();
    const mine = await sources(userId);
    assert.ok(mine.includes('weekly'), mine.join());
    assert.equal(mine.filter((source) => source === 'weekly').length, 1);
    // No lineup that week: no weekly pack (U9 counts members with a lineup).
    assert.deepEqual(await sources(idle.userId), ['welcome']);

    const page = await browser.get('/c/lec/packs');
    const text = textOf(page.body);
    assert.ok(text.includes(say('packs.source.weekly')), text);
    assert.ok(text.includes(say('packs.reason.weekly', { week: 'Week 1' })), text);

    for (const url of ['/c/lec/lineup', '/c/lec/packs', '/c/lec/ranking']) await browser.get(url);
    await idle.browser.get('/c/lec/lineup');
    assert.deepEqual(await sources(userId), mine);
    const [{ n }] = await testDb.sql<{ n: number }[]>`select count(*)::int as n from weekly_pack_grants`;
    assert.equal(n, 1);
  });
});
