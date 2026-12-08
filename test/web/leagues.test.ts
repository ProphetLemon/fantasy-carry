/**
 * Private league pages (odd/tasks/m4-public-beta.md S1, rules L1–L8; league parts of S2 and S3): the leagues of a
 * competition and the create form, the league page (ranking, members, owner controls), the invite link, leagues in
 * the data export. Everything goes through the HTTP routes; the services of `src/leagues` only seed scenes.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { createLeague, getLeague, joinLeagueByCode, LEAGUE_MAX_MEMBERS } from '../../src/leagues/index.ts';
import type { League } from '../../src/leagues/index.ts';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { seedLec, WEEK1_LOCK } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { Browser, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Clock } from './pages/helpers.ts';

const BEFORE_W1 = new Date('2027-01-10T12:00:00Z');
const AFTER_W1 = new Date(WEEK1_LOCK.getTime() + 6 * 3_600_000);
const BASE_URL = 'http://localhost:3000';

let db: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: BEFORE_W1 };

interface Person {
  browser: Browser;
  userId: number;
  name: string;
}

async function person(name: string, options: { join?: boolean } = {}): Promise<Person> {
  const browser = await signIn(app, name);
  const [user] = await db.sql<{ id: number }[]>`select id from users where display_name = ${name} order by id desc limit 1`;
  assert.ok(user, `user ${name}`);
  if (options.join !== false) assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  return { browser, userId: user.id, name };
}

/** A league owned by `owner`, as the owner sees it (with its invite code). */
async function league(owner: Person, name: string, members: Person[] = []): Promise<League> {
  const created = await createLeague(db.sql, { userId: owner.userId, competitionSlug: 'lec', name, now: clock.now });
  assert.equal(created.ok, true, JSON.stringify(created));
  if (!created.ok) throw new Error('unreachable');
  for (const member of members) {
    const joined = await joinLeagueByCode(db.sql, { userId: member.userId, code: created.league.inviteCode ?? '', now: clock.now });
    assert.equal(joined.ok, true, JSON.stringify(joined));
  }
  return created.league;
}

async function asOwner(owner: Person, leagueId: number): Promise<League> {
  const found = await getLeague(db.sql, { userId: owner.userId, leagueId });
  assert.equal(found.ok, true);
  if (!found.ok) throw new Error('unreachable');
  return found.league;
}

async function rows(table: 'leagues' | 'league_members' | 'competition_members'): Promise<string> {
  return JSON.stringify(await db.sql.unsafe(`select * from ${table} order by 1, 2, 3`));
}

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');
const pageOf = (person: Person, id: number, query = '') => person.browser.get(`/c/lec/leagues/${id}?lang=en${query}`);

before(async () => {
  db = await createTestDb({ migrate: true });
  seed = await seedLec(db.sql);
  app = await startApp(db.sql, clock, {}, { rateLimits: { mutation: { max: 1_000_000, timeWindow: 60_000 } } });
});

after(async () => {
  await app?.close();
  await db?.cleanup();
});

describe('leagues of a competition: list and create (L1, L3, L5)', () => {
  test('the ranking page links to the leagues, and the leagues page lists mine with the create form', async () => {
    const ana = await person('List Ana');
    const mine = await league(ana, 'Ana and friends');
    const other = await league(await person('List Other'), 'Somebody else league');

    const ranking = await ana.browser.get('/c/lec/ranking?lang=en');
    assert.match(ranking.body, /<a href="\/c\/lec\/leagues"[^>]*>/);

    const res = await ana.browser.get('/c/lec/leagues?lang=en');
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body.match(/<h1[ >]/g)?.length, 1);
    const text = textOf(res.body);
    assert.ok(text.includes('Ana and friends'));
    assert.ok(!text.includes('Somebody else league'), 'a league I am not in is never listed');
    assert.match(res.body, new RegExp(`<a [^>]*href="/c/lec/leagues/${mine.id}"`));
    assert.doesNotMatch(res.body, new RegExp(`/c/lec/leagues/${other.id}"`));
    assert.ok(!res.body.includes(mine.inviteCode ?? 'x'), 'the list never shows an invite code');
    assert.match(res.body, /<form[^>]*method="post"[^>]*action="\/c\/lec\/leagues"/);
    assert.match(res.body, /<input[^>]*name="name"[^>]*>/);
    assert.match(res.body, /name="_csrf"/);
    // The competition tabs stay as they are, with Ranking as the current one.
    assert.match(res.body, /<a href="\/c\/lec\/ranking" aria-current="page">/);
  });

  test('the ranking page of a viewer who is not a member stays as it was: no switch to the leagues', async () => {
    const viewer = await person('List Viewer', { join: false });
    const res = await viewer.browser.get('/c/lec/ranking?lang=en');
    assert.equal(res.statusCode, 200);
    assert.doesNotMatch(res.body, /\/c\/lec\/leagues/);
    assert.match(res.body, /<table class="table table-rank">/);
  });

  test('signed-out visitors and non-members of the competition never see the page', async () => {
    const anonymous = await app.inject({ method: 'GET', url: '/c/lec/leagues' });
    assert.equal(anonymous.statusCode, 303);
    assert.equal(anonymous.headers.location, '/');
    const outsider = await person('List Outsider', { join: false });
    const res = await outsider.browser.get('/c/lec/leagues');
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/competitions');
    const post = await outsider.browser.post('/c/lec/leagues', { name: 'Not a member' });
    assert.equal(post.statusCode, 303);
    assert.equal(post.headers.location, '/competitions');
    assert.equal((await db.sql`select 1 from leagues where name = 'Not a member'`).length, 0);
  });

  test('creating a league makes me its owner and opens its page', async () => {
    const bea = await person('Create Bea');
    const res = await bea.browser.post('/c/lec/leagues', { name: '  Bea & <b>co</b>  ' });
    assert.equal(res.statusCode, 303, res.body);
    const location = String(res.headers.location);
    assert.match(location, /^\/c\/lec\/leagues\/\d+$/);
    const page = await bea.browser.get(`${location}?lang=en`);
    assert.equal(page.statusCode, 200);
    assert.ok(textOf(page.body).includes('Bea & <b>co</b>'), 'the trimmed name is shown as plain text');
    assert.ok(!page.body.includes('<b>co</b>'), 'the name is escaped');
    const [row] = await db.sql<{ name: string }[]>`select name from leagues where id = ${Number(location.split('/').at(-1))}`;
    assert.equal(row?.name, 'Bea & <b>co</b>');
  });

  test('an invalid name is refused with the reason in words and nothing is stored', async () => {
    const cai = await person('Create Cai');
    const before = await rows('leagues');
    for (const name of ['ab', '   ', 'x'.repeat(41)]) {
      const res = await cai.browser.post('/c/lec/leagues?lang=en', { name });
      assert.equal(res.statusCode, 422, name);
      assert.ok(textOf(res.body).includes(en['leagues.error.INVALID_NAME']), name);
      assert.match(res.body, /role="alert"/);
    }
    const spanish = await cai.browser.post('/c/lec/leagues?lang=es', { name: 'ab' });
    assert.ok(textOf(spanish.body).includes(es['leagues.error.INVALID_NAME']));
    assert.equal(await rows('leagues'), before);
  });

  test('a sixth league in the same competition is refused (L3) and nothing is stored', async () => {
    const dan = await person('Create Dan');
    for (let i = 1; i <= 5; i++) {
      assert.equal((await dan.browser.post('/c/lec/leagues', { name: `Dan league ${i}` })).statusCode, 303);
    }
    const before = await rows('leagues');
    const res = await dan.browser.post('/c/lec/leagues?lang=en', { name: 'Dan league 6' });
    assert.equal(res.statusCode, 409);
    assert.ok(textOf(res.body).includes(fill(en['leagues.error.TOO_MANY_LEAGUES'], { max: '5' })));
    assert.equal(await rows('leagues'), before);
    // At the cap the page says so instead of offering the form.
    const page = await dan.browser.get('/c/lec/leagues?lang=en');
    assert.ok(textOf(page.body).includes(fill(en['leagues.capReached'], { max: '5' })));
    assert.doesNotMatch(page.body, /<input[^>]*name="name"/);
  });
});

