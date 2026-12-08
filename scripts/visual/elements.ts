/**
 * The element registry of the visual harness: what is captured, where and how. Declarative on purpose: designers
 * change `src/web` markup and then adjust a selector or add an entry here; nothing else needs touching.
 *
 * Vocabulary
 *   Visit   one page load (URL, who is signed in, clock, language) followed by any number of shots of it.
 *   Shot    one PNG: the full page, the viewport, or the clip of an element (`clip`: CSS selector or a list of
 *           fallbacks, first one that matches wins; `nth` picks among several matches).
 *   Motion  a frame sequence assembled into a contact sheet (see `Motion`).
 *   Action  something done to the page before a shot: click, hover, move the pointer, scroll, press a key, wait or
 *           run a script. Actions of a visit run once after the load; actions of a shot run just before its photo.
 *
 * Every visit runs at the viewports it lists (default both: 390 px @ DPR 3 and 1400 px @ DPR 2). Files:
 *   <out>/<element>/<shot>@<width>.png        <out>/<element>/<motion>-frames@<width>.png
 *
 * A shot whose selector matches nothing falls back to the full page and says so in the manifest
 * (`clipMissing`), so a renamed class shows up as a warning, never as a silent hole.
 */
import type { World } from './seed.ts';

/** `tablet` and `laptop` are extra widths a visit asks for by name (the shell changes layout there); the default is `mobile` and `desktop`. */
export type ViewportName = 'mobile' | 'tablet' | 'laptop' | 'desktop';

export interface Viewport {
  name: ViewportName;
  width: number;
  height: number;
  dpr: number;
  mobile: boolean;
}

export const VIEWPORTS: Record<ViewportName, Viewport> = {
  mobile: { name: 'mobile', width: 390, height: 844, dpr: 3, mobile: true },
  tablet: { name: 'tablet', width: 820, height: 1180, dpr: 2, mobile: true },
  laptop: { name: 'laptop', width: 1200, height: 800, dpr: 2, mobile: false },
  desktop: { name: 'desktop', width: 1400, height: 900, dpr: 2, mobile: false },
};

/** Who looks at the page. `main`: the rich fixture user; `casual`: a newcomer with a draft; `anon`: signed out. */
export type Persona = 'main' | 'casual' | 'anon';

export type Action =
  | { do: 'click'; selector: string; nth?: number }
  /** Moves the pointer onto the element (`at`: where inside it, as fractions of its box; default the centre). */
  | { do: 'hover'; selector: string; nth?: number; at?: [number, number] }
  /** Moves the pointer to viewport coordinates. */
  | { do: 'move'; x: number; y: number }
  | { do: 'scroll'; selector?: string; nth?: number; y?: number }
  | { do: 'focus'; selector: string; nth?: number }
  | { do: 'press'; key: string }
  | { do: 'wait'; ms: number }
  /** Runs JavaScript in the page (an expression or statements; it may return a promise). */
  | { do: 'eval'; script: string };

export interface Shot {
  /** File name without extension; unique inside its element. */
  name: string;
  /** CSS selector, or fallbacks (the first that matches wins). Omitted: the whole page (see `viewportOnly`). */
  clip?: string | string[];
  /** Which match of the selector (0-based). */
  nth?: number;
  /** CSS pixels around the clipped element. Default 12. */
  pad?: number;
  /** Photograph only the first screen (the viewport) instead of the whole page; fixed bars stay in. */
  viewportOnly?: boolean;
  /** Keep `position: fixed` elements visible in a full-page or clipped photo (they are hidden by default). */
  keepFixed?: boolean;
  viewports?: ViewportName[];
  actions?: Action[];
}

export interface Visit {
  url: string | ((world: World) => string);
  as?: Persona;
  /** ISO instant the app (server and page) believes it is. Default: the fixture's `NOW`. Such visits run last. */
  clock?: string;
  lang?: 'en' | 'es';
  /** Emulate `prefers-reduced-motion: reduce`. */
  reducedMotion?: boolean;
  viewports?: ViewportName[];
  actions?: Action[];
  shots: Shot[];
}

/**
 * A frame sequence, assembled into `<name>-frames@<width>.png` (a contact sheet with the time or step of each frame).
 *
 *   kind 'time'     frames at the offsets in `frames` (ms). Engine 'seek' (default): every CSS/WAAPI animation of the
 *                   page is paused and set to that offset, so "450 ms" means 450 ms into the animations, identical on
 *                   every run. Engine 'virtual': for animations that a script drives after an action (`before`, for
 *                   example a click on the pack): the page's clock is stopped just before `before` and advanced to
 *                   each offset, so timers, rAF loops, springs and transitions started there show the same instant.
 *   kind 'pointer'  the pointer travels along `path` (fractions of the `target` box; may leave the box with values
 *                   outside 0..1); a frame is taken after each point, `stepMs` of virtual time later. This is how
 *                   card tilt, foil and spring physics are judged.
 *
 * `clip` crops each frame to an element (omitted: the viewport). `before` runs once after the load.
 */
