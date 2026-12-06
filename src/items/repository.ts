/**
 * Item catalog and inventory repository (odd/tasks/m3-cards-packs.md S2, S3; game design §5, §10b).
 *
 * - The catalog of a competition + season is replaced as a whole and idempotently: definitions are keyed by their
 *   natural key (threshold included), so a definition never changes once items point to it; definitions no longer
 *   generated are deactivated, never deleted.
 * - A user owns at most INVENTORY_CAP items per competition (available + equipped). Adding items first expires
 *   overdue ones, then discards available items, lowest tier first, then oldest (U10). Grants to the same inventory
 *   are serialized with a transaction advisory lock, so concurrent grants keep the cap.
 *
 * Every function takes a pool client or an open transaction (then it runs in a savepoint). Inventory writes fail
 * with a foreign key error when the user is not a member of the competition.
 */
import type postgres from "postgres";
import type { TransactionSql } from "postgres";
import { competitionIdOf } from "../collection/repository.ts";
import type { Sql } from "../db/client.ts";
import type { Db } from "../esports/repository.ts";
import { ITEM_TIERS } from "../game/config.ts";
import {
  COACH_ITEM_STATS,
  ITEM_SOURCES,
  ITEM_STATUSES,
  PLAYER_ITEM_STATS,
  type AddInventoryResult,
  type InventoryItem,
  type InventoryScope,
  type ItemDefinition,
  type ItemDefinitionInput,
  type ItemStatus,
  type NewInventoryItem,
} from "./types.ts";

/** Game design §10b: max 15 owned items per competition. */
export const INVENTORY_CAP = 15;

const ROLES = ["Top", "Jungle", "Mid", "Bot", "Support"];
const OWNED: readonly ItemStatus[] = ["available", "equipped"];

// --- Catalog ----------------------------------------------------------------------------

export function itemDefinitionKey(competitionSlug: string, season: number, d: ItemDefinitionInput): string {
  return `${competitionSlug}:${season}:${d.target}:${d.role ?? "any"}:${d.stat}:${d.op}${d.threshold}:${d.tier}`;
}

function validateDefinition(d: ItemDefinitionInput): void {
  const problems: string[] = [];
  if (d.target !== "player" && d.target !== "coach") problems.push(`unknown target "${String(d.target)}"`);
  const stats: readonly string[] = d.target === "coach" ? COACH_ITEM_STATS : PLAYER_ITEM_STATS;
  if (!stats.includes(d.stat)) problems.push(`"${d.stat}" is not a verified ${d.target} stat`);
  if (d.role !== null && (d.target === "coach" || !ROLES.includes(d.role))) problems.push(`invalid role "${d.role}"`);
  if (d.op !== ">=" && d.op !== "<=") problems.push(`unknown op "${String(d.op)}"`);
  if (!Number.isFinite(d.threshold) || d.threshold < 0) problems.push(`invalid threshold ${d.threshold}`);
  if (!ITEM_TIERS.includes(d.tier)) problems.push(`unknown item tier "${String(d.tier)}"`);
  if (problems.length > 0) throw new Error(`Invalid item definition ${JSON.stringify(d)}: ${problems.join("; ")}`);
}

const DEFINITION_COLUMNS = (db: Db) => db`
  d.id, d.key, c.slug as "competitionSlug", d.season, d.target, d.role, d.stat, d.op, d.threshold, d.tier, d.active`;

/**
 * Makes `definitions` the active catalog of the competition + season: upserts them (active) and deactivates the
 * season's other definitions. Running it again with the same input changes nothing.
 */
export async function replaceItemCatalog(
  db: Db,
  scope: { competitionSlug: string; season: number },
  definitions: readonly ItemDefinitionInput[],
): Promise<{ active: number; deactivated: number }> {
  for (const d of definitions) validateDefinition(d);
  const competitionId = await competitionIdOf(db, scope.competitionSlug);
  const rows = [
    ...new Map(
      definitions.map((d) => {
        const key = itemDefinitionKey(scope.competitionSlug, scope.season, d);
        const row = { key, competition_id: competitionId, season: scope.season, target: d.target, role: d.role, stat: d.stat, op: d.op, threshold: d.threshold, tier: d.tier, active: true };
        return [key, row] as const;
      }),
    ).values(),
  ];
  return (await (db as Sql).begin(async (tx: TransactionSql) => {
    if (rows.length > 0) {
      await tx`
        insert into item_definitions ${tx(rows, "key", "competition_id", "season", "target", "role", "stat", "op", "threshold", "tier", "active")}
        on conflict (key) do update set
          competition_id = excluded.competition_id,
          season = excluded.season,
          target = excluded.target,
          role = excluded.role,
          stat = excluded.stat,
          op = excluded.op,
          threshold = excluded.threshold,
          tier = excluded.tier,
          active = excluded.active`;
    }
    const deactivated = await tx`
      update item_definitions set active = false
      where competition_id = ${competitionId} and season = ${scope.season} and active
        and key <> all(${rows.map((row) => row.key)}::text[])
      returning id`;
    return { active: rows.length, deactivated: deactivated.length };
  })) as { active: number; deactivated: number };
}

