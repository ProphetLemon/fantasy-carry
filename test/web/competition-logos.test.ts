/**
 * ADR 0015: the competitions page and the current-competition context carry `logo` when the competition has one, it is
 * not withheld and logos are switched on; otherwise null, and our typographic emblem stays. The templates are not
 * asserted: the tests read the data the views receive. No network: the logos folder is a temporary one.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { parseCompetitionLogoManifest } from '../../src/assets/competition-logos.ts';
import { readStyles } from './helpers.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import { signIn, startApp } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const clock: Clock = { now: new Date('2027-01-19T12:00:00Z') };
const LEC = '7777777777777777.png';
const enabled = { enabled: true, withhold: new Set<string>() };
const lecLogo = { url: `/competitions/${LEC}`, width: 384, height: 165, alt: 'LEC' };

let testDb: TestDb;
let root: string;
let competitionLogosDir: string;
const apps: FastifyInstance[] = [];
let counter = 0;

type Data = Record<string, unknown>;

/** An app that records what every view receives (page data over `reply.locals`, as @fastify/view merges them). */
async function app(options: Parameters<typeof startApp>[2]) {
  const rendered: Data[] = [];
  const server = await startApp(testDb.sql, clock, options, {}, (instance) => {
    instance.addHook('onRequest', async (_request, reply) => {
      const view = reply.view;
      reply.view = function record(this: typeof reply, page: string, data?: object) {
        rendered.push({ ...(this as { locals?: Data }).locals, ...(data as Data) });
        return view.call(this, page, data);
      } as typeof reply.view;
    });
  });
  apps.push(server);
  return { server, rendered };
}

async function viewData(target: { rendered: Data[] }, browser: Browser, url: string): Promise<Data> {
  target.rendered.length = 0;
  const res = await browser.get(url);
  assert.equal(res.statusCode, 200, url);
  return target.rendered.at(-1)!;
}

async function member(server: FastifyInstance): Promise<Browser> {
  const browser = await signIn(server, `competition-logo-user-${counter++}`);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  return browser;
}

/** `logo` of each row of the competitions page, by slug. */
async function listed(target: { server: FastifyInstance; rendered: Data[] }): Promise<Record<string, unknown>> {
  const data = await viewData(target, await member(target.server), '/competitions');
  return Object.fromEntries((data['competitions'] as { slug: string; logo: unknown }[]).map((row) => [row.slug, row.logo]));
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  await seedLec(testDb.sql);
  root = await mkdtemp(join(tmpdir(), 'competition-logos-web-'));
  competitionLogosDir = join(root, 'competitions');
  await mkdir(competitionLogosDir);
  await writeFile(join(competitionLogosDir, LEC), 'x');
  await writeFile(
    join(competitionLogosDir, 'manifest.json'),
    JSON.stringify({
      competitions: {
        lec: { file: LEC, width: 384, height: 165, source: 'LEC 2023.png' },
        lgc: { file: '8888888888888888.png', width: 384, height: 99, source: 'missing on disk' },
      },
    }),
  );
});

after(async () => {
  for (const server of apps) await server.close();
  await rm(root, { recursive: true, force: true });
  await testDb?.cleanup();
});