export interface Motion {
  name: string;
  url: string | ((world: World) => string);
  as?: Persona;
  clock?: string;
  lang?: 'en' | 'es';
  reducedMotion?: boolean;
  viewports?: ViewportName[];
  kind: 'time' | 'pointer';
  /** kind 'time' only: how offsets are produced (see above). Default 'seek'. */
  engine?: 'seek' | 'virtual';
  frames?: number[];
  target?: string;
  nth?: number;
  path?: [number, number][];
  /** Virtual milliseconds between a pointer move and its frame. Default 220. */
  stepMs?: number;
  clip?: string | string[];
  pad?: number;
  before?: Action[];
}

export interface ElementSpec {
  id: string;
  title: string;
  visits: Visit[];
  motions: Motion[];
}

// --- Shorthands ---------------------------------------------------------------------------------------------------

const TIER_NAMES = ['gray', 'green', 'blue', 'purple', 'gold'] as const;
const lec = (path: string) => `/c/lec/${path}`;
const week = (world: World, index: number) => world.weeks[index - 1]!;

/** First card of a tier group on the collection page. */
const cardOf = (tier: string) => [`#tier-${tier} .card`, `#tier-${tier} li`];

/** Air around a single card: its shadow and its tilt fit, its caption and its neighbours stay out. */
const CARD_PAD = 13;

/** Builds `#vc-ladder`: a row with a copy of the first card of every tier group, gray to gold. */
const LADDER: Action = {
  do: 'eval',
  script: `(() => {
    const row = document.createElement('div');
    row.id = 'vc-ladder';
    row.style.display = 'grid';
    row.style.gridTemplateColumns = 'repeat(5, 11rem)';
    row.style.gap = '1.5rem';
    row.style.width = 'max-content';
    row.style.padding = '2rem 2rem 3rem';
    for (const tier of ${JSON.stringify(TIER_NAMES)}) {
      const card = document.querySelector('#tier-' + tier + ' .card');
      if (!card) continue;
      const copy = card.cloneNode(true);
      for (const img of copy.querySelectorAll('img')) img.loading = 'eager';
      row.append(copy);
    }
    document.querySelector('main').prepend(row);
    scrollTo(0, 0);
  })()`,
};

/** Air around a card that lifts and turns: its tilt and its longer shadow fit. */
const MOTION_PAD = 34;

/** Leaves the first card of a tier group alone on the page (its heading, neighbours and captions keep their space). */
const alone = (tier: string): Action => ({
  do: 'eval',
  script: `for (const el of document.querySelectorAll('#tier-${tier} h2, #tier-${tier} li:not(:first-child), #tier-${tier} li:first-child > :not(.card)')) el.style.visibility = 'hidden'`,
});

/** Pointer path across a card: the four corners, then the centre (fractions of the box). */
const CORNERS: [number, number][] = [
  [0.5, 0.5],
  [0.08, 0.08],
  [0.92, 0.08],
  [0.92, 0.92],
  [0.08, 0.92],
  [0.5, 0.5],
];

// --- E0 — menus and global UI shell -------------------------------------------------------------------------------

/** Marks the top of the page (the bar, the tabs and the title band) as `#vc-top`, so a shot can clip it. */
const topStrip = (height: number): Action => ({
  do: 'eval',
  script: `(() => {
    const strip = document.createElement('div');
    strip.id = 'vc-top';
    strip.style.position = 'absolute';
    strip.style.inset = '0 0 auto 0';
    strip.style.height = '${height}px';
    strip.style.pointerEvents = 'none';
    document.body.append(strip);
    scrollTo(0, 0);
  })()`,
});

/** Builds `#vc-kit` at the top of the page: every shared component of the shell on one sheet. */
const KIT: Action = {
  do: 'eval',
  script: `(() => {
    const kit = document.createElement('div');
    kit.id = 'vc-kit';
    kit.className = 'stack';
    kit.style.gap = '1.25rem';
    kit.style.justifyItems = 'start';
    kit.style.padding = '1.5rem 0';
    kit.innerHTML = \`
      <p class="actions"><a class="button button-primary" href="#">Primary</a> <a class="button" href="#">Secondary</a> <a class="button button-danger" href="#">Danger</a> <a class="button button-small" href="#">Small</a> <a class="button button-primary button-small" href="#">Small primary</a> <a class="button button-icon" href="#" aria-label="Help">?</a> <span class="button" aria-disabled="true">Unavailable</span> <span class="button button-off">Claimed</span></p>
      <ul class="segmented"><li><a href="#" aria-current="page">General</a></li><li><a href="#">Leagues</a></li><li><a href="#">Friends</a></li></ul>
      <ul class="chips"><li><a href="#" aria-current="page">All</a></li><li><a href="#">Top</a></li><li><a href="#">Jungle</a></li><li><a href="#">Mid</a></li></ul>
      <p class="notice"><svg class="icon" aria-hidden="true"><use href="#n-i"></use></svg><span>Unopened packs: 5. <a href="#">Open packs</a></span></p>
      <p class="notice notice-warn"><svg class="icon" aria-hidden="true"><use href="#n-w"></use></svg><span><span class="notice-title">Saved as a draft.</span> Two slots are empty: they score 0 points.</span></p>
      <p class="notice notice-error"><svg class="icon" aria-hidden="true"><use href="#n-e"></use></svg><span><span class="notice-title">The lineup was not saved.</span> It costs 51 and the cap is 48.</span></p>
      <div class="panel panel-narrow"><h2>Panel</h2><div class="field"><label for="vc-input">Invite code</label><input class="input" id="vc-input" value="FRIDAY-DRAFT"></div><p class="hint">A hint under a field.</p><button class="button button-primary" type="button">Join</button></div>\`;
    document.querySelector('main h1').after(kit);
    scrollTo(0, 0);
  })()`,
};

