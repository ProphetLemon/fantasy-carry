/**
 * Sign-in with Discord and Google (ADR 0007, spec S4), sessions, sign-out and account deletion.
 *
 * Security decisions:
 * - Session: a signed (HMAC-SHA256, `@fastify/cookie`) HttpOnly, SameSite=Lax cookie holding only
 *   `<userId>.<provider>.<expiry>.<nonce>`; Secure when PUBLIC_BASE_URL is https; 30-day expiry checked on the
 *   server too. A new value is issued on every sign-in and the cookie is cleared on sign-out and on
 *   account deletion. There is no server-side session store, so a copied cookie stays valid until it
 *   expires (NFR-SEC-2 asks for server-side sessions: a follow-up needing a migration).
 * - OAuth `state` (NFR-SEC-1): 32 random bytes per attempt plus a PKCE S256 verifier, kept in a
 *   short-lived signed HttpOnly cookie scoped to `/auth`. The callback requires the cookie, the same
 *   provider, an unexpired attempt and an exactly matching `state`; each state is accepted once.
 *   When the provider sends the RFC 9207 `iss` parameter it must match the provider's issuer.
 * - CSRF (NFR-SEC-3): every mutation requires a token from `@fastify/csrf-protection` (secret in a
 *   signed SameSite=Strict HttpOnly cookie, token bound to the signed-in user id with an HMAC key).
 *   A token was chosen over an Origin check because the NFR requires a token and it keeps working
 *   behind proxies that rewrite or drop Origin.
 * - Keys for cookie signing and CSRF are derived from SESSION_SECRET with HKDF, one per purpose.
 */
import { createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyCsrfProtection from '@fastify/csrf-protection';
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { deleteUser, findOrCreateUserByIdentity, getUser, PROVIDERS } from '../../accounts/index.ts';
import type { Provider, User } from '../../accounts/index.ts';
import type { Sql } from '../../db/client.ts';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import type { AuthConfig } from './config.ts';
import { authorizeUrl, DEFAULT_ENDPOINTS, fetchIdentity, ProviderError } from './providers.ts';
import type { ProviderEndpoints } from './providers.ts';

export interface AuthOptions {
  config: AuthConfig;
  /** Database for accounts; without it sign-in callbacks answer 503 and nobody is signed in. */
  db?: Sql;
  /** Server-side fetch for provider calls (injectable for tests). */
  fetch?: typeof fetch;
  /** Endpoint overrides per provider (tests); defaults are the documented URLs. */
  endpoints?: Partial<Record<Provider, Partial<ProviderEndpoints>>>;
  /** Timeout of each provider call. Default 10 s. */
  timeoutMs?: number;
}

export const SESSION_COOKIE = 'fc_session';
export const STATE_COOKIE = 'fc_oauth';
export const CSRF_COOKIE = '_csrf';
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const STATE_MAX_AGE_SECONDS = 10 * 60;
const DEFAULT_TIMEOUT_MS = 10_000;

/** Provider names are brand names and are never translated. */
export const PROVIDER_NAMES: Record<Provider, string> = { discord: 'Discord', google: 'Google' };

/** Confirmation phrases accepted for account deletion, in every language. */
const DELETE_PHRASES = new Set([en['account.deletePhrase'], es['account.deletePhrase']].map((p) => p.toLowerCase()));

declare module 'fastify' {
  interface FastifyInstance {
    /** Providers with credentials configured, in display order. */
    enabledProviders: readonly Provider[];
  }
  interface FastifyRequest {
    /** User id from a valid session cookie (not yet checked against the database). */
    sessionUserId: number | null;
    /** Provider used for the current session. */
    sessionProvider: Provider | null;
    /** The signed-in user, or null. Loaded once per request. */
    getUser(): Promise<User | null>;
  }
  interface FastifyReply {
    /** A CSRF token for forms on this page, bound to the current session. */
    csrfToken(): string;
  }
}

function isProvider(value: unknown): value is Provider {
  return typeof value === 'string' && (PROVIDERS as readonly string[]).includes(value);
}

function deriveKey(secret: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), `fantasy-carry ${purpose} v1`, 32));
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

interface PendingSignIn {
  provider: Provider;
  state: string;
  verifier: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

function encodePending(pending: PendingSignIn): string {
  return Buffer.from(JSON.stringify([pending.provider, pending.state, pending.verifier, pending.expiresAt])).toString('base64url');
}

function decodePending(value: string): PendingSignIn | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 4) return null;
    const [provider, state, verifier, expiresAt] = parsed as unknown[];
    if (!isProvider(provider) || typeof state !== 'string' || typeof verifier !== 'string' || typeof expiresAt !== 'number') return null;
    return { provider, state, verifier, expiresAt };
  } catch {
    return null;
  }
}

