import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { DEFAULT_ENDPOINTS, loadAuthConfig } from '../../src/web/auth/index.ts';
import type { AuthConfig } from '../../src/web/auth/index.ts';
import { STYLESHEETS } from '../../src/web/styles.ts';

/** A fixed 48-byte test secret; never used outside tests. */
export const TEST_SESSION_SECRET = 'test-session-secret-0123456789abcdefghijklmnopqrstuv';

/** A fixed test secret for the welcome-pack identity hashes (U11); never used outside tests. */
export const TEST_IDENTITY_HASH_SECRET = 'test-identity-hash-secret-0123456789abcdefghijklmn';

/**
 * Auth configuration for tests: both providers enabled with fake credentials
 * unless `env` overrides them (pass `undefined` to disable a provider).
 */
export function testAuthConfig(env: Record<string, string | undefined> = {}): AuthConfig {
  return loadAuthConfig({
    PUBLIC_BASE_URL: 'http://localhost:3000',
    SESSION_SECRET: TEST_SESSION_SECRET,
    IDENTITY_HASH_SECRET: TEST_IDENTITY_HASH_SECRET,
    DISCORD_CLIENT_ID: 'discord-client-id',
    DISCORD_CLIENT_SECRET: 'discord-client-secret',
    GOOGLE_CLIENT_ID: 'google-client-id',
    GOOGLE_CLIENT_SECRET: 'google-client-secret',
    ...env,
  });
}

export const SESSION_COOKIE = 'fc_session';
export const STATE_COOKIE = 'fc_oauth';

/** A fake provider fetch (no network) answering the documented token and profile endpoints. */
export interface FakeProviders {
  fetch: typeof fetch;
  /** Number of provider calls made so far. */
  calls: number;
  discordUser: Record<string, unknown>;
  googleUser: Record<string, unknown>;
}

export function fakeProviders(): FakeProviders {
  const fake: FakeProviders = {
    calls: 0,
    discordUser: { id: '80351110224678912', username: 'nelly', global_name: 'Nelly', avatar: null },
    googleUser: { sub: '110169484474386276334', name: 'Ana García', picture: null },
    fetch: async (input) => {
      fake.calls += 1;
      const url = String(input);
      const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url === DEFAULT_ENDPOINTS.discord.token) return json({ access_token: 'discord-access-token', token_type: 'Bearer' });
      if (url === DEFAULT_ENDPOINTS.google.token) return json({ access_token: 'google-access-token', token_type: 'Bearer' });
      if (url === DEFAULT_ENDPOINTS.discord.profile) return json(fake.discordUser);
      if (url === DEFAULT_ENDPOINTS.google.profile) return json(fake.googleUser);
      return new Response('{}', { status: 599 });
    },
  };
  return fake;
}

export interface SetCookie {
  name: string;
  value: string;
  attributes: Map<string, string | true>;
}

export function setCookies(res: LightMyRequestResponse): SetCookie[] {
  const raw = res.headers['set-cookie'];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return list.map((line) => {
    const [pair = '', ...attrs] = line.split(';');
    const eq = pair.indexOf('=');
    const attributes = new Map<string, string | true>();
    for (const attr of attrs) {
      const [key = '', ...rest] = attr.trim().split('=');
      attributes.set(key.toLowerCase(), rest.length ? rest.join('=') : true);
    }
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), attributes };
  });
}

function isCleared(cookie: SetCookie): boolean {
  const expires = cookie.attributes.get('expires');
  return cookie.attributes.get('max-age') === '0' || (typeof expires === 'string' && Date.parse(expires) <= Date.now());
}

/** Minimal cookie jar over `fastify.inject` responses. */
export class Jar {
  cookies = new Map<string, string>();
  store(res: LightMyRequestResponse): void {
    for (const cookie of setCookies(res)) {
      if (isCleared(cookie)) this.cookies.delete(cookie.name);
      else this.cookies.set(cookie.name, cookie.value);
    }
  }
  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  clone(): Jar {
    const copy = new Jar();
    copy.cookies = new Map(this.cookies);
    return copy;
  }
}

