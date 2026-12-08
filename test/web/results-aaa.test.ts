/**
 * Week results as a scoreboard (odd/tasks/aaa-visual.md, E8): the week total beside the rank and its change, the six
 * slots as plaques with their points and a proportional bar, no second total, and a rail of the weeks with their
 * state and score. Everything is read from the page a member receives.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { replaceGamePlayerStats, upsertGame } from '../../src/esports/repository.ts';
import { getLineupForWeek, saveLineup, scoreLineupForWeek } from '../../src/lineups/index.ts';
import type { LineupInput, WeekRef } from '../../src/lineups/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { FINAL_AFTER_MS } from '../../src/web/pages/index.ts';
import { formatInstant, formatPoints, formatRemaining } from '../../src/web/pages/format.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec, WEEK1_LOCK, WEEK2_LOCK, WEEK3_LOCK, WEEK4_LOCK } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { signIn, startApp, textOf } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

const HOUR = 3_600_000;
const BEFORE_WEEK1 = new Date(WEEK1_LOCK.getTime() - HOUR);
/** One hour into week 2: week 1 is final, week 2 is being played, weeks 3 and 4 have not locked. */
const WEEK2_LIVE = new Date(WEEK2_LOCK.getTime() + HOUR);
/** Week 2's last match is at lock + 2 h: from here on its points are final. Week 3 is still open. */
const WEEK2_FINAL = new Date(WEEK2_LOCK.getTime() + 2 * HOUR + FINAL_AFTER_MS + 1);

function say(key: MessageKey, vars: Record<string, string> = {}, catalog: Record<MessageKey, string> = en): string {
  return Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), catalog[key]);
}

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: BEFORE_WEEK1 };
const browsers: Record<string, Browser> = {};
const users: Record<string, number> = {};

const weekPath = (week: WeekRef) => `/c/lec/weeks/${week.tournamentId}/${encodeURIComponent(week.weekLabel)}`;

/** The page of a week as `name` sees it at `now` (the language is always asked for: `?lang=` is remembered). */
async function page(name: string, week: WeekRef, now: Date, query = '?lang=en'): Promise<string> {
  clock.now = now;
  const res = await browsers[name]!.get(`${weekPath(week)}${query}`);
  assert.equal(res.statusCode, 200, res.body);
  return res.body;
}

/** The week's score of `name`, straight from the scoring service. */
async function scoreOf(name: string, week: WeekRef, now: Date) {
  const lineup = await getLineupForWeek(testDb.sql, users[name]!, 'lec', week, now);
  assert.ok(lineup, `${name} has a lineup for ${week.weekLabel}`);
  return scoreLineupForWeek(testDb.sql, lineup.id);
}

const points = (value: number) => formatPoints(value, 'en');
const rootState = (html: string) => /<div class="wr wr-(\w+)">/.exec(html)?.[1];
const windowOf = (html: string, name: 'total' | 'rank') =>
  new RegExp(`<div class="wr-window wr-${name}[^"]*">([\\s\\S]*?)</div>`).exec(html)?.[1] ?? assert.fail(`no ${name} window`);

/** The rank window: the rank, how many are ranked, and the change against the previous week (null: none shown). */
function rankOf(html: string) {
  const box = windowOf(html, 'rank');
  const move = /<p class="wr-move (wr-up|wr-down|wr-same)">([\s\S]*?)<\/p>/.exec(box);
  return {
    rank: /<b class="wr-place[^"]*">(\d+)</.exec(box)?.[1] ?? null,
    /** The points-by-week sparkline: one dot per locked week, `true` for the week on screen; null without one. */
    form: /<svg class="wr-form"/.test(box) ? [...box.matchAll(/<circle( class="on")?/g)].map((m) => m[1] !== undefined) : null,
    text: textOf(box),
    move: move ? { dir: move[1], text: textOf(move[2] ?? '') } : null,
  };
}

