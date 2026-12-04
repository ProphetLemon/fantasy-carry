/**
 * Data export (odd/tasks/m4-public-beta.md S3; NFR-PRIV-4): `GET /account/export.json` downloads everything the
 * signed-in user owns as JSON, linked from the Account page, and never anything of another user.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { addCardCopies } from '../../src/collection/index.ts';
import { addInventoryItems, listInventory, listItemDefinitions } from '../../src/items/index.ts';
import { equipItem, saveLineup } from '../../src/lineups/index.ts';
import { openPack } from '../../src/packs/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { WEEK1_LOCK } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { seedPacks } from '../packs/helpers.ts';
import { Browser, signIn, startApp } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

const DAY1 = new Date('2027-01-10T12:00:00Z');
const ITEMS_EXPIRE = new Date('2027-03-01T00:00:00Z');
/** Past week 1's lock and its final moment: reading must not materialize carry-overs or grants. */
const WEEK1_FINAL = new Date(WEEK1_LOCK.getTime() + 50 * 3_600_000);

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: DAY1 };

interface Person {
  browser: Browser;
  userId: number;
  name: string;
  subject: string;
  avatar: string;
}

async function person(name: string, options: { join?: boolean } = {}): Promise<Person> {
  const browser = await signIn(app, name);
  const [user] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name} order by id desc limit 1`;
  assert.ok(user, `user ${name}`);
  const avatar = `https://cdn.discordapp.com/avatars/${name}.png`;
  await testDb.sql`update users set avatar_url = ${avatar} where id = ${user.id}`;
  const [identity] = await testDb.sql<{ subject: string }[]>`select subject from user_identities where user_id = ${user.id}`;
  if (options.join !== false) assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  return { browser, userId: user.id, name, subject: identity?.subject ?? assert.fail('no identity'), avatar };
}

const scope = (userId: number) => ({ userId, competitionSlug: 'lec' });

/** Sets a recognizable scene for one user: cards, items, a lineup with an equipped item, an opened welcome pack. */
async function furnish(user: Person, tag: string): Promise<void> {
  const defs = await listItemDefinitions(testDb.sql, { competitionSlug: 'lec' });
  const killsGreen = defs.find((d) => d.target === 'player' && d.role === 'Top' && d.tier === 'green');
  assert.ok(killsGreen);
  const [pack] = await testDb.sql<{ id: number }[]>`select id from packs where user_id = ${user.userId} and source = 'welcome'`;
  assert.ok(pack, 'the welcome pack was granted on joining');
  assert.equal((await openPack(testDb.sql, { ...scope(user.userId), packId: pack.id, now: clock.now })).ok, true);
  await addCardCopies(testDb.sql, scope(user.userId), [
    // Gold: no pack grants it, so the card's tier is the same whatever the welcome pack drew.
    { card: { kind: 'player', playerId: seed.player('Alpha', 'Top') }, tier: 'gold' },
    { card: { kind: 'coach', teamId: seed.team.Delta }, tier: 'blue' },
  ]);
  const added = await addInventoryItems(testDb.sql, { ...scope(user.userId), now: clock.now }, [
    { definitionId: killsGreen.id, source: 'weekly', expiresAt: ITEMS_EXPIRE },
    { definitionId: killsGreen.id, source: 'extra', expiresAt: ITEMS_EXPIRE },
  ]);
  const saved = await saveLineup(
    testDb.sql,
    user.userId,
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
  const equipped = await equipItem(testDb.sql, user.userId, 'lec', seed.week1, 'Top', added.added[0]!.id, clock.now);
  assert.equal(equipped.ok, true, `${tag}: ${JSON.stringify(equipped)}`);
}

let alice: Person;
let bob: Person;
let loner: Person;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedPacks(testDb.sql);
  // Alice downloads many times below: the export limit has its own test.
  app = await startApp(testDb.sql, clock, {}, { rateLimits: { dataExport: { max: 1_000_000, timeWindow: 60_000 } } });
  alice = await person('Export Alice');
  bob = await person('Zzyzx Rival');
  loner = await person('Export Loner', { join: false });
  await furnish(alice, 'alice');
  await furnish(bob, 'bob');
});

after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

async function download(browser: Browser) {
  return browser.get('/account/export.json');
}

