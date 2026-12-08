/**
 * Private league pages (odd/tasks/m4-public-beta.md S1, rules L1–L8): the leagues of a competition with the create
 * form, one league (ranking, members, owner controls) and the invite link.
 *
 * - Every rule lives in `src/leagues`; these routes only translate its typed reasons into pages.
 * - L8: a league the reader is not in answers the app's 404, exactly like a league that does not exist, on every
 *   route. The invite page never shows the league's name, id or members: only the competition.
 * - L4: the ranking is `leagueRanking`, the competition ranking restricted to the members. Per-week points are
 *   offered for locked weeks only, like the results of a week.
 * - Signed-out visitors of an invite link get the sign-in buttons carrying `return=<this invite path>`; the sign-in flow
 *   validates it against a strict allowlist and brings them back here (`auth/return.ts`, S6(a)). The page is the same
 *   for every well-formed code (nothing is read from the database) and nothing from the request URL is echoed.
 * - Members are named by display name only, as in the rankings (NFR-PRIV-6). The owner's remove form carries the
 *   member's internal user id, which the owner alone receives.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isMember, PROVIDERS } from '../../accounts/index.ts';
import type { User } from '../../accounts/index.ts';
import { isLocked, loadCompetitionWeeks } from '../../game/weeks/index.ts';
import { competitionRanking } from '../../lineups/index.ts';
import type { RankingEntry } from '../../lineups/index.ts';
import type { CompetitionWeek } from '../../game/weeks/index.ts';
import {
  createLeague,
  getLeague,
  joinLeagueByCode,
  LEAGUE_MAX_MEMBERS,
  LEAGUE_NAME_MAX_LENGTH,
  LEAGUE_NAME_MIN_LENGTH,
  leagueRanking,
  LEAGUES_PER_USER_PER_COMPETITION,
  leaveLeague,
  listMyLeagues,
  regenerateInviteCode,
  removeMember,
  renameLeague,
} from '../../leagues/index.ts';
import type { League, LeagueRankingScope } from '../../leagues/index.ts';
import { INVITE_CODE, INVITE_PATH, inviteReturnPath, requireUser } from '../auth/index.ts';
import type { MessageKey } from '../i18n/index.ts';
import { fill, formatPoints } from './format.ts';
import { NO_STORE } from './kit.ts';
import type { MemberContext, PageKit } from './kit.ts';
import { latestSeason } from './queries.ts';

// --- View model of the standings (also used by the general ranking) ------------------------------------------

/** Our own emblem for a name (never a logo): its initials and a silhouette, enamel and ordinary picked by hash. */
export function crestOf(name: string) {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [name.trim() || '?'];
  const [first = '', second] = words;
  const letters = second ? [...first][0]! + [...second][0]! : [...first].slice(0, 2).join('');
  let hash = 2166136261;
  for (const char of name) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619) >>> 0;
  return { letters: letters.toUpperCase(), shape: hash % 3, hue: (hash >>> 8) % 6, mark: (hash >>> 16) % 4 };
}

/** Ranks a subset of a ranking among itself, by the league rule (equal totals share a rank). */
export function rankAmong(ranking: readonly RankingEntry[], ids: ReadonlySet<number>): RankingEntry[] {
  const subset = ranking.filter((entry) => ids.has(entry.userId));
  return subset.map((entry) => ({ ...entry, rank: 1 + subset.filter((other) => other.total > entry.total).length }));
}

/** "1st", "2.º"… as a suffix, and the medal of the first three (0: none). */
function medalOf(request: FastifyRequest, rank: number) {
  const form = new Intl.PluralRules(request.lang, { type: 'ordinal' }).select(rank);
  return { rank, suffix: request.t(`rk.ord.${form}` as MessageKey), place: rank <= 3 ? rank : 0, long: rank > 99 };
}

/** The nearest rival's distance: how far behind the leader, or how far ahead of the next when leading. */
function leadGap(request: FastifyRequest, table: readonly RankingEntry[], userId: number) {
  const { t, lang } = request;
  const own = table.find((entry) => entry.userId === userId);
  const rival = own && (own.rank === 1 ? table.find((entry) => entry.userId !== userId) : table[0]);
  if (!own || !rival) return { label: t('rk.alone'), value: '–' };
  // "Gap to 1st" already says behind: only a lead carries a sign.
  const gap = formatPoints(Math.abs(own.total - rival.total), lang);
  return own.rank === 1 ? { label: t('rk.leadBy'), value: `+${gap}` } : { label: t('rk.toFirst'), value: gap };
}