/** Replaces the logo in the switch with the LES's, when the competitions list shows it. */
const LES_SWITCH: Action = {
  do: 'eval',
  script: `(async () => {
    const list = new DOMParser().parseFromString(await (await fetch('/competitions')).text(), 'text/html');
    const shown = document.querySelector('.shell-logo img');
    // The list's logos are decorative (empty alt): the LES's is the one that is not the LEC's, already shown.
    const les = [...list.querySelectorAll('main img[src^="/competitions/"]')].find((img) => img.getAttribute('src') !== shown?.getAttribute('src'));
    if (!les || !shown) throw new Error('no LES logo to preview');
    for (const name of ['src', 'width', 'height']) shown.setAttribute(name, les.getAttribute(name));
    await shown.decode();
  })()`,
};

const e0: ElementSpec = {
  id: 'E0',
  title: 'Menus and global UI shell: bar, tabs, title band, phone bar, shared components, footer',
  visits: [
    {
      // Signed in, inside a competition: the bar with the tabs, the cluster and the title band under it.
      url: lec('lineup'),
      viewports: ['mobile', 'tablet', 'laptop', 'desktop'],
      shots: [
        { name: 'lineup-top', clip: ['#vc-top'], pad: 0, viewports: ['tablet', 'laptop', 'desktop'], actions: [topStrip(220)] },
        { name: 'lineup-first-screen', viewportOnly: true },
        { name: 'phone-bar', clip: ['.tabs'], pad: 10, keepFixed: true, viewports: ['mobile'] },
        { name: 'footer', clip: ['.site-footer'], pad: 0, viewports: ['mobile', 'desktop'] },
      ],
    },
    {
      // Keyboard focus on the bar: the ring is drawn on every control.
      url: lec('ranking'),
      viewports: ['desktop'],
      shots: [
        { name: 'focus-tab', clip: ['#vc-top'], pad: 0, actions: [topStrip(120), { do: 'focus', selector: '.tabs a', nth: 1 }, { do: 'wait', ms: 100 }] },
        { name: 'focus-profile', clip: ['#vc-top'], pad: 0, actions: [{ do: 'focus', selector: '.shell-profile' }, { do: 'wait', ms: 100 }] },
      ],
    },
    { url: lec('lineup'), lang: 'es', viewports: ['mobile', 'laptop', 'desktop'], shots: [{ name: 'lineup-top-es', clip: ['#vc-top'], pad: 0, viewports: ['laptop', 'desktop'], actions: [topStrip(220)] }, { name: 'phone-bar-es', clip: ['.tabs'], pad: 10, keepFixed: true, viewports: ['mobile'] }] },
    // A newcomer: nothing unopened but the welcome pack, a short name.
    { url: lec('packs'), as: 'casual', viewports: ['mobile', 'desktop'], shots: [{ name: 'packs-top-casual', clip: ['#vc-top'], pad: 0, viewports: ['desktop'], actions: [topStrip(220)] }, { name: 'packs-first-screen-casual', viewportOnly: true, viewports: ['mobile'] }] },
    {
      // Design preview only: the band's right-hand slot (`.title-aside`) filled the way a page would fill it.
      url: lec('packs'),
      viewports: ['mobile', 'desktop'],
      shots: [
        {
          name: 'band-slot-preview',
          clip: ['#vc-top'],
          pad: 0,
          actions: [
            { do: 'eval', script: "document.querySelector('main > .title-context').insertAdjacentHTML('afterend', '<p class=\"title-aside\"><small>Next pack in</small> <b>3d 04h</b></p>')" },
            topStrip(220),
          ],
        },
      ],
    },
    // Design preview only: the seed has no LES member, so the LES's own file (taken from the competitions list) is put
    // in the switch to check the widest logo in the bar.
    { url: lec('packs'), as: 'casual', viewports: ['mobile', 'tablet', 'laptop', 'desktop'], shots: [{ name: 'les-switch-preview', clip: ['#vc-top'], pad: 0, actions: [LES_SWITCH, topStrip(220)] }] },
    // Signed in, outside a competition: the switch is the plain link, there are no tabs and no wallet.
    { url: '/competitions', viewports: ['mobile', 'desktop'], shots: [{ name: 'competitions-top', clip: ['#vc-top'], pad: 0, actions: [topStrip(220)] }] },
    { url: '/account', viewports: ['desktop'], shots: [{ name: 'account-top', clip: ['#vc-top'], pad: 0, actions: [topStrip(220)] }] },
    // Signed out: the brand, the language and the sign-in button.
    { url: '/', as: 'anon', viewports: ['mobile', 'tablet', 'desktop'], shots: [{ name: 'signed-out-top', clip: ['#vc-top'], pad: 0, actions: [topStrip(220)] }] },
    { url: '/no-such-page', as: 'anon', viewports: ['mobile', 'desktop'], shots: [{ name: 'not-found' }] },
    // The shared components on one sheet (built in the page from the shell's own classes).
    { url: '/about', viewports: ['mobile', 'desktop'], shots: [{ name: 'components', clip: ['#vc-kit'], pad: 16, actions: [KIT, { do: 'wait', ms: 200 }] }] },
  ],
  motions: [],
};

