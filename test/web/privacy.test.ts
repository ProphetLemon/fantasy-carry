/**
 * Privacy policy page (odd/tasks/m4-public-beta.md S2; NFR-PRIV-2, NFR-I18N-1/2): public, English and Spanish, linked
 * from the footer of every page and from the sign-in screen, honest about what the code stores, no inline styles or
 * scripts. The contact address is the optional `PRIVACY_CONTACT_EMAIL`.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { loadAuthConfig, SESSION_MAX_AGE_SECONDS } from '../../src/web/auth/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { TEST_IDENTITY_HASH_SECRET, TEST_SESSION_SECRET, testAuthConfig } from './helpers.ts';

const CONTACT = 'privacy@example.org';

let app: FastifyInstance;
let withContact: FastifyInstance;

before(async () => {
  app = buildApp({ auth: { config: testAuthConfig() } });
  withContact = buildApp({ auth: { config: testAuthConfig({ PRIVACY_CONTACT_EMAIL: CONTACT }) } });
  await Promise.all([app.ready(), withContact.ready()]);
});

after(async () => {
  await Promise.all([app?.close(), withContact?.close()]);
});

/** The text a browser shows for `html`: tags dropped, the entities the engine emits decoded. */
function textOf(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function policy(instance: FastifyInstance, lang: 'en' | 'es') {
  const res = await instance.inject({ method: 'GET', url: `/privacy?lang=${lang}` });
  assert.equal(res.statusCode, 200, res.body);
  return res;
}

describe('GET /privacy (S2)', () => {
  test('is public and answers an HTML page in English with one h1 and the catalog title', async () => {
    const res = await policy(app, 'en');
    assert.match(String(res.headers['content-type']), /^text\/html/);
    assert.match(res.body, /<html lang="en">/);
    assert.equal(res.headers['content-language'], 'en');
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1, 'exactly one h1');
    assert.match(res.body, new RegExp(`<h1[^>]*>\\s*${en['privacy.heading']}`));
    assert.match(res.body, new RegExp(`<title>${en['privacy.documentTitle'].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</title>`));
  });

  test('is available in Spanish with the Spanish catalog', async () => {
    const res = await policy(app, 'es');
    assert.match(res.body, /<html lang="es">/);
    assert.equal(res.headers['content-language'], 'es');
    assert.match(res.body, new RegExp(`<h1[^>]*>\\s*${es['privacy.heading']}`));
    assert.ok(textOf(res.body).includes(es['privacy.contactPending']), 'the pending-contact notice is translated');
    assert.ok(!textOf(res.body).includes(en['privacy.contactPending']));
  });

  test('negotiates the language from Accept-Language like every page', async () => {
    const res = await app.inject({ method: 'GET', url: '/privacy', headers: { 'accept-language': 'es-ES,es;q=0.9' } });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /<html lang="es">/);
  });

  test('every privacy message exists in both catalogs and is not empty', () => {
    const keys = (catalog: Record<string, string>) => Object.keys(catalog).filter((key) => key.startsWith('privacy.')).sort();
    assert.ok(keys(en).length > 20, 'the policy lives in the catalogs');
    assert.deepEqual(keys(es), keys(en));
    for (const key of keys(en)) {
      assert.ok((en as Record<string, string>)[key]?.trim(), `en ${key}`);
      assert.ok((es as Record<string, string>)[key]?.trim(), `es ${key}`);
    }
  });

  test('lists the data stored, purpose, legal basis, retention, processors, public names, cookies, rights and contact', async () => {
    const text = textOf((await policy(app, 'en')).body);
    for (const key of [
      'privacy.whoHeading',
      'privacy.dataHeading',
      'privacy.purposeHeading',
      'privacy.retentionHeading',
      'privacy.processorsHeading',
      'privacy.publicHeading',
      'privacy.cookiesHeading',
      'privacy.rightsHeading',
      'privacy.contactHeading',
    ] as const) {
      assert.ok(text.includes(en[key]), `section ${key}`);
    }
    // Facts the policy must state, as they are in the code.
    for (const fact of ['Render', 'Frankfurt', 'Neon', 'Discord', 'Google', 'GDPR', '6(1)(b)', '6(1)(f)', '30 days', 'supervisory authority']) {
      assert.ok(text.includes(fact), `mentions ${fact}`);
    }
    const days = SESSION_MAX_AGE_SECONDS / 86_400;
    assert.ok(text.includes(`${days} days`), `states the session lifetime of ${days} days`);
  });

  test('says the welcome-pack identity hash survives account deletion, and that there is no tracking', async () => {
    const text = textOf((await policy(app, 'en')).body);
    assert.ok(text.includes(en['privacy.data.hash']));
    assert.ok(text.includes(en['privacy.retention.hash']));
    assert.ok(text.includes(en['privacy.cookies.none']));
    assert.ok(text.includes(en['privacy.public.text']));
  });

  test('lists league memberships and says league names and member names are visible to that league only (en/es)', async () => {
    const english = textOf((await policy(app, 'en')).body);
    assert.ok(english.includes(en['privacy.data.leagues']));
    assert.ok(english.includes(en['privacy.public.leagues']));
    assert.match(en['privacy.data.leagues'], /league/i);
    assert.match(en['privacy.public.leagues'], /only/i);
    const spanish = textOf((await policy(app, 'es')).body);
    assert.ok(spanish.includes(es['privacy.data.leagues']));
    assert.ok(spanish.includes(es['privacy.public.leagues']));
    assert.match(es['privacy.data.leagues'], /liga/i);
    assert.match(es['privacy.public.leagues'], /solo/i);
  });

  test('says the hosting (Render, Frankfurt) and the database (Neon) are both in the European Union (en/es)', async () => {
    const english = textOf((await policy(app, 'en')).body);
    assert.ok(english.includes(en['privacy.processors.eu']));
    assert.match(en['privacy.processors.eu'], /Render.*Neon.*European Union|Neon.*Render.*European Union/);
    const spanish = textOf((await policy(app, 'es')).body);
    assert.ok(spanish.includes(es['privacy.processors.eu']));
    assert.match(es['privacy.processors.eu'], /Unión Europea/);
    // No region more specific than "EU" is claimed for the database.
    for (const text of [en['privacy.processors.neon'], es['privacy.processors.neon'], en['privacy.processors.eu'], es['privacy.processors.eu']]) {
      assert.doesNotMatch(text.replace(/Render[^.)]*(Frankfurt|Fráncfort)/, ''), /Frankfurt|Fráncfort|eu-central|aws/i);
    }
  });

  test('shows the contact address as a mailto link when PRIVACY_CONTACT_EMAIL is set', async () => {
    for (const lang of ['en', 'es'] as const) {
      const res = await policy(withContact, lang);
      assert.match(res.body, new RegExp(`<a href="mailto:${CONTACT}"[^>]*>${CONTACT}</a>`), lang);
      assert.ok(!textOf(res.body).includes(en['privacy.contactPending']), lang);
      assert.ok(!textOf(res.body).includes(es['privacy.contactPending']), lang);
    }
  });

  test('shows a "contact address pending" notice, and no mailto, when it is not set', async () => {
    const english = await policy(app, 'en');
    assert.ok(textOf(english.body).includes(en['privacy.contactPending']));
    assert.doesNotMatch(english.body, /mailto:/);
    const spanish = await policy(app, 'es');
    assert.ok(textOf(spanish.body).includes(es['privacy.contactPending']));
    assert.doesNotMatch(spanish.body, /mailto:/);
  });

  test('has no inline styles or scripts and leaves the CSP as it is on the other pages', async () => {
    const res = await policy(withContact, 'en');
    assert.doesNotMatch(res.body, /<style[\s>]/i);
    assert.doesNotMatch(res.body, /\sstyle="/i);
    assert.doesNotMatch(res.body, /<script(?![^>]*\ssrc=)[^>]*>/i, 'only external scripts');
    assert.doesNotMatch(res.body, /\son[a-z]+="/i, 'no inline event handlers');
    const home = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.headers['content-security-policy'], home.headers['content-security-policy']);
  });

  test('keeps the Riot notice and the language switch of every page', async () => {
    const res = await policy(app, 'en');
    assert.match(res.body, /<a href="\/privacy\?lang=es" lang="es" hreflang="es">Español<\/a>/);
    assert.match(res.body, /<p class="legal" lang="en">/);
  });
});

