/**
 * Packs and rewards service (odd/tasks/m3-cards-packs.md S4; game design §6, §10b U8, U9, U10, U11).
 *
 * Idempotency under concurrency (double clicks, two tabs, several app instances), all enforced by PostgreSQL:
 * - Every grant is a `packs` row with a unique (user, competition, source, period) key and is inserted with
 *   `on conflict do nothing`: a concurrent duplicate waits for the winner's transaction, then conflicts and grants
 *   nothing. The welcome pack also records the identity hash (`recordWelcomeClaim`, unique) in the same transaction.
 * - The daily card is granted in the transaction that inserts its pack row, so a conflicting claim grants nothing.
 * - Opening locks the pack row (`for update`); a waiting opener sees `opened_at` set and returns the stored contents.
 * - Weekly packs insert a `weekly_pack_grants` marker first in the same transaction: one run per week grants.
 * Card copies and items are added through src/collection (`addCardCopies`) and src/items (`addInventoryItems`, cap
 * 15 with U10 discards), inside the same transaction.
 *
 * Seeds come from the OS CSPRNG when a pack is granted and are stored on it; contents are drawn from the seed when it
 * is opened (src/packs/draw.ts) and stored for audit.
 */
import type postgres from "postgres";
import type { TransactionSql } from "postgres";
import { isMember } from "../accounts/index.ts";
import { addCardCopies, recordWelcomeClaim } from "../collection/index.ts";
import { competitionIdOf } from "../collection/repository.ts";
import type { CardRef, CollectionScope } from "../collection/types.ts";
import type { Sql } from "../db/client.ts";
import type { Db } from "../esports/repository.ts";
import { isWeekFinal, loadCompetitionWeeks } from "../game/weeks/index.ts";
import { addInventoryItems, listItemDefinitions } from "../items/index.ts";
import { LineupWeekNotFoundError, materializeCarryOver, scoreLineupForWeek, type WeekRef } from "../lineups/index.ts";
import { drawDailyCard, drawPack, drawWelcomePack, newPackSeed } from "./draw.ts";
import type {
  ClaimDailyResult,
  DiscardedItem,
  DrawnCard,
  GrantWeeklyResult,
  GrantWelcomeResult,
  OpenPackResult,
  Pack,
  PackCard,
  PackContents,
  PackPool,
  PackSource,
} from "./types.ts";

const DAY_MS = 86_400_000;
/** Items granted when no known split ends after `now` (off-season) expire this long after it. Proposal. */
const OFF_SEASON_ITEM_LIFETIME_MS = 90 * DAY_MS;
/** U8: a streak survives one missed day, so the previous claim may be up to 2 days earlier. */
const STREAK_MAX_GAP_DAYS = 2;
const WELCOME_PERIOD = "welcome";
const MAX_INT4 = 2_147_483_647;

function json(tx: TransactionSql, contents: PackContents): postgres.Parameter {
  return tx.json(contents as unknown as postgres.JSONValue);
}

function begin<T>(db: Db, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return (db as Sql).begin(fn) as Promise<T>;
}

// --- Reads ------------------------------------------------------------------------------

async function selectPacks(db: Db, where: postgres.Fragment): Promise<Pack[]> {
  return await db<Pack[]>`
    select p.id, p.user_id as "userId", c.slug as "competitionSlug", p.source, p.period, p.seed::float8 as seed,
           p.streak, p.created_at as "createdAt", p.opened_at as "openedAt", p.contents
    from packs p join competitions c on c.id = p.competition_id
    where ${where}
    order by p.created_at, p.id`;
}

/** The user's packs in a competition, oldest first (only unopened ones with `unopened`). */
export async function listPacks(db: Db, options: CollectionScope & { unopened?: boolean }): Promise<Pack[]> {
  const competitionId = await competitionIdOf(db, options.competitionSlug);
  return await selectPacks(
    db,
    db`p.user_id = ${options.userId} and p.competition_id = ${competitionId} ${options.unopened ? db`and p.opened_at is null` : db``}`,
  );
}

