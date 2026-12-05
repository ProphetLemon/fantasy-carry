/**
 * Data export (odd/tasks/m4-public-beta.md S3; NFR-PRIV-4): `GET /account/export.json` downloads everything the
 * signed-in user owns as one JSON file: profile, linked identities, competitions with their cards, items, packs,
 * lineups and weekly scores, and their private league memberships.
 *
 * - Only the requester's rows are read: every query filters by the user id, and nothing the file names points at
 *   another user (cards are public game data, identified by their Leaguepedia page or team name).
 * - It is read-only: it uses the stored lineups as they are and never materializes a carry-over, a settlement or a
 *   reward, so downloading cannot change the game.
 * - The welcome-pack identity hashes (`welcome_pack_claims`) are not the user's rows (they reference no user, on
 *   purpose: U11); the privacy policy explains them instead. Pack seeds are not exported: they are server-side
 *   randomness, not data about the user.
 * - The file is a list of sections. Adding data is one function in `EXPORT_SECTIONS`.
 */
import type { FastifyInstance } from 'fastify';
import type { User } from '../../accounts/index.ts';
import type { Sql } from '../../db/client.ts';
import type { Db } from '../../esports/repository.ts';
import { TIERS } from '../../game/config.ts';
import type { Tier } from '../../game/config.ts';
import { ITEM_STATUSES, listInventory } from '../../items/index.ts';
import type { InventoryItem } from '../../items/index.ts';
import { ROLES, scoreLineupForWeek } from '../../lineups/index.ts';
import type { SlotName, StoredLineup } from '../../lineups/index.ts';
import { selectLineups } from '../../lineups/service.ts';
import { groupItems, loadLineupItems, loadSlotTiers, SLOT_NAMES } from '../../lineups/slots.ts';
import { listMyLeagues } from '../../leagues/index.ts';
import { listPacks } from '../../packs/index.ts';
import type { Pack, PackCard, PackContents } from '../../packs/index.ts';
import { RATE_LIMITS, rateLimitKey, requireUser, routeLimit } from '../auth/index.ts';
import type { RateLimits } from '../auth/index.ts';

export const EXPORT_FILENAME = 'fantasy-carry-data.json';
export const EXPORT_FORMAT = 'fantasy-carry-export';
export const EXPORT_VERSION = 1;

export interface ExportMembership {
  id: number;
  slug: string;
  name: string;
  joinedAt: Date;
}

/** What every section can use: the requester, the clock and the competitions they joined. */
export interface ExportContext {
  db: Db;
  user: User;
  now: Date;
  memberships: readonly ExportMembership[];
}

/** One top-level key of the file. */
export type ExportSection = (context: ExportContext) => Promise<unknown>;

// --- Card labels --------------------------------------------------------------------------

interface CardLabel {
  kind: 'player' | 'coach';
  /** Players: the canonical Leaguepedia page, the stable id (never the display name). */
  leaguepediaPage?: string;
  /** The player's display name, or the team's name on a coach card, as Leaguepedia publishes them. */
  name: string;
}

type CardKey = { kind: 'player'; playerId: number } | { kind: 'coach'; teamId: number };

class CardLabels {
  readonly #players = new Map<number, CardLabel>();
  readonly #teams = new Map<number, CardLabel>();

  static async load(db: Db, cards: readonly CardKey[]): Promise<CardLabels> {
    const labels = new CardLabels();
    const playerIds = [...new Set(cards.flatMap((card) => (card.kind === 'player' ? [card.playerId] : [])))];
    const teamIds = [...new Set(cards.flatMap((card) => (card.kind === 'coach' ? [card.teamId] : [])))];
    if (playerIds.length > 0) {
      const rows = await db<{ id: number; leaguepediaPage: string; displayName: string }[]>`
        select id, leaguepedia_page as "leaguepediaPage", display_name as "displayName"
        from players where id = any(${playerIds}::int[])`;
      for (const row of rows) labels.#players.set(row.id, { kind: 'player', leaguepediaPage: row.leaguepediaPage, name: row.displayName });
    }
    if (teamIds.length > 0) {
      const rows = await db<{ id: number; name: string }[]>`
        select id, leaguepedia_name as name from teams where id = any(${teamIds}::int[])`;
      for (const row of rows) labels.#teams.set(row.id, { kind: 'coach', name: row.name });
    }
    return labels;
  }

  of(card: CardKey): CardLabel {
    const label = card.kind === 'player' ? this.#players.get(card.playerId) : this.#teams.get(card.teamId);
    // A card always references a row (foreign keys); the fallback only keeps the file valid.
    return label ?? { kind: card.kind, name: '' };
  }
}

const player = (playerId: number): CardKey => ({ kind: 'player', playerId });
const coach = (teamId: number): CardKey => ({ kind: 'coach', teamId });

// --- Sections -----------------------------------------------------------------------------

async function profileSection({ db, user }: ExportContext) {
  const identities = await db<{ provider: string; subject: string }[]>`
    select provider, subject from user_identities where user_id = ${user.id} order by provider, subject`;
  return {
    id: user.id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    createdAt: user.createdAt,
    identities,
  };
}

