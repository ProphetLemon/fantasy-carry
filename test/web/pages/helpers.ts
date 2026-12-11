/** Helpers for the alpha pages tests: an app with the pages plugin, a fake Discord, cookie jars and tiny HTML readers. */
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../../../src/web/app.ts';
import type { BuildAppOptions } from '../../../src/web/app.ts';
import { DEFAULT_ENDPOINTS } from '../../../src/web/auth/index.ts';
import type { PagesOptions } from '../../../src/web/pages/index.ts';
import type { Sql } from '../../../src/db/client.ts';
import { testAuthConfig } from '../helpers.ts';

/** A settable clock shared by the app under test and the test itself. */
export interface Clock {
  now: Date;
}

/** Fake Discord: the authorization code `<id>-<name>` signs in the user with that id and display name. */
const fakeDiscord: typeof fetch = async (input, init) => {
  const url = String(input);
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  if (url === DEFAULT_ENDPOINTS.discord.token) {
    const code = new URLSearchParams(String(init?.body)).get('code') ?? '';
    return json({ access_token: `at-${code}`, token_type: 'Bearer' });
  }
  if (url === DEFAULT_ENDPOINTS.discord.profile) {
    const header = new Headers(init?.headers).get('authorization') ?? '';
    const [, id = '', name = ''] = /^Bearer at-(\d+)-(.+)$/.exec(header) ?? [];
    return json({ id, username: name, global_name: name, avatar: null });
  }
  return json({ error: 'unexpected request' }, 599);
};

/** The real app (real auth, real database) with the pages plugin registered after it. */
export async function startApp(
  db: Sql,
  clock: Clock,
  pages: Partial<PagesOptions> = {},
  extra: Partial<Pick<BuildAppOptions, 'logger' | 'rateLimits'>> = {},
  /** Runs before the app is ready, so it can add hooks (for example to observe what views receive). */
  prepare: (app: FastifyInstance) => void = () => undefined,
): Promise<FastifyInstance> {
  // Many test users sign in from one address: lift the per-IP auth limit (rate limits are tested with the auth code).
  const unlimited = { max: 1_000_000, timeWindow: 60_000 };
  // Pages are registered by buildApp itself (the production seam); tests only inject the clock and options.
  const app = buildApp({
    auth: { config: testAuthConfig(), db, fetch: fakeDiscord },
    pages: { now: () => clock.now, ...pages },
    ...extra,
    rateLimits: { auth: unlimited, ...extra.rateLimits },
  });
  prepare(app);
  await app.ready();
  return app;
}

interface Cookie {
  name: string;
  value: string;
  cleared: boolean;
  attributes: Map<string, string | true>;
}

export function setCookies(res: LightMyRequestResponse): Cookie[] {
  const raw = res.headers['set-cookie'];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return list.map((line) => {
    const [pair = '', ...attrs] = line.split(';');
    const eq = pair.indexOf('=');
    const attributes = new Map<string, string | true>();
    for (const attr of attrs) {
      const [key = '', ...rest] = attr.trim().split('=');
      attributes.set(key.toLowerCase(), rest.length > 0 ? rest.join('=') : true);
    }
    const expires = attributes.get('expires');
    const cleared = attributes.get('max-age') === '0' || (typeof expires === 'string' && Date.parse(expires) <= Date.now());
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), cleared, attributes };
  });
}

/** A browser-like cookie jar around `app.inject`. */
export class Browser {
  readonly app: FastifyInstance;
  readonly cookies = new Map<string, string>();

  constructor(app: FastifyInstance) {
    this.app = app;
  }

  private header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  private store(res: LightMyRequestResponse): LightMyRequestResponse {
    for (const cookie of setCookies(res)) {
      if (cookie.cleared) this.cookies.delete(cookie.name);
      else this.cookies.set(cookie.name, cookie.value);
    }
    return res;
  }

  async get(url: string, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> {
    return this.store(await this.app.inject({ method: 'GET', url, headers: { cookie: this.header(), ...headers } }));
  }

  /** POSTs a form. `_csrf` is added from the last page that carried one unless `csrf` is false or given. */
  async post(
    url: string,
    form: Record<string, string>,
    options: { csrf?: string | false; headers?: Record<string, string> } = {},
  ): Promise<LightMyRequestResponse> {
    const body = new URLSearchParams(form);
    if (options.csrf !== false) body.set('_csrf', options.csrf ?? (await this.csrfToken()));
    return this.store(
      await this.app.inject({
        method: 'POST',
        url,
        payload: body.toString(),
        headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: this.header(), ...options.headers },
      }),
    );
  }

  /**
   * A fresh CSRF token for this browser. Read from the competitions page when it renders a join form; a member of
   * every active competition (the rest disabled) has none there, so fall back to the account page, whose forms a
   * signed-in user always gets. Either page only renders this browser's own token.
   */
  async csrfToken(): Promise<string> {
    for (const url of ['/competitions', '/account'] as const) {
      const res = await this.get(url);
      const token = /name="_csrf" value="([^"]+)"/.exec(res.body)?.[1];
      if (token) return token;
    }
    throw new Error('no CSRF token on /competitions or /account');
  }
}

let nextDiscordId = 1000;

/** Signs a new user in through the real OAuth callback (fake provider) and returns their browser. */
export async function signIn(app: FastifyInstance, name: string): Promise<Browser> {
  const browser = new Browser(app);
  const id = nextDiscordId++;
  const start = await browser.get('/auth/discord');
  const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
  const res = await browser.get(`/auth/discord/callback?${new URLSearchParams({ code: `${id}-${name}`, state })}`);
  if (res.statusCode !== 303) throw new Error(`sign-in failed: ${res.statusCode} ${res.body}`);
  return browser;
}

export interface Option {
  value: string;
  text: string;
  disabled: boolean;
  selected: boolean;
  /** The radio's `id`. */
  id: string;
  /** Ids named by the radio's `aria-describedby`. */
  describedBy: string[];
  /** Inner HTML of the radio's `<label>` (the card face). */
  html: string;
}

const attribute = (attributes: string, name: string): string | null =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1] ?? null;

/**
 * The cards of the picker for one slot: every `<input type="radio" name=...>` in `html` with the text of its
 * `<label for>`; null when the slot has no picker.
 */
export function pickerOptions(html: string, name: string): Option[] | null {
  const radios = [...html.matchAll(/<input\b([^>]*)>/g)]
    .map((m) => m[1] ?? '')
    .filter((attributes) => attribute(attributes, 'type') === 'radio' && attribute(attributes, 'name') === name);
  if (radios.length === 0) return null;
  return radios.map((attributes) => {
    const id = attribute(attributes, 'id') ?? '';
    const label = new RegExp(`<label[^>]*\\bfor="${id}"[^>]*>([\\s\\S]*?)</label>`).exec(html)?.[1] ?? '';
    return {
      value: attribute(attributes, 'value') ?? '',
      text: textOf(label),
      disabled: /\bdisabled\b/.test(attributes),
      selected: /\bchecked\b/.test(attributes),
      id,
      describedBy: (attribute(attributes, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean),
      html: label,
    };
  });
}

/** Inner HTML of the element with `id` (first match; the element must not nest the same tag). */
export function elementById(html: string, id: string): string | null {
  return new RegExp(`<(\\w+)[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html)?.[2] ?? null;
}

/** Visible text of `html` (tags dropped, entities the engine emits decoded, whitespace collapsed). */
export function textOf(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim();
}
