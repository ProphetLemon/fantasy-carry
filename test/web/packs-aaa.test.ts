/**
 * E4, packs and the reveal (odd/tasks/aaa-visual.md): the opened pack is a stage, not a confirmation page. One
 * headline with the count and a tally by rarity instead of a sentence, the sentence kept for assistive technology,
 * the best card in the middle and turned last, one primary action, a calm path for reduced motion, and the legal line
 * on every packs page but never inside the stage. Everything goes through the HTTP surface.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { listPacks } from '../../src/packs/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedPacks } from '../packs/helpers.ts';
import { Browser, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

const DAY1 = new Date('2027-01-10T12:00:00Z');

function say(key: MessageKey, vars: Record<string, string> = {}, catalog: Record<MessageKey, string> = en): string {
  return Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), catalog[key]);
}

let testDb: TestDb;
let app: FastifyInstance;
const clock: Clock = { now: DAY1 };
let counter = 0;

/** A signed-in member of the LEC with its unopened welcome pack (1 Blue player, 2 Green players, 1 Green item). */
async function member(): Promise<{ browser: Browser; userId: number; packId: number }> {
  const name = `e4user${counter++}`;
  const browser = await signIn(app, name);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name} order by id desc limit 1`;
  const userId = row?.id ?? assert.fail(`no user ${name}`);
  const [pack] = await listPacks(testDb.sql, { userId, competitionSlug: 'lec' });
  return { browser, userId, packId: pack?.id ?? assert.fail('no welcome pack') };
}

/** The same member after opening the welcome pack: the page with the reveal and the page without it. */
async function opened(): Promise<{ browser: Browser; userId: number; packId: number; reveal: string; plain: string }> {
  const user = await member();
  const res = await user.browser.post(`/c/lec/packs/${user.packId}/open`, { reveal: '1' });
  assert.equal(res.headers.location, `/c/lec/packs/${user.packId}?reveal=1`);
  const reveal = (await user.browser.get(`/c/lec/packs/${user.packId}?reveal=1`)).body;
  const plain = (await user.browser.get(`/c/lec/packs/${user.packId}`)).body;
  return { ...user, reveal, plain };
}

/** The stage: one section, with nothing nested that closes it early. */
function stageOf(html: string): string {
  return /<section class="unbox own-title[\s\S]*?<\/section>/.exec(html)?.[0] ?? assert.fail('no stage');
}

const mainOf = (html: string) => /<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? assert.fail('no main');

/** The seats of the reveal, in the order they are drawn: their classes and their inner HTML. */
function seatsOf(html: string): { classes: string[]; html: string }[] {
  return [...html.matchAll(/<li class="reveal-slot"><span class="(reveal-seat[^"]*)">([\s\S]*?)<\/li>/g)].map((m) => ({
    classes: (m[1] ?? '').split(' '),
    html: m[2] ?? '',
  }));
}

const css = async () => (await app.inject({ method: 'GET', url: '/css/packs.css' })).body;

/** Everything the stylesheet says for reduced motion, as one string. */
async function reducedRules(): Promise<string> {
  return [...(await css()).matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1] ?? '').join('\n');
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  await seedPacks(testDb.sql);
  app = await startApp(testDb.sql, clock);
});

after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

describe('the opened pack is a stage (E4)', () => {
  test('one headline with the count and a tally by rarity with the tier icons, in English and in Spanish', async () => {
    const { browser, packId, plain } = await opened();
    const stage = stageOf(plain);
    const headline = /<h2[^>]*class="unbox-count"[^>]*>([\s\S]*?)<\/h2>/.exec(stage)?.[1] ?? assert.fail(stage);
    assert.match(headline, /<b class="unbox-num">4<\/b>/, 'the count is a numeral badge');
    assert.equal(textOf(headline), `4 ${say('pack.new.other')}`);
    assert.equal(textOf(headline), '4 new cards');

    const tally = /<ul class="tally"[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/ul>/.exec(stage) ?? assert.fail(stage);
    assert.equal(tally[1], say('pack.tally'));
    const chips = [...(tally[2] ?? '').matchAll(/<li class="tally-chip t([1-5])">([\s\S]*?)<\/li>/g)].map((m) => ({
      tier: m[1],
      icon: /<use href="#([\w-]+)">/.exec(m[2] ?? '')?.[1],
      text: textOf(m[2] ?? ''),
    }));
    // Highest tier first; cards before items.
    assert.deepEqual(chips, [
      { tier: '3', icon: 't3', text: `1 ${say('tier.3')}` },
      { tier: '2', icon: 't2', text: `2 ${say('tier.2')}` },
      { tier: '2', icon: 't2', text: `1 ${say('item.tier', { tier: say('tier.2') })}` },
    ]);

    const spanish = stageOf((await browser.get(`/c/lec/packs/${packId}?lang=es`)).body);
    assert.ok(textOf(spanish).includes(`4 ${say('pack.new.other', {}, es)}`), textOf(spanish));
    assert.ok(spanish.includes(`aria-label="${say('pack.tally', {}, es)}"`));
  });

  test('the sentence that lists the contents is kept for screen readers and is no longer a banner', async () => {
    const { userId, plain, reveal } = await opened();
    const [pack] = await listPacks(testDb.sql, { userId, competitionSlug: 'lec' });
    const players = await testDb.sql<{ id: number; name: string }[]>`select id, display_name as name from players`;
    for (const html of [plain, reveal]) {
      const summary = /<p class="visually-hidden" id="pack-summary">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? assert.fail('no summary');
      const text = textOf(summary);
      assert.ok(text.startsWith(`${say('pack.openedTitle')}: `), text);
      for (const entry of pack?.contents?.cards ?? assert.fail('no contents')) {
        if (entry.kind === 'card' && entry.card.kind === 'player') {
          const id = entry.card.playerId;
          const name = players.find((player) => player.id === id)?.name ?? assert.fail('no player');
          assert.ok(text.includes(`${name} (`), `${name}: ${text}`);
        }
      }
      assert.ok(text.includes(`${say('item.tier', { tier: say('tier.2') })}: `), text);
      assert.doesNotMatch(stageOf(html), /class="notice"/, 'no prose banner in the stage');
      // The cards themselves are still a labelled list.
      assert.match(html, new RegExp(`<ol class="reveal[^"]*" aria-label="${say('pack.contents')}"`));
    }
  });

  test('the best card sits in the middle, is marked once and is turned last; the item is an item card in the same row', async () => {
    const { plain, reveal } = await opened();
    for (const html of [plain, reveal]) {
      const seats = seatsOf(html);
      assert.equal(seats.length, 4);
      // Blue player in the middle (the left of the two middle seats of four), the Green players around it, the item last.
      assert.deepEqual(seats.map((seat) => seat.classes.filter((name) => /^(t\d|is-best|x-\w+|seq-\d)$/.test(name)).join(' ')), [
        't2 x-m1 seq-2',
        't3 x-0 seq-4 is-best',
        't2 x-p1 seq-3',
        't2 x-p2 seq-1',
      ]);
      assert.match(seats[1]?.html ?? '', /<span class="card t3/);
      assert.match(seats[0]?.html ?? '', /<span class="card t2/);
      assert.match(seats[2]?.html ?? '', /<span class="card t2/);
      assert.match(seats[3]?.html ?? '', /<span class="reveal-face"><span class="item t2/, 'the item partial, in the row');
    }
    for (const html of [plain, reveal]) {
      assert.equal(html.match(/<span class="reveal-fx" aria-hidden="true"><i><\/i><\/span><\/span><\/li>/g)?.length, 4, 'one light layer per seat, hidden from assistive technology');
    }
    // Only the page that plays the reveal has card backs and the pack that opens.
    assert.equal(reveal.match(/class="card-back"/g)?.length, 4);
    assert.match(stageOf(reveal), /<section class="unbox own-title unbox-go"/);
    assert.match(stageOf(reveal), /<span class="unbox-pack" aria-hidden="true">/);
    assert.doesNotMatch(plain, /unbox-go|unbox-pack|card-back/);
  });

  test('showing the best card first on the page does not change what the pack holds', async () => {
    const { browser, userId, packId } = await opened();
    const read = async () => (await listPacks(testDb.sql, { userId, competitionSlug: 'lec' }))[0]?.contents ?? assert.fail('no contents');
    const stored = await read();
    assert.deepEqual(stored.cards.map((card) => `${card.kind}:${card.tier}`), ['card:blue', 'card:green', 'card:green', 'item:green']);
    await browser.get(`/c/lec/packs/${packId}`);
    await browser.get(`/c/lec/packs/${packId}?reveal=1`);
    assert.deepEqual(await read(), stored);
  });

  test('one primary action under the row, the others are ghost buttons of the shared family; the skip link is only on the reveal', async () => {
    const { packId, plain, reveal } = await opened();
    for (const html of [plain, reveal]) {
      const main = mainOf(html);
      const primary = main.match(/<a class="button button-primary[^"]*"[^>]*>/g) ?? [];
      assert.equal(primary.length, 1, 'one primary action');
      assert.match(primary[0] ?? '', /href="\/c\/lec\/lineup"/);
      assert.equal(main.match(/class="button button-small[" ]/g)?.length, html === reveal ? 3 : 2, 'the others are small buttons of the shared family');
      const actions = /<div class="unbox-actions">([\s\S]*?)<\/div>/.exec(main)?.[1] ?? assert.fail('no actions');
      assert.ok(actions.indexOf('button-primary') < actions.indexOf('unbox-links'), 'the primary action comes first');
      const links = /<ul class="unbox-links">([\s\S]*?)<\/ul>/.exec(actions)?.[1] ?? assert.fail('no links');
      assert.deepEqual([...links.matchAll(/<a class="button button-small" href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]), [
        ['/c/lec/cards', say('pack.toCards')],
        ['/c/lec/packs', say('packs.back')],
      ]);
      assert.ok(stageOf(html).indexOf('class="reveal') < stageOf(html).indexOf('unbox-actions'), 'under the row');
    }
    assert.match(reveal, new RegExp(`<a class="button button-small unbox-skip" href="/c/lec/packs/${packId}">${say('pack.skip')}</a>`));
    assert.doesNotMatch(plain, /unbox-skip/);
  });

  test('the legal line stays on every packs page and is never inside the stage', async () => {
    const user = await member();
    const list = (await user.browser.get('/c/lec/packs')).body;
    const sealed = (await user.browser.get(`/c/lec/packs/${user.packId}`)).body;
    const { plain, reveal } = await opened();
    for (const [name, html] of [['list', list], ['sealed', sealed], ['opened', plain], ['reveal', reveal]] as const) {
      const main = mainOf(html);
      assert.equal(main.split(`<p class="pack-legal">${say('packs.noTrade')}</p>`).length - 1, 1, `${name}: once, in main`);
      assert.ok(main.trimEnd().endsWith(`<p class="pack-legal">${say('packs.noTrade')}</p>\n  </main>`), `${name}: the last thing of the page`);
    }
    for (const html of [sealed, plain, reveal]) assert.ok(!stageOf(html).includes(say('packs.noTrade')), 'not in the stage');
    assert.doesNotMatch(list, /<section class="unbox/);
  });
});

describe('the sealed pack and the list speak the same language (E4)', () => {
  test('a sealed pack is one object with its name and count, one primary action and a plain way to open it', async () => {
    const { browser, packId } = await member();
    const sealed = (await browser.get(`/c/lec/packs/${packId}`)).body;
    const stage = stageOf(sealed);
    assert.match(stage, /<section class="unbox own-title unbox-sealed"/);
    const object = /<span class="pack card pack-welcome" aria-hidden="true">[\s\S]*?<\/span><\/span><\/span>/.exec(stage)?.[0] ?? assert.fail(stage);
    assert.ok(textOf(object).includes(say('packs.source.welcome')) && textOf(object).includes('4'), textOf(object));
    assert.ok(textOf(stage).includes(say('pack.sealed')), 'still said in words');
    assert.ok(textOf(stage).includes(say('packs.reason.welcome', { name: 'LEC' })));
    assert.match(stage, new RegExp(`<form method="post" action="/c/lec/packs/${packId}/open"`));
    assert.equal(stage.match(/class="button button-primary[^"]*"/g)?.length, 1);
    assert.match(stage, new RegExp(`<button class="button button-primary[^"]*" type="submit" name="reveal" value="1">${say('packs.open')}`));
    assert.match(stage, new RegExp(`<button class="pack-plain" type="submit" name="reveal" value="0">${say('packs.openPlain')}`));
    assert.match(stage, new RegExp(`<a class="button button-small" href="/c/lec/packs">${say('packs.back')}</a>`));
  });

  test('the list draws every unopened pack as the same object, by source, and keeps both ways to open it', async () => {
    const { browser, packId } = await member();
    const list = (await browser.get('/c/lec/packs')).body;
    assert.equal(list.match(/<span class="pack card pack-welcome" aria-hidden="true">/g)?.length, 1);
    assert.match(list, new RegExp(`<form method="post" action="/c/lec/packs/${packId}/open"`));
    assert.match(list, new RegExp(`<button class="button button-primary[^"]*" type="submit" name="reveal" value="1">${say('packs.open')}`));
    assert.match(list, new RegExp(`<button class="pack-plain" type="submit" name="reveal" value="0">${say('packs.openPlain')}`));
    assert.ok(textOf(list).includes(say('packs.reason.welcome', { name: 'LEC' })));
  });

  test('the daily card is drawn on a seat of its own and turned once when it is claimed', async () => {
    const { browser } = await member();
    assert.equal((await browser.post('/c/lec/packs/daily', {})).headers.location, '/c/lec/packs?claimed=1');
    const claimed = (await browser.get('/c/lec/packs?claimed=1')).body;
    assert.match(claimed, /<ol class="reveal reveal-go"/);
    assert.deepEqual(seatsOf(claimed).map((seat) => seat.classes.filter((name) => /^(is-best|x-\w+|seq-\d)$/.test(name)).join(' ')), ['x-0 seq-1 is-best']);
    assert.equal(claimed.match(/class="card-back"/g)?.length, 1);
    const later = (await browser.get('/c/lec/packs')).body;
    assert.match(later, /<ol class="reveal"/);
    assert.equal(seatsOf(later).length, 1);
    assert.doesNotMatch(later, /reveal-go|class="card-back"/);
  });
});

describe('motion, reduced motion and forced colors (E4)', () => {
  test('the reveal is CSS only: the pack opens, the cards are dealt and turned in order, the best one after a beat', async () => {
    const sheet = await css();
    assert.match(sheet, /\.unbox-go \.unbox-pack\s*\{[^}]*animation:/, 'the pack opens');
    assert.match(sheet, /\.unbox-go \.reveal-seat\s*\{[^}]*animation:/, 'the cards are dealt');
    assert.match(sheet, /\.reveal-go \.card-back\s*\{[^}]*animation:/);
    assert.match(sheet, /\.reveal-go \.reveal-face\s*\{[^}]*animation:/);
    for (const seq of [1, 2, 3, 4, 5, 6]) assert.match(sheet, new RegExp(`\\.seq-${seq}\\s*\\{[^}]*--turn:`), `seq-${seq} has its moment`);
    assert.match(sheet, /\.is-best\s*\{[^}]*--beat:/, 'the best card waits a beat');
    // Easing with weight: an overshoot (a control point above 1), never linear.
    assert.match(sheet, /cubic-bezier\([^)]*,\s*1\.\d+\s*,[^)]*\)/);
    for (const url of ['/js/app.js', '/js/motion.js']) {
      // The reveal's own hooks (`.unbox`; the lineup's `.stage` in app.js is a different component).
      assert.doesNotMatch((await app.inject({ method: 'GET', url })).body, /reveal|unbox|pack-sealed|\bpack\b/, `${url} knows nothing of the reveal`);
    }
  });

  test('reduced motion: no pack, no backs, no dealing, no sweep or particles; everything is simply there', async () => {
    const reduced = await reducedRules();
    assert.match(reduced, /\.unbox-pack[^{]*\{[^}]*display: none/);
    assert.match(reduced, /\.reveal-go \.card-back\s*\{[^}]*display: none/);
    assert.match(reduced, /\.reveal-go \.reveal-face[^{]*\{[^}]*animation: none/);
    assert.match(reduced, /\.reveal-seat[^{]*\{[^}]*animation: none/);
    assert.match(reduced, /\.reveal-fx[^{]*\{[^}]*animation: none/, 'the rays, the sweep and the particles rest');
    assert.match(reduced, /\.unbox-head[^{]*\{[^}]*animation: none/, 'the headline does not wait for an animation that never plays');
    assert.match(reduced, /\.unbox-actions[^{]*\{[^}]*animation: none/);
    assert.match(reduced, /\.unbox-skip\s*\{[^}]*display: none/, 'nothing to skip');
    assert.match(reduced, /\.pack[^{]*\{[^}]*transform: none/, 'a sealed pack does not tilt');
  });

  test('forced colors: borders and system colors replace the materials, the headline is plain text', async () => {
    const forced = [...(await css()).matchAll(/@media \(forced-colors: active\)\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1] ?? '').join('\n');
    assert.match(forced, /\.pack-in\s*\{[^}]*border:/);
    assert.match(forced, /\.unbox-count[^{]*\{[^}]*color: CanvasText/);
    assert.match(forced, /\.reveal-fx[^{]*\{[^}]*display: none/);
  });

  test('targets are at least 44 px and their type at least 14 px: the ghost buttons, the plain open button and the skip link', async () => {
    const sheet = await css();
    const ghost = /\n\.unbox-links \.button,\n\.unbox-skip,\n\.pack-plain \{([^}]*)\}/.exec(sheet)?.[1] ?? assert.fail('no ghost button rule');
    assert.match(ghost, /min-height: 2\.75rem/);
    const size = Number(/font: \d+ ([\d.]+)rem/.exec(ghost)?.[1] ?? 0);
    assert.ok(size >= 0.875, `ghost buttons are ${size}rem`);
    assert.match(ghost, /var\(--font-card\)/, 'the display face');
  });

  test('the reward moment owns the first screen: the stage is as tall as the screen under the bar, the legal line comes after it', async () => {
    const sheet = await css();
    const stage = /\n\.unbox \{([^}]*)\}/.exec(sheet)?.[1] ?? assert.fail('no stage rule');
    assert.match(stage, /min-height: calc\(100svh - var\(--bar, 4rem\)\)/);
  });

  test('the item seat is the item card\'s own reveal variant: the stage overrides nothing inside it', async () => {
    const { plain } = await opened();
    assert.match(seatsOf(plain)[3]?.html ?? '', /<span class="reveal-face"><span class="item t2 item-reveal/);
    assert.doesNotMatch(await css(), /\.item(-[a-z]+)?\s*\{|\.item(-[a-z]+)?,/, 'packs.css styles no part of the item card');
  });

  test('the reflections are light only, with no captions: blurred, faded out within a quarter of the card, and never box-reflect', async () => {
    const sheet = await css();
    assert.doesNotMatch(sheet, /\.unbox \.reveal-face\s*\{[^}]*box-reflect/);
    const rule = /\.unbox \.reveal-face::after \{([^}]*)\}/.exec(sheet)?.[1] ?? assert.fail('no floor reflection');
    assert.match(rule, /content: ""/, 'no markup of the card is repeated');
    assert.match(rule, /filter: blur/);
    assert.match(rule, /mask:/, 'it fades out');
    const height = Number(/height: ([\d.]+)%/.exec(rule)?.[1] ?? 100);
    assert.ok(height <= 25, `reflection is ${height}% of the card`);
  });

  test('a dealt hand: the side cards are turned toward the middle and the pose stays under reduced motion', async () => {
    const sheet = await css();
    for (const [place, turn] of [['x-m2', '-7'], ['x-m1', '-4'], ['x-p1', '4'], ['x-p2', '7']]) {
      assert.match(sheet, new RegExp(`\\.unbox \\.${place} \\{[^}]*--pose:[^}]*rotate\\(${turn}deg\\)`), place);
    }
    assert.match(sheet, /\.unbox \.reveal-face,[^{]*\{[^}]*transform: var\(--pose/);
    assert.doesNotMatch(await reducedRules(), /\.reveal-go \.reveal-face\s*\{[^}]*transform: none/, 'the resting pose is not motion');
  });

  test('the count stands centred over the middle, the tally under it as gems in the tiers\' colours', async () => {
    const sheet = await css();
    assert.match(/\n\.unbox-head \{([^}]*)\}/.exec(sheet)?.[1] ?? '', /flex-direction: column/);
    const chip = /\n\.tally-chip \{([^}]*)\}/.exec(sheet)?.[1] ?? assert.fail('no chip rule');
    assert.match(chip, /var\(--tc\)/);
    const gem = /\n\.tally-chip b \{([^}]*)\}/.exec(sheet)?.[1] ?? assert.fail('no gem rule');
    assert.match(gem, /clip-path/, 'a cut gem');
    assert.ok(Number(/font-size: ([\d.]+)rem/.exec(gem)?.[1] ?? 0) >= 1.75, 'the numeral is large');
  });

  test('every rarity has its own light behind it, gray included, and a little dust', async () => {
    const sheet = await css();
    const base = /\n\.reveal-seat \{([^}]*)\}/.exec(sheet)?.[1] ?? '';
    for (const name of ['--rim', '--bloom']) assert.ok(Number(new RegExp(`${name}: ([\\d.]+);`).exec(base)?.[1] ?? 0) > 0, `${name} on gray`);
    assert.match(sheet, /\n\.reveal-fx \{[^}]*display: block/);
  });

  test('the showcase of the best seat: a burst, rays, a foil sweep and particles, all at rest under reduced motion', async () => {
    const sheet = await css();
    assert.match(sheet, /\n\.is-best > \.reveal-fx::before \{[^}]*animation: fx-rays/, 'rays turn behind it');
    // And come to rest: turning for good, the wide blurred, masked and blended rays held an opened pack at 46 fps on a
    // 6x-throttled CPU, 60 fps still (measured 2026-12-08).
    assert.doesNotMatch(sheet, /fx-rays[^;,]*\binfinite\b/, 'the rays come to rest');
    assert.match(sheet, /\n\.reveal-fx > i \{[^}]*animation: fx-sweep/, 'a band of light crosses the frame');
    assert.match(sheet, /\n\.reveal-fx::after \{[^}]*radial-gradient/, 'particles stand round the card');
    // They hold still: rising for good, they repainted and re-blurred every rich seat on every frame (2026-12-08).
    assert.doesNotMatch(sheet, /fx-motes/, 'the particles do not drift');
    const reduced = await reducedRules();
    assert.match(reduced, /\.reveal-fx::before,\s*\.reveal-fx::after,\s*\.reveal-fx > i[^{]*\{[^}]*animation: none/);
  });
});
