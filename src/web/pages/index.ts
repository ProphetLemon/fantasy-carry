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
 *
 * The M3 pages live in their own modules and are registered from here: the collection (`collection.ts`), the packs
 * and the daily card (`packs.ts`) and the lineup's item panel (`equip.ts`). `rewards.ts` grants the welcome and
 * weekly packs lazily whenever a member loads a competition page.
 */
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isMember, joinCompetition } from '../../accounts/index.ts';
import { portraitConfig } from '../../assets/portraits.ts';
import type { PortraitConfig } from '../../assets/portraits.ts';
import { teamLogoConfig } from '../../assets/team-logos.ts';
import { competitionLogoConfig } from '../../assets/competition-logos.ts';
import type { CompetitionLogoConfig } from '../../assets/competition-logos.ts';
import type { TeamLogoConfig } from '../../assets/team-logos.ts';
import type { User } from '../../accounts/index.ts';
import { getCardTiers } from '../../collection/index.ts';
import type { CardRef } from '../../collection/index.ts';
import type { Sql } from '../../db/client.ts';
import { competitionDisabledReason, getCompetitionBySlug } from '../../esports/repository.ts';
import type { Role } from '../../esports/types.ts';
import { defaultConfig } from '../../game/config.ts';
import type { Tier } from '../../game/config.ts';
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
import { listInventory } from '../../items/index.ts';
import type { InventoryItem } from '../../items/index.ts';
import type { EquipViolation, LineupInput, SaveViolation, SlotName, WeekLineup, WeekRef } from '../../lineups/index.ts';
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
import {
  competitionLogoOf,
  DEFAULT_CHAMPIONS_DIR,
  DEFAULT_COMPETITION_LOGOS_DIR,
  DEFAULT_PORTRAITS_DIR,
  DEFAULT_TEAM_LOGOS_DIR,
  loadCardArt,
  loadChampionManifest,
  loadCompetitionLogos,
  loadPortraits,
  loadTeamLogos,
  teamLogoOf,
} from './art.ts';
import type { CardArt, TeamLogo } from './art.ts';
import { cardSlots, ROLE_ICONS, tierNumber } from './card-views.ts';
import type { CardView } from './card-views.ts';
import { registerCollectionPages } from './collection.ts';
import { equipPanels, registerEquipRoutes } from './equip.ts';
import type { EquipOutcome } from './equip.ts';
import { meterView } from './item-views.ts';
import { displayWeek, waitingFor } from './kit.ts';
import { registerLeaguePages, standings } from './leagues.ts';
import type { MemberContext, NavTab, PageKit } from './kit.ts';
import { coachSubtitleText, violationMessage } from './messages.ts';
import { registerPackPages } from './packs.ts';
import { latestSeason, listCompetitions, loadCompetitionSummaries, loadNames, loadRoster, loadRosterProgress, tournamentSeason } from './queries.ts';
import type { RosterEntry } from './queries.ts';
import { createRewards } from './rewards.ts';
import type { Rewards } from './rewards.ts';

export { DEFAULT_SOURCE_URL, FINAL_AFTER_MS } from './format.ts';

export interface PagesOptions {
  db: Sql;
  /** Secret of the welcome-pack identity hashes (U11): `AuthConfig.identityHashSecret`. It must never rotate. */
  identityHashSecret: string;
  /** Clock used for locks, countdowns and the provisional/final label (injectable for tests). */
  now?: () => Date;
  /** Source-code link for the footer; defaults to `SOURCE_URL`, then the project repository. */
  sourceUrl?: string;
  /** Directory with the Data Dragon icons and `manifest.json` (card art); defaults to `public/champions`. */
  championsDir?: string;
  /** Directory with the player portraits and `manifest.json` (ADR 0013); defaults to `public/players`. */
  portraitsDir?: string;
  /** Kill switch and withhold list; defaults to `PLAYER_PORTRAITS` and `PORTRAIT_WITHHOLD` of the environment. */
  portraits?: PortraitConfig;
  /** Directory with the team logos and `manifest.json` (ADR 0014); defaults to `public/teams`. */
  logosDir?: string;
  /** Kill switch and withhold list; defaults to `TEAM_LOGOS` and `TEAM_LOGO_WITHHOLD` of the environment. */
  logos?: TeamLogoConfig;
  /** Directory with the competition logos and `manifest.json` (ADR 0015); defaults to `public/competitions`. */
  competitionLogosDir?: string;
  /** Kill switch and withhold list; defaults to `COMPETITION_LOGOS` and `COMPETITION_LOGO_WITHHOLD` of the environment. */
  competitionLogos?: CompetitionLogoConfig;
  /** Reward wiring; defaults to `createRewards` on `db` (injectable for tests). */
  rewards?: Rewards;
  /** Origin of the league invite links (`AuthConfig.publicBaseUrl`); defaults to the development origin. */
  publicBaseUrl?: string;
}

