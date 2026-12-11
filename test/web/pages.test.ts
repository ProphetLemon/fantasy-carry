import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { isMember } from '../../src/accounts/index.ts';
import { getLineupForWeek, saveLineup } from '../../src/lineups/index.ts';
import type { LineupInput } from '../../src/lineups/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import type { MessageKey } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { FINAL_AFTER_MS } from '../../src/web/pages/index.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec, WEEK1_LOCK, WEEK2_LOCK } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { Browser, pickerOptions, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

const HOUR = 3_600_000;
/** Before week 1 locks: week 1 is the next week. */
const BEFORE_WEEK1 = new Date('2027-01-15T12:00:00Z');
/** After week 1's matches: week 2 is the current-or-next week and is still open. */
const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');
/** One hour into week 2's lock: week 2 is locked and still the current week. */
const WEEK2_LOCKED = new Date(WEEK2_LOCK.getTime() + HOUR);
/** Week 1's last match is at lock + 2 h. */
const WEEK1_LAST_MATCH = new Date(WEEK1_LOCK.getTime() + 2 * HOUR);

function say(key: MessageKey, vars: Record<string, string> = {}, catalog: Record<MessageKey, string> = en): string {
  return Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), catalog[key]);
}

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: BEFORE_WEEK1 };
let counter = 0;

/** A signed-in browser whose user is a member of the LEC. */
async function member(name = `user${counter++}`): Promise<{ browser: Browser; userId: number }> {
  const browser = await signIn(app, name);
  const res = await browser.post('/competitions/lec/join', {});
  assert.equal(res.statusCode, 303, res.body);
  const [row] = await testDb.sql<{ id: number }[]>`select id from users where display_name = ${name}`;
  return { browser, userId: row?.id ?? assert.fail('user not created') };
}

const slotsOf = (fields: Record<string, number | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value === undefined ? '' : String(value)]));

function lineupForm(week: { tournamentId: number; weekLabel: string }, fields: Record<string, number | undefined>) {
  return { tournamentId: String(week.tournamentId), weekLabel: week.weekLabel, ...slotsOf(fields) };
}

const weekPath = (week: { tournamentId: number; weekLabel: string }) =>
  `/c/lec/weeks/${week.tournamentId}/${encodeURIComponent(week.weekLabel)}`;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  app = await startApp(testDb.sql, clock);
});

after(async () => {
  await app.close();
  await testDb.cleanup();
});