/** The viewer's place among everyone: the card pinned first on the leagues page. */
function generalCard(request: FastifyRequest, competition: string, ranking: readonly RankingEntry[], before: readonly RankingEntry[] | null, userId: number) {
  const { entries, mine } = standings(request, ranking, userId, before);
  const own = ranking.find((entry) => entry.userId === userId);
  const behind = own ? ranking.filter((entry) => entry.total < own.total).length : 0;
  return {
    crest: { letters: competition.slice(0, 3).toUpperCase(), hue: 2, shape: 0, mark: 3 },
    scored: mine !== null && ranking.some((entry) => entry.total !== 0),
    mine,
    place: mine?.place ?? 0,
    gap: leadGap(request, ranking, userId),
    move: entries.find((entry) => entry.you)?.move,
    top: entries.filter((entry, index) => index < 3 || entry.you),
    // The same footer as a league card: who leads, how many play, how many are behind me.
    seat:
      ranking.length === 0
        ? null
        : {
            dots: ranking.slice(0, 3).map((entry) => crestOf(entry.displayName)),
            more: Math.max(0, ranking.length - 3),
            count: fill(request.t('rk.players'), { count: String(ranking.length) }),
            left: fill(request.t(behind === 0 ? 'rk.allToPlay' : behind === 1 ? 'rk.aheadOne' : 'rk.ahead'), { ahead: String(behind) }),
          },
  };
}

/**
 * The shell's band reads its context line from `nav.context.<tab>`, and both views live under the Ranking tab: a
 * league view hands the layout a translator that answers that one key with its own line.
 */
const bandLine = (request: FastifyRequest, line: MessageKey) => (key: MessageKey) => request.t(key === 'nav.context.ranking' ? line : key);

/** Who sits in a league, as a stack of monograms, and how many seats are left. */
function seatsOf(request: FastifyRequest, names: readonly string[], invite: { href: string; league: string } | null = null) {
  const { t } = request;
  const open = LEAGUE_MAX_MEMBERS - names.length;
  return {
    dots: names.slice(0, 3).map(crestOf),
    more: Math.max(0, names.length - 3),
    // The free seat: only for whoever holds the invite link, while there is room.
    invite: invite && open > 0 ? { href: `${invite.href}#league-owner-heading`, label: fill(t('rk.invite'), { name: invite.league }) } : null,
    count: fill(t('leagues.members'), { count: String(names.length), max: String(LEAGUE_MAX_MEMBERS) }),
    left: fill(t(open === 0 ? 'rk.full' : open === 1 ? 'rk.openSeat' : 'rk.openSeats'), { count: String(open) }),
  };
}

/**
 * The standings as the page draws them. Display names only (NFR-PRIV-6): no avatar, no ids. `previous` is the ranking
 * one locked week earlier; without it no movement is shown.
 */
export function standings(
  request: FastifyRequest,
  ranking: readonly RankingEntry[],
  userId: number,
  previous: readonly RankingEntry[] | null = null,
) {
  const { t, lang } = request;
  const best = ranking[0]?.total ?? 0;
  const before = new Map(previous?.map((entry) => [entry.userId, entry.rank]));
  // A medal is earned with points: being tied second on none is not silver.
  const placed = (rank: number, total: number) => {
    const medal = medalOf(request, rank);
    return total > 0 ? medal : { ...medal, place: 0 };
  };
  const entries = ranking.map((entry) => {
    const was = before.get(entry.userId);
    const change = was === undefined ? null : was - entry.rank;
    return {
      ...placed(entry.rank, entry.total),
      name: entry.displayName,
      you: entry.userId === userId,
      points: formatPoints(entry.total, lang),
      share: best > 0 ? Math.max(0, Math.round((entry.total / best) * 100)) : 0,
      crest: crestOf(entry.displayName),
      move:
        change === null
          ? null
          : {
              dir: change > 0 ? 'rk-up' : change < 0 ? 'rk-down' : 'rk-same',
              path: change > 0 ? 'M1 7l4-4 4 4' : change < 0 ? 'M1 3l4 4 4-4' : 'M1 5h7M5 2l3 3-3 3',
              by: change === 0 ? '' : String(Math.abs(change)),
              short: fill(t(change > 0 ? 'rk.upShort' : change < 0 ? 'rk.downShort' : 'rk.held'), { n: String(Math.abs(change)) }),
              label: fill(t(change > 0 ? 'rk.up' : change < 0 ? 'rk.down' : 'rk.same'), { n: String(Math.abs(change)) }),
            },
    };
  });
  const own = ranking.find((entry) => entry.userId === userId);
  const above = own && ranking.findLast((entry) => entry.total > own.total);
  const mine = own
    ? {
        ...placed(own.rank, own.total),
        points: formatPoints(own.total, lang),
        crest: crestOf(own.displayName),
        // How far the viewer is towards the rank above (full at the top).
        share: above && above.total > 0 ? Math.max(0, Math.round((own.total / above.total) * 100)) : best > 0 ? 100 : 0,
        gap: above
          ? fill(t('rk.behind'), { points: formatPoints(above.total - own.total, lang), rank: String(above.rank) })
          : best > 0
            ? t('rk.leading')
            : '',
      }
    : null;
  return { entries, mine, podium: entries.length >= 3 && best > 0 };
}