/** The six plaques, in page order. */
function slotsOf(html: string) {
  return [...html.matchAll(/<li class="wr-slot([^"]*)">([\s\S]*?)<\/li>/g)].map(([, classes = '', inner = '']) => ({
    classes: classes.trim().split(/\s+/),
    role: /<span class="wr-role">[\s\S]*?<span class="visually-hidden">([^<]*)<\/span>/.exec(inner)?.[1],
    /** The shade of the points plate: the bar's length in tenths, rounded up (0: nothing scored). */
    step: Number(/\bwr-v(\d+)\b/.exec(classes)?.[1] ?? Number.NaN),
    mvp: /<span class="wr-mvp">([\s\S]*?)<\/span>/.exec(inner)?.[1] ?? null,
    name: /<b class="wr-name">([^<]*)<\/b>/.exec(inner)?.[1] ?? null,
    points: /<b class="wr-pts">([^<]*)<\/b>/.exec(inner)?.[1],
    bar: Number(/<svg class="wr-bar"[^>]*><rect width="(\d+)"/.exec(inner)?.[1] ?? Number.NaN),
    text: textOf(inner),
  }));
}

/** The rail of weeks, in page order. */
function railOf(html: string) {
  const rail = /<nav class="wr-rail" aria-label="([^"]*)">([\s\S]*?)<\/nav>/.exec(html) ?? assert.fail('no rail');
  const weeks = [...(rail[2] ?? '').matchAll(/<li class="wr-week wr-week-(\w+)">([\s\S]*?)<\/li>/g)].map(([, state, inner = '']) => ({
    state,
    name: /<span class="wr-week-name">([^<]*)<\/span>/.exec(inner)?.[1],
    href: /<a href="([^"]*)"/.exec(inner)?.[1],
    current: /<a [^>]*aria-current="page"/.test(inner),
    score: /<b class="wr-week-score">([^<]*)<\/b>/.exec(inner)?.[1] ?? null,
    lock: inner.includes('<use href="#lock">'),
    text: textOf(inner),
  }));
  return { label: rail[1], weeks };
}

before(async () => {
  testDb = await createTestDb({ migrate: true });
  const db = testDb.sql;
  seed = await seedLec(db);

  // Week 2: Bravo's mid has a huge game against Charlie (the seed only has stats for week 1).
  const [match] = await db<{ id: number }[]>`select id from matches where leaguepedia_match_id = 'w2b'`;
  const gameId = await upsertGame(db, {
    leaguepediaGameId: 'w2b-g1',
    matchId: match?.id ?? assert.fail('no match w2b'),
    gameNumber: 1,
    playedAt: WEEK2_LOCK,
    winnerSide: 1,
    durationSeconds: 1900,
    patch: '27.1',
    teams: [
      { side: 1, teamId: seed.team.Bravo, kills: 30, towers: 10, dragons: 4, barons: 2, riftHeralds: 1, inhibitors: 3, voidGrubs: 5 },
      { side: 2, teamId: seed.team.Charlie, kills: 5, towers: 2, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 1 },
    ],
  });
  await replaceGamePlayerStats(db, gameId, [
    {
      playerId: seed.player('Bravo', 'Mid'),
      teamId: seed.team.Bravo,
      role: 'Mid',
      champion: 'Champion',
      won: true,
      kills: 15,
      deaths: 0,
      assists: 10,
      cs: 300,
      gold: 16000,
      visionScore: 20,
      damageToChampions: 40000,
    },
  ]);

  app = await startApp(db, clock);
  // ann leads after week 1 and is overtaken by bob in week 2; cid has a draft; dee never saves a lineup; eve only
  // lacks a support (her cards have no games in either week).
  const lineups: Record<string, LineupInput | null> = {
    ann: { slots: { Top: seed.player('Bravo', 'Top'), Mid: seed.player('Alpha', 'Mid') }, coachTeamId: seed.team.Alpha },
    bob: { slots: { Mid: seed.player('Bravo', 'Mid') } },
    cid: { slots: { Mid: seed.player('Charlie', 'Mid') } },
    dee: null,
    eve: {
      slots: {
        Top: seed.player('Charlie', 'Top'),
        Jungle: seed.player('Delta', 'Jungle'),
        Mid: seed.player('Delta', 'Mid'),
        Bot: seed.player('Charlie', 'Bot'),
      },
      coachTeamId: seed.team.Delta,
    },
  };
  for (const [name, input] of Object.entries(lineups)) {
    const browser = await signIn(app, `wr-${name}`);
    assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
    const [row] = await db<{ id: number }[]>`select id from users where display_name = ${`wr-${name}`}`;
    browsers[name] = browser;
    users[name] = row?.id ?? assert.fail('user not created');
    if (input) {
      const saved = await saveLineup(db, users[name]!, 'lec', seed.week1, input, BEFORE_WEEK1);
      assert.equal(saved.ok, true, JSON.stringify(saved));
    }
  }
});

