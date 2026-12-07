/**
 * The lineup's item panel (odd/tasks/m3-cards-packs.md S6; game design §5, U5, U6): per slot, the item slots its card
 * tier grants, the items on it and the member's items that fit it; plus the two POST routes that equip and remove.
 *
 * The rules are `equipItem` / `unequipItem`'s. The panel only leaves out what can never be chosen (an item for
 * another role, U5) and explains what cannot be chosen now; whatever is posted is checked again by the service.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { defaultConfig } from '../../game/config.ts';
import type { Tier } from '../../game/config.ts';
import type { InventoryItem, ItemDefinition } from '../../items/index.ts';
import { equipItem, LineupWeekNotFoundError, ROLES, unequipItem } from '../../lineups/index.ts';
import type { EquipResult, EquipViolation, SlotName, WeekLineup, WeekRef } from '../../lineups/index.ts';
import { requireUser } from '../auth/index.ts';
import type { Language, MessageKey, Translate } from '../i18n/index.ts';
import { tierName, tierNumber } from './card-views.ts';
import { fill } from './format.ts';
import { itemFitsSlot, itemView } from './item-views.ts';
import type { ItemView } from './item-views.ts';
import type { MemberContext, PageKit } from './kit.ts';

const SLOTS: readonly SlotName[] = [...ROLES, 'Coach'];

/** One slot of the panel. */
export interface EquipPanel {
  slot: SlotName;
  label: string;
  icon: string;
  /** Tier of the slot's card (1 to 5); 0 without a card. */
  tier: number;
  /** Name of the slot's saved card; empty without one. */
  name: string;
  /** "Blue card: 1 of 2 item slots used", or why the slot takes no items. */
  summary: string;
  /** The same count for the drawing: the item sockets of the slot's card and how many hold an item. */
  sockets: { total: number; filled: number };
  /** True when the slot can hold items at all (a saved card above gray, or items already on it). */
  usable: boolean;
  open: boolean;
  equipped: { id: number; item: ItemView }[];
  /** The member's available items that fit the slot (U5); empty when there is no free slot. */
  options: { id: string; value: string; disabled: boolean; item: ItemView }[];
  /** Why there is nothing to choose; empty when there are options or nothing needs saying. */
  empty: string;
}

export interface EquipPanelsInput {
  t: Translate;
  language: Language;
  lineup: WeekLineup | null;
  locked: boolean;
  lockAt: Date | null;
  /** The member's owned items (available and equipped). */
  inventory: readonly InventoryItem[];
  slots: readonly { slot: SlotName; label: string; icon: string; card: { name: string; tier: Tier } | null }[];
  /** The slot the member just acted on stays open. */
  openSlot: SlotName | null;
}

/** Two items are the same item when tier and goal are equal (`validateLineup`'s DUPLICATE_ITEM_ON_CARD). */
function sameItem(a: ItemDefinition, b: ItemDefinition): boolean {
  return a.tier === b.tier && a.stat === b.stat && a.op === b.op && a.threshold === b.threshold;
}

export function equipPanels(input: EquipPanelsInput): EquipPanel[] {
  const { t, language, lineup, locked } = input;
  return input.slots.map(({ slot, label, icon, card }): EquipPanel => {
    const on = lineup?.items[slot] ?? [];
    const equipped = on.map((entry) => ({
      id: entry.inventoryItemId,
      item: itemView(t, language, entry.definition, { status: locked ? t(`item.status.${entry.status}` as MessageKey) : '' }),
    }));
    const base = { slot, label, icon, open: input.openSlot === slot, equipped, options: [], empty: '' };
    if (!card) return { ...base, tier: 0, name: '', summary: t('equip.noCard'), sockets: { total: 0, filled: 0 }, usable: false };

    const total = defaultConfig.slotsPerTier[card.tier];
    const summary =
      total === 0 && on.length === 0
        ? t('equip.grayCard')
        : fill(t('equip.slotsUsed'), { tier: tierName(t, card.tier), used: String(on.length), total: String(total) });
    const sockets = { total: Math.max(total, on.length), filled: on.length };
    const panel = { ...base, tier: tierNumber(card.tier), name: card.name, summary, sockets, usable: total > 0 || on.length > 0 };
    if (locked || total === 0) return panel;
    if (on.length >= total) return { ...panel, empty: t('equip.noFreeSlots') };

    const lockTime = input.lockAt?.getTime() ?? Number.NEGATIVE_INFINITY;
    const options = input.inventory
      .filter((item) => item.status === 'available' && itemFitsSlot(item.definition, slot))
      .map((item) => {
        const id = `equip-${slot}-${item.id}`;
        const why = on.some((entry) => sameItem(entry.definition, item.definition))
          ? t('equip.reason.duplicate')
          : item.expiresAt.getTime() <= lockTime
            ? t('equip.reason.expires')
            : '';
        return {
          id,
          value: String(item.id),
          disabled: why !== '',
          item: itemView(t, language, item.definition, { why, whyId: why ? `${id}-why` : '' }),
        };
      });
    return { ...panel, options, empty: options.length === 0 ? t('equip.noItems') : '' };
  });
}

