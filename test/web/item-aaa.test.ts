/**
 * The AAA item card (odd/tasks/aaa-visual.md, E3): a portrait object with an emblem medallion drawn for its stat, the
 * bonus on a badge, the cost on a labelled gem, the goal as one big stat line (the sentence stays for assistive
 * technology), a status pill and the time left (the exact instant stays in the page). Everything here goes through
 * `itemView`, `equipPanels` and the templates; nothing needs the database.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { COACH_ITEM_STATS, PLAYER_ITEM_STATS } from '../../src/items/index.ts';
import type { ItemDefinition } from '../../src/items/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { equipPanels } from '../../src/web/pages/equip.ts';
import { itemLabel, itemView, meterView } from '../../src/web/pages/item-views.ts';
import { createEta } from '../../src/web/view.ts';
import { textOf } from './pages/helpers.ts';

const t = (key: MessageKey): string => en[key];
const tEs = (key: MessageKey): string => es[key];
const NOW = new Date('2027-02-17T12:00:00Z');
const SPLIT_END = new Date('2027-03-15T00:00:00Z');
const SPRITE = new URL('../../src/web/views/icons.eta', import.meta.url);
const EMBLEMS = new URL('../../public/textures/item-emblems.svg', import.meta.url);
const STYLE = new URL('../../public/css/items.css', import.meta.url);

function definition(over: Partial<ItemDefinition> = {}): ItemDefinition {
  return {
    id: 1,
    key: 'k',
    competitionSlug: 'lec',
    season: 2026,
    active: true,
    target: 'player',
    role: 'Top',
    stat: 'damage_to_champions',
    op: '>=',
    threshold: 23000,
    tier: 'gold',
    ...over,
  };
}

const render = (item: unknown, translate = t) => createEta().render('item.eta', { t: translate, item });

describe('item view model (E3)', () => {
  test('every stat an item can be about has its own emblem: a faceted medal in our own SVG file, not in the page sprite', async () => {
    const emblems = await readFile(EMBLEMS, 'utf8');
    const sprite = await readFile(SPRITE, 'utf8');
    const ids = new Set<string>();
    for (const [target, stats] of [['player', PLAYER_ITEM_STATS], ['coach', COACH_ITEM_STATS]] as const) {
      for (const stat of stats) {
        const view = itemView(t, 'en', definition({ target, stat, role: null }));
        assert.match(view.emblem, /^e-[a-z-]+$/, `${target}:${stat}`);
        const [, symbol = ''] = emblems.match(new RegExp(`<symbol id="${view.emblem}" viewBox="[^"]+">(.*?)</symbol>`)) ?? [];
        assert.ok(symbol.length > 0, `symbol ${view.emblem}`);
        assert.equal(emblems.split(`<symbol id="${view.emblem}"`).length - 1, 1, `symbol ${view.emblem} is drawn once`);
        // One construction for the whole set. An object seated in its socket: the shadow it casts on the floor, the
        // thickness of its body under the face, facets lit and shaded by geometry, a rim light in the enamel's
        // colour on its dark edges, and exactly one specular highlight.
        assert.match(symbol, /^<path d="[^"]+" fill="#02030a" fill-opacity="[.\d]+" transform="translate\([\d. ]+\)"\/>/, `${view.emblem}: cast shadow`);
        assert.match(symbol, /<path d="[^"]+"[^>]* transform="translate\([\d. ]+\)"[^>]*\/><path d="[^"]+" fill="#000" fill-opacity="[.\d]+" transform="translate/, `${view.emblem}: body`);
        assert.match(symbol, /fill="#fff" fill-opacity="[.\d]+"/, `${view.emblem}: lit facets`);
        assert.match(symbol, /fill="#000" fill-opacity="[.\d]+"\/>/, `${view.emblem}: shaded facets`);
        assert.match(symbol, /fill="none" stroke="currentColor"/, `${view.emblem}: rim light`);
        assert.equal(symbol.split(' fill="#fff"/>').length - 1, 1, `${view.emblem}: one specular highlight`);
        // Emissive: the enamel glows around itself (a swollen, faint copy in its own colour) and a band of light
        // crosses the face of the metal.
        assert.match(symbol, /fill="none" stroke="currentColor" stroke-opacity="[.\d]+" stroke-width="[6-9]"/, `${view.emblem}: enamel glow`);
        assert.match(symbol, /data-sweep/, `${view.emblem}: specular sweep`);
        // A rim highlight along the edges that face the key light: the figure again, nudged up and left, under it.
        assert.match(symbol, /<path data-rim="" d="[^"]+" [^>]*transform="translate\(-[.\d]+ -[.\d]+\)"/, `${view.emblem}: rim highlight`);
        // Two materials: the metal takes the inherited fill, the enamel takes the current colour.
        assert.match(symbol, /fill="currentColor"/, `${view.emblem}: enamel`);
        ids.add(view.emblem);
      }
    }
    // Player kills and team kills are different goals: they do not share a drawing.
    assert.equal(ids.size, PLAYER_ITEM_STATS.length + COACH_ITEM_STATS.length);
    assert.equal(emblems.split('<symbol ').length - 1, ids.size);
    // Geometry drawn by us, and two gradients of light laid over it (a sheen across metal, a glow inside enamel):
    // no filter, no image, nothing from another origin, no script.
    assert.doesNotMatch(emblems, /<filter|<image|<script|href=|style=/);
    assert.deepEqual([...new Set([...emblems.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]))].sort(), ['#e-glow', '#e-sheen']);
    // A browser resolves those two names in the emblem file or in the page, depending on the browser: both have them,
    // and they are the same.
    for (const id of ['e-sheen', 'e-glow']) {
      const [inFile] = emblems.match(new RegExp(`<(linear|radial)Gradient id="${id}".*?</\\1Gradient>`)) ?? [];
      assert.ok(inFile, `${id} in the emblem file`);
      assert.ok(sprite.includes(inFile), `${id} in the page sprite, identical`);
    }
    // The page sprite keeps the small marks only: the emblems are loaded where items are shown.
    assert.match(sprite, /<!-- E3 item emblems -->/);
    assert.doesNotMatch(sprite, /<symbol id="e-|e-relief|<filter/);
    for (const [, symbol = ''] of emblems.matchAll(/<symbol [^>]*>(.*?)<\/symbol>/g)) {
      assert.match(symbol, /fill="url\(#e-sheen\) none"/);
      assert.match(symbol, /fill="url\(#e-glow\) none"/);
    }
    for (const id of ['ri-top', 'ri-jgl', 'ri-mid', 'ri-adc', 'ri-sup', 'ri-co', 'ri-any', 'i-clock']) {
      assert.equal(sprite.split(`<symbol id="${id}"`).length - 1, 1, `symbol ${id}`);
    }
  });

  test('each stat family has its own socket silhouette: combat, economy, vision, objectives', () => {
    const family = (target: 'player' | 'coach', stat: ItemDefinition['stat']) => itemView(t, 'en', definition({ target, stat, role: null })).family;
    for (const stat of ['kills', 'deaths', 'assists', 'damage_to_champions'] as const) assert.equal(family('player', stat), 'combat', stat);
    for (const stat of ['cs', 'gold'] as const) assert.equal(family('player', stat), 'economy', stat);
    assert.equal(family('player', 'vision_score'), 'vision');
    assert.equal(family('coach', 'kills'), 'combat');
    for (const stat of ['towers', 'dragons', 'barons', 'rift_heralds', 'inhibitors', 'void_grubs'] as const) assert.equal(family('coach', stat), 'objective', stat);
    assert.match(render(itemView(t, 'en', definition({ stat: 'cs' }))), /<span class="item-medal fam-economy" aria-hidden="true">/);
  });

  test('the goal is a stat line (sign, number, per game) and the sentence is kept', () => {
    const atLeast = itemView(t, 'en', definition());
    assert.deepEqual({ op: atLeast.goalOp, value: atLeast.goalValue, per: atLeast.goalPer }, { op: '≥', value: '23,000', per: '/ game' });
    assert.equal(atLeast.goal, '+25 points if the weekly average of damage to champions per game is 23,000 or more.');
    const atMost = itemView(tEs, 'es', definition({ stat: 'deaths', op: '<=', threshold: 3.5, tier: 'green', role: null }));
    assert.deepEqual({ op: atMost.goalOp, value: atMost.goalValue, per: atMost.goalPer }, { op: '≤', value: '3,5', per: '/ partida' });
  });

  test('the bonus and the cost are a number and a label each; every slot, and any role, has its own role mark', () => {
    const gold = itemView(t, 'en', definition());
    assert.deepEqual({ bonus: gold.bonus, unit: gold.bonusUnit, cost: gold.costValue, label: gold.costLabel }, { bonus: '+25', unit: 'pts', cost: '4', label: 'Cost' });
    assert.equal(gold.roleIcon, 'ri-top');
    assert.deepEqual(
      (['Jungle', 'Mid', 'Bot', 'Support'] as const).map((role) => itemView(t, 'en', definition({ role })).roleIcon),
      ['ri-jgl', 'ri-mid', 'ri-adc', 'ri-sup'],
    );
    assert.equal(itemView(t, 'en', definition({ stat: 'deaths', role: null })).roleIcon, 'ri-any');
    assert.equal(itemView(t, 'en', definition({ target: 'coach', stat: 'towers', role: null })).roleIcon, 'ri-co');
  });

  test('a status is a short pill with the full words kept; no status, no pill', () => {
    const equipped = itemView(t, 'en', definition(), { status: en['item.status.equipped'] });
    assert.deepEqual({ state: equipped.state, pill: equipped.pill, status: equipped.status }, { state: 'equipped', pill: 'Equipped', status: 'Equipped on a lineup' });
    const refunded = itemView(tEs, 'es', definition(), { status: es['item.status.refunded'] });
    assert.deepEqual({ state: refunded.state, pill: refunded.pill }, { state: 'refunded', pill: es['item.pill.refunded'] });
    const none = itemView(t, 'en', definition());
    assert.deepEqual({ state: none.state, pill: none.pill, status: none.status }, { state: '', pill: '', status: '' });
  });

  test('the expiry is the time left at `now`, urgent in the last three days, with the exact instant kept', () => {
    const at = (expiresAt: Date) =>
      itemView(t, 'en', definition(), { expires: { iso: expiresAt.toISOString(), text: 'exact' }, now: NOW }).expires;
    assert.deepEqual(at(SPLIT_END), { iso: '2027-03-15T00:00:00.000Z', text: 'exact', left: '25d', urgent: false, expired: false });
    // Boundaries: three days exactly is not urgent yet; one minute less is.
    assert.deepEqual(at(new Date(NOW.getTime() + 72 * 3_600_000)), { iso: '2027-02-20T12:00:00.000Z', text: 'exact', left: '3d', urgent: false, expired: false });
    assert.deepEqual(at(new Date(NOW.getTime() + 72 * 3_600_000 - 60_000)), { iso: '2027-02-20T11:59:00.000Z', text: 'exact', left: '2d 23h', urgent: true, expired: false });
    assert.deepEqual(at(new Date(NOW.getTime() + 20 * 3_600_000)), { iso: '2027-02-18T08:00:00.000Z', text: 'exact', left: '20h', urgent: true, expired: false });
    assert.deepEqual(at(new Date(NOW.getTime() + 45 * 60_000)), { iso: '2027-02-17T12:45:00.000Z', text: 'exact', left: '45m', urgent: true, expired: false });
    assert.deepEqual(at(NOW), { iso: '2027-02-17T12:00:00.000Z', text: 'exact', left: '0m', urgent: false, expired: true });
    assert.equal(itemView(t, 'en', definition()).expires, null);
  });
});

describe('what the item view model already did (preserved)', () => {
  test('an item in a sentence and the inventory meter are worded as before', () => {
    assert.equal(itemLabel(t, itemView(t, 'en', definition())), 'Gold item: Damage to champions (Top)');
    assert.equal(itemLabel(tEs, itemView(tEs, 'es', definition({ target: 'coach', stat: 'dragons', role: null, tier: 'green' }))), 'Objeto Verde: Dragones (Entrenador)');
    assert.deepEqual(meterView('Items', 15, 15, { left: 'free: {count}', over: 'free: {count}' }), { label: 'Items', value: 15, max: 15, fill: 15, state: 'near', note: 'free: 0' });
  });
});

describe('item card markup (E3)', () => {
  test('the card draws the emblem, the name, one plate with the role and the goal, the labelled cost coin and the bonus banner over the frame', () => {
    const html = render(itemView(t, 'en', definition()));
    assert.match(html, /^<span class="item t5"/);
    assert.match(html, /<span class="item-medal fam-combat" aria-hidden="true">/);
    assert.match(html, /<svg class="item-glyph" viewBox="0 0 60 60"><use href="\/textures\/item-emblems\.svg#e-damage" width="60" height="60"><\/use><\/svg>/);
    // The bonus badge is outside the clipped frame, in the notch cut for it. Its gem is drawn only at reveal size.
    assert.match(html, /<\/span><span class="item-bonus"><svg class="icon"[^>]*><use href="#gem"><\/use><\/svg><b>\+25<\/b><small>pts<\/small><\/span><\/span>$/);
    // The cost is a numbered coin with the word under it; read as "Cost 4". No pips.
    assert.match(html, /<span class="item-cost" title="Cost 4"><b><span class="visually-hidden">Cost <\/span>4<\/b><small aria-hidden="true">Cost<\/small><\/span>/);
    assert.doesNotMatch(html, /<i aria-hidden="true"><\/i><i aria-hidden="true">/);
    // One name, fitted one step down when long.
    assert.match(html, /<span class="item-name item-name-long"><b>Damage to champions<\/b><\/span>/);
    assert.match(render(itemView(t, 'en', definition({ stat: 'kills' }))), /<span class="item-name"><b>Kills<\/b><\/span>/);
    // The tier mark sits where a player card keeps it (drawn at reveal size only), and the tier's name is read.
    assert.match(html, /<span class="item-rank" aria-hidden="true"><svg class="icon"[^>]*><use href="#t5">/);
    assert.match(html, /<span class="item-tier">Gold item<\/span>/);
    // One goal well: the role as a small prefix, then the number to beat and "per game".
    assert.match(html, /<span class="item-goal item-goal-long"><span class="item-role" title="Top">.*<use href="#ri-top">.*<span>Top<\/span><\/span><span class="item-goal-line" aria-hidden="true"[^>]*><span class="item-op"><span class="visually-hidden">≥<\/span><\/span> <b>23,000<\/b> <small>\/ game<\/small><\/span>/s);
    assert.doesNotMatch(html, /item-label/);
    const text = textOf(html);
    for (const words of ['Damage to champions', 'Gold item', 'Top', 'Top ≥ 23,000 / game', '+25 points if the weekly average of damage to champions per game is 23,000 or more.']) {
      assert.ok(text.includes(words), `${words} in: ${text}`);
    }
    // The stat line is for the eye; assistive technology reads the sentence, once.
    assert.match(html, /<span class="item-goal-line" aria-hidden="true"/);
    assert.equal(text.split('weekly average').length - 1, 1);
    // Spans only (it sits inside a <label>), and no inline style or script (CSP).
    assert.doesNotMatch(html, /<(div|p|ul|li|h\d)\b/);
    assert.doesNotMatch(html, /\sstyle=|<script|\son[a-z]+=/);
  });

  test('the footer has the status pill and the time left; the exact instant stays in the title and for the script', () => {
    const view = itemView(t, 'en', definition({ tier: 'blue' }), {
      status: en['item.status.equipped'],
      expires: { iso: SPLIT_END.toISOString(), text: 'Mon 15 Mar, 00:00 UTC' },
      now: NOW,
    });
    const html = render(view);
    assert.match(html, /^<span class="item t3 is-equipped"/);
    assert.match(html, /<span class="item-pill">.*<span aria-hidden="true">Equipped<\/span><span class="visually-hidden">Equipped on a lineup<\/span><\/span>/s);
    assert.match(html, /<span class="item-clock" title="Mon 15 Mar, 00:00 UTC">/);
    assert.match(html, /<use href="#i-clock">/);
    assert.match(html, /<span aria-hidden="true">25d<\/span>/);
    assert.match(html, /<time datetime="2027-03-15T00:00:00\.000Z" data-local>Mon 15 Mar, 00:00 UTC<\/time>/);
    assert.ok(textOf(html).includes('Expires Mon 15 Mar, 00:00 UTC'));
    assert.doesNotMatch(html, /is-urgent/);
    assert.ok(!textOf(html).includes(en['item.expiresSoon']));
  });

  test('an item about to expire is urgent in words and in shape, not only in colour', () => {
    const soon = new Date(NOW.getTime() + 20 * 3_600_000);
    const html = render(itemView(t, 'en', definition(), { status: en['item.status.available'], expires: { iso: soon.toISOString(), text: 'Thu 18 Feb, 08:00 UTC' }, now: NOW }));
    assert.match(html, /^<span class="item t5 is-available is-urgent"/);
    assert.match(html, /<span aria-hidden="true">20h<\/span>/);
    assert.ok(textOf(html).includes(`${en['item.expiresSoon']} Expires Thu 18 Feb, 08:00 UTC`), textOf(html));
    // "Available" is already short: it is written once.
    assert.equal(textOf(html).split('Available').length - 1, 1);
  });

  test('without a status or an expiry there is no footer; an item that cannot be chosen says why', () => {
    const plain = render(itemView(t, 'en', definition({ tier: 'green' })));
    assert.doesNotMatch(plain, /item-foot|item-pill|item-clock|<time/);
    const off = render(itemView(t, 'en', definition({ tier: 'green' }), { why: en['equip.reason.duplicate'], whyId: 'equip-Top-7-why' }));
    assert.match(off, /^<span class="item t2 item-off"/);
    assert.match(off, /<span class="item-why" id="equip-Top-7-why">/);
    assert.ok(textOf(off).includes(en['equip.reason.duplicate']));
  });

  test('the reveal size: `reveal: true` marks the item as the size and the silhouette of a player card, same content', () => {
    const view = itemView(t, 'en', definition());
    const plain = render(view);
    const reveal = createEta().render('item.eta', { t, item: view, reveal: true });
    assert.match(reveal, /^<span class="item t5 item-reveal"/);
    assert.doesNotMatch(plain, /item-reveal/);
    assert.equal(textOf(reveal), textOf(plain));
  });

  test('the sign is drawn by us (the card face has no ≥ or ≤) and a long threshold takes the smaller size', () => {
    const atMost = render(itemView(t, 'en', definition({ stat: 'deaths', op: '<=', threshold: 3.5, role: null })));
    assert.match(atMost, /<span class="item-op item-op-le"><span class="visually-hidden">≤<\/span><\/span>/);
    // Four characters or fewer keep the full size; five digits do not crowd the well.
    assert.doesNotMatch(atMost, /item-goal-long/);
    assert.doesNotMatch(render(itemView(t, 'en', definition({ stat: 'cs', threshold: 320 }))), /item-goal-long/);
    assert.match(render(itemView(t, 'en', definition({ threshold: 14000 }))), /<span class="item-goal item-goal-long">/);
  });

  test('the name on the card drops a bracketed abbreviation; the sentence keeps it', () => {
    const cs = itemView(t, 'en', definition({ stat: 'cs', threshold: 320, role: 'Mid' }));
    assert.equal(cs.name, 'Creep score');
    assert.equal(cs.goal, '+25 points if the weekly average of creep score (CS) per game is 320 or more.');
    assert.equal(itemView(tEs, 'es', definition({ stat: 'cs', threshold: 320, role: 'Mid' })).name, 'Súbditos');
    // Names without one are untouched.
    assert.equal(itemView(t, 'en', definition({ stat: 'vision_score', role: 'Support' })).name, 'Vision score');
  });

  test('the same card in Spanish', () => {
    const html = render(itemView(tEs, 'es', definition({ stat: 'assists', threshold: 9, tier: 'purple', role: 'Jungle' }), { status: es['item.status.available'] }), tEs);
    const text = textOf(html);
    for (const words of ['Asistencias', es['item.tier'].replace('{tier}', es['tier.4']), '≥ 9', es['item.perGame'], es['item.costLabel'], es['item.status.available']]) {
      assert.ok(text.includes(words), `${words} in: ${text}`);
    }
  });
});

describe('equip panel view model (E3)', () => {
  test('each slot says how many item sockets its card has and how many are filled', () => {
    const slots = [
      { slot: 'Top' as const, label: 'Top', icon: 'r-top', card: { name: 'Alpha', tier: 'blue' as const } },
      { slot: 'Mid' as const, label: 'Mid', icon: 'r-mid', card: { name: 'Beta', tier: 'gray' as const } },
      { slot: 'Coach' as const, label: 'Coach', icon: 'r-co', card: null },
    ];
    const panels = equipPanels({ t, language: 'en', lineup: null, locked: false, lockAt: null, inventory: [], slots, openSlot: null });
    assert.deepEqual(panels.map((panel) => panel.sockets), [{ total: 2, filled: 0 }, { total: 0, filled: 0 }, { total: 0, filled: 0 }]);
    // Nothing else about the panel changed.
    assert.deepEqual(panels.map((panel) => [panel.usable, panel.tier, panel.summary]), [
      [true, 3, 'Blue card: 0 of 2 item slots used'],
      [false, 1, en['equip.grayCard']],
      [false, 0, en['equip.noCard']],
    ]);
  });
});

describe('item style (E3; NFR-PERF-3, accessibility)', () => {
  test('the stylesheet has a static equivalent for reduced motion, a forced-colors fallback and never transitions everything', async () => {
    const css = await readFile(STYLE, 'utf8');
    assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)/);
    assert.match(css, /@media \(forced-colors:\s*active\)/);
    assert.doesNotMatch(css, /transition:\s*all|transition-property:\s*all/);
    // Motion only moves or fades: the animated properties are composite-only.
    for (const [, body = ''] of css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
      for (const [, property = ''] of body.matchAll(/([a-z-]+)\s*:/g)) assert.match(property, /^(translate|transform|opacity)$/, `animated property ${property}`);
    }
    // Our own textures, and the tier metals of the page sprite (the emblems are filled with them).
    for (const [, url = ''] of css.matchAll(/url\(["']?([^"')]*)["']?\)/g)) assert.match(url, /^(\/textures\/[a-z0-9-]+\.(svg|webp)|#m[2-5])$/, url);
  });

  test('equipped is lit inside the frame (the gutters stay clean), and the two top tiers have a surface of their own', async () => {
    const css = await readFile(STYLE, 'utf8');
    // The only shadow an item casts outside itself is the one every item casts: no halo on an equipped one.
    assert.doesNotMatch(css, /\.is-equipped::(before|after)/);
    assert.match(css, /\.is-equipped \.item-panel::before/);
    for (const [name, tier] of [['item-holo', 4], ['item-foil', 5]] as const) {
      assert.match(css, new RegExp(`\\.item\\.t${tier} \\{[^}]*/textures/${name}\\.svg`), `tier ${tier}`);
      const texture = await readFile(new URL(`../../public/textures/${name}.svg`, import.meta.url), 'utf8');
      assert.ok(texture.length < 1_000, `${name} is ${texture.length} bytes`);
      assert.doesNotMatch(texture, /<script|href=|<image/);
    }
  });

  test('the new strings exist in both catalogs', () => {
    const added = Object.keys(en).filter((key) => /^item\.pill\.|^item\.(points|costLabel|perGame|expiresSoon)$/.test(key)) as MessageKey[];
    assert.equal(added.length, 6 + 4);
    for (const key of added) assert.ok(es[key].trim().length > 0, key);
  });
});
