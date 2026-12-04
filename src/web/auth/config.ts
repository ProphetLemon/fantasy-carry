import { Buffer } from 'node:buffer';
import { PROVIDERS } from '../../accounts/index.ts';
import type { Provider } from '../../accounts/index.ts';
import { IDENTITY_HASH_SECRET_ENV, identityHashSecretFrom } from '../../packs/index.ts';

export interface ProviderCredentials {
  clientId: string;
  clientSecret: string;
}

/** Authentication settings, parsed once at startup from environment variables. */
export interface AuthConfig {
  /** Origin the browser uses, without trailing slash; builds the OAuth `redirect_uri`. */
  publicBaseUrl: string;
  /** True when `publicBaseUrl` is https: every auth cookie gets the `Secure` flag. */
  secureCookies: boolean;
  /** Raw `SESSION_SECRET` bytes (at least 32); keys are derived from it, it is never used directly. */
  sessionSecret: Buffer;
  /**
   * `IDENTITY_HASH_SECRET` (at least 32 bytes): keys the hash of each sign-in identity that already received a
   * competition's welcome pack (U11). It must never rotate, and it is never the session secret.
   */
  identityHashSecret: string;
  /** Only providers with both credentials are enabled. */
  providers: Partial<Record<Provider, ProviderCredentials>>;
  /**
   * `ALPHA_INVITE_CODE` (roadmap M2, invited users only): when set, creating a new account requires
   * this code; existing accounts sign in without it. Unset or blank = open sign-up (development).
   */
  inviteCode?: string;
  /**
   * `PRIVACY_CONTACT_EMAIL` (S2): the address the privacy policy shows as its contact. Unset = the page says the
   * address is pending. Not an authentication setting; it lives here because this is where the web app reads its
   * environment once at startup.
   */
  privacyContactEmail?: string;
  /**
   * True when `PRIVACY_CONTACT_EMAIL` was set but is not an email address: it is ignored (the page shows the contact
   * as pending) and the app logs a warning at startup, so a typo in a contact address never keeps the site down.
   */
  privacyContactEmailRejected?: true;
}

export const MIN_SESSION_SECRET_BYTES = 32;
/** One address: a local part and a dotted domain, without spaces, quotes or angle brackets (it ends up in a `mailto:` link). */
const EMAIL_ADDRESS = /^[^\s@<>"']+@[^\s@<>"'.]+(?:\.[^\s@<>"'.]+)+$/;
const DEFAULT_PUBLIC_BASE_URL = 'http://localhost:3000';

type Env = Record<string, string | undefined>;

function value(env: Env, name: string): string | undefined {
  const raw = env[name]?.trim();
  return raw ? raw : undefined;
}

/**
 * Reads `PUBLIC_BASE_URL`, `SESSION_SECRET`, `IDENTITY_HASH_SECRET`, `DISCORD_CLIENT_ID`/`DISCORD_CLIENT_SECRET` and
 * `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, and the optional `ALPHA_INVITE_CODE` and `PRIVACY_CONTACT_EMAIL`. Throws on a missing or short session
 * secret or identity hash secret (same rule for both: required, at least 32 bytes), on a
 * provider with only one of its two credentials, and on a missing or non-http(s) base URL while a
 * provider is enabled. Error messages name the variable, never its value.
 */
export function loadAuthConfig(env: Env): AuthConfig {
  const secret = value(env, 'SESSION_SECRET');
  if (!secret) {
    throw new Error('SESSION_SECRET is required (a random value of at least 32 bytes, for example `openssl rand -base64 48`).');
  }
  const sessionSecret = Buffer.from(secret, 'utf8');
  if (sessionSecret.length < MIN_SESSION_SECRET_BYTES) {
    throw new Error(`SESSION_SECRET must be at least ${MIN_SESSION_SECRET_BYTES} bytes long.`);
  }
  // The rule itself lives with the packs domain; like every other variable here, surrounding whitespace is dropped.
  const identityHashSecret = identityHashSecretFrom({ [IDENTITY_HASH_SECRET_ENV]: value(env, IDENTITY_HASH_SECRET_ENV) });
  // Two independent keys (README): the identity hash must never rotate, while the session secret may.
  if (identityHashSecret === secret) {
    throw new Error('IDENTITY_HASH_SECRET must differ from SESSION_SECRET (use two independent random values).');
  }

  const providers: AuthConfig['providers'] = {};
  for (const provider of PROVIDERS) {
    const prefix = provider.toUpperCase();
    const clientId = value(env, `${prefix}_CLIENT_ID`);
    const clientSecret = value(env, `${prefix}_CLIENT_SECRET`);
    if (clientId && clientSecret) providers[provider] = { clientId, clientSecret };
    else if (clientId) throw new Error(`${prefix}_CLIENT_SECRET is required when ${prefix}_CLIENT_ID is set.`);
    else if (clientSecret) throw new Error(`${prefix}_CLIENT_ID is required when ${prefix}_CLIENT_SECRET is set.`);
  }

  const rawBaseUrl = value(env, 'PUBLIC_BASE_URL');
  if (!rawBaseUrl && Object.keys(providers).length > 0) {
    throw new Error('PUBLIC_BASE_URL is required when a sign-in provider is configured (for example https://fantasy.example).');
  }
  let baseUrl: URL;
  try {
    baseUrl = new URL(rawBaseUrl ?? DEFAULT_PUBLIC_BASE_URL);
  } catch {
    throw new Error('PUBLIC_BASE_URL must be an absolute http(s) URL.');
  }
  if (baseUrl.protocol !== 'https:' && baseUrl.protocol !== 'http:') {
    throw new Error('PUBLIC_BASE_URL must be an absolute http(s) URL.');
  }

  const inviteCode = value(env, 'ALPHA_INVITE_CODE');
  // Not fatal: a contact typo must not keep the site down; the app warns at startup (see buildApp).
  const contact = value(env, 'PRIVACY_CONTACT_EMAIL');
  const contactValid = contact !== undefined && EMAIL_ADDRESS.test(contact);
  return {
    publicBaseUrl: baseUrl.origin,
    secureCookies: baseUrl.protocol === 'https:',
    sessionSecret,
    identityHashSecret,
    providers,
    ...(inviteCode ? { inviteCode } : {}),
    ...(contactValid ? { privacyContactEmail: contact } : {}),
    ...(contact !== undefined && !contactValid ? { privacyContactEmailRejected: true as const } : {}),
  };
}