describe('links to the policy (S2)', () => {
  test('the footer of the landing page and of the policy itself link to /privacy', async () => {
    for (const url of ['/?lang=en', '/?lang=es', '/privacy?lang=en']) {
      const res = await app.inject({ method: 'GET', url });
      const footer = /<footer[\s\S]*<\/footer>/.exec(res.body)?.[0] ?? '';
      assert.match(footer, /<a href="\/privacy">/, url);
    }
    const spanish = await app.inject({ method: 'GET', url: '/?lang=es' });
    assert.ok(spanish.body.includes(`>${es['footer.privacy']}</a>`));
    const english = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.ok(english.body.includes(`>${en['footer.privacy']}</a>`));
  });

  test('the footer of a sign-in failure page links to /privacy too', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth/discord/callback?error=access_denied' });
    assert.equal(res.statusCode, 400);
    assert.match(res.body, /<footer[\s\S]*<a href="\/privacy">[\s\S]*<\/footer>/);
  });

  test('the sign-in screen links to the policy next to the sign-in buttons', async () => {
    for (const lang of ['en', 'es'] as const) {
      const res = await app.inject({ method: 'GET', url: `/?lang=${lang}` });
      const panel = /<section class="panel sign-in"[\s\S]*?<\/section>/.exec(res.body)?.[0] ?? '';
      assert.match(panel, /<a href="\/privacy"[^>]*>/, lang);
    }
    const invite = buildApp({ auth: { config: testAuthConfig({ ALPHA_INVITE_CODE: 'sesame' }) } });
    try {
      const res = await invite.inject({ method: 'GET', url: '/?lang=en' });
      const panel = /<section class="panel sign-in"[\s\S]*?<\/section>/.exec(res.body)?.[0] ?? '';
      assert.match(panel, /<a href="\/privacy"[^>]*>/, 'also with the invite form');
    } finally {
      await invite.close();
    }
  });
});

