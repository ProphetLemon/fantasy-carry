/** Item catalog and inventory (odd/tasks/m3-cards-packs.md S2, S3; game design §5, §10b). */
import type { Role } from "../esports/types.ts";
import type { ItemTier } from "../game/config.ts";
import type { CoachGoalStat, GoalOp, PlayerGoalStat } from "../game/scoring/index.ts";

export type ItemTarget = "player" | "coach";

/** Verified ScoreboardPlayers fields (game design §8), by column name. */
export const PLAYER_ITEM_STATS: readonly PlayerGoalStat[] = [
  "kills",
  "deaths",
  "assists",
  "cs",
  "gold",
  "vision_score",
  "damage_to_champions",
];

/** Verified per-game team totals (game design §8), by column name. */
export const COACH_ITEM_STATS: readonly CoachGoalStat[] = [
  "kills",
  "towers",
  "dragons",
  "barons",
  "rift_heralds",
  "inhibitors",
  "void_grubs",
];

/** An item goal: "weekly average per game of `stat` `op` `threshold`" (game design §7). */
export interface ItemDefinitionInput {
  target: ItemTarget;
  /** Player items: the only role that may equip it (U5), or null for any role. Coach items: null. */
  role: Role | null;
  stat: PlayerGoalStat | CoachGoalStat;
  op: GoalOp;
  threshold: number;
  tier: ItemTier;
}

export interface ItemDefinition extends ItemDefinitionInput {
  id: number;
  /** Natural key: competition, season, target/role, stat, op, threshold, tier. */
  key: string;
  competitionSlug: string;
  /** Season of the data the threshold was calibrated on. */
  season: number;
  /** False once a later catalog generation no longer produces it; owned items keep pointing to it. */
  active: boolean;
}

export const ITEM_STATUSES = ["available", "equipped", "consumed", "discarded", "expired", "refunded"] as const;
/** Transitions are documented in db/migrations/007_collection_items.sql. Owned = available + equipped. */
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const ITEM_SOURCES = ["welcome", "daily", "weekly", "extra", "refund"] as const;
export type ItemSource = (typeof ITEM_SOURCES)[number];

export interface InventoryScope {
  userId: number;
  competitionSlug: string;
}

export interface NewInventoryItem {
  definitionId: number;
  source: ItemSource;
  /** End of the split (game design §10b). */
  expiresAt: Date;
  /** Required when source is "refund": the consumed item it refunds (granted at most once). */
  refundedFromId?: number | null;
}

export interface InventoryItem {
  id: number;
  userId: number;
  competitionSlug: string;
  definition: ItemDefinition;
  status: ItemStatus;
  source: ItemSource;
  acquiredAt: Date;
  expiresAt: Date;
  statusChangedAt: Date;
  refundedFromId: number | null;
}

export interface AddInventoryResult {
  /** Items inserted by this call (a refund already granted is skipped), in input order. */
  added: InventoryItem[];
  /** Items discarded to stay within INVENTORY_CAP (U10); may include items just added. */
  discarded: InventoryItem[];
}
