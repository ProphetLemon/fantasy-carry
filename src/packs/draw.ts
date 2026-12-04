/**
 * Seeded pack draws (S4): pure functions of a seed and a pool, so a stored seed re-derives the same contents (audit).
 * The PRNG is the calibration's mulberry32 (src/calibration/economy/prng.ts), the model the economy was tuned on.
 */
import { randomBytes } from "node:crypto";
import { mulberry32, weightedIndex, type Rng } from "../calibration/economy/prng.ts";
import { ITEM_TIERS, TIERS, type ItemTier } from "../game/config.ts";
import { PACK_CONFIG, type PackConfig } from "./config.ts";
import type { DrawnCard, PackPool } from "./types.ts";

/** A new unsigned 32-bit seed from the operating system's CSPRNG. */
export function newPackSeed(): number {
  return randomBytes(4).readUInt32BE(0);
}

function pick<T>(rng: Rng, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)] as T;
}

function itemsByTier(pool: PackPool): Map<ItemTier, number[]> {
  const byTier = new Map<ItemTier, number[]>(ITEM_TIERS.map((tier) => [tier, []]));
  for (const item of pool.items) byTier.get(item.tier)?.push(item.id);
  return byTier;
}

function drawOne(rng: Rng, pool: PackPool, byTier: Map<ItemTier, number[]>, itemShare: number, config: PackConfig): DrawnCard {
  if (rng() < itemShare) {
    // Items ignore gray, and tiers without definitions are skipped: the other weights are renormalised.
    const weights = ITEM_TIERS.map((tier) => (byTier.get(tier)!.length > 0 ? config.rarityWeights[tier] : 0));
    const tier = ITEM_TIERS[weightedIndex(rng, weights)] as ItemTier;
    return { kind: "item", definitionId: pick(rng, byTier.get(tier)!), tier };
  }
  const tier = TIERS[weightedIndex(rng, TIERS.map((t) => config.rarityWeights[t]))]!;
  return { kind: "card", card: pick(rng, pool.cards), tier };
}

function checkPool(pool: PackPool): Map<ItemTier, number[]> {
  if (pool.cards.length === 0) throw new Error("The pack pool has no cards: the competition has no current-season roster");
  if (pool.items.length === 0) throw new Error("The pack pool has no active item definitions: generate the item catalog first");
  return itemsByTier(pool);
}

/** A pack: `packSize` cards, each an item with probability `packItemShare`, rarity by `rarityWeights`. */
export function drawPack(seed: number, pool: PackPool, config: PackConfig = PACK_CONFIG): DrawnCard[] {
  const byTier = checkPool(pool);
  const rng = mulberry32(seed);
  return Array.from({ length: config.packSize }, () => drawOne(rng, pool, byTier, config.packItemShare, config));
}

/** The daily login card (U8): an item with probability `dailyItemShare`, rarity by `rarityWeights`. */
export function drawDailyCard(seed: number, pool: PackPool, config: PackConfig = PACK_CONFIG): DrawnCard {
  const byTier = checkPool(pool);
  return drawOne(mulberry32(seed), pool, byTier, config.dailyItemShare, config);
}

/** The welcome pack (§10b): 1 blue + 2 green distinct player cards (coach cards excluded) + 1 green item. */
export function drawWelcomePack(seed: number, pool: PackPool): DrawnCard[] {
  const players = pool.cards.filter((card) => card.kind === "player");
  if (players.length < 3) throw new Error("The welcome pack needs at least 3 player cards in the pool");
  const green = itemsByTier(pool).get("green")!;
  if (green.length === 0) throw new Error("The welcome pack needs a green item definition in the pool");
  const rng = mulberry32(seed);
  const remaining = [...players];
  const take = () => remaining.splice(Math.floor(rng() * remaining.length), 1)[0]!;
  return [
    { kind: "card", card: take(), tier: "blue" },
    { kind: "card", card: take(), tier: "green" },
    { kind: "card", card: take(), tier: "green" },
    { kind: "item", definitionId: pick(rng, green), tier: "green" },
  ];
}
