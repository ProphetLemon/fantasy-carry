/**
 * View models of items (`views/item.eta`) and of the two meters (`views/meter.eta`): the lineup cost against the cap
 * and the inventory against its 15 places. A goal is written twice from the definition: as a sentence (what assistive
 * technology reads) and as a stat line for the card ("≥ 9 / game").
 */
import { defaultConfig, ITEM_TIERS } from '../../game/config.ts';
import type { ItemTier } from '../../game/config.ts';
import { ITEM_STATUSES } from '../../items/index.ts';
import type { ItemDefinition, ItemStatus } from '../../items/index.ts';
import type { SlotName } from '../../lineups/index.ts';
import type { Language, MessageKey, Translate } from '../i18n/index.ts';
import { ROLE_ICONS, tierName } from './card-views.ts';
import type { TierNumber } from './card-views.ts';
import { fill } from './format.ts';

const LOCALES: Record<Language, string> = { en: 'en-GB', es: 'es-ES' };

/** An item with less than this left before it expires is shown as urgent. */
export const ITEM_URGENT_MS = 72 * 3_600_000;

/** Sprite id of the emblem drawn for each stat (`views/icons.eta`); team kills have their own. */
const EMBLEMS: Record<string, string> = {
  kills: 'e-kills',
  deaths: 'e-deaths',
  assists: 'e-assists',
  cs: 'e-cs',
  gold: 'e-gold',
  vision_score: 'e-vision',
  damage_to_champions: 'e-damage',
  towers: 'e-towers',
  dragons: 'e-dragons',
  barons: 'e-barons',
  rift_heralds: 'e-heralds',
  inhibitors: 'e-inhibitors',
  void_grubs: 'e-grubs',
};

/** The role marks drawn for item cards (`views/icons.eta`): one per slot, and one for an item any role can use. */
const ROLE_MARKS: Record<keyof typeof ROLE_ICONS | 'any', string> = {
  Top: 'ri-top',
  Jungle: 'ri-jgl',
  Mid: 'ri-mid',
  Bot: 'ri-adc',
  Support: 'ri-sup',
  Coach: 'ri-co',
  any: 'ri-any',
};

/** The family of a stat: it picks the silhouette of the socket its emblem sits in. */
export type ItemFamily = 'combat' | 'economy' | 'vision' | 'objective';
const FAMILIES: Record<string, ItemFamily> = {
  kills: 'combat',
  deaths: 'combat',
  assists: 'combat',
  damage_to_champions: 'combat',
  cs: 'economy',
  gold: 'economy',
  vision_score: 'vision',
};

/** When an item expires: the exact instant (rewritten in the browser's zone) and the time left when the page was drawn. */
export interface ItemExpiry {
  iso: string;
  text: string;
  /** "25d", "2d 23h", "20h" or "45m": the units are the same in every language. */
  left: string;
  /** Less than `ITEM_URGENT_MS` left. */
  urgent: boolean;
  expired: boolean;
}

/** What `views/item.eta` draws. */
export interface ItemView {
  tier: TierNumber;
  /** "Green item". */
  tierLabel: string;
  /** The stat the goal is about, as a title ("Kills"), without a bracketed abbreviation. */
  name: string;
  /** The slot it fits: a role, the coach, or "Any role". */
  role: string;
  /** Sprite id of the role glyph (any role has one too). */
  roleIcon: string;
  /** Sprite id of the emblem of the stat, and the family that shapes its socket (anything not listed: objective). */
  emblem: string;
  family: ItemFamily;
  /** The goal as a sentence, bonus included. */
  goal: string;
  /** The goal as a stat line: "≥", "23,000", "/ game" (the name already says what is counted). */
  goalOp: '≥' | '≤';
  goalValue: string;
  goalPer: string;
  /** "+5" and "pts". */
  bonus: string;
  bonusUnit: string;
  /** The lineup cost as a number and its label: "2", "Cost". */
  costValue: string;
  costLabel: string;
  /** Where the item is ("Available", "Equipped on a lineup", ...); empty hides it. */
  status: string;
  /** The status those words name (it picks the look of the pill) and its short form ("Equipped"); empty without one. */
  state: ItemStatus | '';
  pill: string;
  /** When it expires; null hides it. */
  expires: ItemExpiry | null;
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

/** What a page knows about one owned item besides its definition. */
export interface ItemExtra {
  status?: string;
  /** The instant it expires and that instant in words. */
  expires?: { iso: string; text: string } | null;
  /** The instant the page is drawn at (the time left is measured from it). Default: the system clock. */
  now?: Date;
  why?: string;
  whyId?: string;
}

/** The largest unit, and the next one in the last three days: "25d", "2d 23h", "20h", "45m". */
function timeLeft(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days >= 3 || (days > 0 && hours === 0)) return `${days}d`;
  if (days > 0) return `${days}d ${hours}h`;
  return hours > 0 ? `${hours}h` : `${minutes}m`;
}

function expiryOf(expires: { iso: string; text: string }, now: Date): ItemExpiry {
  const left = Date.parse(expires.iso) - now.getTime();
  return { iso: expires.iso, text: expires.text, left: timeLeft(left), urgent: left > 0 && left < ITEM_URGENT_MS, expired: left <= 0 };
}

export function itemView(t: Translate, language: Language, definition: ItemDefinition, extra: ItemExtra = {}): ItemView {
  const coach = definition.target === 'coach';
  const stat = statLabel(t, definition);
  // The card's title is the plain name: a bracketed abbreviation ("creep score (CS)") stays in the sentence only.
  const title = stat.replace(/\s*\([^)]*\)$/, '');
  const bonus = String(defaultConfig.scoring.itemBonus[definition.tier]);
  const cost = String(defaultConfig.itemCost[definition.tier]);
  const value = new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 2 }).format(definition.threshold);
  const status = extra.status ?? '';
  // Pages pass the status in words; the words name exactly one status.
  const state = (status && ITEM_STATUSES.find((candidate) => t(`item.status.${candidate}` as MessageKey) === status)) || '';
  return {
    tier: itemTierNumber(definition.tier),
    tierLabel: fill(t('item.tier'), { tier: tierName(t, definition.tier) }),
    name: title.charAt(0).toLocaleUpperCase(LOCALES[language]) + title.slice(1),
    role: coach ? t('slot.Coach') : definition.role ? t(`slot.${definition.role}`) : t('item.anyRole'),
    roleIcon: ROLE_MARKS[coach ? 'Coach' : (definition.role ?? 'any')],
    emblem: coach && definition.stat === 'kills' ? 'e-team-kills' : (EMBLEMS[definition.stat] ?? 'e-kills'),
    family: FAMILIES[definition.stat] ?? 'objective',
    goal: fill(t(definition.op === '>=' ? 'item.goal.atLeast' : 'item.goal.atMost'), { bonus, stat, value }),
    goalOp: definition.op === '>=' ? '≥' : '≤',
    goalValue: value,
    goalPer: t('item.perGame'),
    bonus: `+${bonus}`,
    bonusUnit: t('item.points'),
    costValue: cost,
    costLabel: t('item.costLabel'),
    status,
    state,
    pill: state ? t(`item.pill.${state}` as MessageKey) : '',
    expires: extra.expires ? expiryOf(extra.expires, extra.now ?? new Date()) : null,
    why: extra.why ?? '',
    whyId: extra.whyId ?? '',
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
