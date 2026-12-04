import { buildApp } from './app.ts';
import { loadAuthConfig } from './auth/index.ts';
import type { AuthConfig } from './auth/index.ts';
import { createSql } from '../db/client.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}

let config: AuthConfig;
try {
  config = loadAuthConfig(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Invalid authentication configuration');
  process.exit(1);
}

/**
 * `TRUST_PROXY`: unset or empty = no proxy; a hop count (Render: 1), trusting that many proxies in
 * front of the app (same rule as Fastify's numeric option); `true`; or a list of proxy addresses.
 */
function trustProxy(raw: string | undefined): boolean | string | ((address: string, hop: number) => boolean) {
  const value = raw?.trim();
  if (!value || value === 'false') return false;
  if (value === 'true') return true;
  if (!/^\d+$/.test(value)) return value;
  const hops = Number(value);
  return (_address, hop) => hop < hops;
}

const providersEnabled = Object.keys(config.providers).length > 0;
if (providersEnabled && !process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required when a sign-in provider is configured.');
  process.exit(1);
}
// postgres.js connects lazily: without DATABASE_URL the app still starts (no sign-in) for local work.
const db = process.env.DATABASE_URL ? createSql() : undefined;

const app = buildApp({
  logger: true,
  sourceUrl: process.env.SOURCE_URL,
  trustProxy: trustProxy(process.env.TRUST_PROXY),
  auth: { config, db },
});
if (!providersEnabled) app.log.warn('No sign-in provider configured: set DISCORD_* and/or GOOGLE_* credentials to enable sign-in.');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app
      .close()
      .then(() => db?.end({ timeout: 5 }))
      .then(
        () => process.exit(0),
        () => process.exit(1),
      );
  });
}

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
