/**
 * Visual direction A (odd/tasks/visual-a.md, S1-S5): tokens, the card component, the lineup board with card-list
 * pickers (a radio group per slot), flags, lock states, and the CSP and page-weight constraints.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { addCardCopies } from '../../src/collection/index.ts';
import { addInventoryItems, listItemDefinitions, replaceItemCatalog } from '../../src/items/index.ts';
import { getLineupForWeek, saveLineup } from '../../src/lineups/index.ts';
import type { LineupInput } from '../../src/lineups/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createEta } from '../../src/web/view.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { addRosterCoaches, setHeadCoachEvents } from '../game/staff/staff-seed.ts';
import { seedLec, WEEK1_LOCK, WEEK2_LOCK } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { linkedStylesheets, readStyles, scriptPaths } from './helpers.ts';
import { elementById, pickerOptions, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const HOUR = 3_600_000;
const BEFORE_WEEK1 = new Date('2027-01-15T12:00:00Z');
/** Week 2 (Delta does not play) is the current week and still open. */
const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');
const WEEK2_LAST_HOUR = new Date(WEEK2_LOCK.getTime() - 42 * 60_000);
const WEEK2_LOCKED = new Date(WEEK2_LOCK.getTime() + HOUR);
const VERSION = '16.99.1';
const SLOTS = ['Top', 'Jungle', 'Mid', 'Bot', 'Support', 'coach'] as const;

const say = (key: MessageKey, vars: Record<string, string> = {}, catalog: Record<MessageKey, string> = en): string =>
  Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), catalog[key]);

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
let dir: string;
const clock: Clock = { now: WEEK2_OPEN };
let counter = 0;

async function member(): Promise<{ browser: Browser; userId: number }> {
  const name = `visual-${counter++}`;
  const browser = await signIn(app, name);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name}`;
  return { browser, userId: row?.id ?? assert.fail('user not created') };
}

const weekPath = (week: { tournamentId: number; weekLabel: string }) =>
  `/c/lec/weeks/${week.tournamentId}/${encodeURIComponent(week.weekLabel)}`;

/** The form fields a browser without JavaScript would submit: hidden inputs plus the checked radio of each group. */
function formFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const name of ['tournamentId', 'weekLabel']) {
    fields[name] = new RegExp(`<input type="hidden" name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? assert.fail(`no ${name}`);
  }
  for (const name of SLOTS) {
    fields[name] = pickerOptions(html, name)?.find((o) => o.selected)?.value ?? assert.fail(`no checked ${name}`);
  }
  return fields;
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  await testDb.sql`update player_game_stats set champion = 'Ahri' where player_id = ${seed.player('Alpha', 'Mid')}`;
  await addRosterCoaches(testDb.sql, seed, 'Alpha', ['Mithy']);
  await setHeadCoachEvents(testDb.sql, seed, 'Alpha', [{ name: 'Mithy', direction: 'join', date: '2027-01-10' }]);
  await addRosterCoaches(testDb.sql, seed, 'Bravo', ['Lopon', 'Kamikaze']);
  dir = await mkdtemp(join(tmpdir(), 'visual-a-'));
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({ version: VERSION, generatedAt: '2026-12-04T00:00:00.000Z', champions: { Ahri: { id: 'Ahri', file: 'Ahri.png' } } }),
  );
  app = await startApp(testDb.sql, clock, { championsDir: dir });
});

after(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
  await testDb?.cleanup();
});

