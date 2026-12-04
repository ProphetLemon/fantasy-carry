/**
 * Equipping items on lineup cards (odd/tasks/m3-cards-packs.md S5; game design §5; U5, U6).
 *
 * - Only before the week's lock, and only by members. The user's lineup of the week must exist (a carry-over is
 *   materialized first) and have a card in the slot.
 * - The item must be the user's own, `available` and not expiring before the lock. Role items (U5) only go on their
 *   role's slot, null-role items on any player slot, coach items only on the coach slot.
 * - Slots per tier, no duplicate item on a card and the cost cap (cards + items) are `validateLineup`'s; only the
 *   item-related violations of the lineup are reported (a carried-over lineup with other problems can still equip).
 * - Writes are serialized per lineup with an advisory lock, and the `available -> equipped` transition is a
 *   conditional update, so two concurrent equips of the same item (even in two weeks) cannot both succeed.
 * - Unequipping returns the item to `available` (U6). The lock consumes equipped items (settlement.ts).
 */
import type { Sql } from "../db/client.ts";
import type { Db } from "../esports/repository.ts";
import { defaultConfig } from "../game/config.ts";
import { validateLineup, type Violation } from "../game/lineup/index.ts";
import { isLocked } from "../game/weeks/index.ts";
import type { ItemDefinition, ItemStatus } from "../items/index.ts";
import {
  applyTiers,
  buildLineup,
  copyCarryOver,
  findLineup,
  isCompetitionMember,
  lockLineup,
  resolveCards,
  resolveWeek,
  toWeekLineup,
} from "./service.ts";
import { settleWeek, type SettlementResult } from "./settlement.ts";
import { emptyItems, groupItems, loadLineupItems, writeSlotTiers } from "./slots.ts";
import { type EquipResult, type EquipViolation, type ItemViolation, type SlotName, type WeekRef } from "./types.ts";

/** The lineup violations that an equip is responsible for. */
const ITEM_RULES: ReadonlySet<Violation["code"]> = new Set(["TOO_MANY_ITEMS", "DUPLICATE_ITEM_ON_CARD", "OVER_COST_CAP"]);

const reject = (violations: EquipViolation[]): EquipResult => ({ ok: false, reason: "INVALID", violations });
const itemViolation = (code: ItemViolation["code"], message: string, slot?: SlotName): ItemViolation => ({ code, slot, message });

interface OwnedItem {
  id: number;
  status: ItemStatus;
  expiresAt: Date;
  definition: ItemDefinition;
}

async function findOwnedItem(db: Db, userId: number, competitionId: number, itemId: number): Promise<OwnedItem | null> {
  if (!Number.isInteger(itemId) || itemId < 1 || itemId > 2_147_483_647) return null;
  const [row] = await db<{ id: number; status: ItemStatus; expiresAt: Date; d: ItemDefinition }[]>`
    select i.id, i.status, i.expires_at as "expiresAt",
           json_build_object(
             'id', d.id, 'key', d.key, 'competitionSlug', c.slug, 'season', d.season, 'target', d.target,
             'role', d.role, 'stat', d.stat, 'op', d.op, 'threshold', d.threshold, 'tier', d.tier, 'active', d.active
           ) as d
    from inventory_items i
    join item_definitions d on d.id = i.definition_id
    join competitions c on c.id = d.competition_id
    where i.id = ${itemId} and i.user_id = ${userId} and i.competition_id = ${competitionId}`;
  return row ? { id: row.id, status: row.status, expiresAt: row.expiresAt, definition: row.d } : null;
}

/** U5: coach items only on the coach slot; role items on their role; null-role player items on any player slot. */
function fitsSlot(definition: ItemDefinition, slot: SlotName): boolean {
  if (definition.target === "coach") return slot === "Coach";
  return slot !== "Coach" && (definition.role === null || definition.role === slot);
}

/**
 * Equips the user's inventory item on a slot of their lineup for the week. On success the item is `equipped`, the
 * slot tiers are refreshed from the collection (a tier-up since the save counts) and the updated lineup is
 * returned. Rejections (`LOCKED`, `NOT_MEMBER`, or `INVALID` with violations: EMPTY_SLOT, NOT_IN_ROSTER,
 * ITEM_NOT_FOUND, ITEM_NOT_AVAILABLE, ITEM_EXPIRED, ITEM_ROLE_MISMATCH and `validateLineup`'s TOO_MANY_ITEMS,
 * DUPLICATE_ITEM_ON_CARD, OVER_COST_CAP) change nothing. Throws LineupWeekNotFoundError for an unknown week.
 */