const GET_ONLY_NO_STORE = 'no-store';
/** Below this much time to the lock the lineup page shows its urgent state. */
const LAST_HOUR_MS = 60 * 60 * 1000;

/** The lock timer as cells of two digits: days, hours and minutes, or minutes and seconds in the last hour. */
function timerCells(ms: number): { value: string; unit: string }[] {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const cell = (value: number, unit: string) => ({ value: String(value).padStart(2, '0'), unit });
  if (ms < LAST_HOUR_MS) return [cell(Math.floor(seconds / 60), 'm'), cell(seconds % 60, 's')];
  return [cell(Math.floor(seconds / 86_400), 'd'), cell(Math.floor((seconds % 86_400) / 3600), 'h'), cell(Math.floor((seconds % 3600) / 60), 'm')];
}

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
 * are our own: the acronym in our type inside a cut-corner shape, in colors of our palette. They are the fallback of
 * the competition logos (ADR 0015).
 */
const COMPETITION_ACCENTS: Record<string, 'lec' | 'les'> = { lec: 'lec', les: 'les' };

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
  emblems: Map<number, string>;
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
  const rewards = options.rewards ?? createRewards({ db, now, identityHashSecret: options.identityHashSecret });

  /** The lazy grants must never take a page down: a failure is logged (no secrets) and retried on the next load. */
  async function ensureRewards(request: FastifyRequest, userId: number, competitionSlug: string): Promise<void> {
    try {
      await rewards.ensure(userId, competitionSlug);
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      request.log.error(
        { userId, competition: competitionSlug, err: { type: err.name, message: err.message, stack: err.stack } },
        'reward grant failed',
      );
    }
  }
  const sourceLink = safeUrl(options.sourceUrl ?? process.env.SOURCE_URL) ?? DEFAULT_SOURCE_URL;
  const eta = createEta();
  // Loaded once at startup: a missing or invalid manifest simply means no card art.
  const manifest = loadChampionManifest(options.championsDir ?? DEFAULT_CHAMPIONS_DIR);
  // Same for the portraits (ADR 0013); changing PLAYER_PORTRAITS or PORTRAIT_WITHHOLD takes a restart, not a deploy.
  const portraits = loadPortraits(options.portraitsDir ?? DEFAULT_PORTRAITS_DIR, options.portraits ?? portraitConfig(process.env));
  const logos = loadTeamLogos(options.logosDir ?? DEFAULT_TEAM_LOGOS_DIR, options.logos ?? teamLogoConfig(process.env));
  const competitionLogos = loadCompetitionLogos(
    options.competitionLogosDir ?? DEFAULT_COMPETITION_LOGOS_DIR,
    options.competitionLogos ?? competitionLogoConfig(process.env),
  );
  // Whether any photo or logo can be shown, so the layout credits each only then.
  const portraitsOn = (portraits?.size ?? 0) > 0;
  const teamLogosOn = (logos?.size ?? 0) > 0;
  const competitionLogosOn = (competitionLogos?.size ?? 0) > 0;

  /** `reply.locals` is merged into every view's data by @fastify/view, the layout's included. */
  function addLocals(reply: FastifyReply, values: Record<string, unknown>): void {
    const view = reply as FastifyReply & { locals?: Record<string, unknown> };
    view.locals = { ...view.locals, ...values };
  }

  // --- Whole-app concerns -----------------------------------------------------------------

  app.addHook('onRequest', async (request, reply) => {
    // Layout footer link and credit flag.
    addLocals(reply, { sourceLink, portraitsOn, teamLogosOn, competitionLogosOn });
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

  /**
   * The signed-in user (guaranteed by `requireUser`) and the competition, or null after answering 404 / redirect.
   * A member is first granted what they are owed (the welcome pack, the packs of final weeks), so members from
   * before M3 get theirs on the first competition page they load.
   */
  async function memberContext(
    request: FastifyRequest,
    reply: FastifyReply,
    slug: string,
    rule: { requireMembership: boolean },
  ): Promise<MemberContext | null> {
    const user = (await request.getUser()) as User;
    const competition = await getCompetitionBySlug(db, slug);
    if (!competition || (await competitionDisabledReason(db, slug))) {
      await reply.callNotFound();
      return null;
    }
    const member = await isMember(db, user.id, competition.slug);
    if (rule.requireMembership && !member) {
      await reply.header('cache-control', GET_ONLY_NO_STORE).redirect('/competitions', 303);
      return null;
    }
    const { slug: current, name } = competition;
    addLocals(reply, { currentCompetition: { slug: current, name, logo: competitionLogoOf(competitionLogos, competition) } });
    const { t } = request;
    if (!member) return { user, competition, member, rewards: null, t };
    await ensureRewards(request, user.id, competition.slug);
    return { user, competition, member, rewards: await rewards.summary(user.id, competition.slug), t };
  }

  async function currentWeek(slug: string): Promise<CompetitionWeek | null> {
    const season = await latestSeason(db, slug);
    return season === null ? null : findCurrentOrNextWeek(db, slug, season, now());
  }

  /** The competition tabs. Without `week`, the results tab points at the current week (none: no results tab). */
  async function nav(context: MemberContext, current: NavTab, week?: WeekRef | null) {
    const slug = context.competition.slug;
    const target = week === undefined ? await currentWeek(slug) : week;
    return { slug, current, resultsHref: target ? resultsHref(slug, target) : null, ...waitingFor(context.t, context.rewards) };
  }

  const kit: PageKit = { db, now, manifest, portraits, logos, memberContext, nav, currentWeek, timeZoneOf };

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
        logo: competitionLogoOf(competitionLogos, competition),
        disabled: await competitionDisabledReason(db, competition.slug),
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
      // The welcome pack arrives with the membership (U11: once per sign-in identity); the lineup page would grant it too.
      await ensureRewards(request, context.user.id, context.competition.slug);
      return reply.header('cache-control', GET_ONLY_NO_STORE).redirect(`/c/${context.competition.slug}/lineup`, 303);
    },
  );

  // --- Lineup builder (F3) -----------------------------------------------------------------

  interface LineupScreen {
    request: FastifyRequest;
    reply: FastifyReply;
    /** The member the screen is drawn for. */
    context: MemberContext;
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
    /** What an equip or a remove just did, said in the live region. */
    notice?: string;
    /** Why an equip or a remove was refused; with its heading, `rejection` is listed under it too. */
    itemErrors?: EquipViolation[];
    itemErrorsHeading?: string;
    /** The item panel that stays open after acting on it. */
    openSlot?: SlotName;
  }

  /** What the lineup screen needs from the M3 services: the member's tier of every card on it and their items. */
  interface LineupExtras {
    /** Collection tier by `player:<id>` or `coach:<team id>`; a card without an entry is gray. */
    tiers: Map<string, Tier>;
    /** Owned items (available and equipped); empty for a locked week, where nothing can be chosen. */
    inventory: InventoryItem[];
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
    if (playerIds.length === 0 && teamIds.length === 0) return { players: new Map(), teams: new Map(), emblems: new Map() };
    const names = await loadNames(db, screen.week.tournamentId, playerIds, teamIds);
    return {
      players: new Map([...names.players].map(([id, player]) => [id, player.name])),
      teams: names.teams,
      emblems: names.emblems,
    };
  }

  function lineupData(
    screen: LineupScreen,
    art: Map<number, CardArt>,
    subtitles: Map<number, CoachSubtitle>,
    offRoster: OffRoster,
    extras: LineupExtras,
  ) {
    const { request, week, roster, lineup, slug } = screen;
    const { t, lang } = request;
    const clock = now();
    const zone = timeZoneOf(request);
    const playing = new Set(week.teamIds);
    const locked = isLocked(week, clock);
    const selected = selections(screen);

    /** The saved card of a slot as a form value; empty without one. */
    const storedValue = (slot: SlotName) => String((slot === 'Coach' ? lineup?.coachTeamId : lineup?.slots[slot]) ?? '');
    const collectionTier = (slot: SlotName, value: string): Tier =>
      extras.tiers.get(`${slot === 'Coach' ? 'coach' : 'player'}:${value}`) ?? 'gray';
    /**
     * The tier a card is drawn at. While the week is open it is the collection's, which the next save or equip
     * applies; once locked, the saved card keeps the tier frozen in the lineup.
     */
    const tierOf = (slot: SlotName, value: string): Tier =>
      locked && value !== '' && value === storedValue(slot) ? (lineup?.slotTiers[slot] ?? 'gray') : collectionTier(slot, value);

    /** The head coach's portrait for a coach card (ADR 0013 amendment); null keeps the logo/emblem. */
    const coachArt = (teamId: number): CardArt | null => {
      const subtitle = subtitles.get(teamId);
      const head = subtitle?.kind === 'head' ? art.get(subtitle.playerId) : undefined;
      return head?.portrait ? head : null;
    };

    /** A slot's picker: the empty choice, the roster cards and, when chosen, a card that left the roster. */
    const slotView = (
      slot: Role | 'Coach',
      name: string,
      chosenValue: string,
      rosterCards: { value: string; teamId: number; card: Pick<CardView, 'name' | 'team' | 'subtitle' | 'art' | 'emblem' | 'teamLogo'> }[],
      offRosterName: string | undefined,
      offRosterEmblem = '',
    ): SlotView => {
      const onSlot = lineup?.items[slot] ?? [];
      /** What the tier adds to a card's face: its frame, its cost (with the items on it) and its item slots. */
      const face = (value: string) => {
        const tier = tierOf(slot, value);
        const stored = value === storedValue(slot);
        const itemsCost = stored ? onSlot.reduce((sum, item) => sum + defaultConfig.itemCost[item.definition.tier], 0) : 0;
        return {
          tier: tierNumber(tier),
          role: slot,
          coach: slot === 'Coach',
          cost: String(defaultConfig.cardCost[tier] + itemsCost),
          slots: cardSlots(t, tier, stored ? onSlot.length : 0),
        };
      };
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
            ...face(value),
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
            ...face(chosenValue),
            name: offRosterName,
            team: '',
            subtitle: '',
            art: slot === 'Coach' ? null : (art.get(Number(chosenValue)) ?? null),
            emblem: offRosterEmblem,
            teamLogo: slot === 'Coach' ? teamLogoOf(logos, offRosterName) : null,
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
            card: {
              name: entry.playerName,
              team: entry.teamName,
              teamLogo: teamLogoOf(logos, entry.teamName),
              subtitle: '',
              art: art.get(entry.playerId) ?? null,
            },
          })),
        offRoster.players.get(Number(selected.slots[role])),
      ),
    );
    const teams = [...new Map(roster.map((entry) => [entry.teamId, entry])).values()].sort((a, b) =>
      a.teamName.localeCompare(b.teamName),
    );
    slots.push(
      slotView(
        'Coach',
        'coach',
        selected.coach,
        teams.map(({ teamId, teamName, teamEmblem }) => ({
          value: String(teamId),
          teamId,
          card: {
            name: teamName,
            team: '',
            subtitle: coachSubtitleText(t, subtitles.get(teamId)),
            art: coachArt(teamId),
            emblem: teamEmblem,
            teamLogo: teamLogoOf(logos, teamName),
          },
        })),
        offRoster.teams.get(Number(selected.coach)),
        offRoster.emblems.get(Number(selected.coach)),
      ),
    );

    const flags = (lineup?.flags ?? []).map((flag) =>
      fill(t(flag.reason === 'TEAM_NOT_PLAYING' ? 'lineup.flagTeamNotPlaying' : 'lineup.flagNotInRoster'), {
        slot: t(`slot.${flag.slot}`),
      }),
    );
    const lockText = week.lockAt ? formatInstant(week.lockAt, lang, zone) : '';
    const messages = screen.errors.map((error) => violationMessage(t, error));
    const itemMessages = (screen.itemErrors ?? []).map((error) => violationMessage(t, error));
    // A rejection that is not a rule violation (LOCKED) is listed with whatever was refused: the save or the item.
    if (screen.rejection) (screen.itemErrorsHeading ? itemMessages : messages).unshift(screen.rejection);

    // The item panel works on the saved lineup, never on unsaved choices.
    const savedCards = ([...ROLES, 'Coach'] as SlotName[]).map((slot) => {
      const value = storedValue(slot);
      const id = Number(value);
      const name =
        value === ''
          ? ''
          : slot === 'Coach'
            ? (roster.find((entry) => entry.teamId === id)?.teamName ?? offRoster.teams.get(id) ?? '')
            : (roster.find((entry) => entry.playerId === id && entry.role !== 'Coach')?.playerName ?? offRoster.players.get(id) ?? '');
      return { slot, value, name, tier: tierOf(slot, value) };
    });
    const panels = equipPanels({
      t,
      language: lang,
      lineup,
      locked,
      lockAt: week.lockAt,
      inventory: extras.inventory,
      slots: savedCards.map(({ slot, value, name, tier }) => ({
        slot,
        label: t(`slot.${slot}`),
        icon: ROLE_ICONS[slot],
        card: value === '' ? null : { name, tier },
      })),
      openSlot: screen.openSlot ?? null,
    });
    // A tier-up after the save: the cost below is still the saved one until the lineup is saved or an item equipped.
    const staleTier =
      !locked && lineup !== null && savedCards.some(({ slot, value }) => value !== '' && lineup.slotTiers[slot] !== collectionTier(slot, value));
    const remainingMs = week.lockAt && !locked ? week.lockAt.getTime() - clock.getTime() : null;
    // What the stage says about the save: choices of a refused save are on screen but not stored.
    const emptySlots = savedCards.filter(({ value }) => value === '').length;
    const saveState = screen.submitted
      ? { kind: 'unsaved', text: t('lineup.state.dirty') }
      : lineup === null
        ? { kind: 'none', text: t('lineup.state.none') }
        : emptySlots > 0
          ? { kind: 'draft', text: fill(t('lineup.state.draft'), { count: String(emptySlots) }) }
          : { kind: 'saved', text: t('lineup.state.saved') };

    return {
      lang,
      t,
      slug,
      competitionName: screen.competitionName,
      weekLabel: week.weekLabel,
      weekName: displayWeek(t, week.weekLabel),
      tournamentId: week.tournamentId,
      locked,
      lockIso: week.lockAt?.toISOString() ?? '',
      lockText,
      remaining: remainingMs === null ? '' : formatRemaining(remainingMs),
      timer: remainingMs === null ? [] : timerCells(remainingMs),
      saveState,
      // The last hour before the lock is the one urgent state of the app (coral lock panel).
      lastHour: remainingMs !== null && remainingMs < LAST_HOUR_MS,
      // The day before it: the timer warms up.
      lastDay: remainingMs !== null && remainingMs >= LAST_HOUR_MS && remainingMs < 24 * LAST_HOUR_MS,
      copied: lineup?.copiedFromLineupId != null,
      flags,
      slots,
      errors: messages,
      saved: screen.saved === true,
      draft: screen.draft === true,
      notice: screen.notice ?? '',
      itemErrors: itemMessages,
      itemErrorsHeading: screen.itemErrorsHeading ?? '',
      meter: meterView(t('meter.cost'), lineup?.cost ?? 0, defaultConfig.lineupCap, { left: t('meter.left'), over: t('meter.over') }),
      staleTier,
      panels,
      csrfToken: screen.reply.csrfToken(),
      resultsHref: resultsHref(slug, week),
    };
  }

  async function sendLineup(screen: LineupScreen, status: number) {
    const { request, reply } = screen;
    const offRoster = await offRosterCards(screen);
    // The head coach is judged at the week's lock (or now when it has none); their ids load their portraits too.
    const subtitles = await loadCoachSubtitles(db, {
      tournamentId: screen.week.tournamentId,
      teamIds: screen.roster.map((entry) => entry.teamId),
      at: screen.week.lockAt ?? now(),
    });
    const headCoachIds = [...subtitles.values()].flatMap((subtitle) => (subtitle.kind === 'head' ? [subtitle.playerId] : []));
    // Every card of the picker shows its art and its coach line before anything is saved.
    const art = await loadCardArt(db, manifest, request.t, {
      portraits,
      competitionSlug: screen.slug,
      season: await tournamentSeason(db, screen.week.tournamentId),
      playerIds: [
        ...screen.roster.filter((entry) => entry.role !== 'Coach').map((entry) => entry.playerId),
        ...offRoster.players.keys(),
        ...headCoachIds,
      ],
    });
    // The member's tier of every card on the screen, and the items they can equip while the week is open.
    const scope = { userId: screen.context.user.id, competitionSlug: screen.slug };
    const refs = new Map<string, CardRef>();
    for (const entry of screen.roster) {
      if (entry.role !== 'Coach') refs.set(`player:${entry.playerId}`, { kind: 'player', playerId: entry.playerId });
      refs.set(`coach:${entry.teamId}`, { kind: 'coach', teamId: entry.teamId });
    }
    for (const playerId of offRoster.players.keys()) refs.set(`player:${playerId}`, { kind: 'player', playerId });
    for (const teamId of offRoster.teams.keys()) refs.set(`coach:${teamId}`, { kind: 'coach', teamId });
    const owned = await getCardTiers(db, scope, [...refs.values()]);
    const tiers = new Map([...refs.keys()].map((key, index) => [key, owned[index] ?? 'gray']));
    const inventory = isLocked(screen.week, now()) ? [] : await listInventory(db, scope);
    // Before a split its roster is published team by team: a short list of players says why.
    const progress = await loadRosterProgress(db, screen.week.tournamentId);
    const rosterNotice =
      progress && progress.teams > 0 && progress.confirmed < progress.teams
        ? fill(request.t('lineup.rosterProgress'), {
            split: progress.name,
            confirmed: String(progress.confirmed),
            teams: String(progress.teams),
          })
        : '';
    const data = { ...lineupData(screen, art, subtitles, offRoster, { tiers, inventory }), rosterNotice };
    reply.code(status).header('cache-control', GET_ONLY_NO_STORE).header('vary', 'HX-Request');
    if (request.headers['hx-request'] === 'true') {
      return reply.type('text/html; charset=utf-8').send(eta.render('lineup-fragment', data));
    }
    return reply.page('lineup.eta', {
      title: fill(request.t('lineup.documentTitle'), { name: screen.competitionName }),
      heading: fill(request.t('lineup.headingNoWeek'), { name: screen.competitionName }),
      subheading: displayWeek(request.t, screen.week.weekLabel),
      nav: await nav(screen.context, 'lineup', screen.week),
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
        nav: await nav(context, 'lineup', null),
        slug: competition.slug,
        rankingLabel: fill(request.t('ranking.heading'), { name: competition.name }),
      });
    }
    const lineup = await getLineupForWeek(db, user.id, competition.slug, week, now());
    return sendLineup(
      {
        request,
        reply,
        context,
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

  /** The week of the competition's calendar named by a form, or undefined. */
  async function findWeek(slug: string, ref: WeekRef): Promise<CompetitionWeek | undefined> {
    const season = await tournamentSeason(db, ref.tournamentId);
    return (season === null ? [] : await loadCompetitionWeeks(db, slug, season)).find(
      (candidate) => candidate.tournamentId === ref.tournamentId && candidate.weekLabel === ref.weekLabel,
    );
  }

  /** The lineup screen of a week after an equip or a remove, with what it did. */
  async function showEquipOutcome(
    request: FastifyRequest,
    reply: FastifyReply,
    context: MemberContext,
    weekRef: WeekRef,
    outcome: EquipOutcome,
  ): Promise<FastifyReply> {
    const { user, competition } = context;
    const week = await findWeek(competition.slug, weekRef);
    if (!week) {
      reply.callNotFound();
      return reply;
    }
    const { status, ...said } = outcome;
    return sendLineup(
      {
        request,
        reply,
        context,
        slug: competition.slug,
        competitionName: competition.name,
        week,
        roster: await loadRoster(db, weekRef.tournamentId),
        lineup: await getLineupForWeek(db, user.id, competition.slug, weekRef, now()),
        errors: [],
        ...said,
      },
      status,
    );
  }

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

      const week = await findWeek(competition.slug, weekRef);
      if (!week) return reply.callNotFound();
      const screen: LineupScreen = {
        request,
        reply,
        context,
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
        /** Logo of the player's team, or of the coach row's team (ADR 0014). */
        teamLogo: TeamLogo | null;
        /** Length of the slot's bar: its points against the best slot's, 0 to 100. */
        share: number;
        /** The slot that scored the most (and more than nothing). */
        best: boolean;
        /** Tier of the slot's card as the lineup holds it, 1 to 5 (the lineup page's rule); null for an empty slot. */
        tier: number | null;
      }[] = [];
      let total = '';
      /** The week's points as a number (0 without a lineup), for the rail and the sparkline. */
      let weekTotal = 0;
      let incomplete = false;
      /** The slot that scored the most, named under the scoreboard instead of a second total. */
      let best: { label: string; points: string } | null = null;
      if (lineup) {
        const score = await scoreLineupForWeek(db, lineup.id);
        const names = await loadNames(
          db,
          tournamentId,
          score.slots.flatMap((s) => (s.slot !== 'Coach' && s.cardId !== null ? [s.cardId] : [])),
          score.slots.flatMap((s) => (s.slot === 'Coach' && s.cardId !== null ? [s.cardId] : [])),
        );
        const coachTeamId = score.slots.find((s) => s.slot === 'Coach')?.cardId ?? null;
        const subtitles =
          coachTeamId === null
            ? new Map<number, CoachSubtitle>()
            : await loadCoachSubtitles(db, { tournamentId, teamIds: [coachTeamId], at: week.lockAt ?? clock });
        const headCoach = [...subtitles.values()].flatMap((subtitle) => (subtitle.kind === 'head' ? [subtitle.playerId] : []));
        const art = await loadCardArt(db, manifest, t, {
          portraits,
          competitionSlug: competition.slug,
          season,
          playerIds: [...score.slots.flatMap((s) => (s.slot !== 'Coach' && s.cardId !== null ? [s.cardId] : [])), ...headCoach],
        });
        const top = score.slots.reduce((a, b) => (b.points > a.points ? b : a));
        if (top.points > 0) best = { label: t(`slot.${top.slot}`), points: `+${formatPoints(top.points, lang)}` };
        rows = score.slots.map((s) => {
          const isPlayer = s.slot !== 'Coach';
          const player = isPlayer && s.cardId !== null ? names.players.get(s.cardId) : undefined;
          // The coach row shows the head coach's portrait when there is one (ADR 0013 amendment), else the crest.
          const coachSubtitle = !isPlayer && s.cardId !== null ? subtitles.get(s.cardId) : undefined;
          const coachPortrait = coachSubtitle?.kind === 'head' ? art.get(coachSubtitle.playerId) : undefined;
          const shownCoachArt = coachPortrait?.portrait ? coachPortrait : null;
          return {
            label: t(`slot.${s.slot}`),
            icon: ROLE_ICONS[s.slot],
            name: s.cardId === null ? '' : isPlayer ? (player?.name ?? '') : (names.teams.get(s.cardId) ?? ''),
            team: player?.teamName ?? '',
            subtitle: !isPlayer && s.cardId !== null ? coachSubtitleText(t, subtitles.get(s.cardId)) : '',
            empty: s.cardId === null,
            points: formatPoints(s.points, lang),
            art: isPlayer && s.cardId !== null ? (art.get(s.cardId) ?? null) : shownCoachArt,
            teamLogo: shownCoachArt ? null : teamLogoOf(logos, isPlayer ? player?.teamName : s.cardId === null ? null : names.teams.get(s.cardId)),
            share: top.points > 0 ? Math.round((Math.max(0, s.points) / top.points) * 100) : 0,
            best: top.points > 0 && s === top,
            tier: s.cardId === null ? null : tierNumber(lineup.slotTiers[s.slot] ?? 'gray'),
          };
        });
        total = formatPoints(score.total, lang);
        weekTotal = score.total;
        incomplete = score.provisional;
      }

      // The scoreboard around the lineup (E8). Nothing here changes a score: it only reads what is already computed.
      const locked = isLocked(week, clock);
      const final = isFinal(week.lastMatchAt, clock);
      const zero = formatPoints(0, lang);
      const stateOf = (candidate: CompetitionWeek) =>
        !isLocked(candidate, clock) ? 'upcoming' : isFinal(candidate.lastMatchAt, clock) ? 'final' : 'provisional';
      // The rail: every week with its state and, from its lock on, the viewer's own score (0 without a lineup).
      const zone = timeZoneOf(request);
      const weekName = (label: string) => displayWeek(t, label);
      const lockDay = new Intl.DateTimeFormat(lang === 'es' ? 'es-ES' : 'en-GB', { timeZone: zone, day: 'numeric', month: 'short' });
      const rail = [];
      for (const candidate of weeks) {
        /** The viewer's points of the week; null until it locks. */
        let value: number | null = null;
        if (candidate === week) {
          value = locked ? weekTotal : null;
        } else if (isLocked(candidate, clock)) {
          const other = await getLineupForWeek(db, user.id, competition.slug, candidate, clock);
          value = other ? (await scoreLineupForWeek(db, other.id)).total : 0;
        }
        const points = value === null ? null : formatPoints(value, lang);
        const state = stateOf(candidate);
        // The tile's status line: a locked week is "Live" until its last match has started.
        const live = state === 'provisional' && candidate.lastMatchAt !== null && clock <= candidate.lastMatchAt;
        rail.push({
          label: weekName(candidate.weekLabel),
          href: resultsHref(competition.slug, candidate),
          current: candidate === week,
          state,
          stateLabel: t(`results.state.${live ? 'live' : state}`),
          points,
          value,
          /** "Locks 31 Jan" on the tile of a week that has not locked; empty otherwise. */
          locks: state === 'upcoming' && candidate.lockAt ? fill(t('results.locks'), { when: lockDay.format(candidate.lockAt) }) : '',
        });
      }
      // The rank after this week and its change against the week before: the ranking page's own computation and view
      // model, up to this week instead of the latest one. A week that has not locked has no rank yet.
      let standing = null;
      if (locked) {
        const earlier = weeks[weeks.indexOf(week) - 1];
        const ranking = await competitionRanking(db, competition.slug, season, week, clock);
        const previous = earlier ? await competitionRanking(db, competition.slug, season, earlier, clock) : null;
        const { entries, mine } = standings(request, ranking, user.id, previous);
        if (mine) {
          const count = new Intl.NumberFormat(lang);
          // The nearest member with more points (the ranking page's own "behind" rule), none for the leader.
          const own = ranking.find((entry) => entry.userId === user.id)!;
          const higher = ranking.findLast((entry) => entry.total > own.total);
          const above = higher && entries[ranking.indexOf(higher)]!;
          standing = {
            gap: above
              ? {
                  points: formatPoints(higher.total - own.total, lang),
                  label: fill(t('results.toRank'), { rank: `${count.format(above.rank)}${above.suffix}` }),
                }
              : { points: '', label: mine.gap },
            rank: count.format(mine.rank),
            suffix: mine.suffix,
            place: mine.place,
            long: mine.long,
            points: mine.points,
            of: fill(t('results.rankOf'), { count: count.format(ranking.length) }),
            move: entries.find((entry) => entry.you)?.move ?? null,
            versus: earlier ? fill(t('results.versus'), { week: weekName(earlier.weekLabel) }) : '',
          };
        }
      }
      const empties = rows.filter((row) => row.empty).length;
      // The week's days in the title band (the rail names the week): "13 Feb – 14 Feb 2027", in the viewer's zone.
      const dayOf = (at: Date) =>
        new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
      const days =
        week.firstMatchAt && week.lastMatchAt ? formatDateRange(dayOf(week.firstMatchAt), dayOf(week.lastMatchAt), lang) : null;
      const dates = days === null ? '' : dayOf(week.firstMatchAt!) === dayOf(week.lastMatchAt!) ? days.end : `${days.start} – ${days.end}`;
      // What comes next: the week the lineup page shows (the same rule, `currentWeek`), else the ranking.
      const upNext = await currentWeek(competition.slug);
      const next =
        upNext === null
          ? { href: `/c/${competition.slug}/ranking`, title: t('results.seasonOver'), when: '', cta: t('results.seasonCta'), open: false }
          : upNext.lockAt !== null && !isLocked(upNext, clock)
            ? {
                href: `/c/${competition.slug}/lineup`,
                title: fill(t('results.nextLocks'), {
                  week: weekName(upNext.weekLabel),
                  time: formatRemaining(upNext.lockAt.getTime() - clock.getTime()),
                }),
                /** The same time cut into its segments ("3d 4h" is 3 d, 4 h), drawn as a timer. */
                timer: {
                  label: fill(t('results.nextTimer'), { week: weekName(upNext.weekLabel) }),
                  parts: formatRemaining(upNext.lockAt.getTime() - clock.getTime())
                    .split(' ')
                    .map((part) => ({ value: part.slice(0, -1), unit: part.slice(-1) })),
                },
                when: formatInstant(upNext.lockAt, lang, zone),
                cta: t('results.nextCta'),
                open: true,
              }
            : {
                href: `/c/${competition.slug}/lineup`,
                title: fill(t('results.nextLive'), { week: weekName(upNext.weekLabel) }),
                when: '',
                cta: t('results.liveCta'),
                open: false,
              };
      return reply.header('cache-control', GET_ONLY_NO_STORE).page('results.eta', {
        title: fill(t('results.documentTitle'), { name: competition.name }),
        heading: fill(t('results.heading'), { week: weekName(week.weekLabel), name: competition.name }),
        subheading: dates,
        nav: await nav(context, 'results', week),
        final,
        /** `final`, `provisional` (locked, still scoring) or `upcoming` (not locked yet). */
        state: stateOf(week),
        incomplete,
        hasLineup: lineup !== null,
        rows,
        total,
        /** What the scoreboard shows: the week's total, or 0 without a lineup. */
        score: lineup ? total : zero,
        standing,
        best,
        empties: empties === 0 ? '' : fill(t(empties === 1 ? 'results.empties.one' : 'results.empties.other'), { count: String(empties) }),
        /** When an upcoming week locks, in the viewer's time zone; empty once locked. */
        locks: !locked && week.lockAt ? fill(t('results.locks'), { when: formatInstant(week.lockAt, lang, zone) }) : '',
        weeks: rail,
        next,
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
    // Movement: against the same ranking one locked week earlier.
    const clock = now();
    const earlier =
      season === null ? undefined : (await loadCompetitionWeeks(db, competition.slug, season)).filter((week) => isLocked(week, clock)).at(-2);
    const previous = season === null || !earlier ? null : await competitionRanking(db, competition.slug, season, earlier, clock);
    return reply.header('cache-control', GET_ONLY_NO_STORE).page('ranking.eta', {
      title: fill(request.t('ranking.documentTitle'), { name: competition.name }),
      heading: fill(request.t('ranking.heading'), { name: competition.name }),
      nav: await nav(context, 'ranking'),
      // Private leagues are for members: only they get the switch to them.
      member: context.member,
      // The rows and the viewer's own line above them (absent for a viewer who is not a member).
      ...standings(request, entries, user.id, previous),
    });
  });

  // --- M3: collection, packs and the lineup's item panel (their own modules) ----------------

  registerCollectionPages(app, kit);
  registerPackPages(app, kit);
  registerEquipRoutes(app, { kit, show: showEquipOutcome });

  // --- M4: private leagues ------------------------------------------------------------------

  registerLeaguePages(app, kit, { publicBaseUrl: options.publicBaseUrl ?? 'http://localhost:3000' });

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
