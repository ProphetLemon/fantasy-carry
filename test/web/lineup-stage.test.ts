/**
 * The lineup stage (odd/tasks/aaa-visual.md, E2): the help disclosure, the compact pack links, the cost capsule, the
 * segmented lock timer, the save state and the slot toggles. Everything here is server-rendered and works without
 * JavaScript; the script only folds the slots, ticks the timer and marks unsaved changes.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createEta } from '../../src/web/view.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec, WEEK2_LOCK } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { pickerOptions, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');
const WEEK2_LAST_HOUR = new Date(WEEK2_LOCK.getTime() - 42 * 60_000);
const WEEK2_LOCKED = new Date(WEEK2_LOCK.getTime() + 3_600_000);
const SLOTS = ['Top', 'Jungle', 'Mid', 'Bot', 'Support', 'coach'] as const;

const say = (key: MessageKey, vars: Record<string, string> = {}, catalog: Record<MessageKey, string> = en): string =>
  Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), catalog[key]);

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: WEEK2_OPEN };
let counter = 0;

async function member(): Promise<Browser> {
  const browser = await signIn(app, `stage-${counter++}`);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  return browser;
}

function formFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const name of ['tournamentId', 'weekLabel']) {
    fields[name] = new RegExp(`<input type="hidden" name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? assert.fail(`no ${name}`);
  }
  for (const name of SLOTS) fields[name] = pickerOptions(html, name)?.find((o) => o.selected)?.value ?? assert.fail(`no checked ${name}`);
  return fields;
}

/** The digits of the lock timer, cell by cell: [value, unit]. */
function digits(html: string): [string, string][] {
  const block = /<span class="lock-digits" aria-hidden="true" data-digits data-units="days,hrs,min,sec">([\s\S]*?)<\/span>\s*<\/p>/.exec(html)?.[1] ?? assert.fail('no digits');
  return [...block.matchAll(/<span class="lock-cell"><b>([^<]*)<\/b><i>([^<]*)<\/i><\/span>/g)].map((m) => [m[1] ?? '', m[2] ?? '']);
}

const stateOf = (html: string) => /<p class="save-state save-state-(\w+)"([^>]*)>([\s\S]*?)<\/p>/.exec(html) ?? assert.fail('no save state');

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  app = await startApp(testDb.sql, clock);
});

after(async () => {
  await app.close();
  await testDb.cleanup();
});