// --- E1 — cards ---------------------------------------------------------------------------------------------------

const e1: ElementSpec = {
  id: 'E1',
  title: 'Player and coach cards at every tier (+ hover and tilt)',
  visits: [
    {
      url: lec('cards'),
      shots: [
        ...[...TIER_NAMES].reverse().map((tier) => ({ name: `player-${tier}`, clip: cardOf(tier), pad: CARD_PAD })),
        ...[...TIER_NAMES].reverse().map((tier) => ({ name: `player-row-${tier}`, clip: [`#tier-${tier} .board`, `#tier-${tier}`], viewports: ['desktop' as const] })),
        { name: 'collection-first-screen', viewportOnly: true },
      ],
    },
    {
      // The five tiers side by side, gray to gold, as one image on one continuous page background: the first card
      // of each tier group is copied into a row at the top of the page (fixed card width, so the row is the same
      // at both viewports; on the phone it is wider than the screen).
      url: lec('cards'),
      shots: [{ name: 'tier-ladder', clip: ['#vc-ladder'], pad: 0, actions: [LADDER, { do: 'wait', ms: 900 }] }],
    },
    {
      url: lec('cards?show=coaches'),
      shots: [...[...TIER_NAMES].reverse().map((tier) => ({ name: `coach-${tier}`, clip: cardOf(tier), pad: CARD_PAD }))],
    },
    {
      // Pointer resting on a card (hover/focus lift). Desktop only: there is no hover on a phone.
      url: lec('cards'),
      viewports: ['desktop'],
      shots: ['gold', 'purple', 'gray'].map((tier) => ({
        name: `player-${tier}-hover`,
        clip: cardOf(tier),
        pad: MOTION_PAD,
        actions: [alone(tier), { do: 'hover', selector: `#tier-${tier} .card`, at: [0.78, 0.2] } as Action, { do: 'wait', ms: 450 } as Action],
      })),
    },
    {
      url: (world) => lec(`cards/tier-up/player/${world.tierUpPlayerId}`),
      shots: [{ name: 'tier-up-confirmation' }, { name: 'tier-up-before-after', clip: ['.tier-up', 'main'], pad: 8 }],
    },
  ],
  motions: [
    {
      name: 'tilt-gold',
      url: lec('cards'),
      viewports: ['desktop'],
      kind: 'pointer',
      target: '#tier-gold .card',
      path: CORNERS,
      clip: cardOf('gold'),
      pad: MOTION_PAD,
      before: [alone('gold')],
    },
    {
      name: 'tilt-purple',
      url: lec('cards'),
      viewports: ['desktop'],
      kind: 'pointer',
      target: '#tier-purple .card',
      path: CORNERS,
      clip: cardOf('purple'),
      pad: MOTION_PAD,
      before: [alone('purple')],
    },
  ],
};

// --- E2 — lineup board --------------------------------------------------------------------------------------------