export interface LeaguePagesOptions {
  /** Origin of the invite links the owner copies: `AuthConfig.publicBaseUrl` (never taken from the request). */
  publicBaseUrl: string;
}

// The invite path and the code alphabet are shared with the sign-in return allowlist (`auth/return.ts`).
export { INVITE_PATH };

type LeagueError = 'INVALID_NAME' | 'TOO_MANY_LEAGUES' | 'FULL' | 'INVALID_CODE' | 'NOT_OWNER' | 'CANNOT_REMOVE_SELF' | 'NOT_MEMBER' | 'CONFIRM';
/** Status of a refused action: 403 not allowed, 404 nothing there, 409 a cap, 422 a value to correct. */
const ERROR_STATUS: Record<LeagueError, number> = {
  INVALID_NAME: 422,
  TOO_MANY_LEAGUES: 409,
  FULL: 409,
  INVALID_CODE: 404,
  NOT_OWNER: 403,
  CANNOT_REMOVE_SELF: 422,
  NOT_MEMBER: 422,
  CONFIRM: 422,
};
/** What the league page says after an action redirected back to it (`?renamed=1`). */
const NOTICES = { renamed: 'league.renamed', regenerated: 'league.regenerated', removed: 'league.removed' } as const;

type Body = Record<string, unknown> | undefined;
type SlugParams = { Params: { slug: string }; Body: Body };
type LeagueParams = { Params: { slug: string; id: string }; Body: Body };
type CodeParams = { Params: { code: string }; Body: Body };

const lastOf = (value: unknown): string => {
  const single = Array.isArray(value) ? value.at(-1) : value;
  return typeof single === 'string' ? single : '';
};
/** Digits only: ids in URLs and forms are never parsed leniently. */
const idOf = (value: unknown): number | null => (typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : null);
/** A submitted name, cut well above the limit so an oversized value is refused, not stored or echoed whole. */
const nameOf = (body: Body): string => (typeof body?.name === 'string' ? body.name.slice(0, 200) : '');

