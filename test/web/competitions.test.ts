/**
 * Competition cards (odd/tasks/visual-a.md, S6): an original emblem per competition (never an official logo), the
 * current or next split with its dates, team and participant counts, the viewer's status and the next lock.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { upsertMatches, upsertTeams, upsertTournament } from '../../src/esports/repository.ts';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { formatDateRange } from '../../src/web/pages/format.ts';
import { loadCompetitionSummaries } from '../../src/web/pages/queries.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { readStyles } from './helpers.ts';
import { signIn, startApp, textOf } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

/** Before the Winter split starts: it is the next split. */
const BEFORE_SPLIT = new Date('2027-01-10T12:00:00Z');
/** During the Winter split (week 2 is open). */
const DURING_SPLIT = new Date('2027-01-19T12:00:00Z');
/** The regular split is over and its playoffs, a separate tournament, are being played. */
const DURING_PLAYOFFS = new Date('2027-03-01T12:00:00Z');
/** Every dated tournament is over; only an undated one is left. */
const AFTER_EVERYTHING = new Date('2027-04-01T12:00:00Z');

const say = (key: MessageKey, catalog: Record<MessageKey, string> = en) => catalog[key];

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: DURING_SPLIT };
let counter = 0;

async function user(join: readonly string[] = []): Promise<{ browser: Browser; name: string }> {
  const name = `fan-${counter++}`;
  const browser = await signIn(app, name);
  for (const slug of join) assert.equal((await browser.post(`/competitions/${slug}/join`, {})).statusCode, 303);
  return { browser, name };
}

/** The card of one competition: its accent key (from the class) and its inner HTML. A disabled card has no
 *  join/open action, so it is found by its heading (`name`) instead. */
function card(html: string, slug: string, name?: string): { accent: string; html: string; text: string } {
  for (const m of html.matchAll(/<li class="panel competition competition-([a-z]+)(?: [a-z-]+)?">([\s\S]*?)<\/li>/g)) {
    const inner = m[2] ?? '';
    if (
      inner.includes(`href="/c/${slug}/lineup"`) ||
      inner.includes(`action="/competitions/${slug}/join"`) ||
      (name !== undefined && inner.includes(`<h2>${name}</h2>`))
    ) {
      return { accent: m[1] ?? '', html: inner, text: textOf(inner) };
    }
  }
  return assert.fail(`no card for ${slug}`);
}

/** The value of one figure of the card (`<dt>label</dt><dd>value</dd>`), or null when the card does not show it. */
const figure = (cardHtml: string, label: string): string | null =>
  new RegExp(`<dt>${label}</dt>\\s*<dd>([^<]*)</dd>`).exec(cardHtml)?.[1] ?? null;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  // The seeded split gets its dates; its playoffs are a separate, later tournament; the next split has no dates yet.
  await upsertTournament(testDb.sql, {
    competitionSlug: 'lec', overviewPage: 'LEC/2027 Season/Winter Season', name: 'LEC 2027 Winter', season: 2027,
    startDate: '2027-01-15', endDate: '2027-02-21',
  });
  await upsertTournament(testDb.sql, {
    competitionSlug: 'lec', overviewPage: 'LEC/2027 Season/Winter Playoffs', name: 'LEC 2027 Winter Playoffs', season: 2027,
    startDate: '2027-02-27', endDate: '2027-03-14',
  });
  await upsertTournament(testDb.sql, {
    competitionSlug: 'lec', overviewPage: 'LEC/2027 Season/Spring Season', name: 'LEC 2027 Spring', season: 2027,
    startDate: null, endDate: null,
  });
  // A competition this stylesheet knows nothing about.
  await testDb.sql`insert into competitions (slug, name, leaguepedia_league) values ('nova', 'Nova Cup', 'Nova Cup League')`;
  // Logos off (ADR 0015 kill switch): these cards pin our own emblem, the fallback; landing-aaa.test.ts covers the logos.
  app = await startApp(testDb.sql, clock, { competitionLogos: { enabled: false, withhold: new Set<string>() } });
});

after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

