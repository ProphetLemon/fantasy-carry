import { STATUS_CODES } from 'node:http';
import Fastify from 'fastify';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify';
import fastifyCompress from '@fastify/compress';
import fastifyFormbody from '@fastify/formbody';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import fastifyView from '@fastify/view';
import {
  LANGUAGES,
  LANGUAGE_NAMES,
  negotiateLanguage,
  translator,
} from './i18n/index.ts';
import type { Language, Translate } from './i18n/index.ts';
import { stylesFor } from './styles.ts';
import { createEta, VIEWS_DIR } from './view.ts';
import { authPlugin, DEFAULT_ENDPOINTS, RATE_LIMITS, rateLimitKey, SAFE_METHODS, SESSION_MAX_AGE_SECONDS } from './auth/index.ts';
import { accountExportRoutes } from './account/export.ts';

/** Origins of the providers' authorize endpoints (CSP form-action targets of the sign-in redirect). */
const PROVIDER_FORM_ORIGINS = [
  ...new Set(Object.values(DEFAULT_ENDPOINTS).map((endpoints) => new URL(endpoints.authorize).origin)),
];
import { pagesPlugin, type PagesOptions } from './pages/index.ts';
import { INVITE_PATH } from './pages/leagues.ts';
import type { AuthOptions, RateLimits } from './auth/index.ts';
import { PROVIDERS } from '../accounts/index.ts';
import { portraitConfig } from '../assets/portraits.ts';
import { teamLogoConfig } from '../assets/team-logos.ts';
import type { Sql } from '../db/client.ts';
import type { Role } from '../esports/types.ts';
import { TIERS } from '../game/config.ts';
import {
  DEFAULT_CHAMPIONS_DIR,
  DEFAULT_PORTRAITS_DIR,
  DEFAULT_TEAM_LOGOS_DIR,
  loadCardArt,
  loadChampionManifest,
  loadPortraits,
  loadTeamLogos,
} from './pages/art.ts';
import { cardViewOf } from './pages/card-views.ts';
import type { CardView, TierNumber } from './pages/card-views.ts';
import { latestSeason, listCompetitions, loadCardCatalog, seasonPlayerIds } from './pages/queries.ts';

/** Riot's "Legal Jibber Jabber", verbatim (docs/game-design.md §1). Never translated. */
export const RIOT_NOTICE =
  "Fantasy Carry isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";

const PUBLIC_DIR = new URL('../../public/', import.meta.url).pathname;

/**
 * The cards of the landing's hero, left to right: the tiers rise to the one gold card in the middle. Example cards
 * only: they belong to nobody and nothing on them can be obtained from the landing.
 */
const HERO_FAN: readonly { tier: TierNumber; role: Role }[] = [
  { tier: 1, role: 'Top' },
  { tier: 2, role: 'Jungle' },
  { tier: 3, role: 'Support' },
  { tier: 4, role: 'Mid' },
  { tier: 5, role: 'Bot' },
  { tier: 4, role: 'Mid' },
  { tier: 3, role: 'Support' },
  { tier: 2, role: 'Jungle' },
  { tier: 1, role: 'Top' },
];

/** How long the hero's cards are kept before the roster is read again. */
const HERO_TTL_MS = 5 * 60 * 1000;

/** Without a roster (nothing ingested yet, or no database) the fan shows one card per role with its glyph. */
function roleCards(t: Translate): CardView[] {
  return HERO_FAN.map(({ tier, role }) => ({
    tier,
    role,
    coach: false,
    name: t(`slot.${role}`),
    team: '',
    subtitle: '',
    art: null,
    note: '',
    noteId: '',
    flagged: false,
  }));
}

/** What the card art of the hero is drawn from: the same manifests and switches as the collection (ADR 0010 to 0014). */
interface HeroAssets {
  manifest: ReturnType<typeof loadChampionManifest>;
  portraits: ReturnType<typeof loadPortraits>;
  logos: ReturnType<typeof loadTeamLogos>;
}

/**
 * Real cards for the hero: players confirmed for the current season (on a roster of its tournaments) of the first
 * competition with enough of them, one per place of {@link HERO_FAN}, each of the place's role, preferring players
 * with a portrait and teams not shown yet. A player of a past season only may not play any more (the fan showed one
 * whose team had left the league). Deterministic for a given roster. Null when no competition has enough players.
 */