const BOARD = ['#lineup .board', '.board'];
const e2: ElementSpec = {
  id: 'E2',
  title: 'Lineup board: open week near the cost cap, a draft, the last hour, locked',
  visits: [
    {
      // 47/48 cost: six cards of every high tier and three equipped items.
      url: lec('lineup'),
      shots: [
        { name: 'open-near-cap' },
        { name: 'open-board', clip: BOARD, pad: 16 },
        { name: 'open-lock-and-cost', clip: ['.stage-hud', '.lock'], pad: 10 },
        { name: 'open-meter', clip: ['#lineup .meter', '.meter'], pad: 10 },
        { name: 'open-first-screen', viewportOnly: true },
        { name: 'open-item-panel', clip: ['.equip', '#items-heading'], pad: 12 },
        {
          name: 'open-item-panel-expanded',
          clip: ['.equip', '#items-heading'],
          pad: 12,
          actions: [{ do: 'click', selector: 'details.equip-slot summary' }, { do: 'wait', ms: 250 }],
        },
        { name: 'open-slot-picker', clip: ['#slot-Top .pick-input:checked + .pick-face', '.slot'], pad: 24 },
        { name: 'open-save', clip: ['.save-bar'], pad: 28 },
        {
          // The bench of one slot, opened from its card: the compact rows every other card of the roster is drawn as.
          name: 'open-slot-picker-list',
          clip: BOARD,
          pad: 12,
          actions: [{ do: 'click', selector: '#slot-Top [data-slot-toggle]' }, { do: 'wait', ms: 400 }],
        },
      ],
    },
    {
      // The bench of a slot on the first screen, then a card of it chosen: unsaved changes (tag and save button).
      url: lec('lineup'),
      shots: [
        { name: 'open-bench', viewportOnly: true, actions: [{ do: 'click', selector: '#slot-Mid [data-slot-toggle]' }, { do: 'eval', script: 'scrollTo(0, 0)' }, { do: 'wait', ms: 400 }] },
        {
          name: 'open-dirty',
          viewportOnly: true,
          actions: [{ do: 'click', selector: '#slot-Mid .pick-input:not(:checked):not(:disabled) + .pick-face', nth: 3 }, { do: 'eval', script: 'scrollTo(0, 0)' }, { do: 'wait', ms: 700 }],
        },
        { name: 'open-help', clip: ['.stage-hud'], pad: 90, actions: [{ do: 'click', selector: '.help summary' }, { do: 'wait', ms: 100 }] },
      ],
    },
    {
      // A long real name as the chosen card of a phone's board (about 116 px wide).
      url: lec('lineup'),
      viewports: ['mobile'],
      shots: [
        {
          name: 'open-long-name',
          clip: BOARD,
          pad: 12,
          actions: [
            { do: 'eval', script: "[...document.querySelectorAll('#slot-Top .pick-face')].find((face) => /brokenblade/i.test(face.textContent))?.click()" },
            { do: 'wait', ms: 700 },
          ],
        },
      ],
    },
    {
      // A newcomer: three gray-ish cards, no coach, empty slots.
      url: lec('lineup'),
      as: 'casual',
      shots: [{ name: 'draft' }, { name: 'draft-board', clip: BOARD, pad: 16 }],
    },
    { url: lec('lineup'), lang: 'es', viewports: ['desktop'], shots: [{ name: 'open-es' }] },
    {
      // 40 minutes before the lock: the coral "last hour" lock panel.
      url: lec('lineup'),
      clock: '2027-02-20T15:19:30Z',
      shots: [{ name: 'last-hour' }, { name: 'last-hour-lock', clip: ['#lineup .lock', '.lock'], pad: 10 }],
    },
    {
      // After the lock: the board is read-only and the equipped items are consumed.
      url: lec('lineup'),
      clock: '2027-02-20T19:00:30Z',
      shots: [{ name: 'locked' }, { name: 'locked-board', clip: ['#lineup .board', '.board-locked', '.board'], pad: 16 }],
    },
  ],
  motions: [],
};

// --- E3 — items and inventory -------------------------------------------------------------------------------------

/** The first slot panel of the lineup's item section that can hold items, opened. */
const OPEN_SLOT: Action[] = [{ do: 'click', selector: 'details.equip-slot:not([open]) summary' }, { do: 'wait', ms: 250 }];

