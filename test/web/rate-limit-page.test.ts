/**
 * visual-a L2: the 429 answer uses the app's design (error page in the layout, a notice fragment for htmx) and keeps
 * the status and the retry-after header; clients that do not ask for HTML keep a JSON body.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { testAuthConfig } from './helpers.ts';

let testDb: TestDb;
let app: FastifyInstance;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  app = buildApp({
    auth: { config: testAuthConfig(), db: testDb.sql },
    rateLimits: { mutation: { max: 1, timeWindow: 60_000 } },
  });
  await app.ready();
});

after(async () => {
  await app.close();
  await testDb.cleanup();
});

let nextIp = 1;
/** Spends the budget of a fresh address (the first POST is refused for its CSRF token), then returns the limited one. */
async function limited(headers: Record<string, string>) {
  const remoteAddress = `198.51.100.${nextIp++}`;
  const first = await app.inject({ method: 'POST', url: '/competitions/lec/join', remoteAddress, payload: {} });
  assert.equal(first.statusCode, 403);
  return app.inject({ method: 'POST', url: '/competitions/lec/join', remoteAddress, headers, payload: {} });
}

describe('the 429 answer', () => {
  test('an HTML request gets the error page in the layout, with the status and retry-after kept', async () => {
    const res = await limited({ accept: 'text/html' });
    assert.equal(res.statusCode, 429);
    assert.match(res.headers['content-type'] as string, /^text\/html/);
    const retry = Number(res.headers['retry-after']);
    assert.ok(Number.isInteger(retry) && retry >= 1 && retry <= 60, String(res.headers['retry-after']));
    assert.match(res.body, /<html lang="en"/);
    assert.ok(res.body.includes(`<h1`), 'in the layout');
    assert.ok(res.body.includes(en['rateLimit.heading']));
    assert.ok(res.body.includes(en['rateLimit.text'].replace('{seconds}', String(retry))), res.body);
    assert.ok(res.body.includes('<b>429</b>'));
    assert.ok(!res.body.includes(en['error.text']), 'not the 500 wording');
    assert.match(String(res.headers['content-security-policy']), /style-src 'self'/);
    assert.ok(!/style="|<script>/.test(res.body), 'no inline styles or scripts');
  });

  test('the page follows the language', async () => {
    const res = await limited({ accept: 'text/html', 'accept-language': 'es' });
    assert.equal(res.statusCode, 429);
    const retry = Number(res.headers['retry-after']);
    assert.ok(res.body.includes(es['rateLimit.text'].replace('{seconds}', String(retry))));
  });

  test('an htmx request gets a notice for the lineup status region, nothing else swapped', async () => {
    const res = await limited({ accept: 'text/html', 'hx-request': 'true' });
    assert.equal(res.statusCode, 429);
    assert.ok(res.headers['retry-after']);
    assert.equal(res.headers['hx-reswap'], 'none');
    assert.ok(res.body.startsWith('<div hx-swap-oob="innerHTML:#lineup-status">'), res.body);
    assert.ok(res.body.includes(en['rateLimit.text'].replace('{seconds}', String(Number(res.headers['retry-after'])))));
    assert.ok(!res.body.includes('<html'), 'a fragment, not a page');
  });

  test('a client that does not ask for HTML keeps a JSON body', async () => {
    const res = await limited({ accept: 'application/json' });
    assert.equal(res.statusCode, 429);
    assert.match(res.headers['content-type'] as string, /^application\/json/);
    assert.equal(res.json().statusCode, 429);
    assert.ok(res.headers['retry-after']);
  });
});
