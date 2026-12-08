// Installable web app: every page names a web app manifest that meets the browsers' install criteria (a name, a start
// URL, a standalone display and 192 and 512 pixel icons), with our own mark as the icon. No service worker: Chrome has
// not required one to install since version 108 on mobile and 112 on desktop, and none means no page is ever cached.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';

import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { startApp } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

let testDb: TestDb;
let app: FastifyInstance;
const clock: Clock = { now: new Date('2027-01-19T12:00:00Z') };

before(async () => {
  testDb = await createTestDb({ migrate: true });
  app = await startApp(testDb.sql, clock);
});
after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

describe('installable web app', () => {
  test('every page names the manifest, a theme colour and our icons', async () => {
    for (const url of ['/', '/about', '/privacy']) {
      const html = (await app.inject({ method: 'GET', url })).body;
      assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/, url);
      assert.match(html, /<meta name="theme-color" content="#14162f">/, url);
      assert.match(html, /<link rel="icon" href="\/icons\/icon\.svg" type="image\/svg\+xml">/, url);
      assert.match(html, /<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png">/, url);
    }
  });

  test('the manifest meets the install criteria, and every icon it names exists at its declared size', async () => {
    const res = await app.inject({ method: 'GET', url: '/manifest.webmanifest' });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers['content-type']), /^application\/manifest\+json/);
    const manifest = res.json() as Record<string, unknown> & { icons: ManifestIcon[] };
    assert.equal(manifest['name'], 'Fantasy Carry');
    assert.equal(typeof manifest['short_name'], 'string');
    assert.equal(manifest['start_url'], '/');
    assert.equal(manifest['scope'], '/');
    assert.equal(manifest['display'], 'standalone');
    assert.equal(manifest['theme_color'], '#14162f');
    assert.match(String(manifest['background_color']), /^#[0-9a-f]{6}$/);
    assert.notEqual(manifest['prefer_related_applications'], true);

    const found = new Set<string>();
    for (const icon of manifest.icons) {
      const file = await app.inject({ method: 'GET', url: icon.src });
      assert.equal(file.statusCode, 200, icon.src);
      assert.match(String(file.headers['content-type']), new RegExp(`^${icon.type.replace('+', '\\+')}`), icon.src);
      for (const purpose of (icon.purpose ?? 'any').split(' ')) found.add(`${icon.sizes} ${icon.type} ${purpose}`);
      if (icon.type === 'image/png') {
        const { width, height } = pngSize(file.rawPayload);
        assert.equal(`${width}x${height}`, icon.sizes, icon.src);
      }
    }
    for (const wanted of ['192x192 image/png any', '512x512 image/png any', '512x512 image/png maskable']) {
      assert.ok(found.has(wanted), `${wanted} in ${[...found].join(', ')}`);
    }
    const touch = await app.inject({ method: 'GET', url: '/icons/apple-touch-icon.png' });
    assert.equal(touch.statusCode, 200);
    assert.deepEqual(pngSize(touch.rawPayload), { width: 180, height: 180 });
  });

  test('the app is named and drawn with our own mark only (ADR 0015: never a Riot or competition mark in our icons)', async () => {
    const text = (await app.inject({ method: 'GET', url: '/manifest.webmanifest' })).body + (await app.inject({ method: 'GET', url: '/icons/icon.svg' })).body;
    for (const mark of ['Riot', 'League of Legends', 'LEC', 'LES', 'Leaguepedia']) assert.ok(!text.includes(mark), mark);
  });
});
