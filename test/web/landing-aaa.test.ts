/**
 * E7 (odd/tasks/aaa-visual.md): the landing's hero, the signed-in home and the competition cards. The hero sells the
 * card component with real cards of the roster in rising tiers, offers one sign-in object with both providers at the
 * same prominence, and says the truth about the alpha. A competition shows its logo (ADR 0015) or our own emblem.
 * No network: sign-in goes through the fake provider and the logos folder is a temporary one.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { replaceTournamentRoster, upsertPlayers, upsertTeams, upsertTournament } from '../../src/esports/repository.ts';
import { buildApp } from '../../src/web/app.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { ROLES, seedLec, TEAMS } from '../lineups/seed.ts';
import { testAuthConfig } from './helpers.ts';
import { signIn, startApp, textOf } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

const clock: Clock = { now: new Date('2027-01-19T12:00:00Z') };
const LEC = '7777777777777777.png';
/** Tiers of the fan, left to right: they rise to the one gold card in the middle. */
const FAN = [1, 2, 3, 4, 5, 4, 3, 2, 1];

let testDb: TestDb;
let root: string;
let competitionLogosDir: string;
let app: FastifyInstance;
let bare: FastifyInstance;
const extra: FastifyInstance[] = [];

/** The hero's list of cards: its opening tag and each card's markup. */
function fanOf(html: string): { open: string; cards: string[] } {
  const list = /<ul class="hero-fan"[^>]*>[\s\S]*?<\/ul>/.exec(html)?.[0] ?? '';
  return { open: /^<ul[^>]*>/.exec(list)?.[0] ?? '', cards: list.split('<li').slice(1) };
}

