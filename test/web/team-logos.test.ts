/**
 * ADR 0014: the view models of coach cards and team names carry `teamLogo` when the team has a logo, it is not withheld
 * and logos are switched on; otherwise null, and the acronym emblem stays. The templates do not draw it yet, so the
 * tests read the data the views receive. No network: the logos folder is a temporary one.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { addCardCopies } from '../../src/collection/index.ts';
import { parseTeamLogoManifest } from '../../src/assets/team-logos.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { signIn, startApp } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');
const clock: Clock = { now: WEEK2_OPEN };
const ALPHA = '4444444444444444.png';
const BRAVO = '5555555555555555.webp';

let testDb: TestDb;
let seed: Seed;
let root: string;
let logosDir: string;
const apps: FastifyInstance[] = [];
let counter = 0;

const enabled = { enabled: true, withhold: new Set<string>() };

interface Rendered {
  page: string;
  data: unknown;
}

/** An app that records what every view receives. */
async function app(options: Parameters<typeof startApp>[2]) {
  const rendered: Rendered[] = [];
  const server = await startApp(testDb.sql, clock, options, {}, (instance) => {
    instance.addHook('onRequest', async (_request, reply) => {
      const view = reply.view;
      reply.view = function record(this: typeof reply, page: string, data?: object) {
        rendered.push({ page, data });
        return view.call(this, page, data);
      } as typeof reply.view;
    });
  });
  apps.push(server);
  return { server, rendered };
}

interface Named {
  name: string;
  team?: string;
  coach?: boolean;
  emblem?: string;
  teamLogo?: { url: string; width: number; height: number; alt: string } | null;
}

/** Every object with a `name` and a `teamLogo` key anywhere in the view data. */
function withLogoKey(data: unknown, found: Named[] = []): Named[] {
  if (Array.isArray(data)) for (const item of data) withLogoKey(item, found);
  else if (typeof data === 'object' && data !== null) {
    if ('teamLogo' in data && 'name' in data) found.push(data as Named);
    for (const value of Object.values(data)) withLogoKey(value, found);
  }
  return found;
}