const e3: ElementSpec = {
  id: 'E3',
  title: 'Item cards at every tier, the 15-place inventory and the equip panel of the lineup',
  visits: [
    {
      url: lec('cards?show=items'),
      shots: [
        { name: 'inventory' },
        { name: 'inventory-meter', clip: ['.inv'], pad: 10 },
        { name: 'inventory-grid', clip: ['ul.items'], pad: 12 },
        ...[
          ['gold', 5],
          ['purple', 4],
          ['blue', 3],
          ['green', 2],
        ].map(([tier, number]) => ({ name: `item-${tier}`, clip: [`.item.t${number}`], pad: 14 })),
        {
          // The item expiring tomorrow: marked from the page, since no selector can name it.
          name: 'item-expiring',
          clip: ['.item.is-urgent', '[data-vc="expiring"]', '.item'],
          pad: 14,
          actions: [
            { do: 'eval', script: "document.querySelector('.item time[datetime^=\"2027-02-18\"]')?.closest('.item')?.setAttribute('data-vc', 'expiring')" },
          ],
        },
        // The first row: the best items side by side (five on a desktop, two on a phone). Last: it hides the rest.
        {
          name: 'inventory-top-row',
          clip: ['[data-vc="row"]', 'ul.items'],
          pad: 14,
          actions: [
            {
              do: 'eval',
              script:
                "const list = document.querySelector('ul.items'); const top = list.firstElementChild.offsetTop; for (const li of [...list.children]) if (li.offsetTop !== top) li.hidden = true; list.setAttribute('data-vc', 'row')",
            },
          ],
        },
      ],
    },
    { url: lec('cards?show=items'), lang: 'es', shots: [{ name: 'inventory-es', clip: ['ul.items'], pad: 12 }] },
    {
      url: lec('cards?show=items'),
      as: 'casual',
      shots: [{ name: 'inventory-empty' }],
    },
    {
      url: lec('lineup'),
      shots: [
        { name: 'equip-panel', clip: ['.equip'], pad: 12 },
        { name: 'equip-slot-open', clip: ['details.equip-slot[open]', '.equip-slot'], pad: 12, actions: OPEN_SLOT },
        {
          name: 'equipped-items',
          clip: ['.equip-slot[open] .items', '.equip-slot .items', '.items'],
          pad: 14,
        },
        {
          // An item chosen in the picker: the ring around it and its lit radio.
          name: 'equip-pick',
          clip: ['details.equip-slot[open]', '.equip-slot'],
          pad: 12,
          viewports: ['desktop'],
          actions: [{ do: 'click', selector: 'details.equip-slot[open] .item-face' }, { do: 'wait', ms: 300 }],
        },
      ],
    },
    {
      // After the lock: the items used this week, with what became of each.
      url: lec('lineup'),
      clock: '2027-02-20T19:00:30Z',
      shots: [{ name: 'locked-items', clip: ['.equip'], pad: 12 }],
    },
  ],
  motions: [
    {
      // Gold: the foil sheen leaves its place, crosses the item and comes back (6 s cycle). Motions run after the
      // visit that locks the week, when the gold items are no longer in the inventory: the locked lineup shows them.
      name: 'gold-sheen',
      url: lec('lineup'),
      clock: '2027-02-20T19:00:30Z',
      viewports: ['desktop'],
      kind: 'time',
      frames: [0, 3300, 3700, 4000, 4300, 4600, 5000, 5600],
      clip: ['.equip .item.t5', '.item.t5'],
      pad: 14,
    },
  ],
};

// --- E4 — packs ---------------------------------------------------------------------------------------------------

/** The stage of an opened pack (the count, the row, the actions); the row alone before E4 had a stage. */
const REVEAL = ['.unbox', '.reveal'];
const e4: ElementSpec = {
  id: 'E4',
  title: 'Packs: list, sealed, opened, overflow, and the reveal in motion',
  visits: [
    { url: lec('packs'), shots: [{ name: 'packs-page' }, { name: 'daily-claimed', clip: ['.daily'], pad: 12 }, { name: 'pack-list', clip: ['.pack-list'], pad: 12 }] },
    { url: lec('packs'), as: 'casual', shots: [{ name: 'daily-ready' }, { name: 'daily-ready-panel', clip: ['.daily'], pad: 12 }] },
    {
      url: (world) => lec(`packs/${world.packs.welcome}`),
      shots: [
        { name: 'sealed' },
        { name: 'sealed-pack', clip: ['.pack'], pad: 24 },
        {
          name: 'sealed-hover',
          clip: ['.pack'],
          pad: 24,
          viewports: ['desktop'],
          actions: [{ do: 'hover', selector: '.pack' }, { do: 'wait', ms: 450 }],
        },
      ],
    },
    {
      url: (world) => lec(`packs/${world.packs.opened}`),
      shots: [{ name: 'opened' }, { name: 'opened-first-screen', viewportOnly: true }, { name: 'opened-cards', clip: REVEAL, pad: 16 }],
    },
    {
      url: (world) => lec(`packs/${world.packs.openedDiscard}`),
      shots: [{ name: 'opened-overflow' }, { name: 'opened-overflow-cards', clip: REVEAL, pad: 16 }, { name: 'discard-notice', clip: ['#pack-discarded'], pad: 12 }],
    },
    {
      // The reveal as the last state: the page after the animation, with reduced motion (the static equivalent).
      url: (world) => lec(`packs/${world.packs.opened}?reveal=1`),
      reducedMotion: true,
      shots: [{ name: 'reveal-reduced-motion', clip: REVEAL, pad: 16 }],
    },
  ],
  motions: [
    {
      name: 'reveal',
      url: (world) => lec(`packs/${world.packs.opened}?reveal=1`),
      kind: 'time',
      // The pack lands and tears (0-1.4 s), the cards are dealt (1.05-2 s) and turned (1.85-3.1 s), the best one after a
      // beat (3.3-4 s); the count and the actions follow (3.85 s).
      frames: [0, 200, 450, 700, 850, 1000, 1200, 1450, 1800, 2000, 2300, 2700, 3150, 3400, 3520, 3640, 3800, 4100, 4500, 5200],
      clip: REVEAL,
      pad: 0,
    },
    {
      name: 'reveal-overflow',
      url: (world) => lec(`packs/${world.packs.openedDiscard}?reveal=1`),
      kind: 'time',
      frames: [0, 450, 850, 1200, 1800, 2300, 3150, 3520, 3800, 4500],
      clip: REVEAL,
      pad: 0,
    },
    {
      name: 'daily-reveal',
      url: lec('packs?claimed=1'),
      kind: 'time',
      frames: [0, 150, 300, 500, 800, 1200, 2000],
      clip: ['.daily'],
      pad: 16,
    },
    {
      name: 'sealed-pointer',
      url: (world) => lec(`packs/${world.packs.welcome}`),
      viewports: ['desktop'],
      kind: 'pointer',
      target: '.pack',
      path: CORNERS,
      clip: ['.pack'],
      pad: 40,
    },
  ],
};

