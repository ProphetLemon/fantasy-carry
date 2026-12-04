/** Helpers for the alpha pages tests: an app with the pages plugin, a fake Discord, cookie jars and tiny HTML readers. */
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../../../src/web/app.ts';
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
): Promise<FastifyInstance> {
  // Many test users sign in from one address: lift the per-IP auth limit (rate limits are tested with the auth code).
  const unlimited = { max: 1_000_000, timeWindow: 60_000 };
  // Pages are registered by buildApp itself (the production seam); tests only inject the clock and options.
  const app = buildApp({
    auth: { config: testAuthConfig(), db, fetch: fakeDiscord },
    rateLimits: { auth: unlimited },
    pages: { now: () => clock.now, ...pages },
  });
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

  /** A fresh CSRF token for this browser, read from the competitions page's forms. */
  async csrfToken(): Promise<string> {
    const res = await this.get('/competitions');
    const token = /name="_csrf" value="([^"]+)"/.exec(res.body)?.[1];
    if (!token) throw new Error(`no CSRF token on /competitions (status ${res.statusCode})`);
    return token;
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
}

/** The `<option>`s of the `<select name=...>` in `html`; null when there is no such select. */
export function selectOptions(html: string, name: string): Option[] | null {
  const select = new RegExp(`<select[^>]*\\bname="${name}"[^>]*>([\\s\\S]*?)</select>`).exec(html);
  if (!select) return null;
  return [...(select[1] ?? '').matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map((m) => ({
    value: /\bvalue="([^"]*)"/.exec(m[1] ?? '')?.[1] ?? '',
    text: (m[2] ?? '').replace(/\s+/g, ' ').trim(),
    disabled: /\bdisabled\b/.test(m[1] ?? ''),
    selected: /\bselected\b/.test(m[1] ?? ''),
  }));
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
