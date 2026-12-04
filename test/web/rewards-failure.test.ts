/**
 * Advisory A-3 (odd/tasks/m3-cards-packs.md L12): a failing lazy reward grant never turns a competition page into a
 * 500. The failure is logged once per request, the page renders, and the grant is retried on a later page load.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { listPacks } from '../../src/packs/index.ts';
import { createRewards } from '../../src/web/pages/rewards.ts';
import type { Rewards } from '../../src/web/pages/rewards.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import type { Seed } from '../lineups/seed.ts';
import { seedPacks } from '../packs/helpers.ts';
import { TEST_IDENTITY_HASH_SECRET } from './helpers.ts';
import { signIn, startApp } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: new Date('2027-01-10T12:00:00Z') };
const lines: Record<string, unknown>[] = [];
let failing = false;
let attempts = 0;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedPacks(testDb.sql);
  const real = createRewards({ db: testDb.sql, now: () => clock.now, identityHashSecret: TEST_IDENTITY_HASH_SECRET });
  const rewards: Rewards = {
    summary: real.summary,
    async ensure(userId, competitionSlug) {
      attempts += 1;
      if (failing) throw new Error('grant exploded');
      return real.ensure(userId, competitionSlug);
    },
  };
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      for (const line of chunk.toString().split('\n')) if (line.trim() !== '') lines.push(JSON.parse(line));
      done();
    },
  });
  app = await startApp(testDb.sql, clock, { rewards }, { logger: { level: 'info', stream } });
});

after(async () => {
  await app.close();
  await testDb.cleanup();
});

describe('a failing reward grant', () => {
  test('is logged once per request, renders the pages and is retried on a later load', async () => {
    assert.ok(seed);
    const browser = await signIn(app, 'rewardfail');
    const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = 'rewardfail'`;
    const userId = row?.id ?? assert.fail('no user');
    failing = true;
    const join = await browser.post('/competitions/lec/join', {});
    assert.equal(join.statusCode, 303, join.body);
    lines.length = 0;
    attempts = 0;
    const lineup = await browser.get('/c/lec/lineup');
    assert.equal(lineup.statusCode, 200);
    const packs = await browser.get('/c/lec/packs');
    assert.equal(packs.statusCode, 200);
    assert.equal(attempts, 2, 'the grant is attempted again on every load');
    const failures = lines.filter((line) => line.level === 50);
    assert.equal(failures.length, 2, 'once per request');
    for (const failure of failures) {
      assert.equal(failure.userId, userId);
      assert.equal(failure.competition, 'lec');
      assert.match(JSON.stringify(failure), /grant exploded/);
    }
    assert.equal((await listPacks(testDb.sql, { userId, competitionSlug: 'lec' })).length, 0, 'nothing was granted');

    failing = false;
    lines.length = 0;
    assert.equal((await browser.get('/c/lec/packs')).statusCode, 200);
    assert.equal(lines.filter((line) => line.level === 50).length, 0);
    const granted = await listPacks(testDb.sql, { userId, competitionSlug: 'lec' });
    assert.deepEqual(granted.map((pack) => pack.source), ['welcome']);
  });
});