describe('GET /account/export.json (S3)', () => {
  test('a signed-out request is sent to the landing page and exports nothing', async () => {
    const res = await app.inject({ method: 'GET', url: '/account/export.json' });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/');
    assert.equal(res.body, '');
    assert.doesNotMatch(String(res.headers['content-disposition'] ?? ''), /attachment/);
  });

  test('an invalid session cookie is treated as signed out', async () => {
    const res = await app.inject({ method: 'GET', url: '/account/export.json', headers: { cookie: 'fc_session=nope' } });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/');
  });

  test('is a JSON attachment named fantasy-carry-data.json that is never cached', async () => {
    const res = await download(alice.browser);
    assert.equal(res.statusCode, 200, res.body);
    assert.match(String(res.headers['content-type']), /^application\/json/);
    assert.equal(res.headers['content-disposition'], 'attachment; filename="fantasy-carry-data.json"');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.doesNotThrow(() => JSON.parse(res.body));
  });

  test('has the profile: internal id, display name, avatar and every linked identity (provider and subject)', async () => {
    await testDb.sql`insert into user_identities (provider, subject, user_id) values ('google', 'g-second-for-export', ${alice.userId})`;
    try {
      const data = (await download(alice.browser)).json();
      assert.equal(data.format, 'fantasy-carry-export');
      assert.equal(data.version, 1);
      assert.equal(data.exportedAt, clock.now.toISOString());
      assert.equal(data.profile.id, alice.userId);
      assert.equal(data.profile.displayName, alice.name);
      assert.equal(data.profile.avatarUrl, alice.avatar);
      assert.ok(Number.isFinite(Date.parse(data.profile.createdAt)));
      const identities = (data.profile.identities as { provider: string; subject: string }[])
        .map((identity) => `${identity.provider}:${identity.subject}`)
        .sort();
      assert.deepEqual(identities, [`discord:${alice.subject}`, 'google:g-second-for-export'].sort());
    } finally {
      await testDb.sql`delete from user_identities where subject = 'g-second-for-export'`;
    }
  });

  test('has the membership, collection, items, packs and lineups of each competition the user joined', async () => {
    const data = (await download(alice.browser)).json();
    assert.deepEqual(
      data.competitions.map((c: { slug: string }) => c.slug),
      ['lec'],
      'only the competitions the user joined',
    );
    const lec = data.competitions[0];
    assert.equal(lec.name, 'LEC');
    assert.ok(Number.isFinite(Date.parse(lec.joinedAt)));

    // Collection: the received copies with their stable card identity (player page / team name), tiers and copies.
    const top = lec.collection.find((entry: { card: { leaguepediaPage?: string } }) => entry.card.leaguepediaPage === 'Alpha Top');
    assert.ok(top, JSON.stringify(lec.collection));
    assert.equal(top.card.kind, 'player');
    assert.equal(top.card.name, 'Alpha Top');
    assert.equal(top.copies.gold, 1);
    assert.equal(top.tier, 'gold');
    const coach = lec.collection.find((entry: { card: { kind: string; name?: string } }) => entry.card.kind === 'coach' && entry.card.name === 'Delta');
    assert.ok(coach);
    assert.equal(coach.copies.blue, 1);
    assert.equal(coach.tier, 'blue');

    // Items: every status, with the goal it was calibrated on.
    assert.equal(lec.items.length, (await listInventory(testDb.sql, { ...scope(alice.userId), statuses: ['available', 'equipped', 'consumed', 'discarded', 'expired', 'refunded'] })).length);
    const equipped = lec.items.find((item: { status: string }) => item.status === 'equipped');
    assert.ok(equipped, JSON.stringify(lec.items));
    assert.equal(equipped.source, 'weekly');
    assert.equal(equipped.expiresAt, ITEMS_EXPIRE.toISOString());
    assert.deepEqual(
      Object.keys(equipped.definition).sort(),
      ['id', 'key', 'op', 'role', 'season', 'stat', 'target', 'threshold', 'tier'].sort(),
    );
    assert.ok(lec.items.some((item: { status: string; source: string }) => item.status === 'available' && item.source === 'extra'));

    // Packs: the opened welcome pack with its contents.
    const welcome = lec.packs.find((pack: { source: string }) => pack.source === 'welcome');
    assert.ok(welcome);
    assert.equal(welcome.period, 'welcome');
    assert.ok(Number.isFinite(Date.parse(welcome.openedAt)));
    assert.ok(welcome.contents.cards.length >= 4);
    assert.ok(!('seed' in welcome), 'the random seed is not exported');
  });

  test('has the lineup of the week with slot tiers and equipped items, and its score', async () => {
    const data = (await download(alice.browser)).json();
    const [lineup, ...others] = data.competitions[0].lineups;
    assert.equal(others.length, 0);
    assert.equal(lineup.tournamentId, seed.tournamentId);
    assert.equal(lineup.tournament, 'LEC 2027 Winter');
    assert.equal(lineup.weekLabel, 'Week 1');
    assert.ok(Number.isFinite(Date.parse(lineup.savedAt)));
    assert.equal(lineup.slots.Top.card.leaguepediaPage, 'Alpha Top');
    assert.equal(lineup.slots.Top.tier, 'gold', 'the tier frozen with the lineup');
    assert.equal(lineup.slots.Top.items.length, 1);
    assert.equal(lineup.slots.Top.items[0].tier, 'green');
    assert.equal(lineup.slots.Coach.card.name, 'Delta');
    assert.equal(lineup.slots.Coach.tier, 'blue');
    // Week 1 has stats for Alpha and Bravo: the score is the user's own, per slot and in total.
    assert.equal(typeof lineup.score.total, 'number');
    assert.equal(typeof lineup.score.provisional, 'boolean');
    assert.equal(lineup.score.slots.Top.points > 0, true);
    const sum = Object.values(lineup.score.slots as Record<string, { points: number }>).reduce((total, slot) => total + slot.points, 0);
    assert.ok(Math.abs(sum - lineup.score.total) < 1e-9);
  });

  test('is empty but well-formed for a user without competitions', async () => {
    const data = (await download(loner.browser)).json();
    assert.equal(data.profile.id, loner.userId);
    assert.deepEqual(data.competitions, []);
  });

  test('contains nothing of another user seeded in the same competition', async () => {
    const res = await download(alice.browser);
    const data = res.json();
    // Not their name, their provider id, their avatar or their user id anywhere in the file.
    for (const secret of [bob.name, bob.subject, bob.avatar]) {
      assert.ok(!res.body.includes(secret), `the file does not contain ${secret}`);
    }
    const userIds = new Set<unknown>();
    (function walk(value: unknown): void {
      if (Array.isArray(value)) return value.forEach(walk);
      if (value === null || typeof value !== 'object') return;
      for (const [key, inner] of Object.entries(value)) {
        if (/^user/i.test(key) || key === 'owner') userIds.add(inner);
        walk(inner);
      }
    })(data);
    assert.ok(!userIds.has(bob.userId), 'no user id of the other user');
    for (const id of userIds) assert.equal(id, alice.userId, 'every user reference is the requester');
    assert.equal(data.profile.id, alice.userId);

    // Bob's own export is his, and does not mention Alice.
    const bobs = await download(bob.browser);
    assert.equal(bobs.json().profile.displayName, bob.name);
    assert.ok(!bobs.body.includes(alice.name) && !bobs.body.includes(alice.subject) && !bobs.body.includes(alice.avatar));
    // Their items and packs are distinct rows.
    const ids = (body: { competitions: { items: { id: number }[]; packs: { id: number }[] }[] }, key: 'items' | 'packs') =>
      new Set(body.competitions.flatMap((c) => c[key].map((row) => row.id)));
    for (const key of ['items', 'packs'] as const) {
      const mine = ids(data, key);
      const theirs = ids(bobs.json(), key);
      assert.ok(mine.size > 0 && theirs.size > 0);
      assert.equal([...mine].filter((id) => theirs.has(id)).length, 0, `${key} are not shared`);
    }
  });

  test('reading it does not change anything (no carry-over, no grants)', async () => {
    const count = async () => {
      const [row] = await testDb.sql<{ n: number }[]>`
        select (select count(*) from lineups) + (select count(*) from packs) + (select count(*) from inventory_items)
             + (select count(*) from collection_cards) + (select count(*) from sessions) as n`;
      return Number(row?.n);
    };
    const before = await count();
    clock.now = WEEK1_FINAL;
    try {
      assert.equal((await download(alice.browser)).statusCode, 200);
    } finally {
      clock.now = DAY1;
    }
    assert.equal(await count(), before);
  });
});