describe('lineup board: card-list pickers (S3)', () => {
  test('each slot is a fieldset with a legend and one radio per roster card, grouped by name, with no select', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const html = (await browser.get('/c/lec/lineup')).body;
    assert.doesNotMatch(html, /<select|<option/);

    const fieldsets = [...html.matchAll(/<fieldset\b[^>]*>([\s\S]*?)<\/fieldset>/g)].map((m) => m[1] ?? '');
    assert.equal(fieldsets.length, 6, 'one fieldset per slot');
    const labels = ['slot.Top', 'slot.Jungle', 'slot.Mid', 'slot.Bot', 'slot.Support', 'slot.Coach'] as const;
    SLOTS.forEach((name, index) => {
      const fieldset = fieldsets[index] ?? '';
      const legend = /<legend\b[^>]*>([\s\S]*?)<\/legend>/.exec(fieldset)?.[1] ?? assert.fail(`${name}: no legend`);
      assert.equal(textOf(legend), say(labels[index]!), `${name}: the legend names the slot`);
      const inside = pickerOptions(fieldset, name) ?? assert.fail(`${name}: no radios in its fieldset`);
      assert.equal(inside.length, pickerOptions(html, name)?.length, `${name}: every radio of the group is in the fieldset`);
      // The empty choice plus one card per team of the roster (four teams).
      assert.deepEqual(inside.map((o) => o.value === '').filter(Boolean).length, 1, `${name}: one empty choice`);
      assert.equal(inside.filter((o) => o.value !== '').length, 4, name);
      assert.equal(inside.filter((o) => o.selected).length, 1, `${name}: exactly one radio is checked`);
      assert.equal(inside.find((o) => o.selected)?.value, '', `${name}: nothing saved yet, so the empty choice is checked`);
      assert.equal(new Set(inside.map((o) => o.id)).size, inside.length, `${name}: unique ids`);
      for (const option of inside) assert.ok(option.text.length > 0, `${name}: radio ${option.id} has a label with text`);
    });
    const top = pickerOptions(html, 'Top') ?? [];
    assert.deepEqual(
      top.filter((o) => o.value !== '').map((o) => o.value).sort(),
      (['Alpha', 'Bravo', 'Charlie', 'Delta'] as const).map((team) => String(seed.player(team, 'Top'))).sort(),
      'only the players of the slot role',
    );
    assert.ok(top.find((o) => o.value === '')?.text.includes(say('lineup.empty')));
  });

  test('cards show champion art with alt text and the coach subtitle before anything is saved', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    for (const [lang, catalog, head, staff] of [
      ['en', en, 'Coach: Mithy', 'Coaching staff: Kamikaze · Lopon'],
      ['es', es, 'Entrenador: Mithy', 'Cuerpo técnico: Kamikaze · Lopon'],
    ] as const) {
      const html = (await browser.get(`/c/lec/lineup?lang=${lang}`)).body;
      const mid = pickerOptions(html, 'Mid')?.find((o) => o.value === String(seed.player('Alpha', 'Mid'))) ?? assert.fail('no Alpha Mid');
      assert.equal(mid.selected, false, 'not chosen yet');
      const img = /<img\b[^>]*>/.exec(mid.html)?.[0] ?? assert.fail(`no art on the unsaved card: ${mid.html}`);
      assert.ok(img.includes(`src="/champions/Ahri.png?v=${VERSION}"`), img);
      assert.ok(img.includes(`alt="${catalog['art.alt'].replace('{champion}', 'Ahri')}"`), img);
      assert.match(img, /width="64"/);
      assert.match(img, /height="64"/);
      assert.match(img, /loading="lazy"/);
      assert.match(img, /decoding="async"/);
      assert.ok(mid.text.includes('Alpha Mid') && mid.text.includes('Alpha'), mid.text);

      // A player without a known champion shows the role glyph, which is decorative.
      const top = pickerOptions(html, 'Top')?.find((o) => o.value === String(seed.player('Alpha', 'Top'))) ?? assert.fail('no Alpha Top');
      assert.doesNotMatch(top.html, /<img/);
      assert.match(top.html, /<svg[^>]*aria-hidden="true"[^>]*>\s*<use href="#r-top">/);

      const coach = pickerOptions(html, 'coach') ?? assert.fail('no coach picker');
      const alpha = coach.find((o) => o.value === String(seed.team.Alpha));
      const bravo = coach.find((o) => o.value === String(seed.team.Bravo));
      const charlie = coach.find((o) => o.value === String(seed.team.Charlie));
      assert.ok(alpha?.text.includes('Alpha') && alpha.text.includes(head), alpha?.text);
      assert.ok(bravo?.text.includes(staff), bravo?.text);
      assert.ok(!charlie?.text.includes(catalog['coach.head'].replace('{name}', '')), charlie?.text);
      assert.ok(!charlie?.text.includes(catalog['coach.staff'].replace('{names}', '')), charlie?.text);
      assert.doesNotMatch(alpha?.html ?? '', /<img/, 'coach cards have no champion');
      assert.match(alpha?.html ?? '', /<use href="#r-co">/);
    }
  });

  test('choosing cards and submitting the plain form saves the lineup without JavaScript', async () => {
    clock.now = WEEK2_OPEN;
    const { browser, userId } = await member();
    const page = (await browser.get('/c/lec/lineup')).body;
    assert.match(page, /<form[^>]*method="post"[^>]*action="\/c\/lec\/lineup"/);
    assert.match(page, /<button[^>]*type="submit"[^>]*id="save-lineup"|<button[^>]*id="save-lineup"[^>]*type="submit"/);
    const mid = seed.player('Alpha', 'Mid');
    // What the browser sends: the checked radio of every group, with Mid and the coach changed by the user.
    const fields = { ...formFields(page), Mid: String(mid), coach: String(seed.team.Alpha) };
    const res = await browser.post('/c/lec/lineup', fields);
    assert.equal(res.statusCode, 200, res.body);
    assert.match(res.body, /<html lang="en">/, 'a full page: no htmx involved');
    assert.ok(textOf(res.body).includes(say('lineup.saved')));

    const stored = await getLineupForWeek(testDb.sql, userId, 'lec', seed.week2, clock.now);
    assert.equal(stored?.slots.Mid, mid);
    assert.equal(stored?.slots.Top, null);
    assert.equal(stored?.coachTeamId, seed.team.Alpha);
    const again = (await browser.get('/c/lec/lineup')).body;
    assert.equal(pickerOptions(again, 'Mid')?.find((o) => o.selected)?.value, String(mid));
    assert.equal(pickerOptions(again, 'coach')?.find((o) => o.selected)?.value, String(seed.team.Alpha));
    assert.equal(pickerOptions(again, 'Top')?.find((o) => o.selected)?.value, '');
    assert.equal(pickerOptions(again, 'Mid')?.filter((o) => o.selected).length, 1);
  });

  test('a card whose team does not play is disabled and its reason is tied to the radio', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const html = (await browser.get('/c/lec/lineup')).body;
    for (const [name, value] of [['Top', seed.player('Delta', 'Top')], ['coach', seed.team.Delta]] as const) {
      const option = pickerOptions(html, name)?.find((o) => o.value === String(value)) ?? assert.fail(`no Delta ${name}`);
      assert.equal(option.disabled, true);
      assert.equal(option.describedBy.length, 1, 'aria-describedby names the reason');
      assert.ok(textOf(elementById(html, option.describedBy[0]!) ?? '').includes(say('lineup.notPlaying')), 'the reason is text');
      assert.ok(option.text.includes(say('lineup.notPlaying')), 'and it is visible on the card');
    }
    const alpha = pickerOptions(html, 'Top')?.find((o) => o.value === String(seed.player('Alpha', 'Top')));
    assert.equal(alpha?.disabled, false);
    assert.deepEqual(alpha?.describedBy, []);
  });

  test('the toggle that folds a slot is a real button that only JavaScript reveals', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const html = (await browser.get('/c/lec/lineup')).body;
    const toggles = [...html.matchAll(/<button\b[^>]*data-slot-toggle[^>]*>/g)].map((m) => m[0]);
    assert.equal(toggles.length, 6);
    for (const toggle of toggles) {
      assert.match(toggle, /type="button"/);
      assert.match(toggle, /\bhidden\b/, 'without JavaScript every list stays open, so the toggle is hidden');
      assert.match(toggle, /aria-expanded="true"/);
      const controls = /aria-controls="([^"]+)"/.exec(toggle)?.[1] ?? assert.fail('no aria-controls');
      assert.ok(html.includes(`id="${controls}"`), `${controls} exists`);
    }
  });
});

