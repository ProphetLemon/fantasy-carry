/**
 * Item expiry: the end of the split an item was granted in (game design §10b; decided 2026-12-04: the split
 * INCLUDING its playoffs, odd/tasks/m3-cards-packs.md L6; odd/tasks/m4-public-beta.md S6b).
 *
 * One rule for granting and for refreshing:
 * - A tournament ends at the later of the day after its end date and its last scheduled match (a tournament with
 *   neither has no end yet).
 * - A split groups a regular-season tournament with its playoffs: on Leaguepedia they share the overview page up to a
 *   trailing "Season", "Split" or "Playoffs" ("Winter Season" ↔ "Winter Playoffs", "Spring Split" ↔ "Spring
 *   Playoffs"); any other tournament (e.g. "Kick-off Tournament") is a split of its own. It ends at its latest end.
 * - The split of a moment is the one with the earliest end after it. Off-season (none): no split, and items granted
 *   then expire OFF_SEASON_ITEM_LIFETIME_MS later.
 *
 * Playoffs often get their dates on Leaguepedia after items were granted (their split then ended with the regular
 * season, M3 L7). `refreshItemExpiries` (run after every ingestion) re-applies the rule to the live items.
 */
import type postgres from "postgres";
import { competitionIdOf } from "../collection/repository.ts";
import type { Db } from "../esports/repository.ts";

const DAY_MS = 86_400_000;
/** Items granted when no known split ends after `now` (off-season) expire this long after it. Proposal. */
export const OFF_SEASON_ITEM_LIFETIME_MS = 90 * DAY_MS;

export interface SplitEnd {
  /** Overview page of the split's tournaments without the trailing "Season", "Split" or "Playoffs". */
  split: string;
  endAt: Date;
}

/** The competition's splits that have an end, earliest end first. */
export async function loadSplitEnds(db: Db, competitionId: number): Promise<SplitEnd[]> {
  return await db<SplitEnd[]>`
    select split_key as split, max(end_at) as "endAt" from (
      select regexp_replace(t.overview_page, ' (Season|Split|Playoffs)$', '') as split_key,
             greatest(((t.end_date + 1)::timestamp at time zone 'UTC'), max(m.scheduled_at)) as end_at
      from tournaments t left join matches m on m.tournament_id = t.id
      where t.competition_id = ${competitionId}
      group by t.id
    ) ends
    where end_at is not null
    group by split_key
    order by max(end_at), split_key`;
}

/** The split of the moment `at`: the one with the earliest end after it, or null off-season. */
export function splitAt(splits: readonly SplitEnd[], at: Date): SplitEnd | null {
  let found: SplitEnd | null = null;
  for (const split of splits) {
    if (split.endAt.getTime() > at.getTime() && (found === null || split.endAt.getTime() < found.endAt.getTime())) found = split;
  }
  return found;
}

/** Expiry of an item granted at `now` in the competition: the end of its split, or OFF_SEASON_ITEM_LIFETIME_MS later. */
export async function itemExpiryAt(db: Db, competitionId: number, now: Date): Promise<Date> {
  return splitAt(await loadSplitEnds(db, competitionId), now)?.endAt ?? new Date(now.getTime() + OFF_SEASON_ITEM_LIFETIME_MS);
}

/**
 * Grant time of the items matching `where` (alias `i`): their `acquired_at`, or for a refund the `acquired_at` of the
 * original grant at the root of its `refunded_from_id` chain (a refund carries the original's expiry). By id.
 */
async function grantTimes(db: Db, where: postgres.Fragment): Promise<{ id: number; grantedAt: Date; expiresAt: Date }[]> {
  return await db<{ id: number; grantedAt: Date; expiresAt: Date }[]>`
    with recursive chain as (
      select i.id as item_id, i.refunded_from_id as parent_id, i.acquired_at
      from inventory_items i
      where ${where}
      union all
      select c.item_id, p.refunded_from_id, p.acquired_at
      from chain c join inventory_items p on p.id = c.parent_id
    )
    select c.item_id as id, min(c.acquired_at) as "grantedAt", i.expires_at as "expiresAt"
    from chain c join inventory_items i on i.id = c.item_id
    group by c.item_id, i.expires_at
    order by c.item_id`;
}

/**
 * Expiry of the refund of the consumed item `refundedFromId`: the later of its stored expiry and the current end of
 * the split of its original grant, so a refund lasts as long as an unused item of the same grant (S6b), even when the
 * item was consumed before the playoffs got dates. Never earlier than the stored expiry. `addInventoryItems` then
 * stores it expired when that expiry has passed (S6c).
 */
export async function refundExpiryAt(db: Db, competitionId: number, refundedFromId: number): Promise<Date> {
  const [item] = await grantTimes(db, db`i.id = ${refundedFromId} and i.competition_id = ${competitionId}`);
  if (!item) throw new Error(`Inventory item ${refundedFromId} is not an item of competition ${competitionId}`);
  const endAt = splitAt(await loadSplitEnds(db, competitionId), item.grantedAt)?.endAt;
  return endAt !== undefined && endAt.getTime() > item.expiresAt.getTime() ? endAt : item.expiresAt;
}

/**
 * Extends the expiry of the competition's live items (available or equipped, not yet expired at `now`) to the current
 * end of their split when it is later. An item's split is the split of its grant time (`acquired_at`; for a refund,
 * the grant time of the original item, whose expiry it carries). Expiries are never shortened, and terminal items
 * (expired, consumed, discarded, refunded) are never touched. Items granted off-season (90-day lifetime) are extended
 * too once a split ending after their grant time is known and ends later than their expiry (accepted, M4 A1).
 *
 * Idempotent and safe to run concurrently with itself, grants, equips and expiries: each item is updated alone (one
 * row lock per statement, so no deadlock), and the update re-checks its status and `expires_at < new end` after any
 * lock wait, so a second refresh changes nothing and an item expired or consumed meanwhile is left alone.
 */
export async function refreshItemExpiries(db: Db, options: { competitionSlug: string; now: Date }): Promise<{ extended: number }> {
  const { now } = options;
  const competitionId = await competitionIdOf(db, options.competitionSlug);
  const splits = await loadSplitEnds(db, competitionId);
  if (splits.length === 0) return { extended: 0 };
  const items = await grantTimes(
    db,
    db`i.competition_id = ${competitionId} and i.status in ('available', 'equipped') and i.expires_at > ${now}`,
  );

  let extended = 0;
  for (const item of items) {
    const endAt = splitAt(splits, item.grantedAt)?.endAt;
    if (endAt === undefined || endAt.getTime() <= item.expiresAt.getTime()) continue;
    const updated = await db`
      update inventory_items set expires_at = ${endAt}
      where id = ${item.id} and status in ('available', 'equipped') and expires_at > ${now} and expires_at < ${endAt}
      returning id`;
    extended += updated.length;
  }
  return { extended };
}
