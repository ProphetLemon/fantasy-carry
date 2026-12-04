/**
 * Alpha pages (spec S5): competitions and joining, the weekly lineup builder, week results, the ranking, About, the
 * 404 page, plus the first-party language preference and the source-code link every page shows.
 *
 * Register it after the auth plugin: `app.register(pagesPlugin, { db })`. It is wrapped with fastify-plugin on
 * purpose, so its `onRequest` hook (stored language, source link) and its not-found handler apply to the whole app,
 * including `/` and the auth pages.
 *
 * Product decisions that are proposals, not rules (see the task log): points are provisional until the week's last
 * match is more than {@link FINAL_AFTER_MS} old; the ranking needs a signed-in user but not a membership.
 */
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isMember, joinCompetition } from '../../accounts/index.ts';
import type { User } from '../../accounts/index.ts';
import type { Sql } from '../../db/client.ts';
import { getCompetitionBySlug } from '../../esports/repository.ts';
import type { Role } from '../../esports/types.ts';
import { loadCoachSubtitles } from '../../game/staff/index.ts';
import type { CoachSubtitle } from '../../game/staff/index.ts';
import { findCurrentOrNextWeek, isLocked, loadCompetitionWeeks } from '../../game/weeks/index.ts';
import type { CompetitionWeek } from '../../game/weeks/index.ts';
import {
  competitionRanking,
  getLineupForWeek,
  LineupWeekNotFoundError,
  ROLES,
  saveLineup,
  scoreLineupForWeek,
} from '../../lineups/index.ts';
import type { LineupInput, SaveViolation, WeekLineup } from '../../lineups/index.ts';
import { LANGUAGES, translator } from '../i18n/index.ts';
import type { Language } from '../i18n/index.ts';
import { requireUser } from '../auth/index.ts';
import { createEta } from '../view.ts';
import {
  DEFAULT_SOURCE_URL,
  fill,
  formatDateRange,
  formatInstant,
  formatPoints,
  formatRemaining,
  isFinal,
  LANGUAGE_COOKIE,
  PREFERENCE_MAX_AGE_SECONDS,
  resolveTimeZone,
  safeUrl,
  TIMEZONE_COOKIE,
} from './format.ts';
import { DEFAULT_CHAMPIONS_DIR, loadCardArt, loadChampionManifest } from './art.ts';
import type { CardArt } from './art.ts';
import { coachSubtitleText, violationMessage } from './messages.ts';
import { latestSeason, listCompetitions, loadCompetitionSummaries, loadNames, loadRoster, tournamentSeason } from './queries.ts';
import type { RosterEntry } from './queries.ts';

export { DEFAULT_SOURCE_URL, FINAL_AFTER_MS } from './format.ts';

export interface PagesOptions {
  db: Sql;
  /** Clock used for locks, countdowns and the provisional/final label (injectable for tests). */
  now?: () => Date;
  /** Source-code link for the footer; defaults to `SOURCE_URL`, then the project repository. */
  sourceUrl?: string;
  /** Directory with the Data Dragon icons and `manifest.json` (card art); defaults to `public/champions`. */
  championsDir?: string;
}

const GET_ONLY_NO_STORE = 'no-store';
/** Below this much time to the lock the lineup page shows its urgent state. */
const LAST_HOUR_MS = 60 * 60 * 1000;

function languageOf(value: string | undefined): Language | undefined {
  const base = value?.trim().toLowerCase().split('-')[0];
  return LANGUAGES.find((language) => language === base);
}

/** Digits only: ids in URLs and forms are never parsed leniently. */
function integer(value: unknown): number | null {
  return typeof value === 'string' && /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : null;
}

/**
 * Accent of a competition's emblem and card, keyed by slug (`.competition-<key>` in the stylesheet). The emblems
 * are our own: the acronym in our type inside a cut-corner shape, in colors of our palette. Never an official logo.
 */
const COMPETITION_ACCENTS: Record<string, 'lec' | 'les'> = { lec: 'lec', les: 'les' };

/** Sprite ids of the role glyphs (`views/icons.eta`). */
const ROLE_ICONS: Record<Role | 'Coach', string> = {
  Top: 'r-top',
  Jungle: 'r-jgl',
  Mid: 'r-mid',
  Bot: 'r-adc',
  Support: 'r-sup',
  Coach: 'r-co',
};