/**
 * What draws pick from: the player cards (by player id) and coach cards (by team id) of the competition's tournament
 * rosters of its latest season with a roster, and the active item definitions of its latest catalog season (by id).
 */
export async function loadPackPool(db: Db, competitionSlug: string): Promise<PackPool> {
  const competitionId = await competitionIdOf(db, competitionSlug);
  const [{ season }] = await db<{ season: number | null }[]>`
    select max(t.season) as season from tournaments t
    where t.competition_id = ${competitionId} and exists (select 1 from tournament_roster r where r.tournament_id = t.id)`;
  const roster =
    season === null
      ? []
      : await db<{ playerId: number | null; teamId: number | null }[]>`
          select distinct r.player_id as "playerId", null::integer as "teamId"
          from tournament_roster r join tournaments t on t.id = r.tournament_id
          where t.competition_id = ${competitionId} and t.season = ${season} and r.role <> 'Coach'
          union
          select distinct null::integer, r.team_id
          from tournament_roster r join tournaments t on t.id = r.tournament_id
          where t.competition_id = ${competitionId} and t.season = ${season}`;
  const players = roster.flatMap((r) => (r.playerId !== null ? [r.playerId] : [])).sort((a, b) => a - b);
  const coaches = roster.flatMap((r) => (r.teamId !== null ? [r.teamId] : [])).sort((a, b) => a - b);
  // Role of each player: the one on their latest tournament roster of that season.
  const roles =
    season === null
      ? []
      : await db<{ playerId: number; role: string }[]>`
          select distinct on (r.player_id) r.player_id as "playerId", r.role
          from tournament_roster r join tournaments t on t.id = r.tournament_id
          where t.competition_id = ${competitionId} and t.season = ${season} and r.role <> 'Coach'
          order by r.player_id, t.start_date desc nulls last, t.id desc`;
  const definitions = await listItemDefinitions(db, { competitionSlug });
  const catalogSeason = Math.max(...definitions.map((d) => d.season));
  return {
    cards: [
      ...players.map((playerId): CardRef => ({ kind: "player", playerId })),
      ...coaches.map((teamId): CardRef => ({ kind: "coach", teamId })),
    ],
    playerRoles: new Map(roles.map((row) => [row.playerId, row.role])),
    items: definitions.filter((d) => d.season === catalogSeason).map((d) => ({ id: d.id, tier: d.tier })),
  };
}

/**
 * End of the split items expire at (§10b, decided 2026-12-04: the split INCLUDING its playoffs): the earliest end
 * after `now` among the competition's splits. A tournament ends at the later of the day after its end date and its
 * last scheduled match. A split groups a regular-season tournament with its playoffs: on Leaguepedia they share the
 * overview page up to a trailing "Season", "Split" or "Playoffs" ("Winter Season" ↔ "Winter Playoffs", "Spring
 * Split" ↔ "Spring Playoffs"); any other tournament (e.g. "Kick-off Tournament") is a split of its own.
 * Off-season (no known split ends after `now`): OFF_SEASON_ITEM_LIFETIME_MS after `now`.
 */
async function splitEnd(db: Db, competitionId: number, now: Date): Promise<Date> {
  const [row] = await db<{ endAt: Date }[]>`
    select max(end_at) as "endAt" from (
      select regexp_replace(t.overview_page, ' (Season|Split|Playoffs)$', '') as split_key,
             greatest(((t.end_date + 1)::timestamp at time zone 'UTC'), max(m.scheduled_at)) as end_at
      from tournaments t left join matches m on m.tournament_id = t.id
      where t.competition_id = ${competitionId}
      group by t.id
    ) ends
    group by split_key
    having max(end_at) > ${now}
    order by max(end_at)
    limit 1`;
  return row?.endAt ?? new Date(now.getTime() + OFF_SEASON_ITEM_LIFETIME_MS);
}

// --- Granting drawn contents ------------------------------------------------------------