after(async () => {
  await app.close();
  await testDb.cleanup();
});

describe('week results: the scoreboard', () => {
  test('the week total sits beside the rank after that week and its change against the week before', async () => {
    const annWeek2 = await page('ann', seed.week2, WEEK2_FINAL);
    assert.equal(rootState(annWeek2), 'final');
    const ann = rankOf(annWeek2);
    assert.equal(ann.rank, '2');
    assert.ok(ann.text.includes(say('results.rankOf', { count: '5' })), ann.text);
    assert.deepEqual(ann.move?.dir, 'wr-down');
    assert.ok(ann.move?.text.includes(say('rk.down', { n: '1' })), ann.move?.text);
    assert.ok(ann.move?.text.includes(say('results.versus', { week: 'Week 1' })), ann.move?.text);

    const bob = rankOf(await page('bob', seed.week2, WEEK2_FINAL));
    assert.equal(bob.rank, '1');
    assert.equal(bob.move?.dir, 'wr-up');
    assert.ok(bob.move?.text.includes(say('rk.up', { n: '1' })), bob.move?.text);

    // cid and dee share the last rank in both weeks.
    const cid = rankOf(await page('cid', seed.week2, WEEK2_FINAL));
    assert.equal(cid.rank, '3');
    assert.equal(cid.move?.dir, 'wr-same');

    // Points by week: a dot per locked week, the week on screen marked.
    assert.deepEqual(ann.form, [false, true]);
    assert.deepEqual(rankOf(await page('ann', seed.week1, WEEK2_FINAL)).form, [true, false]);
    assert.ok(windowOf(annWeek2, 'rank').includes(say('results.form')));
  });

  test('the first week has a rank and no change', async () => {
    const first = rankOf(await page('ann', seed.week1, WEEK2_FINAL));
    assert.equal(first.rank, '1');
    assert.equal(first.move, null);
    // One locked week is not a history: no sparkline.
    assert.equal(rankOf(await page('ann', seed.week1, new Date(WEEK1_LOCK.getTime() + HOUR))).form, null);
  });

  test('the total is told once in words and its reels stop on the same digits', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    const total = points((await scoreOf('ann', seed.week1, WEEK2_FINAL)).total);
    const box = windowOf(html, 'total');
    assert.ok(textOf(box).includes(say('results.total')));
    assert.deepEqual([...box.matchAll(/<span class="visually-hidden">([^<]*)<\/span>/g)].map((m) => m[1]), [total]);
    const reels = /<span class="wr-odo" aria-hidden="true">([\s\S]*?)<\/span>\s*<\/p>/.exec(box)?.[1] ?? assert.fail('no reels');
    assert.equal([...reels.matchAll(/class="wr-reel wr-d(\d)"/g)].map((m) => m[1]).join(''), total.replace(/\D/g, ''));
  });

  test('the six slots are plaques with their card, points and a bar in proportion to the best slot', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    const score = await scoreOf('ann', seed.week1, WEEK2_FINAL);
    const slots = slotsOf(html);
    assert.deepEqual(slots.map((slot) => slot.role), ['Top', 'Jungle', 'Mid', 'ADC', 'Support', 'Coach']);
    assert.deepEqual(slots.map((slot) => slot.name), ['Bravo Top', null, 'Alpha Mid', null, null, 'Alpha']);
    assert.deepEqual(slots.map((slot) => slot.points), score.slots.map((slot) => points(slot.points)));
    const best = Math.max(...score.slots.map((slot) => slot.points));
    assert.ok(best > 0);
    assert.deepEqual(slots.map((slot) => slot.bar), score.slots.map((slot) => Math.round((Math.max(0, slot.points) / best) * 100)));
    assert.deepEqual(slots.map((slot) => slot.classes.includes('wr-slot-best')), score.slots.map((slot) => slot.points === best));
    // The best slot wears the MVP crest.
    assert.deepEqual(slots.map((slot) => slot.mvp), score.slots.map((slot) => (slot.points === best ? say('results.mvp') : null)));
    // The role is an icon; its name stays for assistive technology only.
    assert.doesNotMatch(html, /<span class="wr-role">(?:(?!<\/li>)[\s\S])*?<span>[^<]/);
    for (const empty of [slots[1]!, slots[3]!, slots[4]!]) {
      assert.ok(empty.classes.includes('wr-slot-empty'));
      assert.ok(empty.text.includes(say('results.emptySlot')), empty.text);
      assert.equal(empty.points, points(0));
      assert.equal(empty.bar, 0);
    }
    // A player's team is plain text beside the name, not a boxed tag.
    assert.match(html, /<span class="wr-team">Bravo<\/span>/);
    assert.doesNotMatch(html, /team-badge/);
  });

  test('the total is not repeated under the slots: the best slot is named instead', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    const score = await scoreOf('ann', seed.week1, WEEK2_FINAL);
    assert.doesNotMatch(html, /<table\b|<tfoot\b/);
    const list = /<section class="wr-slots">([\s\S]*?)<\/section>/.exec(html)?.[1] ?? assert.fail('no slot section');
    assert.ok(textOf(list).includes(say('results.caption')));
    assert.ok(!textOf(list).includes(say('results.total')), 'no total row');
    assert.ok(!textOf(list).includes(points(score.total)), 'no total under the slots');
    const top = score.slots.reduce((a, b) => (b.points > a.points ? b : a));
    const best = /<p class="wr-best">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? assert.fail('no best slot');
    assert.equal(textOf(best), `${say('results.best')} ${say(`slot.${top.slot}`)} +${points(top.points)}`);
  });

  test('Spanish: the same page in the other catalog, with decimal commas', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL, '?lang=es');
    const score = await scoreOf('ann', seed.week1, WEEK2_FINAL);
    const text = textOf(html);
    assert.ok(text.includes(say('results.best', {}, es)));
    assert.ok(text.includes(say('results.rankOf', { count: '5' }, es)));
    assert.equal(slotsOf(html)[2]?.points, formatPoints(score.slots[2]!.points, 'es'));
  });
});

