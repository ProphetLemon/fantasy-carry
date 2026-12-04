import { weightedIndex, type Rng } from "./prng.ts";

/** Tier indexes: 0 gray, 1 green, 2 blue, 3 purple, 4 gold. */
export const TIER_NAMES = ["gray", "green", "blue", "purple", "gold"] as const;
export const MAX_TIER = 4;
/** Item slots per card tier (design doc §3, decided). */
export const SLOTS_BY_TIER = [0, 1, 2, 3, 3] as const;
/** Lineup = 5 player roles + 1 coach. Card index = team * 6 + role (role 5 = coach). */
export const LINEUP_SIZE = 6;

export type RarityWeights = readonly [number, number, number, number, number];

export function slotsForTier(tier: number): number {
  return SLOTS_BY_TIER[tier];
}

export interface PackParams {
  /** Cards in the competition pool (default 10 teams x 6 = 60). */
  poolSize: number;
  packSize: number;
  /** Probability that a card in a pack is an item instead of a player card. */
  itemShare: number;
  /** Relative rarity weights for gray..gold; items ignore the gray weight. */
  weights: RarityWeights;
  itemCap: number;
  dupesForTierUp: number;
}

export interface Collection {
  /** Best owned tier per card (all gray at start, decided rule). */
  tier: Uint8Array;
  /** Duplicates collected at the current tier toward the next tier-up. */
  dupes: Uint8Array;
  /** Item inventory counts by tier; index 0 is unused. */
  items: Int16Array;
  /** Items discarded by the inventory cap. */
  discarded: number;
  /** Player pulls of a lower tier than the owned one (no effect). */
  wasted: number;
  /** Items received in total (packs, daily login, welcome). */
  itemsReceived: number;
}

export function newCollection(poolSize: number): Collection {
  return {
    tier: new Uint8Array(poolSize),
    dupes: new Uint8Array(poolSize),
    items: new Int16Array(MAX_TIER + 1),
    discarded: 0,
    wasted: 0,
    itemsReceived: 0,
  };
}

export type CardOutcome = "new-tier" | "tier-up" | "duplicate" | "wasted";

/**
 * Applies a pulled player card. Assumed rule: a better pull replaces the owned tier;
 * `dupesForTierUp` duplicates at the current tier raise it by one; lower pulls are wasted.
 */
export function applyCard(c: Collection, card: number, pulled: number, dupesForTierUp: number): CardOutcome {
  const owned = c.tier[card];
  if (pulled > owned) {
    c.tier[card] = pulled;
    c.dupes[card] = 0;
    return "new-tier";
  }
  if (pulled < owned) {
    c.wasted++;
    return "wasted";
  }
  if (owned === MAX_TIER) return "duplicate";
  c.dupes[card]++;
  if (c.dupes[card] >= dupesForTierUp) {
    c.tier[card] = owned + 1;
    c.dupes[card] = 0;
    return "tier-up";
  }
  return "duplicate";
}

/** Adds an item respecting the inventory cap; returns the discarded item tier or null. */
export function addItem(c: Collection, tier: number, cap: number): number | null {
  c.itemsReceived++;
  let total = 0;
  for (let t = 1; t <= MAX_TIER; t++) total += c.items[t];
  if (total < cap) {
    c.items[tier]++;
    return null;
  }
  let lowest = tier;
  for (let t = 1; t < tier; t++) {
    if (c.items[t] > 0) {
      lowest = t;
      break;
    }
  }
  c.discarded++;
  if (lowest !== tier) {
    c.items[lowest]--;
    c.items[tier]++;
  }
  return lowest;
}

/** Rolls a rarity tier; items are never gray. */
export function rollTier(rng: Rng, weights: RarityWeights, isItem: boolean): number {
  return weightedIndex(rng, isItem ? [0, weights[1], weights[2], weights[3], weights[4]] : weights);
}

/** Opens one card: an item with probability `itemShare`, otherwise a player card. */
export function openCard(rng: Rng, c: Collection, p: PackParams, itemShare: number): "item" | "player" {
  if (rng() < itemShare) {
    addItem(c, rollTier(rng, p.weights, true), p.itemCap);
    return "item";
  }
  const card = Math.floor(rng() * p.poolSize);
  applyCard(c, card, rollTier(rng, p.weights, false), p.dupesForTierUp);
  return "player";
}

export function openPack(rng: Rng, c: Collection, p: PackParams): { items: number; players: number } {
  let items = 0;
  for (let i = 0; i < p.packSize; i++) if (openCard(rng, c, p, p.itemShare) === "item") items++;
  return { items, players: p.packSize - items };
}

export interface CostModel {
  /** Lineup cost of a card by tier (gray..gold). */
  card: readonly number[];
  /** Lineup cost of an equipped item by tier; index 0 unused. */
  item: readonly number[];
  /** Maximum total lineup cost. */
  cap: number;
}

/** Cheapest lineup that is "maxed": 6 purple cards with all 18 slots filled by the cheapest items. */
export function cheapestMaxedLineupCost(m: CostModel): number {
  return LINEUP_SIZE * m.card[3] + LINEUP_SIZE * SLOTS_BY_TIER[3] * m.item[1];
}

const isPositiveInt = (n: number) => Number.isInteger(n) && n > 0;

/** Returns the list of violated S6 constraints (empty when the cost model is valid). */
export function validateCosts(m: CostModel): string[] {
  const errors: string[] = [];
  if (m.card.length !== 5 || !m.card.every(isPositiveInt)) errors.push("card costs must be 5 positive integers");
  if (m.item.length !== 5 || !m.item.slice(1).every(isPositiveInt)) errors.push("item costs must be 4 positive integers for green..gold");
  if (!isPositiveInt(m.cap)) errors.push("cap must be a positive integer");
  if (errors.length > 0) return errors;
  for (let t = 1; t < 5; t++) if (m.card[t] <= m.card[t - 1]) errors.push("card costs must strictly increase with the tier");
  for (let t = 2; t < 5; t++) if (m.item[t] <= m.item[t - 1]) errors.push("item costs must strictly increase with the tier");
  if (LINEUP_SIZE * m.card[0] > m.cap) errors.push("a gray-only lineup must always be legal (6 x gray cost <= cap)");
  if (cheapestMaxedLineupCost(m) <= m.cap) errors.push("a fully maxed lineup must be impossible (cap below the cheapest maxed lineup)");
  return errors;
}
