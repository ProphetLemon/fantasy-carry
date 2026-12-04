/** App-wide error handler: unexpected errors answer a generic 500 without internal (database) error text. */
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { createTestDb, type TestDb } from '../helpers/db.ts';
import { fakeProviders, testAuthConfig } from './helpers.ts';

describe('unexpected errors', () => {
  let db: TestDb;
  let app: FastifyInstance;
  const lines: string[] = [];

  before(async () => {
    db = await createTestDb({ migrate: true });
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(String(chunk));
        callback();
      },
    });
    app = buildApp({ logger: { level: 'info', stream }, auth: { config: testAuthConfig(), db: db.sql, fetch: fakeProviders().fetch } });
    // A real Postgres failure (its message names the missing relation) and a plain thrown error.
    app.get('/__db-failure', async () => db.sql`select * from no_such_table_w8`);
    app.get('/__thrown', async () => {
      throw new Error('internal detail: postgres://user:hunter2@db.internal/fantasy');
    });
    await app.ready();
  });
  after(async () => {
    await app.close();
    await db.cleanup();
  });

  test('a database error answers a generic 500 HTML page without the database text', async () => {
    const res = await app.inject({ method: 'GET', url: '/__db-failure?lang=en', headers: { accept: 'text/html' } });
    assert.equal(res.statusCode, 500);
    assert.match(String(res.headers['content-type']), /^text\/html/);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.match(res.body, /Something went wrong on our side\. Try again in a moment\./);
    for (const leak of ['no_such_table_w8', 'relation', 'does not exist']) assert.ok(!res.body.includes(leak), leak);
    assert.ok(res.body.includes('endorsed by Riot Games'), 'rendered in the layout');
  });

  test('the 500 page is translated', async () => {
    const res = await app.inject({ method: 'GET', url: '/__thrown', headers: { accept: 'text/html', 'accept-language': 'es' } });
    assert.equal(res.statusCode, 500);
    assert.match(res.body, /Algo ha fallado por nuestra parte\. Vuelve a intentarlo en un momento\./);
  });

  test('a non-HTML client gets a generic JSON 500 without the error text', async () => {
    for (const url of ['/__db-failure', '/__thrown']) {
      const res = await app.inject({ method: 'GET', url, headers: { accept: 'application/json' } });
      assert.equal(res.statusCode, 500);
      assert.deepEqual(res.json(), { statusCode: 500, error: 'Internal Server Error', message: 'Internal Server Error' });
    }
  });

  test('the error is logged server-side', async () => {
    lines.length = 0;
    await app.inject({ method: 'GET', url: '/__db-failure' });
    const errors = lines.map((line) => JSON.parse(line)).filter((entry) => entry.level >= 50);
    assert.equal(errors.length, 1);
    assert.match(JSON.stringify(errors[0]), /no_such_table_w8/);
  });

  test('client errors keep their status (CSRF 403, unknown page 404)', async () => {
    const csrf = await app.inject({ method: 'POST', url: '/auth/sign-out', payload: '' });
    assert.equal(csrf.statusCode, 403);
    const missing = await app.inject({ method: 'GET', url: '/no-such-page' });
    assert.equal(missing.statusCode, 404);
  });
});
