/**
 * Sign-in with Discord and Google (ADR 0007, spec S4), sessions, sign-out and account deletion.
 *
 * Security decisions:
 * - Session (NFR-SEC-2): server-side, in the `sessions` table (migration 004). The cookie is a signed
 *   (HMAC-SHA256, `@fastify/cookie`) HttpOnly, SameSite=Lax value holding only an opaque random id
 *   (32 bytes); Secure when PUBLIC_BASE_URL is https. The database keeps only the id's SHA-256 hash.
 *   A session is valid while its row exists, is not revoked and has not expired (30 days). Every
 *   sign-in issues a new id and revokes the browser's previous one (rotation); sign-out revokes it;
 *   account deletion removes every session of the user (cascade). Expired and revoked rows are
 *   deleted opportunistically on sign-in.
 * - OAuth `state` (NFR-SEC-1): 32 random bytes per attempt plus a PKCE S256 verifier, stored in
 *   `oauth_states` (state hashed) for 10 minutes. The browser gets a short-lived signed HttpOnly
 *   cookie scoped to `/auth` holding the state's hash, which binds the attempt to that browser. The
 *   callback requires the cookie, a `state` whose hash matches it (constant-time), and consumes the
 *   row with `delete … returning`, so each state is accepted once even across instances; the row
 *   must belong to the same provider and be unexpired. When the provider sends the RFC 9207 `iss`
 *   parameter it must match the provider's issuer.
 * - CSRF (NFR-SEC-3): every mutation requires a token from `@fastify/csrf-protection` (secret in a
 *   signed SameSite=Strict HttpOnly cookie, token bound to the current session with an HMAC key).
 *   A token was chosen over an Origin check because the NFR requires a token and it keeps working
 *   behind proxies that rewrite or drop Origin.
 * - Keys for cookie signing and CSRF are derived from SESSION_SECRET with HKDF, one per purpose.
 * - Invite-only alpha (roadmap M2): with `ALPHA_INVITE_CODE` set, `/auth/:provider?invite=…` compares the code in
 *   constant time and stores only the verdict with the attempt (`oauth_states.invited`, migration 005). The callback
 *   creates a new account only for an invited attempt (else 403, nothing stored); existing accounts sign in without
 *   it. The code is never stored, sent to the provider or logged (the request log drops the query string).
 * - Return path (M4 S6(a), rule L2): `/auth/:provider?return=/leagues/join/<code>` (nothing else is accepted, see
 *   `return.ts`) makes the callback redirect there instead of `/`. Only the validated invite code travels, inside the
 *   signed state cookie after the state's hash, so it cannot be changed or forged, is consumed with the attempt and is
 *   replaced by the next attempt. The callback re-validates it and never reads a target from its own request; a
 *   refused sign-up (gate) or a failed callback follows no target.
 * - Account linking (ADR 0007 amendment, odd/tasks/account-linking.md): `POST /auth/:provider/link` (CSRF, signed in,
 *   the auth rate limit) starts an ordinary attempt (same state, cookie and PKCE) that also stores the linking user's
 *   id server-side (`oauth_states.link_user_id`). Its callback exchanges the code only when the current session is
 *   still that user's, never creates an account (no invite gate) and never starts a session. An identity of another
 *   account needs a confirmation: a random token (stored hashed, bound to the user, single-use, 10 minutes) and the
 *   deletion phrase, posted to `/account/link/confirm` (CSRF, the account-deletion rate limit, its own counter), which
 *   deletes the other account with `deleteUser` and moves the identity in one transaction. Logs carry user ids only.
 */
