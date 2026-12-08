/**
 * E0, the game shell every page shares (docs/design/aaa-reviews/round-0-E0.md): the header with our own brand lockup,
 * the competition switch, the right-hand cluster (unopened packs, language, who is signed in), the competition tabs,
 * the title band and the footer. Everything goes through the HTTP surface; the stylesheet is read as served.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { listPacks } from '../../src/packs/index.ts';
import { RIOT_NOTICE } from '../../src/web/app.ts';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedPacks } from '../packs/helpers.ts';
import { Browser, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

/** A week before week 1 locks: week 1 is the open week. */
const DAY1 = new Date('2027-01-10T12:00:00Z');

function say(key: MessageKey, vars: Record<string, string> = {}, catalog: Record<MessageKey, string> = en): string {
  return Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), catalog[key]);
}

let testDb: TestDb;
let app: FastifyInstance;
const clock: Clock = { now: DAY1 };
let counter = 0;
/** A temporary folder for the logo manifests of the ADR 0015 tests; removed in `after`. */
let scratch = '';
const extraApps: FastifyInstance[] = [];

/** The page's banner landmark: the brand, the main navigation and the cluster. */
const header = (html: string) => /<header class="site-header">[\s\S]*?<\/header>/.exec(html)?.[0] ?? assert.fail('no header');
const footer = (html: string) => /<footer class="site-footer">[\s\S]*?<\/footer>/.exec(html)?.[0] ?? assert.fail('no footer');
const tabs = (html: string) => /<nav class="tabs"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? assert.fail('no competition nav');
/** The whole `<a>` whose class list has `name`, or null. */
const link = (html: string, name: string) => new RegExp(`<a class="[^"]*\\b${name}\\b[^"]*"[^>]*>[\\s\\S]*?</a>`).exec(html)?.[0] ?? null;
const decoded = (html: string) => html.replaceAll('&#39;', "'").replaceAll('&amp;', '&');