export async function equipItem(
  db: Db,
  userId: number,
  competitionSlug: string,
  week: WeekRef,
  slot: SlotName,
  inventoryItemId: number,
  now: Date,
): Promise<EquipResult> {
  const resolved = await resolveWeek(db, competitionSlug, week);
  if (!(await isCompetitionMember(db, userId, resolved.competitionId))) return { ok: false, reason: "NOT_MEMBER" };
  if (isLocked(resolved.week, now)) return { ok: false, reason: "LOCKED", lockAt: resolved.week.lockAt! };

  return (await (db as Sql).begin(async (tx): Promise<EquipResult> => {
    await lockLineup(tx, userId, resolved.competitionId, week);
    await copyCarryOver(tx, resolved, now, userId);
    const lineup = await findLineup(tx, userId, resolved.competitionId, week);
    if (!lineup || (slot === "Coach" ? lineup.coachTeamId === null : lineup.slots[slot] === null)) {
      return reject([itemViolation("EMPTY_SLOT", `${slot}: there is no card in this slot of the week's lineup`, slot)]);
    }
    const cards = await resolveCards(tx, resolved.week, lineup.slots, lineup.coachTeamId);
    if (cards.notInRoster.includes(slot)) {
      return reject([{ code: "NOT_IN_ROSTER", slot, message: `${slot}: the card is not in this week's tournament roster` }]);
    }

    const item = await findOwnedItem(tx, userId, resolved.competitionId, inventoryItemId);
    if (!item) return reject([itemViolation("ITEM_NOT_FOUND", `Item ${inventoryItemId} is not in your inventory`, slot)]);
    const problems: ItemViolation[] = [];
    if (item.status !== "available") {
      problems.push(itemViolation("ITEM_NOT_AVAILABLE", `Item ${item.id} is ${item.status}, not available`, slot));
    }
    if (item.expiresAt.getTime() <= (resolved.week.lockAt ?? now).getTime()) {
      problems.push(itemViolation("ITEM_EXPIRED", `Item ${item.id} expires before the week's lock`, slot));
    }
    if (!fitsSlot(item.definition, slot)) {
      problems.push(itemViolation("ITEM_ROLE_MISMATCH", `${slot}: this item cannot be equipped on this slot`, slot));
    }
    if (problems.length > 0) return reject(problems);

    const tiers = await applyTiers(tx, userId, competitionSlug, cards, lineup.coachTeamId);
    const equipped = groupItems(await loadLineupItems(tx, [lineup.id])).get(lineup.id) ?? emptyItems();
    const withNew = { ...equipped, [slot]: [...equipped[slot], { inventoryItemId: item.id, definition: item.definition, status: "equipped" as const }] };
    const validation = validateLineup(
      buildLineup(cards, lineup.coachTeamId, tiers, withNew),
      { teamsPlayingThisWeek: new Set(resolved.week.teamIds), stage: "regular" },
      defaultConfig,
    );
    const broken = validation.ok ? [] : validation.violations.filter((v) => ITEM_RULES.has(v.code));
    if (broken.length > 0) return reject(broken);

    // The conditional update is what makes concurrent equips of one item safe across lineups.
    const taken = await tx`
      update inventory_items set status = 'equipped', status_changed_at = ${now}
      where id = ${item.id} and user_id = ${userId} and status = 'available'
      returning id`;
    if (taken.length === 0) return reject([itemViolation("ITEM_NOT_AVAILABLE", `Item ${item.id} is no longer available`, slot)]);
    await writeSlotTiers(tx, lineup.id, tiers);
    await tx`
      insert into lineup_items (lineup_id, slot, inventory_item_id, definition_id)
      values (${lineup.id}, ${slot}, ${item.id}, ${item.definition.id})`;

    const draft = validation.ok ? [] : validation.violations.filter((v) => v.code === "MISSING_ROLE" || v.code === "MISSING_COACH");
    return { ok: true, lineup: await toWeekLineup(tx, resolved.week, lineup, now), violations: draft };
  })) as EquipResult;
}

/**
 * Removes an equipped item from the user's lineup of the week and returns it to the inventory as `available` (U6).
 * Rejected from the lock on (`LOCKED`; the item is consumed then), for non-members, and when the item is not equipped
 * on that lineup (`INVALID`, ITEM_NOT_EQUIPPED). Throws LineupWeekNotFoundError for an unknown week.
 */
export async function unequipItem(
  db: Db,
  userId: number,
  competitionSlug: string,
  week: WeekRef,
  inventoryItemId: number,
  now: Date,
): Promise<EquipResult> {
  const resolved = await resolveWeek(db, competitionSlug, week);
  if (!(await isCompetitionMember(db, userId, resolved.competitionId))) return { ok: false, reason: "NOT_MEMBER" };
  if (isLocked(resolved.week, now)) return { ok: false, reason: "LOCKED", lockAt: resolved.week.lockAt! };

  return (await (db as Sql).begin(async (tx): Promise<EquipResult> => {
    await lockLineup(tx, userId, resolved.competitionId, week);
    const lineup = await findLineup(tx, userId, resolved.competitionId, week);
    const equipped = lineup ? (await loadLineupItems(tx, [lineup.id])).find((row) => row.inventoryItemId === inventoryItemId) : undefined;
    if (!lineup || !equipped) {
      return reject([itemViolation("ITEM_NOT_EQUIPPED", `Item ${inventoryItemId} is not equipped on this week's lineup`)]);
    }
    await tx`delete from lineup_items where lineup_id = ${lineup.id} and inventory_item_id = ${inventoryItemId}`;
    await tx`
      update inventory_items set status = 'available', status_changed_at = ${now}
      where id = ${inventoryItemId} and status = 'equipped'`;
    return { ok: true, lineup: await toWeekLineup(tx, resolved.week, lineup, now), violations: [] };
  })) as EquipResult;
}

/**
 * Settles the week's items (S5, U6, game design §5), for the whole competition week or only `userId`:
 * from the lock on, equipped items become `consumed`; once the week is final (WEEK_FINAL_AFTER_MS after its last
 * match), consumed items whose card's player or coach team played 0 games are refunded (`refunded`, plus a new
 * available item with source "refund"). Idempotent and safe under concurrent calls; reads of the week call it
 * themselves, so nothing depends on a scheduler. Returns how many items this call consumed and refunded.
 * Throws LineupWeekNotFoundError for a week outside the competition's calendar.
 */
export async function materializeItemSettlement(
  db: Db,
  competitionSlug: string,
  week: WeekRef,
  now: Date,
  userId?: number,
): Promise<SettlementResult> {
  const resolved = await resolveWeek(db, competitionSlug, week);
  return settleWeek(db, { competitionId: resolved.competitionId, competitionSlug, week: resolved.week }, now, userId ?? null);
}
