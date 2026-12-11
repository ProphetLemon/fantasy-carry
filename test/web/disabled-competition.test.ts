/**
 * Disabled competition (odd/tasks/competitions-disabled.md, S2-S4, S7): LES and LGC Rising are listed but
 * disabled with their reason and answer 404 (join and lineup), while LEC stays joinable and playable.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import { signIn, startApp, textOf } from './pages/helpers.ts';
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

describe('disabled competition (S2, S4, S7)', () => {
  test('the schema has disabled_reason (les=rosters, lgc=season, lec=null) and no blocked_at column (S4, S7)', async () => {
    const rows = await testDb.sql<{ slug: string; name: string; leaguepediaLeague: string; disabledReason: string | null }[]>`
      select slug, name, leaguepedia_league as "leaguepediaLeague", disabled_reason as "disabledReason"
      from competitions where slug in ('lec', 'les', 'lgc') order by slug`;
    const bySlug = new Map(rows.map((r) => [r.slug, r]));
    assert.equal(bySlug.get('les')?.disabledReason, 'rosters', 'les disabled: rosters not confirmed');
    assert.equal(bySlug.get('lgc')?.disabledReason, 'season', 'lgc disabled: waiting for its new season');
    assert.equal(bySlug.get('lgc')?.name, 'LGC Rising');
    assert.equal(bySlug.get('lgc')?.leaguepediaLeague, 'League of Legends Game Changers');
    assert.equal(bySlug.get('lec')?.disabledReason, null, 'lec stays active');
    const [{ n }] = await testDb.sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = current_schema() and table_name = 'competitions' and column_name = 'blocked_at'`;
    assert.equal(n, 0, 'no blocked_at column');
    await assert.rejects(
      testDb.sql`update competitions set disabled_reason = 'bogus' where slug = 'lec'`,
      /disabled_reason/,
      'disabled_reason only takes rosters/season',
    );
    const [lec] = await testDb.sql<{ disabledReason: string | null }[]>`
      select disabled_reason as "disabledReason" from competitions where slug = 'lec'`;
    assert.equal(lec.disabledReason, null, 'the rejected value stored nothing');
  });

  test('the competitions page lists LES, LGC Rising and LEC; the disabled rows carry their reason, no join/open action and the muted class (S2, S6, S7)', async () => {
    const browser = await user();
    const res = await browser.get('/competitions?lang=en');
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /<h2>LES<\/h2>/, 'LES listed');
    assert.match(res.body, /<h2>LGC Rising<\/h2>/, 'LGC Rising listed');
    assert.match(res.body, /<h2>LEC<\/h2>/, 'LEC listed');
    assert.match(res.body, /<li class="panel competition competition-les competition-disabled">/, 'LES card is disabled');
    assert.match(res.body, /<li class="panel competition competition-other competition-disabled">/, 'LGC card is disabled');
    assert.doesNotMatch(res.body, /<li class="panel competition competition-lec competition-disabled">/, 'LEC card is not disabled');
    assert.ok(textOf(res.body).includes('Disabled: no teams and players confirmed yet'), 'LES reason shown');
    assert.ok(textOf(res.body).includes('Disabled: waiting for its new season'), 'LGC reason shown');
    for (const slug of ['les', 'lgc']) {
      assert.doesNotMatch(res.body, new RegExp(`action="/competitions/${slug}/join"`), `${slug}: no join form`);
      assert.doesNotMatch(res.body, new RegExp(`href="/c/${slug}/lineup"`), `${slug}: no open action`);
    }
    assert.match(res.body, /action="\/competitions\/lec\/join"|href="\/c\/lec\/lineup"/, 'LEC still has its action');

    const spanish = await browser.get('/competitions?lang=es');
    assert.ok(textOf(spanish.body).includes('Deshabilitada: todavía no hay equipos ni jugadores confirmados'), 'LES reason in Spanish');
    assert.ok(textOf(spanish.body).includes('Deshabilitada: esperando su nueva temporada'), 'LGC reason in Spanish');
  });

  test('POST /competitions/les/join and /competitions/lgc/join answer 404 and create no membership (S2)', async () => {
    const browser = await user();
    assert.equal((await browser.post('/competitions/les/join', {})).statusCode, 404);
    assert.equal((await browser.post('/competitions/lgc/join', {})).statusCode, 404);
    const [{ n }] = await testDb.sql<{ n: number }[]>`
      select count(*)::int as n from competition_members m
      join competitions c on c.id = m.competition_id where c.slug in ('les', 'lgc')`;
    assert.equal(n, 0);
  });

  test('GET /c/les/lineup and /c/lgc/lineup answer 404 (S2)', async () => {
    const browser = await user();
    assert.equal((await browser.get('/c/les/lineup')).statusCode, 404);
    assert.equal((await browser.get('/c/lgc/lineup')).statusCode, 404);
  });

  test('LEC still joins and opens its lineup (S3, S7)', async () => {
    const browser = await user();
    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    assert.equal((await browser.get('/c/lec/lineup')).statusCode, 200);
  });
});