async function visitor(name = `shell${counter++}`): Promise<{ browser: Browser; userId: number; name: string }> {
  const browser = await signIn(app, name);
  const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name} order by id desc limit 1`;
  return { browser, userId: row?.id ?? assert.fail(`no user ${name}`), name };
}

/** A signed-in browser whose user joined the LEC through the page (which grants the welcome pack). */
async function member(name?: string) {
  const user = await visitor(name);
  assert.equal((await user.browser.post('/competitions/lec/join', {})).statusCode, 303);
  return user;
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  await seedPacks(testDb.sql);
  // Competition logos off here: these tests never depend on the git-ignored `public/competitions` folder.
  app = await startApp(testDb.sql, clock, { competitionLogos: { enabled: false, withhold: new Set<string>() } });
  scratch = await mkdtemp(join(tmpdir(), 'shell-aaa-'));
});

after(async () => {
  for (const extra of extraApps) await extra.close();
  await rm(scratch, { recursive: true, force: true });
  await app.close();
  await testDb.cleanup();
});

describe('header: our own brand lockup', () => {
  test('the brand links home under one accessible name, with the emblem and a two-part wordmark', async () => {
    const bar = header((await app.inject({ method: 'GET', url: '/?lang=en' })).body);
    const brand = link(bar, 'brand') ?? assert.fail(bar);
    assert.match(brand, /^<a class="brand" href="\/\?lang=en" aria-label="Fantasy Carry, home">/);
    assert.match(brand, /<span class="brand-mark" aria-hidden="true">FC<\/span>/);
    assert.match(brand, /<span class="brand-name"><span>Fantasy<\/span> <b>Carry<\/b><\/span>/);
    // Our own mark only: the brand is type and CSS, never an image (a competition's logo may identify its competition
    // elsewhere, ADR 0015, but it is never part of our brand).
    assert.doesNotMatch(brand, /<img\b|<svg\b/);
    assert.doesNotMatch(bar, /<style\b|\sstyle\s*=|\son[a-z]+\s*=|<script\b|javascript:/i);
  });
});

describe('header: signed out', () => {
  test('offers a sign-in button that leads to the landing page sign-in, keeps the competitions link, and shows no profile or wallet', async () => {
    for (const url of ['/?lang=en', '/about?lang=en', '/privacy?lang=en', '/no-such-page?lang=en']) {
      const bar = header((await app.inject({ method: 'GET', url })).body);
      const signInLink = link(bar, 'shell-signin') ?? assert.fail(`${url}: no sign-in button`);
      assert.match(signInLink, /href="\/\?lang=en#sign-in-heading"/, url);
      assert.equal(textOf(signInLink), say('nav.signIn'), url);
      // A secondary control, in the same tray as the other controls of the bar: the page's own call to action
      // (the landing's gold button) is the only primary one on the screen.
      assert.doesNotMatch(signInLink, /button-primary/, `${url}: never the primary style`);
      const tray = /<div class="shell-tray">[\s\S]*?<\/div>/.exec(bar)?.[0] ?? assert.fail(`${url}: no tray`);
      assert.ok(tray.includes(signInLink), `${url}: the sign-in is a cell of the tray`);
      assert.equal(bar.match(/class="[^"]*\bbutton\b/g), null, `${url}: one chip style in the bar`);
      assert.equal(link(bar, 'shell-profile'), null, `${url}: no profile chip`);
      assert.equal(link(bar, 'shell-wallet'), null, `${url}: no wallet`);
      // The link to the competitions list stays for a visitor (it leads to the sign-in).
      const competitions = link(bar, 'shell-switch') ?? assert.fail(`${url}: no competitions link`);
      assert.match(competitions, /href="\/competitions"/, url);
      assert.equal(textOf(competitions), say('nav.competitions'), url);
    }
  });

  test('the landing page really has the sign-in heading the button points at', async () => {
    const res = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.match(res.body, /\bid="sign-in-heading"/);
  });

  test('in Spanish the button is translated and keeps the language', async () => {
    const bar = header((await app.inject({ method: 'GET', url: '/?lang=es' })).body);
    const signInLink = link(bar, 'shell-signin') ?? assert.fail(bar);
    assert.match(signInLink, /href="\/\?lang=es#sign-in-heading"/);
    assert.equal(textOf(signInLink), say('nav.signIn', {}, es));
  });
});

describe('header: signed in', () => {
  test('the profile chip says who is signed in and links to the account page, on every page', async () => {
    const { browser, name } = await member('Aria Voss');
    for (const url of ['/', '/competitions', '/account', '/about', '/privacy', '/c/lec/lineup', '/c/lec/ranking', '/c/lec/cards', '/c/lec/packs', '/no-such-page']) {
      const res = await browser.get(`${url}?lang=en`);
      const bar = header(res.body);
      const chip = link(bar, 'shell-profile') ?? assert.fail(`${url}: no profile chip`);
      assert.match(chip, /^<a class="shell-profile" href="\/account"/, url);
      // The initial is decoration; the name is said once, after what the link is.
      assert.match(chip, /<span class="shell-avatar" aria-hidden="true">A<\/span>/, url);
      assert.equal(textOf(chip.replace(/<span class="shell-avatar"[\s\S]*?<\/span>/, '')), `${say('nav.account')}: ${name}`, url);
      assert.equal(link(bar, 'shell-signin'), null, `${url}: no sign-in button`);
      assert.doesNotMatch(chip, /<img\b/, `${url}: the chip requests no avatar from another origin`);
    }
  });

  test('on the account page the chip is the current page', async () => {
    const { browser } = await visitor();
    const chip = link(header((await browser.get('/account')).body), 'shell-profile') ?? assert.fail('no chip');
    assert.match(chip, /aria-current="page"/);
    const elsewhere = link(header((await browser.get('/competitions')).body), 'shell-profile') ?? assert.fail('no chip');
    assert.doesNotMatch(elsewhere, /aria-current/);
  });

  test('a display name is text: markup in it is escaped, and its first letter is the initial whatever the script', async () => {
    const hostile = await visitor('<b>Zed</b>');
    const bar = header((await hostile.browser.get('/competitions')).body);
    assert.ok(bar.includes('&lt;b&gt;Zed&lt;/b&gt;'), bar);
    assert.doesNotMatch(bar, /<b>Zed<\/b>/);
    assert.match(bar, /<span class="shell-avatar" aria-hidden="true">&lt;<\/span>/);
    const accented = await visitor('élodie');
    assert.match(header((await accented.browser.get('/competitions')).body), /<span class="shell-avatar" aria-hidden="true">É<\/span>/);
  });

  test('in Spanish the chip names the account in Spanish', async () => {
    const { browser, name } = await visitor();
    const chip = link(header((await browser.get('/competitions?lang=es')).body), 'shell-profile') ?? assert.fail('no chip');
    assert.ok(textOf(chip).endsWith(`${say('nav.account', {}, es)}: ${name}`), chip);
  });

  test('outside a competition the switch is a plain link to the competitions list, and there is no wallet', async () => {
    const { browser } = await visitor();
    const bar = header((await browser.get('/account?lang=en')).body);
    const competitions = link(bar, 'shell-switch') ?? assert.fail(bar);
    assert.match(competitions, /href="\/competitions"/);
    assert.equal(textOf(competitions), say('nav.competitions'));
    assert.equal(link(bar, 'shell-wallet'), null);
    const here = link(header((await browser.get('/competitions?lang=en')).body), 'shell-switch') ?? assert.fail('no switch');
    assert.match(here, /aria-current="page"/);
  });

  test('inside a competition the switch names it and the wallet counts everything waiting to be opened, in words too', async () => {
    const { browser, userId } = await member();
    const unopened = (await listPacks(testDb.sql, { userId, competitionSlug: 'lec' })).filter((pack) => pack.openedAt === null);
    assert.equal(unopened.length, 1, 'the welcome pack');
    const page = await browser.get('/c/lec/lineup?lang=en');
    const bar = header(page.body);

    const competitions = link(bar, 'shell-switch') ?? assert.fail(bar);
    assert.match(competitions, /href="\/competitions"/);
    // Visible: the competition's acronym in our own type. Said: what the link is, then the acronym.
    assert.equal(textOf(competitions), `${say('nav.competitions')}: LEC`);
    assert.match(competitions, /<span class="visually-hidden">Competitions: <\/span><b class="shell-comp">LEC<\/b>/);

    const wallet = link(bar, 'shell-wallet') ?? assert.fail(bar);
    assert.match(wallet, /^<a class="shell-wallet" href="\/c\/lec\/packs"/);
    // Everything waiting to be opened: the welcome pack and today's card.
    const both = `${say('nav.unopenedPacks', { count: '1' })}, ${say('nav.dailyReady')}`;
    assert.match(wallet, /<b aria-hidden="true">2<\/b>/);
    // The pack sits in the shell's socket, the same one the avatar uses.
    assert.match(wallet, /<span class="shell-socket" aria-hidden="true"><span class="shell-glyph shell-glyph-pack"><\/span><\/span>/);
    // The same words for a pointer and for a screen reader.
    assert.ok(wallet.includes(` title="${both}"`), wallet);
    assert.ok(wallet.includes(`<span class="visually-hidden">${both}</span>`), wallet);
    // A count and a link to the packs page: packs are never bought, so nothing reads as "get more".
    assert.doesNotMatch(textOf(wallet), /\+/);

    // The tabs keep their own badge (the phone's count) and their current page.
    const nav = tabs(page.body);
    assert.match(nav, /<a href="\/c\/lec\/lineup" aria-current="page">/);
    assert.match(nav, /<span class="badge" aria-hidden="true">2<\/span>/);

    // No unopened pack left, today's card still ready: a count of 1, in the daily card's words.
    assert.equal((await browser.post(`/c/lec/packs/${unopened[0]?.id}/open`, { reveal: '0' })).statusCode, 303);
    const daily = link(header((await browser.get('/c/lec/lineup?lang=en')).body), 'shell-wallet') ?? assert.fail('no wallet');
    assert.match(daily, /<b aria-hidden="true">1<\/b>/);
    assert.ok(daily.includes(` title="${say('nav.dailyReady')}"`), daily);
    assert.equal(textOf(daily.replace(/<b [\s\S]*?<\/b>/, '')), say('nav.dailyReady'));

    // Nothing waiting: no count at all (never a "0"), and the icon is a plain link to the packs.
    assert.equal((await browser.post('/c/lec/packs/daily', {})).statusCode, 303);
    const after = await browser.get('/c/lec/lineup?lang=en');
    const none = link(header(after.body), 'shell-wallet') ?? assert.fail('no wallet');
    assert.match(none, /^<a class="shell-wallet" href="\/c\/lec\/packs" title="Packs">/);
    assert.doesNotMatch(none, /<b\b/);
    assert.equal(textOf(none), say('nav.packs'));
    assert.doesNotMatch(tabs(after.body), /class="badge"/);
  });

  test('the wallet is translated', async () => {
    const { browser } = await member();
    const wallet = link(header((await browser.get('/c/lec/lineup?lang=es')).body), 'shell-wallet') ?? assert.fail('no wallet');
    assert.ok(textOf(wallet).includes(`${say('nav.unopenedPacks', { count: '1' }, es)}, ${say('nav.dailyReady', {}, es)}`), wallet);
  });

  test('nothing in the shell offers a purchase, a currency or a notification feed', async () => {
    const { browser } = await member();
    for (const url of ['/c/lec/lineup?lang=en', '/c/lec/lineup?lang=es', '/competitions?lang=en']) {
      const bar = header((await browser.get(url)).body);
      assert.doesNotMatch(textOf(bar), /\b(buy|purchase|price|shop|store|coins?|gems?|comprar|tienda|precio|monedas?|gemas?)\b/i, url);
      assert.doesNotMatch(bar, /notification|bell/i, url);
    }
  });
});

describe('competition logo in the switch and its credit (ADR 0015)', () => {
  const FILE = '7777777777777777.png';
  const IMG = `<img src="/competitions/${FILE}" alt="LEC" width="384" height="165" decoding="async">`;
  let n = 0;

  /** An app whose competition logos come from a temporary folder (no network, nothing from `public/`). */
  async function appWith(options: { enabled?: boolean; withhold?: string[]; onDisk?: boolean }): Promise<FastifyInstance> {
    const dir = join(scratch, `logos-${n++}`);
    await mkdir(dir);
    if (options.onDisk !== false) await writeFile(join(dir, FILE), 'x');
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({ competitions: { lec: { file: FILE, width: 384, height: 165, source: 'LEC 2023.png' } } }));
    const server = await startApp(testDb.sql, clock, {
      competitionLogosDir: dir,
      competitionLogos: { enabled: options.enabled ?? true, withhold: new Set(options.withhold ?? []) },
    });
    extraApps.push(server);
    return server;
  }

  async function memberOf(server: FastifyInstance): Promise<Browser> {
    const browser = await signIn(server, `shelllogo${counter++}`);
    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    return browser;
  }

  test('inside a competition the switch shows its logo, with its name as alt and its size, in place of our tag', async () => {
    const server = await appWith({});
    const browser = await memberOf(server);
    for (const url of ['/c/lec/lineup?lang=en', '/c/lec/ranking?lang=en', '/c/lec/packs?lang=en']) {
      const bar = header((await browser.get(url)).body);
      const competitions = link(bar, 'shell-switch') ?? assert.fail(`${url}: no switch`);
      // The full name is the tooltip and, through the image's alt, the accessible name.
      assert.match(competitions, /^<a class="shell-switch" href="\/competitions" title="LEC">/, url);
      // The file as published (ADR 0015): the whole logo, with no text of ours beside it.
      assert.ok(competitions.includes(`<span class="visually-hidden">Competitions: </span><span class="shell-logo">${IMG}</span><span class="shell-caret" aria-hidden="true"></span></a>`), competitions);
      assert.doesNotMatch(competitions, /shell-comp/, `${url}: the logo replaces the tag`);
      // Only there: never in our brand lockup, and nowhere else in the bar.
      assert.equal(bar.match(/<img\b/g)?.length, 1, url);
      assert.doesNotMatch(link(bar, 'brand') ?? assert.fail('no brand'), /<img\b|competitions\//, url);
      // The switch is not next to the lockup: the tabs' slot and the rest of the cluster's tray sit between them.
      assert.ok(bar.indexOf('class="shell-tray"') > bar.indexOf('</a>'), url);
    }
  });

  test('outside a competition no logo is shown, signed in or not', async () => {
    const server = await appWith({});
    const browser = await memberOf(server);
    for (const url of ['/competitions', '/account', '/about']) assert.doesNotMatch(header((await browser.get(url)).body), /<img\b/, url);
    assert.doesNotMatch(header((await server.inject({ method: 'GET', url: '/' })).body), /<img\b/);
  });

  test('withheld, switched off or missing on disk: our own typographic tag stays', async () => {
    for (const [label, options] of [
      ['withheld', { withhold: ['lec'] }],
      ['off', { enabled: false }],
      ['missing file', { onDisk: false }],
    ] as const) {
      const server = await appWith({ ...options, withhold: 'withhold' in options ? [...options.withhold] : [] });
      const bar = header((await (await memberOf(server)).get('/c/lec/lineup?lang=en')).body);
      const competitions = link(bar, 'shell-switch') ?? assert.fail(`${label}: no switch`);
      assert.match(competitions, /<span class="visually-hidden">Competitions: <\/span><b class="shell-comp">LEC<\/b>/, label);
      assert.doesNotMatch(bar, /<img\b|shell-logo/, label);
    }
  });

  test('the footer credits the competition logos next to the team-logo credit, only while they are on', async () => {
    const on = await appWith({});
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const foot = footer((await on.inject({ method: 'GET', url: `/about?lang=${lang}` })).body);
      assert.ok(foot.includes(`<p>${catalog['footer.portraitCredit']} ${catalog['footer.logoCredit']} ${catalog['footer.competitionLogoCredit']}</p>`), foot);
    }
    for (const server of [await appWith({ enabled: false }), await appWith({ withhold: ['lec'] }), app]) {
      const foot = footer((await server.inject({ method: 'GET', url: '/about?lang=en' })).body);
      assert.ok(foot.includes(`<p>${en['footer.portraitCredit']} ${en['footer.logoCredit']}</p>`), foot);
      assert.ok(!foot.includes(en['footer.competitionLogoCredit']), 'no credit without logos');
    }
  });
});

describe('pages that name who is signed in are never stored by a shared cache', () => {
  /** Pages whose routes set no cache-control of their own. */
  const OPEN_PAGES = ['/', '/about', '/privacy'];

  test('a signed-in page without a cache-control of its own is sent private and no-store', async () => {
    const { browser, name } = await visitor();
    for (const url of OPEN_PAGES) {
      const res = await browser.get(url);
      assert.ok(header(res.body).includes(name), `${url}: the page names the viewer`);
      const directives = String(res.headers['cache-control'] ?? '').split(',').map((part) => part.trim());
      assert.ok(directives.includes('private'), `${url}: ${res.headers['cache-control']}`);
      assert.ok(directives.includes('no-store'), `${url}: ${res.headers['cache-control']}`);
    }
  });

  test('a route that sets its own no-store keeps exactly that', async () => {
    const { browser } = await member();
    for (const url of ['/competitions', '/account', '/c/lec/lineup', '/c/lec/ranking', '/c/lec/packs']) {
      const res = await browser.get(url);
      assert.equal(res.statusCode, 200, url);
      assert.ok(link(header(res.body), 'shell-profile'), `${url}: the page names the viewer`);
      assert.equal(res.headers['cache-control'], 'no-store', url);
    }
    // The 404 page sets its own too.
    const missing = await browser.get('/no-such-page-at-all');
    assert.equal(missing.statusCode, 404);
    assert.ok(link(header(missing.body), 'shell-profile'));
    assert.equal(missing.headers['cache-control'], 'no-store');
  });

  test('a display name with a script tag is escaped in the chip, never markup', async () => {
    const { browser } = await visitor('<script>alert(1)</script>');
    for (const url of ['/about', '/competitions']) {
      const res = await browser.get(url);
      const chip = link(header(res.body), 'shell-profile') ?? assert.fail(`${url}: no chip`);
      assert.ok(chip.includes('<span class="shell-name">&lt;script&gt;alert(1)&lt;/script&gt;</span>'), chip);
      assert.doesNotMatch(res.body, /<script>alert\(1\)<\/script>/, url);
      assert.doesNotMatch(res.body, /<script(?![^>]*\ssrc=)[^>]*>/i, `${url}: no inline script`);
    }
  });

  test('quotes and ampersands in a display name stay text in the chip', async () => {
    const name = `Q"'&<x>`;
    const { browser } = await visitor(name);
    const res = await browser.get('/about?lang=en');
    const chip = link(header(res.body), 'shell-profile') ?? assert.fail('no chip');
    assert.ok(chip.includes('Q&quot;&#39;&amp;&lt;x&gt;'), chip);
    assert.ok(!res.body.includes(name), 'the raw name never reaches the page');
  });

  test('a route cannot put someone else in the chip: the viewer always comes from the session', async () => {
    const spoofing = await startApp(testDb.sql, clock, {}, {}, (instance) => {
      instance.get('/test-only/spoof', async (_request, reply) =>
        reply.page('error.eta', { title: 'Spoof', heading: 'Spoof', viewer: { name: 'Spoofed Name' } }));
    });
    try {
      const anonymous = await spoofing.inject({ method: 'GET', url: '/test-only/spoof' });
      assert.ok(!anonymous.body.includes('Spoofed Name'), 'signed out: nobody is named');
      const browser = await signIn(spoofing, 'Real Viewer');
      const res = await browser.get('/test-only/spoof');
      assert.ok(!res.body.includes('Spoofed Name'), 'signed in: the route cannot rename the viewer');
      assert.ok(res.body.includes('Real Viewer'), 'signed in: the session user is named');
    } finally {
      await spoofing.close();
    }
  });

  test('a signed-out page carries no viewer data and is not marked private', async () => {
    const signedIn = await visitor('Only Signed In');
    assert.ok((await signedIn.browser.get('/about')).body.includes('Only Signed In'));
    for (const url of OPEN_PAGES) {
      const res = await app.inject({ method: 'GET', url });
      assert.doesNotMatch(res.body, /shell-profile|shell-avatar|shell-name|shell-wallet/, url);
      assert.ok(!res.body.includes('Only Signed In'), url);
      assert.doesNotMatch(String(res.headers['cache-control'] ?? ''), /private/, url);
    }
    // The pages that set no header of their own still set none for a visitor.
    assert.equal((await app.inject({ method: 'GET', url: '/about' })).headers['cache-control'], undefined);
  });
});