describe('export link and rate limit (S3)', () => {
  test('the Account page links to the download in both languages', async () => {
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const res = await alice.browser.get(`/account?lang=${lang}`);
      assert.equal(res.statusCode, 200);
      assert.match(res.body, /<a [^>]*href="\/account\/export\.json"[^>]*>/);
      assert.ok(res.body.includes(catalog['account.exportButton']), lang);
      assert.ok(res.body.includes('href="/privacy"'), 'and to the privacy policy');
    }
  });

  test('the export has its own per-user limit; other users and other routes are not affected', async () => {
    const limited = await startApp(testDb.sql, clock, {}, { rateLimits: { dataExport: { max: 2, timeWindow: 60_000 } } });
    try {
      const first = await signIn(limited, 'Export Limited One');
      const second = await signIn(limited, 'Export Limited Two');
      assert.equal((await first.get('/account/export.json')).statusCode, 200);
      assert.equal((await first.get('/account/export.json')).statusCode, 200);
      const over = await first.get('/account/export.json', { accept: 'text/html' });
      assert.equal(over.statusCode, 429);
      assert.ok(Number(over.headers['retry-after']) >= 1);
      assert.doesNotMatch(String(over.headers['content-disposition'] ?? ''), /attachment/);
      assert.equal((await first.get('/account')).statusCode, 200, 'the account page is not limited');
      assert.equal((await second.get('/account/export.json')).statusCode, 200, 'the limit is per user');
    } finally {
      await limited.close();
    }
  });
});