/** What `views/card.eta` draws. Every card is gray in M2; the partial supports the five tiers. */
interface CardView {
  tier: 1 | 2 | 3 | 4 | 5;
  role: Role | 'Coach';
  coach: boolean;
  /** Player name, or the team name on a coach card. */
  name: string;
  /** Team of a player card as neutral text; empty on a coach card. */
  team: string;
  /** Coach card only: head coach or coaching staff; empty when there is nothing to show. */
  subtitle: string;
  /** Signature champion; null shows the role glyph. */
  art: CardArt | null;
  /** Why the card needs attention or cannot be chosen; empty when there is nothing to say. */
  note: string;
  /** Id of the note element, named by the radio's `aria-describedby`. */
  noteId: string;
  /** True when the note is a flag on the chosen card (it blocks saving), false when it only explains a disabled card. */
  flagged: boolean;
}

/** One radio of a slot's picker: a card, or the empty choice (`card` is null). */
interface PickView {
  id: string;
  value: string;
  checked: boolean;
  disabled: boolean;
  card: CardView | null;
}

interface SlotView {
  /** Form field name: the role, or `coach`. */
  name: string;
  id: string;
  label: string;
  icon: string;
  invalid: boolean;
  /** The broken rules of this slot after a refused save, in words. */
  errors: string[];
  errorId: string;
  /** Ids describing the fieldset: the error summary and this slot's own reasons. */
  describedBy: string;
  picks: PickView[];
  /** The chosen card (read-only view); null for an empty slot. */
  chosen: CardView | null;
}

/** Cards chosen in a lineup that are no longer in the week's roster, by id. */
interface OffRoster {
  players: Map<number, string>;
  teams: Map<number, string>;
}

interface Submitted {
  slots: Record<Role, string>;
  coach: string;
}