describe('daily card and title context (round 4)', () => {
  test('no context line ends in a period: it is a caption under the title', () => {
    for (const catalog of [en, es]) {
      for (const [key, value] of Object.entries(catalog)) if (key.startsWith('nav.context.')) assert.doesNotMatch(value, /\.$/, key);
    }
  });

  test('a competition page carries a one-line context under its heading, per tab and translated; other pages none', async () => {
    const { browser } = await member();
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      for (const [url, key] of [['/c/lec/packs', 'nav.context.packs'], ['/c/lec/cards', 'nav.context.cards'], ['/c/lec/lineup', 'nav.context.lineup']] as const) {
        const html = (await browser.get(`${url}?lang=${lang}`)).body;
        assert.match(html, new RegExp(`</h1>\\s*<p class="title-context">${catalog[key]}</p>`), `${url} ${lang}`);
      }
    }
    for (const url of ['/competitions', '/about', '/account']) assert.doesNotMatch((await browser.get(url)).body, /title-context/, url);
  });
});

describe('header: language', () => {
  test('lists every language by its code, says its name, marks the current one and keeps the page', async () => {
    const { browser } = await member();
    for (const [url, path] of [['/c/lec/ranking?lang=en', '/c/lec/ranking'], ['/about?lang=en', '/about']] as const) {
      const bar = header((await browser.get(url)).body);
      const list = /<ul class="shell-lang" aria-label="Language">[\s\S]*?<\/ul>/.exec(bar)?.[0] ?? assert.fail(bar);
      assert.ok(list.includes(`<a href="${path}?lang=en" lang="en" hreflang="en" aria-current="true"><span aria-hidden="true">EN</span><span class="visually-hidden">English</span></a>`), list);
      assert.ok(list.includes(`<a href="${path}?lang=es" lang="es" hreflang="es"><span aria-hidden="true">ES</span><span class="visually-hidden">Español</span></a>`), list);
    }
  });

  test('is there for a signed-out visitor too', async () => {
    const bar = header((await app.inject({ method: 'GET', url: '/?lang=es' })).body);
    assert.match(bar, /<ul class="shell-lang" aria-label="Idioma">/);
    assert.match(bar, /<a href="\/\?lang=es" lang="es" hreflang="es" aria-current="true">/);
  });
});

