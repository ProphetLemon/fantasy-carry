/** Human messages for lineup and item rule violations: service codes are mapped to catalog entries, never shown raw. */
import { defaultConfig } from '../../game/config.ts';
import type { CoachSubtitle } from '../../game/staff/index.ts';
import type { EquipViolation } from '../../lineups/index.ts';
import type { MessageKey, Translate } from '../i18n/index.ts';
import { fill } from './format.ts';

type Code = EquipViolation['code'];

const MESSAGE_KEYS: Record<Code, MessageKey> = {
  MISSING_ROLE: 'lineup.error.MISSING_ROLE',
  MISSING_COACH: 'lineup.error.MISSING_COACH',
  ROLE_MISMATCH: 'lineup.error.ROLE_MISMATCH',
  DUPLICATE_PLAYER: 'lineup.error.DUPLICATE_PLAYER',
  TOO_MANY_FROM_TEAM: 'lineup.error.TOO_MANY_FROM_TEAM',
  TEAM_NOT_PLAYING: 'lineup.error.TEAM_NOT_PLAYING',
  TOO_MANY_ITEMS: 'lineup.error.TOO_MANY_ITEMS',
  DUPLICATE_ITEM_ON_CARD: 'lineup.error.DUPLICATE_ITEM_ON_CARD',
  OVER_COST_CAP: 'lineup.error.OVER_COST_CAP',
  NOT_IN_ROSTER: 'lineup.error.NOT_IN_ROSTER',
  EMPTY_SLOT: 'lineup.error.EMPTY_SLOT',
  ITEM_NOT_FOUND: 'lineup.error.ITEM_NOT_FOUND',
  ITEM_NOT_AVAILABLE: 'lineup.error.ITEM_NOT_AVAILABLE',
  ITEM_EXPIRED: 'lineup.error.ITEM_EXPIRED',
  ITEM_ROLE_MISMATCH: 'lineup.error.ITEM_ROLE_MISMATCH',
  ITEM_NOT_EQUIPPED: 'lineup.error.ITEM_NOT_EQUIPPED',
};

/** The coach card's subtitle in the page language; empty when there is nothing to show (only the team name). */
export function coachSubtitleText(t: Translate, subtitle: CoachSubtitle | undefined): string {
  if (subtitle?.kind === 'head') return fill(t('coach.head'), { name: subtitle.name });
  if (subtitle?.kind === 'staff') return fill(t('coach.staff'), { names: subtitle.names.join(' · ') });
  return '';
}

/**
 * The sentence for one violation of a save, an equip or a remove in the page language; unknown codes fall back to a
 * generic message.
 */
export function violationMessage(t: Translate, violation: EquipViolation): string {
  const key = MESSAGE_KEYS[violation.code] ?? 'lineup.error.generic';
  const slot = violation.slot ? t(`slot.${violation.slot}`) : '';
  return fill(t(key), {
    slot,
    max: String(defaultConfig.maxPlayersPerTeam.regular),
    cap: String(defaultConfig.lineupCap),
  });
}