async function collectionOf(db: Db, userId: number, competitionId: number, labels: CardLabels) {
  const rows = await db<{ playerId: number | null; teamId: number | null; tier: Tier; copies: number }[]>`
    select player_id as "playerId", team_id as "teamId", tier, copies
    from collection_cards
    where user_id = ${userId} and competition_id = ${competitionId} and copies > 0`;
  const cards = new Map<string, { card: CardLabel; tier: Tier; copies: Record<Tier, number>; order: [number, number] }>();
  for (const row of rows) {
    const key: CardKey = row.playerId !== null ? player(row.playerId) : coach(row.teamId as number);
    const id = row.playerId !== null ? `p${row.playerId}` : `t${row.teamId}`;
    const entry = cards.get(id) ?? {
      card: labels.of(key),
      tier: 'gray' as Tier,
      copies: { gray: 0, green: 0, blue: 0, purple: 0, gold: 0 },
      order: (row.playerId !== null ? [0, row.playerId] : [1, row.teamId as number]) as [number, number],
    };
    entry.copies[row.tier] = row.copies;
    cards.set(id, entry);
  }
  return [...cards.values()]
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1])
    .map(({ card, copies }) => ({
      card,
      // The current tier of a card: its highest tier with copies.
      tier: [...TIERS].reverse().find((tier) => copies[tier] > 0) ?? ('gray' as Tier),
      copies,
    }));
}

function itemOf(item: InventoryItem) {
  const { definition } = item;
  return {
    id: item.id,
    status: item.status,
    source: item.source,
    acquiredAt: item.acquiredAt,
    expiresAt: item.expiresAt,
    statusChangedAt: item.statusChangedAt,
    /** The consumed item of this user that this one refunds (source "refund"). */
    refundedFromItemId: item.refundedFromId,
    definition: {
      id: definition.id,
      key: definition.key,
      season: definition.season,
      target: definition.target,
      role: definition.role,
      stat: definition.stat,
      op: definition.op,
      threshold: definition.threshold,
      tier: definition.tier,
    },
  };
}

function packCards(contents: PackContents | null): CardKey[] {
  return (contents?.cards ?? []).flatMap((entry) => (entry.kind === 'card' ? [entry.card] : []));
}

function packOf(pack: Pack, labels: CardLabels) {
  const describe = (entry: PackCard) =>
    entry.kind === 'card'
      ? { kind: 'card' as const, card: labels.of(entry.card), tier: entry.tier }
      : { kind: 'item' as const, itemId: entry.inventoryItemId, definitionId: entry.definitionId, tier: entry.tier };
  return {
    id: pack.id,
    source: pack.source,
    period: pack.period,
    streak: pack.streak,
    createdAt: pack.createdAt,
    openedAt: pack.openedAt,
    contents: pack.contents
      ? {
          cards: pack.contents.cards.map(describe),
          discarded: pack.contents.discarded.map((item) => ({ itemId: item.inventoryItemId, definitionId: item.definitionId, tier: item.tier })),
        }
      : null,
  };
}

async function lineupsOf(db: Db, userId: number, competitionId: number, labels: CardLabels, lineups: readonly StoredLineup[]) {
  if (lineups.length === 0) return [];
  const ids = lineups.map((lineup) => lineup.id);
  const tiers = await loadSlotTiers(db, ids);
  const equipped = groupItems(await loadLineupItems(db, ids));
  const tournaments = await db<{ id: number; name: string }[]>`
    select id, name from tournaments where id = any(${[...new Set(lineups.map((lineup) => lineup.tournamentId))]}::int[])`;
  const tournamentName = new Map(tournaments.map((row) => [row.id, row.name]));

  const result = [];
  for (const lineup of lineups) {
    const score = await scoreLineupForWeek(db, lineup.id);
    const scoreOf = new Map(score.slots.map((slot) => [slot.slot, slot]));
    const cardOf = (slot: SlotName): CardKey | null => {
      if (slot === 'Coach') return lineup.coachTeamId === null ? null : coach(lineup.coachTeamId);
      const playerId = lineup.slots[slot];
      return playerId === null ? null : player(playerId);
    };
    const slots: Record<string, unknown> = {};
    const slotScores: Record<string, unknown> = {};
    for (const slot of SLOT_NAMES) {
      const card = cardOf(slot);
      slots[slot] = {
        card: card === null ? null : labels.of(card),
        tier: card === null ? null : (tiers.get(lineup.id)?.[slot] ?? 'gray'),
        items: (equipped.get(lineup.id)?.[slot] ?? []).map((item) => ({
          inventoryItemId: item.inventoryItemId,
          status: item.status,
          definitionId: item.definition.id,
          definitionKey: item.definition.key,
          tier: item.definition.tier,
        })),
      };
      const slotScore = scoreOf.get(slot);
      slotScores[slot] = {
        points: slotScore?.points ?? 0,
        items: (slotScore?.items ?? []).map((item) => ({ inventoryItemId: item.inventoryItemId, tier: item.tier, hit: item.hit, bonus: item.bonus })),
      };
    }
    result.push({
      id: lineup.id,
      tournamentId: lineup.tournamentId,
      tournament: tournamentName.get(lineup.tournamentId) ?? '',
      weekLabel: lineup.weekLabel,
      savedAt: lineup.savedAt,
      /** The user's own earlier lineup this one was carried over from, if any. */
      copiedFromLineupId: lineup.copiedFromLineupId,
      slots,
      score: { total: score.total, provisional: score.provisional, slots: slotScores },
    });
  }
  return result;
}

