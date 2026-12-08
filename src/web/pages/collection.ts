/**
 * Collection pages (odd/tasks/m3-cards-packs.md S6): the member's cards grouped by tier with their copies, the
 * tier-up confirmation and action, and the item inventory with its 15-place meter.
 *
 * Reads go through `src/collection` and `src/items`; the only write is `tierUp`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getCollection, TIER_UP_COPIES, tierUp } from '../../collection/index.ts';
import type { CardRef, CollectionCard, TierUpResult } from '../../collection/index.ts';
import type { Role } from '../../esports/types.ts';
import { defaultConfig, TIERS } from '../../game/config.ts';
import type { Tier } from '../../game/config.ts';
import { isLocked, loadCompetitionWeeks } from '../../game/weeks/index.ts';
import { INVENTORY_CAP, listInventory } from '../../items/index.ts';
import type { InventoryItem } from '../../items/index.ts';
import { materializeItemSettlement, ROLES } from '../../lineups/index.ts';
import { requireUser } from '../auth/index.ts';
import type { MessageKey } from '../i18n/index.ts';
import { loadCardSource } from './card-source.ts';
import { cardViewOf, ROLE_ICONS, tierName, tierNumber } from './card-views.ts';
import { fill, formatInstant } from './format.ts';
import { itemView, meterView } from './item-views.ts';
import { NO_STORE } from './kit.ts';
import type { MemberContext, PageKit } from './kit.ts';
import { latestSeason } from './queries.ts';

type Show = 'players' | 'coaches' | 'items';

/** Weeks that locked longer ago than this are settled by their own lineup and results pages, not by the inventory. */
const SETTLE_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

const lastOf = (value: unknown): string => {
  const single = Array.isArray(value) ? value.at(-1) : value;
  return typeof single === 'string' ? single : '';
};

/** Cards a tier shelf needs before its first one is shown as a hero. */
const HERO_FROM = 8;
/** Columns of a wide shelf (`collection.css`); the hero takes two of them over two rows. */
const SHELF_COLUMNS = 8;

/** Digits only: ids in URLs are never parsed leniently. */
function integer(value: string): number | null {
  return /^\d{1,9}$/.test(value) ? Number(value) : null;
}

function cardRef(kind: string, id: string): CardRef | null {
  const number = integer(id);
  if (number === null) return null;
  if (kind === 'player') return { kind, playerId: number };
  if (kind === 'coach') return { kind, teamId: number };
  return null;
}

const refId = (ref: CardRef) => (ref.kind === 'player' ? ref.playerId : ref.teamId);
const sameCard = (a: CardRef, b: CardRef) => a.kind === b.kind && refId(a) === refId(b);
const nextTier = (tier: Tier): Tier | null => TIERS[TIERS.indexOf(tier) + 1] ?? null;
const canTierUp = (entry: CollectionCard) => nextTier(entry.tier) !== null && entry.copies[entry.tier] >= TIER_UP_COPIES;

