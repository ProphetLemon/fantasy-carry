/**
 * Pack pages (odd/tasks/m3-cards-packs.md S6): the daily card, the unopened packs with the reason for each, and one
 * pack opened with its contents and the items its opening discarded (U10).
 *
 * Everything that is random was decided on the server before the page is drawn: `claimDailyCard` and `openPack`
 * store the result, and a reload, a second tab or a second click shows the same result. The reveal is a CSS
 * animation of that stored result, off by default and absent under reduced motion.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { INVENTORY_CAP, listItemDefinitions } from '../../items/index.ts';
import type { ItemDefinition } from '../../items/index.ts';
import { claimDailyCard, openPack, PACK_CONFIG } from '../../packs/index.ts';
import type { Pack, PackCard, PackContents } from '../../packs/index.ts';
import { requireUser } from '../auth/index.ts';
import type { MessageKey, Translate } from '../i18n/index.ts';
import { loadCardSource } from './card-source.ts';
import { cardViewOf, tierName } from './card-views.ts';
import type { CardView, TierNumber } from './card-views.ts';
import { fill, formatDateRange, formatInstant } from './format.ts';
import { itemLabel, itemView } from './item-views.ts';
import type { ItemView } from './item-views.ts';
import { NO_STORE } from './kit.ts';
import type { MemberContext, PageKit } from './kit.ts';
import { latestSeason } from './queries.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** The welcome pack is always 1 blue + 2 green players + 1 green item (game design §10b). */
const WELCOME_PACK_CARDS = 4;
/** How many opened packs the page still links to. */
const RECENT_PACKS = 5;

/** One revealed card or item, and how it reads in a sentence. */
interface Revealed {
  card: CardView | null;
  item: ItemView | null;
  label: string;
}

/**
 * One seat of the reveal (`views/reveal.eta`): what stands on it, where it stands and when it is turned. The order on
 * the page is for the eye only; what the pack holds, and its own order, are the stored contents and never change here.
 */
interface Seat extends Revealed {
  tier: TierNumber;
  /** Places from the best seat: `x-0` is the best, `x-m1` one to its left, `x-p2` two to its right. */
  place: string;
  /** When it is turned, from 1; the best seat has the highest number. */
  seq: number;
  best: boolean;
}

/** One entry of the tally by rarity: "2 Green", "1 Green item". */
interface TallyChip {
  tier: TierNumber;
  count: number;
  label: string;
}

const tierOfEntry = (entry: Revealed): TierNumber => entry.card?.tier ?? entry.item?.tier ?? 1;

/** Best first: the higher tier, a card before an item of the same tier, then the pack's own order. */
function ranked(entries: readonly Revealed[]): Revealed[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => tierOfEntry(b.entry) - tierOfEntry(a.entry) || Number(a.entry.card === null) - Number(b.entry.card === null) || a.index - b.index)
    .map(({ entry }) => entry);
}

/** The seats in the order they are drawn: the best entry in the middle, the next ones alternately right and left of it, turned from the last to the best. */
function seatsOf(entries: readonly Revealed[]): Seat[] {
  const centre = Math.floor((entries.length - 1) / 2);
  const seats: Seat[] = [];
  ranked(entries).forEach((entry, rank) => {
    const offset = Math.ceil(rank / 2) * (rank % 2 === 1 ? 1 : -1);
    const place = offset === 0 ? 'x-0' : `x-${offset < 0 ? 'm' : 'p'}${Math.abs(offset)}`;
    seats[centre + offset] = { ...entry, tier: tierOfEntry(entry), place, seq: entries.length - rank, best: rank === 0 };
  });
  return seats;
}

/** How many of each rarity, highest first, cards before items. */
function tallyOf(t: Translate, entries: readonly Revealed[]): TallyChip[] {
  const chips: TallyChip[] = [];
  for (const entry of ranked(entries)) {
    const tier = tierOfEntry(entry);
    const label = entry.item ? entry.item.tierLabel : t(`tier.${tier}` as MessageKey);
    const last = chips.at(-1);
    if (last && last.tier === tier && last.label === label) last.count += 1;
    else chips.push({ tier, count: 1, label });
  }
  return chips;
}

const lastOf = (value: unknown): string => {
  const single = Array.isArray(value) ? value.at(-1) : value;
  return typeof single === 'string' ? single : '';
};

