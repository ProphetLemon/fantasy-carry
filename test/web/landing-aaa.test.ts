/**
 * E7 (odd/tasks/aaa-visual.md): the landing's hero, the signed-in home and the competition cards. The hero sells the
 * card component with real cards of the roster in rising tiers, offers one sign-in object with both providers at the
 * same prominence, and says the truth about the alpha. A competition shows its logo (ADR 0015) or our own emblem.
 * No network: sign-in goes through the fake provider and the logos folder is a temporary one.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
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

describe('the headline and the call to action', () => {
  test('one h1 on two lines, our own lockup and a one-line subhead; the long pitch is not in the hero', async () => {
    for (const [lang, say] of [['en', en], ['es', es]] as const) {
      const html = (await bare.inject({ method: 'GET', url: `/?lang=${lang}` })).body;
      assert.equal(html.match(/<h1[ >]/g)?.length, 1);
      assert.ok(html.includes(`<h1>${say['home.heading']} <small>${say['home.headingAccent']}</small></h1>`), lang);
      const lockup = /<p class="hero-lockup"[\s\S]*?<\/p>/.exec(html)?.[0] ?? '';
      assert.match(lockup, /<span class="hero-mark" aria-hidden="true">FC<\/span>/);
      assert.ok(lockup.includes(say['site.name']));
      assert.doesNotMatch(lockup, /<img/, 'our brand only: no logo of anyone else in the lockup');
      assert.ok(html.includes(`<p class="hero-sub">${say['home.subhead']}</p>`), lang);
      const hero = html.slice(html.indexOf('<main'), html.indexOf('<ul class="hero-fan"'));
      assert.ok(!hero.includes(say['home.pitch']), 'the pitch is below the cards');
    }
  });

  test('one sign-in object: both providers at the same prominence, each with its mark, and the privacy link as small text', async () => {
    const panel = signInOf((await bare.inject({ method: 'GET', url: '/?lang=en' })).body);
    assert.equal(panel.match(/class="console"/g)?.length, 1);
    assert.ok(panel.includes(`<h2 id="sign-in-heading">${en['home.playFree']}</h2>`));
    const discord = /<a class="provider provider-discord" href="\/auth\/discord">Sign in with Discord<svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><\/a>/.exec(panel);
    const google = /<a class="provider provider-google" href="\/auth\/google">Sign in with Google<svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><\/a>/.exec(panel);
    assert.ok(discord, 'Discord');
    assert.ok(google, 'Google');
    // Google's mark keeps its four colours; Discord's is one colour (white on blurple, set by the stylesheet).
    for (const colour of ['#4285F4', '#34A853', '#FBBC05', '#EA4335']) assert.ok(google[0].includes(`fill="${colour}"`), colour);
    assert.doesNotMatch(discord[0], /fill="#/);
    assert.doesNotMatch(panel, /button-primary/, 'no default button');
    assert.match(panel, /<p class="hero-legal"><a href="\/privacy">Read the privacy policy<\/a><\/p>/);
  });

  test('a provider that is not configured is shown as unavailable, not as a link', async () => {
    const server = buildApp({ auth: { config: testAuthConfig({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' }) } });
    extra.push(server);
    const panel = signInOf((await server.inject({ method: 'GET', url: '/?lang=en' })).body);
    assert.match(panel, /href="\/auth\/discord"/);
    assert.doesNotMatch(panel, /href="\/auth\/google"/);
    assert.match(panel, /<span class="provider provider-google" aria-disabled="true">Sign in with Google \(unavailable\)</);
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
      assert.match(closed, /<input class="input" id="invite" name="invite"[^>]*aria-describedby="invite-hint">/);
      assert.match(closed, /<button class="provider provider-discord" type="submit" formaction="\/auth\/discord">/);
      assert.match(closed, /<button class="provider provider-google" type="submit" formaction="\/auth\/google">/);
      assert.match(closed, /<a href="\/privacy">/);
    }
    assert.equal(en['home.alpha'], 'Closed alpha');
    assert.equal(en['home.alphaInviteOnly'], 'Closed alpha: invite only');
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
  });
});

describe('competition cards', () => {
  test('a competition with a logo shows it on a plate with its name as text; one without keeps our emblem', async () => {
    const browser = await signIn(app, 'Logo Reader');
    const html = (await browser.get('/competitions?lang=en')).body;
    const cards = html.split('<li class="panel competition ').slice(1);
    assert.equal(cards.length, 2);
    const [lec = '', les = ''] = cards;
    assert.match(lec, new RegExp(`<span class="competition-plate"><img src="/competitions/${LEC}" alt="" width="384" height="165"`));
    assert.match(lec, /<h2>LEC<\/h2>/);
    assert.doesNotMatch(lec, /class="emblem"/);
    assert.match(les, /<span class="emblem" aria-hidden="true"><span>LES<\/span><\/span>/);
    assert.doesNotMatch(les, /<img/);
    assert.match(les, /<h2>LES<\/h2>/);
  });

  test('with the logos switched off every competition keeps the emblem, and joining stays a form with its token', async () => {
    const server = await startApp(testDb.sql, clock, { competitionLogosDir, competitionLogos: { enabled: false, withhold: new Set<string>() } });
    extra.push(server);
    const browser = await signIn(server, 'Emblem Reader');
    const html = (await browser.get('/competitions?lang=en')).body;
    assert.doesNotMatch(html, /competition-plate/);
    assert.equal(html.match(/<span class="emblem" aria-hidden="true">/g)?.length, 2);
    assert.match(html, /<form method="post" action="\/competitions\/lec\/join">\s*<input type="hidden" name="_csrf" value="[^"]+">\s*<button class="button button-block button-primary" type="submit">Join LEC<\/button>/);
    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    const joined = (await browser.get('/competitions?lang=en')).body;
    assert.match(joined, /<a class="button button-primary" href="\/c\/lec\/lineup">Open LEC<\/a>/);
    assert.ok(textOf(joined).includes(en['competitions.joined']));
  });
});