describe('league tiles and crests (E6)', () => {
  test('the create form sits in a closed disclosure that a refused name opens, without JavaScript', async () => {
    const gil = await person('Tile Gil');
    const closed = await gil.browser.get('/c/lec/leagues?lang=en');
    assert.match(closed.body, /<details>\s*<summary>[\s\S]*?<\/summary>\s*<form[^>]*action="\/c\/lec\/leagues"/);
    const refused = await gil.browser.post('/c/lec/leagues?lang=en', { name: 'ab' });
    assert.match(refused.body, /<details open>/);
  });

  test('a tile names the league with a monogram of its own and lists only that league members', async () => {
    const hal = await person('Tile Hal');
    await league(hal, 'Quiet Otters');
    await person('Tile Stranger');
    const res = await hal.browser.get('/c/lec/leagues?lang=en');
    assert.match(res.body, /<svg class="rk-crest rk-c\d"[^>]*aria-hidden="true"[\s\S]*?>QO<\/text>/);
    assert.ok(textOf(res.body).includes('Tile Hal'));
    assert.ok(textOf(res.body).includes(fill(en['rk.openSeats'], { count: '19' })), 'the open seats are said in words');
    assert.ok(!textOf(res.body).includes('Tile Stranger'));
  });
});

describe('league tiles: numbers of their own (E6)', () => {
  test('the viewer points appear once; each tile says the distance to a rival, or that there is none', async () => {
    const ivy = await person('Solo Ivy');
    await league(ivy, 'Alone one');
    await league(ivy, 'Alone two');
    const res = await ivy.browser.get('/c/lec/leagues?lang=en');
    assert.equal(res.body.match(/class="rk-total"/g)?.length, 1);
    assert.equal(textOf(res.body).split(en['ranking.yourPoints']).length - 1, 1);
    assert.equal(textOf(res.body).split(en['rk.alone']).length - 1, 2);
  });
});

describe('join with a code (E6)', () => {
  test('the leagues page offers the form, and a code or a whole invite link leads to the confirmation page', async () => {
    const owner = await person('Code Form Owner');
    const mine = await league(owner, 'Code form league');
    const code = mine.inviteCode ?? '';
    const guest = await person('Code Form Guest');
    const page = await guest.browser.get('/c/lec/leagues?lang=en');
    assert.match(page.body, /<form[^>]*method="post"[^>]*action="\/leagues\/join"[\s\S]*?name="_csrf"[\s\S]*?<input[^>]*name="code"/);
    for (const typed of [code, `  ${code}  `, `http://localhost:3000/leagues/join/${code}`, `https://example.test/leagues/join/${code}/?x=1`]) {
      const res = await guest.browser.post('/leagues/join', { code: typed });
      assert.equal(res.statusCode, 303, typed);
      assert.equal(res.headers.location, `/leagues/join/${code}`, typed);
    }
    assert.equal((await asOwner(owner, mine.id)).members.length, 1, 'the form never joins by itself');
  });

  test('anything that is not a code is refused like an unknown code, and nothing is echoed', async () => {
    const guest = await person('Code Form Wrong');
    for (const typed of ['', 'short', '<script>alert(1)</script>', 'https://evil.example/path']) {
      const res = await guest.browser.post('/leagues/join?lang=en', { code: typed });
      assert.equal(res.statusCode, 404, typed);
      assert.equal(res.headers.location, undefined, typed);
      assert.ok(textOf(res.body).includes(en['leagues.error.INVALID_CODE']), typed);
      assert.ok(!res.body.includes('evil.example') && !res.body.includes('alert(1)'), typed);
    }
  });

  test('the form needs the CSRF token and a session, and the code is never logged', async () => {
    const owner = await person('Code Log Owner');
    const mine = await league(owner, 'Code log league');
    const code = mine.inviteCode ?? 'x';
    assert.equal((await new Browser(app).post('/leagues/join', { code }, { csrf: false })).statusCode, 403);
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const logged = await startApp(db.sql, clock, {}, { logger: { level: 'trace', stream } });
    try {
      const browser = await signIn(logged, 'Code Log Guest');
      assert.equal((await browser.post('/leagues/join', { code })).statusCode, 303);
      const log = lines.join('');
      assert.ok(log.includes('/leagues/join'), 'the route is logged');
      assert.ok(!log.includes(code), 'without the code');
    } finally {
      await logged.close();
    }
  });
});

