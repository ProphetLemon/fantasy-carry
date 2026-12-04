/** Packs and rewards (odd/tasks/m3-cards-packs.md S4; game design §6, §10b). */
import type { CardRef } from "../collection/types.ts";
import type { ItemTier, Tier } from "../game/config.ts";

export const PACK_SOURCES = ["welcome", "daily", "weekly", "extra"] as const;
export type PackSource = (typeof PACK_SOURCES)[number];

/** A card or item drawn from a seed, before it is granted. */
export type DrawnCard = { kind: "card"; card: CardRef; tier: Tier } | { kind: "item"; definitionId: number; tier: ItemTier };

/** A granted card or item; items carry the inventory row they became. */
export type PackCard = { kind: "card"; card: CardRef; tier: Tier } | { kind: "item"; definitionId: number; tier: ItemTier; inventoryItemId: number };

/** An inventory item discarded by the cap when the pack was opened (U10); it may be one of the pack's own items. */
export interface DiscardedItem {
  inventoryItemId: number;
  definitionId: number;
  tier: ItemTier;
}

/** What an opened pack granted, stored on the pack for audit. */
export interface PackContents {
  cards: PackCard[];
  discarded: DiscardedItem[];
}

export interface Pack {
  id: number;
  userId: number;
  competitionSlug: string;
  source: PackSource;
  /** "welcome", the UTC day (daily) or "<tournament id>:<week label>" (weekly, extra). */
  period: string;
  /** Unsigned 32-bit seed generated server-side when the pack was granted. */
  seed: number;
  /** Login streak of a daily claim; null for other sources. */
  streak: number | null;
  createdAt: Date;
  openedAt: Date | null;
  contents: PackContents | null;
}

/** What a draw can pick from, in a fixed order so a seed always gives the same contents. */
export interface PackPool {
  /** Player cards (by player id) then coach cards (by team id) of the competition's current-season rosters. */
  cards: CardRef[];
  /** Item definitions of the active catalog, by id. */
  items: { id: number; tier: ItemTier }[];
  /** Roster role of each player card (by player id); the welcome pack draws its players from distinct roles. */
  playerRoles?: ReadonlyMap<number, string>;
}

export type GrantWelcomeResult = { granted: true; pack: Pack } | { granted: false; reason: "ALREADY_CLAIMED" | "NOT_MEMBER" };

export type ClaimDailyResult =
  | { granted: true; packId: number; card: PackCard; streak: number; discarded: DiscardedItem[] }
  | { granted: false; reason: "ALREADY_CLAIMED"; streak: number }
  | { granted: false; reason: "NOT_MEMBER" };

export type OpenPackResult =
  /** `opened` is true only for the call that opened it; later calls return the stored contents. */
  | { ok: true; opened: boolean; pack: Pack & { contents: PackContents } }
  | { ok: false; reason: "NOT_FOUND" };

export type GrantWeeklyResult =
  | { status: "NOT_FINAL" }
  | { status: "ALREADY_GRANTED" }
  /** average is null when no member had a lineup. */
  | { status: "GRANTED"; membersWithLineup: number; average: number | null; weekly: number; extra: number };
