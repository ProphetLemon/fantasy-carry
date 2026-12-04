/** Weekly lineups (game design §4; U3, U4). */
import type { Role } from "../esports/types.ts";
import type { ItemTier, Tier } from "../game/config.ts";
import type { CardScore } from "../game/scoring/index.ts";
import type { Violation } from "../game/lineup/index.ts";
import type { ItemDefinition, ItemStatus } from "../items/index.ts";

export const ROLES: readonly Role[] = ["Top", "Jungle", "Mid", "Bot", "Support"];

/** A lineup slot: a player role or the coach. */
export type SlotName = Role | "Coach";

/** The week's points are final this long after its last match (game design §7; same value as the results pages). */
export { WEEK_FINAL_AFTER_MS } from "../game/weeks/index.ts";

/** A competition week: a tournament plus its `matches.week_label`. */
export interface WeekRef {
  tournamentId: number;
  weekLabel: string;
}

/** What the client sends: player ids per role slot and a coach team; null or absent = empty slot. */
export interface LineupInput {
  slots: Partial<Record<Role, number | null>>;
  coachTeamId?: number | null;
}

/** Why a card in a lineup needs the user's attention; the card itself is never changed (U4). */
export interface LineupFlag {
  slot: Role | "Coach";
  /**
   * TEAM_NOT_PLAYING: the card's team has no match that week.
   * NOT_IN_ROSTER: the player (or coach team) is not in that week's tournament roster.
   */
  reason: "TEAM_NOT_PLAYING" | "NOT_IN_ROSTER";
}

export interface StoredLineup {
  id: number;
  userId: number;
  competitionSlug: string;
  tournamentId: number;
  weekLabel: string;
  /** Player id per role; null = empty slot. */
  slots: Record<Role, number | null>;
  coachTeamId: number | null;
  cardTier: Tier;
  savedAt: Date;
  /** The previous week's lineup this one was copied from (U4), if any. */
  copiedFromLineupId: number | null;
}

/** An item equipped on a lineup slot (S5). Its status is `equipped` before the lock and `consumed` after it (U6). */
export interface EquippedItem {
  inventoryItemId: number;
  definition: ItemDefinition;
  status: ItemStatus;
}

export interface WeekLineup extends StoredLineup {
  lockAt: Date | null;
  locked: boolean;
  flags: LineupFlag[];
  /** Card tier of each filled slot, from the collection when the lineup was saved (carry-over: the source's). */
  slotTiers: Partial<Record<SlotName, Tier>>;
  /** Equipped items per slot, in the order they were equipped; every slot is present. */
  items: Record<SlotName, EquippedItem[]>;
  /** Cost of the cards and equipped items against the cap (game config `lineupCap`). */
  cost: number;
}

/** A slot whose player or coach team is not in the week's tournament roster. */
export interface RosterViolation {
  code: "NOT_IN_ROSTER";
  slot: Role | "Coach";
  message: string;
}

export type SaveViolation = Violation | RosterViolation;

export type SaveLineupResult =
  | {
      ok: true;
      lineup: WeekLineup;
      /** Non-blocking violations of a draft (MISSING_ROLE, MISSING_COACH). */
      violations: Violation[];
    }
  | { ok: false; reason: "LOCKED"; lockAt: Date }
  | { ok: false; reason: "NOT_MEMBER" }
  | { ok: false; reason: "INVALID"; violations: SaveViolation[] };

/** The result of one equipped item for the week. */
export interface ItemScore {
  inventoryItemId: number;
  definitionId: number;
  tier: ItemTier;
  hit: boolean;
  bonus: number;
}

export interface SlotScore {
  slot: Role | "Coach";
  /** The equipped items' results, in equip order (empty for an empty slot). */
  items: ItemScore[];
  /** Player id for role slots, team id for the coach slot; null for an empty slot. */
  cardId: number | null;
  /** null for an empty slot (scores 0, U3). */
  score: CardScore | null;
  points: number;
}

/** Why an equip or unequip was rejected, besides the lineup rules of `validateLineup`. */
export interface ItemViolation {
  code:
    | "EMPTY_SLOT"
    | "ITEM_NOT_FOUND"
    | "ITEM_NOT_AVAILABLE"
    | "ITEM_EXPIRED"
    | "ITEM_ROLE_MISMATCH"
    | "ITEM_NOT_EQUIPPED";
  slot?: SlotName;
  message: string;
}

export type EquipViolation = SaveViolation | ItemViolation;

export type EquipResult =
  | {
      ok: true;
      lineup: WeekLineup;
      /** Non-blocking violations of a draft (MISSING_ROLE, MISSING_COACH). */
      violations: Violation[];
    }
  | { ok: false; reason: "LOCKED"; lockAt: Date }
  | { ok: false; reason: "NOT_MEMBER" }
  | { ok: false; reason: "INVALID"; violations: EquipViolation[] };

export interface LineupScore {
  lineupId: number;
  slots: SlotScore[];
  total: number;
  /** True while some of the week's stats of these cards are still unknown on Leaguepedia. */
  provisional: boolean;
}

export interface RankingEntry {
  rank: number;
  userId: number;
  displayName: string;
  avatarUrl: string | null;
  total: number;
}

/** The week does not belong to the competition's calendar. */
export class LineupWeekNotFoundError extends Error {
  constructor(competitionSlug: string, week: WeekRef) {
    super(`No week "${week.weekLabel}" of tournament ${week.tournamentId} in competition "${competitionSlug}"`);
    this.name = "LineupWeekNotFoundError";
  }
}