describe('PRIVACY_CONTACT_EMAIL (config)', () => {
  const base = {
    SESSION_SECRET: TEST_SESSION_SECRET,
    IDENTITY_HASH_SECRET: TEST_IDENTITY_HASH_SECRET,
  };

  test('is optional and trimmed; blank means unset', () => {
    assert.equal(loadAuthConfig(base).privacyContactEmail, undefined);
    assert.equal(loadAuthConfig({ ...base, PRIVACY_CONTACT_EMAIL: '   ' }).privacyContactEmail, undefined);
    assert.equal(loadAuthConfig({ ...base, PRIVACY_CONTACT_EMAIL: `  ${CONTACT} ` }).privacyContactEmail, CONTACT);
  });

  test('a value that is not an email address is ignored (the page shows the contact as pending) and flagged, never fatal', () => {
    // A typo in a contact address must not keep the whole site from starting; the app logs a warning instead.
    for (const bad of ['no-at-sign', 'two@@example.org', 'a b@example.org', 'x@example', '<b>@example.org']) {
      const config = loadAuthConfig({ ...base, PRIVACY_CONTACT_EMAIL: bad });
      assert.equal(config.privacyContactEmail, undefined, bad);
      assert.equal(config.privacyContactEmailRejected, true, bad);
    }
    assert.equal(loadAuthConfig({ ...base, PRIVACY_CONTACT_EMAIL: CONTACT }).privacyContactEmailRejected, undefined);
  });

  test('the app logs a warning without the value when the contact address was rejected', async () => {
    const lines: string[] = [];
    const app = buildApp({
      auth: { config: testAuthConfig({ PRIVACY_CONTACT_EMAIL: 'no-at-sign' }) },
      logger: { level: 'warn', stream: { write: (line: string) => lines.push(line) } },
    });
    await app.ready();
    const page = await app.inject({ method: 'GET', url: '/privacy' });
    await app.close();
    assert.equal(page.statusCode, 200);
    const warnings = lines.filter((line) => line.includes('PRIVACY_CONTACT_EMAIL'));
    assert.equal(warnings.length, 1);
    assert.ok(!warnings[0]!.includes('no-at-sign'));
  });
});