export function csrfTokenIn(html: string): string {
  const match = html.match(/name="_csrf" value="([^"]+)"/);
  assert.ok(match, 'page contains a CSRF token field');
  return match[1] as string;
}

/** Starts a sign-in on `app`; returns the jar holding the state cookie and the `state` sent to the provider. */
export async function beginSignIn(app: FastifyInstance, provider: 'discord' | 'google' = 'discord', jar = new Jar()) {
  const res = await app.inject({ method: 'GET', url: `/auth/${provider}`, headers: { cookie: jar.header() } });
  assert.equal(res.statusCode, 302, res.body);
  jar.store(res);
  const state = new URL(String(res.headers.location)).searchParams.get('state') ?? '';
  return { jar, state };
}

export async function finishSignIn(app: FastifyInstance, provider: 'discord' | 'google', jar: Jar, query: Record<string, string>) {
  const res = await app.inject({
    method: 'GET',
    url: `/auth/${provider}/callback?${new URLSearchParams(query)}`,
    headers: { cookie: jar.header() },
  });
  jar.store(res);
  return res;
}

/** Completes a sign-in with the fake providers; returns the jar holding the session cookie. */
export async function signIn(app: FastifyInstance, provider: 'discord' | 'google' = 'discord', jar = new Jar()): Promise<Jar> {
  const { state } = await beginSignIn(app, provider, jar);
  const res = await finishSignIn(app, provider, jar, { code: 'auth-code', state });
  assert.equal(res.statusCode, 303, res.body);
  assert.ok(jar.cookies.has(SESSION_COOKIE), 'session cookie set');
  return jar;
}

/** True when `jar` is signed in (GET /account answers 200 instead of redirecting). */
export async function isSignedIn(app: FastifyInstance, jar: Jar): Promise<boolean> {
  const res = await app.inject({ method: 'GET', url: '/account', headers: { cookie: jar.header() } });
  assert.ok([200, 303].includes(res.statusCode), `unexpected status ${res.statusCode}`);
  return res.statusCode === 200;
}

/** A fresh CSRF token for `jar` from the account page (the jar keeps the CSRF cookie). */
export async function accountCsrf(app: FastifyInstance, jar: Jar): Promise<string> {
  const page = await app.inject({ method: 'GET', url: '/account?lang=en', headers: { cookie: jar.header() } });
  assert.equal(page.statusCode, 200);
  jar.store(page);
  return csrfTokenIn(page.body);
}

const PUBLIC_DIR = new URL('../../public/', import.meta.url);
const LAYOUT = new URL('../../src/web/views/layout.eta', import.meta.url);

/** Paths of every stylesheet a page can link, in cascade order (`/css/tokens.css`, ...); a page links a subset. */
export async function stylesheetPaths(): Promise<string[]> {
  return STYLESHEETS.map((sheet) => `/css/${sheet}.css`);
}

/** Paths of the stylesheets a rendered page links, in page order. */
export function linkedStylesheets(html: string): string[] {
  return [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1] ?? '');
}

/** The text of the given stylesheets (default: every one), concatenated in the order given. */
export async function readStyles(paths?: readonly string[]): Promise<string> {
  const { readFile } = await import('node:fs/promises');
  const files = await Promise.all((paths ?? (await stylesheetPaths())).map((path) => readFile(new URL(`.${path}`, PUBLIC_DIR), 'utf8')));
  return files.join('\n');
}

/** Paths of the scripts the layout loads, in page order. */
export async function scriptPaths(): Promise<string[]> {
  const { readFile } = await import('node:fs/promises');
  const layout = await readFile(LAYOUT, 'utf8');
  return [...layout.matchAll(/<script src="([^"]+)" defer><\/script>/g)].map((m) => m[1] ?? '');
}