describe('week results: the rail of weeks', () => {
  test('every week is a link with its state and score; the week on screen is the current one', async () => {
    const html = await page('ann', seed.week2, WEEK2_LIVE);
    const { label, weeks } = railOf(html);
    assert.equal(label, say('results.weeks'));
    assert.deepEqual(weeks.map((week) => week.name), ['Week 1', 'Week 2', 'Week 3', 'Week 4']);
    assert.deepEqual(weeks.map((week) => week.href), [seed.week1, seed.week2, seed.week3, seed.week4].map(weekPath));
    assert.deepEqual(weeks.map((week) => week.state), ['final', 'provisional', 'upcoming', 'upcoming']);
    assert.deepEqual(weeks.map((week) => week.current), [false, true, false, false]);
    assert.deepEqual(weeks.map((week) => week.lock), [false, false, true, true]);
    assert.equal(html.match(/<a [^>]*aria-current="page"/g)?.filter((tag) => tag.includes('/weeks/')).length, 2, 'the tab and the rail');
    assert.deepEqual(weeks.map((week) => week.score), [
      points((await scoreOf('ann', seed.week1, WEEK2_LIVE)).total),
      points((await scoreOf('ann', seed.week2, WEEK2_LIVE)).total),
      null,
      null,
    ]);
    // The state is told in words too, never by the look alone.
    assert.ok(weeks[0]!.text.includes(say('results.state.final')));
    assert.ok(weeks[1]!.text.includes(say('results.state.live')));
    assert.ok(weeks[2]!.text.includes(say('results.state.upcoming')));
  });

  test('another member sees their own scores on the rail', async () => {
    const { weeks } = railOf(await page('bob', seed.week1, WEEK2_FINAL));
    assert.deepEqual(weeks.map((week) => week.state), ['final', 'final', 'upcoming', 'upcoming']);
    assert.deepEqual(weeks.map((week) => week.current), [true, false, false, false]);
    assert.equal(weeks[1]!.score, points((await scoreOf('bob', seed.week2, WEEK2_FINAL)).total));
    assert.notEqual(weeks[1]!.score, points(0));
  });
});

