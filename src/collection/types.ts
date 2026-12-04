/** Card collection (odd/tasks/m3-cards-packs.md S1; game design §3). */
import type { Tier } from "../game/config.ts";

/** A player card (players.id) or a coach card (teams.id). */
export type CardRef = { kind: "player"; playerId: number } | { kind: "coach"; teamId: number };

/** A user + competition: the scope of a collection. */
export interface CollectionScope {
  userId: number;
  competitionSlug: string;
}

export interface CollectionCard {
  card: CardRef;
  /** Highest tier with at least one copy; gray when there is none (implicit gray card). */
  tier: Tier;
  /** Received copies per tier. The implicit gray card is not a copy. */
  copies: Record<Tier, number>;
}

export interface CardCopies {
  card: CardRef;
  tier: Tier;
  /** Default 1. */
  count?: number;
}

export type TierUpResult =
  | { ok: true; from: Tier; to: Tier }
  /** `tier` is the card's current tier and `copies` its copies at that tier; nothing changed. */
  | { ok: false; reason: "NOT_ENOUGH_COPIES" | "ALREADY_GOLD"; tier: Tier; copies: number };