export function registerPackPages(app: FastifyInstance, kit: PageKit): void {
  const { db, now } = kit;

  async function definitionsOf(slug: string): Promise<Map<number, ItemDefinition>> {
    const definitions = await listItemDefinitions(db, { competitionSlug: slug, includeInactive: true });
    return new Map(definitions.map((definition) => [definition.id, definition]));
  }

  /** The stored contents as cards and item tiles. Something the rosters or the catalog no longer know is left out. */
  async function revealed(
    request: FastifyRequest,
    slug: string,
    cards: readonly PackCard[],
    definitions: Map<number, ItemDefinition>,
  ): Promise<Revealed[]> {
    const { t, lang } = request;
    const refs = cards.flatMap((card) => (card.kind === 'card' ? [card.card] : []));
    const source = await loadCardSource(kit, request, slug, await latestSeason(db, slug), refs);
    return cards.flatMap((entry): Revealed[] => {
      if (entry.kind === 'item') {
        const definition = definitions.get(entry.definitionId);
        if (!definition) return [];
        const item = itemView(t, lang, definition);
        return [{ card: null, item, label: itemLabel(t, item) }];
      }
      const card = cardViewOf(source, entry.card, entry.tier);
      if (!card) return [];
      const label = fill(t('pack.entry.card'), { name: card.name, role: t(`slot.${card.role}`), tier: tierName(t, entry.tier) });
      return [{ card, item: null, label }];
    });
  }

  /** "Week 2" from the period of a weekly or extra pack ("<tournament id>:<week label>"). */
  const weekOf = (pack: Pack) => pack.period.slice(pack.period.indexOf(':') + 1);

  function packRow(request: FastifyRequest, context: MemberContext, pack: Pack) {
    const { t } = request;
    const slug = context.competition.slug;
    const reason =
      pack.source === 'welcome'
        ? fill(t('packs.reason.welcome'), { name: context.competition.name })
        : pack.source === 'daily'
          ? ''
          : fill(t(`packs.reason.${pack.source}` as MessageKey), { week: weekOf(pack) });
    const count = pack.source === 'welcome' ? WELCOME_PACK_CARDS : pack.source === 'daily' ? 1 : PACK_CONFIG.packSize;
    return {
      id: pack.id,
      title: t(`packs.source.${pack.source}` as MessageKey),
      source: pack.source,
      reason,
      count: String(count),
      countText: fill(t('packs.cards'), { count: String(count) }),
      href: `/c/${slug}/packs/${pack.id}`,
      openHref: `/c/${slug}/packs/${pack.id}/open`,
    };
  }

  async function sendPacks(
    context: MemberContext,
    request: FastifyRequest,
    reply: FastifyReply,
    status = 200,
    error = '',
  ): Promise<FastifyReply> {
    const { competition, rewards } = context;
    const { t, lang } = request;
    const clock = now();
    const zone = kit.timeZoneOf(request);
    const packs = rewards?.packs ?? [];
    const daily = rewards?.daily ?? null;
    const justClaimed = lastOf((request.query as Record<string, unknown>).claimed) === '1';

    const [card] = daily?.contents ? await revealed(request, competition.slug, daily.contents.cards, await definitionsOf(competition.slug)) : [];
    const tomorrow = new Date(Math.floor(clock.getTime() / DAY_MS) * DAY_MS + DAY_MS);
    const opened = packs
      .filter((pack) => pack.source !== 'daily' && pack.openedAt !== null)
      .reverse()
      .slice(0, RECENT_PACKS)
      .map((pack) => {
        const day = pack.openedAt?.toISOString().slice(0, 10) ?? null;
        return { ...packRow(request, context, pack), date: formatDateRange(day, day, lang)?.end ?? '' };
      });

    return reply.code(status).header('cache-control', NO_STORE).page('packs.eta', {
      title: fill(t('packs.documentTitle'), { name: competition.name }),
      heading: fill(t('packs.heading'), { name: competition.name }),
      nav: await kit.nav(context, 'packs'),
      slug: competition.slug,
      error,
      available: rewards?.available ?? false,
      daily: {
        state: daily ? 'claimed' : rewards?.dailyReady ? 'ready' : 'unavailable',
        entry: card ?? null,
        seats: card ? seatsOf([card]) : [],
        reveal: justClaimed && card !== undefined,
        added: justClaimed && card ? fill(t('daily.added'), { what: card.label }) : '',
        streak: daily?.streak ? fill(t('daily.streak'), { count: String(daily.streak) }) : '',
        next: { iso: tomorrow.toISOString(), text: formatInstant(tomorrow, lang, zone) },
      },
      unopened: (rewards?.unopened ?? []).map((pack) => packRow(request, context, pack)),
      opened,
      csrfToken: reply.csrfToken(),
    });
  }

  app.get<{ Params: { slug: string } }>('/c/:slug/packs', { preHandler: requireUser }, async (request, reply) => {
    const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: true });
    if (!context) return reply;
    return sendPacks(context, request, reply);
  });

  // --- Daily card (U8) --------------------------------------------------------------------------------------

  app.post<{ Params: { slug: string } }>(
    '/c/:slug/packs/daily',
    { preHandler: [app.csrfProtection, requireUser] },
    async (request, reply) => {
      const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: true });
      if (!context) return reply;
      const { user, competition } = context;
      if (!context.rewards?.available) return sendPacks(context, request, reply, 409, request.t('packs.unavailable'));
      const result = await claimDailyCard(db, { userId: user.id, competitionSlug: competition.slug, now: now() });
      if (!result.granted && result.reason === 'NOT_MEMBER') return reply.redirect('/competitions', 303);
      // Granted now, or already claimed today (a reload, another tab): the packs page shows the day's card either way.
      return reply.header('cache-control', NO_STORE).redirect(`/c/${competition.slug}/packs${result.granted ? '?claimed=1' : ''}`, 303);
    },
  );

  // --- One pack: sealed, or opened with its contents ---------------------------------------------------------

  type PackParams = { Params: { slug: string; id: string } };

  /** The member's own pack named by the URL, or null after answering (redirect, or 404 for anything else). */
  async function packContext(request: FastifyRequest<PackParams>, reply: FastifyReply) {
    const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: true });
    if (!context) return null;
    const id = /^\d{1,9}$/.test(request.params.id) ? Number(request.params.id) : null;
    const pack = context.rewards?.packs.find((candidate) => candidate.id === id);
    if (!pack) {
      await reply.callNotFound();
      return null;
    }
    return { context, pack };
  }

  async function sendPack(
    request: FastifyRequest<PackParams>,
    reply: FastifyReply,
    context: MemberContext,
    pack: Pack,
  ): Promise<FastifyReply> {
    const { competition } = context;
    const { t, lang } = request;
    const row = packRow(request, context, pack);
    const contents: PackContents | null = pack.contents;
    const definitions = contents ? await definitionsOf(competition.slug) : new Map<number, ItemDefinition>();
    const entries = contents ? await revealed(request, competition.slug, contents.cards, definitions) : [];
    const discarded = (contents?.discarded ?? []).flatMap((item) => {
      const definition = definitions.get(item.definitionId);
      return definition ? [itemLabel(t, itemView(t, lang, definition))] : [];
    });
    return reply.header('cache-control', NO_STORE).page('pack.eta', {
      title: fill(t('pack.documentTitle'), { title: row.title, name: competition.name }),
      heading: row.title,
      subheading: competition.name,
      nav: await kit.nav(context, 'packs'),
      slug: competition.slug,
      pack: row,
      opened: contents !== null,
      available: context.rewards?.available ?? false,
      reveal: contents !== null && lastOf((request.query as Record<string, unknown>).reveal) === '1',
      entries,
      seats: seatsOf(entries),
      count: String(entries.length),
      countNoun: t(entries.length === 1 ? 'pack.new.one' : 'pack.new.other'),
      tally: tallyOf(t, entries),
      summary: entries.map((entry) => entry.label).join('. '),
      discarded,
      discardedText: fill(t('pack.discarded'), { cap: String(INVENTORY_CAP) }),
      csrfToken: reply.csrfToken(),
    });
  }

  app.get<PackParams>('/c/:slug/packs/:id', { preHandler: requireUser }, async (request, reply) => {
    const found = await packContext(request, reply);
    if (!found) return reply;
    return sendPack(request, reply, found.context, found.pack);
  });

  app.post<PackParams & { Body: Record<string, unknown> | undefined }>(
    '/c/:slug/packs/:id/open',
    { preHandler: [app.csrfProtection, requireUser] },
    async (request, reply) => {
      const found = await packContext(request, reply);
      if (!found) return reply;
      const { context, pack } = found;
      const { user, competition } = context;
      if (pack.openedAt === null && !context.rewards?.available) {
        return sendPacks(context, request, reply, 409, request.t('packs.unavailable'));
      }
      const result = await openPack(db, { userId: user.id, competitionSlug: competition.slug, packId: pack.id, now: now() });
      if (!result.ok) return reply.callNotFound();
      // The animation plays once, for the request that opened the pack and asked for it.
      const reveal = result.opened && lastOf(request.body?.reveal) === '1';
      return reply.header('cache-control', NO_STORE).redirect(`/c/${competition.slug}/packs/${pack.id}${reveal ? '?reveal=1' : ''}`, 303);
    },
  );
}
