/**
 * Seeded pack draws (S4): pure functions of a seed and a pool, so a stored seed re-derives the same contents (audit).
 * The PRNG is the calibration's mulberry32 (src/calibration/economy/prng.ts), the model the economy was tuned on.
 */
import { randomBytes } from "node:crypto";
import { mulberry32, weightedIndex, type Rng } from "../calibration/economy/prng.ts";
import { ITEM_TIERS, TIERS, type ItemTier } from "../game/config.ts";
import { PACK_CONFIG, type PackConfig } from "./config.ts";
import type { CardRef } from "../collection/index.ts";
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
  const [blue, green1, green2] = playersOfDistinctRoles(rng, players, pool.playerRoles, 3);
  return [
    { kind: "card", card: blue!, tier: "blue" },
    { kind: "card", card: green1!, tier: "green" },
    { kind: "card", card: green2!, tier: "green" },
    { kind: "item", definitionId: pick(rng, green), tier: "green" },
  ];
}

/**
 * `count` different players, each from a different role while the pool has enough roles (decided 2026-12-04: a lineup
 * has one slot per role, so welcome cards of the same role would sit unused). Roles are drawn first, then a player of
 * each; with fewer roles than `count`, the rest come from the remaining players. A player without a known role counts
 * as a role of its own. Deterministic for a seed: groups and leftovers are visited in a fixed order.
 */
function playersOfDistinctRoles(
  rng: Rng,
  players: readonly CardRef[],
  roles: ReadonlyMap<number, string> | undefined,
  count: number,
): CardRef[] {
  const groups = new Map<string, CardRef[]>();
  for (const card of players) {
    const id = card.kind === "player" ? card.playerId : card.teamId;
    const key = roles?.get(id) ?? `player:${id}`;
    groups.set(key, [...(groups.get(key) ?? []), card]);
  }
  const keys = [...groups.keys()].sort();
  const picked: CardRef[] = [];
  while (picked.length < count && keys.length > 0) {
    const group = groups.get(keys.splice(Math.floor(rng() * keys.length), 1)[0]!)!;
    picked.push(group.splice(Math.floor(rng() * group.length), 1)[0]!);
  }
  const rest = [...groups.keys()].sort().flatMap((key) => groups.get(key)!);
  while (picked.length < count) picked.push(rest.splice(Math.floor(rng() * rest.length), 1)[0]!);
  return picked;
}
