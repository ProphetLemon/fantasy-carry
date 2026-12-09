import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/web/app.ts';
import { DEFAULT_ENDPOINTS } from '../../src/web/auth/index.ts';
import type { RateLimits } from '../../src/web/auth/index.ts';
import type { Sql } from '../../src/db/client.ts';
import { Jar, accountCsrf, beginSignIn, finishSignIn, testAuthConfig } from './helpers.ts';

export const clock = { now: new Date('2027-01-10T12:00:00Z') };
export const calls: string[] = [];
export const tokenBodies: string[] = [];

/** Fake providers: the authorization code is `<subject>~<name>`; tokens carry the code, profiles echo it. */
export const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  calls.push(url);
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  if (url === DEFAULT_ENDPOINTS.discord.token || url === DEFAULT_ENDPOINTS.google.token) {
    const provider = url === DEFAULT_ENDPOINTS.discord.token ? 'discord' : 'google';
    tokenBodies.push(String(init?.body));
    const code = new URLSearchParams(String(init?.body)).get('code') ?? '';
    if (code.startsWith('bad')) return json({ error: 'invalid_grant' }, 400);
    return json({ access_token: `${provider}-at:${code}`, token_type: 'Bearer', expires_in: 3600 });
  }
  const header = new Headers(init?.headers).get('authorization') ?? '';
  const m = /^Bearer (?:discord|google)-at:(.*)$/.exec(header);
  if (!m) return json({ message: '401' }, 401);
  const i = (m[1] ?? '').indexOf('~');
  const subject = (m[1] ?? '').slice(0, i);
  const name = (m[1] ?? '').slice(i + 1);
  if (url === DEFAULT_ENDPOINTS.discord.profile) return json({ id: subject, username: name, global_name: name, avatar: null });
  if (url === DEFAULT_ENDPOINTS.google.profile) return json({ sub: subject, name, picture: null });
  return json({ error: 'unexpected request' }, 599);
};

export async function build(db: Sql, opts: { env?: Record<string, string | undefined>; rateLimits?: Partial<RateLimits>; logs?: string[] } = {}): Promise<FastifyInstance> {
  const logs = opts.logs ?? [];
  const stream = new Writable({ write(chunk, _e, cb) { logs.push(String(chunk)); cb(); } });
  const unlimited = { max: 1_000_000, timeWindow: 60_000 };
  const app = buildApp({
    logger: { level: 'info', stream },
    auth: { config: testAuthConfig(opts.env), db, fetch: fakeFetch, now: () => clock.now },
    pages: { now: () => clock.now },
    rateLimits: { auth: unlimited, mutation: unlimited, accountDeletion: unlimited, ...opts.rateLimits },
  });
  await app.ready();
  return app;
}

export async function login(app: FastifyInstance, provider: 'discord' | 'google', code: string, jar = new Jar()) {
  const started = await beginSignIn(app, provider, jar);
  const res = await finishSignIn(app, provider, started.jar, { code, state: started.state });
  return { res, jar: started.jar };
}

export async function form(app: FastifyInstance, jar: Jar, url: string, fields: Record<string, string>, options: { csrf?: string | false } = {}) {
  const body = new URLSearchParams(fields);
  if (options.csrf !== false) body.set('_csrf', options.csrf ?? (await accountCsrf(app, jar)));
  const res = await app.inject({ method: 'POST', url, payload: body.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() } });
  jar.store(res);
  return res;
}

export const text = (html: string) =>
  html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export async function snapshot(sql: Sql): Promise<string> {
  const users = await sql`select id, display_name from users order by id`;
  const idents = await sql`select provider, subject, user_id from user_identities order by provider, subject`;
  const sessions = await sql`select user_id, provider, revoked_at is not null as revoked from sessions order by user_id, provider, revoked`;
  const states = await sql`select count(*)::int as n, count(link_user_id)::int as links from oauth_states`;
  const pending = await sql`select user_id, other_user_id, provider, subject from account_link_confirmations order by provider, subject`;
  const welcome = await sql`select count(*)::int as n from welcome_pack_claims`;
  const packs = await sql`select user_id, source, count(*)::int as n from packs group by user_id, source order by user_id, source`;
  return JSON.stringify({ users, idents, sessions, states, pending, welcome, packs });
}