describe('week results: provisional, upcoming, a draft and no lineup', () => {
  test('provisional: the seal and the page say so, the rank is shown as it stands', async () => {
    const html = await page('bob', seed.week2, WEEK2_LIVE);
    assert.equal(rootState(html), 'provisional');
    assert.match(html, /<p class="wr-seal wr-seal-provisional">/);
    const text = textOf(html);
    assert.ok(text.includes(say('results.provisional')));
    assert.ok(!text.includes(say('results.final')));
    assert.ok(text.includes(say('results.rule')));
    const rank = rankOf(html);
    assert.equal(rank.rank, '1');
    assert.equal(rank.move?.dir, 'wr-up');
  });

  test('final: the seal changes with the state', async () => {
    const html = await page('bob', seed.week2, WEEK2_FINAL);
    assert.equal(rootState(html), 'final');
    assert.match(html, /<p class="wr-seal wr-seal-final">/);
    assert.ok(!textOf(html).includes(say('results.provisional')));
  });

  test('upcoming: no rank yet, the page says there are no results and when the week locks', async () => {
    const html = await page('ann', seed.week3, WEEK2_LIVE);
    assert.equal(rootState(html), 'upcoming');
    const rank = rankOf(html);
    assert.equal(rank.rank, null);
    assert.equal(rank.move, null);
    assert.equal(rank.form, null);
    assert.ok(rank.text.includes(say('results.rankPending')), rank.text);
    const text = textOf(html);
    assert.ok(text.includes(say('results.upcoming')));
    assert.ok(text.includes(say('results.locks', { when: formatInstant(WEEK3_LOCK, 'en', 'UTC') })), text);
    assert.equal(railOf(html).weeks[2]?.current, true);
  });

  test('upcoming without a lineup: there is nothing to score yet, so no lineup is not called a 0', async () => {
    const html = await page('dee', seed.week3, WEEK2_LIVE);
    assert.equal(rootState(html), 'upcoming');
    const text = textOf(html);
    assert.ok(text.includes(say('results.upcoming')));
    assert.ok(!text.includes(say('results.noLineup')));
    assert.equal(slotsOf(html).length, 0);
    assert.equal(railOf(html).weeks[2]?.score, null);
  });

  test('a draft: empty slots are plaques that score 0 and are counted', async () => {
    const html = await page('cid', seed.week1, WEEK2_FINAL);
    const slots = slotsOf(html);
    assert.equal(slots.length, 6);
    assert.deepEqual(slots.map((slot) => slot.classes.includes('wr-slot-empty')), [true, true, false, true, true, true]);
    assert.equal(slots[2]?.name, 'Charlie Mid');
    assert.ok(textOf(html).includes(say('results.empties.other', { count: '5' })));
    // Nothing scored: no slot is called the best one.
    assert.ok(slots.every((slot) => !slot.classes.includes('wr-slot-best')));
    assert.doesNotMatch(html, /class="wr-best"/);
  });

  test('one empty slot is counted in the singular', async () => {
    const html = await page('eve', seed.week1, WEEK2_FINAL);
    assert.equal(slotsOf(html).filter((slot) => slot.classes.includes('wr-slot-empty')).length, 1);
    assert.ok(textOf(html).includes(say('results.empties.one')));
    assert.ok(textOf(await page('eve', seed.week1, WEEK2_FINAL, '?lang=es')).includes(say('results.empties.one', {}, es)));
  });

  test('no lineup: the week scores 0, the reason is given and the rank still counts', async () => {
    const html = await page('dee', seed.week1, WEEK2_FINAL);
    const text = textOf(html);
    assert.ok(text.includes(say('results.noLineup')));
    assert.equal(slotsOf(html).length, 0);
    assert.deepEqual([...windowOf(html, 'total').matchAll(/<span class="visually-hidden">([^<]*)<\/span>/g)].map((m) => m[1]), [points(0)]);
    assert.equal(rankOf(html).rank, '3');
    assert.equal(railOf(html).weeks[0]?.score, points(0));
  });
});