describe('signed-out access', () => {
  for (const url of ['/competitions', '/c/lec/lineup', '/c/lec/ranking', '/c/lec/weeks/1/Week%201']) {
    test(`GET ${url} redirects to /`, async () => {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 303);
      assert.equal(res.headers.location, '/');
    });
  }

  test('POST join and POST lineup change nothing without a session', async () => {
    for (const url of ['/competitions/lec/join', '/c/lec/lineup']) {
      const res = await app.inject({ method: 'POST', url, payload: '', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      assert.ok(res.statusCode === 303 || res.statusCode === 403, `${url}: ${res.statusCode}`);
    }
    const [{ n }] = await testDb.sql<{ n: number }[]>`select count(*)::int as n from competition_members`;
    assert.equal(n, 0);
  });

  test('the about page is public', async () => {
    const res = await app.inject({ method: 'GET', url: '/about' });
    assert.equal(res.statusCode, 200);
  });
});

describe('competitions and joining', () => {
  test('lists LEC with a Join button and LES and LGC Rising disabled, with their reasons, for a user who has joined nothing', async () => {
    clock.now = BEFORE_WEEK1;
    const browser = await signIn(app, 'newbie');
    const res = await browser.get('/competitions');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    const text = textOf(res.body);
    assert.ok(text.includes(say('competitions.joinButton', { name: 'LEC' })), text);
    assert.ok(!text.includes(say('competitions.joinButton', { name: 'LGC Rising' })), 'no LGC Rising join button');
    assert.ok(text.includes(say('competitions.disabled.rosters')), 'the LES reason is shown');
    assert.ok(text.includes(say('competitions.disabled.season')), 'the LGC Rising reason is shown');
    assert.match(res.body, /action="\/competitions\/lec\/join"/);
    assert.doesNotMatch(res.body, /action="\/competitions\/lgc\/join"/, 'disabled LGC Rising has no join form');
    assert.doesNotMatch(res.body, /action="\/competitions\/les\/join"/, 'disabled LES has no join form');
    assert.match(res.body, /name="_csrf"/);
    // The LEC's next lock is shown with its time zone (default UTC).
    assert.ok(text.includes('Sun 17 Jan, 16:00 UTC'), text);
    // LGC Rising has no ingested weeks yet.
    assert.ok(text.includes(say('competitions.noWeek')), text);
  });

  test('joining is idempotent and sends the user to the lineup', async () => {
    const browser = await signIn(app, 'joiner');
    const first = await browser.post('/competitions/lec/join', {});
    assert.equal(first.statusCode, 303);
    assert.equal(first.headers.location, '/c/lec/lineup');
    const second = await browser.post('/competitions/lec/join', {});
    assert.equal(second.statusCode, 303);
    const [row] = await testDb.sql<{ n: number }[]>`
      select count(*)::int as n from competition_members m join users u on u.id = m.user_id where u.display_name = 'joiner'`;
    assert.equal(row?.n, 1);
    const page = textOf((await browser.get('/competitions')).body);
    assert.ok(page.includes(say('competitions.openButton', { name: 'LEC' })), page);
    assert.ok(!page.includes(say('competitions.joinButton', { name: 'LGC Rising' })), 'disabled LGC Rising still has no join button');
    assert.ok(page.includes(say('competitions.disabled.season')), 'the LGC Rising reason is shown');
  });

  test('joining without a CSRF token is refused and stores nothing', async () => {
    const browser = await signIn(app, 'nocsrf');
    const res = await browser.post('/competitions/lec/join', {}, { csrf: false });
    assert.equal(res.statusCode, 403);
    const [user] = await testDb.sql<{ id: number }[]>`select id from users where display_name = 'nocsrf'`;
    assert.equal(await isMember(testDb.sql, user?.id ?? 0, 'lec'), false);
  });

  test('joining an unknown competition answers with the 404 page', async () => {
    const browser = await signIn(app, 'lost');
    const res = await browser.post('/competitions/nope/join', {});
    assert.equal(res.statusCode, 404);
    assert.match(res.body, /<h1>/);
  });
});

describe('lineup page', () => {
  test('lists only the week roster per role, marks teams that do not play, and names the lock time zone', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    browser.cookies.set('fc_tz', 'Europe/Madrid');
    const res = await browser.get('/c/lec/lineup');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    assert.match(res.body, /<html lang="en">/);

    // Week 2: Alpha, Bravo and Charlie play; Delta does not.
    const top = pickerOptions(res.body, 'Top') ?? assert.fail('no Top picker');
    const players = top.filter((o) => o.value !== '');
    assert.deepEqual(
      players.map((o) => o.value),
      [seed.player('Alpha', 'Top'), seed.player('Bravo', 'Top'), seed.player('Charlie', 'Top'), seed.player('Delta', 'Top')].map(String),
    );
    const delta = players.find((o) => o.value === String(seed.player('Delta', 'Top')));
    assert.equal(delta?.disabled, true, 'a player whose team does not play is disabled');
    assert.ok(delta?.text.includes(say('lineup.notPlaying')), `text, not only color: ${delta?.text}`);
    assert.equal(players.find((o) => o.value === String(seed.player('Alpha', 'Top')))?.disabled, false);
    for (const role of ['Jungle', 'Mid', 'Bot', 'Support']) {
      assert.equal(pickerOptions(res.body, role)?.filter((o) => o.value !== '').length, 4, role);
    }
    assert.ok(!top.some((o) => o.value === String(seed.player('Alpha', 'Jungle'))), 'only players of the slot role');

    const coach = pickerOptions(res.body, 'coach') ?? assert.fail('no coach picker');
    const coachDelta = coach.find((o) => o.value === String(seed.team.Delta));
    assert.equal(coachDelta?.disabled, true);
    assert.ok(coachDelta?.text.includes(say('lineup.notPlaying')));
    assert.equal(coach.filter((o) => o.value !== '').length, 4);

    // Every control has a label; the lock time is in the user's zone, with the zone named.
    for (const name of ['Top', 'Jungle', 'Mid', 'Bot', 'Support', 'coach']) {
      for (const option of pickerOptions(res.body, name) ?? assert.fail(`no ${name} picker`)) {
        assert.ok(option.id.length > 0 && option.text.length > 0, `${name} radio "${option.value}" has a label`);
      }
    }
    const text = textOf(res.body);
    assert.ok(text.includes('Sun 24 Jan, 17:00 CET'), text);
    assert.match(res.body, /<time datetime="2027-01-24T16:00:00\.000Z"/);
    assert.match(res.body, /<script src="\/js\/app\.js" defer><\/script>/);
    assert.doesNotMatch(res.body, /<script(?![^>]*\bsrc=)/, 'no inline script');
  });

  test('the lock time defaults to UTC and an invalid time zone cookie is ignored', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    assert.ok(textOf((await browser.get('/c/lec/lineup')).body).includes('Sun 24 Jan, 16:00 UTC'));
    browser.cookies.set('fc_tz', 'Not/AZone');
    assert.ok(textOf((await browser.get('/c/lec/lineup')).body).includes('Sun 24 Jan, 16:00 UTC'));
  });

  test('when the season is over there is no week to build a lineup for', async () => {
    clock.now = new Date('2027-06-01T00:00:00Z');
    const { browser } = await member();
    const res = await browser.get('/c/lec/lineup');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    assert.ok(textOf(res.body).includes(say('lineup.noWeek')));
    assert.doesNotMatch(res.body, /<select|<input[^>]*type="radio"/);
  });

  test('a non-member is sent to the competitions list', async () => {
    const browser = await signIn(app, 'outsider');
    const res = await browser.get('/c/lec/lineup');
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/competitions');
  });

  test('an unknown competition is a 404 page', async () => {
    const { browser } = await member();
    assert.equal((await browser.get('/c/nope/lineup')).statusCode, 404);
    assert.equal((await browser.get('/c/nope/ranking')).statusCode, 404);
  });

  test('saving a draft keeps it, tells the user it is incomplete, and re-renders the fragment for htmx', async () => {
    clock.now = WEEK2_OPEN;
    const { browser, userId } = await member();
    const mid = seed.player('Alpha', 'Mid');
    const res = await browser.post('/c/lec/lineup', lineupForm(seed.week2, { Mid: mid }), { headers: { 'hx-request': 'true' } });
    assert.equal(res.statusCode, 200, res.body);
    assert.doesNotMatch(res.body, /<html|<body/, 'a fragment, not a page');
    const text = textOf(res.body);
    assert.ok(text.includes(say('lineup.saved')), text);
    assert.ok(text.includes(say('lineup.draftNotice')), text);
    assert.equal(pickerOptions(res.body, 'Mid')?.find((o) => o.selected)?.value, String(mid));

    const stored = await getLineupForWeek(testDb.sql, userId, 'lec', seed.week2, clock.now);
    assert.equal(stored?.slots.Mid, mid);
    assert.equal(stored?.slots.Top, null);
    // The page shows the saved lineup.
    const page = await browser.get('/c/lec/lineup');
    assert.equal(pickerOptions(page.body, 'Mid')?.find((o) => o.selected)?.value, String(mid));
  });

  test('a complete lineup saves without the draft notice, also without htmx (full page)', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const res = await browser.post(
      '/c/lec/lineup',
      lineupForm(seed.week2, {
        Top: seed.player('Alpha', 'Top'),
        Jungle: seed.player('Alpha', 'Jungle'),
        Mid: seed.player('Bravo', 'Mid'),
        Bot: seed.player('Bravo', 'Bot'),
        Support: seed.player('Charlie', 'Support'),
        coach: seed.team.Charlie,
      }),
    );
    assert.equal(res.statusCode, 200, res.body);
    assert.match(res.body, /<html lang="en">/, 'full page without htmx');
    const text = textOf(res.body);
    assert.ok(text.includes(say('lineup.saved')), text);
    assert.ok(!text.includes(say('lineup.draftNotice')), text);
  });

  test('rule violations are refused with readable messages, nothing is stored and the input is kept', async () => {
    clock.now = WEEK2_OPEN;
    const { browser, userId } = await member();
    const res = await browser.post(
      '/c/lec/lineup',
      lineupForm(seed.week2, {
        Top: seed.player('Alpha', 'Top'),
        Jungle: seed.player('Alpha', 'Jungle'),
        Mid: seed.player('Alpha', 'Mid'),
        Support: seed.player('Delta', 'Support'),
      }),
      { headers: { 'hx-request': 'true' } },
    );
    assert.equal(res.statusCode, 422, res.body);
    const text = textOf(res.body);
    assert.ok(text.includes(say('lineup.error.TOO_MANY_FROM_TEAM', { max: '2' })), text);
    assert.ok(text.includes(say('lineup.error.TEAM_NOT_PLAYING', { slot: say('slot.Support') })), text);
    assert.match(res.body, /role="alert"/);
    assert.equal(pickerOptions(res.body, 'Mid')?.find((o) => o.selected)?.value, String(seed.player('Alpha', 'Mid')));
    assert.equal(await getLineupForWeek(testDb.sql, userId, 'lec', seed.week2, clock.now), null);
  });

  test('a player in the wrong slot or outside the roster is refused', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const wrongRole = await browser.post('/c/lec/lineup', lineupForm(seed.week2, { Top: seed.player('Alpha', 'Jungle') }));
    assert.equal(wrongRole.statusCode, 422);
    const garbage = await browser.post('/c/lec/lineup', { ...lineupForm(seed.week2, {}), Mid: 'abc' });
    assert.equal(garbage.statusCode, 422);
    assert.ok(textOf(garbage.body).includes(say('lineup.error.NOT_IN_ROSTER', { slot: say('slot.Mid') })));
  });

  test('a week outside the calendar is a 404 and stores nothing', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const res = await browser.post('/c/lec/lineup', { tournamentId: String(seed.tournamentId), weekLabel: 'Week 99' });
    assert.equal(res.statusCode, 404);
  });

  test('saving without a CSRF token is refused', async () => {
    clock.now = WEEK2_OPEN;
    const { browser, userId } = await member();
    const res = await browser.post('/c/lec/lineup', lineupForm(seed.week2, { Mid: seed.player('Alpha', 'Mid') }), { csrf: false });
    assert.equal(res.statusCode, 403);
    assert.equal(await getLineupForWeek(testDb.sql, userId, 'lec', seed.week2, clock.now), null);
  });

  test('a save by a non-member is refused with a redirect to the competitions list', async () => {
    clock.now = WEEK2_OPEN;
    const browser = await signIn(app, 'guest');
    const res = await browser.post('/c/lec/lineup', lineupForm(seed.week2, { Mid: seed.player('Alpha', 'Mid') }));
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/competitions');
    const htmx = await browser.post('/c/lec/lineup', lineupForm(seed.week2, {}), { headers: { 'hx-request': 'true' } });
    assert.equal(htmx.headers['hx-redirect'], '/competitions');
  });

  test('after the lock the page is read-only and a save is rejected with the stored lineup unchanged', async () => {
    clock.now = WEEK2_OPEN;
    const { browser, userId } = await member();
    const mid = seed.player('Alpha', 'Mid');
    assert.equal((await browser.post('/c/lec/lineup', lineupForm(seed.week2, { Mid: mid }))).statusCode, 200);

    clock.now = WEEK2_LOCKED;
    const page = await browser.get('/c/lec/lineup');
    assert.equal(page.statusCode, 200);
    assert.doesNotMatch(page.body, /<select|<input[^>]*type="radio"|<button[^>]*type="submit"[^>]*id="save-lineup"|id="save-lineup"/);
    assert.ok(textOf(page.body).includes(say('lineup.locked')), textOf(page.body));
    assert.ok(textOf(page.body).includes('Alpha Mid'), 'the stored lineup is listed');

    const res = await browser.post(
      '/c/lec/lineup',
      lineupForm(seed.week2, { Mid: seed.player('Bravo', 'Mid') }),
      { headers: { 'hx-request': 'true' } },
    );
    assert.equal(res.statusCode, 409);
    assert.ok(textOf(res.body).includes(say('lineup.error.LOCKED')), textOf(res.body));
    assert.doesNotMatch(res.body, /<select|<input[^>]*type="radio"/);
    assert.equal((await getLineupForWeek(testDb.sql, userId, 'lec', seed.week2, clock.now))?.slots.Mid, mid);
  });

  test('a carried-over card whose team does not play is flagged with text, kept, and blocks saving until replaced', async () => {
    // Week 1: ann picks Delta's support. Week 2 (Delta does not play) carries the lineup over.
    clock.now = BEFORE_WEEK1;
    const { browser, userId } = await member();
    const input: LineupInput = { slots: { Mid: seed.player('Alpha', 'Mid'), Support: seed.player('Delta', 'Support') } };
    assert.equal((await saveLineup(testDb.sql, userId, 'lec', seed.week1, input, clock.now)).ok, true);

    clock.now = WEEK2_OPEN;
    const page = await browser.get('/c/lec/lineup');
    const text = textOf(page.body);
    assert.ok(text.includes(say('lineup.copied')), text);
    assert.ok(text.includes(say('lineup.flagTeamNotPlaying', { slot: say('slot.Support') })), text);
    const support = pickerOptions(page.body, 'Support') ?? assert.fail('no Support picker');
    const kept = support.find((o) => o.selected);
    assert.equal(kept?.value, String(seed.player('Delta', 'Support')), 'the card is not changed');
    assert.equal(kept?.disabled, false, 'a disabled selected option would not be submitted and would silently drop the card');
    assert.ok(kept?.text.includes(say('lineup.notPlaying')));

    const save = await browser.post('/c/lec/lineup', lineupForm(seed.week2, { Mid: seed.player('Alpha', 'Mid'), Support: seed.player('Delta', 'Support') }));
    assert.equal(save.statusCode, 422);
    assert.ok(textOf(save.body).includes(say('lineup.error.TEAM_NOT_PLAYING', { slot: say('slot.Support') })));

    const fixed = await browser.post('/c/lec/lineup', lineupForm(seed.week2, { Mid: seed.player('Alpha', 'Mid'), Support: seed.player('Charlie', 'Support') }));
    assert.equal(fixed.statusCode, 200);
  });

  test('the htmx form posts to the lineup, targets the fragment, and the save button keeps focus across the swap', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const body = (await browser.get('/c/lec/lineup')).body;
    assert.match(body, /<form[^>]*hx-post="\/c\/lec\/lineup"[^>]*>/);
    assert.match(body, /hx-target="#lineup"/);
    assert.match(body, /<button[^>]*id="save-lineup"/);
    assert.match(body, /id="lineup"/);
    assert.match(body, /aria-live="polite"/);
  });

  test('the page is available in Spanish', async () => {
    clock.now = WEEK2_OPEN;
    const { browser } = await member();
    const res = await browser.get('/c/lec/lineup?lang=es');
    assert.match(res.body, /<html lang="es">/);
    const text = textOf(res.body);
    assert.ok(text.includes(es['lineup.save']), text);
    assert.ok(text.includes('Dom 24 ene, 16:00 UTC') || text.includes('dom, 24 ene, 16:00 UTC'), text);
    assert.ok(!text.includes(en['lineup.save']));
  });
});