describe('page frame kept (landmarks, title, footer)', () => {
  test('one main navigation in the header, the skip link first, one h1 with its optional sub-line', async () => {
    const { browser } = await member();
    const html = (await browser.get('/c/lec/lineup?lang=en')).body;
    assert.ok(html.indexOf('<a class="skip-link" href="#main">') < html.indexOf('<header class="site-header">'));
    assert.match(header(html), /<nav class="site-nav" aria-label="Main">/);
    assert.equal(header(html).match(/<nav\b/g)?.length, 1);
    assert.match(html, /<main id="main" tabindex="-1">\s*<h1>LEC lineup <small>Week 1<\/small><\/h1>/);
    assert.equal(html.match(/<h1[ >]/g)?.length, 1);
  });

  test('the footer keeps the Riot notice verbatim, every attribution and its links, in both languages', async () => {
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const foot = footer((await app.inject({ method: 'GET', url: `/?lang=${lang}` })).body);
      assert.ok(decoded(foot).includes(`<p class="legal" lang="en">${RIOT_NOTICE}</p>`), `${lang}: Riot notice`);
      assert.match(foot, /<a href="https:\/\/lol\.fandom\.com" rel="noopener">Leaguepedia<\/a>/);
      assert.match(foot, /<a href="https:\/\/creativecommons\.org\/licenses\/by-sa\/3\.0\/" rel="noopener">CC BY-SA<\/a>/);
      const text = textOf(foot);
      for (const key of ['footer.noAffiliation', 'footer.portraitCredit', 'footer.logoCredit', 'footer.about', 'footer.privacy', 'footer.source'] as const) {
        assert.ok(text.includes(catalog[key]), `${lang}: ${key}`);
      }
      assert.match(foot, /<a href="\/about">/);
      assert.match(foot, /<a href="\/privacy">/);
      assert.match(foot, new RegExp(`<nav aria-label="${catalog['footer.language']}">`));
      assert.match(foot, /<a href="\/\?lang=es" lang="es" hreflang="es"(?: aria-current="true")?>Español<\/a>/);
      assert.match(foot, /<a href="\/\?lang=en" lang="en" hreflang="en"(?: aria-current="true")?>English<\/a>/);
    }
  });
});

