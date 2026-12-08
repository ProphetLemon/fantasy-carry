/**
 * The card detail of the collection (shown on hover or focus) must be dismissible with Escape without moving the
 * pointer or the focus (WCAG 2.2 SC 1.4.13). `public/js/app.js` is run against a minimal DOM.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import vm from 'node:vm';

const read = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

type Listener = (event: Record<string, unknown>) => void;

class FakeElement {
  classes = new Set<string>();
  hovered = false;
  children: FakeElement[] = [];
  classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    contains: (name: string) => this.classes.has(name),
    toggle: (name: string, force: boolean) => (force ? this.classes.add(name) : this.classes.delete(name)),
  };
  bottom = 0;
  getBoundingClientRect() {
    return { bottom: this.bottom };
  }
  closest(selector: string): FakeElement | null {
    return selector === '.detail-closed' && this.classes.has('detail-closed') ? this : null;
  }
  contains(other: unknown): boolean {
    return other === this || this.children.includes(other as FakeElement);
  }
  matches(selector: string): boolean {
    return selector === ':hover' && this.hovered;
  }
}

async function load(shelves: FakeElement | null = null) {
  const listeners = new Map<string, Listener[]>();
  const card = new FakeElement();
  const state = { open: [card] as FakeElement[] };
  const document = {
    documentElement: { lang: 'en' },
    cookie: '',
    body: new FakeElement(),
    activeElement: null as FakeElement | null,
    querySelector: (selector: string) => (selector === '.vault-shelves' ? shelves : null),
    querySelectorAll: (selector: string) => (selector === '.vault-card:hover, .vault-card:focus-within' ? state.open : []),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
  };
  vm.runInNewContext(await read('public/js/app.js'), {
    document,
    navigator: {},
    Element: FakeElement,
    HTMLInputElement: class {},
    setInterval: () => 0,
    Intl,
    Date,
    // The window of the page: 900 px tall, with its own listeners.
    innerHeight: 900,
    addEventListener: (type: string, listener: Listener) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
  });
  const fire = (type: string, event: Record<string, unknown>) => {
    for (const listener of listeners.get(type) ?? []) listener({ type, ...event });
  };
  return { card, document, fire };
}

describe('collection card detail', () => {
  test('Escape dismisses the detail of the hovered or focused card; other keys do not', async () => {
    const { card, fire } = await load();
    fire('keydown', { key: 'Enter', target: card });
    assert.equal(card.classes.has('detail-closed'), false);
    fire('keydown', { key: 'Escape', target: card });
    assert.equal(card.classes.has('detail-closed'), true);
  });

  test('it stays dismissed while the card keeps the pointer or the focus, and comes back after both left', async () => {
    const { card, document, fire } = await load();
    document.activeElement = card;
    card.hovered = true;
    fire('keydown', { key: 'Escape', target: card });

    card.hovered = false;
    fire('pointerout', { target: card, relatedTarget: null });
    assert.equal(card.classes.has('detail-closed'), true, 'still focused');

    document.activeElement = null;
    fire('focusout', { target: card, relatedTarget: null });
    assert.equal(card.classes.has('detail-closed'), false);
  });

  test('the stylesheet hides the detail of a dismissed card', async () => {
    const css = await read('public/css/collection.css');
    assert.match(css, /\.vault-card\.detail-closed \.vault-detail \{[^}]*opacity: 0/);
  });
});

describe('collection stylesheet and the card', () => {
  test('tier shelves use the card\'s page switches: no sockets, a lit backdrop, and the tier mark stays', async () => {
    const css = await read('public/css/collection.css');
    const shelf = /\n\.vault-tier \{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(shelf, /--card-sockets: none;/);
    // The tier mark is the card's rarity signal: no stylesheet of the collection turns it off.
    assert.doesNotMatch(css, /--card-divider/);
    assert.match(shelf, /--card-backdrop: on;/);
  });

  test('the team size and the light go through the card\'s switches, never its internals', async () => {
    const css = await read('public/css/collection.css');
    assert.match(css, /--card-team-size:/);
    assert.match(css, /--card-light:/);
    assert.doesNotMatch(css, /\.card-(meta|shine|body|slots|tier|chin|name)\b/);
  });
});

describe('collection scroll cue', () => {
  test('it is on only while the shelves continue below the screen', async () => {
    const shelves = new FakeElement();
    shelves.bottom = 2400;
    const { fire } = await load(shelves);
    assert.equal(shelves.classes.has('has-below'), true, 'more below at first');
    shelves.bottom = 880;
    fire('scroll', {});
    assert.equal(shelves.classes.has('has-below'), false, 'the end is on screen');
    shelves.bottom = 1000;
    fire('resize', {});
    assert.equal(shelves.classes.has('has-below'), true, 'a shorter window hides the end again');
  });

  test('the stylesheet draws the chevron only then', async () => {
    const css = await read('public/css/collection.css');
    const uses = css.split('\n').filter((line) => line.includes('collection-more.svg'));
    assert.equal(uses.length, 1);
    assert.match(uses[0] ?? '', /^\s*main:has\(\.vault-shelves\.has-below\)::after \{/);
  });
});

describe('collection upgrade tile', () => {
  test('its Raise is outlined: the title band keeps the only filled gold button', async () => {
    const css = await read('public/css/collection.css');
    const act = /\n\.bay-act \{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(act, /border: 2px solid var\(--tc\);/);
    assert.match(act, /background: linear-gradient\(#262a5c,#0c0e28\);/);
  });
});