describe('week results: what comes next', () => {
  const nextOf = (html: string) => {
    const block = /<aside class="wr-next[^"]*"[^>]*>([\s\S]*?)<\/aside>/.exec(html)?.[1] ?? assert.fail('no next block');
    return { text: textOf(block), href: /<a class="button[^"]*" href="([^"]*)"/.exec(block)?.[1] };
  };

  test('an open week: when it locks and a link to the lineup', async () => {
    const next = nextOf(await page('ann', seed.week1, WEEK2_FINAL));
    const time = formatRemaining(WEEK3_LOCK.getTime() - WEEK2_FINAL.getTime());
    assert.ok(next.text.includes(say('results.nextLocks', { week: 'Week 3', time })), next.text);
    assert.ok(next.text.includes(formatInstant(WEEK3_LOCK, 'en', 'UTC')), next.text);
    assert.ok(next.text.includes(say('results.nextCta')));
    assert.equal(next.href, '/c/lec/lineup');
  });

  test('a week being played: the lineup page shows that week, and the link says so', async () => {
    const next = nextOf(await page('ann', seed.week1, WEEK2_LIVE));
    assert.ok(next.text.includes(say('results.nextLive', { week: 'Week 2' })), next.text);
    assert.ok(next.text.includes(say('results.liveCta')));
    assert.ok(!next.text.includes(say('results.nextCta')));
    assert.equal(next.href, '/c/lec/lineup');
  });

  test('after the last week: the link goes to the ranking', async () => {
    const next = nextOf(await page('ann', seed.week4, new Date(WEEK4_LOCK.getTime() + 3 * HOUR)));
    assert.ok(next.text.includes(say('results.seasonOver')), next.text);
    assert.ok(next.text.includes(say('results.seasonCta')));
    assert.equal(next.href, '/c/lec/ranking');
  });
});

describe('week results: dates, ticks and the note', () => {
  /** "31 Jan", in UTC, as the rail letters a lock date. */
  const dayOf = (at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(at);

  test('a locked week says on its tile when it locks; a played week does not', async () => {
    const { weeks } = railOf(await page('ann', seed.week2, WEEK2_LIVE));
    assert.ok(weeks[2]!.text.includes(say('results.locks', { when: dayOf(WEEK3_LOCK) })), weeks[2]!.text);
    assert.ok(weeks[3]!.text.includes(say('results.locks', { when: dayOf(WEEK4_LOCK) })), weeks[3]!.text);
    assert.ok(!weeks[0]!.text.includes(dayOf(WEEK1_LOCK)), weeks[0]!.text);
  });

  test('the sparkline marks every week of the strip and labels only the week on screen', async () => {
    const rank = windowOf(await page('ann', seed.week2, WEEK2_FINAL), 'rank');
    assert.equal(rank.match(/<path class="wr-tick[ "]/g)?.length, 4);
    assert.deepEqual(
      [...rank.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]),
      [points((await scoreOf('ann', seed.week2, WEEK2_FINAL)).total)],
    );
    // Its caption stands above the drawing.
    assert.ok(rank.indexOf(say('results.form')) < rank.indexOf('<svg class="wr-form"'));
  });

  test('the provisional rule is a quiet line inside the frame of the next step, out of the total, said once', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    assert.ok(!textOf(windowOf(html, 'total')).includes(say('results.rule')));
    assert.match(html, /<aside class="wr-next(?:(?!<\/aside>)[\s\S])*<p class="wr-rule">/);
    assert.equal(html.split(say('results.rule')).length, 2, 'said once');
  });
});

describe('week results: one role set, plain bars, the MVP beside the name', () => {
  test('each slot draws the shared role icon', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    assert.deepEqual(
      [...html.matchAll(/<span class="wr-role">\s*<svg class="icon"[^>]*><use href="#([\w-]+)">/g)].map((m) => m[1]),
      ['r-top', 'r-jgl', 'r-mid', 'r-adc', 'r-sup', 'r-co'],
    );
  });

  test('the MVP badge follows the name and the bars have no end tick', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    assert.match(html, /<b class="wr-name">Alpha Mid<\/b>\s*<span class="wr-mvp">/);
    assert.doesNotMatch(html, /class="wr-end"/);
  });
});

