/**
 * View models of items (`views/item.eta`) and of the two meters (`views/meter.eta`): the lineup cost against the cap
 * and the inventory against its 15 places. Goals are written as sentences from the definition, never as symbols.
 */
import { defaultConfig, ITEM_TIERS } from '../../game/config.ts';
import type { ItemTier } from '../../game/config.ts';
import type { ItemDefinition } from '../../items/index.ts';
import type { SlotName } from '../../lineups/index.ts';
import type { Language, MessageKey, Translate } from '../i18n/index.ts';
import { ROLE_ICONS, tierName } from './card-views.ts';
import type { TierNumber } from './card-views.ts';
import { fill } from './format.ts';

const LOCALES: Record<Language, string> = { en: 'en-GB', es: 'es-ES' };

/** What `views/item.eta` draws. */
export interface ItemView {
  tier: TierNumber;
  /** "Green item". */
  tierLabel: string;
  /** The stat the goal is about, as a title ("Kills"). */
  name: string;
  /** The slot it fits: a role, the coach, or "Any role". */
  role: string;
  /** Sprite id of the role glyph; empty for any role. */
  roleIcon: string;
  /** The goal as a sentence, bonus included. */
  goal: string;
  /** "+5". */
  bonus: string;
  /** "cost 2". */
  cost: string;
  /** Where the item is ("Available", "Equipped on a lineup", ...); empty hides it. */
  status: string;
  /** When it expires, as an instant the script rewrites in the browser's zone; null hides it. */
  expires: { iso: string; text: string } | null;
  /** Why it cannot be chosen; empty when it can. */
  why: string;
  whyId: string;
}

export function itemTierNumber(tier: ItemTier): TierNumber {
  return (ITEM_TIERS.indexOf(tier) + 2) as TierNumber;
}

function statLabel(t: Translate, definition: Pick<ItemDefinition, 'target' | 'stat'>): string {
  return t(`item.stat.${definition.target}.${definition.stat}` as MessageKey) ?? definition.stat;
}

/** U5, for display only (`equipItem` decides): coach items on the coach, role items on their role, the rest on any player. */
export function itemFitsSlot(definition: Pick<ItemDefinition, 'target' | 'role'>, slot: SlotName): boolean {
  if (definition.target === 'coach') return slot === 'Coach';
  return slot !== 'Coach' && (definition.role === null || definition.role === slot);
}

/** "Green item: Kills (Top)": one item in a sentence or a list. */
export function itemLabel(t: Translate, view: ItemView): string {
  return fill(t('pack.entry.item'), { item: view.tierLabel, name: view.name, role: view.role });
}

export function itemView(
  t: Translate,
  language: Language,
  definition: ItemDefinition,
  extra: Partial<Pick<ItemView, 'status' | 'expires' | 'why' | 'whyId'>> = {},
): ItemView {
  const coach = definition.target === 'coach';
  const stat = statLabel(t, definition);
  const bonus = String(defaultConfig.scoring.itemBonus[definition.tier]);
  const value = new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 2 }).format(definition.threshold);
  return {
    tier: itemTierNumber(definition.tier),
    tierLabel: fill(t('item.tier'), { tier: tierName(t, definition.tier) }),
    name: stat.charAt(0).toLocaleUpperCase(LOCALES[language]) + stat.slice(1),
    role: coach ? t('slot.Coach') : definition.role ? t(`slot.${definition.role}`) : t('item.anyRole'),
    roleIcon: coach ? ROLE_ICONS.Coach : definition.role ? ROLE_ICONS[definition.role] : '',
    goal: fill(t(definition.op === '>=' ? 'item.goal.atLeast' : 'item.goal.atMost'), { bonus, stat, value }),
    bonus: `+${bonus}`,
    cost: fill(t('item.cost'), { cost: String(defaultConfig.itemCost[definition.tier]) }),
    status: '',
    expires: null,
    why: '',
    whyId: '',
    ...extra,
  };
}

/** What `views/meter.eta` draws: the numbers as text first, a bar second. */
export interface MeterView {
  label: string;
  value: number;
  max: number;
  /** Width of the bar's fill in `max` units (never more than `max`). */
  fill: number;
  /** `near` from 90% of the maximum, `over` above it. */
  state: 'ok' | 'near' | 'over';
  /** "19 left" or "3 over". */
  note: string;
}

export function meterView(label: string, value: number, max: number, note: { left: string; over: string }): MeterView {
  const state = value > max ? 'over' : value >= max * 0.9 ? 'near' : 'ok';
  return {
    label,
    value,
    max,
    fill: Math.max(0, Math.min(value, max)),
    state,
    note: fill(state === 'over' ? note.over : note.left, { count: String(Math.abs(max - value)) }),
  };
}