async function member(server: FastifyInstance): Promise<{ browser: Browser; userId: number }> {
  const name = `logo-user-${counter++}`;
  const browser = await signIn(server, name);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name}`;
  await addCardCopies(testDb.sql, { userId: row!.id, competitionSlug: 'lec' }, [
    { card: { kind: 'coach', teamId: seed.team.Alpha }, tier: 'blue' },
    { card: { kind: 'coach', teamId: seed.team.Charlie }, tier: 'blue' },
  ]);
  const saved = await browser.post('/c/lec/lineup', {
    tournamentId: String(seed.week2.tournamentId),
    weekLabel: seed.week2.weekLabel,
    Top: String(seed.player('Charlie', 'Top')),
    Jungle: '',
    Mid: String(seed.player('Bravo', 'Mid')),
    Bot: '',
    Support: '',
    coach: String(seed.team.Alpha),
  });
  assert.equal(saved.statusCode, 200, saved.body);
  return { browser, userId: row!.id };
}

const weekPath = () => `/c/lec/weeks/${seed.week2.tournamentId}/${encodeURIComponent(seed.week2.weekLabel)}`;

/** The objects with `teamLogo` of the view rendered for `url`. */
async function viewModels(target: { server: FastifyInstance; rendered: Rendered[] }, browser: Browser, url: string): Promise<Named[]> {
  target.rendered.length = 0;
  const res = await browser.get(url);
  assert.equal(res.statusCode, 200, url);
  return target.rendered.flatMap((view) => withLogoKey(view.data));
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  root = await mkdtemp(join(tmpdir(), 'team-logos-web-'));
  logosDir = join(root, 'teams');
  await mkdir(logosDir);
  for (const file of [ALPHA, BRAVO]) await writeFile(join(logosDir, file), 'x');
  await writeFile(
    join(logosDir, 'manifest.json'),
    JSON.stringify({
      teams: {
        Alpha: { file: ALPHA, width: 256, height: 256, source: 'Alphalogo square.png' },
        Bravo: { file: BRAVO, width: 256, height: 240, source: 'Bravologo square.png' },
        Delta: { file: '6666666666666666.png', width: 256, height: 256, source: 'missing on disk' },
      },
    }),
  );
});

after(async () => {
  for (const server of apps) await server.close();
  await rm(root, { recursive: true, force: true });
  await testDb?.cleanup();
});

const alphaLogo = { url: `/teams/${ALPHA}`, width: 256, height: 256, alt: 'Alpha' };

describe('team logos in the view models', () => {
  test('lineup picker: coach cards and player cards carry their team logo, teams without one carry null and keep the emblem', async () => {
    const target = await app({ logosDir, logos: enabled });
    const { browser } = await member(target.server);
    const cards = await viewModels(target, browser, '/c/lec/lineup');
    const coaches = cards.filter((card) => card.coach);
    assert.deepEqual(coaches.find((card) => card.name === 'Alpha')?.teamLogo, alphaLogo);
    assert.equal(coaches.find((card) => card.name === 'Charlie')?.teamLogo, null);
    assert.equal(coaches.find((card) => card.name === 'Delta')?.teamLogo, null, 'a manifest entry without its file');
    assert.equal(coaches.find((card) => card.name === 'Charlie')?.emblem, 'C', 'the acronym emblem stays');
    const mid = cards.find((card) => card.team === 'Bravo');
    assert.deepEqual(mid?.teamLogo, { url: `/teams/${BRAVO}`, width: 256, height: 240, alt: 'Bravo' });
  });

  test('collection and tier-up cards carry the logo of their team', async () => {
    const target = await app({ logosDir, logos: enabled });
    const { browser } = await member(target.server);
    const cards = await viewModels(target, browser, '/c/lec/cards?show=coaches');
    assert.deepEqual(cards.find((card) => card.coach && card.name === 'Alpha')?.teamLogo, alphaLogo);
    assert.equal(cards.find((card) => card.coach && card.name === 'Charlie')?.teamLogo, null);
  });

  test('results rows: the coach row and the player rows carry the team logo', async () => {
    const target = await app({ logosDir, logos: enabled });
    const { browser } = await member(target.server);
    const rows = await viewModels(target, browser, weekPath());
    assert.deepEqual(rows.find((row) => row.name === 'Alpha')?.teamLogo, alphaLogo);
    assert.equal(rows.find((row) => row.name === 'Bravo Mid')?.teamLogo?.alt, 'Bravo');
    assert.equal(rows.find((row) => row.name === 'Charlie Top')?.teamLogo, null);
  });

  test('a withheld team and the kill switch give null; so does a missing manifest', async () => {
    for (const [options, expected] of [
      [{ logosDir, logos: { enabled: true, withhold: new Set(['Alpha']) } }, { Alpha: null, Bravo: `/teams/${BRAVO}` }],
      [{ logosDir, logos: { enabled: false, withhold: new Set<string>() } }, { Alpha: null, Bravo: null }],
      [{ logosDir: join(root, 'absent'), logos: enabled }, { Alpha: null, Bravo: null }],
    ] as const) {
      const target = await app(options);
      const { browser } = await member(target.server);
      const coaches = (await viewModels(target, browser, '/c/lec/lineup')).filter((card) => card.coach);
      for (const [name, url] of Object.entries(expected)) {
        const card = coaches.find((coach) => coach.name === name);
        assert.ok(card, name);
        assert.equal(card.teamLogo?.url ?? null, url, name);
      }
    }
  });

  test('without options TEAM_LOGOS and TEAM_LOGO_WITHHOLD come from the environment', async () => {
    const previous = { off: process.env['TEAM_LOGOS'], withhold: process.env['TEAM_LOGO_WITHHOLD'] };
    try {
      for (const [env, expected] of [
        [{ TEAM_LOGOS: 'off' }, [null, null]],
        [{ TEAM_LOGO_WITHHOLD: 'Bravo' }, [`/teams/${ALPHA}`, null]],
      ] as const) {
        delete process.env['TEAM_LOGOS'];
        delete process.env['TEAM_LOGO_WITHHOLD'];
        Object.assign(process.env, env);
        const target = await app({ logosDir });
        const { browser } = await member(target.server);
        const coaches = (await viewModels(target, browser, '/c/lec/lineup')).filter((card) => card.coach);
        assert.deepEqual(['Alpha', 'Bravo'].map((name) => coaches.find((card) => card.name === name)?.teamLogo?.url ?? null), expected);
      }
    } finally {
      for (const [name, value] of [['TEAM_LOGOS', previous.off], ['TEAM_LOGO_WITHHOLD', previous.withhold]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});

describe('credit, removal requests and static files', () => {
  test('the footer credits the logos in English and Spanish', async () => {
    const { server } = await app({ logosDir, logos: enabled });
    assert.equal(en['footer.logoCredit'], 'Team logos via Leaguepedia; trademarks of their owners.');
    assert.notEqual(es['footer.logoCredit'], en['footer.logoCredit']);
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const res = await server.inject({ method: 'GET', url: `/about?lang=${lang}` });
      const footer = /<footer[\s\S]*<\/footer>/.exec(res.body)?.[0] ?? '';
      assert.ok(footer.includes(catalog['footer.logoCredit']), lang);
    }
  });

  test('with the logos switched off the footer does not credit them', async () => {
    const { server } = await app({ logosDir, logos: { enabled: false, withhold: new Set() } });
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const res = await server.inject({ method: 'GET', url: `/about?lang=${lang}` });
      const footer = /<footer[\s\S]*<\/footer>/.exec(res.body)?.[0] ?? '';
      assert.ok(footer.includes('Leaguepedia'), `${lang}: the data credit stays`);
      assert.ok(!footer.includes(catalog['footer.logoCredit']), lang);
    }
  });

  test('the privacy policy tells clubs how to ask for their logo to be removed', async () => {
    const { server } = await app({ logosDir, logos: enabled });
    assert.match(en['privacy.portraits'], /clubs/i);
    assert.match(en['privacy.portraits'], /logo/i);
    assert.match(es['privacy.portraits'], /clubes/i);
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const res = await server.inject({ method: 'GET', url: `/privacy?lang=${lang}` });
      assert.ok(res.body.includes(catalog['privacy.portraits']), lang);
    }
  });

  test('/teams/* is immutable for a year (content-hashed names)', async (t) => {
    const manifestPath = new URL('../../public/teams/manifest.json', import.meta.url);
    const first = existsSync(manifestPath) ? [...parseTeamLogoManifest(JSON.parse(readFileSync(manifestPath, 'utf8'))).values()][0] : undefined;
    if (first === undefined) {
      t.skip('public/teams is a build artifact and is not present');
      return;
    }
    const { server } = await app({ logosDir, logos: enabled });
    const res = await server.inject({ method: 'GET', url: `/teams/${first.file}` });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['cache-control'], 'public, max-age=31536000, immutable');
  });
});