/** What an equip or remove did, for the lineup screen that answers it. */
export interface EquipOutcome {
  status: number;
  /** Said in the live region when it worked. */
  notice?: string;
  /** Text of a rejection that is not a rule violation (LOCKED). */
  rejection?: string;
  itemErrors?: EquipViolation[];
  itemErrorsHeading?: string;
  openSlot?: SlotName;
}

export interface EquipRoutesOptions {
  kit: PageKit;
  /** Draws the lineup screen of `week` with the outcome (the full page, or the fragment for htmx). */
  show(request: FastifyRequest, reply: FastifyReply, context: MemberContext, week: WeekRef, outcome: EquipOutcome): Promise<FastifyReply>;
}

export function registerEquipRoutes(app: FastifyInstance, options: EquipRoutesOptions): void {
  const { kit, show } = options;
  const { db, now } = kit;
  type Posted = { Params: { slug: string }; Body: Record<string, unknown> | undefined };

  const integer = (value: unknown): number | null =>
    typeof value === 'string' && /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : null;

  /** The member and the week named by the form, or null after answering (redirect or 404). */
  async function posted(request: FastifyRequest<Posted>, reply: FastifyReply) {
    const context = await kit.memberContext(request, reply, request.params.slug, { requireMembership: false });
    if (!context) return null;
    if (!context.member) {
      // Like the lineup save: htmx follows the header, a plain form follows the redirect.
      if (request.headers['hx-request'] === 'true') await reply.header('hx-redirect', '/competitions').send('');
      else await reply.redirect('/competitions', 303);
      return null;
    }
    const body = request.body ?? {};
    const tournamentId = integer(body.tournamentId);
    const weekLabel = typeof body.weekLabel === 'string' && body.weekLabel.length <= 100 ? body.weekLabel : null;
    if (tournamentId === null || weekLabel === null) {
      await reply.callNotFound();
      return null;
    }
    // An id that is not a number can be nobody's item: 0 is never an inventory id.
    return { context, body, week: { tournamentId, weekLabel }, itemId: integer(body.itemId) ?? 0 };
  }

  async function answer(
    request: FastifyRequest<Posted>,
    reply: FastifyReply,
    context: MemberContext,
    week: WeekRef,
    run: () => Promise<EquipResult>,
    words: { done: string; refused: string; slot?: SlotName },
  ): Promise<FastifyReply> {
    let result: EquipResult;
    try {
      result = await run();
    } catch (error) {
      if (!(error instanceof LineupWeekNotFoundError)) throw error;
      reply.callNotFound();
      return reply;
    }
    if (result.ok) return show(request, reply, context, week, { status: 200, notice: words.done, openSlot: words.slot });
    if (result.reason === 'NOT_MEMBER') return reply.redirect('/competitions', 303);
    if (result.reason === 'LOCKED') return show(request, reply, context, week, { status: 409, rejection: request.t('lineup.error.LOCKED') });
    return show(request, reply, context, week, {
      status: 422,
      itemErrors: result.violations,
      itemErrorsHeading: words.refused,
      openSlot: words.slot,
    });
  }

  app.post<Posted>('/c/:slug/lineup/equip', { preHandler: [app.csrfProtection, requireUser] }, async (request, reply) => {
    const form = await posted(request, reply);
    if (!form) return reply;
    const { context, week, itemId } = form;
    const slot = SLOTS.find((candidate) => candidate === form.body.slot);
    if (!slot) return reply.callNotFound();
    return answer(
      request,
      reply,
      context,
      week,
      () => equipItem(db, context.user.id, context.competition.slug, week, slot, itemId, now()),
      { done: request.t('equip.done'), refused: request.t('equip.errorsHeading'), slot },
    );
  });

  app.post<Posted>('/c/:slug/lineup/unequip', { preHandler: [app.csrfProtection, requireUser] }, async (request, reply) => {
    const form = await posted(request, reply);
    if (!form) return reply;
    const { context, week, itemId } = form;
    return answer(
      request,
      reply,
      context,
      week,
      () => unequipItem(db, context.user.id, context.competition.slug, week, itemId, now()),
      // The slot only says which panel stays open; the item id alone decides what is removed.
      { done: request.t('equip.removed'), refused: request.t('equip.removeErrorsHeading'), slot: SLOTS.find((candidate) => candidate === form.body.slot) },
    );
  });
}
