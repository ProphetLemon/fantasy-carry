/**
 * Blocked competition (odd/tasks/competitions-blocked-lgc.md, S2/S4/S5/S8): LES is absent everywhere and
 * answers 404 (join and lineup), while LGC Rising is listed and joinable with an empty lineup page.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import { signIn, startApp } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

let testDb: TestDb;
let app: FastifyInstance;
const clock: Clock = { now: new Date('2027-01-19T12:00:00Z') };
let counter = 0;

async function user(): Promise<Browser> {
  return signIn(app, `fan-${counter++}`);
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  await seedLec(testDb.sql);
  app = await startApp(testDb.sql, clock, { competitionLogos: { enabled: false, withhold: new Set<string>() } });
});

after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

describe('blocked competition (S2, S5)', () => {
  test('the schema has blocked_at, les is blocked and lgc is not, with its Leaguepedia league (S5, S8)', async () => {
    const rows = await testDb.sql<{ slug: string; name: string; leaguepediaLeague: string; blockedAt: Date | null }[]>`
      select slug, name, leaguepedia_league as "leaguepediaLeague", blocked_at as "blockedAt"
      from competitions where slug in ('les', 'lgc') order by slug`;
    const les = rows.find((r) => r.slug === 'les');
    const lgc = rows.find((r) => r.slug === 'lgc');
    assert.ok(les, 'les row kept');
    assert.ok(les.blockedAt !== null, 'les blocked_at is set');
    assert.ok(lgc, 'lgc row exists');
    assert.equal(lgc.name, 'LGC Rising');
    assert.equal(lgc.leaguepediaLeague, 'League of Legends Game Changers');
    assert.equal(lgc.blockedAt, null, 'lgc is visible');
  });

  test('the competitions page lists LGC Rising and not LES; LEC still listed (S2, S4, S7)', async () => {
    const browser = await user();
    const res = await browser.get('/competitions');
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /LGC Rising/);
    assert.match(res.body, /href="\/c\/lgc\/lineup"|action="\/competitions\/lgc\/join"/);
    assert.match(res.body, /href="\/c\/lec\/lineup"|action="\/competitions\/lec\/join"/, 'LEC still listed (S7)');
    assert.doesNotMatch(res.body, /href="\/c\/les\/lineup"|action="\/competitions\/les\/join"/, 'no LES card');
    assert.doesNotMatch(res.body, /<h2>LES<\/h2>/, 'no LES card heading');
  });

  test('POST /competitions/les/join answers 404 and creates no membership (S2)', async () => {
    const browser = await user();
    const res = await browser.post('/competitions/les/join', {});
    assert.equal(res.statusCode, 404);
    const [{ n }] = await testDb.sql<{ n: number }[]>`
      select count(*)::int as n from competition_members m
      join competitions c on c.id = m.competition_id where c.slug = 'les'`;
    assert.equal(n, 0);
  });

  test('GET /c/les/lineup answers 404 (S2)', async () => {
    const browser = await user();
    const res = await browser.get('/c/les/lineup');
    assert.equal(res.statusCode, 404);
  });

  test('LGC can be joined (303) and its lineup page answers 200 with no current week (S4)', async () => {
    const browser = await user();
    const join = await browser.post('/competitions/lgc/join', {});
    assert.equal(join.statusCode, 303);
    const [{ n }] = await testDb.sql<{ n: number }[]>`
      select count(*)::int as n from competition_members m
      join competitions c on c.id = m.competition_id where c.slug = 'lgc'`;
    assert.equal(n, 1);
    const res = await browser.get('/c/lgc/lineup');
    assert.equal(res.statusCode, 200);
  });

  test('LEC still joins and opens its lineup (S7)', async () => {
    const browser = await user();
    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    assert.equal((await browser.get('/c/lec/lineup')).statusCode, 200);
  });
});
