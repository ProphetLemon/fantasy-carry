/**
 * The AAA card (odd/tasks/aaa-visual.md, V2): large faces show the champion's loading-screen art (ADR 0012) with the
 * square icon as the fallback, the cost is a gem with a numeral, item sockets replace their caption, the tier is told
 * by material and ornament with its name kept for assistive technology, and the style is split into per-element
 * files with a self-hosted font, self-hosted textures and a progressive motion script.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createEta } from '../../src/web/view.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { STYLESHEETS, stylesFor } from '../../src/web/styles.ts';
import { readStyles, scriptPaths, stylesheetPaths } from './helpers.ts';
import { pickerOptions, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');
const VERSION = '16.99.1';
const clock: Clock = { now: WEEK2_OPEN };

let testDb: TestDb;
let seed: Seed;
let root: string;
const apps: FastifyInstance[] = [];
let counter = 0;

const ICONS = JSON.stringify({ version: VERSION, generatedAt: '2026-12-04T00:00:00.000Z', champions: { Ahri: { id: 'Ahri', file: 'Ahri.png' } } });

/** An app whose champions directory has the icon manifest and, when given, this `loading/manifest.json`. */
async function appWith(name: string, loading: string | null): Promise<FastifyInstance> {
  const dir = join(root, name);
  await mkdir(join(dir, 'loading'), { recursive: true });
  await writeFile(join(dir, 'manifest.json'), ICONS);
  if (loading !== null) await writeFile(join(dir, 'loading', 'manifest.json'), loading);
  const app = await startApp(testDb.sql, clock, { championsDir: dir });
  apps.push(app);
  return app;
}

async function memberWithMid(app: FastifyInstance): Promise<Browser> {
  const browser = await signIn(app, `aaa-user-${counter++}`);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  const res = await browser.post('/c/lec/lineup', {
    tournamentId: String(seed.week2.tournamentId),
    weekLabel: seed.week2.weekLabel,
    Top: '',
    Jungle: '',
    Mid: String(seed.player('Alpha', 'Mid')),
    Bot: '',
    Support: '',
    coach: '',
  });
  assert.equal(res.statusCode, 200, res.body);
  return browser;
}

const splashes = (html: string) => [...html.matchAll(/<img\b[^>]*class="card-splash"[^>]*>/g)].map((m) => m[0]);
const icons = (html: string) => [...html.matchAll(/<img\b[^>]*class="card-art"[^>]*>/g)].map((m) => m[0]);
const weekPath = () => `/c/lec/weeks/${seed.week2.tournamentId}/${encodeURIComponent(seed.week2.weekLabel)}`;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  await testDb.sql`update player_game_stats set champion = 'Ahri' where player_id = ${seed.player('Alpha', 'Mid')}`;
  root = await mkdtemp(join(tmpdir(), 'card-aaa-'));
});

after(async () => {
  for (const app of apps) await app.close();
  await rm(root, { recursive: true, force: true });
  await testDb?.cleanup();
});

describe('loading-screen art on large card faces (ADR 0012)', () => {
  for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
    test(`a champion listed in loading/manifest.json adds the portrait art next to the icon (${lang})`, async () => {
      const app = await appWith(`listed-${lang}`, JSON.stringify({ version: VERSION, generatedAt: '2026-12-06T00:00:00.000Z', ids: ['Ahri'] }));
      const browser = await memberWithMid(app);
      const html = (await browser.get(`/c/lec/lineup?lang=${lang}`)).body;
      const mid = pickerOptions(html, 'Mid')?.find((option) => option.selected)?.html ?? assert.fail('no chosen Mid');
      const [splash, ...more] = splashes(mid);
      assert.ok(splash, 'the chosen Mid card has the loading-screen art');
      assert.equal(more.length, 0);
      assert.equal(splashes(html).length, 1, 'and no other card has it');
      assert.match(splash, new RegExp(`src="/champions/loading/Ahri_0\\.jpg\\?v=${VERSION.replaceAll('.', '\\.')}"`));
      assert.ok(splash.includes(`alt="${catalog['art.alt'].replace('{champion}', 'Ahri')}"`), splash);
      assert.match(splash, /width="308"/);
      assert.match(splash, /height="560"/);
      assert.match(splash, /loading="lazy"/);
      assert.match(splash, /decoding="async"/);
      // The square icon stays: it is what the compact picker row and a browser without the art show.
      assert.equal(icons(mid).length, 1);
      assert.match(icons(mid)[0] ?? '', new RegExp(`src="/champions/Ahri\\.png\\?v=${VERSION.replaceAll('.', '\\.')}"`));
    });
  }

  test('without loading/manifest.json, with an invalid one or without the champion in it, cards fall back to the icon', async () => {
    for (const [name, loading] of [
      ['absent', null],
      ['invalid', '{not json'],
      ['wrong-shape', JSON.stringify({ version: VERSION, ids: 'Ahri' })],
      ['other-champion', JSON.stringify({ version: VERSION, ids: ['Zed'] })],
      ['unsafe-id', JSON.stringify({ version: VERSION, ids: ['../Ahri', 'Ahri/..'] })],
    ] as const) {
      const browser = await memberWithMid(await appWith(name, loading));
      const res = await browser.get('/c/lec/lineup');
      assert.equal(res.statusCode, 200, name);
      assert.equal(splashes(res.body).length, 0, `${name}: no loading art`);
      assert.equal(icons(res.body).length, 1, `${name}: the icon is still there`);
    }
  });

  test('result rows keep the small icon only', async () => {
    const app = await appWith('results', JSON.stringify({ version: VERSION, ids: ['Ahri'] }));
    const browser = await memberWithMid(app);
    const res = await browser.get(weekPath());
    assert.equal(res.statusCode, 200);
    assert.equal(splashes(res.body).length, 0);
    assert.equal(icons(res.body).length, 1);
  });
});

