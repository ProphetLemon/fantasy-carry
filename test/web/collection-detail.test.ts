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
  };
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

async function load() {
  const listeners = new Map<string, Listener[]>();
  const card = new FakeElement();
  const state = { open: [card] as FakeElement[] };
  const document = {
    documentElement: { lang: 'en' },
    cookie: '',
    body: new FakeElement(),
    activeElement: null as FakeElement | null,
    querySelector: () => null,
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
  test('tier shelves use the card\'s page switches: no sockets, no divider, a lit backdrop', async () => {
    const css = await read('public/css/collection.css');
    const shelf = /\n\.vault-tier \{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(shelf, /--card-sockets: none;/);
    assert.match(shelf, /--card-divider: none;/);
    assert.match(shelf, /--card-backdrop: on;/);
  });

  test('the team size and the light go through the card\'s switches, never its internals', async () => {
    const css = await read('public/css/collection.css');
    assert.match(css, /--card-team-size:/);
    assert.match(css, /--card-light:/);
    assert.doesNotMatch(css, /\.card-(meta|shine|body|slots|tier|chin|name)\b/);
  });
});