// --- E5 — collection ----------------------------------------------------------------------------------------------

const e5: ElementSpec = {
  id: 'E5',
  title: 'Collection page: players, coaches, filters',
  visits: [
    {
      url: lec('cards'),
      shots: [
        { name: 'players' },
        { name: 'players-first-screen', viewportOnly: true },
        { name: 'players-chips', clip: ['.vault-bar'], pad: 10 },
        { name: 'ready-cta', clip: ['.vault-aside'], pad: 14 },
        // The bar stays with the reader: the cards under it prove it left its place in the flow.
        { name: 'bar-scrolled', clip: ['.vault-bar'], pad: 40, viewports: ['desktop'], actions: [{ do: 'scroll', y: 1100 }, { do: 'wait', ms: 250 }] },
        { name: 'tier-gold-group', clip: ['#tier-gold'], pad: 12 },
        { name: 'tier-gray-group', clip: ['#tier-gray'], pad: 12 },
        // The detail of a card with spare copies, as the pointer brings it up.
        { name: 'card-detail', clip: ['.vault-card[tabindex]'], pad: 20, viewports: ['desktop'], actions: [{ do: 'hover', selector: '.vault-card[tabindex] .card' }, { do: 'wait', ms: 450 }] },
      ],
    },
    { url: lec('cards?show=coaches'), shots: [{ name: 'coaches' }] },
    { url: lec('cards?show=items'), viewports: ['desktop'], shots: [{ name: 'items', viewportOnly: true }] },
    { url: lec('cards?role=Mid'), shots: [{ name: 'players-mid' }] },
    { url: lec('cards'), as: 'casual', shots: [{ name: 'newcomer' }] },
    { url: lec('cards?raise=1'), shots: [{ name: 'players-raise', viewportOnly: true }] },
    { url: (world) => lec(`cards?up=player-${world.tierUpPlayerId}`), shots: [{ name: 'just-raised', clip: ['.vault-card.is-new'], pad: 28 }] },
    { url: lec('cards?role=Mid&raise=1'), as: 'casual', shots: [{ name: 'empty', viewportOnly: true }] },
    { url: lec('cards'), lang: 'es', viewports: ['desktop'], shots: [{ name: 'players-es' }] },
  ],
  motions: [],
};

// --- E6 — ranking and private leagues -----------------------------------------------------------------------------

const e6: ElementSpec = {
  id: 'E6',
  title: 'Ranking and private leagues',
  visits: [
    {
      url: lec('ranking'),
      shots: [{ name: 'ranking' }, { name: 'ranking-table', clip: ['table.table-rank', 'table'], pad: 12 }, { name: 'ranking-header', clip: ['.rk-hero'], pad: 12 }, { name: 'ranking-first-screen', viewportOnly: true }],
    },
    { url: lec('leagues'), shots: [{ name: 'leagues-list' }, { name: 'leagues-first-screen', viewportOnly: true }] },
    {
      url: lec('leagues'),
      viewports: ['desktop'],
      shots: [{ name: 'leagues-help', viewportOnly: true, actions: [{ do: 'eval', script: "document.querySelector('.rk-help summary').click()" }, { do: 'wait', ms: 200 }] }],
    },
    {
      url: lec('leagues'),
      viewports: ['desktop'],
      shots: [
        { name: 'leagues-create-open', clip: ['.rk-grid'], pad: 24, actions: [{ do: 'eval', script: "document.querySelector('.rk-new summary').click()" }, { do: 'wait', ms: 250 }] },
      ],
    },
    {
      url: (world) => lec(`leagues/${world.leagues.owned}`),
      shots: [
        { name: 'league-owner' },
        { name: 'league-ranking', clip: ['section[aria-labelledby="league-ranking-heading"]'], pad: 12 },
        { name: 'league-members', clip: ['section[aria-labelledby="league-members-heading"]'], pad: 12 },
        { name: 'league-invite', clip: ['section[aria-labelledby="league-owner-heading"]'], pad: 12 },
      ],
    },
    { url: (world) => lec(`leagues/${world.leagues.joined}`), shots: [{ name: 'league-member' }] },
    { url: lec('leagues'), as: 'casual', shots: [{ name: 'leagues-list-casual' }] },
    {
      // Design preview only: the fixture's viewer leads no league, so the first card is restyled in the page as 1st.
      url: lec('leagues'),
      viewports: ['desktop'],
      shots: [{ name: 'leagues-first-place-preview', clip: ['.rk-grid'], pad: 32, actions: [{ do: 'eval', script: "const card = document.querySelector('.rk-featured'); card.className = card.className.replace(/rk-f[0-9]/, 'rk-f1'); const medal = card.querySelector('.rk-medal'); medal.className = 'rk-medal rk-m1'; medal.innerHTML = '<span>1<sup>st</sup></span>'; card.querySelector('.rk-facts small').textContent = 'Lead'; card.querySelector('.rk-facts b').textContent = '+42.7';" }, { do: 'wait', ms: 300 }] }],
    },
    {
      url: (world) => `/leagues/join/${world.leagues.ownedCode}`,
      as: 'anon',
      shots: [{ name: 'invite-signed-out' }],
    },
    { url: (world) => `/leagues/join/${world.leagues.ownedCode}`, lang: 'es', viewports: ['mobile'], as: 'anon', shots: [{ name: 'invite-es' }] },
    { url: lec('ranking'), lang: 'es', shots: [{ name: 'ranking-es' }] },
  ],
  motions: [],
};