describe('competition logos in the view models', () => {
  test('competitions page: a competition with a logo carries it, one whose file is missing carries null and its emblem', async () => {
    const target = await app({ competitionLogosDir, competitionLogos: enabled });
    assert.deepEqual(await listed(target), { lec: lecLogo, les: null, lgc: null });
    const data = target.rendered.at(-1)!;
    assert.deepEqual((data['competitions'] as { acronym: string }[]).map((row) => row.acronym), ['LEC', 'LES', 'LGC']);
    assert.equal(data['competitionLogosOn'], true);
  });

  test('every competition page carries the current competition for the layout; other pages carry none', async () => {
    const target = await app({ competitionLogosDir, competitionLogos: enabled });
    const browser = await member(target.server);
    for (const url of ['/c/lec/lineup', '/c/lec/ranking', '/c/lec/cards', '/c/lec/packs', '/c/lec/leagues']) {
      const data = await viewData(target, browser, url);
      assert.deepEqual(data['currentCompetition'], { slug: 'lec', name: 'LEC', logo: lecLogo }, url);
    }
    assert.equal((await viewData(target, browser, '/competitions'))['currentCompetition'], undefined);
    assert.equal((await viewData(target, browser, '/about'))['competitionLogosOn'], true);
  });

  test('withheld, switched off or without a manifest: null, and the credit flag is off when nothing can be shown', async () => {
    for (const options of [
      { competitionLogosDir, competitionLogos: { enabled: true, withhold: new Set(['lec']) } },
      { competitionLogosDir, competitionLogos: { enabled: false, withhold: new Set<string>() } },
      { competitionLogosDir: join(root, 'absent'), competitionLogos: enabled },
    ]) {
      const target = await app(options);
      assert.deepEqual(await listed(target), { lec: null, les: null, lgc: null });
      assert.equal(target.rendered.at(-1)!['competitionLogosOn'], false);
    }
  });

  test('without options COMPETITION_LOGOS and COMPETITION_LOGO_WITHHOLD come from the environment', async () => {
    const names = ['COMPETITION_LOGOS', 'COMPETITION_LOGO_WITHHOLD'] as const;
    const previous = names.map((name) => process.env[name]);
    try {
      for (const [env, expected] of [
        [{}, lecLogo],
        [{ COMPETITION_LOGOS: 'off' }, null],
        [{ COMPETITION_LOGO_WITHHOLD: 'LEC' }, null],
      ] as const) {
        for (const name of names) delete process.env[name];
        Object.assign(process.env, env);
        assert.deepEqual((await listed(await app({ competitionLogosDir })))['lec'], expected);
      }
    } finally {
      names.forEach((name, index) => {
        if (previous[index] === undefined) delete process.env[name];
        else process.env[name] = previous[index];
      });
    }
  });
});

describe('the plate fits every logo', () => {
  test('the plate image is capped at an absolute height: a percentage does not resolve in the grid and a tall logo overflows', async () => {
    // LGC Rising's logo is 384x403; with `max-height: 100%` it overflowed the card by 49 px (measured 2026-12-11).
    const css = (await readStyles(['/css/pages.css'])).replace(/\/\*[\s\S]*?\*\//g, '');
    const plate = /\n\.competition-plate img \{([^}]*)\}/.exec(css)?.[1] ?? assert.fail('no plate image rule');
    assert.match(plate, /max-height: 3\.8rem/);
    assert.match(plate, /max-width: 100%/);
    assert.match(plate, /object-fit: contain/);
    assert.doesNotMatch(plate, /max-height: 100%/);
  });
});

describe('credit, removal requests and static files', () => {
  test('the credit exists in English and Spanish', () => {
    assert.equal(en['footer.competitionLogoCredit'], 'Competition logos via Leaguepedia; trademarks of their owners.');
    assert.equal(es['footer.competitionLogoCredit'], 'Logos de competiciones vía Leaguepedia; marcas de sus propietarios.');
  });

  test('the privacy policy covers removal requests for competition logos', () => {
    assert.match(en['privacy.portraits'], /competition organi[sz]ers/i);
    assert.match(es['privacy.portraits'], /organizadores de competiciones/i);
  });

  test('the competitions page keeps its route next to the logo folder', async () => {
    const target = await app({ competitionLogosDir, competitionLogos: enabled });
    const browser = await member(target.server);
    assert.equal((await browser.get('/competitions')).statusCode, 200);
    assert.equal((await browser.get('/competitions/')).statusCode, 404);
  });

  test('/competitions/<file> is immutable for a year (content-hashed names)', async (t) => {
    const manifestPath = new URL('../../public/competitions/manifest.json', import.meta.url);
    const first = existsSync(manifestPath) ? [...parseCompetitionLogoManifest(JSON.parse(readFileSync(manifestPath, 'utf8'))).values()][0] : undefined;
    if (first === undefined) {
      t.skip('public/competitions is a build artifact and is not present');
      return;
    }
    const { server } = await app({ competitionLogosDir, competitionLogos: enabled });
    const res = await server.inject({ method: 'GET', url: `/competitions/${first.file}` });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['cache-control'], 'public, max-age=31536000, immutable');
  });
});
