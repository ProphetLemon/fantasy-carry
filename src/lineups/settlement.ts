/**
 * Item consumption and refunds of a week (odd/tasks/m3-cards-packs.md S5; game design §5, U6).
 *
 * - From the lock on, the week's equipped items are `consumed`.
 * - Once the week is final (WEEK_FINAL_AFTER_MS after its last match), a consumed item whose card's player (or coach
 *   team) played 0 games that week is `refunded`: a new available item with source "refund" is added.
 *   A card whose stats of the week are only partly known on Leaguepedia is not refunded yet: it might have played.
 *
 * Both steps are materialized lazily and idempotently from reads (like the carry-over), with no scheduler: each is
 * guarded by a status transition (`equipped -> consumed`, `consumed -> refunded`) that only one concurrent caller
 * can make, and the refund is added in the same transaction as its transition (and is unique per consumed item).
 */
import type postgres from "postgres";
import type { Sql } from "../db/client.ts";
import type { Db } from "../esports/repository.ts";
import { defaultConfig } from "../game/config.ts";
import { loadWeekStats, scoreCard } from "../game/scoring/index.ts";
import { isLocked, type CompetitionWeek } from "../game/weeks/index.ts";
import { addInventoryItems } from "../items/index.ts";
import { WEEK_FINAL_AFTER_MS, type SlotName } from "./types.ts";

export interface SettlementTarget {
  competitionId: number;
  competitionSlug: string;
  week: CompetitionWeek;
}

export interface SettlementResult {
  /** Equipped items consumed by this call. */
  consumed: number;
  /** Consumed items refunded by this call. */
  refunded: number;
}

/** True once the week's last match is more than WEEK_FINAL_AFTER_MS old; false for a week without scheduled matches. */
export function isWeekFinal(week: Pick<CompetitionWeek, "lastMatchAt">, now: Date): boolean {
  return week.lastMatchAt !== null && now.getTime() - week.lastMatchAt.getTime() > WEEK_FINAL_AFTER_MS;
}

interface ConsumedRow {
  itemId: number;
  userId: number;
  definitionId: number;
  expiresAt: Date;
  slot: SlotName;
  playerId: number | null;
  coachTeamId: number | null;
}

export async function settleWeek(db: Db, target: SettlementTarget, now: Date, userId: number | null): Promise<SettlementResult> {
  const { week } = target;
  if (!isLocked(week, now)) return { consumed: 0, refunded: 0 };
  const where = db`
    l.competition_id = ${target.competitionId} and l.tournament_id = ${week.tournamentId}
    and l.week_label = ${week.weekLabel} and (${userId}::int is null or l.user_id = ${userId}::int)`;

  const consumed = await db`
    update inventory_items i set status = 'consumed', status_changed_at = ${week.lockAt!}
    from lineup_items li join lineups l on l.id = li.lineup_id
    where li.inventory_item_id = i.id and i.status = 'equipped' and ${where}
    returning i.id`;

  const refunded = isWeekFinal(week, now) ? await refundUnplayed(db, target, where, now) : 0;
  return { consumed: consumed.length, refunded };
}

async function refundUnplayed(db: Db, target: SettlementTarget, where: postgres.Fragment, now: Date): Promise<number> {
  const rows = await db<ConsumedRow[]>`
    select i.id as "itemId", i.user_id as "userId", i.definition_id as "definitionId", i.expires_at as "expiresAt",
           li.slot,
           case li.slot when 'Top' then l.top_player_id when 'Jungle' then l.jungle_player_id
                        when 'Mid' then l.mid_player_id when 'Bot' then l.bot_player_id
                        when 'Support' then l.support_player_id end as "playerId",
           case li.slot when 'Coach' then l.coach_team_id end as "coachTeamId"
    from lineup_items li
    join lineups l on l.id = li.lineup_id
    join inventory_items i on i.id = li.inventory_item_id
    where i.status = 'consumed' and ${where}
    order by i.id`;
  if (rows.length === 0) return 0;

  // One stats load per distinct card: only a card whose week is completely known is judged.
  const unplayed = new Map<string, boolean>();
  for (const row of rows) {
    const key = row.slot === "Coach" ? `team:${row.coachTeamId}` : `player:${row.playerId}`;
    if (unplayed.has(key)) continue;
    const { tournamentId, weekLabel } = target.week;
    const stats = await loadWeekStats(db, {
      tournamentId,
      weekLabel,
      playerIds: row.playerId === null ? [] : [row.playerId],
      teamIds: row.coachTeamId === null ? [] : [row.coachTeamId],
    });
    const incomplete = stats.incompletePlayerRows + stats.incompleteTeamRows > 0;
    const card =
      row.slot === "Coach"
        ? scoreCard({ role: "Coach", competitionSlug: target.competitionSlug, games: stats.teamGames, items: [] }, defaultConfig.scoring)
        : scoreCard({ role: row.slot, games: stats.playerGames, items: [] }, defaultConfig.scoring);
    unplayed.set(key, card.refundItems && !incomplete);
  }

  let refunded = 0;
  for (const row of rows) {
    const key = row.slot === "Coach" ? `team:${row.coachTeamId}` : `player:${row.playerId}`;
    if (!unplayed.get(key)) continue;
    const done = await (db as Sql).begin(async (tx) => {
      const moved = await tx`
        update inventory_items set status = 'refunded', status_changed_at = ${now}
        where id = ${row.itemId} and status = 'consumed' returning id`;
      if (moved.length === 0) return false;
      await addInventoryItems(tx, { userId: row.userId, competitionSlug: target.competitionSlug, now }, [
        { definitionId: row.definitionId, source: "refund", expiresAt: row.expiresAt, refundedFromId: row.itemId },
      ]);
      return true;
    });
    if (done) refunded += 1;
  }
  return refunded;
}