describe('week results: week names in the page language', () => {
  test('a numbered week is named by the catalog; its address does not change', async () => {
    const html = await page('ann', seed.week2, WEEK2_FINAL, '?lang=es');
    const { weeks } = railOf(html);
    assert.deepEqual(weeks.map((week) => week.name), ['1', '2', '3', '4'].map((n) => say('results.weekName', { n }, es)));
    assert.deepEqual(weeks.map((week) => week.href), [seed.week1, seed.week2, seed.week3, seed.week4].map(weekPath));
    const previous = say('results.weekName', { n: '1' }, es);
    assert.ok(rankOf(html).move?.text.includes(say('results.versus', { week: previous }, es)), rankOf(html).move?.text);
    assert.ok(textOf(html).includes(say('results.nextLocks', { week: say('results.weekName', { n: '3' }, es), time: formatRemaining(WEEK3_LOCK.getTime() - WEEK2_FINAL.getTime()) }, es)));
  });

  test('English keeps "Week N"', async () => {
    assert.deepEqual(railOf(await page('ann', seed.week2, WEEK2_FINAL)).weeks.map((week) => week.name), ['Week 1', 'Week 2', 'Week 3', 'Week 4']);
  });
});

describe('week results: the title band, the rail and the slot list', () => {
  /** What a sighted reader sees of a piece of markup. */
  const seen = (html: string) => textOf(html.replace(/<span class="visually-hidden">[\s\S]*?<\/span>/g, ' '));

  /** The season so far of `name` up to week 2. */
  const seasonOf = async (name: string) =>
    (await scoreOf(name, seed.week1, WEEK2_FINAL)).total + (await scoreOf(name, seed.week2, WEEK2_FINAL)).total;
  const statsOf = (html: string) => [...windowOf(html, 'rank').matchAll(/<p class="wr-stat[^"]*">([\s\S]*?)<\/p>/g)].map((m) => textOf(m[1]!));

  test('the rank panel carries the season points and the points to the rank above; the title band carries neither', async () => {
    const html = await page('ann', seed.week2, WEEK2_FINAL);
    assert.doesNotMatch(html, /class="title-aside"/);
    const [ann, bob] = [await seasonOf('ann'), await seasonOf('bob')];
    assert.deepEqual(statsOf(html), [
      `${points(ann)} ${say('results.seasonPoints')}`,
      `${points(bob - ann)} ${say('results.toRank', { rank: '1st' })}`,
    ]);
    // The leader has no rank above: the second stat says so.
    assert.deepEqual(statsOf(await page('bob', seed.week2, WEEK2_FINAL)), [
      `${points(bob)} ${say('results.seasonPoints')}`,
      say('rk.leading'),
    ]);
    // No rank yet, nothing to put there.
    assert.deepEqual(statsOf(await page('ann', seed.week3, WEEK2_LIVE)), []);
  });

  const tilesOf = (html: string) =>
    [...(/<nav class="wr-rail"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? assert.fail('no rail')).matchAll(/<li class="wr-week [\s\S]*?<\/li>/g)].map((m) => m[0]);
  const lockDay = (at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(at);

  test('every week tile has a status line in words under its value, and no unexplained mark', async () => {
    const html = await page('ann', seed.week2, WEEK2_LIVE);
    const { weeks } = railOf(html);
    assert.deepEqual(tilesOf(html).map(seen), [
      `Week 1 ${weeks[0]!.score} ${say('results.state.final')}`,
      `Week 2 ${weeks[1]!.score} ${say('results.state.live')}`,
      `Week 3 ${say('results.locks', { when: lockDay(WEEK3_LOCK) })}`,
      `Week 4 ${say('results.locks', { when: lockDay(WEEK4_LOCK) })}`,
    ]);
    // The only drawing on a tile is the padlock of a week that has not locked.
    assert.deepEqual(tilesOf(html).map((tile) => tile.match(/<svg\b/g)?.length ?? 0), [0, 0, 1, 1]);
    // After the week's last match, before its points are final, it is provisional rather than live.
    const after = await page('ann', seed.week2, new Date(WEEK2_LOCK.getTime() + 3 * HOUR));
    assert.ok(seen(tilesOf(after)[1]!).endsWith(say('results.state.provisional')), seen(tilesOf(after)[1]!));
    assert.ok(seen(tilesOf(await page('ann', seed.week2, WEEK2_LIVE, '?lang=es'))[1]!).endsWith(say('results.state.live', {}, es)));
  });

  test('the plates are shaded by one rule, in proportion to the best slot, and the rule is written beside them', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    const score = await scoreOf('ann', seed.week1, WEEK2_FINAL);
    const best = Math.max(...score.slots.map((slot) => slot.points));
    const slots = slotsOf(html);
    assert.deepEqual(slots.map((slot) => slot.step), score.slots.map((slot) => Math.ceil(Math.round((Math.max(0, slot.points) / best) * 100) / 10)));
    // No unlabelled tier of colour.
    assert.ok(slots.every((slot) => !slot.classes.includes('wr-top') && !slot.classes.some((name) => /^wr-g\d/.test(name))));
    const list = /<section class="wr-slots">([\s\S]*?)<\/section>/.exec(html)?.[1] ?? assert.fail('no slot section');
    assert.ok(textOf(list).includes(say('results.scale')));
    // A lineup in which nothing scored has one shade only, and so no rule to explain.
    assert.ok(!textOf(await page('eve', seed.week1, WEEK2_FINAL)).includes(say('results.scale')));
    // Without slots there is nothing to explain.
    assert.ok(!textOf(await page('dee', seed.week1, WEEK2_FINAL)).includes(say('results.scale')));
  });

  test('the time to the next lock is drawn as segments and said once as a sentence', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    const time = formatRemaining(WEEK3_LOCK.getTime() - WEEK2_FINAL.getTime());
    const timer = /<span class="wr-timer" aria-hidden="true">([\s\S]*?)<\/span>\s*<span class="wr-date">/.exec(html)?.[1] ?? assert.fail('no timer');
    assert.deepEqual(
      [...timer.matchAll(/<span><b>(\d+)<\/b><small>([dhm])<\/small><\/span>/g)].map((m) => `${m[1]}${m[2]}`),
      time.split(' '),
    );
    assert.ok(textOf(html).includes(say('results.nextTimer', { week: 'Week 3' })));
    // A week being played has no countdown.
    assert.doesNotMatch(await page('ann', seed.week1, WEEK2_LIVE), /class="wr-timer"/);
  });

  test('the coach slot is labelled', async () => {
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    assert.match(html, new RegExp(`<b class="wr-name">Alpha</b>(?: <span class="wr-mvp">MVP</span>)? <span class="wr-tag">${say('slot.Coach')}</span>`));
    assert.equal(html.split('class="wr-tag"').length, 2, 'one coach label');
  });
});

describe('week results: what the page already did still holds', () => {
  test('one h1 with the week, the competition tabs, the rule and every card of the lineup by name', async () => {
    assert.match(await page('ann', seed.week1, WEEK2_FINAL, '?lang=es'), new RegExp(`<h1>${say('results.weekName', { n: '1' }, es)} · LEC <small>`));
    const html = await page('ann', seed.week1, WEEK2_FINAL);
    assert.equal(html.match(/<h1[ >]/g)?.length, 1);
    // The title says which week of which competition; its tag, the days.
    assert.match(html, /<h1>Week 1 · LEC <small>17 Jan 2027<\/small><\/h1>/);
    assert.match(html, /<nav class="tabs"/);
    const text = textOf(html);
    for (const expected of [say('results.final'), say('results.rule'), 'Bravo Top', 'Alpha Mid', say('results.emptySlot')]) {
      assert.ok(text.includes(expected), expected);
    }
    assert.doesNotMatch(html, /\sstyle\s*=|<style\b/i);
    for (const img of html.match(/<img\b[^>]*>/g) ?? []) assert.match(img, /\balt="[^"]*"[^>]*\bwidth="\d+"[^>]*\bheight="\d+"/, img);
  });
});