import { createHash, hkdfSync, timingSafeEqual } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyCsrfProtection from '@fastify/csrf-protection';
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  consumeOAuthState,
  consumePendingLink,
  createSession,
  deleteExpiredOAuthStates,
  deleteExpiredPendingLinks,
  deleteStaleSessions,
  deleteUser,
  findOrCreateUserByIdentity,
  findPendingLink,
  findSession,
  getAccountSummary,
  linkIdentity,
  listLinkedProviders,
  moveIdentityDeletingOwner,
  PROVIDERS,
  randomToken,
  revokeSession,
  saveOAuthState,
  savePendingLink,
  tokenHash,
} from '../../accounts/index.ts';
import type { LinkResult, Provider, User } from '../../accounts/index.ts';
import type { Sql } from '../../db/client.ts';
import { en } from '../i18n/en.ts';
import type { MessageKey } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import type { AuthConfig, ProviderCredentials } from './config.ts';
import { clientIpKey, RATE_LIMITS, rateLimitKey, routeLimit } from './limits.ts';
import type { RateLimitRule, RateLimits } from './limits.ts';
import { authorizeUrl, DEFAULT_ENDPOINTS, fetchIdentity, ProviderError } from './providers.ts';
import type { ProviderEndpoints } from './providers.ts';
import { inviteCodeOfReturn, inviteReturnPath } from './return.ts';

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
  /** Clock for session and sign-in expiry (tests). Default: the system clock. */
  now?: () => Date;
  /** Rate limits for the auth and account routes; `buildApp` passes its own. Default `RATE_LIMITS`. */
  rateLimits?: RateLimits;
}

export const SESSION_COOKIE = 'fc_session';
export const STATE_COOKIE = 'fc_oauth';
export const CSRF_COOKIE = '_csrf';
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const STATE_MAX_AGE_SECONDS = 10 * 60;
const DEFAULT_TIMEOUT_MS = 10_000;

/** Session and state ids: 32 random bytes, base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Provider names are brand names and are never translated. */
export const PROVIDER_NAMES: Record<Provider, string> = { discord: 'Discord', google: 'Google' };

/** Confirmation phrases accepted for account deletion (and for a link that deletes another account), in every language. */
const DELETE_PHRASES = new Set([en['account.deletePhrase'], es['account.deletePhrase']].map((p) => p.toLowerCase()));

function isDeletePhrase(value: unknown): boolean {
  return typeof value === 'string' && DELETE_PHRASES.has(value.trim().toLowerCase());
}

/** A pending link confirmation is valid for 10 minutes (S8). */
const LINK_CONFIRM_MAX_AGE_SECONDS = 10 * 60;

/** A notice on the account page (`notice.eta`). */
interface Notice {
  icon: string;
  kind?: string;
  text: string;
}