async function grantDrawn(
  tx: TransactionSql,
  scope: CollectionScope & { competitionId: number },
  drawn: readonly DrawnCard[],
  source: PackSource,
  now: Date,
): Promise<PackContents> {
  const cards = drawn.flatMap((d) => (d.kind === "card" ? [{ card: d.card, tier: d.tier }] : []));
  if (cards.length > 0) await addCardCopies(tx, scope, cards);
  const items = drawn.flatMap((d) => (d.kind === "item" ? [d] : []));
  let addedIds: number[] = [];
  let discarded: DiscardedItem[] = [];
  if (items.length > 0) {
    const expiresAt = await splitEnd(tx, scope.competitionId, now);
    const result = await addInventoryItems(
      tx,
      { userId: scope.userId, competitionSlug: scope.competitionSlug, now },
      items.map((item) => ({ definitionId: item.definitionId, source, expiresAt })),
    );
    addedIds = result.added.map((item) => item.id);
    discarded = result.discarded.map((item) => ({ inventoryItemId: item.id, definitionId: item.definition.id, tier: item.definition.tier }));
  }
  let next = 0;
  const granted = drawn.map((d): PackCard => (d.kind === "item" ? { ...d, inventoryItemId: addedIds[next++]! } : d));
  return { cards: granted, discarded };
}

// --- Welcome pack -----------------------------------------------------------------------

/**
 * Grants the competition's welcome pack, unopened (U11): once per provider identity hash and competition, even after
 * the account is deleted, and once per user and competition. Rejects non-members without recording the identity.
 */
export async function grantWelcomePack(
  db: Db,
  options: CollectionScope & { identityHash: string; now: Date },
): Promise<GrantWelcomeResult> {
  const { userId, competitionSlug, identityHash, now } = options;
  if (!(await isMember(db, userId, competitionSlug))) return { granted: false, reason: "NOT_MEMBER" };
  const competitionId = await competitionIdOf(db, competitionSlug);
  return await begin(db, async (tx) => {
    if (!(await recordWelcomeClaim(tx, identityHash, competitionSlug))) return { granted: false, reason: "ALREADY_CLAIMED" };
    const inserted = await tx<{ id: number }[]>`
      insert into packs (user_id, competition_id, source, period, seed, created_at)
      values (${userId}, ${competitionId}, 'welcome', ${WELCOME_PERIOD}, ${newPackSeed()}, ${now})
      on conflict do nothing
      returning id`;
    if (inserted.length === 0) return { granted: false, reason: "ALREADY_CLAIMED" };
    const [pack] = await selectPacks(tx, tx`p.id = ${inserted[0]!.id}`);
    return { granted: true, pack: pack! };
  });
}

// --- Daily card -------------------------------------------------------------------------

/**
 * The daily login card (U8): one per UTC day of `now`, an item half of the time (rarity weights, items never gray),
 * granted at once and stored as an opened 'daily' pack. The streak grows when the previous claim was at most one
 * missed day earlier and restarts at 1 otherwise.
 */