describe('join with a code: hostile input (verifier regressions)', () => {
  const CODE = 'AAAAAAAAAAAAAAAA';

  /** A form body written by hand, for repeated and percent-encoded fields a form object cannot express. */
  async function postRaw(browser: Browser, fields: string) {
    const payload = `${fields}&_csrf=${encodeURIComponent(await browser.csrfToken())}`;
    const cookie = [...browser.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    return app.inject({ method: 'POST', url: '/leagues/join', payload, headers: { 'content-type': 'application/x-www-form-urlencoded', cookie } });
  }

  test('only a trailing 16-character code is ever redirected to, and only inside the invite path', async () => {
    const { browser } = await person('Hostile Guest');
    for (const typed of [
      '//evil.example/x',
      '../../admin',
      `${CODE}%2Fx`,
      `${CODE}\r\nLocation: //evil`,
      `${CODE}/${'x'.repeat(300)}`,
      '',
    ]) {
      const res = await browser.post('/leagues/join', { code: typed });
      assert.equal(res.statusCode, 404, JSON.stringify(typed));
      assert.equal(res.headers.location, undefined, JSON.stringify(typed));
    }
    const foreign = await browser.post('/leagues/join', { code: `https://evil.example/leagues/join/${CODE}` });
    assert.equal(foreign.statusCode, 303);
    assert.equal(foreign.headers.location, `/leagues/join/${CODE}`);
  });

  test('a repeated or percent-encoded field: the last value counts, decoded once', async () => {
    const { browser } = await person('Hostile Raw Guest');
    for (const fields of [`code=${CODE}&code=x`, `code=${CODE}%2Fx`]) {
      const res = await postRaw(browser, fields);
      assert.equal(res.statusCode, 404, fields);
      assert.equal(res.headers.location, undefined, fields);
    }
    const last = await postRaw(browser, `code=x&code=${CODE}`);
    assert.equal(last.statusCode, 303);
    assert.equal(last.headers.location, `/leagues/join/${CODE}`);
  });

  test('anonymous with a valid CSRF token is sent home and nothing changes', async () => {
    const owner = await person('Anon Token Owner');
    const mine = await league(owner, 'Anon token league');
    // No shipped page hands a signed-out visitor a token, so a test-only route asks the app for one.
    const probed = await startApp(db.sql, clock, {}, {}, (instance) => {
      instance.get('/test-only/csrf', async (_request, reply) => reply.send(reply.csrfToken()));
    });
    try {
      const anonymous = new Browser(probed);
      const token = (await anonymous.get('/test-only/csrf')).body;
      const before = [await rows('league_members'), await rows('competition_members')];
      const res = await anonymous.post('/leagues/join', { code: mine.inviteCode ?? '' }, { csrf: token });
      assert.equal(res.statusCode, 303, 'past the CSRF check, stopped by the missing session');
      assert.equal(res.headers.location, '/');
      assert.deepEqual([await rows('league_members'), await rows('competition_members')], before);
    } finally {
      await probed.close();
    }
  });
});

describe('leagues list: pinned general ranking and gaps (E6)', () => {
  /** The markup of the first card of the row. */
  const firstCard = (html: string) => /<ul class="rk-grid">\s*<li class="rk-card rk-pinned[^"]*">([\s\S]*?)class="rk-card/.exec(html)?.[1] ?? '';

  test('the general ranking is the first card, also for a member of no private league', async () => {
    const solo = await person('Pinned Solo');
    const res = await solo.browser.get('/c/lec/leagues?lang=en');
    assert.match(firstCard(res.body), /<h3><a href="\/c\/lec\/ranking">General ranking<\/a><\/h3>/);
    assert.ok(textOf(res.body).includes(en['leagues.none']), 'still says there is no private league');
  });

  test('it carries my general rank, and a league gap is a plain number, never a doubled minus', async () => {
    clock.now = BEFORE_W1;
    const ace = await person('Gap Ace');
    const rookie = await person('Gap Rookie');
    const lineup = {
      tournamentId: String(seed.tournamentId),
      weekLabel: 'Week 1',
      Top: String(seed.player('Alpha', 'Top')),
      Jungle: String(seed.player('Alpha', 'Jungle')),
      Mid: String(seed.player('Bravo', 'Mid')),
      Bot: String(seed.player('Charlie', 'Bot')),
      Support: String(seed.player('Delta', 'Support')),
      coach: String(seed.team.Charlie),
    };
    assert.equal((await ace.browser.post('/c/lec/lineup', lineup)).statusCode, 200);
    await league(ace, 'Gap league', [rookie]);
    try {
      clock.now = AFTER_W1;
      const general = await rookie.browser.get('/c/lec/ranking?lang=en');
      const rank = /<tr class="is-you">\s*<th scope="row">([^<]+)<\/th>/.exec(general.body)?.[1] ?? assert.fail('no rank');
      const res = await rookie.browser.get('/c/lec/leagues?lang=en');
      assert.match(firstCard(res.body), new RegExp(`class="rk-medal rk-m\\d"><span>${rank}<sup>`));
      assert.match(res.body, new RegExp(`<small>${en['rk.toFirst']}</small> <b>\\d[\\d.]*</b>`));
      assert.doesNotMatch(en['rk.toFirst'], /\d/, 'the card face draws a 1 like an I');
      assert.doesNotMatch(textOf(res.body), /Ahead of 0/, 'nobody is told they are ahead of nobody');
      assert.ok(textOf(res.body).includes(en['rk.allToPlay']));
    } finally {
      clock.now = BEFORE_W1;
    }
  });
});

describe('leagues page: one title and one focal card (E6)', () => {
  const h1 = (html: string) => textOf(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? '').trim();

  test('the band names the section and the view, and its context line matches', async () => {
    const jo = await person('Title Jo');
    const mine = await league(jo, 'Title league');
    for (const [lang, catalog] of [['en', en], ['es', es]] as const) {
      const context = (html: string) => textOf(/<p class="title-context">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '').trim();
      const general = await jo.browser.get(`/c/lec/ranking?lang=${lang}`);
      const leagues = await jo.browser.get(`/c/lec/leagues?lang=${lang}`);
      const one = await jo.browser.get(`/c/lec/leagues/${mine.id}?lang=${lang}`);
      assert.equal(h1(leagues.body), fill(catalog['leagues.heading'], { name: 'LEC' }), lang);
      assert.equal(h1(general.body), fill(catalog['ranking.heading'], { name: 'LEC' }), lang);
      assert.equal(context(general.body), catalog['nav.context.ranking'], lang);
      assert.equal(context(leagues.body), catalog['nav.context.leagues'], lang);
      assert.equal(context(one.body), catalog['nav.context.league'], lang);
      for (const page of [leagues, one]) assert.match(page.body, /<a href="\/c\/lec\/ranking" aria-current="page">/);
    }
  });

  test('before anyone scores no card claims to be my best', async () => {
    const kim = await person('Feature Kim');
    await league(kim, 'Second seat', []);
    await league(await person('Feature Rival'), 'Only guest', [kim]);
    const res = await kim.browser.get('/c/lec/leagues?lang=en');
    assert.doesNotMatch(res.body, /rk-featured|class="rk-best"/);
    // Others in this competition have points, so a newcomer on none can be tied second: that is no silver.
    assert.match(res.body, /<li class="rk-card rk-pinned rk-f0">/);
    assert.doesNotMatch(res.body, /rk-medal rk-m[123]|<li class="rk-card [^"]*rk-f[123]/);
    assert.ok(!textOf(res.body).includes(en['rk.best']));
  });
});

