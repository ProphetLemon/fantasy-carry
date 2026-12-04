import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyServerOptions } from 'fastify';
import fastifyFormbody from '@fastify/formbody';
import fastifyHelmet from '@fastify/helmet';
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

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });
  const sourceUrl = options.sourceUrl ?? '';

  app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'img-src': ["'self'", 'data:'],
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

  app.get('/', async (request, reply) =>
    reply.page('home.eta', {
      title: request.t('home.documentTitle'),
      heading: request.t('home.heading'),
    }),
  );

  return app;
}
