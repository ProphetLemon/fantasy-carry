/**
 * OAuth 2.0 authorization-code flows with PKCE (S256) for Discord and Google (ADR 0007).
 *
 * Endpoints, verified 2026-12-04 against the providers' documentation and discovery documents:
 * - Discord: https://discord.com/developers/docs/topics/oauth2 and
 *   https://discord.com/.well-known/oauth-authorization-server (S256 PKCE, `iss` response parameter);
 *   user object: https://discord.com/developers/docs/resources/user (GET /users/@me with `identify`);
 *   avatar CDN: https://discord.com/developers/docs/reference#image-formatting.
 * - Google: https://developers.google.com/identity/openid-connect/openid-connect and
 *   https://accounts.google.com/.well-known/openid-configuration.
 *
 * Google's profile is read from the userinfo endpoint with the access token instead of validating the
 * ID token: the token comes straight from Google's token endpoint over TLS in a request authenticated
 * with our client secret, so the userinfo call needs no JWKS fetching, key caching or JWT library.
 */
import type { IdentityProfile, Provider } from '../../accounts/index.ts';
import type { ProviderCredentials } from './config.ts';

export interface ProviderEndpoints {
  authorize: string;
  token: string;
  profile: string;
  /** Expected `iss` authorization-response parameter (RFC 9207). */
  issuer: string;
}

export const DEFAULT_ENDPOINTS: Record<Provider, ProviderEndpoints> = {
  discord: {
    authorize: 'https://discord.com/oauth2/authorize',
    token: 'https://discord.com/api/oauth2/token',
    profile: 'https://discord.com/api/v10/users/@me',
    issuer: 'https://discord.com',
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    profile: 'https://openidconnect.googleapis.com/v1/userinfo',
    issuer: 'https://accounts.google.com',
  },
};

/** Minimum scopes (NFR-PRIV-1): never `email`. */
export const SCOPES: Record<Provider, string> = {
  discord: 'identify',
  google: 'openid profile',
};

/** A provider call failed; the message is safe to log (no codes, tokens or secrets). */
export class ProviderError extends Error {}

export interface AuthorizeRequest {
  endpoints: ProviderEndpoints;
  credentials: ProviderCredentials;
  provider: Provider;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

export function authorizeUrl(request: AuthorizeRequest): string {
  const url = new URL(request.endpoints.authorize);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', request.credentials.clientId);
  url.searchParams.set('scope', SCOPES[request.provider]);
  url.searchParams.set('redirect_uri', request.redirectUri);
  url.searchParams.set('state', request.state);
  url.searchParams.set('code_challenge', request.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.href;
}

export interface ExchangeRequest {
  provider: Provider;
  endpoints: ProviderEndpoints;
  credentials: ProviderCredentials;
  redirectUri: string;
  code: string;
  codeVerifier: string;
  fetch: typeof fetch;
  timeoutMs: number;
}

async function readJson(response: Response, step: string): Promise<Record<string, unknown>> {
  if (!response.ok) throw new ProviderError(`${step} failed with HTTP ${response.status}`);
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ProviderError(`${step} returned invalid JSON`);
  return body as Record<string, unknown>;
}

async function call(fetchFn: typeof fetch, url: string, init: RequestInit, timeoutMs: number, step: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchFn(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'could not be reached';
    throw new ProviderError(`${step} ${reason}`);
  }
  return readJson(response, step);
}

/**
 * Exchanges the authorization code (client_secret_post, PKCE verifier) and reads the profile.
 * The access token is used once and dropped: nothing from the provider is kept but the profile.
 */
export async function fetchIdentity(request: ExchangeRequest): Promise<IdentityProfile> {
  const { provider, endpoints, credentials } = request;
  const tokenBody = new URLSearchParams({
    grant_type: 'authorization_code',
    code: request.code,
    redirect_uri: request.redirectUri,
    code_verifier: request.codeVerifier,
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
  });
  const token = await call(
    request.fetch,
    endpoints.token,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: tokenBody.toString(),
    },
    request.timeoutMs,
    `${provider} token exchange`,
  );
  const accessToken = token.access_token;
  if (typeof accessToken !== 'string' || !accessToken || String(token.token_type).toLowerCase() !== 'bearer') {
    throw new ProviderError(`${provider} token exchange returned no bearer token`);
  }
  const profile = await call(
    request.fetch,
    endpoints.profile,
    { method: 'GET', headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' } },
    request.timeoutMs,
    `${provider} profile request`,
  );
  return provider === 'discord' ? discordProfile(profile) : googleProfile(profile);
}

const MAX_DISPLAY_NAME = 100;

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_DISPLAY_NAME) : undefined;
}

function discordProfile(user: Record<string, unknown>): IdentityProfile {
  const id = user.id;
  if (typeof id !== 'string' || !/^\d{1,25}$/.test(id)) throw new ProviderError('discord profile has no valid id');
  const displayName = text(user.global_name) ?? text(user.username);
  if (!displayName) throw new ProviderError('discord profile has no name');
  const hash = user.avatar;
  const avatarUrl =
    typeof hash === 'string' && /^(a_)?[0-9a-f]{1,64}$/.test(hash) ? `https://cdn.discordapp.com/avatars/${id}/${hash}.png` : null;
  return { provider: 'discord', subject: id, displayName, avatarUrl };
}

function googleProfile(user: Record<string, unknown>): IdentityProfile {
  const sub = user.sub;
  if (typeof sub !== 'string' || !/^[\w-]{1,255}$/.test(sub)) throw new ProviderError('google profile has no valid sub');
  const displayName = text(user.name) ?? text(user.given_name);
  if (!displayName) throw new ProviderError('google profile has no name');
  return { provider: 'google', subject: sub, displayName, avatarUrl: googleAvatar(user.picture) };
}

/** Only https URLs on Google's user-content CDN are kept. */
function googleAvatar(picture: unknown): string | null {
  if (typeof picture !== 'string' || picture.length > 2048) return null;
  try {
    const url = new URL(picture);
    return url.protocol === 'https:' && url.hostname.endsWith('.googleusercontent.com') ? url.href : null;
  } catch {
    return null;
  }
}
