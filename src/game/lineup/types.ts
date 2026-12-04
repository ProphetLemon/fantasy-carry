import type { Role } from "../../esports/types.ts";
import type { ItemTier, Tier } from "../config.ts";

export type { Role };

export interface PlayerCard {
  playerId: number;
  teamId: number;
  /** Official roster role of the player; must match the slot it fills. */
  rosterRole: Role;
  tier: Tier;
}

export interface CoachCard {
  teamId: number;
  tier: Tier;
}

export interface ItemGoal {
  stat: string;
  op: ">=" | "<=";
  value: number;
}

/** Two items are identical when tier and goal are equal (id is not compared). */
export interface Item {
  id: string;
  tier: ItemTier;
  goal: ItemGoal;
}

export interface Slot {
  card: PlayerCard;
  items: Item[];
}

export interface CoachSlot {
  card: CoachCard;
  items: Item[];
}

export interface Lineup {
  slots: { Top?: Slot; Jungle?: Slot; Mid?: Slot; Bot?: Slot; Support?: Slot };
  coach?: CoachSlot;
}

export interface LineupContext {
  teamsPlayingThisWeek: ReadonlySet<number>;
  stage: "regular" | "semifinals_or_later";
}

export const VIOLATION_CODES = [
  "MISSING_ROLE",
  "MISSING_COACH",
  "ROLE_MISMATCH",
  "DUPLICATE_PLAYER",
  "TOO_MANY_FROM_TEAM",
  "TEAM_NOT_PLAYING",
  "TOO_MANY_ITEMS",
  "DUPLICATE_ITEM_ON_CARD",
  "OVER_COST_CAP",
] as const;
export type ViolationCode = (typeof VIOLATION_CODES)[number];

export interface Violation {
  code: ViolationCode;
  message: string;
  /** The role slot, or "Coach", the violation refers to (absent for lineup-wide ones). */
  slot?: Role | "Coach";
}

export type LineupValidation = { ok: true } | { ok: false; violations: Violation[] };
