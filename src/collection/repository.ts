/**
 * Card collection repository (odd/tasks/m3-cards-packs.md S1; game design §3, §10b).
 *
 * - Every card of the competition's rosters is owned at gray without a stored row (implicit gray).
 * - `collection_cards` counts received copies per card and tier; the current tier is the highest tier with copies.
 * - Tier-up spends TIER_UP_COPIES copies at the current tier for one copy at the next tier, serialized per card
 *   with a transaction advisory lock so concurrent tier-ups (double clicks, two instances) never double-spend.
 *
 * Every function takes a pool client or an open transaction (then it runs in a savepoint). Writes fail with a
 * foreign key error when the user is not a member of the competition.
 */
import type { TransactionSql } from "postgres";
import type { Sql } from "../db/client.ts";
import { getCompetitionBySlug, type Db } from "../esports/repository.ts";
import { TIERS, type Tier } from "../game/config.ts";
import type { CardCopies, CardRef, CollectionCard, CollectionScope, TierUpResult } from "./types.ts";

/** Game design §10b: 3 duplicates at the current tier raise the card one tier. */
export const TIER_UP_COPIES = 3;

interface CardRow {
  playerId: number | null;
  teamId: number | null;
}

interface CopiesRow extends CardRow {
  tier: Tier;
  copies: number;
}

export async function competitionIdOf(db: Db, slug: string): Promise<number> {
  const competition = await getCompetitionBySlug(db, slug);
  if (!competition) throw new Error(`Unknown competition "${slug}"`);
  return competition.id;
}

function cardKey(card: CardRef): string {
  return card.kind === "player" ? `player:${card.playerId}` : `coach:${card.teamId}`;
}

function cardOf(row: CardRow): CardRef {
  return row.playerId !== null ? { kind: "player", playerId: row.playerId } : { kind: "coach", teamId: row.teamId as number };
}

function cardColumns(card: CardRef): { player_id: number | null; team_id: number | null } {
  return card.kind === "player" ? { player_id: card.playerId, team_id: null } : { player_id: null, team_id: card.teamId };
}

function emptyCopies(): Record<Tier, number> {
  return { gray: 0, green: 0, blue: 0, purple: 0, gold: 0 };
}

/** Highest tier with copies; gray when there is none. */
function currentTier(copies: Readonly<Record<Tier, number>>): Tier {
  for (let index = TIERS.length - 1; index > 0; index -= 1) {
    const tier = TIERS[index] as Tier;
    if (copies[tier] > 0) return tier;
  }
  return "gray";
}

async function ownedCopies(db: Db, userId: number, competitionId: number): Promise<Map<string, CollectionCard>> {
  const rows = await db<CopiesRow[]>`
    select player_id as "playerId", team_id as "teamId", tier, copies
    from collection_cards
    where user_id = ${userId} and competition_id = ${competitionId}`;
  const cards = new Map<string, CollectionCard>();
  for (const row of rows) {
    const card = cardOf(row);
    const key = cardKey(card);
    const entry = cards.get(key) ?? { card, tier: "gray" as Tier, copies: emptyCopies() };
    entry.copies[row.tier] = row.copies;
    entry.tier = currentTier(entry.copies);
    cards.set(key, entry);
  }
  return cards;
}

/**
 * The user's cards in a competition: every player and coach (team) card of the competition's tournament rosters
 * of `season` (gray unless copies say otherwise), plus any other card the user holds copies of. Player cards
 * first, then coach cards, each by id.
 */
export async function getCollection(db: Db, scope: CollectionScope & { season: number }): Promise<CollectionCard[]> {
  const competitionId = await competitionIdOf(db, scope.competitionSlug);
  const roster = await db<CardRow[]>`
    select distinct r.player_id as "playerId", null::integer as "teamId"
    from tournament_roster r join tournaments t on t.id = r.tournament_id
    where t.competition_id = ${competitionId} and t.season = ${scope.season} and r.role <> 'Coach'
    union
    select distinct null::integer, r.team_id
    from tournament_roster r join tournaments t on t.id = r.tournament_id
    where t.competition_id = ${competitionId} and t.season = ${scope.season}`;
  const owned = await ownedCopies(db, scope.userId, competitionId);
  const cards = new Map<string, CollectionCard>();
  for (const row of roster) {
    const card = cardOf(row);
    cards.set(cardKey(card), { card, tier: "gray", copies: emptyCopies() });
  }
  for (const [key, entry] of owned) cards.set(key, entry);
  const order = (card: CardRef): [number, number] => (card.kind === "player" ? [0, card.playerId] : [1, card.teamId]);
  return [...cards.values()].sort((a, b) => {
    const [ka, ia] = order(a.card);
    const [kb, ib] = order(b.card);
    return ka - kb || ia - ib;
  });
}