/** The competition's definitions by id; only active ones unless `includeInactive`. */
export async function listItemDefinitions(
  db: Db,
  options: { competitionSlug: string; season?: number; includeInactive?: boolean },
): Promise<ItemDefinition[]> {
  const competitionId = await competitionIdOf(db, options.competitionSlug);
  return await db<ItemDefinition[]>`
    select ${DEFINITION_COLUMNS(db)}
    from item_definitions d join competitions c on c.id = d.competition_id
    where d.competition_id = ${competitionId}
      ${options.season === undefined ? db`` : db`and d.season = ${options.season}`}
      ${options.includeInactive ? db`` : db`and d.active`}
    order by d.id`;
}

// --- Inventory --------------------------------------------------------------------------

async function selectItems(db: Db, where: postgres.Fragment): Promise<InventoryItem[]> {
  const rows = await db<(Omit<InventoryItem, "definition"> & { d: ItemDefinition })[]>`
    select i.id, i.user_id as "userId", c.slug as "competitionSlug", i.status, i.source,
           i.acquired_at as "acquiredAt", i.expires_at as "expiresAt", i.status_changed_at as "statusChangedAt",
           i.refunded_from_id as "refundedFromId",
           json_build_object(
             'id', d.id, 'key', d.key, 'competitionSlug', c.slug, 'season', d.season, 'target', d.target,
             'role', d.role, 'stat', d.stat, 'op', d.op, 'threshold', d.threshold, 'tier', d.tier, 'active', d.active
           ) as d
    from inventory_items i
    join item_definitions d on d.id = i.definition_id
    join competitions c on c.id = i.competition_id
    where ${where}
    order by i.acquired_at, i.id`;
  return rows.map(({ d, ...item }) => ({ ...item, definition: d }));
}

/** The user's items in a competition, oldest first; owned ones (available + equipped) unless `statuses` is given. */
export async function listInventory(
  db: Db,
  options: InventoryScope & { statuses?: readonly ItemStatus[] },
): Promise<InventoryItem[]> {
  const competitionId = await competitionIdOf(db, options.competitionSlug);
  const statuses = [...(options.statuses ?? OWNED)];
  return await selectItems(
    db,
    db`i.user_id = ${options.userId} and i.competition_id = ${competitionId} and i.status = any(${statuses}::text[])`,
  );
}

/**
 * Marks available items whose `expires_at` is at or before `now` as expired, optionally for one user and/or
 * competition. Equipped items are left alone: they are consumed at the lock. Returns how many expired.
 */
export async function expireInventoryItems(
  db: Db,
  options: { now: Date; userId?: number; competitionSlug?: string },
): Promise<number> {
  const competitionId = options.competitionSlug === undefined ? undefined : await competitionIdOf(db, options.competitionSlug);
  const rows = await db`
    update inventory_items set status = 'expired', status_changed_at = ${options.now}
    where status = 'available' and expires_at <= ${options.now}
      ${options.userId === undefined ? db`` : db`and user_id = ${options.userId}`}
      ${competitionId === undefined ? db`` : db`and competition_id = ${competitionId}`}
    returning id`;
  return rows.length;
}

/**
 * Adds items to the inventory at `now` (default: the current time), then keeps at most INVENTORY_CAP owned items by
 * discarding available ones, lowest tier first, then oldest (U10); the new items are candidates too. A refund whose
 * consumed item was already refunded is skipped. Overdue items are expired first, so they never take a place; a new
 * item whose `expiresAt` is at or before `now` is stored as expired (S6c).
 */