// --- E7 — landing and competitions --------------------------------------------------------------------------------

const e7: ElementSpec = {
  id: 'E7',
  title: 'Landing (signed out), signed-in home and competitions',
  visits: [
    { url: '/', as: 'anon', shots: [{ name: 'landing' }, { name: 'landing-first-screen', viewportOnly: true }, { name: 'landing-fan', clip: ['.hero-fan'], pad: 16 }, { name: 'landing-cta', clip: ['.sign-in'], pad: 24 }] },
    // "Play free" was pressed: the sign-in options are the target of the page. The query only makes this a new page
    // load for the harness, one per viewport (a fragment on the page already shown is a same-document navigation and
    // fires no load event).
    { url: '/?view=sign-in#sign-in-heading', as: 'anon', viewports: ['mobile'], shots: [{ name: 'landing-sign-in-open', viewportOnly: true }, { name: 'landing-ways', clip: ['.ways'], pad: 24 }] },
    { url: '/?view=sign-in-wide#sign-in-heading', as: 'anon', viewports: ['desktop'], shots: [{ name: 'landing-sign-in-open', viewportOnly: true }, { name: 'landing-ways', clip: ['.ways'], pad: 24 }] },
    { url: '/', as: 'anon', reducedMotion: true, viewports: ['desktop'], shots: [{ name: 'landing-reduced-motion', viewportOnly: true }] },
    { url: '/', as: 'anon', lang: 'es', viewports: ['desktop'], shots: [{ name: 'landing-es' }] },
    { url: '/', shots: [{ name: 'home-signed-in' }] },
    {
      url: '/competitions',
      shots: [
        { name: 'competitions' },
        { name: 'competition-card-joined', clip: ['.competition'], nth: 0, pad: 12 },
        { name: 'competition-card-not-joined', clip: ['.competition'], nth: 1, pad: 12 },
      ],
    },
    { url: '/about', as: 'anon', viewports: ['desktop'], shots: [{ name: 'about' }] },
  ],
  motions: [],
};

// --- E8 — results -------------------------------------------------------------------------------------------------

const e8: ElementSpec = {
  id: 'E8',
  title: 'Week results: final, provisional, a draft',
  visits: [
    {
      url: (world) => week(world, 4).resultsPath,
      shots: [
        { name: 'final' },
        { name: 'final-first-screen', viewportOnly: true },
        { name: 'final-board', clip: ['.wr-board'], pad: 16 },
        { name: 'final-slots', clip: ['.wr-slots'], pad: 16 },
        { name: 'final-rail', clip: ['.wr-rail'], pad: 16 },
        { name: 'final-status', clip: ['.wr-seal'], pad: 12 },
        { name: 'final-next', clip: ['.wr-next'], pad: 16 },
      ],
    },
    { url: (world) => week(world, 4).resultsPath, lang: 'es', shots: [{ name: 'final-es' }] },
    { url: (world) => week(world, 4).resultsPath, reducedMotion: true, viewports: ['desktop'], shots: [{ name: 'final-reduced-motion', viewportOnly: true }] },
    { url: (world) => week(world, 1).resultsPath, shots: [{ name: 'week-1' }, { name: 'week-1-board', clip: ['.wr-board'], pad: 16, viewports: ['desktop'] }] },
    // The open week: nothing played, no rank yet.
    { url: (world) => week(world, 5).resultsPath, shots: [{ name: 'upcoming' }] },
    { url: (world) => week(world, 4).resultsPath, as: 'casual', shots: [{ name: 'draft' }] },
    {
      // Right after the last match of week 4: points still provisional.
      url: (world) => week(world, 4).resultsPath,
      clock: '2027-02-14T20:00:30Z',
      shots: [
        { name: 'provisional' },
        { name: 'provisional-first-screen', viewportOnly: true },
        { name: 'provisional-status', clip: ['.wr-seal'], pad: 12 },
      ],
    },
  ],
  motions: [],
};

export const ELEMENTS: ElementSpec[] = [e0, e1, e2, e3, e4, e5, e6, e7, e8];
