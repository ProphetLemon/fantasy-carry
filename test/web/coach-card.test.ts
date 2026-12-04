/** S3/S4 (coach card): the coach slot shows the team as title and the head coach or the staff as subtitle. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { en } from '../../src/web/i18n/en.ts';
import { es } from '../../src/web/i18n/es.ts';
import { createTestDb } from '../helpers/db.ts';
import type { TestDb } from '../helpers/db.ts';
import { addRosterCoaches, setHeadCoachEvents } from '../game/staff/staff-seed.ts';
import { seedLec } from '../lineups/seed.ts';
import type { Seed } from '../lineups/seed.ts';
import { pickerOptions, signIn, startApp, textOf } from './pages/helpers.ts';
import type { Browser, Clock } from './pages/helpers.ts';

/** Week 1 is over, week 2 (lock 2027-01-24) is the current one and still open. */
const WEEK2_OPEN = new Date('2027-01-19T12:00:00Z');

let testDb: TestDb;
let seed: Seed;
let app: FastifyInstance;
const clock: Clock = { now: WEEK2_OPEN };
let counter = 0;

/** A member with a draft lineup for `week` whose only card is the coach slot. */
async function coachMember(team: 'Alpha' | 'Bravo' | 'Charlie', week = seed.week2): Promise<Browser> {
  const browser = await signIn(app, `coach-user-${counter++}`);
  assert.equal((await browser.post('/competitions/lec/join', {})).statusCode, 303);
  const res = await browser.post('/c/lec/lineup', {
    tournamentId: String(week.tournamentId),
    weekLabel: week.weekLabel,
    Top: '',
    Jungle: '',
    Mid: '',
    Bot: '',
    Support: '',
    coach: String(seed.team[team]),
  });
  assert.equal(res.statusCode, 200, res.body);
  return browser;
}

const resultsPath = (week: { tournamentId: number; weekLabel: string }) =>
  `/c/lec/weeks/${week.tournamentId}/${encodeURIComponent(week.weekLabel)}`;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  // Alpha: head coach Mithy (until 2027-01-26) and the roster agrees.
  await addRosterCoaches(testDb.sql, seed, 'Alpha', ['Pad', 'Mithy', 'Duffman']);
  await setHeadCoachEvents(testDb.sql, seed, 'Alpha', [
    { name: 'Mithy', direction: 'join', date: '2027-01-10' },
    { name: 'Mithy', direction: 'leave', date: '2027-01-26' },
  ]);
  // Bravo: the events say Nukeduck, the roster lists Kamikaze and Lopon.
  await addRosterCoaches(testDb.sql, seed, 'Bravo', ['Lopon', 'Kamikaze']);
  await setHeadCoachEvents(testDb.sql, seed, 'Bravo', [{ name: 'Nukeduck', direction: 'join', date: '2026-05-11' }]);
  // Charlie: no coaches in the roster at all.
  app = await startApp(testDb.sql, clock);
});

after(async () => {
  await app?.close();
  await testDb?.cleanup();
});

const catalogs = [
  ['en', en, 'Coach: Mithy', 'Coaching staff: Kamikaze · Lopon'],
  ['es', es, 'Entrenador: Mithy', 'Cuerpo técnico: Kamikaze · Lopon'],
] as const;

/** The chosen card of the coach picker: the checked radio and the text of its card. */
async function chosenCoach(browser: Browser, lang: string) {
  const html = (await browser.get(`/c/lec/lineup?lang=${lang}`)).body;
  return pickerOptions(html, 'coach')?.find((option) => option.selected) ?? assert.fail('no coach card is chosen');
}

describe('coach card subtitle on the lineup builder (S3, S4)', () => {
  for (const [lang, catalog, head, staff] of catalogs) {
    test(`${lang}: head coach in the roster -> "${head}", team stays the card`, async () => {
      const browser = await coachMember('Alpha');
      const card = await chosenCoach(browser, lang);
      assert.ok(card.text.includes(head), card.text);
      assert.ok(!card.text.includes(catalog['slot.Coach'] + ': Pad'), 'only the head coach is named');
      assert.equal(card.value, String(seed.team.Alpha));
      assert.match(card.html, /<span class="card-name">Alpha<\/span>/, 'the team name is still the card');
    });

    test(`${lang}: roster disagrees with the events -> "${staff}"`, async () => {
      const browser = await coachMember('Bravo');
      const card = await chosenCoach(browser, lang);
      assert.ok(card.text.includes(staff), card.text);
      assert.ok(!card.text.includes('Nukeduck'));
      assert.ok(!card.text.includes(head));
    });

    test(`${lang}: no coaches in the roster -> only the team name`, async () => {
      const browser = await coachMember('Charlie');
      const card = await chosenCoach(browser, lang);
      assert.match(card.html, /<span class="card-name">Charlie<\/span>/);
      assert.ok(!card.text.includes(catalog['coach.head'].replace('{name}', '')));
      assert.ok(!card.text.includes(catalog['coach.staff'].replace('{names}', '')));
    });
  }
});

describe('coach card subtitle on the results page (S3, S4)', () => {
  test('shows the team as the card and the subtitle, in es and en', async () => {
    const alpha = await coachMember('Alpha');
    const bravo = await coachMember('Bravo');
    const charlie = await coachMember('Charlie');
    const path = resultsPath(seed.week2);

    const alphaEs = textOf((await alpha.get(`${path}?lang=es`)).body);
    assert.ok(alphaEs.includes('Alpha') && alphaEs.includes('Entrenador: Mithy'), alphaEs);
    const bravoEn = textOf((await bravo.get(`${path}?lang=en`)).body);
    assert.ok(bravoEn.includes('Bravo') && bravoEn.includes('Coaching staff: Kamikaze · Lopon'), bravoEn);
    const charlieEs = textOf((await charlie.get(`${path}?lang=es`)).body);
    assert.ok(charlieEs.includes('Charlie'));
    assert.ok(!charlieEs.includes('Entrenador:') && !charlieEs.includes('Cuerpo técnico'));
  });

  test("evaluates the head coach at the week's lock date: Mithy leaves on 2027-01-26, so week 3 shows the staff", async () => {
    const browser = await coachMember('Alpha', seed.week3);
    const week3 = textOf((await browser.get(`${resultsPath(seed.week3)}?lang=en`)).body);
    assert.ok(week3.includes('Coaching staff: Duffman · Mithy · Pad'), week3);
    assert.ok(!week3.includes('Coach: Mithy'));
  });
});
