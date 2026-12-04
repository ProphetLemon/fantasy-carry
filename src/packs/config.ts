/**
 * Pack economy values (game design §10b, decided 2026-12-04; calibrated in docs/calibration/economy.md) and the
 * welcome-pack identity hash secret.
 */
import type { Tier } from "../game/config.ts";

export interface PackConfig {
  /** Cards per pack. */
  packSize: number;
  /** Probability that a pack card is an item instead of a player or coach card. */
  packItemShare: number;
  /** Probability that the daily login card is an item. */
  dailyItemShare: number;
  /** Relative rarity weights for cards and items; items ignore gray (renormalised over the other tiers). */
  rarityWeights: Readonly<Record<Tier, number>>;
}

export const PACK_CONFIG: Readonly<PackConfig> = Object.freeze({
  packSize: 5,
  packItemShare: 0.35,
  dailyItemShare: 0.5,
  rarityWeights: Object.freeze({ gray: 45, green: 28, blue: 16, purple: 8, gold: 3 }),
});

export const IDENTITY_HASH_SECRET_ENV = "IDENTITY_HASH_SECRET";

/**
 * The secret of `hashProviderIdentity` (U11), from IDENTITY_HASH_SECRET. It must never rotate: a new secret makes
 * every identity that already received a welcome pack look new again.
 */
export function identityHashSecretFrom(env: Readonly<Record<string, string | undefined>>): string {
  const secret = env[IDENTITY_HASH_SECRET_ENV];
  if (!secret) {
    throw new Error(`${IDENTITY_HASH_SECRET_ENV} is required (a random value of at least 32 bytes that never changes).`);
  }
  if (Buffer.byteLength(secret) < 32) throw new Error(`${IDENTITY_HASH_SECRET_ENV} must be at least 32 bytes long.`);
  return secret;
}