describe('lineup board: flags (S3)', () => {
  test('TEAM_NOT_PLAYING: the carried-over card stays checked, enabled and flagged with text and an icon that is not the tier triangle', async () => {
    clock.now = BEFORE_WEEK1;
    const { browser, userId } = await member();
    const input: LineupInput = { slots: { Mid: seed.player('Alpha', 'Mid'), Support: seed.player('Delta', 'Support') } };
    assert.equal((await saveLineup(testDb.sql, userId, 'lec', seed.week1, input, clock.now)).ok, true);

    clock.now = WEEK2_OPEN;
    const html = (await browser.get('/c/lec/lineup')).body;
    const banner = say('lineup.flagTeamNotPlaying', { slot: say('slot.Support') });
    assert.ok(textOf(html).includes(banner));
    assert.ok(!html.includes('▲'), 'the triangle belongs to the green tier');
    const notice = new RegExp(`<p class="notice notice-warn">\\s*<svg[^>]*aria-hidden="true"[^>]*>\\s*<use href="#(n-[a-z]+)">[\\s\\S]*?${banner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(html);
    assert.equal(notice?.[1], 'n-w', 'the flag banner carries the warning icon');

    const kept = pickerOptions(html, 'Support')?.find((o) => o.selected) ?? assert.fail('nothing checked');
    assert.equal(kept.value, String(seed.player('Delta', 'Support')), 'the card is not changed');
    assert.equal(kept.disabled, false, 'a disabled checked radio would not be submitted and would silently drop the card');
    assert.equal(kept.describedBy.length, 1);
    const flag = elementById(html, kept.describedBy[0]!) ?? assert.fail('the flag element is missing');
    assert.ok(textOf(flag).includes(say('lineup.notPlaying')));
    assert.match(flag, /<use href="#n-w">/);

    // Submitting the board as it is keeps the card and is refused; replacing the card saves.
    const refused = await browser.post('/c/lec/lineup', formFields(html));
    assert.equal(refused.statusCode, 422);
    assert.ok(textOf(refused.body).includes(say('lineup.error.TEAM_NOT_PLAYING', { slot: say('slot.Support') })));
    assert.equal(pickerOptions(refused.body, 'Support')?.find((o) => o.selected)?.value, String(seed.player('Delta', 'Support')));
    const fixed = await browser.post('/c/lec/lineup', { ...formFields(html), Support: String(seed.player('Charlie', 'Support')) });
    assert.equal(fixed.statusCode, 200);
  });

  test('NOT_IN_ROSTER: a saved card that left the roster is still shown, checked and flagged, and blocks saving until replaced', async () => {
    // Its own tournament data: the roster row is removed after the save.
    const own = await createTestDb({ migrate: true });
    const ownClock: Clock = { now: WEEK2_OPEN };
    const ownSeed = await seedLec(own.sql);
    const ownApp = await startApp(own.sql, ownClock, { championsDir: dir });
    try {
      const browser = await signIn(ownApp, 'roster-user');
      assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
      const [user] = await own.sql<{ id: number }[]>`select id from users where display_name = 'roster-user'`;
      const gone = ownSeed.player('Bravo', 'Bot');
      const input: LineupInput = { slots: { Mid: ownSeed.player('Alpha', 'Mid'), Bot: gone }, coachTeamId: ownSeed.team.Alpha };
      assert.equal((await saveLineup(own.sql, user!.id, 'lec', ownSeed.week2, input, ownClock.now)).ok, true);
      await own.sql`delete from tournament_roster where player_id = ${gone}`;

      // English last: the language choice is remembered, and the rest of the test reads English messages.
      for (const [lang, catalog] of [['es', es], ['en', en]] as const) {
        const html = (await browser.get(`/c/lec/lineup?lang=${lang}`)).body;
        assert.ok(textOf(html).includes(say('lineup.flagNotInRoster', { slot: catalog['slot.Bot'] }, catalog)), textOf(html));
        const options = pickerOptions(html, 'Bot') ?? assert.fail('no ADC picker');
        const kept = options.find((o) => o.selected) ?? assert.fail('nothing checked');
        assert.equal(kept.value, String(gone), 'the card keeps its place');
        assert.equal(kept.disabled, false);
        assert.ok(kept.text.includes('Bravo Bot'), kept.text);
        assert.ok(kept.text.includes(catalog['lineup.notInRoster']), kept.text);
        const flag = elementById(html, kept.describedBy[0] ?? '') ?? assert.fail('aria-describedby must name the flag');
        assert.ok(textOf(flag).includes(catalog['lineup.notInRoster']));
        assert.match(flag, /<use href="#n-w">/);
        assert.equal(options.filter((o) => o.value !== '').length, 4, 'three roster cards plus the flagged one');
      }

      const html = (await browser.get('/c/lec/lineup')).body;
      const refused = await browser.post('/c/lec/lineup', formFields(html));
      assert.equal(refused.statusCode, 422);
      assert.ok(textOf(refused.body).includes(say('lineup.error.NOT_IN_ROSTER', { slot: say('slot.Bot') })), textOf(refused.body));
      assert.equal(pickerOptions(refused.body, 'Bot')?.find((o) => o.selected)?.value, String(gone), 'still there after the refusal');
      assert.equal((await getLineupForWeek(own.sql, user!.id, 'lec', ownSeed.week2, ownClock.now))?.slots.Bot, gone, 'never swapped');
      const fixed = await browser.post('/c/lec/lineup', { ...formFields(html), Bot: String(ownSeed.player('Alpha', 'Bot')) });
      assert.equal(fixed.statusCode, 200, textOf(fixed.body));
      assert.equal(pickerOptions(fixed.body, 'Bot')?.filter((o) => o.value !== '').length, 3, 'the flagged card is gone once replaced');
    } finally {
      await ownApp.close();
      await own.cleanup();
    }
  });

  test('a refused save names the rule on the slot and ties the slot to the error summary', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const page = (await browser.get('/c/lec/lineup')).body;
    const res = await browser.post('/c/lec/lineup', { ...formFields(page), Top: String(seed.player('Alpha', 'Jungle')) });
    assert.equal(res.statusCode, 422);
    assert.match(res.body, /<div class="notice notice-error" role="alert" id="lineup-errors"/);
    const fieldset = /<fieldset\b([^>]*)>/.exec(res.body)?.[1] ?? assert.fail('no fieldset');
    const described = /aria-describedby="([^"]+)"/.exec(fieldset)?.[1]?.split(' ') ?? assert.fail('the Top fieldset is not described');
    assert.ok(described.includes('lineup-errors'));
    const reason = described.find((id) => id !== 'lineup-errors') ?? assert.fail('no reason on the slot');
    assert.ok(textOf(elementById(res.body, reason) ?? '').includes(say('lineup.error.ROLE_MISMATCH', { slot: say('slot.Top') })));
  });
});

describe('lineup board: countdown and lock states (S3)', () => {
  test('open: the lock time and the countdown are labelled; last hour: the panel turns to the signal state with a sentence', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const open = (await browser.get('/c/lec/lineup')).body;
    assert.match(open, /<div class="lock"/);
    assert.match(open, /<time datetime="2027-01-24T16:00:00\.000Z" data-local>/);
    assert.match(open, /data-countdown="2027-01-24T16:00:00\.000Z"[^>]*>5d 4h</);
    assert.ok(textOf(open).includes(say('lineup.lockLabel')) && textOf(open).includes(say('lineup.remainingLabel')));
    assert.ok(!textOf(open).includes(say('lineup.lastHour')));

    clock.now = WEEK2_LAST_HOUR;
    const hot = (await browser.get('/c/lec/lineup')).body;
    assert.match(hot, /<div class="lock lock-hot"/);
    assert.match(hot, /data-countdown="[^"]+"[^>]*>42m</);
    assert.ok(textOf(hot).includes(say('lineup.lastHour')), 'the urgent state is also said in words');
    assert.ok(pickerOptions(hot, 'Mid'), 'still editable');
  });

  test('locked: no controls at all, the scored cards as a list, and the state in words with a padlock', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const page = (await browser.get('/c/lec/lineup')).body;
    const saved = await browser.post('/c/lec/lineup', { ...formFields(page), Mid: String(seed.player('Alpha', 'Mid')), coach: String(seed.team.Alpha) });
    assert.equal(saved.statusCode, 200);

    clock.now = WEEK2_LOCKED;
    const html = (await browser.get('/c/lec/lineup')).body;
    assert.match(html, /<div class="lock lock-shut"/);
    assert.doesNotMatch(html, /<input[^>]*type="radio"|<fieldset|id="save-lineup"|data-countdown/);
    const text = textOf(html);
    assert.ok(text.includes(say('lineup.lockedSince')) && text.includes(say('lineup.lockedTag')) && text.includes(say('lineup.locked')));
    assert.match(html, /<use href="#lock">/);
    const items = [...html.matchAll(/<li class="board-slot[^"]*">([\s\S]*?)<\/li>/g)].map((m) => m[1] ?? '');
    assert.equal(items.length, 6, 'the board is a list of six items');
    assert.ok(textOf(items[2] ?? '').includes('Alpha Mid'));
    assert.match(items[2] ?? '', /<img[^>]*src="\/champions\/Ahri\.png/);
    assert.ok(textOf(items[0] ?? '').includes(say('slot.Top')) && textOf(items[0] ?? '').includes(say('lineup.empty')));
    assert.ok(textOf(items[5] ?? '').includes('Alpha') && textOf(items[5] ?? '').includes('Coach: Mithy'));
  });
});

describe('lineup board: a locked week asks for nothing (S3)', () => {
  test('locked with a flagged carried-over card: the flag stays on the card, the banners that ask for a change are gone', async () => {
    clock.now = BEFORE_WEEK1;
    const { browser, userId } = await member();
    const input: LineupInput = { slots: { Support: seed.player('Delta', 'Support') } };
    assert.equal((await saveLineup(testDb.sql, userId, 'lec', seed.week1, input, clock.now)).ok, true);

    clock.now = WEEK2_LOCKED;
    const html = (await browser.get('/c/lec/lineup')).body;
    const text = textOf(html);
    assert.ok(!text.includes(say('lineup.copied')), 'nothing can change any more');
    assert.ok(!text.includes(say('lineup.flagTeamNotPlaying', { slot: say('slot.Support') })), 'nothing can be replaced any more');
    const support = [...html.matchAll(/<li class="board-slot[^"]*">([\s\S]*?)<\/li>/g)].map((m) => m[1] ?? '')[4] ?? '';
    assert.ok(textOf(support).includes('Delta Support') && textOf(support).includes(say('lineup.notPlaying')), textOf(support));
    assert.match(support, /class="card t1 card-flagged"/);
  });
});

describe('card component (S2)', () => {
  test('supports the five tiers, each told by a label and its own icon as well as its frame class', () => {
    const eta = createEta();
    const icons = new Set<string>();
    for (const tier of [1, 2, 3, 4, 5] as const) {
      for (const [catalog, lang] of [[en, 'en'], [es, 'es']] as const) {
        const t = (key: MessageKey) => catalog[key];
        const html = eta.render('card', {
          t,
          card: { tier, role: 'Mid', coach: false, name: 'Caps', team: 'G2 Esports', subtitle: '', art: null, note: '', noteId: '', flagged: false },
        });
        assert.match(html, new RegExp(`class="card t${tier}\\b`), `${lang} tier ${tier}: frame class`);
        assert.ok(textOf(html).includes(catalog[`tier.${tier}`]), `${lang} tier ${tier}: label`);
        assert.match(html, new RegExp(`<use href="#t${tier}">`), `tier ${tier}: icon`);
        assert.ok(textOf(html).includes(catalog['slot.Mid']) && textOf(html).includes('Caps') && textOf(html).includes('G2 Esports'));
        assert.doesNotMatch(html, /\sstyle=/);
        icons.add(/<use href="#(t\d)">/.exec(html)?.[1] ?? '');
      }
    }
    assert.equal(icons.size, 5, 'five distinct tier icons');
    assert.equal(new Set(([1, 2, 3, 4, 5] as const).map((tier) => en[`tier.${tier}`])).size, 5, 'five distinct tier names');
  });

  test('the coach card shows the team as its title, the subtitle and the clipboard instead of a champion', () => {
    const html = createEta().render('card', {
      t: (key: MessageKey) => es[key],
      card: { tier: 1, role: 'Coach', coach: true, name: 'G2 Esports', team: '', subtitle: 'Entrenador: Mithy', art: null, note: '', noteId: '', flagged: false },
    });
    assert.match(html, /class="card t1 card-coach"/);
    assert.ok(textOf(html).includes('G2 Esports') && textOf(html).includes('Entrenador: Mithy') && textOf(html).includes(es['slot.Coach']));
    assert.match(html, /<use href="#r-co">/);
  });

  test('every tier icon and role glyph used by cards is defined once in the page sprite', async () => {
    const html = (await app.inject({ method: 'GET', url: '/' })).body;
    for (const id of ['t1', 't2', 't3', 't4', 't5', 'r-top', 'r-jgl', 'r-mid', 'r-adc', 'r-sup', 'r-co', 'lock', 'n-i', 'n-ok', 'n-w', 'n-e', 'prov', 'fin']) {
      assert.equal(html.split(`<symbol id="${id}"`).length - 1, 1, `symbol ${id}`);
    }
  });

  test('in M2 every card on the lineup board is gray', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const html = (await browser.get('/c/lec/lineup')).body;
    const tiers = new Set([...html.matchAll(/class="card t(\d)/g)].map((m) => m[1]));
    assert.deepEqual([...tiers], ['1']);
    assert.ok(textOf(html).includes(say('tier.1')));
  });
});

describe('tokens and base styles (S1)', () => {
  test('direction A tokens are CSS custom properties, with a system font stack, visible focus and reduced motion', async () => {
    const css = (await readStyles()).toLowerCase();
    for (const [name, value] of [
      ['--stage', '#14162f'], ['--surface', '#1e2145'], ['--raised', '#2a2e5c'], ['--line', '#4a4f8a'], ['--line-strong', '#8a90d0'],
      ['--chalk', '#f4f1e8'], ['--muted', '#bfc2e2'], ['--signal', '#ff7a66'],
      ['--tier-1', '#aeb3c9'], ['--tier-2', '#54d38e'], ['--tier-3', '#62aeff'], ['--tier-4', '#bc96ff'], ['--tier-5', '#f6c844'],
    ] as const) {
      assert.match(css, new RegExp(`${name}:\\s*${value}\\b`), `${name} is ${value}`);
    }
    for (const token of ['--text-score', '--text-title', '--text-name', '--text-head', '--text-body', '--text-note', '--text-meta', '--space-', '--cut']) {
      assert.ok(css.includes(token), token);
    }
    assert.match(css, /system-ui/);
    // One self-hosted font and self-hosted textures (NFR-PERF-3): nothing is requested from another origin.
    assert.doesNotMatch(css, /@import/);
    assert.equal(css.match(/@font-face/g)?.length, 1, 'one web font');
    for (const [, url = ''] of css.matchAll(/url\(["']?([^"')]*)["']?\)/g)) assert.match(url, /^(\/(fonts|textures)\/|#m[1-5]$)/, url);
    assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)/);
    assert.match(css, /:focus-visible/);
    assert.match(css, /@media \(forced-colors:\s*active\)/);
    assert.match(css, /color-scheme:\s*dark/);
  });
});

describe('constraints (S5)', () => {
  /** Every page of the alpha plus the htmx fragment, as [label, html]. */
  async function everyPage(): Promise<[string, string][]> {
    const pages: [string, string][] = [];
    const add = (label: string, res: { statusCode: number; body: string }, status = 200) => {
      assert.equal(res.statusCode, status, `${label}: ${res.statusCode}`);
      pages.push([label, res.body]);
    };
    clock.now = BEFORE_WEEK1;
    const { browser, userId } = await member();
    const input: LineupInput = { slots: { Mid: seed.player('Alpha', 'Mid'), Support: seed.player('Delta', 'Support') }, coachTeamId: seed.team.Alpha };
    assert.equal((await saveLineup(testDb.sql, userId, 'lec', seed.week1, input, clock.now)).ok, true);

    clock.now = WEEK2_OPEN;
    add('landing', await app.inject({ method: 'GET', url: '/' }));
    add('landing es', await app.inject({ method: 'GET', url: '/?lang=es' }));
    add('landing signed in', await browser.get('/'));
    add('about', await app.inject({ method: 'GET', url: '/about' }));
    add('not found', await app.inject({ method: 'GET', url: '/nothing-here' }), 404);
    add('competitions', await browser.get('/competitions'));
    add('account', await browser.get('/account'));
    add('account delete error', await browser.post('/account/delete', { confirmation: 'nope' }), 400);
    const lineup = await browser.get('/c/lec/lineup');
    add('lineup open, carried over and flagged', lineup);
    add('lineup refused', await browser.post('/c/lec/lineup', formFields(lineup.body)), 422);
    add('lineup fragment', await browser.post('/c/lec/lineup', { ...formFields(lineup.body), Support: '' }, { headers: { 'hx-request': 'true' } }));
    add('results provisional', await browser.get(weekPath(seed.week1)));
    add('ranking', await browser.get('/c/lec/ranking'));
    clock.now = new Date(WEEK1_LOCK.getTime() + 100 * HOUR);
    add('results final', await browser.get(weekPath(seed.week1)));
    clock.now = WEEK2_LOCKED;
    add('lineup locked', await browser.get('/c/lec/lineup'));
    clock.now = new Date('2027-06-01T00:00:00Z');
    add('lineup without a week', await browser.get('/c/lec/lineup'));
    clock.now = WEEK2_OPEN;
    const start = await browser.get('/auth/discord');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const denied = await browser.get(`/auth/discord/callback?error=access_denied&state=${state}`);
    assert.ok(denied.statusCode >= 400, String(denied.statusCode));
    pages.push(['sign-in cancelled', denied.body]);
    const failed = await browser.get('/auth/discord/callback?code=1-x&state=forged');
    assert.ok(failed.statusCode >= 400, String(failed.statusCode));
    pages.push(['sign-in failed', failed.body]);
    return pages;
  }

  test('no page carries an inline style, an inline script or an inline event handler', async () => {
    const pages = await everyPage();
    assert.ok(pages.length >= 18);
    for (const [label, html] of pages) {
      assert.doesNotMatch(html, /<style\b/i, `${label}: <style>`);
      assert.doesNotMatch(html, /\sstyle\s*=/i, `${label}: style attribute`);
      assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/i, `${label}: inline script`);
      assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${label}: inline event handler`);
      assert.doesNotMatch(html, /javascript:/i, `${label}: javascript: URL`);
      for (const img of html.match(/<img\b[^>]*>/g) ?? []) {
        assert.match(img, /\balt="/, `${label}: ${img}`);
        assert.match(img, /\bwidth="\d+"/, `${label}: ${img}`);
        assert.match(img, /\bheight="\d+"/, `${label}: ${img}`);
      }
    }
    const sent = await app.inject({ method: 'GET', url: '/' });
    assert.match(String(sent.headers['content-security-policy']), /style-src 'self';/);
    assert.match(String(sent.headers['content-security-policy']), /script-src 'self';/);
    assert.match(sent.body, /<meta name="htmx-config" content='\{"includeIndicatorStyles":false,"allowEval":false,/);
  });

  test('every page keeps one h1, the skip link, the landmarks, the legal notice and the attribution', async () => {
    for (const [label, html] of await everyPage()) {
      if (label === 'lineup fragment') continue;
      assert.equal(html.match(/<h1[ >]/g)?.length, 1, `${label}: one h1`);
      assert.match(html, /<a class="skip-link" href="#main">/, label);
      for (const landmark of ['<header', '<main id="main"', '<footer', '<nav']) assert.ok(html.includes(landmark), `${label}: ${landmark}`);
      assert.ok(html.includes('isn&#39;t endorsed by Riot Games'), `${label}: Riot notice`);
      assert.match(html, /<a href="https:\/\/lol\.fandom\.com"[^>]*>Leaguepedia<\/a>/, label);
      assert.match(html, /<a href="https:\/\/creativecommons\.org\/licenses\/by-sa\/3\.0\/"[^>]*>CC BY-SA<\/a>/, label);
    }
  });

  test('the lineup names the week in the page language, while its form still posts the stored label', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const res = await browser.get('/c/lec/lineup?lang=es');
    assert.equal(res.statusCode, 200);
    const shown = textOf(res.body);
    assert.ok(shown.includes('Jornada 2'), 'the week in Spanish');
    assert.ok(!shown.includes('Week 2'), 'no stored English label on screen');
    assert.match(res.body, /<input type="hidden" name="weekLabel" value="Week 2">/);
  });

  test('each page links tokens and base, then only the element stylesheets its template draws with, in the cascade order', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const linked = async (url: string) => {
      const res = await browser.get(url);
      assert.equal(res.statusCode, 200, url);
      return [...res.body.matchAll(/<link rel="stylesheet" href="\/css\/([a-z]+)\.css">/g)].map((m) => m[1]);
    };
    const shell = ['tokens', 'base'];
    assert.deepEqual(await linked('/c/lec/lineup'), [...shell, 'card', 'board', 'items']);
    assert.deepEqual(await linked('/c/lec/packs'), [...shell, 'card', 'items', 'packs']);
    assert.deepEqual(await linked('/c/lec/cards'), [...shell, 'card', 'items', 'collection']);
    assert.deepEqual(await linked('/c/lec/ranking'), [...shell, 'ranking']);
    assert.deepEqual(await linked('/c/lec/leagues'), [...shell, 'ranking']);
    assert.deepEqual(await linked(weekPath(seed.week1)), [...shell, 'card', 'ranking']);
    assert.deepEqual(await linked('/competitions'), [...shell, 'pages']);
    assert.deepEqual(await linked('/account'), [...shell, 'pages']);
  });

  test('first visit weight (NFR-PERF-3): the landing and the lineup page transfer at most 200 KB compressed (card art excluded), JavaScript at most 40 KB compressed', async () => {
    clock.now = WEEK2_OPEN;
    const { browser, userId } = await member();
    // The lineup of this visit has a card with an item slot and an item to put in it: the page draws an item, and an
    // item's emblem comes from a sprite the page names with <use>.
    await replaceItemCatalog(testDb.sql, { competitionSlug: 'lec', season: 2026 }, [{ target: 'player', role: null, stat: 'deaths', op: '<=', threshold: 3, tier: 'green' }]);
    const [definition] = await listItemDefinitions(testDb.sql, { competitionSlug: 'lec' });
    const top = seed.player('Alpha', 'Top');
    await addCardCopies(testDb.sql, { userId, competitionSlug: 'lec' }, [{ card: { kind: 'player', playerId: top }, tier: 'green' }]);
    const lineup: LineupInput = { slots: { Top: top } };
    assert.equal((await saveLineup(testDb.sql, userId, 'lec', seed.week2, lineup, clock.now)).ok, true);
    await addInventoryItems(testDb.sql, { userId, competitionSlug: 'lec', now: clock.now }, [
      { definitionId: definition?.id ?? assert.fail('no item definition'), source: 'weekly', expiresAt: new Date('2027-03-01T00:00:00Z') },
    ]);
    // Every page loads the same scripts.
    const scripts: Record<string, Buffer> = {};
    for (const url of await scriptPaths()) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      scripts[url] = res.rawPayload;
    }
    const scriptGzip = Object.values(scripts).reduce((sum, body) => sum + gzipSync(body).length, 0);
    assert.ok(scriptGzip <= 40_000, `JavaScript is ${scriptGzip} bytes gzipped`);

    const weights: Record<string, number> = {};
    for (const [label, res] of [
      ['landing', await app.inject({ method: 'GET', url: '/' })],
      ['lineup', await browser.get('/c/lec/lineup')],
    ] as const) {
      assert.equal(res.statusCode, 200);
      // What this first visit downloads besides the page: the scripts, the stylesheets the page links, and the font
      // and textures those stylesheets name.
      const sheets = linkedStylesheets(res.body);
      const named = [...(await readStyles(sheets)).matchAll(/url\(["']?([^"')]*)["']?\)/g)].map((m) => m[1] ?? '').filter((url) => !url.startsWith('#'));
      const assets: Record<string, Buffer> = { ...scripts };
      for (const url of new Set([...sheets, ...named])) {
        const asset = await app.inject({ method: 'GET', url });
        assert.equal(asset.statusCode, 200, url);
        assets[url] = asset.rawPayload;
      }
      for (const url of ['/css/tokens.css', '/css/card.css', '/js/app.js', '/js/motion.js', '/vendor/htmx.min.js', '/fonts/big-shoulders-display.woff2']) {
        assert.ok(url in assets, `${label}: ${url} is counted`);
      }
      // Every same-origin file the page requests, other than card art (champion art, player portraits, ADR 0013,
      // team logos, ADR 0014, and competition logos, ADR 0015), counts: the web app manifest and the icons included.
      const requested = [...res.body.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? '');
      for (const url of requested) {
        const art = ['/champions/', '/players/', '/teams/', '/competitions/'].some((dir) => url.startsWith(dir));
        if (art || url in assets) continue;
        assert.match(url, /^\/[a-z0-9./-]+$/, `${label}: unexpected request ${url}`);
        const file = await app.inject({ method: 'GET', url });
        assert.equal(file.statusCode, 200, url);
        assets[url] = file.rawPayload;
      }
      for (const url of ['/manifest.webmanifest', '/icons/icon.svg']) assert.ok(url in assets, `${label}: ${url} is counted`);
      // A page also downloads the SVG files its drawings point into (<use href="/file.svg#symbol">): they are ours,
      // they are textures, and they count.
      const sprites: Record<string, Buffer> = {};
      for (const [, url = ''] of res.body.matchAll(/<use\b[^>]*?\bhref="([^"#]+)#[^"]*"/g)) {
        if (url in sprites) continue;
        assert.match(url, /^\/textures\/[a-z0-9-]+\.svg$/, `${label}: unexpected sprite ${url}`);
        const sprite = await app.inject({ method: 'GET', url });
        assert.equal(sprite.statusCode, 200, url);
        assert.match(String(sprite.headers['content-type']), /image\/svg\+xml/, url);
        sprites[url] = sprite.rawPayload;
      }
      if (label === 'lineup') assert.ok('/textures/item-emblems.svg' in sprites, 'the lineup page draws an item emblem, so its sprite is counted');
      // NFR-PERF-3 is a transfer budget: everything a first visit transfers, compressed (the font already is), card
      // art excluded. (An earlier extra check on uncompressed HTML+CSS+JS was stricter than the requirement and was
      // dropped on 2026-12-07 when the AAA designs needed the room; the compressed budget below is unchanged.)
      const sent = gzipSync(res.body).length + Object.entries({ ...assets, ...sprites }).reduce((sum, [url, body]) => sum + (url.endsWith('.woff2') ? body.length : gzipSync(body).length), 0);
      assert.ok(sent <= 200_000, `${label}: ${sent} bytes transferred with the font, the textures and the sprites`);
      weights[label] = sent;
    }
    // The sprite is really in the sum: the lineup visit weighs more than the landing one.
    assert.ok((weights.lineup ?? 0) > (weights.landing ?? 0) + 4_000, JSON.stringify(weights));
  });

  test('every new string exists in both catalogs', () => {
    const added: MessageKey[] = [
      'tier.1', 'tier.2', 'tier.3', 'tier.4', 'tier.5', 'lineup.lockLabel', 'lineup.remainingLabel', 'lineup.lockedSince',
      'lineup.lockedTag', 'lineup.lastHour', 'lineup.notInRoster', 'lineup.change', 'lineup.done',
    ];
    for (const key of added) {
      assert.ok(en[key].trim().length > 0, `en ${key}`);
      assert.ok(es[key].trim().length > 0, `es ${key}`);
    }
  });
});