describe('shell stylesheet (base.css as served)', () => {
  let css = '';
  before(async () => {
    const res = await app.inject({ method: 'GET', url: '/css/base.css' });
    assert.equal(res.statusCode, 200);
    css = res.body;
  });
  /** The declarations of the first rule whose selector list is exactly `selector`. */
  const rule = (selector: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? assert.fail(`no rule ${selector}`);
  };

  test('keyboard focus is always drawn, and the shell answers reduced motion and forced colors', () => {
    assert.match(rule(':focus-visible'), /outline:\s*3px solid var\(--focus\)/);
    assert.doesNotMatch(css, /\.(site-header|site-nav|shell-[a-z-]+|brand|tabs|segmented|button)[^{}]*:focus(-visible)?[^{}]*\{[^}]*outline:\s*(0|none)/);
    assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)/);
    const forced = /@media \(forced-colors:\s*active\)\s*\{([\s\S]*)\}\s*$/.exec(css)?.[1] ?? assert.fail('no forced-colors block');
    for (const selector of ['.tabs a[aria-current]', '.segmented a[aria-current]', '.shell-wallet', '.shell-profile', '.shell-lang a[aria-current]']) {
      assert.ok(forced.includes(selector), `forced colors: ${selector}`);
    }
  });

  test('every control of the shell is at least 44 px tall', () => {
    for (const selector of ['.brand', '.shell-switch', '.shell-wallet', '.shell-profile', '.shell-signin', '.shell-lang a', '.segmented a', '.button-small', '.button-icon']) {
      const height = /min-height:\s*([\d.]+)rem/.exec(rule(selector))?.[1] ?? assert.fail(`${selector} has no min-height`);
      assert.ok(Number(height) >= 2.75, `${selector}: ${height}rem`);
    }
    assert.ok(Number(/min-height:\s*([\d.]+)rem/.exec(rule('.tabs a'))?.[1]) >= 3, 'tabs');
    assert.ok(Number(/min-height:\s*([\d.]+)rem/.exec(rule('.button'))?.[1]) >= 3, 'buttons');
  });

  test('the phone bottom bar stays clear of the home indicator and the current tab is marked without color alone', () => {
    assert.match(rule('.tabs'), /padding-bottom:\s*max\([^;]*env\(safe-area-inset-bottom\)/);
    assert.match(css, /scroll-padding-bottom:/);
    // The current tab carries a drawn mark (its own pseudo element), not only a different text color.
    assert.match(css, /\.tabs a\[aria-current\]::after\s*\{[^}]*content:\s*""/);
  });

  test('one corner radius for the tray, the tab plate and the title tag', () => {
    assert.match(css, /--shell-radius:\s*\d+px/);
    assert.match(rule('.shell-tray'), /border-radius:\s*var\(--shell-radius\);/);
    assert.match(css, /\.tabs a \{[^}]*border-radius:\s*var\(--shell-radius\) var\(--shell-radius\) 0 0;/);
    assert.match(css, /> h1 small \{[^}]*border-radius:\s*var\(--shell-radius\);/);
  });

  test('a competition logo is drawn as a light monochrome mark, with no light plate behind it', () => {
    assert.match(rule('.shell-logo img'), /filter:\s*brightness\(0\) invert\(/);
    assert.doesNotMatch(rule('.shell-logo'), /background:/);
  });

  test('one signal for new packs: an ember count disc with a dark ring on the pack icon, and no mark on the tab', () => {
    const disc = rule('.badge,\n.shell-wallet b');
    for (const part of [/min-width:\s*1\.125rem/, /height:\s*1\.125rem/, /border-radius:\s*0\.5625rem/, /0 0 0 2px #05060f/, /font:\s*900/, /#ea5a2e/]) assert.match(disc, part);
    assert.doesNotMatch(disc, /clip-path/);
    const wallet = rule('.shell-wallet b');
    assert.match(wallet, /top:/, 'the corner above the icon');
    assert.doesNotMatch(css, /body:has\(\.shell-wallet\[data-daily\]\) \.tabs \.badge/);
  });

  test('the cluster is one bevelled capsule: the tray has the frame, its cells only dividers', () => {
    const tray = rule('.shell-tray');
    for (const part of [/height:\s*3rem/, /border:\s*1px solid/, /border-radius:\s*var\(--shell-radius\)/, /box-shadow:\s*inset/]) assert.match(tray, part);
    for (const cell of ['.shell-switch', '.shell-wallet', '.shell-profile', '.shell-signin']) assert.doesNotMatch(rule(cell), /border:|border-radius:/, cell);
    assert.match(css, /\.shell-tray > \* \+ \* \{[^}]*border-left:\s*1px solid/);
  });

  test('beside the wallet the packs tab shows no second number, and the tab row has no separators', () => {
    assert.match(css, /body:has\(\.shell-wallet\) \.tabs \.badge \{\s*display:\s*none;\s*\}/);
    assert.doesNotMatch(css, /\.tabs li \+ li::before/);
  });

  test('the title band has no striped fill', () => {
    const band = /> h1::before \{\s*inset:[^}]*\}/.exec(css)?.[0] ?? assert.fail('no band');
    assert.doesNotMatch(band, /repeating-|11[05]deg/);
  });

  test('a competition logo is never cropped or recomposed, and stays at least 28 px tall at every width', () => {
    assert.match(rule('.shell-logo img'), /object-fit:\s*contain/);
    assert.doesNotMatch(css, /shell-logo-lead|shell-acronym/);
    const blocks = [...css.matchAll(/\.shell-logo img \{([^}]*)\}/g)].map((m) => m[1] ?? '');
    for (const block of blocks) {
      assert.doesNotMatch(block, /object-fit:\s*cover|object-position|aspect-ratio|clip-path/);
      const height = /(?<![-\w])height:\s*([\d.]+)rem/.exec(block)?.[1];
      if (height) assert.ok(Number(height) >= 1.75, `height ${height}rem`);
      // The LES file is 384 x 98: below 6.875rem wide it would be under 28 px tall.
      const width = /max-width:\s*([\d.]+)rem/.exec(block)?.[1];
      if (width) assert.ok(Number(width) >= 6.875, `max-width ${width}rem`);
    }
  });

  test('the current language is a filled recessed pill, with no border of its own', () => {
    const pill = rule('.shell-lang a[aria-current]::before');
    for (const part of [/border-radius:\s*1rem/, /background:\s*var\(--gold-plate\)/, /box-shadow:\s*inset/]) assert.match(pill, part);
    assert.doesNotMatch(pill, /border:|height:\s*[23]px|0 0 0 1/);
  });

  test('one gold socket for the brand coin, the pack and the avatar', () => {
    const socket = rule('.shell-socket,\n.shell-avatar');
    assert.match(socket, /clip-path:\s*var\(--hex\)/);
    assert.match(socket, /background:\s*var\(--gold-metal\)/);
    assert.match(rule('.brand .brand-mark'), /background:\s*var\(--gold-metal\)/);
  });

  test('the current tab is a bevelled plate casting light into the band; the others sit in a recessed rail', () => {
    assert.match(css, /\.tabs a\[aria-current\] \{[^}]*box-shadow:\s*inset 0 1px 0 #fff/);
    assert.match(css, /\.tabs li:has\(\[aria-current\]\)::before \{[^}]*radial-gradient/);
    assert.match(rule('.tabs a'), /color:\s*#fff4dfcc/, 'a warm off-white at 80%');
    // The other tabs sit in a channel cut into the bar.
    assert.match(css, /\.tabs ul::before \{[^}]*box-shadow:\s*inset/);
  });

  test('body and meta type are tokens, set in the shell: the context line is a semibold ivory sentence', () => {
    assert.match(css, /--font-body:[^;]*Seravek[^;]*sans-serif;/);
    assert.match(css, /--font-meta:/);
    assert.match(css, /--tracking-meta:\s*0\.02em/);
    const context = rule(':where(body:not(:has(.rk, .stage, .vault, .forge, .own-title)) main) > h1 + .title-context');
    assert.match(context, /font:\s*600 [^;]*var\(--font-meta\)/);
    assert.match(context, /color:\s*#f4f1e8c7/);
    assert.match(context, /letter-spacing:\s*var\(--tracking-meta\)/);
    assert.doesNotMatch(css, /\.title-context \{[^}]*text-transform:\s*uppercase/);
    assert.match(css, /> h1 \+ \.title-context \{[^}]*font-size:\s*0\.9375rem;/);
    assert.match(rule('.site-footer'), /font-family:\s*var\(--font-body\)/);
    assert.match(rule('.shell-profile'), /var\(--font-body\)/);
  });

  test('the band mesh is a lit material: hexagons under a radial falloff with a specular sweep', async () => {
    const mesh = (await app.inject({ method: 'GET', url: '/textures/shell-engrave.svg' })).body;
    for (const part of [/<pattern\b/, /<radialGradient\b/, /<mask\b/, /<linearGradient\b/]) assert.match(mesh, part);
  });

  test('the bar has a brushed top rail and a darker lip under its trim', () => {
    const rail = rule('.site-header::before');
    assert.match(rail, /brushed\.webp/);
    assert.match(rail, /height:\s*7px/);
    assert.match(rule('.site-header'), /0 3px 0 #04050d/);
  });

  test('the logo is 48 px on the one-bar layout, about 70% of its cell, and the chevron has a divided cell of its own', () => {
    // A taller cell (4.125rem) under a taller bar (5rem), rather than a smaller logo.
    assert.match(css, /--bar:\s*5rem;/);
    assert.match(css, /\.shell-tray \{\s*height:\s*4\.125rem;/);
    assert.match(css, /\.shell-logo img \{\s*height:\s*3rem;/);
    assert.match(rule('.shell-caret'), /align-self:\s*stretch/);
    assert.match(rule('.shell-caret'), /border-left:\s*1px solid/);
  });

  test('the divider after the brand has no stud, and the section emblem sits in a socket', async () => {
    const divider = await app.inject({ method: 'GET', url: '/textures/brand-rule.svg' });
    assert.doesNotMatch(divider.body, /<path/);
    assert.match(css, /> h1::after \{[^}]*url\("\/textures\/shell-socket\.svg"\)/);
  });

  test('the shared components other pages consume keep their names', () => {
    for (const selector of ['.segmented', '.segmented a[aria-current]', '.button', '.button-primary', '.button-danger', '.button-small', '.button-icon', '.panel', '.notice', '.notice-warn', '.notice-error', '.chips a', '.input', '.badge', '.visually-hidden', '.skip-link']) {
      rule(selector);
    }
    // The page column is laid out by `main` itself: it is never positioned (page stylesheets rely on it).
    assert.doesNotMatch(rule('main'), /position:/);
  });

  test('the shell textures are ours, small, and requested by the stylesheet', async () => {
    const urls = [...new Set([...css.matchAll(/url\(["']?(\/textures\/(?:shell|brand)-[a-z0-9-]+\.(?:svg|webp))["']?\)/g)].map((m) => m[1] ?? ''))];
    assert.ok(urls.length > 0, 'the shell draws its own glyphs');
    let bytes = 0;
    for (const url of urls) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      assert.doesNotMatch(res.body, /<script|<image|href=|url\(\s*["']?(?!#)/i, `${url}: requests nothing`);
      assert.doesNotMatch(res.body, /riot|league of legends|\blec\b|\bles\b/i, `${url}: no third-party mark`);
      // Well formed: a tag left open would make the browser draw nothing at all.
      const open: string[] = [];
      for (const [, closing, name = '', empty] of res.body.matchAll(/<(\/?)([A-Za-z]+)[^>]*?(\/?)>/g)) {
        if (closing) assert.equal(open.pop(), name, `${url}: </${name}>`);
        else if (!empty) open.push(name);
      }
      assert.deepEqual(open, [], `${url}: unclosed`);
      bytes += res.rawPayload.length;
    }
    assert.ok(bytes <= 6_000, `shell textures are ${bytes} bytes`);
  });
});
