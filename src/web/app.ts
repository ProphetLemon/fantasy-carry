import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify';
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
import { createEta, VIEWS_DIR } from './view.ts';
import { authPlugin, RATE_LIMITS, rateLimitKey, SAFE_METHODS } from './auth/index.ts';
import { pagesPlugin, type PagesOptions } from './pages/index.ts';
import type { AuthOptions, RateLimits } from './auth/index.ts';
import { PROVIDERS } from '../accounts/index.ts';

/** Riot's "Legal Jibber Jabber", verbatim (docs/game-design.md §1). Never translated. */
export const RIOT_NOTICE =
  "Fantasy Carry isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";

const PUBLIC_DIR = new URL('../../public/', import.meta.url).pathname;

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
 * `state` in the URL, and they must never reach the logs.
 */
function requestLogFields(request: FastifyRequest) {
  return {
    method: request.method,
    url: request.url.split('?')[0],
    host: request.host,
    remoteAddress: request.ip,
  };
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
     * read `title`, `heading`, `t`, `lang` and the footer data from `it`.
     */
    page(template: string, data?: Partial<PageData>): Promise<FastifyReply>;
  }
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({ logger: loggerOptions(options.logger), trustProxy: options.trustProxy ?? false });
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
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
      },
    },
    referrerPolicy: { policy: 'same-origin' },
  });
  app.register(fastifyFormbody);
  app.register(fastifyStatic, { root: PUBLIC_DIR, maxAge: '1h' });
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
      ...data,
    });
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.register(authPlugin, { ...options.auth, rateLimits: options.auth.rateLimits ?? rateLimits });

  // Alpha pages (S5) need the database; pagesPlugin also owns the app-wide 404 handler.
  if (options.auth.db) {
    app.register(pagesPlugin, { sourceUrl: options.sourceUrl, ...options.pages, db: options.auth.db });
  }

  app.get('/', async (request, reply) => {
    const user = await request.getUser();
    return reply.page('home.eta', {
      title: request.t('home.documentTitle'),
      heading: request.t('home.heading'),
      user,
      csrfToken: user ? reply.csrfToken() : '',
      providers: PROVIDERS.map((id) => ({
        id,
        enabled: app.enabledProviders.includes(id),
        labelKey: id === 'discord' ? 'home.signInDiscord' : 'home.signInGoogle',
      })),
    });
  });

  return app;
}
