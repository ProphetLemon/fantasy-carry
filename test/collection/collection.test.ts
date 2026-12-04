import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import {
  addCardCopies,
  getCardTiers,
  getCollection,
  tierUp,
  type CardRef,
  type CollectionCard,
} from "../../src/collection/index.ts";
import { createSql } from "../../src/db/client.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, type Seed } from "../lineups/seed.ts";

let db: TestDb;
let seed: Seed;
let userCount = 0;

/** A new member of LEC: every test works on its own collection. */
async function newMember(): Promise<number> {
  userCount += 1;
  const user = await findOrCreateUserByIdentity(db.sql, {
    provider: "discord",
    subject: `collection-${userCount}`,
    displayName: `Collector ${userCount}`,
    avatarUrl: null,
  });
  await joinCompetition(db.sql, user.id, "lec");
  return user.id;
}

const zeroCopies = { gray: 0, green: 0, blue: 0, purple: 0, gold: 0 };

function findCard(cards: readonly CollectionCard[], ref: CardRef): CollectionCard | undefined {
  return cards.find((c) =>
    ref.kind === "player"
      ? c.card.kind === "player" && c.card.playerId === ref.playerId
      : c.card.kind === "coach" && c.card.teamId === ref.teamId,
  );
}

before(async () => {
  db = await createTestDb({ migrate: true });
  seed = await seedLec(db.sql);
});

after(async () => {
  await db?.cleanup();
});