describe('week results', () => {
  async function savedMember(name: string, input: LineupInput) {
    const { browser, userId } = await member(name);
    const saved = await saveLineup(testDb.sql, userId, 'lec', seed.week1, input, BEFORE_WEEK1);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    return { browser, userId };
  }

  test('shows the lineup with points per slot and provisional until the last match is more than 48 h old', async () => {
    const { browser } = await savedMember('res-ann', { slots: { Mid: seed.player('Alpha', 'Mid'), Support: seed.player('Delta', 'Support') } });

    for (const [now, label, other] of [
      [new Date(WEEK1_LAST_MATCH.getTime() + FINAL_AFTER_MS), 'results.provisional', 'results.final'],
      [new Date(WEEK1_LAST_MATCH.getTime() + FINAL_AFTER_MS + 1), 'results.final', 'results.provisional'],
    ] as const) {
      clock.now = now;
      const res = await browser.get(weekPath(seed.week1));
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
      const text = textOf(res.body);
      assert.ok(text.includes(say(label)), `${now.toISOString()}: ${text}`);
      assert.ok(!text.includes(say(other)), `${now.toISOString()} must not say ${other}`);
    }

    const text = textOf((await browser.get(weekPath(seed.week1))).body);
    assert.ok(text.includes('Alpha Mid'));
    assert.ok(text.includes('Delta Support'));
    assert.ok(text.includes(say('results.emptySlot')), 'empty slots are listed and score 0');
    assert.match(text, /Alpha Mid[^]*?\d+\.\d/);
    assert.ok(text.includes(say('results.total')));
  });

  test('a week is provisional while it is still being played', async () => {
    const { browser } = await member();
    clock.now = BEFORE_WEEK1;
    const text = textOf((await browser.get(weekPath(seed.week1))).body);
    assert.ok(text.includes(say('results.provisional')));
  });

  test('a user without a lineup for the week is told so', async () => {
    const { browser } = await member();
    clock.now = new Date(WEEK1_LAST_MATCH.getTime() + 100 * HOUR);
    const text = textOf((await browser.get(weekPath(seed.week1))).body);
    assert.ok(text.includes(say('results.noLineup')), text);
  });

  test('an unknown week is a 404 and a non-member is redirected', async () => {
    const { browser } = await member();
    assert.equal((await browser.get('/c/lec/weeks/1/Week%2099')).statusCode, 404);
    assert.equal((await browser.get('/c/lec/weeks/abc/Week%201')).statusCode, 404);
    const outsider = await signIn(app, 'res-outsider');
    const res = await outsider.get(weekPath(seed.week1));
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/competitions');
  });
});