export async function addInventoryItems(
  db: Db,
  scope: InventoryScope & { now?: Date },
  items: readonly NewInventoryItem[],
): Promise<AddInventoryResult> {
  for (const item of items) {
    if (!ITEM_SOURCES.includes(item.source)) throw new Error(`Unknown item source "${String(item.source)}"`);
    if ((item.source === "refund") !== (item.refundedFromId != null)) {
      throw new Error('refundedFromId is required for source "refund" and only for it');
    }
    if (!(item.expiresAt instanceof Date) || Number.isNaN(item.expiresAt.getTime())) throw new Error("expiresAt must be a valid Date");
  }
  const now = scope.now ?? new Date();
  const competitionId = await competitionIdOf(db, scope.competitionSlug);
  return (await (db as Sql).begin(async (tx: TransactionSql) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${`inventory:${scope.userId}:${competitionId}`}, 0))`;
    await expireInventoryItems(tx, { now, userId: scope.userId, competitionSlug: scope.competitionSlug });

    const ids = [...new Set(items.map((item) => item.definitionId))];
    const known = await tx<{ id: number }[]>`
      select id from item_definitions where id = any(${ids}::integer[]) and competition_id = ${competitionId}`;
    const missing = ids.filter((id) => !known.some((row) => row.id === id));
    if (missing.length > 0) {
      throw new Error(`Item definition ${missing.join(", ")} is not an item of competition "${scope.competitionSlug}"`);
    }
    if (items.length === 0) return { added: [], discarded: [] };

    // S6c (M3 advisory A4): an item already past its expiry (e.g. a late refund keeps its original expiry) is stored
    // expired, so it is never usable and never takes a place under the cap; a refund is still recorded once.
    const rows = items.map((item) => ({
      user_id: scope.userId,
      competition_id: competitionId,
      definition_id: item.definitionId,
      status: item.expiresAt.getTime() <= now.getTime() ? "expired" : "available",
      source: item.source,
      acquired_at: now,
      expires_at: item.expiresAt,
      status_changed_at: now,
      refunded_from_id: item.refundedFromId ?? null,
    }));
    const inserted = await tx<{ id: number }[]>`
      insert into inventory_items ${tx(rows, "user_id", "competition_id", "definition_id", "status", "source", "acquired_at", "expires_at", "status_changed_at", "refunded_from_id")}
      on conflict (refunded_from_id) do nothing
      returning id`;
    const addedIds = inserted.map((row) => row.id).sort((a, b) => a - b);

    // Equips are not serialized with grants: an item chosen as a victim may be equipped by a concurrent equip before
    // the discard commits. The discard re-checks `status = 'available'` (re-evaluated after the row lock wait under
    // READ COMMITTED), so it never overwrites an equipped item; then the excess is recounted and other victims are
    // chosen until the cap holds. The new items are always candidates (nobody else sees them yet), so it ends.
    const discarded: { id: number; rank: number; acquiredAt: Date }[] = [];
    for (;;) {
      const [{ owned }] = await tx<{ owned: number }[]>`
        select count(*)::int as owned from inventory_items
        where user_id = ${scope.userId} and competition_id = ${competitionId} and status = any(${[...OWNED]}::text[])`;
      if (owned <= INVENTORY_CAP) break;
      const batch = await tx<{ id: number; rank: number; acquiredAt: Date }[]>`
        with victims as (
          select i.id, array_position(${[...ITEM_TIERS]}::text[], d.tier) as rank, i.acquired_at
          from inventory_items i join item_definitions d on d.id = i.definition_id
          where i.user_id = ${scope.userId} and i.competition_id = ${competitionId} and i.status = 'available'
          order by rank, i.acquired_at, i.id
          limit ${owned - INVENTORY_CAP}
        )
        update inventory_items i set status = 'discarded', status_changed_at = ${now}
        from victims v where i.id = v.id and i.status = 'available'
        returning i.id, v.rank, v.acquired_at as "acquiredAt"`;
      const [{ candidates }] = batch.length > 0 ? [{ candidates: 1 }] : await tx<{ candidates: number }[]>`
        select count(*)::int as candidates from inventory_items
        where user_id = ${scope.userId} and competition_id = ${competitionId} and status = 'available'`;
      if (candidates === 0) break;
      discarded.push(...batch);
    }
    // UPDATE ... RETURNING has no order: restore the discard order.
    const discardedIds = discarded
      .sort((a, b) => a.rank - b.rank || a.acquiredAt.getTime() - b.acquiredAt.getTime() || a.id - b.id)
      .map((row) => row.id);

    const touched = await selectItems(tx, tx`i.id = any(${[...addedIds, ...discardedIds]}::integer[])`);
    const byId = new Map(touched.map((item) => [item.id, item]));
    return {
      added: addedIds.map((id) => byId.get(id) as InventoryItem),
      discarded: discardedIds.map((id) => byId.get(id) as InventoryItem),
    };
  })) as AddInventoryResult;
}