describe('leagues list: one card template (E6)', () => {
  /** The markup of each league card of the row, the general one included. */
  const cards = (html: string) => (html.split('<ul class="rk-grid">')[1] ?? '').split(/(?=<li class="rk-card)/).filter((card) => card.includes('<h3>'));

  test('one role tag in the colour of the role, and one footer with two counts', async () => {
    const lee = await person('Ribbon Lee');
    await league(lee, 'Lee owns this');
    await league(await person('Ribbon Host'), 'Lee visits this', [lee]);
    const res = await lee.browser.get('/c/lec/leagues?lang=en');
    const list = cards(res.body);
    assert.deepEqual(
      list.map((card) => {
        const ribbon = /<span class="rk-ribbon rk-r-(\w+)">([\s\S]*?)<\/span><\/span>/.exec(card);
        return [ribbon?.[1], textOf(ribbon?.[2] ?? '').trim()];
      }),
      [['public', en['rk.public']], ['owner', en['leagues.owner']], ['member', en['rk.member']]],
    );
    for (const card of list) {
      assert.equal(card.match(/class="rk-ribbon /g)?.length, 1);
      assert.match(card, /<div class="rk-seats">[\s\S]*?class="rk-dots"[\s\S]*?<p><b>[^<]+<\/b> <small>[^<]+<\/small><\/p>/);
    }
  });

  test('the points sit in the title band, and the help is docked beside the view toggle', async () => {
    const mo = await person('Slot Mo');
    const res = await mo.browser.get('/c/lec/leagues?lang=en');
    const aside = /<div class="title-aside">([\s\S]*?)<div class="rk-page">/.exec(res.body)?.[1] ?? '';
    assert.match(aside, /class="rk-total"/);
    assert.doesNotMatch(aside, /rk-help/);
    const head = /<div class="rk-head">([\s\S]*?)<section/.exec(res.body)?.[1] ?? '';
    assert.match(head, /<\/nav>\s*<details class="rk-help">\s*<summary class="button button-icon">/);
    assert.ok(textOf(head).includes(en['leagues.intro']));
  });
});

describe('leagues list: the standing is read from the card (E6)', () => {
  test('frames follow my rank, and one league, my best, is marked and says so', async () => {
    clock.now = BEFORE_W1;
    const ace = await person('Best Ace');
    const pal = await person('Best Pal');
    const lineup = {
      tournamentId: String(seed.tournamentId),
      weekLabel: 'Week 1',
      Top: String(seed.player('Alpha', 'Top')),
      Jungle: String(seed.player('Alpha', 'Jungle')),
      Mid: String(seed.player('Bravo', 'Mid')),
      Bot: String(seed.player('Charlie', 'Bot')),
      Support: String(seed.player('Delta', 'Support')),
      coach: String(seed.team.Charlie),
    };
    assert.equal((await ace.browser.post('/c/lec/lineup', lineup)).statusCode, 200);
    await league(pal, 'Hosted by a pal', [ace]);
    await league(ace, 'Hosted by me', [pal]);
    try {
      clock.now = AFTER_W1;
      const res = await ace.browser.get('/c/lec/leagues?lang=en');
      const featured = [...res.body.matchAll(/<li class="rk-card rk-f(\d) [^"]*\brk-featured\b[^"]*">([\s\S]*?)<h3><a [^>]*>([^<]*)<\/a>/g)];
      assert.equal(featured.length, 1);
      assert.deepEqual([featured[0]?.[1], featured[0]?.[3]], ['1', 'Hosted by me'], 'first in both: the one I own');
      assert.equal(res.body.match(/class="rk-best"/g)?.length, 1);
      const cardHtml = res.body.slice(featured[0]?.index ?? 0).split('<li class="rk-card')[1] ?? '';
      assert.match(cardHtml, /class="rk-medal [\s\S]*?<span class="rk-best">/, 'an accent of the medal, not a second tab');
      assert.ok(textOf(cardHtml).includes(en['rk.best']));
      assert.equal(res.body.match(/class="rk-legend"/g)?.length, 1, 'the metals are explained once');
      assert.ok(textOf(res.body).includes(en['rk.legend']));
      assert.equal(res.body.match(/<li class="rk-card rk-f1 /g)?.length, 2, 'both leagues I lead have the first-place metal');
    } finally {
      clock.now = BEFORE_W1;
    }
  });
});

describe('leagues list: the invite slot (E6)', () => {
  test('only a league I can invite to offers it, and it leads to the invite link', async () => {
    const nia = await person('Seat Nia');
    const own = await league(nia, 'Nia invites');
    await league(await person('Seat Host'), 'Nia visits', [nia]);
    const res = await nia.browser.get('/c/lec/leagues?lang=en');
    const slots = [...res.body.matchAll(/<a class="rk-free" href="([^"]+)">([\s\S]*?)<\/a>/g)];
    assert.deepEqual(slots.map((slot) => slot[1]), [`/c/lec/leagues/${own.id}#league-owner-heading`]);
    assert.ok(textOf(slots[0]?.[2] ?? '').includes(fill(en['rk.invite'], { name: 'Nia invites' })));
  });
});

describe('E6 styles stay on E6 pages', () => {
  test('every rule of the ranking and leagues block names a class of its own', async () => {
    const css = (await app.inject({ method: 'GET', url: '/css/ranking.css' })).body;
    const block = css.slice(css.indexOf('E6: ranking and leagues'));
    const bare = block
      .slice(block.indexOf('*/') + 2)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '')
      .replace(/@(media|supports)[^{]+\{/g, '')
      .split('{')
      .slice(0, -1)
      .map((chunk) => chunk.slice(chunk.lastIndexOf('}') + 1).trim())
      .flatMap((selectors) => selectors.split(/,(?![^()]*\))/))
      .map((selector) => selector.trim())
      .filter((selector) => selector && !/\.rk\b|\.rk-|\.table-rank\b|\.member-(list|name)\b/.test(selector));
    assert.deepEqual(bare, []);
  });
});

describe('league page (L4, L8)', () => {
  test('a non-member gets exactly the 404 of a league that does not exist', async () => {
    const owner = await person('Page Owner');
    const stranger = await person('Page Stranger');
    const mine = await league(owner, 'Hidden from strangers');
    await stranger.browser.get('/c/lec/leagues?lang=en'); // the language cookie is set before the two answers compared
    const missing = await stranger.browser.get('/c/lec/leagues/999999?lang=en');
    const foreign = await stranger.browser.get(`/c/lec/leagues/${mine.id}?lang=en`);
    assert.equal(missing.statusCode, 404);
    assert.equal(foreign.statusCode, 404);
    const stable = (html: string) => textOf(html);
    assert.equal(stable(foreign.body), stable(missing.body));
    assert.ok(!foreign.body.includes('Hidden from strangers'));
    assert.deepEqual(Object.keys(foreign.headers).sort(), Object.keys(missing.headers).sort());
    for (const bad of ['abc', '0', '-1', '99999999999', '1e3']) {
      assert.equal((await stranger.browser.get(`/c/lec/leagues/${bad}`)).statusCode, 404, bad);
    }
    // Every action on it answers the same 404 and changes nothing.
    const before = [await rows('leagues'), await rows('league_members')];
    for (const [action, form] of [
      ['leave', {}],
      ['rename', { name: 'Taken over' }],
      ['invite', { confirm: 'yes' }],
      ['remove', { member: String(owner.userId) }],
    ] as const) {
      for (const id of [mine.id, 999999]) {
        const res = await stranger.browser.post(`/c/lec/leagues/${id}/${action}`, form);
        assert.equal(res.statusCode, 404, `${action} ${id}`);
      }
    }
    assert.deepEqual([await rows('leagues'), await rows('league_members')], before);
  });

  test('the ranking has the same points as the general ranking, only for the members, by season and by week', async () => {
    clock.now = BEFORE_W1;
    const eva = await person('Rank Eva');
    const fox = await person('Rank Fox');
    const outsider = await person('Rank Outsider');
    const lineup = {
      tournamentId: String(seed.tournamentId),
      weekLabel: 'Week 1',
      Top: String(seed.player('Alpha', 'Top')),
      Jungle: String(seed.player('Alpha', 'Jungle')),
      Mid: String(seed.player('Bravo', 'Mid')),
      Bot: String(seed.player('Charlie', 'Bot')),
      Support: String(seed.player('Delta', 'Support')),
      coach: String(seed.team.Charlie),
    };
    assert.equal((await eva.browser.post('/c/lec/lineup', lineup)).statusCode, 200);
    assert.equal((await outsider.browser.post('/c/lec/lineup', lineup)).statusCode, 200);
    const mine = await league(eva, 'Points league', [fox]);
    try {
      clock.now = AFTER_W1;
      const general = await eva.browser.get('/c/lec/ranking?lang=en');
      const generalRow = /<tr class="is-you">[\s\S]*?<\/tr>/.exec(general.body)?.[0] ?? '';
      const points = /<td class="num">([^<]+)<\/td>/.exec(generalRow)?.[1] ?? '';
      assert.ok(Number(points.replace(',', '.')) > 0, `Eva scored (${points})`);

      const season = await pageOf(eva, mine.id);
      assert.equal(season.statusCode, 200, season.body);
      const table = /<table class="table table-rank">[\s\S]*?<\/table>/.exec(season.body)?.[0] ?? '';
      const text = textOf(table);
      assert.ok(text.includes('Rank Eva') && text.includes('Rank Fox'));
      assert.ok(!text.includes('Rank Outsider'), 'only the members are ranked');
      const mineRow = /<tr class="is-you">[\s\S]*?<\/tr>/.exec(table)?.[0] ?? '';
      assert.equal(/<th scope="row">([^<]+)<\/th>/.exec(mineRow)?.[1], '1');
      assert.equal(/<td class="num">([^<]+)<\/td>/.exec(mineRow)?.[1], points, 'same points as the general ranking');
      assert.equal(table.match(/<tr[ >]/g)?.length, 3, 'a header row and one row per member');

      // Per week: locked weeks only, linked from the page.
      const weekHref = `/c/lec/leagues/${mine.id}?t=${seed.tournamentId}&amp;w=Week%201`;
      assert.ok(season.body.includes(weekHref), 'week 1 is offered');
      assert.ok(!season.body.includes('w=Week%202'), 'an open week is not offered');
      const week = await pageOf(eva, mine.id, `&t=${seed.tournamentId}&w=Week%201`);
      assert.equal(week.statusCode, 200);
      const weekTable = /<table class="table table-rank">[\s\S]*?<\/table>/.exec(week.body)?.[0] ?? '';
      const weekRow = /<tr class="is-you">[\s\S]*?<\/tr>/.exec(weekTable)?.[0] ?? '';
      assert.equal(/<td class="num">([^<]+)<\/td>/.exec(weekRow)?.[1], points, 'week 1 is the only scored week');
      assert.ok(textOf(weekTable).includes(fill(en['league.caption.week'], { week: 'Week 1' })));
      assert.equal((await pageOf(eva, mine.id, `&t=${seed.tournamentId}&w=Week%2099`)).statusCode, 404);
      assert.equal((await pageOf(eva, mine.id, `&t=${seed.tournamentId}&w=Week%202`)).statusCode, 404, 'not locked yet');
      assert.equal((await pageOf(eva, mine.id, '&t=abc&w=Week%201')).statusCode, 404);
      // The general ranking does not change (L8).
      const again = await eva.browser.get('/c/lec/ranking?lang=en');
      assert.ok(textOf(again.body).includes('Rank Outsider'));
    } finally {
      clock.now = BEFORE_W1;
    }
  });

  test('the owner sees the invite link and the controls; a member sees neither', async () => {
    const owner = await person('View Owner');
    const member = await person('View Member');
    const mine = await league(owner, 'Controls league', [member]);
    const link = `${BASE_URL}/leagues/join/${mine.inviteCode}`;

    const ownerPage = await pageOf(owner, mine.id);
    assert.equal(ownerPage.statusCode, 200);
    assert.equal(ownerPage.headers['cache-control'], 'no-store');
    assert.ok(ownerPage.body.includes(`value="${link}"`), 'the full invite URL, selectable without JavaScript');
    assert.match(ownerPage.body, /<input[^>]*id="invite-link"[^>]*readonly/);
    assert.match(ownerPage.body, /<button[^>]*data-copy="invite-link"[^>]*hidden/);
    for (const action of ['invite', 'rename', 'remove', 'leave']) {
      assert.ok(ownerPage.body.includes(`action="/c/lec/leagues/${mine.id}/${action}"`), action);
    }
    assert.match(ownerPage.body, /<input[^>]*type="checkbox"[^>]*name="confirm"[^>]*required/);
    const ownerText = textOf(ownerPage.body);
    assert.ok(ownerText.includes('View Owner') && ownerText.includes('View Member'));
    assert.ok(ownerText.includes(en['leagues.owner']));
    // The owner cannot remove themselves: one remove form, for the other member.
    assert.equal(ownerPage.body.match(/name="member"/g)?.length, 1);
    assert.match(ownerPage.body, new RegExp(`name="member" value="${member.userId}"`));

    const memberPage = await pageOf(member, mine.id);
    assert.equal(memberPage.statusCode, 200);
    assert.ok(!memberPage.body.includes(mine.inviteCode ?? 'x'), 'a member never sees the invite code');
    assert.doesNotMatch(memberPage.body, /leagues\/join\//);
    for (const action of ['invite', 'rename', 'remove']) {
      assert.ok(!memberPage.body.includes(`/c/lec/leagues/${mine.id}/${action}"`), action);
    }
    assert.ok(memberPage.body.includes(`action="/c/lec/leagues/${mine.id}/leave"`));
    assert.doesNotMatch(memberPage.body, /name="member"/);
    assert.ok(textOf(memberPage.body).includes('Controls league'));
    // No avatars, as in the rankings (the shell's competition logo, ADR 0015, is the only image allowed).
    assert.doesNotMatch(memberPage.body.replace(/<img [^>]*src="\/competitions\/[^"]+"[^>]*>/g, ''), /<img /);
  });

  test('a league of another competition slug is not served under this one', async () => {
    const owner = await person('Slug Owner');
    const mine = await league(owner, 'Slug league');
    assert.equal((await owner.browser.get(`/c/nope/leagues/${mine.id}`)).statusCode, 404);
  });
});

describe('owner actions (L2, L5, L6)', () => {
  test('a member is refused every owner action with 403 and nothing changes', async () => {
    const owner = await person('Guard Owner');
    const member = await person('Guard Member');
    const third = await person('Guard Third');
    const mine = await league(owner, 'Guarded league', [member, third]);
    const before = [await rows('leagues'), await rows('league_members')];
    for (const [action, form] of [
      ['rename', { name: 'Hijacked' }],
      ['invite', { confirm: 'yes' }],
      ['remove', { member: String(third.userId) }],
      ['remove', { member: String(owner.userId) }],
    ] as const) {
      const res = await member.browser.post(`/c/lec/leagues/${mine.id}/${action}?lang=en`, form);
      assert.equal(res.statusCode, 403, `${action}: ${res.statusCode}`);
      assert.ok(textOf(res.body).includes(en['leagues.error.NOT_OWNER']), action);
      assert.ok(!res.body.includes(mine.inviteCode ?? 'x'), `${action}: the code stays hidden`);
    }
    assert.deepEqual([await rows('leagues'), await rows('league_members')], before);
  });

  test('rename: the owner changes the name; an invalid name is refused', async () => {
    const owner = await person('Rename Owner');
    const mine = await league(owner, 'Old name');
    const ok = await owner.browser.post(`/c/lec/leagues/${mine.id}/rename`, { name: ' New name ' });
    assert.equal(ok.statusCode, 303);
    assert.equal(ok.headers.location, `/c/lec/leagues/${mine.id}?renamed=1`);
    const page = await pageOf(owner, mine.id, '&renamed=1');
    assert.ok(textOf(page.body).includes('New name'));
    assert.ok(textOf(page.body).includes(en['league.renamed']));
    assert.equal((await asOwner(owner, mine.id)).name, 'New name');

    const bad = await owner.browser.post(`/c/lec/leagues/${mine.id}/rename?lang=en`, { name: 'xy' });
    assert.equal(bad.statusCode, 422);
    assert.ok(textOf(bad.body).includes(en['leagues.error.INVALID_NAME']));
    assert.equal((await asOwner(owner, mine.id)).name, 'New name');
  });

  test('regenerating the code needs the confirmation and makes the old link stop working', async () => {
    const owner = await person('Regen Owner');
    const guest = await person('Regen Guest');
    const mine = await league(owner, 'Regen league');
    const oldCode = mine.inviteCode ?? '';

    const unconfirmed = await owner.browser.post(`/c/lec/leagues/${mine.id}/invite?lang=en`, {});
    assert.equal(unconfirmed.statusCode, 422);
    assert.ok(textOf(unconfirmed.body).includes(en['leagues.error.CONFIRM']));
    assert.equal((await asOwner(owner, mine.id)).inviteCode, oldCode);

    const res = await owner.browser.post(`/c/lec/leagues/${mine.id}/invite`, { confirm: 'yes' });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, `/c/lec/leagues/${mine.id}?regenerated=1`);
    const newCode = (await asOwner(owner, mine.id)).inviteCode ?? '';
    assert.notEqual(newCode, oldCode);
    const page = await pageOf(owner, mine.id, '&regenerated=1');
    assert.ok(page.body.includes(`${BASE_URL}/leagues/join/${newCode}`));
    assert.ok(!page.body.includes(oldCode));
    assert.ok(textOf(page.body).includes(en['league.regenerated']));

    // The old link: INVALID_CODE on the page and on the join itself.
    const oldPage = await guest.browser.get(`/leagues/join/${oldCode}?lang=en`);
    assert.equal(oldPage.statusCode, 404);
    assert.ok(textOf(oldPage.body).includes(en['leagues.error.INVALID_CODE']));
    const oldJoin = await guest.browser.post(`/leagues/join/${oldCode}?lang=en`, {});
    assert.equal(oldJoin.statusCode, 404);
    assert.ok(textOf(oldJoin.body).includes(en['leagues.error.INVALID_CODE']));
    assert.equal((await asOwner(owner, mine.id)).members.length, 1);
    const spanish = await guest.browser.post(`/leagues/join/${oldCode}?lang=es`, {});
    assert.ok(textOf(spanish.body).includes(es['leagues.error.INVALID_CODE']));
    // The new one works.
    assert.equal((await guest.browser.post(`/leagues/join/${newCode}`, {})).statusCode, 303);
  });

  test('remove: the owner removes a member, who then gets the 404; the owner cannot remove themselves', async () => {
    const owner = await person('Remove Owner');
    const member = await person('Remove Member');
    const mine = await league(owner, 'Remove league', [member]);
    const self = await owner.browser.post(`/c/lec/leagues/${mine.id}/remove?lang=en`, { member: String(owner.userId) });
    assert.equal(self.statusCode, 422);
    assert.ok(textOf(self.body).includes(en['leagues.error.CANNOT_REMOVE_SELF']));
    assert.equal((await asOwner(owner, mine.id)).members.length, 2);

    const res = await owner.browser.post(`/c/lec/leagues/${mine.id}/remove`, { member: String(member.userId) });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, `/c/lec/leagues/${mine.id}?removed=1`);
    assert.deepEqual((await asOwner(owner, mine.id)).members.map((m) => m.userId), [owner.userId]);
    assert.equal((await pageOf(member, mine.id)).statusCode, 404);
    // Removing someone who is not (or no longer) there, or a malformed id, changes nothing.
    for (const value of [String(member.userId), 'abc', '']) {
      const again = await owner.browser.post(`/c/lec/leagues/${mine.id}/remove?lang=en`, { member: value });
      assert.equal(again.statusCode, 422, value);
      assert.ok(textOf(again.body).includes(en['leagues.error.NOT_MEMBER']), value);
    }
    assert.equal((await asOwner(owner, mine.id)).members.length, 1);
  });

  test('leave: a member leaves; when the owner leaves the oldest member owns it; the last one out deletes it', async () => {
    const owner = await person('Leave Owner');
    const second = await person('Leave Second');
    const third = await person('Leave Third');
    const mine = await league(owner, 'Departures club', [second, third]);

    const res = await third.browser.post(`/c/lec/leagues/${mine.id}/leave`, {});
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/c/lec/leagues?left=1');
    const list = await third.browser.get('/c/lec/leagues?lang=en&left=1');
    assert.ok(textOf(list.body).includes(en['leagues.left']));
    assert.ok(!textOf(list.body).includes('Departures club'));
    assert.equal((await pageOf(third, mine.id)).statusCode, 404);
    // Leaving a league keeps the competition membership.
    assert.equal((await third.browser.get('/c/lec/leagues')).statusCode, 200);

    assert.equal((await owner.browser.post(`/c/lec/leagues/${mine.id}/leave`, {})).statusCode, 303);
    const inherited = await pageOf(second, mine.id);
    assert.equal(inherited.statusCode, 200);
    assert.ok(inherited.body.includes('/leagues/join/'), 'the oldest member is the owner now and sees the link');

    assert.equal((await second.browser.post(`/c/lec/leagues/${mine.id}/leave`, {})).statusCode, 303);
    assert.equal((await db.sql`select 1 from leagues where id = ${mine.id}`).length, 0);
  });
});

describe('invite link (L2, L3, L5, L8)', () => {
  test('the confirmation page names the competition and never the league or its members', async () => {
    const owner = await person('Invite Owner Zed');
    const guest = await person('Invite Guest');
    const mine = await league(owner, 'Secret name league');
    const res = await guest.browser.get(`/leagues/join/${mine.inviteCode}?lang=en`);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers['cache-control'], 'no-store');
    const text = textOf(res.body);
    assert.ok(!text.includes('Secret name league'), 'no league name before joining');
    assert.ok(!text.includes('Invite Owner Zed'), 'no member names before joining');
    assert.ok(!res.body.includes(`/c/lec/leagues/${mine.id}`), 'no league id before joining');
    assert.ok(text.includes(fill(en['join.text'], { name: 'LEC' })));
    assert.ok(!text.includes(fill(en['join.alsoCompetition'], { name: 'LEC' })), 'the guest is already in the competition');
    assert.match(res.body, new RegExp(`<form[^>]*method="post"[^>]*action="/leagues/join/${mine.inviteCode}"`));
    assert.match(res.body, /name="_csrf"/);
    // Opening the link joins nothing.
    assert.equal((await asOwner(owner, mine.id)).members.length, 1);
    // A member who opens the link goes straight to the league.
    const back = await owner.browser.get(`/leagues/join/${mine.inviteCode}`);
    assert.equal(back.statusCode, 303);
    assert.equal(back.headers.location, `/c/lec/leagues/${mine.id}`);
  });

  test('joining takes me to the league; a user outside the competition is told and joins it too (L2)', async () => {
    const owner = await person('Join Owner');
    const newcomer = await person('Join Newcomer', { join: false });
    const mine = await league(owner, 'Open door league');
    const page = await newcomer.browser.get(`/leagues/join/${mine.inviteCode}?lang=en`);
    assert.equal(page.statusCode, 200);
    assert.ok(textOf(page.body).includes(fill(en['join.alsoCompetition'], { name: 'LEC' })));
    const spanish = await newcomer.browser.get(`/leagues/join/${mine.inviteCode}?lang=es`);
    assert.ok(textOf(spanish.body).includes(fill(es['join.alsoCompetition'], { name: 'LEC' })));
    assert.equal((await db.sql`select 1 from competition_members where user_id = ${newcomer.userId}`).length, 0);

    const res = await newcomer.browser.post(`/leagues/join/${mine.inviteCode}`, {});
    assert.equal(res.statusCode, 303, res.body);
    assert.equal(res.headers.location, `/c/lec/leagues/${mine.id}`);
    assert.equal((await db.sql`select 1 from competition_members where user_id = ${newcomer.userId}`).length, 1);
    const league1 = await pageOf(newcomer, mine.id);
    assert.equal(league1.statusCode, 200);
    assert.ok(textOf(league1.body).includes('Open door league'));
    // The welcome pack comes with the competition membership, as on a normal join.
    assert.equal((await db.sql`select 1 from packs where user_id = ${newcomer.userId} and source = 'welcome'`).length, 1);
    // Joining twice is harmless.
    assert.equal((await newcomer.browser.post(`/leagues/join/${mine.inviteCode}`, {})).statusCode, 303);
    assert.equal((await asOwner(owner, mine.id)).members.length, 2);
  });

  test('a full league refuses the join in words (en/es) and the user does not join the competition either', async () => {
    const owner = await person('Full Owner');
    const mine = await league(owner, 'Full league');
    for (let i = 2; i <= LEAGUE_MAX_MEMBERS; i++) {
      const [user] = await db.sql<{ id: number }[]>`insert into users (display_name) values (${`Full filler ${i}`}) returning id`;
      const joined = await joinLeagueByCode(db.sql, { userId: user!.id, code: mine.inviteCode ?? '', now: clock.now });
      assert.equal(joined.ok, true);
    }
    const late = await person('Full Latecomer', { join: false });
    const before = [await rows('league_members'), await rows('competition_members')];
    const res = await late.browser.post(`/leagues/join/${mine.inviteCode}?lang=en`, {});
    assert.equal(res.statusCode, 409);
    assert.ok(textOf(res.body).includes(fill(en['leagues.error.FULL'], { max: '20' })));
    assert.ok(!textOf(res.body).includes('Full league'), 'still no league name');
    const spanish = await late.browser.post(`/leagues/join/${mine.inviteCode}?lang=es`, {});
    assert.ok(textOf(spanish.body).includes(fill(es['leagues.error.FULL'], { max: '20' })));
    assert.deepEqual([await rows('league_members'), await rows('competition_members')], before);
  });

  test('a user already in five leagues of the competition is refused in words', async () => {
    const busy = await person('Busy Bee');
    for (let i = 1; i <= 5; i++) await league(busy, `Busy league ${i}`);
    const mine = await league(await person('Busy Host'), 'Sixth league');
    const before = await rows('league_members');
    const res = await busy.browser.post(`/leagues/join/${mine.inviteCode}?lang=en`, {});
    assert.equal(res.statusCode, 409);
    assert.ok(textOf(res.body).includes(fill(en['leagues.error.TOO_MANY_LEAGUES'], { max: '5' })));
    const spanish = await busy.browser.post(`/leagues/join/${mine.inviteCode}?lang=es`, {});
    assert.ok(textOf(spanish.body).includes(fill(es['leagues.error.TOO_MANY_LEAGUES'], { max: '5' })));
    assert.equal(await rows('league_members'), before);
  });

  test('unknown and malformed codes answer the same "not valid" page', async () => {
    const guest = await person('Code Guest');
    // Longer than the router accepts for one path segment: the app's own 404, before any handler.
    assert.equal((await guest.browser.get(`/leagues/join/${'x'.repeat(200)}`)).statusCode, 404);
    for (const code of ['AAAAAAAAAAAAAAAA', 'short', 'x'.repeat(64), '%3Cscript%3E']) {
      const res = await guest.browser.get(`/leagues/join/${code}?lang=en`);
      assert.equal(res.statusCode, 404, code);
      assert.ok(textOf(res.body).includes(en['leagues.error.INVALID_CODE']), code);
      assert.doesNotMatch(res.body, /<form[^>]*action="\/leagues\/join/);
      assert.equal((await guest.browser.post(`/leagues/join/${code}`, {})).statusCode, 404, code);
    }
  });

  test('a signed-out visitor is offered the sign-in buttons that return here; nothing about the league (S6a replaced "open the link again")', async () => {
    const owner = await person('Anon Owner');
    const mine = await league(owner, 'Anon league');
    for (const code of [mine.inviteCode ?? '', 'AAAAAAAAAAAAAAAA']) {
      const res = await app.inject({ method: 'GET', url: `/leagues/join/${code}?lang=en` });
      assert.equal(res.statusCode, 200, 'a valid and an unknown code look the same when signed out');
      const text = textOf(res.body);
      assert.ok(text.includes(en['join.signIn']));
      assert.ok(!text.includes('Anon league') && !text.includes('LEC'));
      assert.doesNotMatch(res.body, /<text[ >]/, 'the sealed crest carries no initials');
      assert.doesNotMatch(res.body, /<form[^>]*action="\/leagues\/join/);
      assert.match(res.body, new RegExp(`<a class="button[^"]*" href="/auth/discord\\?return=${encodeURIComponent(`/leagues/join/${code}`)}">`));
    }
    const spanish = await app.inject({ method: 'GET', url: `/leagues/join/${mine.inviteCode}?lang=es` });
    assert.ok(textOf(spanish.body).includes(es['join.signIn']));
    // No return path is accepted from the URL: nothing in the page or the headers echoes it.
    const crafted = await app.inject({ method: 'GET', url: `/leagues/join/${mine.inviteCode}?next=https://evil.example&return=//evil.example` });
    assert.ok(!crafted.body.includes('evil.example'));
    assert.equal(crafted.headers.location, undefined);
    // Signed out, the POST is refused before anything happens (CSRF first, then the session).
    const post = await new Browser(app).post(`/leagues/join/${mine.inviteCode}`, {}, { csrf: false });
    assert.equal(post.statusCode, 403);
    assert.equal((await asOwner(owner, mine.id)).members.length, 1);
  });

  test('the request log never contains an invite code', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const logged = await startApp(db.sql, clock, {}, { logger: { level: 'trace', stream } });
    try {
      const owner = await person('Log Owner');
      const mine = await league(owner, 'Log league');
      const browser = await signIn(logged, 'Log Guest');
      assert.equal((await browser.get(`/leagues/join/${mine.inviteCode}`)).statusCode, 200);
      assert.equal((await browser.post(`/leagues/join/${mine.inviteCode}`, {})).statusCode, 303);
      const log = lines.join('');
      assert.ok(log.includes('/leagues/join/'), 'the route is logged');
      assert.ok(!log.includes(mine.inviteCode ?? 'x'), 'without the code');
    } finally {
      await logged.close();
    }
  });

  test('unusual spellings of the invite URL never log the code either (M4-4 advisory A1)', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const logged = await startApp(db.sql, clock, {}, { logger: { level: 'trace', stream } });
    try {
      const owner = await person('Spelling Owner');
      const mine = await league(owner, 'Spelling league');
      const code = mine.inviteCode ?? 'x';
      const browser = await signIn(logged, 'Spelling Guest');
      for (const url of [
        `/leagues/%6Aoin/${code}`,
        `/%6Ceagues/join/${code}`,
        `//leagues/join/${code}`,
        `/leagues//join/${code}`,
        `/LEAGUES/join/${code}`,
        `/leagues%2Fjoin%2F${code}`,
      ]) {
        await browser.get(url);
      }
      assert.ok(!lines.join('').includes(code), 'no spelling of the invite URL logs the code');
    } finally {
      await logged.close();
    }
  });
});

describe('leagues in the data export (S3)', () => {
  test('the file lists my own memberships and nothing about the other members', async () => {
    clock.now = BEFORE_W1;
    const me = await person('Export Mine');
    const other = await person('Qwertz Othermember');
    const owned = await league(me, 'My exported league', [other]);
    const joined = await league(other, 'Their league I joined', [me]);
    const foreign = await league(other, 'A league without me');

    const res = await me.browser.get('/account/export.json');
    assert.equal(res.statusCode, 200, res.body);
    const data = res.json() as { leagues: Record<string, unknown>[] };
    assert.deepEqual(data.leagues, [
      { id: owned.id, name: 'My exported league', competition: 'lec', joinedAt: clock.now.toISOString(), isOwner: true },
      { id: joined.id, name: 'Their league I joined', competition: 'lec', joinedAt: clock.now.toISOString(), isOwner: false },
    ]);
    assert.ok(!res.body.includes('Qwertz Othermember'), 'no other member is named');
    assert.ok(!res.body.includes('A league without me'));
    assert.ok(!res.body.includes(owned.inviteCode ?? 'x'), 'invite codes are not exported');
    assert.ok(!data.leagues.some((entry) => entry.id === foreign.id));
    assert.doesNotMatch(JSON.stringify(data.leagues), /member|user/i);

    const loner = await person('Export Leagueless');
    assert.deepEqual(((await loner.browser.get('/account/export.json')).json() as { leagues: unknown[] }).leagues, []);
  });

  test('the Account page says the download includes the leagues', async () => {
    const me = await person('Export Reader');
    assert.match(textOf((await me.browser.get('/account?lang=en')).body), /leagues/);
    assert.match(textOf((await me.browser.get('/account?lang=es')).body), /ligas/);
  });
});