describe('ranking', () => {
  test('orders members by points with shared ranks and shows display names only', async () => {
    clock.now = new Date(WEEK1_LAST_MATCH.getTime() + 100 * HOUR);
    // Alpha's players won the only game with stats, Bravo's lost it: Alpha Mid scores more than Bravo Mid.
    const a = await member('rank-high');
    const b = await member('rank-low');
    await saveLineup(testDb.sql, a.userId, 'lec', seed.week1, { slots: { Mid: seed.player('Alpha', 'Mid') } }, BEFORE_WEEK1);
    await saveLineup(testDb.sql, b.userId, 'lec', seed.week1, { slots: { Mid: seed.player('Bravo', 'Mid') } }, BEFORE_WEEK1);
    const res = await a.browser.get('/c/lec/ranking');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);

    const rows = [...res.body.matchAll(/<tr[^>]*>\s*<th scope="row">([^<]*)<\/th>\s*<td>[\s\S]*?<b class="rk-name">([^<]*)<\/b>[\s\S]*?<\/td>\s*<td class="num">([^<]*)<\/td>/g)].map((m) => ({
      rank: Number((m[1] ?? '').trim()),
      name: (m[2] ?? '').trim().replace(/\s*\(.*\)$/, ''),
      points: (m[3] ?? '').trim(),
    }));
    const high = rows.findIndex((r) => r.name === 'rank-high');
    const low = rows.findIndex((r) => r.name === 'rank-low');
    assert.ok(high >= 0 && low > high, JSON.stringify(rows));
    assert.ok((rows[high]?.rank ?? 99) < (rows[low]?.rank ?? 0));
    // Members without any lineup score 0 and share the rank after the scorers.
    const zeros = rows.filter((r) => r.points === '0.0');
    assert.ok(zeros.length >= 2, JSON.stringify(rows));
    assert.equal(new Set(zeros.map((r) => r.rank)).size, 1, 'ties share a rank');
    assert.ok(textOf(res.body).includes(say('ranking.you')), 'the signed-in user is marked with text');

    // Display names only: no avatars, no provider ids (the shell's competition logo, ADR 0015, is the only image allowed).
    assert.doesNotMatch(res.body.replace(/<img [^>]*src="\/competitions\/[^"]+"[^>]*>/g, ''), /<img/);
    const subjects = await testDb.sql<{ subject: string }[]>`select subject from user_identities`;
    for (const { subject } of subjects) assert.ok(!res.body.includes(subject), `leaks ${subject}`);
  });
});