async function rosterCards(db: Sql, t: Translate, assets: HeroAssets): Promise<CardView[] | null> {
  for (const competition of await listCompetitions(db)) {
    const season = await latestSeason(db, competition.slug);
    if (season === null) continue;
    const confirmed = await seasonPlayerIds(db, competition.slug, season);
    if (confirmed.size < HERO_FAN.length) continue;
    const catalog = await loadCardCatalog(db, competition.slug);
    const playerIds = [...catalog.players.keys()].filter((id) => confirmed.has(id)).sort((a, b) => a - b);
    if (playerIds.length < HERO_FAN.length) continue;
    const art = await loadCardArt(db, assets.manifest, t, {
      competitionSlug: competition.slug,
      season,
      portraits: assets.portraits,
      playerIds,
    });
    const source = { t, catalog, art, subtitles: new Map(), logos: assets.logos };
    const usedPlayers = new Set<number>();
    const usedTeams = new Set<number>();
    const cards: CardView[] = [];
    for (const { tier, role } of HERO_FAN) {
      const rank = (id: number) => {
        const player = catalog.players.get(id);
        const picture = art.get(id);
        return (player?.role === role ? 0 : 8) + (picture?.portrait ? 0 : picture ? 2 : 4) + (player && usedTeams.has(player.teamId) ? 1 : 0);
      };
      const [playerId] = playerIds.filter((id) => !usedPlayers.has(id)).sort((a, b) => rank(a) - rank(b) || a - b);
      const view = playerId === undefined ? null : cardViewOf(source, { kind: 'player', playerId }, TIERS[tier - 1] ?? 'gray');
      if (playerId === undefined || view === null) return null;
      usedPlayers.add(playerId);
      usedTeams.add(catalog.players.get(playerId)?.teamId ?? -1);
      cards.push(view);
    }
    return cards;
  }
  return null;
}

export type PageData = Record<string, unknown> & {
  /** Document `<title>`. */
  title: string;
  /** The page's single `<h1>`. */
  heading: string;
};

export interface BuildAppOptions {
  /** Fastify logger setting; off by default so tests stay quiet. */
  logger?: FastifyServerOptions['logger'];
  /** Link to the source code shown in the footer (AGPL), if known. */
  sourceUrl?: string;
  /** Sign-in, sessions and account pages (S4). Build `config` with `loadAuthConfig(process.env)`. */
  auth: AuthOptions;
  /**
   * Trust `X-Forwarded-*` from this many proxy hops (or `true` for any) so `request.ip`, used by the
   * per-IP rate limits, is the client and not the proxy. Default false (direct connections).
   */
  trustProxy?: FastifyServerOptions['trustProxy'];
  /** Overrides of the proposed rate limits (NFR-SEC-4), for example in tests. */
  rateLimits?: Partial<RateLimits>;
  /** Alpha pages options (S5); the pages are registered only when `auth.db` is set. */
  pages?: Partial<Omit<PagesOptions, 'db'>>;
}

/**
 * Request log serializer without the query string: OAuth callbacks carry the authorization code and
 * `state` in the URL, and they must never reach the logs. A league invite link carries its code in the
 * path (it is the secret that lets anyone join), so the code is replaced too.
 */
function requestLogFields(request: FastifyRequest) {
  const path = request.url.split('?')[0] ?? '';
  return {
    method: request.method,
    url: loggablePath(request, path),
    host: request.host,
    remoteAddress: request.ip,
  };
}

/**
 * The path as logged, never with an invite code (M4-4 advisory A1): the router also matches percent-encoded and
 * other unusual spellings of `/leagues/join/<code>`, so the raw prefix is not enough. A request routed to the invite
 * route logs the route template; any other request whose normalized path (decoded, lower-cased, without repeated
 * slashes) looks like an invite link logs the redacted form.
 */
function loggablePath(request: FastifyRequest, path: string): string {
  const routed = request.routeOptions?.url;
  if (routed?.startsWith(INVITE_PATH)) return routed;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // A malformed escape cannot be decoded; normalize the raw path instead.
  }
  const normalized = decoded.toLowerCase().replace(/\/{2,}/g, '/');
  return normalized.includes(INVITE_PATH) ? `${INVITE_PATH}[code]` : path;
}

function loggerOptions(logger: FastifyServerOptions['logger']): FastifyServerOptions['logger'] {
  if (!logger) return false;
  const base = logger === true ? {} : logger;
  return { ...base, serializers: { ...base.serializers, req: requestLogFields } };
}

declare module 'fastify' {
  interface FastifyRequest {
    lang: Language;
    t: Translate;
  }
  interface FastifyReply {
    /**
     * Renders `template` inside the shared layout. The template and layout
     * read `title`, `heading`, `t`, `lang`, the footer data and `viewer` (who is
     * signed in, `{ name }` or null) from `it`.
     */
    page(template: string, data?: Partial<PageData>): Promise<FastifyReply>;
  }
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({ logger: loggerOptions(options.logger), trustProxy: options.trustProxy ?? false });
  if (options.auth?.config.privacyContactEmailRejected) {
    // The value is never logged (it may be a typo of a private address).
    app.log.warn('PRIVACY_CONTACT_EMAIL is not an email address; the privacy page shows the contact as pending.');
  }
  const sourceUrl = options.sourceUrl ?? '';
  const rateLimits: RateLimits = { ...RATE_LIMITS, ...options.rateLimits };

