/**
 * View models of the card component (`views/card.eta`) shared by the lineup, the collection and the packs: one card
 * style everywhere (ADR 0011). Tiers are numbered 1 to 5 in views (gray, green, blue, purple, gold).
 */
import type { CardRef } from '../../collection/index.ts';
import type { Role } from '../../esports/types.ts';
import { defaultConfig, TIERS } from '../../game/config.ts';
import type { Tier } from '../../game/config.ts';
import type { CoachSubtitle } from '../../game/staff/index.ts';
import type { MessageKey, Translate } from '../i18n/index.ts';
import { teamLogoOf } from './art.ts';
import type { CardArt, TeamLogo, TeamLogos } from './art.ts';
import { fill } from './format.ts';
import { coachSubtitleText } from './messages.ts';
import type { CardCatalog } from './queries.ts';

/** Sprite ids of the role glyphs (`views/icons.eta`). */
export const ROLE_ICONS: Record<Role | 'Coach', string> = {
  Top: 'r-top',
  Jungle: 'r-jgl',
  Mid: 'r-mid',
  Bot: 'r-adc',
  Support: 'r-sup',
  Coach: 'r-co',
};

/** Text of a team's own emblem: its short name, else the initials of its name (first letters, uppercase, at most 4). */
export function teamEmblem(shortName: string | null, name: string): string {
  const short = shortName?.trim();
  if (short) return short;
  return name
    .split(/\s+/)
    .filter((word) => word !== '')
    .map((word) => [...word][0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 4);
}

export type TierNumber = 1 | 2 | 3 | 4 | 5;

export function tierNumber(tier: Tier): TierNumber {
  return (TIERS.indexOf(tier) + 1) as TierNumber;
}

export function tierName(t: Translate, tier: Tier): string {
  return t(`tier.${tierNumber(tier)}` as MessageKey);
}

/** The item sockets of a card: as many as its tier grants, the first `filled` of them in use. */
export interface CardSlots {
  filled: number;
  total: number;
  text: string;
}

/** What `views/card.eta` draws. */
export interface CardView {
  tier: TierNumber;
  role: Role | 'Coach';
  coach: boolean;
  /** Player name, or the team name on a coach card. */
  name: string;
  /** Team of a player card as neutral text; empty on a coach card. */
  team: string;
  /** Coach card only: head coach or coaching staff; empty when there is nothing to show. */
  subtitle: string;
  /** Signature champion or portrait; null shows the role glyph (on a coach card, the logo or emblem instead). */
  art: CardArt | null;
  /** Coach card only: the team emblem text drawn in the art box; empty on a player card. */
  emblem?: string;
  /**
   * Logo of the card's team (ADR 0014), on coach and player cards; null or absent when there is none, and a coach
   * card then shows its `emblem`.
   */
  teamLogo?: TeamLogo | null;
  /** Why the card needs attention or cannot be chosen; empty when there is nothing to say. */
  note: string;
  /** Id of the note element, named by the radio's `aria-describedby`. */
  noteId: string;
  /** True when the note is a flag on the chosen card (it blocks saving), false when it only explains a disabled card. */
  flagged: boolean;
  /** Lineup cost as text; empty or absent hides it. */
  cost?: string;
  /** Item sockets; null or absent hides them. */
  slots?: CardSlots | null;
}

/** The sockets of a card of `tier` with `filled` items on it; `filled` null means "not in a lineup" (capacity only). */
export function cardSlots(t: Translate, tier: Tier, filled: number | null): CardSlots {
  const total = defaultConfig.slotsPerTier[tier];
  if (total === 0) return { filled: 0, total, text: t('card.noSlots') };
  if (filled === null) return { filled: 0, total, text: fill(t('card.slotCount'), { total: String(total) }) };
  return { filled, total, text: fill(t('card.slots'), { used: String(filled), total: String(total) }) };
}

export interface CardSource {
  t: Translate;
  catalog: CardCatalog;
  art: Map<number, CardArt>;
  subtitles: Map<number, CoachSubtitle>;
  logos: TeamLogos | null;
}

/**
 * A collection or pack card at `tier`, with its lineup cost and item slots; null when the competition's rosters do
 * not know the card (nothing to draw).
 */
export function cardViewOf(source: CardSource, ref: CardRef, tier: Tier): CardView | null {
  const shared = {
    tier: tierNumber(tier),
    note: '',
    noteId: '',
    flagged: false,
    cost: String(defaultConfig.cardCost[tier]),
    slots: cardSlots(source.t, tier, null),
  };
  if (ref.kind === 'coach') {
    const team = source.catalog.teams.get(ref.teamId);
    if (team === undefined) return null;
    const coach = source.subtitles.get(ref.teamId);
    const subtitle = coachSubtitleText(source.t, coach);
    // Only the head coach's portrait (ADR 0013 amendment); a staff list or no head coach keeps the logo/emblem.
    const headArt = coach?.kind === 'head' ? source.art.get(coach.playerId) : undefined;
    return { ...shared, role: 'Coach', coach: true, name: team.name, team: '', subtitle, art: headArt?.portrait ? headArt : null, emblem: team.emblem, teamLogo: teamLogoOf(source.logos, team.name) };
  }
  const player = source.catalog.players.get(ref.playerId);
  if (!player) return null;
  return {
    ...shared,
    role: player.role,
    coach: false,
    name: player.name,
    team: player.teamName,
    teamLogo: teamLogoOf(source.logos, player.teamName),
    subtitle: '',
    art: source.art.get(ref.playerId) ?? null,
  };
}