describe('card face: cost gem, sockets, tier ornament', () => {
  const render = (card: Record<string, unknown>, catalog: Record<MessageKey, string> = en) =>
    createEta().render('card', {
      t: (key: MessageKey) => catalog[key],
      card: { tier: 4, role: 'Mid', coach: false, name: 'Caps', team: 'G2 Esports', subtitle: '', art: null, note: '', noteId: '', flagged: false, ...card },
    });

  test('the cost is a numeral on a gem, with the word kept for assistive technology', () => {
    for (const catalog of [en, es]) {
      const html = render({ cost: '8' }, catalog);
      const cost = /<span class="card-cost">([\s\S]*?<\/b>)<\/span>/.exec(html)?.[1] ?? assert.fail(html);
      assert.match(cost, /<use href="#gem">/);
      assert.match(cost, /<b>8<\/b>/);
      assert.match(cost, new RegExp(`<span class="visually-hidden">${catalog['card.cost']} </span>`));
      assert.ok(textOf(html).includes(`${catalog['card.cost']} 8`));
    }
    assert.doesNotMatch(render({}), /card-cost/, 'no cost, no gem');
  });

  test('item sockets are drawn one per slot, the filled ones marked, and their caption is for assistive technology only', () => {
    const html = render({ slots: { total: 3, filled: 1, text: '1/3 items' } });
    const sockets = /<span class="card-slots">([\s\S]*?)<\/span><\/span>/.exec(html)?.[1] ?? assert.fail(html);
    assert.equal(sockets.match(/<i\b/g)?.length, 3);
    assert.equal(sockets.match(/<i class="is-filled">/g)?.length, 1);
    assert.match(sockets, /<span class="visually-hidden">1\/3 items$/);
    const none = render({ tier: 1, slots: { total: 0, filled: 0, text: 'No item slots' } });
    assert.doesNotMatch(none, /<i\b/);
    assert.ok(textOf(none).includes('No item slots'));
  });

  test('the tier keeps its name and its own ornament; the team and the name are single elements', () => {
    for (const tier of [1, 2, 3, 4, 5] as const) {
      const html = render({ tier });
      assert.match(html, new RegExp(`<span class="card-tier"><svg[^>]*><use href="#t${tier}"></use></svg><span class="card-tier-name">${en[`tier.${tier}`]}</span></span>`));
    }
    const html = render({});
    assert.match(html, /<span class="card-name card-name-short">Caps<\/span>/);
    assert.match(html, /<span class="card-team">G2 Esports<\/span>/);
    assert.doesNotMatch(html, /\sstyle=/);
  });

  test('a long name is marked so it can be set smaller instead of breaking a word', async () => {
    assert.match(render({ name: 'Caps' }), /<span class="card-name card-name-short">Caps<\/span>/, 'a short name is tracked open');
    assert.match(render({ name: 'Elyoya' }), /<span class="card-name">Elyoya<\/span>/);
    assert.match(render({ name: 'Caps', coach: true }), /<span class="card-name">Caps<\/span>/, 'a team name on a coach card is set as it is');
    assert.match(render({ name: 'Humanoid' }), /<span class="card-name">Humanoid<\/span>/, '8 characters fit');
    assert.match(render({ name: 'BrokenBlade' }), /<span class="card-name card-name-long">BrokenBlade<\/span>/);
    assert.match(render({ name: 'Nova Syndicate' }), /<span class="card-name card-name-xlong">Nova Syndicate<\/span>/);
    assert.match(render({ name: 'Stormcallers Academy' }), /<span class="card-name card-name-xlong">Stormcallers Academy<\/span>/);
    const css = await readStyles();
    assert.match(css, /\.card\s*\{[^}]*overflow-wrap: normal/, 'a word is never broken on the card face');
    for (const name of ['card-team', 'card-name']) {
      assert.match(css, new RegExp(`\\.${name}\\b[^{]*\\{[^}]*text-overflow: ellipsis`), `${name} is cut with an ellipsis`);
    }
  });

  test('one cap height on every card: a long name is tracked tighter and mildly condensed, only a very long one is set smaller', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const rules = [...card.matchAll(/\.card-name-x?long\b[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    const squeezes = rules.flatMap((body) => [...body.matchAll(/scaleX\(([\d.]+)\)/g)].map((m) => Number(m[1])));
    assert.ok(squeezes.length >= 2, 'long and very long names are condensed');
    for (const squeeze of squeezes) assert.ok(squeeze >= 0.88, `scaleX(${squeeze}) is tighter than 88%`);
    const long = /\n\.card-name-long \{([^}]*)\}/.exec(card)?.[1] ?? assert.fail('no rule for a long name');
    assert.doesNotMatch(long, /font-size/, 'a long name keeps the cap height of a short one');
    assert.match(long, /letter-spacing: /, 'a long name is fitted by its tracking first');
    assert.match(card, /\n\.card-name-xlong \{[^}]*font-size: /, 'only a very long name steps down in size');
    assert.doesNotMatch(card, /\.card-coach \.card-name/, 'a coach card sets its name like any other card');
    assert.match(card, /@container card \(min-width: 1px\) \{[^@]*\.card-name \{\s*text-align: center;/, 'the name is centred over the tier stone, on the card face only');
  });

  test('a page can switch off the cost, the crown, the club mark and the team line of its cards', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    assert.match(card, /\n\.card-cost \{[^}]*display: var\(--card-cost, grid\);/);
    assert.match(card, /\.card-orn::after \{[^}]*display: var\(--card-crown, block\);/);
    assert.match(card, /\.card-in > \.card-club \{\s*display: var\(--card-club, grid\);/);
  });

  test('a page hides the team line, the sockets or the divider visually only: their words stay for assistive technology', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    assert.doesNotMatch(card, /display: var\(--card-(?:team|sockets|divider)/, 'never display: none');
    const hidden = (name: string, selector: string) => {
      const block = new RegExp(`@container style\\(--card-${name}: none\\) \\{([\\s\\S]*?)\\n\\}`).exec(card)?.[1] ?? assert.fail(`no rule for --card-${name}: none`);
      const rule = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(block)?.[1] ?? assert.fail(`${selector} under --card-${name}: none`);
      for (const part of [/position: absolute/, /width: 1px/, /height: 1px/, /overflow: hidden/, /clip-path: inset\(50%\)/]) assert.match(rule, part, `${selector}: ${part}`);
      assert.doesNotMatch(rule, /display: none|visibility: hidden/);
      return block;
    };
    hidden('team', '.card-meta');
    const sockets = hidden('sockets', '.card-slots');
    assert.match(sockets, /\.card-chin \{[^}]*height: /, 'the foot closes up, no gap left');
    hidden('divider', '.card-tier');
    const html = createEta().render('card', {
      t: (key: MessageKey) => en[key],
      card: { tier: 3, role: 'Mid', coach: false, name: 'Caps', team: 'G2 Esports', subtitle: '', art: null, note: '', noteId: '', flagged: false, slots: { total: 2, filled: 1, text: '1/2 items' } },
    });
    for (const words of ['G2 Esports', en['tier.3'], '1/2 items', en['slot.Mid']]) assert.ok(textOf(html).includes(words), words);
  });

  test('pages tune the card through its own custom properties, not its internals', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    assert.match(card, /\n\.card-meta \{[^}]*font-size: var\(--card-team-size, /);
    assert.match(card, /\n\.card-shine \{[^}]*background: var\(--card-light, /);
    assert.match(card, /@container style\(--card-backdrop: on\) \{/, 'a page can light the window of each card');
  });

  test('a small card (about 150 px wide) keeps a readable name, tier stone and crest', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const small = /@container card \(max-width: (\d+)px\) \{([\s\S]*?)\n\}/.exec(card) ?? assert.fail('no rule for a small card');
    assert.ok(Number(small[1]) >= 150 && Number(small[1]) <= 200, `small means up to ${small[1]} px`);
    for (const part of ['.card-name', '.card-tier', '.card-orn::before', '.card-meta']) {
      assert.ok((small[2] ?? '').includes(`${part} {`) || (small[2] ?? '').includes(`${part},`), `${part} is adapted`);
    }
  });

  test('only the crown of gold leaves the body: no fin, and crest and corner pieces lie on the frame', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    assert.doesNotMatch(card, /fins/, 'no fins');
    const leaving = [...card.matchAll(/\n(\.card[^{\n]*) \{[^}]*(?:inset: [^;]*-\d|translate: [^;]*\s-\d[^;]*;)[^}]*\}/g)].map((m) => m[1]);
    assert.deepEqual(leaving.filter((selector) => /card-orn/.test(selector ?? '')), ['.card-orn::after'], 'the crown only');
  });

  test('a coach card has a frame of its own, in no tier metal', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const coach = /\n\.card\.card-coach \{([^}]*)\}/.exec(card)?.[1] ?? assert.fail('no coach frame');
    for (const property of ['--metal', '--inlay', '--bezel', '--trim']) assert.match(coach, new RegExp(`\\n {2}${property}: `), property);
    const tiers = [...card.matchAll(/\n\.card\.t[1-5] \{([^}]*)\}/g)].map((m) => /--metal: ([^;]*);/.exec(m[1] ?? '')?.[1]);
    assert.ok(!tiers.includes(/--metal: ([^;]*);/.exec(coach)?.[1]), 'not the metal of a tier');
    assert.ok(card.indexOf('\n.card.card-coach {') > card.lastIndexOf('\n.card.t5 {'), 'it follows the tiers, so it wins over them');
  });

  test('the card hides its club mark, coach logo and outline ornaments by itself, without a class of the lineup', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    assert.doesNotMatch(card, /\.slot\b/, 'no lineup class in the card stylesheet');
    assert.match(card, /\.card-orn,\s*\.card-in > \.card-club,\s*\.card-body > \.card-logo \{\s*display: none;/);
    assert.match(card, /@container card \([^)]*\) \{[^@]*\.card-in > \.card-club \{\s*display: var\(--card-club, grid\);/, 'drawn inside the card container; a board frees the corner with --card-club: none');
    const shown = [...card.matchAll(/\n\.card-body > \.card-(?:club|logo) \{([^}]*)\}/g)].map((m) => m[1] ?? '');
    for (const body of shown) assert.doesNotMatch(body, /\bdisplay:(?!\s*none)/, 'no later rule shows them again outside the container');
  });

  test('the role is a badge of its own on the frame, out of the team line', () => {
    const html = render({ cost: '8' });
    const meta = /<span class="card-meta">([\s\S]*?)<\/span>\n/.exec(html)?.[1] ?? assert.fail(html);
    assert.doesNotMatch(meta, /card-role/);
    assert.match(html, /<span class="card-role"><svg[^>]*><use href="#r-mid"><\/use><\/svg><span>Mid<\/span><\/span><span class="card-body">/, 'on the frame, under the cost gem, outside the art box');
  });

  test('every team lights its cards its own way when a page asks for it', async () => {
    const wash = (team: string) => /<span class="card [^"]*" data-wash="(\d)">/.exec(render({ team }))?.[1];
    const washes = ['G2 Esports', 'Fnatic', 'Karmine Corp', 'Team Heretics', 'Movistar KOI', 'GIANTX', 'SK Gaming', 'Team Vitality'].map(wash);
    assert.ok(washes.every((value) => value !== undefined), 'every card names its wash');
    assert.equal(wash('G2 Esports'), washes[0], 'the same team, the same wash');
    assert.ok(new Set(washes).size >= 4, 'teams differ');
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    for (const value of new Set(washes)) assert.match(card, new RegExp(`\\.card\\[data-wash="${value}"\\] \\{\\s*--wash-h: \\d+;`));
  });

  test('a portrait measured at build is framed to one eye line and one head size, by a bounded set of attributes', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const framed = (width: number, height: number, frame: Record<string, number> | undefined) =>
      /<img class="card-art card-art-portrait"[^>]*>/.exec(render({ art: { src: '/players/0123456789abcdef.webp', alt: 'Caps', splash: null, portrait: { width, height, frame } } }))?.[0] ?? assert.fail('no portrait');
    const unmeasured = framed(400, 400, undefined);
    assert.match(unmeasured, /data-frame="full"/, 'no measure: the framing by proportions');
    assert.doesNotMatch(unmeasured, /data-zoom|data-lift/);
    const values = { zoom: new Set<string>(), lift: new Set<string>() };
    for (const [width, height] of [[400, 400], [400, 316], [400, 284], [301, 300], [400, 520]] as const) {
      for (const eye of [0.12, 0.25, 0.32, 0.45, 0.6]) {
        for (const head of [0.18, 0.3, 0.42, 0.56, 0.75]) {
          for (const top of [0, 0.08]) {
            const img = framed(width, height, { eye, head, top });
            assert.doesNotMatch(img, /data-frame/);
            values.zoom.add(/data-zoom="(\d+)"/.exec(img)?.[1] ?? assert.fail(img));
            values.lift.add(/data-lift="(-?\d+)"/.exec(img)?.[1] ?? assert.fail(img));
          }
        }
      }
    }
    for (const zoom of values.zoom) assert.match(card, new RegExp(`\\[data-zoom="${zoom}"\\] \\{\\s*width: ${zoom}%;`), `zoom ${zoom}`);
    for (const lift of values.lift) assert.match(card, new RegExp(`\\[data-lift="${lift}"\\] \\{\\s*margin-top: ${lift}%;`), `lift ${lift}`);
    const smaller = /data-zoom="(\d+)"/.exec(framed(400, 400, { eye: 0.3, head: 0.56, top: 0.05 }))?.[1];
    const larger = /data-zoom="(\d+)"/.exec(framed(400, 400, { eye: 0.3, head: 0.3, top: 0.05 }))?.[1];
    assert.ok(Number(larger) > Number(smaller), 'a small head is enlarged more than a large one');
  });

  test('the sockets are settings forged in the frame: no plate behind them, a bevelled well each, a cut stone when filled', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const slots = /\n\.card-slots \{([^}]*)\}/.exec(card)?.[1] ?? assert.fail('no socket row');
    assert.doesNotMatch(slots, /background|box-shadow|border/, 'no pill');
    const socket = /\n\.card-slots i \{([^}]*)\}/.exec(card)?.[1] ?? assert.fail('no socket');
    assert.match(socket, /border: [^;]*solid transparent/, 'a bezel ring');
    assert.match(socket, /box-shadow: inset /, 'an inner shadow');
    assert.match(/\n\.card-slots \.is-filled \{([^}]*)\}/.exec(card)?.[1] ?? '', /conic-gradient/, 'a cut stone');
  });

  test('a name is fitted by its tracking: open when short, tight when long, one cap height', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const spacing = (selector: string) => Number(new RegExp(`\\n${selector.replace('.', '\\.')} \\{[^}]*letter-spacing: (-?[\\d.]+)em`).exec(card)?.[1] ?? NaN);
    assert.ok(spacing('.card-name-short') > spacing('.card-name') && spacing('.card-name') > spacing('.card-name-long'), 'short > base > long');
    assert.doesNotMatch(/\n\.card-name-short \{([^}]*)\}/.exec(card)?.[1] ?? '', /font-size|transform/);
  });

  test('no switch makes a name of up to 11 letters larger than the base size: only a short name may grow', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const base = Number(/\n\.card-name \{[^}]*font-size: clamp\([^,]*, ([\d.]+)cqi/.exec(card)?.[1] ?? NaN);
    assert.ok(base > 0);
    const sizes = [...card.matchAll(/([^{};]*\.card-name[^{};]*)\{([^}]*)\}/g)].flatMap(([, selector, body]) =>
      [...(body ?? '').matchAll(/font-size: (?:clamp\([^,]*, )?([\d.]+)cqi/g)].map((m) => ({ selector: (selector ?? '').trim(), size: Number(m[1]) })),
    );
    for (const { selector, size } of sizes) {
      if (/card-name-short/.test(selector) && !/:not\(/.test(selector)) continue;
      assert.ok(size <= base, `${selector}: ${size}cqi is larger than the base ${base}cqi`);
    }
  });

  test('rarity is a change of build: each tier its own graded ground, a raised crest from amethyst up, a larger crown on gold', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const rule = (n: number) => (n === 1 ? /\n\.card \{([^}]*)\}/ : new RegExp(`(?<!,)\\n\\.card\\.t${n} \\{([^}]*)\\}`)).exec(card)?.[1] ?? assert.fail(`t${n}`);
    const stage = (n: number) => /\n {2}--stage: ([^;]*);/.exec(rule(n))?.[1] ?? assert.fail(`t${n} ground`);
    assert.equal(new Set([1, 2, 3, 4, 5].map(stage)).size, 5, 'five grounds');
    assert.ok((stage(3).match(/circle at/g) ?? []).length >= 3, 'sapphire: rings');
    assert.match(stage(4), /repeating-linear-gradient/, 'amethyst: holo streaks');
    assert.match(stage(5), /repeating-conic-gradient/, 'gold: radiant foil');
    assert.doesNotMatch(stage(2), /repeating/, 'jade: a plain radial');
    assert.match(stage(1), /repeating-linear-gradient\(0deg/, 'steel: a brushed grey');
    for (const n of [4, 5]) assert.match(rule(n), /\n {2}--crest-lift: /, `t${n}: a raised crest`);
    for (const n of [2, 3]) assert.doesNotMatch(rule(n), /--crest-lift/, `t${n}: the crest stays on the band`);
    assert.match(/\n\.card-orn::before \{([^}]*)\}/.exec(card)?.[1] ?? '', /translate: 0 calc\(-1 \* var\(--crest-lift, 0%\)\);/);
    const crown = /\n\.card-orn::after \{([^}]*)\}/.exec(card)?.[1] ?? '';
    assert.ok(Number(/height: ([\d.]+)cqi/.exec(crown)?.[1]) >= 12, 'a larger crown');
    for (const n of [4, 5]) assert.match(rule(n), /\n {2}--name-foil: /, `t${n}: foil lettering`);
    assert.match(card, /\n {4}background: var\(--name-foil\), /, 'the foil lies over the lettering');
  });

  test('badges stay off the face: the club on the frame corner, the role glyph engraved in tier metal, the cost numeral large', async () => {
    const render = (card: Record<string, unknown>) =>
      createEta().render('card', {
        t: (key: MessageKey) => en[key],
        card: { tier: 3, role: 'Mid', coach: false, name: 'Caps', team: 'G2 Esports', subtitle: '', art: null, note: '', noteId: '', flagged: false, ...card },
      });
    const html = render({ teamLogo: { url: '/teams/0123456789abcdef.png', alt: 'G2 Esports', width: 256, height: 256 } });
    assert.match(html, /<span class="card-club"><img[^>]*><\/span><span class="card-body">/, 'the club mark sits on the frame, outside the window');
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    for (const n of [1, 2, 3, 4, 5]) assert.match(card, new RegExp(`\\.card\\.t${n} \\.card-role \\.icon \\{ fill: url\\("#m${n}"\\)`), `t${n} role glyph`);
    assert.doesNotMatch(/\n\.card-role \{([^}]*)\}/.exec(card)?.[1] ?? '', /color: (#fff|white|var\(--ink-a\))/, 'no white glyph on the role');
    const numeral = Number(/\n\.card-cost > b \{[^}]*font-size: clamp\([^,]*, ([\d.]+)cqi/.exec(card)?.[1]);
    assert.ok(numeral / 26 >= 0.58, `the numeral is ${numeral}cqi on a 26cqi gem`);
    assert.match(card, /\n\.card\.t5 \.card-cost::after \{\s*display: none;/, 'gold keeps the hex outline of its gem');
    assert.match(card, /\n\.card-plate \{[^}]*background: repeating-linear-gradient\(90deg/, 'an engraved rail between the picture and the plate');
  });

  test('a measured portrait is lowered under the header band: the head never rises into the badges', async () => {
    const render = (art: unknown) =>
      createEta().render('card', { t: (key: MessageKey) => en[key], card: { tier: 4, role: 'Mid', coach: false, name: 'Caps', team: 'G2', subtitle: '', art, note: '', noteId: '', flagged: false } });
    for (const [width, height] of [[400, 400], [400, 316], [400, 284]] as const) {
      for (const eye of [0.2, 0.3, 0.45]) {
        for (const head of [0.25, 0.4, 0.55]) {
          for (const top of [0, 0.03, 0.06, 0.12]) {
            const img = /<img class="card-art card-art-portrait"[^>]*>/.exec(render({ src: '/players/0123456789abcdef.webp', alt: 'Caps', splash: null, portrait: { width, height, frame: { eye, head, top } } }))?.[0] ?? assert.fail('no portrait');
            const zoom = Number(/data-zoom="(\d+)"/.exec(img)?.[1]) / 100;
            const lift = Number(/data-lift="(-?\d+)"/.exec(img)?.[1]) / 100;
            if (top >= 0.05) assert.ok(lift + top * (height / width) * zoom >= 0.09, `head top ${lift + top * (height / width) * zoom} for ${JSON.stringify({ width, height, eye, head, top })}`);
            else assert.ok(lift <= 0.12, 'a head cut by its photo hides that edge under the band');
          }
        }
      }
    }
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    assert.match(/\n\.card-body::after \{([^}]*)\}/.exec(card)?.[1] ?? '', /--band/, 'the window has a header band');
  });

  test('round 15: a centred head, one badge component, an angular team plaque, calm grounds, sockets only where there are slots', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const render = (art: unknown) =>
      createEta().render('card', { t: (key: MessageKey) => en[key], card: { tier: 4, role: 'Mid', coach: false, name: 'Caps', team: 'G2', subtitle: '', art, note: '', noteId: '', flagged: false } });
    const img = (frame: Record<string, number>) => /<img class="card-art card-art-portrait"[^>]*>/.exec(render({ src: '/players/0123456789abcdef.webp', alt: 'Caps', splash: null, portrait: { width: 400, height: 320, frame } }))?.[0] ?? assert.fail('no portrait');
    assert.doesNotMatch(img({ eye: 0.4, head: 0.4, top: 0.06 }), /data-shift/, 'no measure of the centre, no shift');
    const shifts = new Set<string>();
    for (const cx of [0.3, 0.4, 0.46, 0.5, 0.54, 0.6, 0.7]) shifts.add(/data-shift="(-?\d+)"/.exec(img({ eye: 0.4, head: 0.4, top: 0.06, cx }))?.[1] ?? assert.fail(String(cx)));
    for (const shift of shifts) assert.match(card, new RegExp(`\\[data-shift="${shift}"\\] \\{\\s*translate: ${shift}% 0;`), `shift ${shift}`);
    assert.ok(Number(/data-shift="(-?\d+)"/.exec(img({ eye: 0.4, head: 0.4, top: 0.06, cx: 0.4 }))?.[1]) > 0, 'a head left of centre moves right');
    const zooms = [0.25, 0.3, 0.35].map((eye) => /data-zoom="(\d+)"/.exec(img({ eye, head: 0.4, top: 0.06 }))?.[1]);
    assert.equal(new Set(zooms).size, 1, 'one head size whatever the crop');

    assert.match(card, /\n\.card-in > \.card-club \{[^}]*width: var\(--crest-size\);[^}]*border: var\(--badge-ring\) solid transparent;/, 'the club mark has its own seal size and the shared ring');
    assert.match(/\n\.card-role \{([^}]*)\}/.exec(card)?.[1] ?? '', /border: var\(--badge-ring\) solid transparent;/);
    assert.doesNotMatch(card, /\.card\.t\d \.card-cost > \.icon \{[^}]*stroke-width/, 'one stroke for every gem');
    const single = Number(/\n\.card-cost > b \{[^}]*font-size: clamp\([^,]*, ([\d.]+)cqi/.exec(card)?.[1]);
    const wide = Number(/\n\.card-cost > \.card-cost-wide \{[^}]*font-size: clamp\([^,]*, ([\d.]+)cqi/.exec(card)?.[1]);
    assert.ok(wide >= single * 0.95, `two figures keep the stroke of one (${wide} vs ${single})`);
    assert.match(/\n\.card-cost > \.card-cost-wide \{([^}]*)\}/.exec(card)?.[1] ?? '', /transform: scaleX\(0\.[78]\d*\)/, 'condensed instead');

    assert.match(/\n\.card-meta \{([^}]*)\}/.exec(card)?.[1] ?? '', /clip-path: polygon\(/, 'an angular plaque');
    assert.match(card, /\.card\.t5 \.card-team[^{]*\{[^}]*background-clip: text/, 'foil team lettering on gold');

    const grounds = [...card.matchAll(/\n {2}--stage: ([^;]*);/g)].map((m) => m[1] ?? '').join(';\n');
    for (const [, body] of grounds.matchAll(/(?:repeating-(?:linear|conic)-gradient|radial-gradient\(circle at 50% 37%)\(([^;]*?)\)(?:, |;)/g)) {
      for (const [, alpha] of (body ?? '').matchAll(/rgba\([^)]*, ([\d.]+)\)/g)) assert.ok(Number(alpha) <= 0.15, `ground geometry at ${alpha}`);
    }
    for (const [, rays] of card.matchAll(/\n {2}--rays: ([\d.]+);/g)) assert.ok(Number(rays) <= 0.15, `rays at ${rays}`);

    assert.doesNotMatch(/\n\.card-chin \{([^}]*)\}/.exec(card)?.[1] ?? '', /background/, 'no recess on a foot without sockets');
    assert.match(card, /\n\.card-chin:has\(\.card-slots i\) \{[^}]*background:/, 'the recess only where there are sockets');
    assert.doesNotMatch(card, /filigree\.svg/, 'a simple bevelled divider');
  });

  test('round 17: seated badges on the frame, struck lettering, dividers and plates in tier metal; ports from round 16', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const rule = (n: number) => (n === 1 ? /\n\.card \{([^}]*)\}/ : new RegExp(`(?<!,)\\n\\.card\\.t${n} \\{([^}]*)\\}`)).exec(card)?.[1] ?? assert.fail(`t${n}`);
    const prop = (n: number, name: string) => new RegExp(`\\n {2}${name}: ([^;]*);`).exec(rule(n))?.[1];
    const t1 = /(?<!,)\n\.card\.t1 \{([^}]*)\}/.exec(card)?.[1] ?? assert.fail('t1');

    // Ports: pages may scale the portrait; the coach is framed in steel with an embossed emblem.
    assert.match(/\n\.card-body > \.card-art-portrait \{([^}]*)\}/.exec(card)?.[1] ?? '', /scale: var\(--card-portrait-scale, 1\);[^}]*transform-origin: 50% 0;/);
    const bezel = /\n\.card\.card-coach \{[^}]*--bezel: #([0-9a-f]{6});/.exec(card)?.[1] ?? assert.fail('coach bezel');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(bezel.slice(i, i + 2), 16));
    assert.ok(Math.max(r!, g!, b!) - Math.min(r!, g!, b!) <= 32, `steel, not gold (#${bezel})`);
    assert.match(/(?<!,)\n\.card-body > \.card-logo \{([^}]*)\}/.exec(card)?.[1] ?? '', /drop-shadow\(-1px -1px 0 [^;]*var\(--rimglow\)/);

    // 1. The badges are seated on the frame: the role seal sits on the left rail, smaller than the gem, with a contact shadow.
    const role = /\n\.card-role \{([^}]*)\}/.exec(card)?.[1] ?? '';
    assert.match(role, /left: calc\(var\(--gem-top\) \* 0\.5\);/, 'on the rail, not centred over the picture');
    assert.match(/\n\.card-in \{[^}]*--role-size: calc\(var\(--gem-size\) \* 0\.(\d+)\);/.exec(card)?.[0] ?? '', /\* 0\.6\d\)/, 'a seal about two thirds of the gem');
    assert.match(role, /box-shadow: [^;]*inset 0 0 0 [\d.]+px rgba\(0, 0, 0[^;]*0\.\d+rem 0\.\d+rem [\d.]+rem rgba\(0, 0, 0/, 'a seat line and a contact shadow');
    assert.doesNotMatch(card, /card-corner/, 'no module cut out of the window');
    // 2. The legendary numeral sits on dark enamel.
    const enamel = /\n\.card\.t5 \.card-cost \{[^}]*color: #([0-9a-f]{6});/.exec(card)?.[1] ?? assert.fail('gold gem fill');
    assert.ok(parseInt(enamel.slice(0, 2), 16) < 0x50, `a dark enamel (#${enamel})`);
    // 3. One light struck fill below gold; the escalation is a foil sweep, none on steel.
    const fills = [1, 2, 3, 4].map((n) => prop(n, '--ink-b') ?? prop(1, '--ink-b'));
    assert.equal(new Set(fills).size, 1, `one light fill on every tier below gold: ${fills}`);
    for (const n of [2, 3, 4, 5]) assert.match(prop(n, '--name-foil') ?? '', /gradient/, `t${n} has a foil sweep`);
    assert.doesNotMatch(prop(1, '--name-foil') ?? '', /rgba\((?!0, 0, 0, 0\))/, 'plain on steel');
    // 4. Dividers in five materials, tapered at both ends.
    const blades = [1, 2, 3, 4, 5].map((n) => (n === 1 ? /--blade-fill: ([^;]*);/.exec(t1)?.[1] : prop(n, '--blade-fill')));
    assert.ok(blades.every(Boolean) && new Set(blades).size === 5, 'five divider materials');
    assert.match(card, /\n\.card-tier::before,\n\.card-tier::after \{[^}]*background: var\(--blade-fill\);[^}]*clip-path: polygon\(0 50%, 100% 0, 100% 100%\);/);
    // 5. The team plaque: tier-tinted inner gradient, text about 10% larger.
    const meta = /\n\.card-meta \{([^}]*)\}/.exec(card)?.[1] ?? '';
    assert.match(meta, /font-size: var\(--card-team-size, clamp\([^,]*, 10\.4cqi, /);
    assert.match(meta, /background: linear-gradient\(180deg, color-mix\(in srgb, var\(--tc\)/);
    // 6. The sockets sit in a chamfered recess; no rail without sockets.
    assert.match(card, /\n\.card-slots::before \{[^}]*clip-path: polygon\(/);
    assert.match(card, /\n\.card-chin:not\(:has\(\.card-slots i\)\)::before,\n\.card-chin:not\(:has\(\.card-slots i\)\)::after \{\s*visibility: hidden;/);
    // 7. Brushed grain and one raking light on steel; engraving on jade.
    assert.match(t1, /--etch: repeating-linear-gradient\(0deg/);
    assert.match(t1, /--streak: linear-gradient\(/);
    assert.match(prop(2, '--etch') ?? '', /repeating-linear-gradient\(45deg/);
    // 8. The crown casts a shadow onto the frame.
    assert.match(prop(5, '--crown-mount') ?? '', /radial-gradient/);
  });

  test('every tier steps up in material and in ornament: its own inlay, and a crest that grows from jade to gold', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const tier = (n: number) => new RegExp(`(?<!,)\\n\\.card\\.t${n} \\{([^}]*)\\}`).exec(card)?.[1] ?? assert.fail(`t${n}`);
    const prop = (n: number, name: string) => new RegExp(`\\n {2}${name}: ([^;]*);`).exec(String(tier(n)))?.[1];
    const inlays = [1, 2, 3, 4, 5].map((n) => prop(n, '--inlay') ?? (n === 5 ? 'gold groove' : undefined));
    assert.ok(inlays.every(Boolean), 'each tier names its inlay');
    assert.equal(new Set(inlays).size, 5, 'five materials');
    const crests = [2, 3, 4, 5].map((n) => Number(prop(n, '--crest-w')?.replace('cqi', '')));
    assert.ok(crests.every((w, i) => w > 0 && (i === 0 || w > crests[i - 1]!)), `crests grow: ${crests}`);
    for (const n of [2, 3, 4, 5]) assert.match(prop(n, '--crest') ?? '', /url\("\/textures\/crest/, `t${n} has a crest`);
  });

  test('the role badge is set under the cost gem with a 4 px gap, and the plate lies over the foot of the picture', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const role = /\n\.card-role \{([^}]*)\}/.exec(card)?.[1] ?? assert.fail('no role badge');
    assert.match(role, /top: calc\(var\(--gem-top\) \+ var\(--gem-size\) \* 1\.1 \+ 4px\);/, '4 px clear of the collar, which is 10% larger than the stone');
    assert.match(role, /width: var\(--role-size\);/);
    const cost = /\n\.card-cost \{([^}]*)\}/.exec(card)?.[1] ?? '';
    assert.match(cost, /top: var\(--gem-top\);[\s\S]*width: var\(--gem-size\);/, 'the gem and the badge share their measures');
    const z = (selector: string) => Number(new RegExp(`\\n${selector.replace(/[.>]/g, (c) => `\\${c}`)} \\{[^}]*z-index: (\\d+);`).exec(card)?.[1] ?? NaN);
    assert.ok(z('.card-plate') > z('.card-body'), 'the plate overlaps the picture');
    assert.match(/\n\.card-plate \{([^}]*)\}/.exec(card)?.[1] ?? '', /box-shadow: [^;]*, 0 -[^;]*rgba\(0, 0, 0/, 'and throws a shadow up onto it');
  });

  test('the team strip is a well: inset bevel, a lit lower lip and a border in the tier colour', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const meta = /\n\.card-meta \{([^}]*)\}/.exec(card)?.[1] ?? assert.fail('no team strip');
    assert.match(meta, /var\(--trim\) border-box/, 'a rim of the tier metal');
    assert.match(meta, /box-shadow: inset 0 [^;]*#000/);
    assert.match(meta, /font-size: var\(--card-team-size, /, 'the page switch keeps its name');
  });

  test('the gem and the five tier metals the stylesheet names are defined once in the page sprite', async () => {
    const app = await appWith('sprite', null);
    const html = (await app.inject({ method: 'GET', url: '/' })).body;
    assert.equal(html.split('<symbol id="gem"').length - 1, 1);
    const named = new Set([...(await readStyles()).matchAll(/url\(["']?#([\w-]+)["']?\)/g)].map((m) => m[1] ?? ''));
    assert.deepEqual([...named].sort(), ['m1', 'm2', 'm3', 'm4', 'm5']);
    for (const id of named) assert.equal(html.split(`<linearGradient id="${id}"`).length - 1, 1, id);
  });
});

describe('style, font, textures and motion (NFR-PERF-3, CSP)', () => {
  const ORDER = ['tokens', 'base', 'card', 'board', 'items', 'packs', 'collection', 'ranking', 'pages'].map((name) => `/css/${name}.css`);

  test('one stylesheet per element in a fixed cascade order; the landing links only the shell, the card and its own page sheet; every one is served as CSS', async () => {
    assert.deepEqual(await stylesheetPaths(), ORDER);
    const app = await appWith('styles', null);
    const html = (await app.inject({ method: 'GET', url: '/' })).body;
    const linked = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
    assert.deepEqual(linked, ['tokens', 'base', 'card', 'pages'].map((name) => `/css/${name}.css`));
    // The 404 draws an empty card slot, so it links the card's sheet too.
    const missing = (await app.inject({ method: 'GET', url: '/no-such-page' })).body;
    assert.deepEqual(
      [...missing.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]),
      ['tokens', 'base', 'card', 'pages'].map((name) => `/css/${name}.css`),
    );
    for (const url of ORDER) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      assert.match(String(res.headers['content-type']), /^text\/css/, url);
      assert.ok(res.body.trim().length > 0, `${url} is not empty`);
    }
  });

  test('a template without a list of its own links every stylesheet, in cascade order, so no page is left unstyled', () => {
    assert.deepEqual(stylesFor('no-such-template.eta'), [...STYLESHEETS]);
    assert.deepEqual(STYLESHEETS.map((name) => `/css/${name}.css`), ORDER);
  });

  test('the stylesheets only request our own font and textures', async () => {
    const css = await readStyles();
    assert.doesNotMatch(css, /@import/);
    const urls = [...css.matchAll(/url\(([^)]*)\)/g)].map((m) => (m[1] ?? '').replace(/^["']|["']$/g, ''));
    // A bare fragment names a gradient of the page's own sprite: it requests nothing.
    const files = urls.filter((url) => !/^#m[1-5]$/.test(url));
    assert.ok(files.length > 0);
    for (const url of files) assert.match(url, /^\/(fonts|textures)\/[a-z0-9-]+\.(woff2|svg|webp)$/, url);
    const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    assert.equal(faces.length, 1, 'one self-hosted font');
    assert.match(faces[0] ?? '', /font-display:\s*swap/);
    assert.match(faces[0] ?? '', /src:\s*url\(["']?\/fonts\/big-shoulders-display\.woff2["']?\)\s*format\(["']woff2["']\)/);
  });

  test('the font and every texture are served from our origin, the font with its license next to it', async () => {
    const app = await appWith('assets', null);
    const css = await readStyles();
    const urlsIn = (sheet: string) => new Set([...sheet.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map((m) => m[1] ?? '').filter((url) => !url.startsWith('#')));
    const urls = urlsIn(css);
    const cardUrls = urlsIn(await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8'));
    let fontBytes = 0;
    let textureBytes = 0;
    let cardTextureBytes = 0;
    for (const url of urls) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      if (url.startsWith('/fonts/')) {
        assert.match(String(res.headers['content-type']), /font\/woff2/, url);
        fontBytes += res.rawPayload.length;
      } else {
        assert.match(String(res.headers['content-type']), /image\/(svg\+xml|webp)/, url);
        assert.doesNotMatch(res.body, /<script|href="http|url\(http/i, `${url}: a texture requests nothing`);
        textureBytes += res.rawPayload.length;
        if (cardUrls.has(url)) cardTextureBytes += res.rawPayload.length;
      }
    }
    assert.ok(fontBytes > 0 && fontBytes <= 40_000, `font is ${fontBytes} bytes`);
    // The card's material maps (brushed metal, enamel, painted light) and ornaments: a few KB each, 16 KB together.
    assert.ok(cardTextureBytes > 0 && cardTextureBytes <= 16_000, `card textures are ${cardTextureBytes} bytes`);
    // Every element's textures together, raw. The first-visit transfer budget (NFR-PERF-3) is enforced in visual-a.test.ts.
    assert.ok(textureBytes <= 40_000, `textures are ${textureBytes} bytes`);
    const license = await readFile(new URL('../../public/fonts/OFL.txt', import.meta.url), 'utf8');
    assert.match(license, /SIL Open Font License, Version 1\.1/);
    assert.match(license, /Big Shoulders/);
  });

  test('the motion script is a deferred same-origin file and the scripts stay under 40 KB compressed', async () => {
    const scripts = await scriptPaths();
    assert.deepEqual(scripts, ['/vendor/htmx.min.js', '/js/app.js', '/js/motion.js']);
    const app = await appWith('motion', null);
    let gzip = 0;
    for (const url of scripts) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      assert.match(String(res.headers['content-type']), /javascript/, url);
      gzip += gzipSync(res.body).length;
    }
    assert.ok(gzip <= 40_000, `scripts are ${gzip} bytes gzipped`);
  });

  test('motion is an enhancement: springs on animation frames, nothing for reduced motion, no inline style attribute', async () => {
    const js = await readFile(new URL('../../public/js/motion.js', import.meta.url), 'utf8');
    assert.match(js, /prefers-reduced-motion: reduce/);
    assert.match(js, /requestAnimationFrame/);
    assert.match(js, /pointermove/);
    assert.match(js, /setProperty\(/, 'the highlight follows the pointer through custom properties');
    assert.doesNotMatch(js, /setAttribute\(\s*['"]style|innerHTML|eval\(|new Function/);
  });

  test('a frame of motion restyles only the parts that move: the faces take a transform, the shine the light', async () => {
    // Measured 2026-12-08: the script wrote six inherited numbers on `.card`, and the card derived inherited values from
    // them (--tilt, --holo), so every frame of a handled card restyled all of it: a tap cost ~400 ms of style on a
    // 4x-throttled phone, and a pointer over the landing's cards held a 6x-throttled computer at 21-24 fps.
    const js = (await readFile(new URL('../../public/js/motion.js', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.match(js, /\[\.\.\.card\.children\]/, 'the faces of the card are what turns');
    assert.match(js, /face\.style\.setProperty\('transform'/, 'each face takes the tilt as a transform of its own');
    assert.match(js, /querySelector\('\.card-shine'\)/, 'the light is written on the shine');
    assert.doesNotMatch(js, /\bcard\.style\b/, 'nothing is written on the card itself');
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    // The lift shadow comes and goes with a class, not with a number written on every frame.
    assert.match(card, /\n\.card::after \{[^}]*transition: opacity/);
    assert.match(card, /\n\.card\.is-lifted::after \{[^}]*opacity: 1/);
    // Under the pointer the foil, the holo, the portrait and the rays hold still: no rule of a card in motion moves them.
    const css = (await readStyles()).replace(/\/\*[\s\S]*?\*\//g, '');
    const moved = [...css.matchAll(/([^{}]*\.is-live[^{}]*)\{([^}]*)\}/g)].filter((m) => /var\(--m[xy]\b/.test(m[2]!)).map((m) => m[1]!.trim());
    assert.deepEqual(moved, []);
  });

  test('a finger moves a card only once its touch is a press: a touch that becomes a scroll never moves it', async () => {
    // Measured 2026-12-09 on a 4x-throttled phone: a scroll begun on a card pressed it at once (the browser reports
    // `pointerover` and `pointerdown` before it knows the touch is a scroll), which cost 425 ms of work and a 63 ms frame
    // where a scroll begun beside the cards cost 97 ms and no frame over 7 ms.
    const js = (await readFile(new URL('../../public/js/motion.js', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.match(js, /pointerType === 'touch' && !pressing\) return;/, 'a finger is followed only while its press is confirmed');
    assert.match(js, /setTimeout\(/, 'a touch waits a moment before it presses');
    assert.match(js, /addEventListener\('pointercancel'/, 'a touch the browser takes for a scroll is dropped');
  });

  test('reduced motion and forced colors keep a static, readable card', async () => {
    const css = await readStyles();
    const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1] ?? '').join('\n');
    assert.match(reduced, /\.card[^{]*\{[^}]*animation: none/, 'no sheen animation');
    assert.match(reduced, /\.card-in\s*\{[^}]*transform: none/, 'no tilt');
    const forced = [...css.matchAll(/@media \(forced-colors: active\)\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1] ?? '').join('\n');
    assert.match(forced, /\.card-tier-name\s*\{/, 'the tier name is shown as text');
    assert.match(forced, /\.card-in\s*\{[^}]*border:/);
  });

  test('every tier keeps the same plate lines, and the sockets lie whole in their groove', async () => {
    const card = await readFile(new URL('../../public/css/card.css', import.meta.url), 'utf8');
    const tierRules = [...card.matchAll(/([^{}]*\.t[1-5]\b[^{}]*)\{([^}]*)\}/g)].map((m) => [m[1] ?? '', m[2] ?? ''] as const);
    for (const [selector, body] of tierRules) {
      assert.doesNotMatch(body, /(?:^|[\s;])(?:font-size|line-height|margin(?:-[a-z]+)?|block-size)\s*:/, `${selector.trim()}: a tier moves no line of the plate`);
    }
    assert.match(card, /\n\.card-tier \{[^}]*\n {2}height: 1em;/, 'the tier row has one height');
    const slots = /\n\.card-slots \{([^}]*)\}/.exec(card)?.[1] ?? assert.fail('no socket rule');
    assert.doesNotMatch(slots, /clip-path|overflow/, 'nothing cuts the sockets');
    assert.match(slots, /min-width: calc\(3 \* /, 'the groove is as long as three sockets on every card');
  });

  test('the card keeps one silhouette: no tier changes its shape or its size', async () => {
    const css = await readStyles();
    const tierRules = [...css.matchAll(/([^{}]*\.t[1-5]\b[^{}]*)\{([^}]*)\}/g)].map((m) => [m[1] ?? '', m[2] ?? ''] as const);
    assert.ok(tierRules.length >= 5);
    for (const [selector, body] of tierRules) {
      assert.doesNotMatch(body, /clip-path|aspect-ratio|(?:^|[\s;])(?:min-|max-)?(?:width|height)\s*:|border-radius|padding/, selector.trim());
    }
  });
});