export function registerCollectionPages(app: FastifyInstance, kit: PageKit): void {
  const { db, now } = kit;

  /**
   * U6: equipped items are used up at the lock and returned after a week with 0 games, and both happen lazily. The
   * inventory settles the member's recently locked weeks first, so no item shows as equipped after its lock.
   */
  async function settleRecentWeeks(context: MemberContext, season: number | null): Promise<void> {
    if (season === null) return;
    const { user, competition } = context;
    const pending = await listInventory(db, { userId: user.id, competitionSlug: competition.slug, statuses: ['equipped', 'consumed'] });
    if (pending.length === 0) return;
    const clock = now();
    for (const week of await loadCompetitionWeeks(db, competition.slug, season)) {
      if (!isLocked(week, clock) || clock.getTime() - (week.lockAt?.getTime() ?? 0) > SETTLE_WINDOW_MS) continue;
      await materializeItemSettlement(db, competition.slug, week, clock, user.id);
    }
  }

  async function sendCards(
    context: MemberContext,
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const { user, competition } = context;
    const { t, lang } = request;
    const query = request.query as Record<string, unknown>;
    const requested = lastOf(query.show);
    const show: Show = requested === 'coaches' || requested === 'items' ? requested : 'players';
    const role = ROLES.find((candidate) => candidate === lastOf(query.role)) ?? null;
    const base = `/c/${competition.slug}/cards`;

    const season = await latestSeason(db, competition.slug);
    await settleRecentWeeks(context, season);
    const scope = { userId: user.id, competitionSlug: competition.slug };
    const collection = season === null ? [] : await getCollection(db, { ...scope, season });
    const inventory = await listInventory(db, scope);

    const raised = /^(player|coach)-(\d{1,9})$/.exec(lastOf(query.up));
    const raisedRef = raised ? cardRef(raised[1] ?? '', raised[2] ?? '') : null;
    const raisedEntry = raisedRef ? collection.find((entry) => sameCard(entry.card, raisedRef)) : undefined;

    const kind = show === 'coaches' ? 'coach' : 'player';
    /** `?raise=1`: only the cards that can be raised now (the target of the call to action). */
    const raise = lastOf(query.raise) === '1';
    const shown = show === 'items' ? [] : collection.filter((entry) => entry.card.kind === kind && (!raise || canTierUp(entry)));
    const justRaised = raisedEntry && raisedEntry.tier !== 'gray' ? raisedEntry.card : null;
    const source = await loadCardSource(kit, request, competition.slug, season, [
      ...(show === 'items' ? [] : collection.filter((entry) => entry.card.kind === kind).map((entry) => entry.card)),
      ...(raisedEntry ? [raisedEntry.card] : []),
    ]);

    const entries = shown.flatMap((entry) => {
      const card = cardViewOf(source, entry.card, entry.tier);
      if (!card || (role !== null && card.role !== role)) return [];
      const count = entry.copies[entry.tier];
      const next = nextTier(entry.tier);
      const lower = TIERS.filter((tier) => TIERS.indexOf(tier) < TIERS.indexOf(entry.tier) && entry.copies[tier] > 0);
      const spare = lower.map((tier) => fill(t('cards.spareEntry'), { count: String(entry.copies[tier]), tier: tierName(t, tier) }));
      return [
        {
          tier: entry.tier,
          card,
          /** The card's detail (hover or focus), also read by assistive technology. */
          copies:
            count === 0
              ? t('cards.base')
              : next === null
                ? fill(t('cards.copiesTop'), { count: String(count) })
                : fill(t('cards.copies'), { count: String(count), needed: String(TIER_UP_COPIES) }),
          count,
          stack: next === null ? `×${count}` : `${count}/${TIER_UP_COPIES}`,
          /** What the number counts, spelled out where there is room for it (the hero). */
          callout: next === null ? t('cards.calloutTop') : fill(t('cards.calloutNext'), { tier: tierName(t, TIERS[TIERS.indexOf(entry.tier) + 1] ?? entry.tier) }),
          spare: spare.length > 0 ? fill(t('cards.spare'), { list: spare.join(', ') }) : '',
          next: next === null ? 0 : tierNumber(next),
          fresh: justRaised !== null && sameCard(entry.card, justRaised),
          /** Leads its shelf as the hero; `claim` says it is there for its copies. */
          featured: false,
          claim: false,
          foil: count >= 2,
          tierUpHref: canTierUp(entry) ? `${base}/tier-up/${entry.card.kind}/${refId(entry.card)}` : '',
        },
      ];
    });
    // The cards the shelves are counted against: this tab (and role), whatever the tier-up filter says.
    const total = collection.filter(
      (entry) => entry.card.kind === kind && (role === null || cardViewOf(source, entry.card, entry.tier)?.role === role),
    ).length;
    const allView = show === 'coaches' ? `${base}?show=coaches` : base;
    const share =
      role === null
        ? fill(t('cards.share'), { total: String(total) })
        : fill(t('cards.shareRole'), { total: String(total), role: t(`slot.${role}`) });
    /** Everything that can be raised now, players and coaches: the total of the title band's button. */
    const ready = collection.filter(canTierUp);
    const groups = [...TIERS]
      .reverse()
      .map((tier) => {
        const cards = entries.filter((entry) => entry.tier === tier).sort((a, b) => a.card.name.localeCompare(b.card.name));
        // A long shelf gets a hero: the most collected card of the tier leads it.
        const hero = !raise && cards.length >= HERO_FROM;
        if (hero) {
          const most = Math.max(...cards.map((entry) => entry.count));
          const [leader] = cards.splice(cards.findIndex((entry) => entry.count === most), 1);
          if (leader) cards.unshift({ ...leader, featured: true, claim: most > 0 });
        }
        // What the hero and the cards leave of the last row is filled by a bay: the way to more of this tier.
        const span = hero ? (SHELF_COLUMNS - ((cards.length + 3) % SHELF_COLUMNS)) % SHELF_COLUMNS : 0;
        const below = TIERS[TIERS.indexOf(tier) - 1];
        const waiting = ready.filter((entry) => entry.card.kind === kind && entry.tier === below);
        /** The first of them by name, drawn as the card it would become. */
        const preview = waiting
          .flatMap((entry) => cardViewOf(source, entry.card, tier) ?? [])
          .sort((a, b) => a.name.localeCompare(b.name))[0];
        const bay =
          span === 0
            ? null
            : {
                span,
                /** On a phone (two columns, the hero alone on its row) a bay is only needed beside an odd card. */
                odd: (cards.length - 1) % 2 === 1,
                href: waiting.length > 0 ? `${allView}${show === 'coaches' ? '&' : '?'}raise=1` : `/c/${competition.slug}/packs`,
                /** Cards of the tier below that can become this one now; 0 leads to the packs instead. */
                ready: waiting.length,
                of: fill(t('cards.bayReady'), { total: String(ready.length) }),
                preview: preview ?? null,
                to: fill(t('cards.bayTo'), { tier: tierName(t, tier) }),
                action: t(waiting.length > 0 ? 'cards.bayAction' : 'cards.emptyOpen'),
              };
        const cost = String(defaultConfig.cardCost[tier]);
        return { id: `tier-${tier}`, tier: tierNumber(tier), heading: tierName(t, tier), count: cards.length, total, share, cost, hero, bay, cards };
      })
      .filter((group) => group.count > 0);

    const zone = kit.timeZoneOf(request);
    const items = inventory.map((item: InventoryItem) =>
      itemView(t, lang, item.definition, {
        status: t(`item.status.${item.status}` as MessageKey),
        expires: { iso: item.expiresAt.toISOString(), text: formatInstant(item.expiresAt, lang, zone) },
        now: now(),
      }),
    );
    const raisedName = raisedEntry ? cardViewOf(source, raisedEntry.card, raisedEntry.tier)?.name : undefined;
    const readyView = ready.some((entry) => entry.card.kind === 'player') ? `${base}?raise=1` : `${base}?show=coaches&raise=1`;

    return reply.header('cache-control', NO_STORE).page('cards.eta', {
      title: fill(t('cards.documentTitle'), { name: competition.name }),
      heading: fill(t('cards.heading'), { name: competition.name }),
      subheading: fill(t('cards.summary'), {
        cards: String(collection.length),
        items: String(inventory.length),
        cap: String(INVENTORY_CAP),
      }),
      nav: await kit.nav(context, 'cards'),
      show,
      views: [
        { icon: 'players', label: t('cards.show.players'), href: base, current: show === 'players' },
        { icon: 'coach', label: t('cards.show.coaches'), href: `${base}?show=coaches`, current: show === 'coaches' },
        {
          icon: 'gem',
          label: fill(t('cards.show.items'), { count: String(inventory.length), cap: String(INVENTORY_CAP) }),
          href: `${base}?show=items`,
          current: show === 'items',
        },
      ],
      roles:
        show === 'players'
          ? [
              { icon: '', label: t('cards.allRoles'), href: base, current: role === null },
              ...ROLES.map((candidate: Role) => ({
                icon: ROLE_ICONS[candidate],
                label: t(`slot.${candidate}`),
                href: `${base}?role=${candidate}`,
                current: role === candidate,
              })),
            ]
          : [],
      done:
        raisedEntry && raisedName !== undefined && raisedEntry.tier !== 'gray'
          ? fill(t('tierUp.done'), { name: raisedName, tier: tierName(t, raisedEntry.tier) })
          : '',
      ready:
        ready.length > 0
          ? {
              text: fill(t('cards.canTierUp'), { count: String(ready.length) }),
              count: raise ? 0 : ready.length,
              href: raise ? allView : readyView,
              action: t(raise ? 'cards.showAll' : 'cards.raiseShow'),
              /** How many are ready at each tier, highest first. */
              tiers: [...TIERS]
                .reverse()
                .map((tier) => ({ tier: tierNumber(tier), count: ready.filter((entry) => entry.tier === tier).length }))
                .filter((group) => group.count > 0),
            }
          : null,
      /** The way out of an empty shelf: clear the filter, or open a pack when there is none to clear. */
      empty:
        raise || role !== null
          ? { href: allView, action: t('cards.showAll') }
          : { href: `/c/${competition.slug}/packs`, action: t('cards.emptyOpen') },
      groups,
      items,
      meter: meterView(t('inventory.count'), inventory.length, INVENTORY_CAP, { left: t('inventory.left'), over: t('inventory.left') }),
      inventoryRule: fill(t('inventory.rule'), { cap: String(INVENTORY_CAP) }),
    });
  }

  app.get<{ Params: { slug: string } }>('/c/:slug/cards', { preHandler: requireUser }, async (request, reply) => {
    const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: true });
    if (!context) return reply;
    return sendCards(context, request, reply);
  });

  // --- Tier-up: a confirmation page, then the POST ------------------------------------------------------------

  type TierUpParams = { Params: { slug: string; kind: string; id: string } };

  /** The member's card named by the URL, or null after answering (redirect, or 404 for a card they cannot have). */
  async function tierUpContext(request: FastifyRequest<TierUpParams>, reply: FastifyReply) {
    const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: true });
    if (!context) return null;
    const ref = cardRef(request.params.kind, request.params.id);
    const season = ref ? await latestSeason(db, context.competition.slug) : null;
    if (!ref || season === null) {
      await reply.callNotFound();
      return null;
    }
    const scope = { userId: context.user.id, competitionSlug: context.competition.slug };
    const load = async () => (await getCollection(db, { ...scope, season })).find((entry) => sameCard(entry.card, ref));
    if (!(await load())) {
      await reply.callNotFound();
      return null;
    }
    return { context, ref, season, scope, load };
  }

  async function sendTierUp(
    request: FastifyRequest<TierUpParams>,
    reply: FastifyReply,
    found: NonNullable<Awaited<ReturnType<typeof tierUpContext>>>,
    status: number,
    refused?: Extract<TierUpResult, { ok: false }>,
  ): Promise<FastifyReply> {
    const { context, ref, season, load } = found;
    const { competition } = context;
    const { t } = request;
    const entry = await load();
    const source = await loadCardSource(kit, request, competition.slug, season, [ref]);
    const current = entry ? cardViewOf(source, ref, entry.tier) : null;
    if (!entry || !current) {
      reply.callNotFound();
      return reply;
    }
    const to = nextTier(entry.tier);
    const count = entry.copies[entry.tier];
    const eligible = canTierUp(entry) && to !== null;
    const names = { name: current.name, tier: tierName(t, entry.tier) };
    const path = `/c/${competition.slug}/cards/tier-up/${ref.kind}/${refId(ref)}`;
    const back = `/c/${competition.slug}/cards${ref.kind === 'coach' ? '?show=coaches' : ''}`;
    const fromTo = (from: number, next: number) => fill(t('tierUp.fromTo'), { from: String(from), to: String(next) });

    return reply.code(status).header('cache-control', NO_STORE).page('tier-up.eta', {
      title: fill(t('tierUp.documentTitle'), { name: current.name }),
      heading: t('tierUp.heading'),
      subheading: [current.name, t(`slot.${current.role}`), current.team].filter(Boolean).join(', '),
      nav: await kit.nav(context, 'cards'),
      error: refused
        ? refused.reason === 'ALREADY_GOLD'
          ? t('tierUp.error.ALREADY_GOLD')
          : fill(t('tierUp.error.NOT_ENOUGH_COPIES'), {
              needed: String(TIER_UP_COPIES),
              tier: tierName(t, refused.tier),
              count: String(refused.copies),
            })
        : '',
      have: fill(t('tierUp.have'), { count: String(count), ...names }),
      eligible,
      unavailable:
        to === null
          ? t('tierUp.error.ALREADY_GOLD')
          : fill(t('tierUp.error.NOT_ENOUGH_COPIES'), { needed: String(TIER_UP_COPIES), tier: names.tier, count: String(count) }),
      before: current,
      after: eligible && to ? cardViewOf(source, ref, to) : null,
      rows:
        eligible && to
          ? [
              { label: t('tierUp.spend'), value: fill(t('tierUp.spendValue'), { count: String(TIER_UP_COPIES), ...names }) },
              { label: t('tierUp.get'), value: fill(t('tierUp.getValue'), { name: current.name, tier: tierName(t, to) }) },
              { label: t('tierUp.slots'), value: fromTo(defaultConfig.slotsPerTier[entry.tier], defaultConfig.slotsPerTier[to]) },
              { label: t('tierUp.cost'), value: fromTo(defaultConfig.cardCost[entry.tier], defaultConfig.cardCost[to]) },
            ]
          : [],
      confirm: to ? fill(t('tierUp.confirm'), { tier: tierName(t, to) }) : '',
      spendCount: TIER_UP_COPIES,
      path,
      back,
      csrfToken: reply.csrfToken(),
    });
  }

  app.get<TierUpParams>('/c/:slug/cards/tier-up/:kind/:id', { preHandler: requireUser }, async (request, reply) => {
    const found = await tierUpContext(request, reply);
    if (!found) return reply;
    return sendTierUp(request, reply, found, 200);
  });

  app.post<TierUpParams>(
    '/c/:slug/cards/tier-up/:kind/:id',
    { preHandler: [app.csrfProtection, requireUser] },
    async (request, reply) => {
      const found = await tierUpContext(request, reply);
      if (!found) return reply;
      const result = await tierUp(db, found.scope, found.ref);
      // Refused (a second click, another tab): nothing changed; the page says what is missing.
      if (!result.ok) return sendTierUp(request, reply, found, 409, result);
      const slug = found.context.competition.slug;
      const view = found.ref.kind === 'coach' ? 'show=coaches&' : '';
      return reply.header('cache-control', NO_STORE).redirect(`/c/${slug}/cards?${view}up=${found.ref.kind}-${refId(found.ref)}`, 303);
    },
  );
}