/** The current tier of each card, in the same order (gray for cards without copies). */
export async function getCardTiers(db: Db, scope: CollectionScope, cards: readonly CardRef[]): Promise<Tier[]> {
  const competitionId = await competitionIdOf(db, scope.competitionSlug);
  const owned = await ownedCopies(db, scope.userId, competitionId);
  return cards.map((card) => owned.get(cardKey(card))?.tier ?? "gray");
}

/** Adds received copies (packs, rewards). Copies of the same card and tier are summed. */
export async function addCardCopies(db: Db, scope: CollectionScope, copies: readonly CardCopies[]): Promise<void> {
  const totals = new Map<string, { card: CardRef; tier: Tier; count: number }>();
  for (const { card, tier, count = 1 } of copies) {
    if (!Number.isInteger(count) || count < 1) throw new Error(`count must be a positive integer (got ${count})`);
    if (!TIERS.includes(tier)) throw new Error(`Unknown tier "${String(tier)}"`);
    const key = `${cardKey(card)}:${tier}`;
    const entry = totals.get(key) ?? { card, tier, count: 0 };
    entry.count += count;
    totals.set(key, entry);
  }
  if (totals.size === 0) return;
  const competitionId = await competitionIdOf(db, scope.competitionSlug);
  const rows = [...totals.values()].map(({ card, tier, count }) => ({
    user_id: scope.userId,
    competition_id: competitionId,
    ...cardColumns(card),
    tier,
    copies: count,
  }));
  await db`
    insert into collection_cards ${db(rows, "user_id", "competition_id", "player_id", "team_id", "tier", "copies")}
    on conflict (user_id, competition_id, player_id, team_id, tier)
    do update set copies = collection_cards.copies + excluded.copies`;
}

/**
 * Spends TIER_UP_COPIES copies at the card's current tier for one copy at the next tier, atomically.
 * Rejects (changing nothing) when the card is gold or has fewer copies at its current tier.
 */
export async function tierUp(db: Db, scope: CollectionScope, card: CardRef): Promise<TierUpResult> {
  const competitionId = await competitionIdOf(db, scope.competitionSlug);
  const { player_id: playerId, team_id: teamId } = cardColumns(card);
  return (await (db as Sql).begin(async (tx: TransactionSql) => {
    // Serialize per card; the rows are read after the lock, so a waiting tier-up sees the committed result.
    const lockKey = `collection:${scope.userId}:${competitionId}:${cardKey(card)}`;
    await tx`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
    const rows = await tx<CopiesRow[]>`
      select player_id as "playerId", team_id as "teamId", tier, copies
      from collection_cards
      where user_id = ${scope.userId} and competition_id = ${competitionId}
        and player_id is not distinct from ${playerId}::integer and team_id is not distinct from ${teamId}::integer`;
    const copies = emptyCopies();
    for (const row of rows) copies[row.tier] = row.copies;
    const from = currentTier(copies);
    if (from === "gold") return { ok: false, reason: "ALREADY_GOLD", tier: from, copies: copies[from] };
    if (copies[from] < TIER_UP_COPIES) return { ok: false, reason: "NOT_ENOUGH_COPIES", tier: from, copies: copies[from] };
    const to = TIERS[TIERS.indexOf(from) + 1] as Tier;
    await tx`
      update collection_cards set copies = copies - ${TIER_UP_COPIES}
      where user_id = ${scope.userId} and competition_id = ${competitionId}
        and player_id is not distinct from ${playerId}::integer and team_id is not distinct from ${teamId}::integer
        and tier = ${from} and copies >= ${TIER_UP_COPIES}`;
    await addCardCopies(tx, scope, [{ card, tier: to }]);
    return { ok: true, from, to };
  })) as TierUpResult;
}