/** Requires a signed-in user; others are sent to the landing page to sign in (F1). */
export async function requireUser(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!(await request.getUser())) {
    await reply.header('cache-control', 'no-store').redirect('/', 303);
  }
}

async function authPlugin(app: FastifyInstance, options: AuthOptions): Promise<void> {
  const { config, db } = options;
  const fetchFn = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const secure = config.secureCookies;
  const endpoints = (provider: Provider): ProviderEndpoints => ({ ...DEFAULT_ENDPOINTS[provider], ...options.endpoints?.[provider] });
  const redirectUri = (provider: Provider) => `${config.publicBaseUrl}/auth/${provider}/callback`;
  const enabled = PROVIDERS.filter((provider) => config.providers[provider]);

  /** States already accepted, kept until their attempt would have expired anyway. */
  const usedStates = new Map<string, number>();
  const consumeState = (state: string, expiresAt: number): boolean => {
    const now = Date.now();
    for (const [key, expiry] of usedStates) if (expiry <= now) usedStates.delete(key);
    if (usedStates.has(state)) return false;
    usedStates.set(state, expiresAt);
    return true;
  };

  await app.register(fastifyCookie, { secret: deriveKey(config.sessionSecret, 'cookie signing') });
  await app.register(fastifyCsrfProtection, {
    cookieKey: CSRF_COOKIE,
    cookieOpts: { path: '/', sameSite: 'strict', httpOnly: true, secure, signed: true },
    getUserInfo: (request: FastifyRequest) => String(request.sessionUserId ?? 'anonymous'),
    csrfOpts: { hmacKey: deriveKey(config.sessionSecret, 'csrf') },
  });

  app.decorate('enabledProviders', enabled);
  app.decorateRequest('sessionUserId', null);
  app.decorateRequest('sessionProvider', null);

  const loaded = new WeakMap<FastifyRequest, Promise<User | null>>();
  app.decorateRequest('getUser', function getCurrentUser(this: FastifyRequest): Promise<User | null> {
    let user = loaded.get(this);
    if (!user) {
      const id = this.sessionUserId;
      user = id === null || !db ? Promise.resolve(null) : getUser(db, id);
      loaded.set(this, user);
    }
    return user;
  });

  app.decorateReply('csrfToken', function csrfToken(this: FastifyReply): string {
    return this.generateCsrf({ userInfo: String(this.request.sessionUserId ?? 'anonymous') });
  });

  app.addHook('onRequest', async (request) => {
    const raw = request.cookies[SESSION_COOKIE];
    if (!raw) return;
    const unsigned = request.unsignCookie(raw);
    if (!unsigned.valid || unsigned.value === null) return;
    const [id, provider, expires, nonce, ...extra] = unsigned.value.split('.');
    if (!nonce || extra.length > 0) return;
    const userId = Number(id);
    if (!Number.isSafeInteger(userId) || userId <= 0 || !isProvider(provider)) return;
    if (!(Number(expires) * 1000 > Date.now())) return;
    request.sessionUserId = userId;
    request.sessionProvider = provider;
  });

  const startSession = (reply: FastifyReply, user: User, provider: Provider): void => {
    const expires = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
    // The random nonce makes every sign-in issue a different value, even within the same second.
    const nonce = randomBytes(12).toString('base64url');
    reply.setCookie(SESSION_COOKIE, `${user.id}.${provider}.${expires}.${nonce}`, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: SESSION_MAX_AGE_SECONDS,
      signed: true,
    });
    // A new session gets a new CSRF secret.
    reply.clearCookie(CSRF_COOKIE, { path: '/' });
  };

  const endSession = (reply: FastifyReply): void => {
    reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure });
    reply.clearCookie(CSRF_COOKIE, { path: '/', httpOnly: true, sameSite: 'strict', secure });
  };

  const failure = (request: FastifyRequest, reply: FastifyReply, status: number, messageKey: 'auth.failed' | 'auth.cancelled') =>
    reply.code(status).header('cache-control', 'no-store').page('auth-error.eta', {
      title: request.t('auth.failedTitle'),
      heading: request.t('auth.failedTitle'),
      message: request.t(messageKey),
    });

  app.get<{ Params: { provider: string } }>('/auth/:provider', async (request, reply) => {
    const provider = request.params.provider;
    const credentials = isProvider(provider) ? config.providers[provider] : undefined;
    if (!isProvider(provider) || !credentials) return reply.callNotFound();

    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + STATE_MAX_AGE_SECONDS * 1000;
    reply.setCookie(STATE_COOKIE, encodePending({ provider, state, verifier, expiresAt }), {
      path: '/auth',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: STATE_MAX_AGE_SECONDS,
      signed: true,
    });
    const url = authorizeUrl({
      endpoints: endpoints(provider),
      credentials,
      provider,
      redirectUri: redirectUri(provider),
      state,
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    return reply.header('cache-control', 'no-store').redirect(url, 302);
  });

  app.get<{ Params: { provider: string }; Querystring: Record<string, unknown> }>('/auth/:provider/callback', async (request, reply) => {
    const provider = request.params.provider;
    const credentials = isProvider(provider) ? config.providers[provider] : undefined;
    if (!isProvider(provider) || !credentials) return reply.callNotFound();

    // The attempt is single-use whatever happens next.
    const rawPending = request.cookies[STATE_COOKIE];
    reply.clearCookie(STATE_COOKIE, { path: '/auth', httpOnly: true, sameSite: 'lax', secure });

    const query = request.query;
    if (query.error !== undefined) return failure(request, reply, 400, 'auth.cancelled');

    const unsigned = rawPending ? request.unsignCookie(rawPending) : null;
    const pending = unsigned?.valid && unsigned.value ? decodePending(unsigned.value) : null;
    const state = query.state;
    const code = query.code;
    const iss = query.iss;
    const issuer = endpoints(provider).issuer;
    if (
      !pending ||
      pending.provider !== provider ||
      pending.expiresAt <= Date.now() ||
      typeof state !== 'string' ||
      !safeEqual(state, pending.state) ||
      (iss !== undefined && iss !== issuer) ||
      typeof code !== 'string' ||
      code.length === 0 ||
      code.length > 2048 ||
      !consumeState(pending.state, pending.expiresAt)
    ) {
      request.log.warn({ provider }, 'sign-in callback rejected: invalid or reused state');
      return failure(request, reply, 400, 'auth.failed');
    }
    if (!db) {
      request.log.error({ provider }, 'sign-in unavailable: no database configured');
      return failure(request, reply, 503, 'auth.failed');
    }

    let user: User;
    try {
      const profile = await fetchIdentity({
        provider,
        endpoints: endpoints(provider),
        credentials,
        redirectUri: redirectUri(provider),
        code,
        codeVerifier: pending.verifier,
        fetch: fetchFn,
        timeoutMs,
      });
      user = await findOrCreateUserByIdentity(db, profile);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      request.log.warn({ provider }, error.message);
      return failure(request, reply, 502, 'auth.failed');
    }
    startSession(reply, user, provider);
    request.log.info({ userId: user.id, provider }, 'signed in');
    return reply.header('cache-control', 'no-store').redirect('/', 303);
  });

  app.post('/auth/sign-out', { preHandler: app.csrfProtection }, async (_request, reply) => {
    endSession(reply);
    return reply.header('cache-control', 'no-store').redirect('/', 303);
  });

  const renderAccount = async (request: FastifyRequest, reply: FastifyReply, user: User, error?: string) =>
    reply.header('cache-control', 'no-store').page('account.eta', {
      title: request.t('account.documentTitle'),
      heading: request.t('account.heading'),
      user,
      providerName: request.sessionProvider ? PROVIDER_NAMES[request.sessionProvider] : '',
      csrfToken: reply.csrfToken(),
      error,
    });

  app.get('/account', { preHandler: requireUser }, async (request, reply) => {
    const user = (await request.getUser()) as User;
    return renderAccount(request, reply, user);
  });

  app.post<{ Body: { confirmation?: unknown } }>(
    '/account/delete',
    { preHandler: [app.csrfProtection, requireUser] },
    async (request, reply) => {
      const user = (await request.getUser()) as User;
      const confirmation = request.body?.confirmation;
      if (typeof confirmation !== 'string' || !DELETE_PHRASES.has(confirmation.trim().toLowerCase())) {
        reply.code(400);
        return renderAccount(request, reply, user, request.t('account.confirmError'));
      }
      await deleteUser(db as Sql, user.id);
      endSession(reply);
      request.log.info({ userId: user.id }, 'account deleted');
      return reply.header('cache-control', 'no-store').page('account-deleted.eta', {
        title: request.t('account.deletedTitle'),
        heading: request.t('account.deletedTitle'),
      });
    },
  );
}

export default fp(authPlugin, { name: 'fantasy-carry-auth', fastify: '5.x' });