async function pages(app: FastifyInstance, options: PagesOptions): Promise<void> {
  if (!app.hasReplyDecorator('csrfToken') || !app.hasDecorator('csrfProtection')) {
    throw new Error('pagesPlugin must be registered after the auth plugin (it needs sessions and CSRF protection).');
  }
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const sourceLink = safeUrl(options.sourceUrl ?? process.env.SOURCE_URL) ?? DEFAULT_SOURCE_URL;
  const eta = createEta();
  // Loaded once at startup: a missing or invalid manifest simply means no card art.
  const manifest = loadChampionManifest(options.championsDir ?? DEFAULT_CHAMPIONS_DIR);

  // --- Whole-app concerns -----------------------------------------------------------------

  app.addHook('onRequest', async (request, reply) => {
    // Layout footer link; `reply.locals` is merged into every view's data by @fastify/view.
    const view = reply as FastifyReply & { locals?: Record<string, unknown> };
    view.locals = { ...view.locals, sourceLink };
    const query = request.query as { lang?: string | string[] } | undefined;
    const requested = Array.isArray(query?.lang) ? query.lang.at(-1) : query?.lang;
    const explicit = languageOf(requested);
    const stored = languageOf(request.cookies?.[LANGUAGE_COOKIE]);
    if (explicit) {
      // The app's own hook already switched to it; remember it (NFR-I18N-1).
      if (explicit !== stored) {
        reply.setCookie(LANGUAGE_COOKIE, explicit, { path: '/', sameSite: 'lax', maxAge: PREFERENCE_MAX_AGE_SECONDS });
      }
    } else if (stored) {
      request.lang = stored;
      request.t = translator(stored);
      reply.header('Content-Language', stored);
    }
  });

  app.setNotFoundHandler(async (request, reply) =>
    reply.code(404).header('cache-control', GET_ONLY_NO_STORE).page('not-found.eta', {
      title: request.t('notFound.documentTitle'),
      heading: request.t('notFound.heading'),
    }),
  );

  // --- Helpers ---------------------------------------------------------------------------

  const timeZoneOf = (request: FastifyRequest) => resolveTimeZone(request.cookies?.[TIMEZONE_COOKIE]);
  const resultsHref = (slug: string, week: { tournamentId: number; weekLabel: string }) =>
    `/c/${slug}/weeks/${week.tournamentId}/${encodeURIComponent(week.weekLabel)}`;

  /** The signed-in user (guaranteed by `requireUser`) and the competition, or null after answering 404 / redirect. */
  async function memberContext(
    request: FastifyRequest,
    reply: FastifyReply,
    slug: string,
    rule: { requireMembership: boolean },
  ) {
    const user = (await request.getUser()) as User;
    const competition = await getCompetitionBySlug(db, slug);
    if (!competition) {
      await reply.callNotFound();
      return null;
    }
    if (rule.requireMembership && !(await isMember(db, user.id, slug))) {
      await reply.header('cache-control', GET_ONLY_NO_STORE).redirect('/competitions', 303);
      return null;
    }
    return { user, competition };
  }

  async function currentWeek(slug: string): Promise<CompetitionWeek | null> {
    const season = await latestSeason(db, slug);
    return season === null ? null : findCurrentOrNextWeek(db, slug, season, now());
  }

  const navModel = (
    slug: string,
    current: 'lineup' | 'results' | 'ranking',
    week: { tournamentId: number; weekLabel: string } | null,
  ) => ({
    slug,
    current,
    resultsHref: week ? resultsHref(slug, week) : null,
  });

  // --- Competitions and joining (F2) -------------------------------------------------------

  app.get('/competitions', { preHandler: requireUser }, async (request, reply) => {
    const user = (await request.getUser()) as User;
    const zone = timeZoneOf(request);
    const clock = now();
    const summaries = await loadCompetitionSummaries(db, clock);
    const rows = [];
    for (const competition of await listCompetitions(db)) {
      const season = await latestSeason(db, competition.slug);
      const weeks = season === null ? [] : await loadCompetitionWeeks(db, competition.slug, season);
      const nextLock = weeks.find((week) => week.lockAt !== null && week.lockAt.getTime() > clock.getTime())?.lockAt ?? null;
      const summary = summaries.get(competition.slug);
      const split = summary?.split ?? null;
      const prefix = `${competition.name} `;
      rows.push({
        ...competition,
        accent: COMPETITION_ACCENTS[competition.slug] ?? 'other',
        // Emblem text: the competition's acronym, which is its slug ("lec" -> "LEC").
        acronym: competition.slug.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 4),
        member: await isMember(db, user.id, competition.slug),
        participants: summary?.participants ?? 0,
        split: split
          ? {
              // As published, minus the competition name the card already shows ("LEC 2027 Winter" -> "2027 Winter").
              name: split.name.startsWith(prefix) ? split.name.slice(prefix.length) : split.name,
              startDate: split.startDate,
              endDate: split.endDate,
              dates: formatDateRange(split.startDate, split.endDate, request.lang),
              teams: split.teams,
            }
          : null,
        nextLock: nextLock
          ? { iso: nextLock.toISOString(), text: formatInstant(nextLock, request.lang, zone) }
          : null,
      });
    }
    return reply.header('cache-control', GET_ONLY_NO_STORE).page('competitions.eta', {
      title: request.t('competitions.documentTitle'),
      heading: request.t('competitions.heading'),
      competitions: rows,
      csrfToken: reply.csrfToken(),
    });
  });

  app.post<{ Params: { slug: string } }>(
    '/competitions/:slug/join',
    { preHandler: [app.csrfProtection, requireUser] },
    async (request, reply) => {
      const context = await memberContext(request, reply, request.params.slug, { requireMembership: false });
      if (!context) return reply;
      await joinCompetition(db, context.user.id, context.competition.slug);
      return reply.header('cache-control', GET_ONLY_NO_STORE).redirect(`/c/${context.competition.slug}/lineup`, 303);
    },
  );

  // --- Lineup builder (F3) -----------------------------------------------------------------

  interface LineupScreen {
    request: FastifyRequest;
    reply: FastifyReply;
    slug: string;
    competitionName: string;
    week: CompetitionWeek;
    roster: RosterEntry[];
    lineup: WeekLineup | null;
    submitted?: Submitted;
    errors: SaveViolation[];
    /** Text of a rejection that is not a rule violation (LOCKED). */
    rejection?: string;
    saved?: boolean;
    draft?: boolean;
  }

  /** The values chosen on the screen: what was submitted, else what is stored. */
  function selections(screen: LineupScreen): { slots: Record<Role, string>; coach: string } {
    const { submitted, lineup } = screen;
    return {
      slots: Object.fromEntries(
        ROLES.map((role) => [role, submitted ? submitted.slots[role] : String(lineup?.slots[role] ?? '')]),
      ) as Record<Role, string>,
      coach: submitted ? submitted.coach : String(lineup?.coachTeamId ?? ''),
    };
  }

  /**
   * Chosen cards that are not in the week's roster at all (the NOT_IN_ROSTER flag), with their names. They are still
   * drawn, flagged, so the card keeps its place until the user replaces it. A player listed under another role is
   * not one of them: that is a role mismatch, reported on the slot.
   */
  async function offRosterCards(screen: LineupScreen): Promise<OffRoster> {
    const selected = selections(screen);
    const numeric = (value: string) => (/^\d{1,9}$/.test(value) ? Number(value) : null);
    const rosterPlayers = new Set(screen.roster.filter((entry) => entry.role !== 'Coach').map((entry) => entry.playerId));
    const rosterTeams = new Set(screen.roster.map((entry) => entry.teamId));
    const playerIds = ROLES.map((role) => numeric(selected.slots[role])).filter(
      (id): id is number => id !== null && !rosterPlayers.has(id),
    );
    const coachId = numeric(selected.coach);
    const teamIds = coachId !== null && !rosterTeams.has(coachId) ? [coachId] : [];
    if (playerIds.length === 0 && teamIds.length === 0) return { players: new Map(), teams: new Map() };
    const names = await loadNames(db, screen.week.tournamentId, playerIds, teamIds);
    return {
      players: new Map([...names.players].map(([id, player]) => [id, player.name])),
      teams: names.teams,
    };
  }

  function lineupData(
    screen: LineupScreen,
    art: Map<number, CardArt>,
    subtitles: Map<number, CoachSubtitle>,
    offRoster: OffRoster,
  ) {
    const { request, week, roster, lineup, slug } = screen;
    const { t, lang } = request;
    const clock = now();
    const zone = timeZoneOf(request);
    const playing = new Set(week.teamIds);
    const locked = isLocked(week, clock);
    const selected = selections(screen);

    /** A slot's picker: the empty choice, the roster cards and, when chosen, a card that left the roster. */
    const slotView = (
      slot: Role | 'Coach',
      name: string,
      chosenValue: string,
      rosterCards: { value: string; teamId: number; card: Pick<CardView, 'name' | 'team' | 'subtitle' | 'art'> }[],
      offRosterName: string | undefined,
    ): SlotView => {
      const base = { tier: 1 as const, role: slot, coach: slot === 'Coach' };
      const picks: PickView[] = rosterCards.map(({ value, teamId, card }) => {
        const id = `pick-${name}-${value}`;
        const notPlaying = !playing.has(teamId);
        const checked = value === chosenValue;
        return {
          id,
          value,
          checked,
          // A chosen card is never disabled: a disabled checked radio is not submitted, which would silently drop it.
          disabled: notPlaying && !checked,
          card: {
            ...base,
            ...card,
            note: notPlaying ? t('lineup.notPlaying') : '',
            noteId: notPlaying ? `${id}-note` : '',
            flagged: notPlaying && checked,
          },
        };
      });
      if (offRosterName !== undefined && !picks.some((pick) => pick.checked)) {
        const id = `pick-${name}-${chosenValue}`;
        picks.unshift({
          id,
          value: chosenValue,
          checked: true,
          disabled: false,
          card: {
            ...base,
            name: offRosterName,
            team: '',
            subtitle: '',
            art: slot === 'Coach' ? null : (art.get(Number(chosenValue)) ?? null),
            note: t('lineup.notInRoster'),
            noteId: `${id}-note`,
            flagged: true,
          },
        });
      }
      const chosen = picks.find((pick) => pick.checked)?.card ?? null;
      // Exactly one radio of the group is checked: the empty choice when nothing (or nothing that can be drawn) is chosen.
      picks.unshift({ id: `pick-${name}-none`, value: '', checked: chosen === null, disabled: false, card: null });
      const errors = screen.errors.filter((error) => error.slot === slot).map((error) => violationMessage(t, error));
      const errorId = `slot-${name}-error`;
      return {
        name,
        id: `slot-${name}`,
        label: t(`slot.${slot}`),
        icon: ROLE_ICONS[slot],
        invalid: errors.length > 0,
        errors,
        errorId,
        describedBy: errors.length > 0 ? `lineup-errors ${errorId}` : '',
        picks,
        chosen,
      };
    };

    const slots: SlotView[] = ROLES.map((role) =>
      slotView(
        role,
        role,
        selected.slots[role],
        roster
          .filter((entry) => entry.role === role)
          .map((entry) => ({
            value: String(entry.playerId),
            teamId: entry.teamId,
            card: { name: entry.playerName, team: entry.teamName, subtitle: '', art: art.get(entry.playerId) ?? null },
          })),
        offRoster.players.get(Number(selected.slots[role])),
      ),
    );
    const teams = [...new Map(roster.map((entry) => [entry.teamId, entry.teamName])).entries()].sort((a, b) =>
      a[1].localeCompare(b[1]),
    );
    slots.push(
      slotView(
        'Coach',
        'coach',
        selected.coach,
        teams.map(([teamId, teamName]) => ({
          value: String(teamId),
          teamId,
          card: { name: teamName, team: '', subtitle: coachSubtitleText(t, subtitles.get(teamId)), art: null },
        })),
        offRoster.teams.get(Number(selected.coach)),
      ),
    );

    const flags = (lineup?.flags ?? []).map((flag) =>
      fill(t(flag.reason === 'TEAM_NOT_PLAYING' ? 'lineup.flagTeamNotPlaying' : 'lineup.flagNotInRoster'), {
        slot: t(`slot.${flag.slot}`),
      }),
    );
    const lockText = week.lockAt ? formatInstant(week.lockAt, lang, zone) : '';
    const messages = screen.errors.map((error) => violationMessage(t, error));
    if (screen.rejection) messages.unshift(screen.rejection);
    const remainingMs = week.lockAt && !locked ? week.lockAt.getTime() - clock.getTime() : null;

    return {
      lang,
      t,
      slug,
      competitionName: screen.competitionName,
      weekLabel: week.weekLabel,
      tournamentId: week.tournamentId,
      locked,
      lockIso: week.lockAt?.toISOString() ?? '',
      lockText,
      remaining: remainingMs === null ? '' : formatRemaining(remainingMs),
      // The last hour before the lock is the one urgent state of the app (coral lock panel).
      lastHour: remainingMs !== null && remainingMs < LAST_HOUR_MS,
      copied: lineup?.copiedFromLineupId != null,
      flags,
      slots,
      errors: messages,
      saved: screen.saved === true,
      draft: screen.draft === true,
      csrfToken: screen.reply.csrfToken(),
      resultsHref: resultsHref(slug, week),
    };
  }

  async function sendLineup(screen: LineupScreen, status: number) {
    const { request, reply } = screen;
    const offRoster = await offRosterCards(screen);
    // Every card of the picker shows its art and its coach line before anything is saved.
    const art = await loadCardArt(db, manifest, request.t, {
      competitionSlug: screen.slug,
      season: await tournamentSeason(db, screen.week.tournamentId),
      playerIds: [
        ...screen.roster.filter((entry) => entry.role !== 'Coach').map((entry) => entry.playerId),
        ...offRoster.players.keys(),
      ],
    });
    // The head coach is judged at the week's lock (or now when it has none).
    const subtitles = await loadCoachSubtitles(db, {
      tournamentId: screen.week.tournamentId,
      teamIds: screen.roster.map((entry) => entry.teamId),
      at: screen.week.lockAt ?? now(),
    });
    const data = lineupData(screen, art, subtitles, offRoster);
    reply.code(status).header('cache-control', GET_ONLY_NO_STORE).header('vary', 'HX-Request');
    if (request.headers['hx-request'] === 'true') {
      return reply.type('text/html; charset=utf-8').send(eta.render('lineup-fragment', data));
    }
    return reply.page('lineup.eta', {
      title: fill(request.t('lineup.documentTitle'), { name: screen.competitionName }),
      heading: fill(request.t('lineup.headingNoWeek'), { name: screen.competitionName }),
      subheading: screen.week.weekLabel,
      nav: navModel(screen.slug, 'lineup', screen.week),
      ...data,
    });
  }

  app.get<{ Params: { slug: string } }>('/c/:slug/lineup', { preHandler: requireUser }, async (request, reply) => {
    const context = await memberContext(request, reply, request.params.slug, { requireMembership: true });
    if (!context) return reply;
    const { user, competition } = context;
    const week = await currentWeek(competition.slug);
    if (!week) {
      return reply.header('cache-control', GET_ONLY_NO_STORE).page('lineup-empty.eta', {
        title: fill(request.t('lineup.documentTitle'), { name: competition.name }),
        heading: fill(request.t('lineup.headingNoWeek'), { name: competition.name }),
        nav: navModel(competition.slug, 'lineup', null),
        slug: competition.slug,
        rankingLabel: fill(request.t('ranking.heading'), { name: competition.name }),
      });
    }
    const lineup = await getLineupForWeek(db, user.id, competition.slug, week, now());
    return sendLineup(
      {
        request,
        reply,
        slug: competition.slug,
        competitionName: competition.name,
        week,
        roster: await loadRoster(db, week.tournamentId),
        lineup,
        errors: [],
      },
      200,
    );
  });

  app.post<{ Params: { slug: string }; Body: Record<string, unknown> | undefined }>(
    '/c/:slug/lineup',
    { preHandler: [app.csrfProtection, requireUser] },
    async (request, reply) => {
      const context = await memberContext(request, reply, request.params.slug, { requireMembership: false });
      if (!context) return reply;
      const { user, competition } = context;
      const body = request.body ?? {};
      const tournamentId = integer(body.tournamentId);
      const weekLabel = typeof body.weekLabel === 'string' && body.weekLabel.length <= 100 ? body.weekLabel : null;
      if (tournamentId === null || weekLabel === null) return reply.callNotFound();

      const raw = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 12) : '');
      const submitted: Submitted = {
        slots: Object.fromEntries(ROLES.map((role) => [role, raw(body[role])])) as Record<Role, string>,
        coach: raw(body.coach),
      };
      const id = (value: string): number | null => (value === '' ? null : /^\d+$/.test(value) ? Number(value) : Number.NaN);
      const input: LineupInput = {
        slots: Object.fromEntries(ROLES.map((role) => [role, id(submitted.slots[role])])),
        coachTeamId: id(submitted.coach),
      };

      const weekRef = { tournamentId, weekLabel };
      let result;
      try {
        result = await saveLineup(db, user.id, competition.slug, weekRef, input, now());
      } catch (error) {
        if (error instanceof LineupWeekNotFoundError) return reply.callNotFound();
        throw error;
      }
      if (!result.ok && result.reason === 'NOT_MEMBER') {
        if (request.headers['hx-request'] === 'true') return reply.header('hx-redirect', '/competitions').send('');
        return reply.redirect('/competitions', 303);
      }

      const season = await tournamentSeason(db, tournamentId);
      const week = (season === null ? [] : await loadCompetitionWeeks(db, competition.slug, season)).find(
        (candidate) => candidate.tournamentId === tournamentId && candidate.weekLabel === weekLabel,
      );
      if (!week) return reply.callNotFound();
      const screen: LineupScreen = {
        request,
        reply,
        slug: competition.slug,
        competitionName: competition.name,
        week,
        roster: await loadRoster(db, tournamentId),
        lineup: null,
        errors: [],
      };

      if (result.ok) {
        return sendLineup(
          { ...screen, lineup: result.lineup, saved: true, draft: result.violations.length > 0 },
          200,
        );
      }
      const stored = await getLineupForWeek(db, user.id, competition.slug, weekRef, now());
      if (result.reason === 'LOCKED') {
        return sendLineup({ ...screen, lineup: stored, rejection: request.t('lineup.error.LOCKED') }, 409);
      }
      // INVALID: nothing was stored; show the user's own choices with the broken rules.
      return sendLineup({ ...screen, lineup: stored, submitted, errors: result.violations }, 422);
    },
  );

  // --- Week results (F5) -------------------------------------------------------------------

  app.get<{ Params: { slug: string; tournamentId: string; weekLabel: string } }>(
    '/c/:slug/weeks/:tournamentId/:weekLabel',
    { preHandler: requireUser },
    async (request, reply) => {
      const context = await memberContext(request, reply, request.params.slug, { requireMembership: true });
      if (!context) return reply;
      const { user, competition } = context;
      const tournamentId = integer(request.params.tournamentId);
      const weekLabel = request.params.weekLabel;
      const season = tournamentId === null ? null : await tournamentSeason(db, tournamentId);
      if (tournamentId === null || season === null) return reply.callNotFound();
      const weeks = await loadCompetitionWeeks(db, competition.slug, season);
      const week = weeks.find((candidate) => candidate.tournamentId === tournamentId && candidate.weekLabel === weekLabel);
      if (!week) return reply.callNotFound();

      const { t, lang } = request;
      const clock = now();
      const lineup = await getLineupForWeek(db, user.id, competition.slug, week, clock);
      let rows: {
        label: string;
        icon: string;
        /** Player name, or the team name on the coach row; empty for an empty slot. */
        name: string;
        /** Team of a player as neutral text. */
        team: string;
        subtitle: string;
        empty: boolean;
        points: string;
        art: CardArt | null;
      }[] = [];
      let total = '';
      let incomplete = false;
      if (lineup) {
        const score = await scoreLineupForWeek(db, lineup.id);
        const names = await loadNames(
          db,
          tournamentId,
          score.slots.flatMap((s) => (s.slot !== 'Coach' && s.cardId !== null ? [s.cardId] : [])),
          score.slots.flatMap((s) => (s.slot === 'Coach' && s.cardId !== null ? [s.cardId] : [])),
        );
        const art = await loadCardArt(db, manifest, t, {
          competitionSlug: competition.slug,
          season,
          playerIds: score.slots.flatMap((s) => (s.slot !== 'Coach' && s.cardId !== null ? [s.cardId] : [])),
        });
        const coachTeamId = score.slots.find((s) => s.slot === 'Coach')?.cardId ?? null;
        const subtitles =
          coachTeamId === null
            ? new Map<number, CoachSubtitle>()
            : await loadCoachSubtitles(db, { tournamentId, teamIds: [coachTeamId], at: week.lockAt ?? clock });
        rows = score.slots.map((s) => {
          const isPlayer = s.slot !== 'Coach';
          const player = isPlayer && s.cardId !== null ? names.players.get(s.cardId) : undefined;
          return {
            label: t(`slot.${s.slot}`),
            icon: ROLE_ICONS[s.slot],
            name: s.cardId === null ? '' : isPlayer ? (player?.name ?? '') : (names.teams.get(s.cardId) ?? ''),
            team: player?.teamName ?? '',
            subtitle: !isPlayer && s.cardId !== null ? coachSubtitleText(t, subtitles.get(s.cardId)) : '',
            empty: s.cardId === null,
            points: formatPoints(s.points, lang),
            art: isPlayer && s.cardId !== null ? (art.get(s.cardId) ?? null) : null,
          };
        });
        total = formatPoints(score.total, lang);
        incomplete = score.provisional;
      }
      return reply.header('cache-control', GET_ONLY_NO_STORE).page('results.eta', {
        title: fill(t('results.documentTitle'), { name: competition.name }),
        heading: fill(t('results.heading'), { name: competition.name }),
        subheading: week.weekLabel,
        nav: navModel(competition.slug, 'results', week),
        final: isFinal(week.lastMatchAt, clock),
        incomplete,
        hasLineup: lineup !== null,
        rows,
        total,
        weeks: weeks.map((candidate) => ({
          label: candidate.weekLabel,
          href: resultsHref(competition.slug, candidate),
          current: candidate === week,
        })),
      });
    },
  );

  // --- Ranking (F5) ------------------------------------------------------------------------

  app.get<{ Params: { slug: string } }>('/c/:slug/ranking', { preHandler: requireUser }, async (request, reply) => {
    const context = await memberContext(request, reply, request.params.slug, { requireMembership: false });
    if (!context) return reply;
    const { user, competition } = context;
    const season = await latestSeason(db, competition.slug);
    const entries = season === null ? [] : await competitionRanking(db, competition.slug, season, undefined, now());
    const mine = entries.find((entry) => entry.userId === user.id);
    return reply.header('cache-control', GET_ONLY_NO_STORE).page('ranking.eta', {
      title: fill(request.t('ranking.documentTitle'), { name: competition.name }),
      heading: fill(request.t('ranking.heading'), { name: competition.name }),
      nav: navModel(competition.slug, 'ranking', await currentWeek(competition.slug)),
      // The viewer's own line, repeated above the table; absent for a viewer who is not a member.
      mine: mine ? { rank: mine.rank, points: formatPoints(mine.total, request.lang) } : null,
      // Display names only (NFR-PRIV-6): no avatar, no ids.
      entries: entries.map((entry) => ({
        rank: entry.rank,
        name: entry.displayName,
        you: entry.userId === user.id,
        points: formatPoints(entry.total, request.lang),
      })),
    });
  });

  // --- About (NFR-LEGAL-2) -----------------------------------------------------------------

  app.get('/about', async (request, reply) =>
    reply.page('about.eta', {
      title: request.t('about.documentTitle'),
      heading: request.t('about.heading'),
    }),
  );
}

export const pagesPlugin = fp(pages, { name: 'fantasy-carry-pages', fastify: '5.x' });
export default pagesPlugin;