export async function claimDailyCard(db: Db, options: CollectionScope & { now: Date }): Promise<ClaimDailyResult> {
  const { userId, competitionSlug, now } = options;
  if (!(await isMember(db, userId, competitionSlug))) return { granted: false, reason: "NOT_MEMBER" };
  const competitionId = await competitionIdOf(db, competitionSlug);
  const day = now.toISOString().slice(0, 10);
  const seed = newPackSeed();
  const drawn = drawDailyCard(seed, await loadPackPool(db, competitionSlug));

  return await begin(db, async (tx): Promise<ClaimDailyResult> => {
    const [previous] = await tx<{ period: string; streak: number }[]>`
      select period, streak from packs
      where user_id = ${userId} and competition_id = ${competitionId} and source = 'daily' and period < ${day}
      order by period desc
      limit 1`;
    const gapDays = previous ? (Date.parse(day) - Date.parse(previous.period)) / DAY_MS : Infinity;
    const streak = gapDays <= STREAK_MAX_GAP_DAYS ? previous!.streak + 1 : 1;
    const placeholder: PackContents = { cards: [], discarded: [] };
    const inserted = await tx<{ id: number }[]>`
      insert into packs (user_id, competition_id, source, period, seed, streak, created_at, opened_at, contents)
      values (${userId}, ${competitionId}, 'daily', ${day}, ${seed}, ${streak}, ${now}, ${now}, ${json(tx, placeholder)})
      on conflict do nothing
      returning id`;
    if (inserted.length === 0) {
      const [claimed] = await tx<{ streak: number }[]>`
        select streak from packs
        where user_id = ${userId} and competition_id = ${competitionId} and source = 'daily' and period = ${day}`;
      return { granted: false, reason: "ALREADY_CLAIMED", streak: claimed!.streak };
    }
    const packId = inserted[0]!.id;
    const contents = await grantDrawn(tx, { userId, competitionSlug, competitionId }, [drawn], "daily", now);
    await tx`update packs set contents = ${json(tx, contents)} where id = ${packId}`;
    return { granted: true, packId, card: contents.cards[0]!, streak, discarded: contents.discarded };
  });
}

// --- Opening ----------------------------------------------------------------------------

/**
 * Opens one of the user's packs in the competition: draws its contents from the stored seed (welcome: 1 blue + 2
 * green players + 1 green item; weekly/extra: 5 cards), adds the card copies and items (cap 15, U10 discards
 * reported) and stores the contents. Opening an opened pack returns the stored contents and grants nothing.
 */
export async function openPack(
  db: Db,
  options: CollectionScope & { packId: number; now: Date },
): Promise<OpenPackResult> {
  const { userId, competitionSlug, packId, now } = options;
  if (!Number.isInteger(packId) || packId < 1 || packId > MAX_INT4) return { ok: false, reason: "NOT_FOUND" };
  const competitionId = await competitionIdOf(db, competitionSlug);

  return await begin(db, async (tx): Promise<OpenPackResult> => {
    const locked = await tx<{ id: number }[]>`
      select id from packs where id = ${packId} and user_id = ${userId} and competition_id = ${competitionId}
      for update`;
    if (locked.length === 0) return { ok: false, reason: "NOT_FOUND" };
    const [pack] = await selectPacks(tx, tx`p.id = ${packId}`);
    if (pack!.contents !== null) return { ok: true, opened: false, pack: { ...pack!, contents: pack!.contents } };

    const pool = await loadPackPool(tx, competitionSlug);
    const drawn =
      pack!.source === "welcome"
        ? drawWelcomePack(pack!.seed, pool)
        : pack!.source === "daily"
          ? [drawDailyCard(pack!.seed, pool)]
          : drawPack(pack!.seed, pool);
    const contents = await grantDrawn(tx, { userId, competitionSlug, competitionId }, drawn, pack!.source, now);
    await tx`update packs set opened_at = ${now}, contents = ${json(tx, contents)} where id = ${packId}`;
    return { ok: true, opened: true, pack: { ...pack!, openedAt: now, contents } };
  });
}

// --- Weekly packs -----------------------------------------------------------------------

/**
 * End-of-week packs (U9) once the week is final (48 h after its last match): one 'weekly' pack for every member with
 * a lineup that week (carried-over lineups included, materialized first) and one 'extra' pack for each whose weekly
 * score is above the average of those members (compared exactly in hundredths of a point; a score equal to the
 * average gets no extra pack). A week is granted once: re-runs and concurrent runs return
 * ALREADY_GRANTED. Throws LineupWeekNotFoundError for a week outside the competition's calendar.
 */
