import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CardRef } from "../../src/collection/index.ts";
import { ITEM_TIERS, TIERS, type ItemTier } from "../../src/game/config.ts";
import { drawDailyCard, drawPack, drawWelcomePack, identityHashSecretFrom, newPackSeed, PACK_CONFIG, type PackPool } from "../../src/packs/index.ts";

const players: CardRef[] = Array.from({ length: 50 }, (_, i) => ({ kind: "player", playerId: i + 1 }));
const coaches: CardRef[] = Array.from({ length: 10 }, (_, i) => ({ kind: "coach", teamId: i + 1 }));
const pool: PackPool = {
  cards: [...players, ...coaches],
  items: ITEM_TIERS.flatMap((tier, t) => Array.from({ length: 5 }, (_, i) => ({ id: t * 10 + i + 1, tier }))),
};

const SEEDS = 4000;

describe("pack draws (S4)", () => {
  it("configures the decided pack values (game design §10b)", () => {
    assert.equal(PACK_CONFIG.packSize, 5);
    assert.equal(PACK_CONFIG.packItemShare, 0.35);
    assert.equal(PACK_CONFIG.dailyItemShare, 0.5);
    assert.deepEqual(PACK_CONFIG.rarityWeights, { gray: 45, green: 28, blue: 16, purple: 8, gold: 3 });
  });

  it("is deterministic: the same seed and pool give the same contents", () => {
    for (const seed of [0, 1, 2027, 4294967295]) {
      assert.deepEqual(drawPack(seed, pool), drawPack(seed, pool));
      assert.deepEqual(drawDailyCard(seed, pool), drawDailyCard(seed, pool));
      assert.deepEqual(drawWelcomePack(seed, pool), drawWelcomePack(seed, pool));
    }
    assert.notDeepEqual(drawPack(1, pool), drawPack(2, pool));
  });

  it("generates server-side unsigned 32-bit seeds", () => {
    const seeds = Array.from({ length: 20 }, () => newPackSeed());
    for (const seed of seeds) assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= 4294967295);
    assert.ok(new Set(seeds).size > 1);
  });

  it("draws 5 cards per pack, ~35% items, rarity 45/28/16/8/3 for cards and items never gray (renormalised)", () => {
    let items = 0;
    let total = 0;
    const cardTiers = Object.fromEntries(TIERS.map((t) => [t, 0])) as Record<string, number>;
    const itemTiers = Object.fromEntries(ITEM_TIERS.map((t) => [t, 0])) as Record<string, number>;
    for (let seed = 0; seed < SEEDS; seed += 1) {
      const pack = drawPack(seed, pool);
      assert.equal(pack.length, 5);
      for (const drawn of pack) {
        total += 1;
        if (drawn.kind === "item") {
          items += 1;
          itemTiers[drawn.tier] += 1;
          assert.equal(pool.items.find((i) => i.id === drawn.definitionId)?.tier, drawn.tier);
        } else {
          cardTiers[drawn.tier] += 1;
          assert.ok(pool.cards.some((c) => JSON.stringify(c) === JSON.stringify(drawn.card)));
        }
      }
    }
    assert.ok(Math.abs(items / total - 0.35) < 0.02, `item share ${items / total}`);
    const cards = total - items;
    const expectedCard = { gray: 0.45, green: 0.28, blue: 0.16, purple: 0.08, gold: 0.03 };
    for (const tier of TIERS) assert.ok(Math.abs(cardTiers[tier] / cards - expectedCard[tier]) < 0.02, `card ${tier}`);
    for (const tier of ITEM_TIERS) {
      const expected = expectedCard[tier] / 0.55;
      assert.ok(Math.abs(itemTiers[tier] / items - expected) < 0.025, `item ${tier}: ${itemTiers[tier] / items} vs ${expected}`);
    }
  });

  it("draws a daily card that is an item half of the time, with the same rarity", () => {
    let items = 0;
    for (let seed = 0; seed < SEEDS; seed += 1) {
      const card = drawDailyCard(seed, pool);
      if (card.kind === "item") {
        items += 1;
        assert.notEqual(card.tier, "gray");
      }
    }
    assert.ok(Math.abs(items / SEEDS - 0.5) < 0.03, `daily item share ${items / SEEDS}`);
  });

  it("only draws item tiers that have definitions", () => {
    const onlyGreen: PackPool = { cards: pool.cards, items: [{ id: 7, tier: "green" }] };
    for (let seed = 0; seed < 200; seed += 1) {
      for (const drawn of drawPack(seed, onlyGreen)) if (drawn.kind === "item") assert.deepEqual(drawn, { kind: "item", definitionId: 7, tier: "green" as ItemTier });
    }
  });

  it("draws the welcome pack: 1 blue + 2 green distinct player cards (no coach) + 1 green item", () => {
    for (let seed = 0; seed < 300; seed += 1) {
      const [blue, green1, green2, item] = drawWelcomePack(seed, pool);
      assert.equal(blue.kind, "card");
      assert.equal(green1.kind, "card");
      assert.equal(green2.kind, "card");
      assert.deepEqual([blue.tier, green1.tier, green2.tier], ["blue", "green", "green"]);
      const cards = [blue, green1, green2].map((c) => (c.kind === "card" ? c.card : null));
      for (const card of cards) assert.equal(card?.kind, "player");
      assert.equal(new Set(cards.map((c) => JSON.stringify(c))).size, 3);
      assert.equal(item.kind, "item");
      assert.equal(item.tier, "green");
    }
  });

  it("rejects a pool without cards or items", () => {
    assert.throws(() => drawPack(1, { cards: [], items: pool.items }), /no cards/i);
    assert.throws(() => drawPack(1, { cards: pool.cards, items: [] }), /no active item/i);
    assert.throws(() => drawWelcomePack(1, { cards: players.slice(0, 2), items: pool.items }), /at least 3 player cards/i);
    assert.throws(() => drawWelcomePack(1, { cards: players, items: pool.items.filter((i) => i.tier !== "green") }), /green item/i);
  });
});

describe("identity hash secret (U11)", () => {
  it("reads IDENTITY_HASH_SECRET and rejects a missing or short value", () => {
    const secret = "x".repeat(32);
    assert.equal(identityHashSecretFrom({ IDENTITY_HASH_SECRET: secret }), secret);
    assert.throws(() => identityHashSecretFrom({}), /IDENTITY_HASH_SECRET is required/);
    assert.throws(() => identityHashSecretFrom({ IDENTITY_HASH_SECRET: "short" }), /at least 32 bytes/);
  });
});