const tiersOf = (cards: string[]) => cards.map((card) => Number(/class="card t(\d)/.exec(card)?.[1]));
const signInOf = (html: string) => /<section class="panel sign-in"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';

before(async () => {
  testDb = await createTestDb({ migrate: true });
  await seedLec(testDb.sql);
  root = await mkdtemp(join(tmpdir(), 'landing-aaa-'));
  competitionLogosDir = join(root, 'competitions');
  await mkdir(competitionLogosDir);
  await writeFile(join(competitionLogosDir, LEC), 'x');
  await writeFile(
    join(competitionLogosDir, 'manifest.json'),
    JSON.stringify({ competitions: { lec: { file: LEC, width: 384, height: 165, source: 'LEC 2023.png' } } }),
  );
  app = await startApp(testDb.sql, clock, { competitionLogosDir, competitionLogos: { enabled: true, withhold: new Set<string>() } });
  bare = buildApp({ auth: { config: testAuthConfig() } });
  await bare.ready();
});

after(async () => {
  for (const server of [app, bare, ...extra]) await server?.close();
  await rm(root, { recursive: true, force: true });
  await testDb?.cleanup();
});

describe('the hero cards', () => {
  test('nine real cards of the roster, rising to one gold card in the middle, in a labelled list after the sign-in', async () => {
    const html = (await app.inject({ method: 'GET', url: '/?lang=en' })).body;
    const fan = fanOf(html);
    assert.ok(fan.open.includes(`aria-label="${en['home.fanLabel']}"`), fan.open);
    assert.doesNotMatch(fan.open, /aria-hidden/);
    assert.deepEqual(tiersOf(fan.cards), FAN);
    const names = fan.cards.map((card) => /<span class="card-name[^"]*">([^<]+)</.exec(card)?.[1] ?? '');
    const roster = new Set(TEAMS.flatMap((team) => ROLES.map((role) => `${team} ${role}`)));
    for (const name of names) assert.ok(roster.has(name), `${name} is a player of the roster`);
    assert.equal(new Set(names).size, FAN.length, 'no player twice');
    for (const [index, card] of fan.cards.entries()) {
      const text = textOf(card);
      assert.ok(text.includes(en[`tier.${FAN[index] as 1 | 2 | 3 | 4 | 5}`]), `card ${index} names its tier`);
      assert.match(card, /class="card-cost"/, 'the lineup cost, as on every collection card');
      assert.match(card, /class="card-slots"/, 'the item sockets');
    }
    assert.ok(html.indexOf('<ul class="hero-fan"') > html.indexOf('<section class="panel sign-in"'), 'the cards come after the call to action');
    assert.doesNotMatch(html, /class="strip"/, 'the placeholder strip is gone');
  });

  test('only players confirmed for the current season: a player of a past season may not play any more', async () => {
    // 2026-12-09: the fan showed Crownie of Los Ratones, a team of the LEC 2026 that is not in the LEC 2027.
    const db = await createTestDb({ migrate: true });
    try {
      const past = await upsertTournament(db.sql, {
        competitionSlug: 'lec', overviewPage: 'LEC/2026 Season/Summer Season', name: 'LEC 2026 Summer', season: 2026,
        startDate: '2026-06-13', endDate: '2026-08-02',
      });
      // Written first, so these players have the lowest ids and win every tie of the fan's choice.
      const team = (await upsertTeams(db.sql, [{ leaguepediaName: 'Ratones', shortName: null, region: 'EMEA' }])).get('Ratones')!;
      const ids = await upsertPlayers(
        db.sql,
        ROLES.map((role) => ({ leaguepediaPage: `Ratones ${role}`, displayName: `Ratones ${role}`, realName: null, country: null })),
      );
      await replaceTournamentRoster(db.sql, past, ROLES.map((role) => ({ teamId: team, playerId: ids.get(`Ratones ${role}`)!, role })));
      await seedLec(db.sql);
      const server = await startApp(db.sql, clock);
      extra.push(server);
      const fan = fanOf((await server.inject({ method: 'GET', url: '/?lang=en' })).body);
      assert.deepEqual(tiersOf(fan.cards), FAN, 'real cards still fill the fan');
      const names = fan.cards.map((card) => /<span class="card-name[^"]*">([^<]+)</.exec(card)?.[1] ?? '');
      const roster = new Set(TEAMS.flatMap((name) => ROLES.map((role) => `${name} ${role}`)));
      for (const name of names) assert.ok(roster.has(name), `${name} is a player of the LEC 2027 roster`);
    } finally {
      await extra.pop()?.close();
      await db.cleanup();
    }
  });

  test('without a database or a roster the fan shows the role cards, in the same tiers', async () => {
    const html = (await bare.inject({ method: 'GET', url: '/?lang=es' })).body;
    const fan = fanOf(html);
    assert.ok(fan.open.includes(`aria-label="${es['home.fanLabel']}"`), fan.open);
    assert.deepEqual(tiersOf(fan.cards), FAN);
    assert.ok(textOf(fan.cards[4] ?? '').includes(es['slot.Bot']));
    const empty = await createTestDb({ migrate: true });
    try {
      const server = await startApp(empty.sql, clock);
      extra.push(server);
      assert.deepEqual(tiersOf(fanOf((await server.inject({ method: 'GET', url: '/' })).body).cards), FAN);
    } finally {
      await extra.pop()?.close();
      await empty.cleanup();
    }
  });
});

describe('the hand of cards', () => {
  const read = () => readFile(new URL('../../public/css/pages.css', import.meta.url), 'utf8');
  const wideOf = (css: string) => /@media \(min-width: 45rem\) \{[\s\S]*?\n\}\n/.exec(css)?.[0] ?? '';

  test('the team line and the sockets are off through the card\'s own switches, and the team is read once, from the card', async () => {
    const css = await read();
    assert.match(css, /\n\.hero-fan \{[^}]*\n {2}--card-team: none;/);
    assert.match(css, /\n\.hero-fan \{[^}]*\n {2}--card-sockets: none;/);
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    assert.match(card, /@container style\(--card-team: none\) \{\s*\.card-meta \{\s*position: absolute;/, 'the switch hides it from sight only');
    const html = (await app.inject({ method: 'GET', url: '/?lang=en' })).body;
    for (const item of fanOf(html).cards) {
      const team = /<span class="card-team">([^<]+)</.exec(item)?.[1] ?? '';
      assert.ok(team, item);
      assert.doesNotMatch(item, new RegExp(`<span class="visually-hidden">${team},`), 'no second copy for assistive technology');
    }
  });

  test('one arc and one vanishing point: constant angular steps, bases on a curve, the gold card 1.15 times its neighbours, then about 5% a step', async () => {
    const wide = wideOf(await read());
    assert.match(wide, /\n {2}\.hero-fan \{[^}]*perspective: \d+rem;[^}]*\}/, 'the hand shares one perspective');
    const card = /li:nth-child\(n\) \{([^}]*)\}/.exec(wide)?.[1] ?? '';
    assert.doesNotMatch(card, /perspective\(/, 'no vanishing point of its own');
    assert.match(card, /var\(--d\) \* var\(--d\) \* /, 'the bases fall as the square of the place: an arc');
    assert.match(card, /rotate\(calc\(var\(--i\) \* var\(--turn\)\)\)/, 'the same angle at every step');
    assert.match(card, /transform-origin: 50% 100%;/);
    assert.match(wide, /li:nth-child\(1\) \{ --i: -4;/);
    assert.match(wide, /li:nth-child\(9\) \{ --i: 4;/);
    const scale = (n: number) => Number(new RegExp(`li:nth-child\\(${n}\\) \\{[^}]*--s: ([\\d.]+);`).exec(wide)?.[1]);
    assert.ok(Math.abs(scale(5) / scale(4) - 1.15) < 0.01, `centre/neighbour ${scale(5)}/${scale(4)}`);
    for (const n of [4, 3, 2]) {
      const step = scale(n) / scale(n - 1);
      assert.ok(step >= 1.04 && step <= 1.06, `step ${n}: ${step}`);
    }
  });

  test('the reflection is gone within a quarter of the card', async () => {
    assert.match(await read(), /-webkit-box-reflect: below [^;]*linear-gradient\(rgba\(0, 0, 0, 0\) 7[5-9]%/);
  });

  test('the alpha is a status line under the action, and the privacy link waits with the sign-in options', async () => {
    const panel = signInOf((await bare.inject({ method: 'GET', url: '/?lang=en' })).body);
    assert.match(panel, /<div class="gate">\s*<a class="cta cta-gold play"[^>]*>[^<]*<\/a>\s*<\/div>/, 'nothing on top of the action');
    assert.ok(panel.indexOf('<p class="alpha-badge">') > panel.indexOf('class="ways"'), 'under the action, and under the options that take its place');
    const rule = /\n\.alpha-badge \{([^}]*)\}/.exec(await read())?.[1] ?? '';
    assert.doesNotMatch(rule, /position: absolute/, 'in the flow, not stuck on a corner');
    assert.match(rule, /var\(--font-meta\)/);
    assert.match(await read(), /\n\.hero-sub \{[^}]*var\(--font-body\)/, 'the shell\'s type');
    const tray = /<div class="ways">[\s\S]*?<\/div>/.exec(panel)?.[0] ?? '';
    assert.match(tray, /<p class="hero-legal"><a href="\/privacy">/, 'with the options, before anyone signs in');
    assert.equal(panel.match(/href="\/privacy"/g)?.length, 1);
    const invite = buildApp({ auth: { config: testAuthConfig({ ALPHA_INVITE_CODE: 'sesame' }) } });
    extra.push(invite);
    const closed = signInOf((await invite.inject({ method: 'GET', url: '/?lang=en' })).body);
    assert.match(/<form class="ways ways-invite"[\s\S]*?<\/form>/.exec(closed)?.[0] ?? '', /<a href="\/privacy">/);
  });

  test('one light on an arena: a single cone and our own arena art and ornament, and the sheen stands still on request', async () => {
    const html = (await bare.inject({ method: 'GET', url: '/?lang=en' })).body;
    const stage = /<div class="hero-stage own-title" aria-hidden="true">[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
    assert.match(stage, /<i class="stage-arena"><\/i>[\s\S]*<i class="stage-spot"><\/i>/);
    assert.doesNotMatch(stage, /stage-shafts/, 'no fan of stock shafts on the landing');
    const css = await read();
    assert.match(css, /url\("\/textures\/landing-arena\.svg"\)/);
    assert.match(css, /> h1::before,\s*main:has\(> \.hero-fan\) > h1::after \{[^}]*url\("\/textures\/landing-ornament\.svg"\)/);
    const still = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}\n/.exec(css)?.[1] ?? '';
    assert.match(still, /\.play::after[^{]*\{[^}]*animation: none;/, 'the sheen stands still');
  });
});

describe('the headline and the call to action', () => {
  test('one h1 on two lines and a one-line subhead; the brand is only in the shell; the long pitch is not in the hero', async () => {
    for (const [lang, say] of [['en', en], ['es', es]] as const) {
      const html = (await bare.inject({ method: 'GET', url: `/?lang=${lang}` })).body;
      assert.equal(html.match(/<h1[ >]/g)?.length, 1);
      assert.ok(html.includes(`<h1>${say['home.heading']} <small>${say['home.headingAccent']}</small></h1>`), lang);
      // The page draws its own title: it opts out of the shell's title band.
      assert.match(html, /<div class="hero-stage own-title" aria-hidden="true">/);
      const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
      assert.doesNotMatch(main, /hero-lockup|hero-mark|brand-mark/, 'no second lockup under the shell');
      assert.equal(html.match(/class="brand-mark"/g)?.length, 1, 'our mark once, in the shell');
      assert.ok(html.includes(`<p class="hero-sub">${say['home.subhead']}</p>`), lang);
      const hero = html.slice(html.indexOf('<main'), html.indexOf('<ul class="hero-fan"'));
      assert.ok(!hero.includes(say['home.pitch']), 'the pitch is below the cards');
    }
  });

  test('one primary action, "Play free", that reveals the sign-in options in the page', async () => {
    const panel = signInOf((await bare.inject({ method: 'GET', url: '/?lang=en' })).body);
    assert.equal(panel.match(/class="cta cta-gold play"/g)?.length, 1);
    assert.ok(panel.includes(`<a class="cta cta-gold play" href="#sign-in-heading">${en['home.playFree']}</a>`), panel);
    assert.doesNotMatch(panel, /button-primary|cta-steel/, 'no other primary');
    // The target can take focus, so a keyboard or screen-reader user lands on the options.
    assert.ok(panel.includes(`<h2 id="sign-in-heading" tabindex="-1">${en['home.signInHeading']}</h2>`), panel);
    assert.ok(panel.indexOf('class="cta cta-gold play"') < panel.indexOf('class="ways"'), 'the options follow the action');
    assert.match(panel, /<p class="hero-legal"><a href="\/privacy">Read the privacy policy<\/a><\/p>/);
  });

  test('both providers are plain links of the same kind, each with its own mark: reachable without scripts', async () => {
    const panel = signInOf((await bare.inject({ method: 'GET', url: '/?lang=en' })).body);
    const discord = /<a class="way way-discord" href="\/auth\/discord">Sign in with Discord<svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><\/a>/.exec(panel);
    const google = /<a class="way way-google" href="\/auth\/google">Sign in with Google<svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><\/a>/.exec(panel);
    assert.ok(discord, 'Discord');
    assert.ok(google, 'Google');
    // Google's mark keeps its four colours; Discord's is one colour (white, set by the stylesheet).
    for (const colour of ['#4285F4', '#34A853', '#FBBC05', '#EA4335']) assert.ok(google[0].includes(`fill="${colour}"`), colour);
    assert.doesNotMatch(discord[0], /fill="#/);
    assert.doesNotMatch(panel, /<script|hx-|onclick/, 'nothing here needs a script');
  });

  test('the options are folded away only where the stylesheet can unfold them, and stay put under reduced motion', async () => {
    const css = await readFile(new URL('../../public/css/pages.css', import.meta.url), 'utf8');
    const guarded = /@supports selector\(:has\(\*\)\) \{([\s\S]*?)\n\}\n/.exec(css)?.[1] ?? '';
    assert.match(guarded, /\.sign-in:not\(:has\(:target\)\) \.ways \{[^}]*visibility: hidden;/, 'folded until the action targets them');
    assert.match(guarded, /\.sign-in:has\(:target\) \.play \{[^}]*display: none;/, 'unfolded, the options take the place of the action');
    const outside = css.replace(/@supports selector\(:has\(\*\)\) \{[\s\S]*?\n\}\n/, '');
    assert.doesNotMatch(outside, /\.ways \{[^}]*(visibility: hidden|display: none)/, 'never hidden without :has()');
    const still = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}\n/.exec(css)?.[1] ?? '';
    assert.match(still, /\.hero-fan[^{]*\{[^}]*animation: none;/, 'no deal, no foil sweep');
    assert.match(still, /\.hero-stage[^{]*\{[^}]*animation: none;/, 'no drifting dust or haze');
  });

  test('a provider that is not configured is shown as unavailable, not as a link', async () => {
    const server = buildApp({ auth: { config: testAuthConfig({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' }) } });
    extra.push(server);
    const panel = signInOf((await server.inject({ method: 'GET', url: '/?lang=en' })).body);
    assert.match(panel, /href="\/auth\/discord"/);
    assert.doesNotMatch(panel, /href="\/auth\/google"/);
    assert.match(panel, /<span class="way way-google" aria-disabled="true">Sign in with Google \(unavailable\)</);
  });

  test('the alpha badge tells the truth: closed alpha, and invite only when an invite code is required', async () => {
    const open = signInOf((await bare.inject({ method: 'GET', url: '/?lang=en' })).body);
    assert.ok(open.includes(`<p class="alpha-badge">${en['home.alpha']}</p>`), open);
    assert.doesNotMatch(open, /name="invite"/);
    const server = buildApp({ auth: { config: testAuthConfig({ ALPHA_INVITE_CODE: 'sesame' }) } });
    extra.push(server);
    for (const [lang, say] of [['en', en], ['es', es]] as const) {
      const closed = signInOf((await server.inject({ method: 'GET', url: `/?lang=${lang}` })).body);
      assert.ok(closed.includes(`<p class="alpha-badge">${say['home.alphaInviteOnly']}</p>`), lang);
      assert.equal(closed.match(/class="cta cta-gold play"/g)?.length, 1, 'still one primary action');
      assert.match(closed, /<input class="input" id="invite" name="invite"[^>]*aria-describedby="invite-hint">/);
      assert.match(closed, /<button class="way way-discord" type="submit" formaction="\/auth\/discord">/);
      assert.match(closed, /<button class="way way-google" type="submit" formaction="\/auth\/google">/);
      assert.match(closed, /<a href="\/privacy">/);
    }
    assert.equal(en['home.alpha'], 'Closed alpha');
    assert.equal(en['home.alphaInviteOnly'], 'Closed alpha: invite only');
  });
});

describe('the page stylesheet keeps its materials to itself', () => {
  const read = (name: string) => readFile(new URL(`../../public/css/${name}.css`, import.meta.url), 'utf8');
  const declared = (css: string) => new Set([...css.matchAll(/(?:^|[;{\s])(--[\w-]+)\s*:/g)].map((m) => m[1] ?? ''));

  test('no custom property at a global scope, and none named like one of the shell or the tokens', async () => {
    const pages = await read('pages');
    for (const [, before = '', body = ''] of pages.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = before.replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (/(^|,)\s*(:root|html|body)\s*(,|$)/.test(selector)) assert.doesNotMatch(body, /--[\w-]+\s*:/, `global custom property in "${selector}"`);
    }
    const shell = new Set([...declared(await read('tokens')), ...declared(await read('base'))]);
    assert.ok(shell.has('--gold') && shell.has('--stage') && shell.has('--plate'), 'the shell and token names are read');
    // The one shared contract: whatever an icon sits on names the colour its knock-out shows (`--knock`).
    assert.deepEqual([...declared(pages)].filter((name) => shell.has(name)), ['--knock']);
    // A registration is global by nature: only names of this page's own, never the card's or the shell's.
    const registered = [...pages.matchAll(/@property\s+(--[\w-]+)/g)].map((m) => m[1] ?? '');
    for (const name of registered) assert.match(name, /^--fan-/, name);
  });

  test('the gold and steel of the stage are declared under the pages that have a stage, and used with a token fallback', async () => {
    const pages = await read('pages');
    const root = /\nmain:has\(> \.hero-stage\) \{([^}]*)\}/.exec(pages)?.[1] ?? '';
    for (const name of ['--stage-gold', '--stage-gold-shadow', '--stage-gold-ink', '--stage-steel', '--stage-steel-shadow', '--stage-steel-ink']) {
      assert.match(root, new RegExp(`\\n  ${name}: `), name);
    }
    assert.doesNotMatch(pages, /--gold-plate|--steel-plate|--gold-ink|--steel-ink/, 'the old global names are gone');
    assert.match(pages, /\.cta-gold \{[^}]*background: var\(--stage-gold, var\(--gold\)\);[^}]*color: var\(--stage-gold-ink, var\(--stage\)\);/);
  });
});

describe('the signed-in home', () => {
  test('one primary action to the competitions, the account and sign-out next to it, and the same cards', async () => {
    const browser = await signIn(app, 'Aria Voss');
    const html = (await browser.get('/?lang=en')).body;
    assert.match(html, /Signed in as <strong>Aria Voss<\/strong>/);
    assert.equal(html.match(/class="cta cta-gold"/g)?.length, 1);
    assert.match(html, /<a class="cta cta-gold" href="\/competitions">/);
    assert.match(html, /<a class="cta cta-quiet" href="\/account">/);
    assert.match(html, /<form method="post" action="\/auth\/sign-out">\s*<input type="hidden" name="_csrf" value="[^"]+">\s*<button class="cta cta-quiet" type="submit">Sign out<\/button>/);
    assert.doesNotMatch(html, /href="\/auth\/(discord|google)"/);
    assert.deepEqual(tiersOf(fanOf(html).cards), FAN);
    assert.match(html, /<div class="hero-stage own-title" aria-hidden="true">/);
    assert.doesNotMatch(html, /hero-lockup|hero-mark/);
  });
});

describe('competition cards', () => {
  test('a competition with a logo shows it on a plate with its name as text; one without keeps our emblem', async () => {
    const browser = await signIn(app, 'Logo Reader');
    const html = (await browser.get('/competitions?lang=en')).body;
    const cards = html.split('<li class="panel competition ').slice(1);
    assert.equal(cards.length, 3);
    const [lec = '', les = '', lgc = ''] = cards;
    assert.match(lec, new RegExp(`<span class="competition-plate"><img src="/competitions/${LEC}" alt="" width="384" height="165"`));
    assert.match(lec, /<h2>LEC<\/h2>/);
    assert.doesNotMatch(lec, /class="emblem"/);
    assert.match(les, /<span class="emblem" aria-hidden="true"><span>LES<\/span><\/span>/);
    assert.doesNotMatch(les, /<img/);
    assert.match(les, /<h2>LES<\/h2>/);
    assert.match(lgc, /<span class="emblem" aria-hidden="true"><span>LGC<\/span><\/span>/);
    assert.doesNotMatch(lgc, /<img/);
    assert.match(lgc, /<h2>LGC Rising<\/h2>/);
  });

  test('with the logos switched off every competition keeps the emblem, and joining stays a form with its token', async () => {
    const server = await startApp(testDb.sql, clock, { competitionLogosDir, competitionLogos: { enabled: false, withhold: new Set<string>() } });
    extra.push(server);
    const browser = await signIn(server, 'Emblem Reader');
    const html = (await browser.get('/competitions?lang=en')).body;
    assert.doesNotMatch(html, /competition-plate/);
    assert.equal(html.match(/<span class="emblem" aria-hidden="true">/g)?.length, 3);
    assert.match(html, /<form method="post" action="\/competitions\/lec\/join">\s*<input type="hidden" name="_csrf" value="[^"]+">\s*<button class="button button-block button-primary" type="submit">Join LEC<\/button>/);
    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    const joined = (await browser.get('/competitions?lang=en')).body;
    assert.match(joined, /<a class="button button-primary" href="\/c\/lec\/lineup">Open LEC<\/a>/);
    assert.ok(textOf(joined).includes(en['competitions.joined']));
  });
});