export async function grantWeeklyPacks(
  db: Db,
  options: { competitionSlug: string; week: WeekRef; now: Date },
): Promise<GrantWeeklyResult> {
  const { competitionSlug, week: ref, now } = options;
  const competitionId = await competitionIdOf(db, competitionSlug);
  const [tournament] = await db<{ season: number }[]>`
    select season from tournaments where id = ${ref.tournamentId} and competition_id = ${competitionId}`;
  const week = tournament
    ? (await loadCompetitionWeeks(db, competitionSlug, tournament.season)).find(
        (w) => w.tournamentId === ref.tournamentId && w.weekLabel === ref.weekLabel,
      )
    : undefined;
  if (!week) throw new LineupWeekNotFoundError(competitionSlug, ref);
  if (!isWeekFinal(week, now)) return { status: "NOT_FINAL" };

  const markerOf = (sql: Db) => sql`
    select 1 from weekly_pack_grants
    where competition_id = ${competitionId} and tournament_id = ${ref.tournamentId} and week_label = ${ref.weekLabel}`;
  if ((await markerOf(db)).length > 0) return { status: "ALREADY_GRANTED" };

  await materializeCarryOver(db, competitionSlug, ref, now);
  const lineups = await db<{ id: number; userId: number }[]>`
    select id, user_id as "userId" from lineups
    where competition_id = ${competitionId} and tournament_id = ${ref.tournamentId} and week_label = ${ref.weekLabel}
    order by user_id`;
  // Points are unrounded floats (per-game averages), so a float mean can land a hair below an identical score.
  // U9 compares exactly: totals are rounded to hundredths of a point (the displayed precision) as integers, and
  // `total > sum / n` is evaluated as `total * n > sum`.
  const scores: { userId: number; hundredths: number }[] = [];
  for (const lineup of lineups) {
    scores.push({ userId: lineup.userId, hundredths: Math.round((await scoreLineupForWeek(db, lineup.id)).total * 100) });
  }
  const sum = scores.reduce((acc, s) => acc + s.hundredths, 0);
  const average = scores.length === 0 ? null : sum / scores.length / 100;
  const aboveAverage = scores.filter((s) => s.hundredths * scores.length > sum);

  return await begin(db, async (tx): Promise<GrantWeeklyResult> => {
    const marker = await tx`
      insert into weekly_pack_grants (competition_id, tournament_id, week_label, members_with_lineup, average, granted_at)
      values (${competitionId}, ${ref.tournamentId}, ${ref.weekLabel}, ${scores.length}, ${average}, ${now})
      on conflict do nothing
      returning 1`;
    if (marker.length === 0) return { status: "ALREADY_GRANTED" };
    const period = `${ref.tournamentId}:${ref.weekLabel}`;
    const rows = [
      ...scores.map((s) => ({ source: "weekly", userId: s.userId })),
      ...aboveAverage.map((s) => ({ source: "extra", userId: s.userId })),
    ].map(({ source, userId }) => ({
      user_id: userId,
      competition_id: competitionId,
      source,
      period,
      seed: newPackSeed(),
      created_at: now,
    }));
    if (rows.length > 0) {
      await tx`
        insert into packs ${tx(rows, "user_id", "competition_id", "source", "period", "seed", "created_at")}
        on conflict do nothing`;
    }
    return { status: "GRANTED", membersWithLineup: scores.length, average, weekly: scores.length, extra: aboveAverage.length };
  });
}

/**
 * Grants the weekly packs of every final week of the competition's season not granted yet (lazy, like carry-over;
 * also usable from a job). Returns the weeks granted by this call, in calendar order.
 */
export async function grantFinalWeeklyPacks(
  db: Db,
  options: { competitionSlug: string; season: number; now: Date },
): Promise<{ week: WeekRef; result: Extract<GrantWeeklyResult, { status: "GRANTED" }> }[]> {
  const granted: { week: WeekRef; result: Extract<GrantWeeklyResult, { status: "GRANTED" }> }[] = [];
  for (const w of await loadCompetitionWeeks(db, options.competitionSlug, options.season)) {
    if (!isWeekFinal(w, options.now)) continue;
    const week = { tournamentId: w.tournamentId, weekLabel: w.weekLabel };
    const result = await grantWeeklyPacks(db, { ...options, week });
    if (result.status === "GRANTED") granted.push({ week, result });
  }
  return granted;
}