describe('competition cards (S6)', () => {
  test('the emblem is original and decorative: the acronym as text in a shape, no image and no outside request', async () => {
    clock.now = DURING_SPLIT;
    const { browser } = await user(['lec']);
    const res = await browser.get('/competitions');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    for (const [slug, acronym, name] of [['lec', 'LEC', 'LEC'], ['lgc', 'LGC', 'LGC Rising'], ['nova', 'NOVA', 'Nova Cup']] as const) {
      const { html } = card(res.body, slug, name);
      assert.match(html, new RegExp(`<span class="emblem" aria-hidden="true"><span>${acronym}</span></span>`), `${slug}: emblem`);
      assert.match(html, new RegExp(`<h2>${name}</h2>`), `${slug}: the name stays real text`);
    }
    assert.doesNotMatch(res.body, /<img\b/, 'no image anywhere on the page');
    assert.doesNotMatch(res.body, /\sstyle\s*=|<style\b/i);
    // The cards name competitions by their acronym only; the legal notice in the footer is the one place for the rest.
    const cards = /<ul class="competitions">([\s\S]*?)<\/ul>/.exec(res.body)?.[1] ?? assert.fail('no card list');
    assert.doesNotMatch(cards, /League of Legends|Riot|Championship|Liga Espa/i, 'no trademark or official league name on a card');
    const requested = [...res.body.matchAll(/<(?:script|link|img|use)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? '');
    for (const url of requested) assert.match(url, /^(\/(css|js|vendor|icons)\/|\/manifest\.webmanifest$|#)/, `same-origin asset or sprite reference: ${url}`);
  });

  test('each competition has its own accent keyed by slug, with a neutral fallback, all from our palette', async () => {
    clock.now = DURING_SPLIT;
    const { browser } = await user();
    const html = (await browser.get('/competitions')).body;
    assert.equal(card(html, 'lec').accent, 'lec');
    assert.equal(card(html, 'lgc', 'LGC Rising').accent, 'other', 'lgc has no stylesheet accent yet: the neutral fallback');
    assert.equal(card(html, 'nova').accent, 'other', 'an unknown slug never becomes a class name');

    const css = await readStyles();
    const accent = (key: string) =>
      new RegExp(`\\.competition-${key}\\s*\\{[^}]*--accent:\\s*var\\((--[a-z-]+)\\)`).exec(css)?.[1] ?? assert.fail(`no accent for ${key}`);
    const accents = [accent('lec'), accent('les'), accent('other')];
    assert.equal(new Set(accents).size, 3, `three different accents: ${accents.join(', ')}`);
    // Hue belongs to the cards and coral to the lock (ADR 0011): an emblem uses neither, and no color of its own.
    for (const token of accents) assert.match(token, /^--(chalk|muted|line-strong)$/, token);
    const rules = [...css.matchAll(/\.(?:emblem|competition)[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '').join('\n');
    assert.doesNotMatch(rules, /#[0-9a-f]{3,8}\b|rgb|hsl|url\(/i, 'emblem and card rules only use tokens');
    assert.doesNotMatch(rules, /--tier-|--signal\b/);
  });

  test('shows the split with its dates, the teams, the participants (a count, no names), the status and the next lock', async () => {
    clock.now = DURING_SPLIT;
    const joined = await user(['lec']);
    const other = await user(['lec']);
    const outsider = await user();
    joined.browser.cookies.set('fc_tz', 'Europe/Madrid');

    const mine = card((await joined.browser.get('/competitions?lang=en')).body, 'lec');
    assert.match(mine.html, /<p class="competition-split">2027 Winter<\/p>/, 'the published name without the repeated competition name');
    assert.match(mine.html, /<time datetime="2027-01-15">15 Jan<\/time>/);
    assert.match(mine.html, /<time datetime="2027-02-21">21 Feb 2027<\/time>/);
    assert.ok(mine.text.includes('15 Jan – 21 Feb 2027'), mine.text);
    assert.equal(figure(mine.html, say('competitions.teams')), '4');
    const [{ n }] = await testDb.sql<{ n: number }[]>`
      select count(*)::int as n from competition_members m join competitions c on c.id = m.competition_id where c.slug = 'lec'`;
    assert.ok(n >= 2);
    assert.equal(figure(mine.html, say('competitions.participants')), String(n));
    assert.ok(!mine.text.includes(other.name), 'participants are a number, never names');
    assert.ok(mine.text.includes(say('competitions.joined')) && !mine.text.includes(say('competitions.notJoined')));
    assert.match(mine.html, /<p class="tag">\s*<svg[^>]*aria-hidden="true"[^>]*><use href="#n-ok">/, 'joined is text with an icon');
    assert.ok(mine.text.includes('Next lineup lock: Sun 24 Jan, 17:00 CET'), mine.text);
    assert.match(mine.html, /<a class="button button-primary" href="\/c\/lec\/lineup">Open LEC<\/a>/);

    const theirs = card((await outsider.browser.get('/competitions?lang=en')).body, 'lec');
    assert.ok(theirs.text.includes(say('competitions.notJoined')) && !theirs.text.includes(say('competitions.joined')));
    assert.match(theirs.html, /<form method="post" action="\/competitions\/lec\/join">/);
    assert.equal(figure(theirs.html, say('competitions.participants')), String(n), 'the same count for everyone');

    const spanish = card((await joined.browser.get('/competitions?lang=es')).body, 'lec');
    assert.ok(spanish.text.includes('15 ene – 21 feb 2027'), spanish.text);
    assert.equal(figure(spanish.html, es['competitions.teams']), '4');
    assert.ok(spanish.text.includes(es['competitions.joined']));
    assert.match(spanish.html, /<p class="competition-split">2027 Winter<\/p>/, 'names are not translated');
  });

  test('a competition without a tournament keeps its card: emblem, participants, status and the no-week text', async () => {
    clock.now = DURING_SPLIT;
    const { browser } = await user(['lec']);
    for (const slug of ['nova']) {
      const { html, text } = card((await browser.get('/competitions?lang=en')).body, slug);
      assert.doesNotMatch(html, /competition-split|<time\b/, `${slug}: no split and no dates`);
      assert.equal(figure(html, say('competitions.teams')), null, `${slug}: no team count without a tournament`);
      assert.equal(figure(html, say('competitions.participants')), '0');
      assert.ok(text.includes(say('competitions.noWeek')), text);
      assert.ok(text.includes(say('competitions.notJoined')));
      assert.match(html, new RegExp(`<form method="post" action="/competitions/${slug}/join">`));
    }
  });

  test('the split is the current or next dated tournament: the regular split first, its playoffs once it is over', async () => {
    const { browser } = await user(['lec']);
    const lec = async (now: Date) => {
      clock.now = now;
      return card((await browser.get('/competitions?lang=en')).body, 'lec');
    };
    const next = await lec(BEFORE_SPLIT);
    assert.match(next.html, /<p class="competition-split">2027 Winter<\/p>/, 'not started yet: the next split');
    assert.equal(figure(next.html, say('competitions.teams')), '4');

    const playoffs = await lec(DURING_PLAYOFFS);
    assert.match(playoffs.html, /<p class="competition-split">2027 Winter Playoffs<\/p>/);
    assert.ok(playoffs.text.includes('27 Feb – 14 Mar 2027'), playoffs.text);
    assert.equal(figure(playoffs.html, say('competitions.teams')), null, 'its teams are not known yet: no figure, never a zero');
    assert.ok(playoffs.text.includes(say('competitions.noWeek')));

    const over = await lec(AFTER_EVERYTHING);
    assert.doesNotMatch(over.html, /competition-split|<time\b/, 'a tournament without dates is never guessed to be next');
    assert.equal(figure(over.html, say('competitions.participants')) !== null, true);
    assert.ok(over.text.includes(say('competitions.noWeek')));
    clock.now = DURING_SPLIT;
  });

  test('two competitions with data: each card shows its own split, teams from the schedule and participants', async () => {
    clock.now = DURING_SPLIT;
    // A second active competition (LGC Rising is disabled now): its own row, joined by this user.
    await testDb.sql`insert into competitions (slug, name, leaguepedia_league) values ('orbit', 'Orbit Cup', 'Orbit Cup League')`;
    const tournamentId = await upsertTournament(testDb.sql, {
      competitionSlug: 'orbit', overviewPage: 'Orbit Cup/2027 Season/Spring Split', name: 'Orbit 2027 Spring', season: 2027,
      startDate: '2027-02-01', endDate: '2027-03-20',
    });
    // No roster published yet: the teams come from the schedule.
    const teams = await upsertTeams(testDb.sql, ['Uno', 'Dos', 'Tres'].map((leaguepediaName) => ({ leaguepediaName, shortName: null, region: 'Spain' })));
    const lock = new Date('2027-02-01T17:00:00Z');
    await upsertMatches(testDb.sql, [
      { leaguepediaMatchId: 'orbit-1', tournamentId, team1Id: teams.get('Uno')!, team2Id: teams.get('Dos')!, team1Score: null, team2Score: null, winner: null, bestOf: 1, scheduledAt: lock, weekLabel: 'Week 1' },
      { leaguepediaMatchId: 'orbit-2', tournamentId, team1Id: teams.get('Tres')!, team2Id: null, team1Score: null, team2Score: null, winner: null, bestOf: 1, scheduledAt: new Date(lock.getTime() + 3_600_000), weekLabel: 'Week 1' },
    ]);
    const { browser } = await user(['orbit']);
    const html = (await browser.get('/competitions?lang=en')).body;

    const orbit = card(html, 'orbit');
    assert.match(orbit.html, /<p class="competition-split">Orbit 2027 Spring<\/p>/);
    assert.ok(orbit.text.includes('1 Feb – 20 Mar 2027'), orbit.text);
    assert.equal(figure(orbit.html, say('competitions.teams')), '3');
    assert.equal(figure(orbit.html, say('competitions.participants')), '1');
    assert.ok(orbit.text.includes(say('competitions.joined')));
    assert.ok(orbit.text.includes('Next lineup lock: Mon 1 Feb, 17:00 UTC'), orbit.text);

    const lec = card(html, 'lec');
    assert.match(lec.html, /<p class="competition-split">2027 Winter<\/p>/);
    assert.equal(figure(lec.html, say('competitions.teams')), '4');
    assert.ok(lec.text.includes(say('competitions.notJoined')));
  });
});

describe('competition summaries query (S6)', () => {
  test('one row per competition: participants, and the current or next dated tournament with its teams', async () => {
    const summaries = await loadCompetitionSummaries(testDb.sql, DURING_SPLIT);
    assert.deepEqual([...summaries.keys()].sort(), ['lec', 'les', 'lgc', 'nova', 'orbit']);
    const lec = summaries.get('lec');
    assert.deepEqual(lec?.split, { tournamentId: seed.tournamentId, name: 'LEC 2027 Winter', startDate: '2027-01-15', endDate: '2027-02-21', teams: 4 });
    assert.equal(typeof lec?.participants, 'number');
    assert.deepEqual(summaries.get('nova'), { participants: 0, split: null });

    // The last day of a tournament still belongs to it; the day after, the next one takes over.
    assert.equal((await loadCompetitionSummaries(testDb.sql, new Date('2027-02-21T23:00:00Z'))).get('lec')?.split?.name, 'LEC 2027 Winter');
    const playoffs = (await loadCompetitionSummaries(testDb.sql, new Date('2027-02-22T00:00:00Z'))).get('lec')?.split;
    assert.equal(playoffs?.name, 'LEC 2027 Winter Playoffs');
    assert.equal(playoffs?.teams, 0);
    assert.equal((await loadCompetitionSummaries(testDb.sql, AFTER_EVERYTHING)).get('lec')?.split, null);
  });
});

describe('date range (S6)', () => {
  test('formats a calendar range in the page language, without shifting the day by time zone', () => {
    assert.deepEqual(formatDateRange('2027-01-15', '2027-02-21', 'en'), { start: '15 Jan', end: '21 Feb 2027' });
    assert.deepEqual(formatDateRange('2027-01-15', '2027-02-21', 'es'), { start: '15 ene', end: '21 feb 2027' });
    assert.deepEqual(formatDateRange('2026-12-28', '2027-01-03', 'en'), { start: '28 Dec 2026', end: '3 Jan 2027' }, 'both years when they differ');
    assert.equal(formatDateRange('2027-01-15', null, 'en'), null, 'no range without both ends');
    assert.equal(formatDateRange(null, '2027-02-21', 'en'), null);
    assert.equal(formatDateRange('not-a-date', '2027-02-21', 'en'), null);
  });
});

describe('catalogs (S6)', () => {
  test('the new card strings exist in both languages', () => {
    for (const key of ['competitions.teams', 'competitions.participants', 'competitions.notJoined', 'competitions.disabled.rosters', 'competitions.disabled.season'] as const) {
      assert.ok(en[key].trim().length > 0 && es[key].trim().length > 0, key);
    }
  });
});
