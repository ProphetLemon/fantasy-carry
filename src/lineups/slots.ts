/**
 * Storage of the per-slot card tiers (`lineup_slots`) and the equipped items (`lineup_items`) of lineups
 * (odd/tasks/m3-cards-packs.md S5). Read helpers and the small writes shared by saving, equipping and carry-over.
 * A slot without a row is gray (lineups saved before M3).
 */
import type { Db } from "../esports/repository.ts";
import { TIERS, defaultConfig, type Tier } from "../game/config.ts";
import type { ItemDefinition, ItemStatus } from "../items/index.ts";
import { ROLES, type EquippedItem, type SlotName } from "./types.ts";

export const SLOT_NAMES: readonly SlotName[] = [...ROLES, "Coach"];

export type SlotTiers = Partial<Record<SlotName, Tier>>;

export interface LineupItemRow extends EquippedItem {
  lineupId: number;
  slot: SlotName;
}

export function emptyItems(): Record<SlotName, EquippedItem[]> {
  return { Top: [], Jungle: [], Mid: [], Bot: [], Support: [], Coach: [] };
}

/** The stored tier of each slot row, per lineup. */
export async function loadSlotTiers(db: Db, lineupIds: readonly number[]): Promise<Map<number, SlotTiers>> {
  const result = new Map<number, SlotTiers>();
  if (lineupIds.length === 0) return result;
  const rows = await db<{ lineupId: number; slot: SlotName; tier: Tier }[]>`
    select lineup_id as "lineupId", slot, tier from lineup_slots where lineup_id = any(${[...lineupIds]}::int[])`;
  for (const row of rows) {
    const tiers = result.get(row.lineupId) ?? {};
    tiers[row.slot] = row.tier;
    result.set(row.lineupId, tiers);
  }
  return result;
}

/**
 * The items equipped on the lineups, in equip order (inventory item id). Only items in a lineup status (equipped,
 * consumed, refunded) count: a row pointing to an item that left the lineup otherwise (discarded, expired) is never
 * shown, validated or scored.
 */
export async function loadLineupItems(db: Db, lineupIds: readonly number[]): Promise<LineupItemRow[]> {
  if (lineupIds.length === 0) return [];
  const rows = await db<{ lineupId: number; slot: SlotName; inventoryItemId: number; status: ItemStatus; d: ItemDefinition }[]>`
    select li.lineup_id as "lineupId", li.slot, li.inventory_item_id as "inventoryItemId", i.status,
           json_build_object(
             'id', d.id, 'key', d.key, 'competitionSlug', c.slug, 'season', d.season, 'target', d.target,
             'role', d.role, 'stat', d.stat, 'op', d.op, 'threshold', d.threshold, 'tier', d.tier, 'active', d.active
           ) as d
    from lineup_items li
    join inventory_items i on i.id = li.inventory_item_id
    join item_definitions d on d.id = li.definition_id
    join competitions c on c.id = d.competition_id
    where li.lineup_id = any(${[...lineupIds]}::int[])
      and i.status in ('equipped', 'consumed', 'refunded')
    order by li.inventory_item_id`;
  return rows.map(({ d, ...row }) => ({ ...row, definition: d }));
}

export function groupItems(rows: readonly LineupItemRow[]): Map<number, Record<SlotName, EquippedItem[]>> {
  const result = new Map<number, Record<SlotName, EquippedItem[]>>();
  for (const { lineupId, slot, ...item } of rows) {
    const items = result.get(lineupId) ?? emptyItems();
    items[slot].push(item);
    result.set(lineupId, items);
  }
  return result;
}

/** Cost of the cards (gray unless a slot has a tier) and the equipped items of a lineup, against the cap. */
export function slotsCost(
  filled: readonly SlotName[],
  tiers: SlotTiers,
  items: Readonly<Record<SlotName, readonly EquippedItem[]>>,
): number {
  let total = 0;
  for (const slot of filled) {
    total += defaultConfig.cardCost[tiers[slot] ?? "gray"];
    for (const item of items[slot]) total += defaultConfig.itemCost[item.definition.tier];
  }
  return total;
}

/** Writes the tier of each filled slot and removes the rows of the other slots (their items must be gone). */
export async function writeSlotTiers(db: Db, lineupId: number, tiers: SlotTiers): Promise<void> {
  const filled = SLOT_NAMES.filter((slot) => tiers[slot] !== undefined);
  for (const slot of filled) {
    if (!TIERS.includes(tiers[slot]!)) throw new Error(`Unknown tier "${String(tiers[slot])}"`);
  }
  await db`delete from lineup_slots where lineup_id = ${lineupId} and slot <> all(${filled}::text[])`;
  if (filled.length === 0) return;
  const rows = filled.map((slot) => ({ lineup_id: lineupId, slot, tier: tiers[slot]! }));
  await db`
    insert into lineup_slots ${db(rows, "lineup_id", "slot", "tier")}
    on conflict (lineup_id, slot) do update set tier = excluded.tier`;
}