async function competitionsSection(context: ExportContext) {
  const { db, user } = context;
  const result = [];
  for (const membership of context.memberships) {
    const scope = { userId: user.id, competitionSlug: membership.slug };
    const items = await listInventory(db, { ...scope, statuses: ITEM_STATUSES });
    const packs = await listPacks(db, scope);
    const lineups = await selectLineups(db, db`l.user_id = ${user.id} and l.competition_id = ${membership.id}`);
    const owned = await db<{ playerId: number | null; teamId: number | null }[]>`
      select distinct player_id as "playerId", team_id as "teamId" from collection_cards
      where user_id = ${user.id} and competition_id = ${membership.id} and copies > 0`;
    const cards: CardKey[] = [
      ...owned.map((row) => (row.playerId !== null ? player(row.playerId) : coach(row.teamId as number))),
      ...packs.flatMap((pack) => packCards(pack.contents)),
      ...lineups.flatMap((lineup) => [
        ...ROLES.flatMap((role) => (lineup.slots[role] === null ? [] : [player(lineup.slots[role])])),
        ...(lineup.coachTeamId === null ? [] : [coach(lineup.coachTeamId)]),
      ]),
    ];
    const labels = await CardLabels.load(db, cards);
    result.push({
      slug: membership.slug,
      name: membership.name,
      joinedAt: membership.joinedAt,
      collection: await collectionOf(db, user.id, membership.id, labels),
      items: items.map(itemOf),
      packs: packs.map((pack) => packOf(pack, labels)),
      lineups: await lineupsOf(db, user.id, membership.id, labels, lineups),
    });
  }
  return result;
}

/**
 * The private leagues the user is in (S1): the league, its competition, when they joined and whether they own it.
 * Nothing about the other members: no names, no ids, no count. The invite code is not exported either: it is the
 * league's shared secret, not data about the user.
 */
async function leaguesSection({ db, user }: ExportContext) {
  const leagues = await listMyLeagues(db, { userId: user.id });
  if (leagues.length === 0) return [];
  const joined = await db<{ leagueId: number; joinedAt: Date }[]>`
    select league_id as "leagueId", joined_at as "joinedAt" from league_members where user_id = ${user.id}`;
  const joinedAt = new Map(joined.map((row) => [row.leagueId, row.joinedAt]));
  return leagues.map((league) => ({
    id: league.id,
    name: league.name,
    competition: league.competitionSlug,
    joinedAt: joinedAt.get(league.id) ?? null,
    isOwner: league.isOwner,
  }));
}

/** The sections of the file, in order. To export more of the user's data, add one function here. */
export const EXPORT_SECTIONS: Record<string, ExportSection> = {
  profile: profileSection,
  competitions: competitionsSection,
  leagues: leaguesSection,
};

/** The whole file for `user`, as plain data (dates are serialized by `JSON.stringify`). */
export async function buildAccountExport(db: Db, user: User, now: Date, sections: Record<string, ExportSection> = EXPORT_SECTIONS) {
  const memberships = await db<ExportMembership[]>`
    select c.id, c.slug, c.name, m.joined_at as "joinedAt"
    from competition_members m join competitions c on c.id = m.competition_id
    where m.user_id = ${user.id}
    order by c.id`;
  const context: ExportContext = { db, user, now, memberships };
  const data: Record<string, unknown> = { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now };
  for (const [key, section] of Object.entries(sections)) data[key] = await section(context);
  return data;
}

// --- Route --------------------------------------------------------------------------------

export interface AccountExportOptions {
  db: Sql;
  /** Clock stamped in the file (injectable for tests). */
  now?: () => Date;
  /** Rate limits; the export uses `dataExport`. */
  rateLimits?: RateLimits;
}

/** Registers `GET /account/export.json`. Register it after the auth plugin and the rate-limit plugin. */
export async function accountExportRoutes(app: FastifyInstance, options: AccountExportOptions): Promise<void> {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const limits = options.rateLimits ?? RATE_LIMITS;

  app.get('/account/export.json', { ...routeLimit(app, limits.dataExport, rateLimitKey), preHandler: requireUser }, async (request, reply) => {
    const user = (await request.getUser()) as User;
    const data = await buildAccountExport(db, user, now());
    return reply
      .header('content-disposition', `attachment; filename="${EXPORT_FILENAME}"`)
      .header('cache-control', 'no-store')
      .type('application/json; charset=utf-8')
      .send(JSON.stringify(data, null, 2));
  });
}
