import { loadAuthConfig } from '../../src/web/auth/index.ts';
import type { AuthConfig } from '../../src/web/auth/index.ts';

/** A fixed 48-byte test secret; never used outside tests. */
export const TEST_SESSION_SECRET = 'test-session-secret-0123456789abcdefghijklmnopqrstuv';

/**
 * Auth configuration for tests: both providers enabled with fake credentials
 * unless `env` overrides them (pass `undefined` to disable a provider).
 */
export function testAuthConfig(env: Record<string, string | undefined> = {}): AuthConfig {
  return loadAuthConfig({
    PUBLIC_BASE_URL: 'http://localhost:3000',
    SESSION_SECRET: TEST_SESSION_SECRET,
    DISCORD_CLIENT_ID: 'discord-client-id',
    DISCORD_CLIENT_SECRET: 'discord-client-secret',
    GOOGLE_CLIENT_ID: 'google-client-id',
    GOOGLE_CLIENT_SECRET: 'google-client-secret',
    ...env,
  });
}
