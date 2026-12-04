/**
 * Rate limits (NFR-SEC-4), enforced with `@fastify/rate-limit` (in-memory counters per instance).
 * A request over a limit is answered 429 in the `onRequest` phase, before the body is read and
 * before any handler runs, so it has no side effects.
 */
import { isIPv6 } from 'node:net';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export interface RateLimitRule {
  /** Requests allowed per window and key. */
  max: number;
  /** Window length in milliseconds. */
  timeWindow: number;
}

export interface RateLimits {
  /** Every `/auth/*` route (sign-in start, callback, sign-out), per client IP. */
  auth: RateLimitRule;
  /** Every other POST/PUT/PATCH/DELETE (join, lineup save, …), per signed-in user or per IP. */
  mutation: RateLimitRule;
  /** `POST /account/delete`, per signed-in user or per IP. */
  accountDeletion: RateLimitRule;
  /** `GET /account/export.json` (a read, but heavy: it gathers every table of the user), per signed-in user or per IP. */
  dataExport: RateLimitRule;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Proposal (NFR-SEC-4 sets no numbers; to be confirmed with the maintainer after the alpha):
 * - auth: 20 per minute per IP. A real sign-in costs 2 requests (start + callback), so this allows
 *   about 10 attempts a minute from one address while blocking state or callback flooding.
 * - mutation: 30 per minute per user. Building a lineup is about 6 saves; 30 leaves room for
 *   htmx partial updates without letting a script hammer the database.
 * - accountDeletion: 5 per hour per user. Deletion is a one-off action; mistyped confirmations
 *   still count.
 * - dataExport: 5 per hour per user, like deletion: it is a rare action and the file is rebuilt on every request.
 */
export const RATE_LIMITS: Readonly<RateLimits> = Object.freeze({
  auth: Object.freeze({ max: 20, timeWindow: MINUTE }),
  mutation: Object.freeze({ max: 30, timeWindow: MINUTE }),
  accountDeletion: Object.freeze({ max: 5, timeWindow: HOUR }),
  dataExport: Object.freeze({ max: 5, timeWindow: HOUR }),
});

/** HTTP methods that never change state; the mutation limit skips them. */
export const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Key for the client address. IPv6 clients usually control a whole /64, so the key is the /64
 * prefix; IPv4-mapped IPv6 addresses count as their IPv4 address.
 */
export function clientIpKey(ip: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return `ip:${mapped[1]}`;
  if (!isIPv6(ip)) return `ip:${ip.toLowerCase()}`;
  const address = ip.toLowerCase().split('%')[0] ?? '';
  const [head = '', tail] = address.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  // An embedded IPv4 suffix (`::ffff:1.2.3.4`, `64:ff9b::1.2.3.4`) takes two groups.
  const width = (groups: string[]) => groups.reduce((sum, group) => sum + (group.includes('.') ? 2 : 1), 0);
  const fill = tail === undefined ? [] : Array<string>(8 - width(headGroups) - width(tailGroups)).fill('0');
  const prefix = [...headGroups, ...fill, ...tailGroups].slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16));
  return `ip6:${prefix.join(':')}::/64`;
}

/** Per signed-in user, falling back to the client address for anonymous requests. */
export function rateLimitKey(request: FastifyRequest): string {
  return request.sessionUserId === null ? clientIpKey(request.ip) : `user:${request.sessionUserId}`;
}

/**
 * Route options applying `rule` through one `@fastify/rate-limit` handler, so every route given the same options
 * shares one counter per key (route-level `config.rateLimit` would count each route separately). The handler runs in
 * `onRequest`, after the session hook (so `rateLimitKey` sees the user) and before the body is read. Without the
 * rate-limit plugin (standalone use) no limit applies. The handler inherits the plugin's global settings, so
 * `allowList` is reset: the global one skips safe methods (GET), and a limited GET route must not be skipped.
 */
export function routeLimit(app: FastifyInstance, rule: RateLimitRule, keyGenerator: (request: FastifyRequest) => string) {
  if (!app.hasDecorator('rateLimit')) return {};
  const handler = app.rateLimit({ ...rule, keyGenerator, allowList: () => false });
  const onRequest = async function rateLimited(this: FastifyInstance, request: FastifyRequest, reply: FastifyReply) {
    await handler.call(this, request, reply);
  };
  return { onRequest, config: { rateLimit: false as const } };
}
