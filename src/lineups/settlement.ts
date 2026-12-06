/**
 * Item consumption and refunds of a week (odd/tasks/m3-cards-packs.md S5; game design §5, U6).
 *
 * - From the lock on, the week's equipped items are `consumed`.
 * - Once the week is final (WEEK_FINAL_AFTER_MS after its last match), a consumed item whose card's player (or coach
 *   team) played 0 games that week is `refunded`: a new item with source "refund" is added. Its expiry is the later
 *   of the original's and the current end of the original grant's split (S6b, `refundExpiryAt`); it is available, or
 *   already expired when that expiry has passed (it never counts toward the cap, S6c).
 *   A card whose stats of the week are only partly known on Leaguepedia, or whose team has a match of the week with
 *   no ingested games yet (late ingestion), is not refunded yet: it might have played. A team bye is refunded.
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
import { isLocked, isWeekFinal, type CompetitionWeek } from "../game/weeks/index.ts";
import { addInventoryItems, refundExpiryAt } from "../items/index.ts";
import type { SlotName } from "./types.ts";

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

/** Re-exported from the game domain (single source of the 48 h rule). */
export { isWeekFinal };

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
    const incomplete = stats.incompletePlayerRows + stats.incompleteTeamRows > 0 || (await hasMatchWithoutGames(db, target.week, row));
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
      // The split end of the original grant may have moved later since it was consumed (playoffs dated, S6b).
      const expiresAt = await refundExpiryAt(tx, target.competitionId, row.itemId);
      await addInventoryItems(tx, { userId: row.userId, competitionSlug: target.competitionSlug, now }, [
        { definitionId: row.definitionId, source: "refund", expiresAt, refundedFromId: row.itemId },
      ]);
      return true;
    });
    if (done) refunded += 1;
  }
  return refunded;
}

/**
 * True when a match of the card's team (the coach's team, or every team the player is rostered with as a player in
 * the tournament) in the week has no ingested game yet: its 0 games may just be late ingestion. A team without a
 * match that week (bye) has none.
 */
async function hasMatchWithoutGames(db: Db, week: CompetitionWeek, row: ConsumedRow): Promise<boolean> {
  const [{ pending }] = await db<{ pending: boolean }[]>`
    with teams as (
      select ${row.coachTeamId}::int as team_id where ${row.coachTeamId}::int is not null
      union
      select team_id from tournament_roster
      where tournament_id = ${week.tournamentId} and player_id = ${row.playerId}::int and role <> 'Coach'
    )
    select exists (
      select 1 from matches m
      where m.tournament_id = ${week.tournamentId} and m.week_label = ${week.weekLabel}
        and (m.team1_id in (select team_id from teams) or m.team2_id in (select team_id from teams))
        and not exists (select 1 from games g where g.match_id = m.id)
    ) as pending`;
  return pending;
}