  // Both plugins act through `onRoute`, so they are registered before any route.
  // NFR-PERF-3: gzip/brotli for HTML, CSS and JS above 1 KB (static files included). Compressed
  // request bodies are not accepted (no decompression bombs). CSRF tokens are salted per response,
  // so compressing pages that contain them does not expose them to BREACH-style guessing.
  app.register(fastifyCompress, { encodings: ['br', 'gzip'], globalDecompression: false });
  // NFR-SEC-4: every state-changing request is limited per user (per IP when signed out). Auth and
  // account-deletion routes set their own limits (src/web/auth/limits.ts). Counters are in memory,
  // per instance.
  app.register(fastifyRateLimit, {
    global: true,
    ...rateLimits.mutation,
    keyGenerator: rateLimitKey,
    allowList: (request) => SAFE_METHODS.has(request.method),
  });

  app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        // Avatars come from the providers' CDNs (stored URLs are validated on sign-in).
        'img-src': ["'self'", 'data:', 'https://cdn.discordapp.com', 'https://*.googleusercontent.com'],
        'font-src': ["'self'"],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        // The invite form submits to /auth/:provider, which redirects to the provider's authorize
        // page; browsers apply form-action to that redirect too, so allow exactly those origins.
        'form-action': ["'self'", ...PROVIDER_FORM_ORIGINS],
        'frame-ancestors': ["'none'"],
      },
    },
    referrerPolicy: { policy: 'same-origin' },
  });
  app.register(fastifyFormbody);
  app.register(fastifyStatic, {
    root: PUBLIC_DIR,
    maxAge: '1h',
    // Champion icons (ADR 0010): page URLs carry `?v=<Data Dragon version>`, so a year-long immutable cache is safe.
    // Player portraits (ADR 0013), team logos (ADR 0014) and competition logos (ADR 0015) have content-hashed names,
    // so they are immutable too.
    setHeaders(res, path) {
      if (/\/public\/(champions|players|teams|competitions)\//.test(path)) res.header('cache-control', 'public, max-age=31536000, immutable');
    },
  });
  app.register(fastifyView, {
    engine: { eta: createEta() },
    root: VIEWS_DIR,
    layout: 'layout.eta',
  });

  app.decorateRequest('lang', 'en');
  app.decorateRequest('t', translator('en'));
  app.addHook('onRequest', async (request, reply) => {
    const query = request.query as { lang?: string | string[] } | undefined;
    const acceptLanguage = request.headers['accept-language'];
    request.lang = negotiateLanguage(query?.lang, acceptLanguage);
    request.t = translator(request.lang);
    reply.header('Content-Language', request.lang);
    reply.header('Vary', 'Accept-Language');
  });

  app.decorateReply('page', async function page(this: FastifyReply, template, data = {}) {
    const request = this.request;
    const path = request.url.split('?')[0] ?? '/';
    // Who is signed in, for the shell's profile chip (the session's user was loaded in `onRequest`: no query here).
    // A page that names its viewer must never be stored by a shared cache; a header the route already set stays.
    const user = await request.getUser();
    if (user && !this.hasHeader('cache-control')) this.header('cache-control', 'private, no-store');
    return this.view(template, {
      lang: request.lang,
      t: request.t,
      path,
      languages: LANGUAGES.map((code) => ({
        code,
        name: LANGUAGE_NAMES[code],
        current: code === request.lang,
      })),
      riotNotice: RIOT_NOTICE,
      sourceUrl,
      // Only the stylesheets this template draws with (NFR-PERF-3).
      styles: stylesFor(template),
      ...data,
      // Last, so no route can name someone other than the session's user.
      viewer: user ? { name: user.displayName } : null,
    });
  });

  // The rate limit answers (429) in the app's design: the error page, or a notice for the lineup's status region on
  // htmx requests. Clients that do not ask for HTML keep Fastify's JSON body. `retry-after` was set by the plugin.
  const fragments = createEta();
  async function rateLimited(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
    const retry = Number(reply.getHeader('retry-after'));
    const seconds = Number.isFinite(retry) && retry >= 1 ? Math.ceil(retry) : 1;
    const text = request.t('rateLimit.text').replace('{seconds}', String(seconds));
    reply.code(429).header('cache-control', 'no-store');
    if (request.headers['hx-request'] === 'true') {
      return reply
        .header('hx-reswap', 'none')
        .header('vary', 'HX-Request')
        .type('text/html; charset=utf-8')
        .send(fragments.render('rate-limit-fragment', { t: request.t, text }));
    }
    if ((request.headers.accept ?? '').includes('text/html')) {
      return reply.page('error.eta', {
        title: request.t('rateLimit.documentTitle'),
        heading: request.t('rateLimit.heading'),
        code: 429,
        tagKey: 'rateLimit.tag',
        text,
      });
    }
    return reply.send({ statusCode: 429, error: STATUS_CODES[429] ?? 'Too Many Requests', message: error.message });
  }

  // Unexpected errors (status 5xx or none) answer a generic page or JSON: internal messages, such as database errors,
  // never reach the client. They are logged with name, code, message and stack only (postgres.js errors also carry
  // the query parameters, which are left out). Client errors (4xx: CSRF, rate limits, bad requests) are passed on to
  // Fastify's default handler unchanged.
  app.setErrorHandler(async function errorHandler(error: FastifyError, request, reply) {
    const status = typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
    if (status === 429) return rateLimited(error, request, reply);
    if (status < 500) throw error;
    request.log.error(
      { err: { type: error.name, code: error.code, message: error.message, stack: error.stack } },
      'request failed with an unexpected error',
    );
    reply.code(status).header('cache-control', 'no-store');
    const accept = request.headers.accept ?? '';
    if (accept.includes('text/html') || request.headers['hx-request'] === 'true') {
      return reply.page('error.eta', { title: request.t('error.documentTitle'), heading: request.t('error.heading') });
    }
    const name = STATUS_CODES[status] ?? 'Internal Server Error';
    return reply.type('application/json; charset=utf-8').send({ statusCode: status, error: name, message: name });
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.register(authPlugin, { ...options.auth, rateLimits: options.auth.rateLimits ?? rateLimits });

  // Alpha pages (S5) need the database; pagesPlugin also owns the app-wide 404 handler.
  if (options.auth.db) {
    app.register(pagesPlugin, {
      sourceUrl: options.sourceUrl,
      identityHashSecret: options.auth.config.identityHashSecret,
      publicBaseUrl: options.auth.config.publicBaseUrl,
      ...options.pages,
      db: options.auth.db,
    });
    // S3: the signed-in user's data as a JSON download (own limit: `dataExport`).
    app.register(accountExportRoutes, {
      db: options.auth.db,
      now: options.pages?.now,
      rateLimits: options.auth.rateLimits ?? rateLimits,
    });
  }

  // S2: the privacy policy is public and needs neither a session nor the database.
  app.get('/privacy', async (request, reply) =>
    reply.page('privacy.eta', {
      title: request.t('privacy.documentTitle'),
      heading: request.t('privacy.heading'),
      contactEmail: options.auth.config.privacyContactEmail ?? '',
      sessionDays: SESSION_MAX_AGE_SECONDS / 86_400,
    }),
  );

  // The hero's example cards (E7). Loaded like the collection's art: once at startup, a missing manifest means no art.
  const heroDb = options.auth.db;
  const heroAssets: HeroAssets | null = heroDb
    ? {
        manifest: loadChampionManifest(options.pages?.championsDir ?? DEFAULT_CHAMPIONS_DIR),
        portraits: loadPortraits(options.pages?.portraitsDir ?? DEFAULT_PORTRAITS_DIR, options.pages?.portraits ?? portraitConfig(process.env)),
        logos: loadTeamLogos(options.pages?.logosDir ?? DEFAULT_TEAM_LOGOS_DIR, options.pages?.logos ?? teamLogoConfig(process.env)),
      }
    : null;
  const heroCache = new Map<Language, { at: number; cards: CardView[] }>();

  /** The landing never fails because of its decoration: any error falls back to the role cards. */
  async function heroCards(request: FastifyRequest): Promise<CardView[]> {
    const cached = heroCache.get(request.lang);
    if (cached && Date.now() - cached.at < HERO_TTL_MS) return cached.cards;
    let cards: CardView[] | null = null;
    if (heroDb && heroAssets) {
      try {
        cards = await rosterCards(heroDb, request.t, heroAssets);
      } catch (error) {
        request.log.warn({ err: { type: error instanceof Error ? error.name : 'Error' } }, 'hero cards could not be loaded');
      }
    }
    const shown = cards ?? roleCards(request.t);
    // Only real cards are kept: an empty roster is read again on the next visit.
    if (cards) heroCache.set(request.lang, { at: Date.now(), cards });
    return shown;
  }

  app.get('/', async (request, reply) => {
    const user = await request.getUser();
    return reply.page('home.eta', {
      title: request.t('home.documentTitle'),
      heading: request.t('home.heading'),
      subheading: request.t('home.headingAccent'),
      heroCards: await heroCards(request),
      user,
      csrfToken: user ? reply.csrfToken() : '',
      inviteRequired: app.inviteRequired,
      providers: PROVIDERS.map((id) => ({
        id,
        enabled: app.enabledProviders.includes(id),
        labelKey: id === 'discord' ? 'home.signInDiscord' : 'home.signInGoogle',
      })),
    });
  });

  return app;
}