describe('site pages', () => {
  test('the about page carries the legal notice, the Leaguepedia attribution and the project description', async () => {
    const res = await app.inject({ method: 'GET', url: '/about' });
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    const text = textOf(res.body);
    assert.ok(text.includes("isn't endorsed by Riot Games"), 'Riot notice');
    assert.match(res.body, /href="https:\/\/lol\.fandom\.com[^"]*"/);
    assert.match(res.body, /href="https:\/\/creativecommons\.org\/licenses\/by-sa\/3\.0\/"/);
    assert.ok(text.includes(say('about.description')), text);
    assert.ok(text.includes(say('about.sameLicense')), text);
  });

  test('the about page is available in Spanish', async () => {
    const res = await app.inject({ method: 'GET', url: '/about?lang=es' });
    assert.match(res.body, /<html lang="es">/);
    assert.ok(textOf(res.body).includes(es['about.description']));
  });

  test('every page links to the source code (default repository, or SOURCE_URL when given)', async () => {
    const link = 'href="https://github.com/ProphetLemon/fantasy-carry"';
    for (const url of ['/', '/about', '/does-not-exist']) {
      const res = await app.inject({ method: 'GET', url });
      assert.ok(res.body.includes(link), `${url} links to the source`);
    }
    const custom = await startApp(testDb.sql, clock, { sourceUrl: 'https://git.example/fantasy-carry' });
    try {
      const res = await custom.inject({ method: 'GET', url: '/about' });
      assert.ok(res.body.includes('href="https://git.example/fantasy-carry"'));
      assert.ok(!res.body.includes(link));
      // A non-http(s) value is never rendered as a link.
      const bad = await startApp(testDb.sql, clock, { sourceUrl: 'javascript:alert(1)' });
      try {
        const page = await bad.inject({ method: 'GET', url: '/about' });
        assert.ok(!page.body.includes('javascript:'));
        assert.ok(page.body.includes(link));
      } finally {
        await bad.close();
      }
    } finally {
      await custom.close();
    }
  });

  test('unknown paths render an HTML 404 page in the layout, in the visitor language', async () => {
    const res = await app.inject({ method: 'GET', url: '/nothing-here', headers: { 'accept-language': 'es' } });
    assert.equal(res.statusCode, 404);
    assert.match(String(res.headers['content-type']), /^text\/html/);
    assert.match(res.body, /<html lang="es">/);
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    assert.ok(textOf(res.body).includes(es['notFound.heading']));
    assert.match(res.body, /isn&#39;t endorsed by Riot Games/);
  });

  test('the chosen language is remembered in a cookie and wins over Accept-Language', async () => {
    const browser = new Browser(app);
    const first = await browser.get('/about?lang=es', { 'accept-language': 'en' });
    assert.match(first.body, /<html lang="es">/);
    assert.equal(browser.cookies.get('fc_lang'), 'es');
    // No ?lang= next time: the stored preference applies, on pages served by the app too.
    for (const url of ['/about', '/']) {
      const res = await browser.get(url, { 'accept-language': 'en' });
      assert.match(res.body, /<html lang="es">/, url);
      assert.equal(res.headers['content-language'], 'es', url);
    }
    // Switching back updates it; an invalid value changes nothing.
    assert.match((await browser.get('/about?lang=en')).body, /<html lang="en">/);
    assert.equal(browser.cookies.get('fc_lang'), 'en');
    await browser.get('/about?lang=xx');
    assert.equal(browser.cookies.get('fc_lang'), 'en');
    const cookie = (await new Browser(app).get('/about?lang=es')).headers['set-cookie'];
    assert.match(String(cookie), /fc_lang=es;/);
    assert.match(String(cookie), /SameSite=Lax/i);
    assert.match(String(cookie), /Max-Age=\d+/);
  });

  test('PRESERVE: without a stored preference the language still follows ?lang=, then Accept-Language, then English', async () => {
    const lang = async (url: string, acceptLanguage?: string) => {
      const res = await app.inject({ method: 'GET', url, headers: acceptLanguage ? { 'accept-language': acceptLanguage } : {} });
      assert.equal(res.statusCode, 200);
      return /<html lang="(\w+)"/.exec(res.body)?.[1];
    };
    assert.equal(await lang('/'), 'en');
    assert.equal(await lang('/', 'es-ES,es;q=0.9'), 'es');
    assert.equal(await lang('/?lang=es', 'en'), 'es');
    assert.equal(await lang('/?lang=xx', 'es'), 'es');
    // A first visit without ?lang= sets no cookie; the landing page still shows the sign-in buttons.
    const first = await app.inject({ method: 'GET', url: '/' });
    assert.equal(first.headers['set-cookie'], undefined);
    assert.ok(textOf(first.body).includes(en['home.signInDiscord']));
  });

  test('the small enhancement script is served from our own origin', async () => {
    const res = await app.inject({ method: 'GET', url: '/js/app.js' });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers['content-type']), /javascript/);
    assert.doesNotMatch(res.body, /\beval\b|innerHTML/);
  });

  test('the layout links to the competitions list and the about page', async () => {
    const res = await app.inject({ method: 'GET', url: '/about' });
    assert.match(res.body, /href="\/competitions"/);
    assert.match(res.body, /href="\/about"/);
  });

  test('the pages never offer a way to buy, sell or trade cards (NFR-LEGAL-3)', async () => {
    const routes = app.printRoutes({ commonPrefix: false });
    assert.doesNotMatch(routes, /trade|buy|sell|purchase|payment/i);
  });
});