describe('lineup stage (E2)', () => {
  test('the rules sit behind a named disclosure that needs no JavaScript, and are written once', async () => {
    clock.now = WEEK2_OPEN;
    const html = (await (await member()).get('/c/lec/lineup')).body;
    const help = /<details class="help">\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/.exec(html) ?? assert.fail('no help disclosure');
    assert.ok(textOf(help[1] ?? '').includes(say('lineup.help')), 'the summary has a name in words');
    assert.ok(textOf(help[2] ?? '').includes(say('lineup.intro')));
    assert.equal(html.split(say('lineup.intro')).length - 1, 1, 'the rules are not repeated outside the disclosure');
  });

  test('what waits on the packs page is a compact link above the stage, not a notice', async () => {
    clock.now = WEEK2_OPEN;
    const html = (await (await member()).get('/c/lec/lineup')).body;
    const chips = [...html.matchAll(/<a class="loot-chip" href="\/c\/lec\/packs">([\s\S]*?)<\/a>/g)].map((m) => textOf(m[1] ?? ''));
    const packs = chips.find((chip) => chip.includes(say('notify.packs', { count: '1' }))) ?? assert.fail(`no welcome pack in ${chips.join(' | ')}`);
    // One call to action that carries the count; the sentence stays for assistive technology only.
    assert.ok(packs.includes(say('notify.openPack')), packs);
    assert.match(html, /<span class="visually-hidden">Unopened packs: 1\.<\/span> <b>Open pack<\/b>/);
    assert.doesNotMatch(html, /loot-count/);
    // The daily card, when one waits, is a chip of its own with its own action.
    const nav = { slug: 'lec', badge: 2, daily: true, unopened: 1 };
    const both = createEta().render('rewards-banner', { nav, t: (key: MessageKey) => en[key] });
    assert.equal(both.match(/<a class="loot-chip" href="\/c\/lec\/packs">/g)?.length, 2);
    const five = createEta().render('rewards-banner', { nav: { ...nav, unopened: 5 }, t: (key: MessageKey) => en[key] });
    assert.ok(textOf(five).includes(say('notify.openPacks', { count: '5' })), textOf(five));
    assert.ok(textOf(both).includes(`${say('notify.daily')} ${say('notify.dailyLink')}`), textOf(both));
    assert.equal(createEta().render('rewards-banner', { nav: { ...nav, badge: 0, daily: false, unopened: 0 }, t: (key: MessageKey) => en[key] }).trim(), '');
    assert.doesNotMatch(html, /<p class="notice">(?:(?!<\/p>)[\s\S])*Unopened packs/);
    assert.ok(html.indexOf('class="loot"') < html.indexOf('class="stage'), 'before the stage');
  });

  test('cost capsule: the numbers are text, the bar is filled to the value, and the states are told in words', () => {
    const eta = createEta();
    const meter = (value: number, state: string, note: string) =>
      eta.render('meter', { meter: { label: 'Cost', value, max: 48, fill: Math.min(value, 48), state, note } });
    const ok = meter(17, 'ok', '31 left');
    assert.match(ok, /<div class="meter">/);
    assert.ok(textOf(ok).includes('Cost 17 / 48') && textOf(ok).includes('31 left'), textOf(ok));
    assert.match(ok, /<svg class="meter-bar" viewBox="0 0 48 1" preserveAspectRatio="none" aria-hidden="true" focusable="false">/);
    const socket = 'stroke-dasharray="\\.74 \\.26" stroke-dashoffset="-\\.13"';
    assert.match(ok, new RegExp(`<path class="meter-sockets" ${socket} d="M0 \\.5H48"/>`), 'one socket a point, up to the cap');
    assert.doesNotMatch(ok, /meter-zone|meter-amber|meter-free/, 'what is left is only empty sockets, never a colour');
    assert.match(ok, new RegExp(`<path class="meter-fill" stroke="url\\(#meter-glow\\)" ${socket} d="M0 \\.5H17"/>`), 'one lit socket a point spent');
    assert.match(ok, new RegExp(`<path class="meter-edge" ${socket.replace('-\\.13', '-\\.13')} d="M16 \\.5H17"/>`), 'the last lit socket leads');
    assert.match(ok, /<p class="meter-note"><b>31<\/b><span> left<\/span><\/p>/, 'what is left stands out as a number');
    assert.doesNotMatch(ok, /<use href="#n-[ew]">/);

    const near = meter(47, 'near', '1 left');
    assert.match(near, /<div class="meter meter-near[ "]/);
    assert.match(near, /<path class="meter-fill" stroke="url\(#meter-glow\)" [^>]*d="M0 \.5H47"\/>/);
    assert.doesNotMatch(near, /<use href="#n-[ew]">/, 'a valid cost near the cap is not a warning');

    const over = meter(50, 'over', '2 over the cap');
    assert.match(over, /<div class="meter meter-over">/);
    assert.match(over, /<path class="meter-fill" stroke="url\(#meter-glow\)" [^>]*d="M0 \.5H48"\/>/, 'the bar never leaves its track');
    assert.match(over, /<use href="#n-e">/);
    assert.ok(textOf(over).includes('2 over the cap'));

    assert.doesNotMatch(meter(0, 'ok', '48 left'), /meter-fill/, 'nothing is drawn for a cost of 0');

    // One point left (or none) is a state of its own.
    assert.match(near, /<div class="meter meter-near meter-tight">/);
    assert.match(meter(48, 'near', '0 left'), /<div class="meter meter-near meter-tight">/);
    assert.match(meter(46, 'near', '2 left'), /<div class="meter meter-near">/);
    assert.doesNotMatch(over, /meter-tight/);
  });

  test('lock timer: segmented digits mirror the text countdown and stay out of the accessibility tree', async () => {
    clock.now = WEEK2_OPEN;
    const browser = await member();
    const open = (await browser.get('/c/lec/lineup')).body;
    assert.deepEqual(digits(open), [['05', 'days'], ['04', 'hrs'], ['00', 'min']]);
    assert.match(open, /<b class="lock-count visually-hidden" data-countdown="[^"]+" data-closed="Locked">5d 4h<\/b>/);

    // The last day before the lock is a state of its own (amber), between the calm timer and the last hour.
    assert.match(open, /<div class="lock" data-lock>/);
    clock.now = new Date(WEEK2_LOCK.getTime() - 5 * 3_600_000);
    const soon = (await browser.get('/c/lec/lineup')).body;
    assert.match(soon, /<div class="lock lock-soon" data-lock>/);
    assert.deepEqual(digits(soon), [['00', 'days'], ['05', 'hrs'], ['00', 'min']]);

    clock.now = WEEK2_LAST_HOUR;
    const hot = (await browser.get('/c/lec/lineup')).body;
    assert.match(hot, /<div class="lock lock-hot" data-lock>/);
    assert.deepEqual(digits(hot), [['42', 'min'], ['00', 'sec']], 'the last hour counts minutes and seconds');

    clock.now = WEEK2_LOCKED;
    const locked = (await browser.get('/c/lec/lineup')).body;
    assert.doesNotMatch(locked, /data-digits|lock-cell/);
    assert.match(locked, /<li class="board-slot t\d"><span class="slot-role t\d" aria-hidden="true">/, 'the locked coach slot keeps its plate');
    assert.match(locked, /<section class="stage stage-shut"/);
  });

  test('the save state is said on the stage: not saved, a draft with its empty slots, saved', async () => {
    clock.now = WEEK2_OPEN;
    const browser = await member();
    const fresh = (await browser.get('/c/lec/lineup')).body;
    const none = stateOf(fresh);
    // The stage carries the title of the page and the week; the page's own h1 stays for assistive technology.
    assert.match(fresh, /<p class="stage-title" aria-hidden="true"><b>LEC lineup<\/b><small>Week 2<\/small><\/p>/);
    assert.equal(fresh.match(/<h1[ >]/g)?.length, 1);
    // The save button says what it does to assistive technology and, at rest, shows the state of the save.
    const button = (html: string) => /<button class="button button-primary button-save" type="submit" id="save-lineup">([\s\S]*?)<\/button>/.exec(html)?.[1] ?? assert.fail('no save button');
    assert.match(button(fresh), new RegExp(`<span class="save-go">${say('lineup.save')}</span><span class="save-rest" aria-hidden="true">[\\s\\S]*${say('lineup.state.none')}</span>`));
    assert.equal(none[1], 'none');
    assert.ok(textOf(none[3] ?? '').includes(say('lineup.state.none')));
    assert.match(none[2] ?? '', new RegExp(`data-save-state data-dirty-text="${say('lineup.state.dirty')}"`));

    const partial = { ...formFields(fresh), Mid: String(seed.player('Alpha', 'Mid')), coach: String(seed.team.Alpha) };
    const draft = stateOf((await browser.post('/c/lec/lineup', partial)).body);
    assert.equal(draft[1], 'draft');
    assert.ok(textOf(draft[3] ?? '').includes(say('lineup.state.draft', { count: '4' })), textOf(draft[3] ?? ''));

    const full = {
      ...partial,
      Top: String(seed.player('Bravo', 'Top')),
      Jungle: String(seed.player('Charlie', 'Jungle')),
      Bot: String(seed.player('Bravo', 'Bot')),
      Support: String(seed.player('Charlie', 'Support')),
    };
    const done = await browser.post('/c/lec/lineup', full);
    assert.equal(done.statusCode, 200, textOf(done.body));
    const saved = stateOf(done.body);
    assert.match(done.body, new RegExp(`<span class="save-rest" aria-hidden="true"><svg[^>]*><use href="#lu"></use></svg>${say('lineup.state.saved')}<svg[^>]*><use href="#n-ok"></use></svg></span>`));
    assert.equal(saved[1], 'saved');
    assert.ok(textOf(saved[3] ?? '').includes(say('lineup.state.saved')));

    // A refused save leaves the choices on screen: the stage says they are not saved.
    const refused = await browser.post('/c/lec/lineup', { ...full, Top: String(seed.player('Alpha', 'Jungle')) });
    assert.equal(refused.statusCode, 422);
    const error = stateOf(refused.body);
    assert.equal(error[1], 'unsaved');
    assert.ok(textOf(error[3] ?? '').includes(say('lineup.state.dirty')));
  });

  test('every slot keeps its named toggle, now with a swap glyph, and its list carries the title of its bench', async () => {
    clock.now = WEEK2_OPEN;
    const html = (await (await member()).get('/c/lec/lineup')).body;
    const toggles = [...html.matchAll(/<button\b[^>]*data-slot-toggle[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1] ?? '');
    assert.equal(toggles.length, 6);
    for (const [index, toggle] of toggles.entries()) {
      const label = say(index === 5 ? 'slot.Coach' : (`slot.${SLOTS[index]}` as MessageKey));
      assert.match(toggle, /<svg class="icon" aria-hidden="true" focusable="false"><use href="#swap">/);
      assert.match(html, /<button class="button button-small slot-toggle t\d" type="button" data-slot-toggle/, 'the badge takes the tier of its card');
      assert.ok(textOf(toggle).includes(say('lineup.change')) && textOf(toggle).includes(label), textOf(toggle));
    }
    assert.match(html, /<symbol id="swap" viewBox="0 0 16 16">/, 'the glyph is drawn once');
    // The list of a slot names itself: the stylesheet shows it as the title of the open bench.
    const benches = [...html.matchAll(/<div class="picks" id="slot-\w+-picks" data-bench="([^"]*)">/g)].map((m) => m[1]);
    assert.equal(benches.length, 6);
    assert.equal(benches[0], `${say('slot.Top')}: ${say('lineup.choose')}`);
    assert.match(html, /<form class="stage-form" method="post" action="\/c\/lec\/lineup"[^>]*data-lineup-form>/);
    // The coach's slot carries a plate with its role; the group is already named by its legend.
    const plates = [...html.matchAll(/<span class="slot-role t\d" aria-hidden="true">([\s\S]*?)<\/span>/g)].map((m) => textOf(m[1] ?? ''));
    assert.deepEqual(plates, [say('slot.Coach')]);
    assert.ok(html.indexOf('class="slot-role ') > html.indexOf('id="slot-coach"'), 'inside the coach slot');
    // The week's results are one step from the save.
    assert.match(html, /<div class="save-bar">\s*<a class="button button-small stage-link" href="\/c\/lec\/weeks\/[^"]+">/);
  });

  test('what needs attention sits above the cards, so the action bar stays docked under the tray', async () => {
    clock.now = new Date('2027-01-15T12:00:00Z');
    const browser = await member();
    const week1 = (await browser.get('/c/lec/lineup')).body;
    assert.equal((await browser.post('/c/lec/lineup', { ...formFields(week1), Mid: String(seed.player('Alpha', 'Mid')) })).statusCode, 200);
    clock.now = WEEK2_OPEN;
    const html = (await browser.get('/c/lec/lineup')).body;
    const notes = html.indexOf('class="stage-notes"');
    assert.ok(notes > 0 && textOf(html).includes(say('lineup.copied')));
    assert.ok(notes < html.indexOf('<div class="board">'), 'notes before the tray');
    assert.match(html, /<\/fieldset>\s*<\/div>\s*<div class="save-bar">/, 'the bar follows the tray directly');
  });

  test('every new string exists in both catalogs', () => {
    const added: MessageKey[] = ['lineup.help', 'lineup.choose', 'lineup.state.none', 'lineup.state.draft', 'lineup.state.saved', 'lineup.state.dirty'];
    for (const key of added) {
      assert.ok(en[key].trim().length > 0, `en ${key}`);
      assert.ok(es[key].trim().length > 0, `es ${key}`);
      assert.notEqual(en[key], es[key], `${key} is translated`);
    }
    for (const key of ['lineup.unit.d', 'lineup.unit.h', 'lineup.unit.m', 'lineup.unit.s'] as MessageKey[]) {
      assert.ok(en[key].trim().length > 0 && es[key].trim().length > 0, key);
    }
  });

  test('stylesheet: no type under 11 px on the board, and its endless animations stop under reduced motion', async () => {
    const css = await readFile(new URL('../../public/css/board.css', import.meta.url), 'utf8');
    const sizes = [...css.matchAll(/font(?:-size)?:[^;{}]*?(\d*\.?\d+)(rem|px)/g)].map((m) => Number(m[1]) * (m[2] === 'rem' ? 16 : 1));
    assert.ok(sizes.length > 10, 'the board sets its own type');
    assert.ok(Math.min(...sizes) >= 11, `smallest type is ${Math.min(...sizes)} px`);
    assert.match(css, /font-family: var\(--font-card\)|var\(--font-card\)/, 'names and numbers use the card face');
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? assert.fail('no reduced-motion block');
    assert.match(reduced, /animation: none/);
    for (const name of [...css.matchAll(/animation: ([a-z-]+) [^;]*infinite/g)].map((m) => m[1] ?? '')) {
      assert.ok(css.includes(`@keyframes ${name}`), `${name} is defined`);
    }
    assert.doesNotMatch(css, /transition:\s*all\b/);
  });
});