function linkNotice(request: FastifyRequest, key: MessageKey, provider: Provider, tone: 'success' | 'info' | 'error'): Notice {
  const text = request.t(key).replace('{provider}', PROVIDER_NAMES[provider]);
  if (tone === 'error') return { icon: 'n-e', kind: 'error', text };
  return { icon: tone === 'success' ? 'n-ok' : 'n-i', text };
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Providers with credentials configured, in display order. */
    enabledProviders: readonly Provider[];
    /** True when `ALPHA_INVITE_CODE` is set: new accounts need the invite code. */
    inviteRequired: boolean;
  }
  interface FastifyRequest {
    /** User id of a valid server-side session (signed cookie, known id, not revoked, not expired). */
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

/**
 * True when `candidate` (a query value, so possibly missing or repeated) is the invite code, ignoring surrounding
 * whitespace. Both sides are hashed to equal-length SHA-256 digests and compared with `timingSafeEqual`, so the time
 * taken reveals neither the code's characters nor its length.
 */
export function inviteCodeMatches(candidate: unknown, code: string): boolean {
  if (typeof candidate !== 'string') return false;
  const left = createHash('sha256').update(candidate.trim(), 'utf8').digest();
  const right = createHash('sha256').update(code, 'utf8').digest();
  return timingSafeEqual(left, right);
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
  const now = options.now ?? (() => new Date());
  const limits = options.rateLimits ?? RATE_LIMITS;
  const limited = (rule: RateLimitRule, keyGenerator: (request: FastifyRequest) => string) =>
    routeLimit(app, rule, keyGenerator);
  const authLimit = limited(limits.auth, (request) => clientIpKey(request.ip));

  /** Session binding of each request, for CSRF tokens: the hash of its session id. */
  const sessionBinding = new WeakMap<FastifyRequest, string>();
  const csrfUserInfo = (request: FastifyRequest) => sessionBinding.get(request) ?? 'anonymous';

  /** The opaque id from a correctly signed session cookie (valid or not in the database). */
  const cookieSessionId = (request: FastifyRequest): string | null => {
    const raw = request.cookies[SESSION_COOKIE];
    if (!raw) return null;
    const unsigned = request.unsignCookie(raw);
    return unsigned.valid && unsigned.value !== null && TOKEN_PATTERN.test(unsigned.value) ? unsigned.value : null;
  };

  await app.register(fastifyCookie, { secret: deriveKey(config.sessionSecret, 'cookie signing') });
  await app.register(fastifyCsrfProtection, {
    cookieKey: CSRF_COOKIE,
    cookieOpts: { path: '/', sameSite: 'strict', httpOnly: true, secure, signed: true },
    getUserInfo: csrfUserInfo,
    csrfOpts: { hmacKey: deriveKey(config.sessionSecret, 'csrf') },
  });

  app.decorate('enabledProviders', enabled);
  app.decorate('inviteRequired', config.inviteCode !== undefined);
  app.decorateRequest('sessionUserId', null);
  app.decorateRequest('sessionProvider', null);

  /** The session's user, loaded together with the session in `onRequest`. */
  const loaded = new WeakMap<FastifyRequest, User>();
  app.decorateRequest('getUser', function getCurrentUser(this: FastifyRequest): Promise<User | null> {
    return Promise.resolve(loaded.get(this) ?? null);
  });

  app.decorateReply('csrfToken', function csrfToken(this: FastifyReply): string {
    return this.generateCsrf({ userInfo: csrfUserInfo(this.request) });
  });

  // Runs before route-level hooks, so the rate-limit key and CSRF binding see the session.
  app.addHook('onRequest', async (request) => {
    const id = db ? cookieSessionId(request) : null;
    if (!id || !db) return;
    const session = await findSession(db, id, now());
    if (!session) return;
    request.sessionUserId = session.user.id;
    request.sessionProvider = session.provider;
    loaded.set(request, session.user);
    sessionBinding.set(request, `session:${tokenHash(id).toString('hex')}`);
  });

  const startSession = async (request: FastifyRequest, reply: FastifyReply, user: User, provider: Provider): Promise<void> => {
    const database = db as Sql;
    const at = now();
    // A new id on every sign-in; the browser's previous session (if any) is revoked.
    const session = await createSession(database, {
      userId: user.id,
      provider,
      now: at,
      ttlMs: SESSION_MAX_AGE_SECONDS * 1000,
      replaces: cookieSessionId(request),
    });
    await deleteStaleSessions(database, at);
    reply.setCookie(SESSION_COOKIE, session.id, {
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

  /**
   * Starts a sign-in or link attempt: stores it (state hashed, PKCE verifier, invite verdict, linking user), binds it to
   * this browser with the signed state cookie and redirects to the provider.
   */
  const beginAttempt = async (
    reply: FastifyReply,
    database: Sql,
    provider: Provider,
    credentials: ProviderCredentials,
    attempt: { invited: boolean; returnCode: string | null; linkUserId: number | null },
  ) => {
    const state = randomToken();
    const verifier = randomToken();
    const at = now();
    // Abandoned attempts and link confirmations are swept on every sign-in and link start (no timer).
    await deleteExpiredOAuthStates(database, at);
    await deleteExpiredPendingLinks(database, at);
    await saveOAuthState(database, {
      state,
      provider,
      codeVerifier: verifier,
      expiresAt: new Date(at.getTime() + STATE_MAX_AGE_SECONDS * 1000),
      invited: attempt.invited,
      linkUserId: attempt.linkUserId,
    });
    // The cookie binds the attempt to this browser; it holds the state's hash, never the state. A valid invite
    // return target (S6(a)) rides in it after a dot (base64url has none), so it is signed with the attempt and each
    // new attempt replaces the previous one's target. Anything else in `return` is ignored.
    const bound = tokenHash(state).toString('base64url');
    reply.setCookie(STATE_COOKIE, attempt.returnCode ? `${bound}.${attempt.returnCode}` : bound, {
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
  };

  const failure = (
    request: FastifyRequest,
    reply: FastifyReply,
    status: number,
    messageKey: 'auth.failed' | 'auth.cancelled' | 'auth.inviteRequired' | 'link.invalid',
  ) => {
    const title = request.t(
      messageKey === 'auth.inviteRequired' ? 'auth.inviteTitle' : messageKey === 'link.invalid' ? 'link.failedTitle' : 'auth.failedTitle',
    );
    return reply.code(status).header('cache-control', 'no-store').page('auth-error.eta', {
      title,
      heading: title,
      message: request.t(messageKey),
    });
  };

  /** Shows the confirmation to link an identity of another account (S8): what that account holds, and the form. */
  const renderLinkConfirm = async (
    request: FastifyRequest,
    reply: FastifyReply,
    input: { token: string; otherUserId: number; provider: Provider; error?: string },
  ) => {
    const summary = await getAccountSummary(db as Sql, input.otherUserId);
    if (!summary) return failure(request, reply, 400, 'link.invalid');
    const providerName = PROVIDER_NAMES[input.provider];
    const title = request.t('link.confirmTitle').replace('{provider}', providerName);
    return reply.header('cache-control', 'no-store').page('account-link-confirm.eta', {
      title,
      heading: title,
      intro: request.t('link.confirmIntro').replace('{provider}', providerName),
      summary,
      token: input.token,
      csrfToken: reply.csrfToken(),
      error: input.error,
    });
  };

  /**
   * Completes a link attempt (S4-S9). The attempt was started by `linkUserId`; the current session must still be that
   * user's or nothing happens (the code is not even exchanged). Linking never creates an account (so the invite gate
   * does not apply) and never starts a session.
   */
  const finishLink = async (
    request: FastifyRequest,
    reply: FastifyReply,
    provider: Provider,
    credentials: ProviderCredentials,
    linkUserId: number,
    code: string,
    codeVerifier: string,
  ) => {
    const database = db as Sql;
    const user = await request.getUser();
    if (!user || user.id !== linkUserId) {
      request.log.warn({ provider }, 'link callback rejected: the session is not the user who started it');
      return failure(request, reply, 400, 'link.invalid');
    }
    let result: LinkResult;
    let subject: string;
    try {
      const profile = await fetchIdentity({
        provider,
        endpoints: endpoints(provider),
        credentials,
        redirectUri: redirectUri(provider),
        code,
        codeVerifier,
        fetch: fetchFn,
        timeoutMs,
      });
      subject = profile.subject;
      result = await linkIdentity(database, user.id, profile);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      request.log.warn({ provider }, error.message);
      return failure(request, reply, 502, 'auth.failed');
    }
    switch (result.status) {
      case 'linked':
        request.log.info({ userId: user.id, provider }, 'identity linked');
        return reply.header('cache-control', 'no-store').redirect(`/account?linked=${provider}`, 303);
      case 'already-linked':
        return reply.header('cache-control', 'no-store').redirect(`/account?alreadyLinked=${provider}`, 303);
      case 'provider-taken':
        reply.code(409);
        return renderAccount(request, reply, user, { notice: linkNotice(request, 'link.providerTaken', provider, 'error') });
      case 'other-account': {
        const token = randomToken();
        const at = now();
        await deleteExpiredPendingLinks(database, at);
        await savePendingLink(database, {
          token,
          userId: user.id,
          otherUserId: result.otherUserId,
          provider,
          subject,
          expiresAt: new Date(at.getTime() + LINK_CONFIRM_MAX_AGE_SECONDS * 1000),
        });
        request.log.info({ userId: user.id, otherUserId: result.otherUserId, provider }, 'link needs confirmation');
        return renderLinkConfirm(request, reply, { token, otherUserId: result.otherUserId, provider });
      }
    }
  };

  app.get<{ Params: { provider: string }; Querystring: { invite?: unknown; return?: unknown } }>('/auth/:provider', authLimit, async (request, reply) => {
    const provider = request.params.provider;
    const credentials = isProvider(provider) ? config.providers[provider] : undefined;
    if (!isProvider(provider) || !credentials) return reply.callNotFound();
    if (!db) {
      request.log.error({ provider }, 'sign-in unavailable: no database configured');
      return failure(request, reply, 503, 'auth.failed');
    }

    // Invite-only alpha: only the verdict travels with the attempt, never the code. A wrong code is not reported here
    // (existing users may type anything); the callback decides once it knows whether the account exists.
    const invited = config.inviteCode !== undefined && inviteCodeMatches(request.query.invite, config.inviteCode);
    return beginAttempt(reply, db, provider, credentials, {
      invited,
      returnCode: inviteCodeOfReturn(request.query.return),
      linkUserId: null,
    });
  });

  // Account linking (ADR 0007 amendment, S3): a signed-in user starts the provider's sign-in for another identity.
  app.post<{ Params: { provider: string } }>(
    '/auth/:provider/link',
    { ...authLimit, preHandler: [app.csrfProtection, requireUser] },
    async (request, reply) => {
      const provider = request.params.provider;
      const credentials = isProvider(provider) ? config.providers[provider] : undefined;
      if (!isProvider(provider) || !credentials) return reply.callNotFound();
      const user = (await request.getUser()) as User;
      const database = db as Sql;
      // S7: one identity per provider. Refused before any provider round-trip; nothing is stored.
      if ((await listLinkedProviders(database, user.id)).includes(provider)) {
        reply.code(409);
        return renderAccount(request, reply, user, { notice: linkNotice(request, 'link.providerTaken', provider, 'error') });
      }
      return beginAttempt(reply, database, provider, credentials, { invited: false, returnCode: null, linkUserId: user.id });
    },
  );

  app.get<{ Params: { provider: string }; Querystring: Record<string, unknown> }>(
    '/auth/:provider/callback',
    authLimit,
    async (request, reply) => {
      const provider = request.params.provider;
      const credentials = isProvider(provider) ? config.providers[provider] : undefined;
      if (!isProvider(provider) || !credentials) return reply.callNotFound();

      // The attempt is single-use whatever happens next.
      const rawPending = request.cookies[STATE_COOKIE];
      reply.clearCookie(STATE_COOKIE, { path: '/auth', httpOnly: true, sameSite: 'lax', secure });

      const query = request.query;
      if (query.error !== undefined) return failure(request, reply, 400, 'auth.cancelled');
      if (!db) {
        request.log.error({ provider }, 'sign-in unavailable: no database configured');
        return failure(request, reply, 503, 'auth.failed');
      }

      const unsigned = rawPending ? request.unsignCookie(rawPending) : null;
      const signedValue = unsigned?.valid && unsigned.value ? unsigned.value : null;
      // `<state hash>` or `<state hash>.<invite code>`; the target is checked again here, never read from the query.
      const [boundHash = null, boundReturn] = signedValue === null ? [] : signedValue.split('.', 2);
      const returnPath = inviteReturnPath(boundReturn);
      const state = query.state;
      const code = query.code;
      const iss = query.iss;
      const issuer = endpoints(provider).issuer;
      const pending =
        boundHash !== null &&
        typeof state === 'string' &&
        TOKEN_PATTERN.test(state) &&
        safeEqual(tokenHash(state).toString('base64url'), boundHash) &&
        (iss === undefined || iss === issuer) &&
        typeof code === 'string' &&
        code.length > 0 &&
        code.length <= 2048
          ? await consumeOAuthState(db, state, now())
          : null;
      if (!pending || pending.provider !== provider) {
        request.log.warn({ provider }, 'sign-in callback rejected: invalid, expired or reused state');
        return failure(request, reply, 400, 'auth.failed');
      }
      if (pending.linkUserId !== null) {
        return finishLink(request, reply, provider, credentials, pending.linkUserId, code as string, pending.codeVerifier);
      }

      let user: User | null;
      try {
        const profile = await fetchIdentity({
          provider,
          endpoints: endpoints(provider),
          credentials,
          redirectUri: redirectUri(provider),
          code: code as string,
          codeVerifier: pending.codeVerifier,
          fetch: fetchFn,
          timeoutMs,
        });
        // Invite-only alpha: a new account needs a valid invite code; existing accounts always sign in.
        user = await findOrCreateUserByIdentity(db, profile, { allowCreate: config.inviteCode === undefined || pending.invited });
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        request.log.warn({ provider }, error.message);
        return failure(request, reply, 502, 'auth.failed');
      }
      if (!user) {
        request.log.warn({ provider }, 'sign-in rejected: new account without a valid invite code');
        return failure(request, reply, 403, 'auth.inviteRequired');
      }
      await startSession(request, reply, user, provider);
      request.log.info({ userId: user.id, provider }, 'signed in');
      // Only a target validated at the start and again here; the gate above has already dropped it for a refused sign-up.
      return reply.header('cache-control', 'no-store').redirect(returnPath ?? '/', 303);
    },
  );

  app.post('/auth/sign-out', { ...authLimit, preHandler: app.csrfProtection }, async (request, reply) => {
    const id = cookieSessionId(request);
    if (id && db) await revokeSession(db, id, now());
    endSession(reply);
    return reply.header('cache-control', 'no-store').redirect('/', 303);
  });

  /** The account page: profile, linked providers with a link button per enabled, unlinked provider (S3, S11), export, deletion. */
  async function renderAccount(
    request: FastifyRequest,
    reply: FastifyReply,
    user: User,
    options: { error?: string; notice?: Notice } = {},
  ) {
    const linked = await listLinkedProviders(db as Sql, user.id);
    return reply.header('cache-control', 'no-store').page('account.eta', {
      title: request.t('account.documentTitle'),
      heading: request.t('account.heading'),
      user,
      providerName: request.sessionProvider ? PROVIDER_NAMES[request.sessionProvider] : '',
      linkedProviders: linked.map((provider) => PROVIDER_NAMES[provider]),
      linkable: enabled
        .filter((provider) => !linked.includes(provider))
        .map((provider) => ({ provider, label: request.t('link.button').replace('{provider}', PROVIDER_NAMES[provider]) })),
      notice: options.notice,
      csrfToken: reply.csrfToken(),
      error: options.error,
    });
  }

  app.get<{ Querystring: { linked?: unknown; alreadyLinked?: unknown } }>('/account', { preHandler: requireUser }, async (request, reply) => {
    const user = (await request.getUser()) as User;
    // A notice is shown only for a provider that really is on the account, so a crafted URL cannot claim otherwise.
    const { linked, alreadyLinked } = request.query;
    const candidate = isProvider(linked) ? linked : isProvider(alreadyLinked) ? alreadyLinked : null;
    let notice: Notice | undefined;
    if (candidate && (await listLinkedProviders(db as Sql, user.id)).includes(candidate)) {
      notice = linkNotice(request, candidate === linked ? 'link.linked' : 'link.alreadyLinked', candidate, candidate === linked ? 'success' : 'info');
    }
    return renderAccount(request, reply, user, { notice });
  });

  // Confirming a link deletes the other account, so it is limited like account deletion (S13), with its own counter:
  // a confirmation never uses up the user's own deletion attempts.
  const linkConfirmLimit = limited(limits.accountDeletion, rateLimitKey);

  /**
   * S8: confirms linking an identity of another account. The phrase is checked first: a wrong phrase only reads the
   * pending confirmation (it must be this user's and unexpired) to ask again, and changes nothing. The right phrase
   * consumes it (single-use; another user's request never consumes it) and, in one transaction, deletes the other
   * account with `deleteUser` and attaches the identity, unless the identity changed hands meanwhile.
   */
  app.post<{ Body: { token?: unknown; confirmation?: unknown } }>(
    '/account/link/confirm',
    { ...linkConfirmLimit, preHandler: [app.csrfProtection, requireUser] },
    async (request, reply) => {
      const user = (await request.getUser()) as User;
      const database = db as Sql;
      const token = request.body?.token;
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return failure(request, reply, 400, 'link.invalid');
      const at = now();
      await deleteExpiredPendingLinks(database, at);
      if (!isDeletePhrase(request.body?.confirmation)) {
        const pending = await findPendingLink(database, token, user.id, at);
        if (!pending) return failure(request, reply, 400, 'link.invalid');
        reply.code(400);
        return renderLinkConfirm(request, reply, {
          token,
          otherUserId: pending.otherUserId,
          provider: pending.provider,
          error: request.t('account.confirmError'),
        });
      }
      const pending = await consumePendingLink(database, token, user.id, at);
      if (!pending) {
        request.log.warn({ userId: user.id }, 'link confirmation rejected: unknown, expired, used or not this user');
        return failure(request, reply, 400, 'link.invalid');
      }
      const moved = await moveIdentityDeletingOwner(database, pending);
      if (!moved) {
        request.log.warn({ userId: user.id }, 'link confirmation rejected: the identity changed hands');
        return failure(request, reply, 400, 'link.invalid');
      }
      request.log.info({ userId: user.id, deletedUserId: pending.otherUserId, provider: pending.provider }, 'identity linked; other account deleted');
      return reply.header('cache-control', 'no-store').redirect(`/account?linked=${pending.provider}`, 303);
    },
  );

  app.post<{ Body: { confirmation?: unknown } }>(
    '/account/delete',
    {
      ...limited(limits.accountDeletion, rateLimitKey),
      preHandler: [app.csrfProtection, requireUser],
    },
    async (request, reply) => {
      const user = (await request.getUser()) as User;
      const confirmation = request.body?.confirmation;
      if (!isDeletePhrase(confirmation)) {
        reply.code(400);
        return renderAccount(request, reply, user, { error: request.t('account.confirmError') });
      }
      // Sessions cascade with the user: every device is signed out.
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