export function registerLeaguePages(app: FastifyInstance, kit: PageKit, options: LeaguePagesOptions): void {
  const { db, now } = kit;
  const caps = { max: String(LEAGUE_MAX_MEMBERS), leagues: String(LEAGUES_PER_USER_PER_COMPETITION) };
  const nameLimits = { min: LEAGUE_NAME_MIN_LENGTH, max: LEAGUE_NAME_MAX_LENGTH };

  function errorText(request: FastifyRequest, reason: LeagueError): string {
    const max = reason === 'TOO_MANY_LEAGUES' ? caps.leagues : caps.max;
    return fill(request.t(`leagues.error.${reason}` as MessageKey), { max });
  }

  // --- The leagues of a competition ------------------------------------------------------------------------

  async function sendLeagues(
    context: MemberContext,
    request: FastifyRequest,
    reply: FastifyReply,
    refused?: { reason: LeagueError; name: string },
  ): Promise<FastifyReply> {
    const { competition, user } = context;
    const { t } = request;
    const leagues = await listMyLeagues(db, { userId: user.id, competitionSlug: competition.slug });
    const query = request.query as Record<string, unknown>;
    // One competition ranking for every card: the pinned general one, and each league restricted to its members (L4).
    const season = await latestSeason(db, competition.slug);
    const clock = now();
    const general = season === null ? [] : await competitionRanking(db, competition.slug, season, undefined, clock);
    // This week's movement: the same ranking one locked week earlier, computed once for every tile.
    const earlier =
      season === null ? undefined : (await loadCompetitionWeeks(db, competition.slug, season)).filter((week) => isLocked(week, clock)).at(-2);
    const before = season === null || !earlier ? null : await competitionRanking(db, competition.slug, season, earlier, clock);
    const own = general.find((entry) => entry.userId === user.id);
    const tiles = await Promise.all(
      leagues.map(async (league) => {
        const found = await getLeague(db, { userId: user.id, leagueId: league.id });
        const ids = new Set(found.ok ? found.league.members.map((member) => member.userId) : []);
        const table = rankAmong(general, ids);
        const { entries, mine } = standings(request, table, user.id, before && rankAmong(before, ids));
        const scored = table.some((entry) => entry.total !== 0);
        // The first three, plus the viewer's own line when it is further down.
        const top = entries.filter((entry, index) => index < 3 || entry.you);
        return {
          name: league.name,
          href: `/c/${competition.slug}/leagues/${league.id}`,
          isOwner: league.isOwner,
          crest: crestOf(league.name),
          mine: scored && mine ? mine : { rank: '–', suffix: '', place: 0 },
          gap: leadGap(request, scored ? table : [], user.id),
          move: scored ? entries.find((entry) => entry.you)?.move : null,
          seat: seatsOf(
            request,
            found.ok ? found.league.members.map((member) => member.displayName) : [],
            league.isOwner ? { href: `/c/${competition.slug}/leagues/${league.id}`, league: league.name } : null,
          ),
          top: scored ? top : top.map((entry) => ({ ...entry, place: 0 })),
        };
      }),
    );
    // "Best rank" means something only between several leagues, once one of them has points; a tie goes to my own.
    const place = (tile: (typeof tiles)[number]) => (typeof tile.mine.rank === 'number' ? tile.mine.rank : Number.MAX_SAFE_INTEGER);
    const first = [...tiles].sort((a, b) => place(a) - place(b) || Number(b.isOwner) - Number(a.isOwner))[0];
    const featured = tiles.length > 1 && first && typeof first.mine.rank === 'number' ? first : undefined;
    return reply
      .code(refused ? ERROR_STATUS[refused.reason] : 200)
      .header('cache-control', NO_STORE)
      .page('leagues.eta', {
        title: fill(t('leagues.documentTitle'), { name: competition.name }),
        // The band names the section and the view.
        t: bandLine(request, 'nav.context.leagues'),
        heading: fill(t('leagues.heading'), { name: competition.name }),
        nav: await kit.nav(context, 'ranking'),
        slug: competition.slug,
        view: 'leagues',
        leagues: tiles.map((tile) => ({ ...tile, featured: tile === featured })),
        general: generalCard(request, competition.name, general, before, user.id),
        total: own ? formatPoints(own.total, request.lang) : '',
        legend:
          general.length > 0 && general.some((entry) => entry.total !== 0)
            ? [1, 2, 3, 4].map((rank) => {
                const medal = medalOf(request, rank);
                return { place: medal.place, label: `${rank}${medal.suffix}${rank === 4 ? '+' : ''}` };
              })
            : null,
        createLine: fill(t('rk.createLine'), { max: caps.max }),
        atCap: leagues.length >= LEAGUES_PER_USER_PER_COMPETITION,
        capText: fill(t('leagues.capReached'), { max: caps.leagues }),
        left: !refused && lastOf(query.left) === '1',
        error: refused ? errorText(request, refused.reason) : '',
        name: refused?.name ?? '',
        nameLimits,
        csrfToken: reply.csrfToken(),
      });
  }

  app.get<SlugParams>('/c/:slug/leagues', { preHandler: requireUser }, async (request, reply) => {
    const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: true });
    if (!context) return reply;
    return sendLeagues(context, request, reply);
  });

  app.post<SlugParams>('/c/:slug/leagues', { preHandler: [app.csrfProtection, requireUser] }, async (request, reply) => {
    const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: true });
    if (!context) return reply;
    const { user, competition } = context;
    const name = nameOf(request.body);
    const result = await createLeague(db, { userId: user.id, competitionSlug: competition.slug, name, now: now() });
    if (result.ok) return reply.header('cache-control', NO_STORE).redirect(`/c/${competition.slug}/leagues/${result.league.id}`, 303);
    // The membership was checked just above; losing it meanwhile sends the user where a non-member goes.
    if (result.reason === 'NOT_MEMBER') return reply.header('cache-control', NO_STORE).redirect('/competitions', 303);
    return sendLeagues(context, request, reply, { reason: result.reason, name });
  });

  // --- One league --------------------------------------------------------------------------------------------

  /** The member's league named by the URL, or null after answering: the 404 for anything they cannot read (L8). */
  async function leagueContext(request: FastifyRequest<LeagueParams>, reply: FastifyReply) {
    const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: true });
    if (!context) return null;
    const leagueId = idOf(request.params.id);
    const found = leagueId === null ? null : await getLeague(db, { userId: context.user.id, leagueId });
    if (!found?.ok || found.league.competitionSlug !== context.competition.slug) {
      await reply.callNotFound();
      return null;
    }
    return { context, league: found.league };
  }

  /** The points the page ranks by: the season, or one locked week named by `?t=<tournament id>&w=<week label>`. */
  function scopeOf(request: FastifyRequest, season: number, weeks: readonly CompetitionWeek[]) {
    const query = request.query as Record<string, unknown>;
    if (query.t === undefined && query.w === undefined) return { scope: { kind: 'season', season } as LeagueRankingScope, week: null };
    const tournamentId = idOf(lastOf(query.t));
    const label = lastOf(query.w);
    const week = weeks.find((candidate) => candidate.tournamentId === tournamentId && candidate.weekLabel === label);
    return week ? { scope: { kind: 'week', week } as LeagueRankingScope, week } : null;
  }

  async function sendLeague(
    request: FastifyRequest,
    reply: FastifyReply,
    context: MemberContext,
    league: League,
    refused?: { reason: LeagueError; name?: string },
  ): Promise<FastifyReply> {
    const { competition, user } = context;
    const { t } = request;
    const base = `/c/${competition.slug}/leagues/${league.id}`;
    const clock = now();
    const season = await latestSeason(db, competition.slug);
    const weeks = season === null ? [] : (await loadCompetitionWeeks(db, competition.slug, season)).filter((week) => isLocked(week, clock));
    // A refused action redraws the page with the season ranking; only a plain view reads the week from the URL.
    const chosen = season === null ? null : refused ? { scope: { kind: 'season', season } as LeagueRankingScope, week: null } : scopeOf(request, season, weeks);
    const ranking = chosen ? await leagueRanking(db, { userId: user.id, leagueId: league.id, scope: chosen.scope, now: clock }) : null;
    // An unknown or open week, or a league or week that went away between the two reads.
    if ((season !== null && !chosen) || (ranking && !ranking.ok)) {
      await reply.callNotFound();
      return reply;
    }

    // Movement: the season ranking against the same ranking one locked week earlier.
    let previous: RankingEntry[] | null = null;
    const earlier = weeks.at(-2);
    if (season !== null && earlier && !chosen?.week) {
      const ids = new Set(league.members.map((member) => member.userId));
      previous = rankAmong(await competitionRanking(db, competition.slug, season, earlier, clock), ids);
    }
    const table = standings(request, ranking?.entries ?? [], user.id, previous);

    const query = request.query as Record<string, unknown>;
    const noticeKey = refused ? undefined : (Object.keys(NOTICES) as (keyof typeof NOTICES)[]).find((key) => lastOf(query[key]) === '1');
    const weekHref = (week: CompetitionWeek) => `${base}?t=${week.tournamentId}&w=${encodeURIComponent(week.weekLabel)}`;
    return reply
      .code(refused ? ERROR_STATUS[refused.reason] : 200)
      .header('cache-control', NO_STORE)
      .page('league.eta', {
        title: fill(t('league.documentTitle'), { league: league.name, name: competition.name }),
        t: bandLine(request, 'nav.context.league'),
        heading: league.name,
        subheading: competition.name,
        nav: await kit.nav(context, 'ranking'),
        slug: competition.slug,
        view: 'leagues',
        base,
        isOwner: league.isOwner,
        error: refused ? errorText(request, refused.reason) : '',
        notice: noticeKey ? t(NOTICES[noticeKey]) : '',
        caption: chosen?.week ? fill(t('league.caption.week'), { week: chosen.week.weekLabel }) : t('league.caption.season'),
        scopes: [
          { label: t('league.scope.season'), href: base, current: !chosen?.week },
          ...weeks.map((week) => ({ label: week.weekLabel, href: weekHref(week), current: week === chosen?.week })),
        ],
        ...table,
        crest: crestOf(league.name),
        seat: seatsOf(
          request,
          league.members.map((member) => member.displayName),
          league.isOwner ? { href: base, league: league.name } : null,
        ),
        confirmMissing: refused?.reason === 'CONFIRM',
        memberCount: fill(t('leagues.members'), { count: String(league.members.length), max: caps.max }),
        members: league.members.map((member) => ({
          name: member.displayName,
          crest: crestOf(member.displayName),
          isOwner: member.isOwner,
          you: member.userId === user.id,
          // Only the owner gets a remove form, and never for themselves.
          removeId: league.isOwner && member.userId !== user.id ? member.userId : null,
          removeLabel: fill(t('league.removeLabel'), { name: member.displayName }),
        })),
        inviteUrl: league.inviteCode ? `${options.publicBaseUrl}${INVITE_PATH}${league.inviteCode}` : '',
        inviteHint: fill(t('league.inviteHint'), { max: caps.max }),
        renameValue: refused?.name ?? league.name,
        renameInvalid: refused?.reason === 'INVALID_NAME',
        nameLimits,
        csrfToken: reply.csrfToken(),
      });
  }

  app.get<LeagueParams>('/c/:slug/leagues/:id', { preHandler: requireUser }, async (request, reply) => {
    const found = await leagueContext(request, reply);
    if (!found) return reply;
    return sendLeague(request, reply, found.context, found.league);
  });

  /**
   * One action on a league: `act` runs the service; NOT_FOUND (the league went away, or the user left it meanwhile)
   * is the same 404, any other refusal redraws the league with the reason, success redirects.
   */
  function action(
    path: string,
    act: (
      request: FastifyRequest<LeagueParams>,
      league: League,
      user: User,
    ) => Promise<{ ok: true; to: string } | { ok: false; reason: LeagueError | 'NOT_FOUND'; name?: string }>,
  ): void {
    app.post<LeagueParams>(`/c/:slug/leagues/:id/${path}`, { preHandler: [app.csrfProtection, requireUser] }, async (request, reply) => {
      const found = await leagueContext(request, reply);
      if (!found) return reply;
      const { context, league } = found;
      const result = await act(request, league, context.user);
      if (result.ok) return reply.header('cache-control', NO_STORE).redirect(result.to, 303);
      if (result.reason === 'NOT_FOUND') return reply.callNotFound();
      return sendLeague(request, reply, context, league, { reason: result.reason, name: result.name });
    });
  }

  const pageOf = (league: League) => `/c/${league.competitionSlug}/leagues/${league.id}`;

  action('rename', async (request, league, user) => {
    const name = nameOf(request.body);
    const result = await renameLeague(db, { userId: user.id, leagueId: league.id, name });
    return result.ok ? { ok: true, to: `${pageOf(league)}?renamed=1` } : { ok: false, reason: result.reason, name };
  });

  action('invite', async (request, league, user) => {
    // The confirm step: the owner states that the old link stops working (L2). Asked of the owner only.
    if (league.isOwner && lastOf(request.body?.confirm) !== 'yes') return { ok: false, reason: 'CONFIRM' };
    const result = await regenerateInviteCode(db, { userId: user.id, leagueId: league.id });
    return result.ok ? { ok: true, to: `${pageOf(league)}?regenerated=1` } : result;
  });

  action('remove', async (request, league, user) => {
    // A malformed id names nobody: the service answers NOT_MEMBER for it (after its owner check).
    const memberId = idOf(lastOf(request.body?.member)) ?? 0;
    const result = await removeMember(db, { userId: user.id, leagueId: league.id, memberId });
    return result.ok ? { ok: true, to: `${pageOf(league)}?removed=1` } : result;
  });

  action('leave', async (_request, league, user) => {
    const result = await leaveLeague(db, { userId: user.id, leagueId: league.id });
    return result.ok ? { ok: true, to: `/c/${league.competitionSlug}/leagues?left=1` } : result;
  });

  // --- A typed or pasted code (the form on the leagues page) ----

  /**
   * Takes a code or a whole invite link and leads to the invite's own page, which does the rest: only the shape is
   * checked here (no database, no oracle). The code arrives in the body, but the 303 Location and the GET that follows
   * carry it in a URL, like any opened invite link; the request log redacts it there (`loggablePath` in app.ts).
   */
  app.post<{ Body: Body }>(INVITE_PATH.slice(0, -1), { preHandler: [app.csrfProtection, requireUser] }, async (request, reply) => {
    const typed = lastOf(request.body?.code).slice(0, 300).trim();
    const code = typed.split(/[?#]/)[0]!.replace(/\/+$/, '').split('/').at(-1)!;
    if (!INVITE_CODE.test(code)) return sendJoin(request, reply, { state: 'refused', reason: 'INVALID_CODE' });
    return reply.header('cache-control', NO_STORE).redirect(`${INVITE_PATH}${code}`, 303);
  });

  // --- Invite link (L2) --------------------------------------------------------------------------------------

  /** The competition and league of a code; null for an unknown, replaced or malformed one. Never sent to the page. */
  async function inviteTarget(code: string): Promise<{ leagueId: number; slug: string; name: string } | null> {
    if (!INVITE_CODE.test(code)) return null;
    const [target] = await db<{ leagueId: number; slug: string; name: string }[]>`
      select l.id as "leagueId", c.slug, c.name
      from leagues l
      join competitions c on c.id = l.competition_id
      where l.invite_code = ${code}`;
    return target ?? null;
  }

  function sendJoin(
    request: FastifyRequest,
    reply: FastifyReply,
    data: { state: 'signedOut'; returnPath: string | null } | { state: 'confirm'; action: string; text: string; also: string } | { state: 'refused'; reason: LeagueError },
  ): Promise<FastifyReply> {
    const { t } = request;
    return reply
      .code(data.state === 'refused' ? ERROR_STATUS[data.reason] : 200)
      .header('cache-control', NO_STORE)
      .page('league-join.eta', {
        title: t('join.documentTitle'),
        heading: t('join.heading'),
        ...data,
        inviteRequired: app.inviteRequired,
        providers: PROVIDERS.map((id) => ({
          id,
          enabled: app.enabledProviders.includes(id),
          labelKey: id === 'discord' ? 'home.signInDiscord' : 'home.signInGoogle',
        })),
        error: data.state === 'refused' ? errorText(request, data.reason) : '',
        csrfToken: data.state === 'confirm' ? reply.csrfToken() : '',
      });
  }

  app.get<CodeParams>(`${INVITE_PATH}:code`, async (request, reply) => {
    const user = await request.getUser();
    const { code } = request.params;
    // Signed out: the same page for every code, read from nothing; the sign-in returns here only for a well-formed code.
    if (!user) return sendJoin(request, reply, { state: 'signedOut', returnPath: inviteReturnPath(code) });
    const target = await inviteTarget(code);
    if (!target) return sendJoin(request, reply, { state: 'refused', reason: 'INVALID_CODE' });
    // A member opening their own league's link goes to the league.
    if ((await getLeague(db, { userId: user.id, leagueId: target.leagueId })).ok) {
      return reply.header('cache-control', NO_STORE).redirect(`/c/${target.slug}/leagues/${target.leagueId}`, 303);
    }
    const member = await isMember(db, user.id, target.slug);
    return sendJoin(request, reply, {
      state: 'confirm',
      action: `${INVITE_PATH}${code}`,
      text: fill(request.t('join.text'), { name: target.name }),
      also: member ? '' : fill(request.t('join.alsoCompetition'), { name: target.name }),
    });
  });

  app.post<CodeParams>(`${INVITE_PATH}:code`, { preHandler: [app.csrfProtection, requireUser] }, async (request, reply) => {
    const user = (await request.getUser()) as User;
    const result = await joinLeagueByCode(db, { userId: user.id, code: request.params.code, now: now() });
    if (!result.ok) return sendJoin(request, reply, { state: 'refused', reason: result.reason });
    // The league page grants what a new competition member is owed (the welcome pack), like every competition page.
    return reply.header('cache-control', NO_STORE).redirect(`/c/${result.competitionSlug}/leagues/${result.leagueId}`, 303);
  });
}