describe("collection (S1)", () => {
  it("owns every roster player and coach card at gray without stored rows", async () => {
    const userId = await newMember();
    const cards = await getCollection(db.sql, { userId, competitionSlug: "lec", season: 2027 });

    // 4 teams x 5 roles = 20 player cards, plus 4 coach cards (one per team).
    assert.equal(cards.filter((c) => c.card.kind === "player").length, 20);
    assert.equal(cards.filter((c) => c.card.kind === "coach").length, 4);
    for (const card of cards) {
      assert.equal(card.tier, "gray");
      assert.deepEqual(card.copies, zeroCopies);
    }
    const [{ count }] = await db.sql<{ count: number }[]>`
      select count(*)::int as count from collection_cards where user_id = ${userId}`;
    assert.equal(count, 0);
  });

  it("counts received copies per tier; the current tier is the highest owned", async () => {
    const userId = await newMember();
    const player: CardRef = { kind: "player", playerId: seed.player("Alpha", "Mid") };
    const coach: CardRef = { kind: "coach", teamId: seed.team.Bravo };
    const scope = { userId, competitionSlug: "lec" };

    await addCardCopies(db.sql, scope, [
      { card: player, tier: "green" },
      { card: player, tier: "green" },
      { card: player, tier: "blue", count: 1 },
      { card: coach, tier: "gray", count: 2 },
    ]);

    const cards = await getCollection(db.sql, { ...scope, season: 2027 });
    assert.deepEqual(findCard(cards, player), { card: player, tier: "blue", copies: { ...zeroCopies, green: 2, blue: 1 } });
    assert.deepEqual(findCard(cards, coach), { card: coach, tier: "gray", copies: { ...zeroCopies, gray: 2 } });
    assert.deepEqual(
      await getCardTiers(db.sql, scope, [player, coach, { kind: "player", playerId: seed.player("Delta", "Top") }]),
      ["blue", "gray", "gray"],
    );
  });

  it("rejects a non-positive copy count and stores nothing", async () => {
    const userId = await newMember();
    const card: CardRef = { kind: "player", playerId: seed.player("Alpha", "Top") };
    await assert.rejects(
      addCardCopies(db.sql, { userId, competitionSlug: "lec" }, [{ card, tier: "green", count: 0 }]),
      /count must be a positive integer/,
    );
    assert.deepEqual(await getCardTiers(db.sql, { userId, competitionSlug: "lec" }, [card]), ["gray"]);
  });

  describe("tier-up", () => {
    it("consumes 3 copies at the current tier and adds one copy at the next tier", async () => {
      const userId = await newMember();
      const scope = { userId, competitionSlug: "lec" };
      const card: CardRef = { kind: "player", playerId: seed.player("Charlie", "Bot") };
      await addCardCopies(db.sql, scope, [{ card, tier: "green", count: 4 }, { card, tier: "gray", count: 3 }]);

      assert.deepEqual(await tierUp(db.sql, scope, card), { ok: true, from: "green", to: "blue" });

      const cards = await getCollection(db.sql, { ...scope, season: 2027 });
      // Lower-tier copies are kept; only the current tier is consumed.
      assert.deepEqual(findCard(cards, card), { card, tier: "blue", copies: { ...zeroCopies, gray: 3, green: 1, blue: 1 } });
    });

    it("tiers up a coach card from gray with 3 gray duplicates", async () => {
      const userId = await newMember();
      const scope = { userId, competitionSlug: "lec" };
      const card: CardRef = { kind: "coach", teamId: seed.team.Delta };
      await addCardCopies(db.sql, scope, [{ card, tier: "gray", count: 3 }]);

      assert.deepEqual(await tierUp(db.sql, scope, card), { ok: true, from: "gray", to: "green" });
      assert.deepEqual(await getCardTiers(db.sql, scope, [card]), ["green"]);
    });

    it("rejects with NOT_ENOUGH_COPIES and changes nothing", async () => {
      const userId = await newMember();
      const scope = { userId, competitionSlug: "lec" };
      const card: CardRef = { kind: "player", playerId: seed.player("Bravo", "Support") };
      await addCardCopies(db.sql, scope, [{ card, tier: "blue", count: 2 }, { card, tier: "green", count: 5 }]);

      assert.deepEqual(await tierUp(db.sql, scope, card), { ok: false, reason: "NOT_ENOUGH_COPIES", tier: "blue", copies: 2 });
      const cards = await getCollection(db.sql, { ...scope, season: 2027 });
      assert.deepEqual(findCard(cards, card)?.copies, { ...zeroCopies, green: 5, blue: 2 });
    });

    it("rejects an implicit gray card with no copies", async () => {
      const userId = await newMember();
      const card: CardRef = { kind: "player", playerId: seed.player("Bravo", "Top") };
      assert.deepEqual(await tierUp(db.sql, { userId, competitionSlug: "lec" }, card), {
        ok: false,
        reason: "NOT_ENOUGH_COPIES",
        tier: "gray",
        copies: 0,
      });
    });

    it("rejects with ALREADY_GOLD and changes nothing", async () => {
      const userId = await newMember();
      const scope = { userId, competitionSlug: "lec" };
      const card: CardRef = { kind: "player", playerId: seed.player("Delta", "Jungle") };
      await addCardCopies(db.sql, scope, [{ card, tier: "gold", count: 3 }]);

      assert.deepEqual(await tierUp(db.sql, scope, card), { ok: false, reason: "ALREADY_GOLD", tier: "gold", copies: 3 });
      const cards = await getCollection(db.sql, { ...scope, season: 2027 });
      assert.deepEqual(findCard(cards, card)?.copies, { ...zeroCopies, gold: 3 });
    });

    it("never double-spends copies under concurrent tier-ups on two connections", async () => {
      const userId = await newMember();
      const scope = { userId, competitionSlug: "lec" };
      const card: CardRef = { kind: "player", playerId: seed.player("Alpha", "Jungle") };
      // 3 gray + 3 green: exactly one tier-up (green -> blue) is possible; a stale read could also spend gray.
      await addCardCopies(db.sql, scope, [{ card, tier: "gray", count: 3 }, { card, tier: "green", count: 3 }]);

      const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
      const other = createSql({ url, schema: db.schema });
      try {
        const results = await Promise.all([
          tierUp(db.sql, scope, card),
          tierUp(other, scope, card),
          tierUp(db.sql, scope, card),
          tierUp(other, scope, card),
        ]);
        assert.equal(results.filter((r) => r.ok).length, 1);
        assert.deepEqual(results.find((r) => r.ok), { ok: true, from: "green", to: "blue" });
        for (const result of results.filter((r) => !r.ok)) {
          assert.deepEqual(result, { ok: false, reason: "NOT_ENOUGH_COPIES", tier: "blue", copies: 1 });
        }
      } finally {
        await other.end({ timeout: 1 });
      }
      const cards = await getCollection(db.sql, { ...scope, season: 2027 });
      assert.deepEqual(findCard(cards, card)?.copies, { ...zeroCopies, gray: 3, blue: 1 });
    });
  });
});
