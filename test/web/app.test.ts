import { readFile } from 'node:fs/promises';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { createEta } from '../../src/web/view.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { negotiateLanguage } from '../../src/web/i18n/index.ts';
import { testAuthConfig } from './helpers.ts';

const RIOT_NOTICE =
  "Fantasy Carry isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";

/** The text a browser shows for `html`: only the entities the engine emits are decoded. */
function decoded(html: string): string {
  return html.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
}

describe('web skeleton', () => {
  let app: FastifyInstance;

  before(async () => {
    app = buildApp({ auth: { config: testAuthConfig() } });
    // Test-only route: hostile values go through the real layout.
    app.get('/__hostile', async (_request, reply) =>
      reply.page('home.eta', {
        title: '<script>alert(1)</script>',
        heading: '<img src=x onerror=alert(2)>',
      }),
    );
    await app.ready();
  });

  after(async () => {
    await app.close();
  });

  test('GET /health returns {"status":"ok"} as JSON', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers['content-type']), /^application\/json/);
    assert.deepEqual(res.json(), { status: 'ok' });
  });

  test('landing page in English: structure, sign-in links, legal notice and attribution', async () => {
    const res = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers['content-type']), /^text\/html/);
    const html = res.body;
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.equal(html.match(/<h1[ >]/g)?.length, 1, 'exactly one h1');
    assert.match(html, /<title>[^<]*Fantasy Carry[^<]*<\/title>/);
    assert.match(html, /<a class="skip-link" href="#main">/);
    for (const landmark of ['<header', '<main id="main"', '<footer']) {
      assert.ok(html.includes(landmark), `landmark ${landmark}`);
    }
    assert.match(html, /href="\/auth\/discord"[^>]*>Sign in with Discord</);
    assert.match(html, /href="\/auth\/google"[^>]*>Sign in with Google</);
    assert.ok(decoded(html).includes(`<p class="legal" lang="en">${RIOT_NOTICE}</p>`), 'Riot legal notice verbatim');
    assert.match(html, /<a href="https:\/\/lol\.fandom\.com"[^>]*>Leaguepedia<\/a>/);
    assert.match(html, /<a href="https:\/\/creativecommons\.org\/licenses\/by-sa\/3\.0\/"[^>]*>CC BY-SA<\/a>/);
    assert.match(html, /<script src="\/vendor\/htmx\.min\.js" defer><\/script>/);
    assert.match(html, /<link rel="stylesheet" href="\/css\/tokens\.css">\s*<link rel="stylesheet" href="\/css\/base\.css">/);
    assert.doesNotMatch(html, /https?:\/\/(?!lol\.fandom\.com|creativecommons\.org)[a-z0-9.-]+\/[^"']*\.(js|css)/i, 'no CDN assets');
  });

  test('landing page in Spanish keeps the legal notice and attribution', async () => {
    const res = await app.inject({ method: 'GET', url: '/?lang=es' });
    assert.equal(res.statusCode, 200);
    const html = res.body;
    assert.match(html, /<html lang="es">/);
    assert.ok(html.includes('Iniciar sesión con Discord'));
    assert.ok(html.includes('Iniciar sesión con Google'));
    assert.ok(decoded(html).includes(`<p class="legal" lang="en">${RIOT_NOTICE}</p>`), 'Riot legal notice verbatim, even in Spanish');
    assert.match(html, />Leaguepedia<\/a>/);
    assert.match(html, />CC BY-SA<\/a>/);
    assert.equal(res.headers['content-language'], 'es');
  });

  test('language comes from ?lang=, then Accept-Language, then English', async () => {
    const byHeader = await app.inject({ method: 'GET', url: '/', headers: { 'accept-language': 'es-ES,es;q=0.9,en;q=0.5' } });
    assert.match(byHeader.body, /<html lang="es">/);
    const queryWins = await app.inject({ method: 'GET', url: '/?lang=en', headers: { 'accept-language': 'es' } });
    assert.match(queryWins.body, /<html lang="en">/);
    const unsupported = await app.inject({ method: 'GET', url: '/?lang=xx', headers: { 'accept-language': 'fr' } });
    assert.match(unsupported.body, /<html lang="en">/);
    const none = await app.inject({ method: 'GET', url: '/' });
    assert.match(none.body, /<html lang="en">/);
    assert.match(String(none.headers.vary), /Accept-Language/i);
  });

  test('footer offers a language switch on the page', async () => {
    const res = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.match(res.body, /<a href="\/\?lang=es" lang="es" hreflang="es">Español<\/a>/);
    assert.match(res.body, /<a href="\/\?lang=en" lang="en" hreflang="en" aria-current="true">English<\/a>/);
  });

  test('the footer notice matches the README legal text', async () => {
    const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8');
    assert.ok(readme.includes(RIOT_NOTICE));
  });

  test('negotiateLanguage honors q-values and prefixes', () => {
    assert.equal(negotiateLanguage(undefined, 'en;q=0.4, es;q=0.8'), 'es');
    assert.equal(negotiateLanguage(undefined, 'es-MX'), 'es');
    assert.equal(negotiateLanguage('es', 'en'), 'es');
    assert.equal(negotiateLanguage(['es', 'en'], undefined), 'en');
    assert.equal(negotiateLanguage('', undefined), 'en');
  });

  test('English and Spanish catalogs have the same keys and no empty values', () => {
    assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
    for (const [key, value] of [...Object.entries(en), ...Object.entries(es)]) {
      assert.ok(value.trim().length > 0, `non-empty ${key}`);
    }
  });

  test('CSP forbids inline scripts and other headers are set', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    const csp = String(res.headers['content-security-policy']);
    const directives = Object.fromEntries(
      csp.split(';').map((d) => {
        const [name, ...values] = d.trim().split(/\s+/);
        return [name, values];
      }),
    );
    assert.deepEqual(directives['script-src'], ["'self'"]);
    assert.ok(!directives['script-src']?.includes("'unsafe-inline'"));
    assert.ok(!directives['script-src']?.includes("'unsafe-eval'"));
    assert.deepEqual(directives['frame-ancestors'], ["'none'"]);
    assert.deepEqual(directives['object-src'], ["'none'"]);
    // The invite form submits to /auth/:provider, which redirects to the provider; browsers apply
    // form-action to that redirect, so exactly the providers' authorize origins must be allowed.
    assert.deepEqual(directives['form-action'], ["'self'", 'https://discord.com', 'https://accounts.google.com']);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['referrer-policy'], 'same-origin');
    assert.ok(res.headers['strict-transport-security']);
  });

  test('pages contain no inline scripts or inline event handlers', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.doesNotMatch(res.body, /<script(?![^>]*\ssrc=)[^>]*>/i);
    assert.doesNotMatch(res.body, /\son[a-z]+\s*=/i);
    assert.doesNotMatch(res.body, /\sstyle=/i);
  });

  test('template engine auto-escapes interpolated values', () => {
    const eta = createEta();
    const out = eta.renderString('<p><%= it.name %></p>', { name: '<script>alert(1)</script>' });
    assert.equal(out, '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });

  test('the layout escapes hostile title and heading', async () => {
    const res = await app.inject({ method: 'GET', url: '/__hostile' });
    assert.equal(res.statusCode, 200);
    assert.ok(!res.body.includes('<script>alert(1)</script>'));
    assert.ok(!res.body.includes('<img src=x onerror=alert(2)>'));
    assert.ok(res.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(res.body.includes('&lt;img src=x onerror=alert(2)&gt;'));
  });

  test('serves vendored htmx and the stylesheet with correct content types', async () => {
    const js = await app.inject({ method: 'GET', url: '/vendor/htmx.min.js' });
    assert.equal(js.statusCode, 200);
    assert.match(String(js.headers['content-type']), /javascript/);
    assert.ok(js.body.length > 10_000, 'htmx is a real file');
    const css = await app.inject({ method: 'GET', url: '/css/base.css' });
    assert.equal(css.statusCode, 200);
    assert.match(String(css.headers['content-type']), /^text\/css/);
  });

  test('serves the Riot Developer Portal domain verification file with nothing but the code', async () => {
    // Riot's product registration: "The file must be publicly accessible from https://fantasy-carry.onrender.com/riot.txt"
    // and "Make sure there is nothing else in the file but the above code."
    const res = await app.inject({ method: 'GET', url: '/riot.txt' });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers['content-type']), /^text\/plain/);
    assert.equal(res.body, '485426d0-a9ed-4678-8b7f-656cbfb535bf');
  });

  test('unknown paths return 404 and static serving does not leak files outside public/', async () => {
    const missing = await app.inject({ method: 'GET', url: '/nope' });
    assert.equal(missing.statusCode, 404);
    const traversal = await app.inject({ method: 'GET', url: '/..%2fpackage.json' });
    assert.equal(traversal.statusCode, 404);
  });
});
