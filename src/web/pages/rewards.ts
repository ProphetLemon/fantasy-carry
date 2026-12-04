/**
 * Reward wiring for the competition pages (odd/tasks/m3-cards-packs.md advisory A2): the welcome pack and the weekly
 * packs are granted lazily when a member loads a competition page, with no scheduler, and every page knows what is
 * waiting for the member (unopened packs, today's card).
 *
 * The grants themselves are the pack services' (`src/packs`), which are idempotent under concurrency. The small
 * memories kept here only save queries: they are per app instance, never a source of truth, and a wrong guess can
 * only cost a repeated, harmless call.
 */
import { hashProviderIdentity, hasWelcomeClaim, recordWelcomeClaim } from '../../collection/index.ts';
import type { Sql } from '../../db/client.ts';
import { isWeekFinal, loadCompetitionWeeks } from '../../game/weeks/index.ts';
import { grantFinalWeeklyPacks, grantWelcomePack, listPacks, loadPackPool } from '../../packs/index.ts';
import type { Pack } from '../../packs/index.ts';
import { latestSeason, listIdentities } from './queries.ts';

/** How long one instance waits before looking again for weeks that became final. */
const WEEKLY_CHECK_EVERY_MS = 30_000;
/** The welcome pack needs three player cards and a green item to draw from (`drawWelcomePack`). */
const WELCOME_PLAYER_CARDS = 3;

export interface RewardsOptions {
  db: Sql;
  now: () => Date;
  /** Secret of the welcome-pack identity hashes (U11); see `loadAuthConfig`. */
  identityHashSecret: string;
}

/** What waits for a member in a competition. */
export interface RewardSummary {
  /** Every pack of the member, oldest first (daily cards included). */
  packs: Pack[];
  unopened: Pack[];
  /** Today's (UTC) daily card, once claimed. */
  daily: Pack | null;
  /** False while the competition has no rosters or no item catalog to draw from: nothing can be claimed or opened. */
  available: boolean;
  /** Today's card can be claimed now. */
  dailyReady: boolean;
}

export interface Rewards {
  /** Grants what the member is owed and was not granted yet: the welcome pack and the packs of final weeks. */
  ensure(userId: number, competitionSlug: string): Promise<void>;
  summary(userId: number, competitionSlug: string): Promise<RewardSummary>;
}

export function createRewards(options: RewardsOptions): Rewards {
  const { db, now, identityHashSecret } = options;
  /** `<user>:<competition>` pairs whose welcome pack is settled (granted now or claimed before). */
  const welcomed = new Set<string>();
  /** Competitions known to have cards and items to draw; a catalog is never emptied again. */
  const drawable = new Set<string>();
  /** Per competition: when final weeks were last looked for, and which ones were granted then. */
  const weekly = new Map<string, { checkedAt: number; granted: string }>();

  /**
   * U11: one welcome pack per sign-in identity and competition, even after the account is deleted. Every identity
   * linked to the account is hashed; when any of them already claimed, nothing is granted. Otherwise the pack is
   * granted with the first identity and the others are recorded in the same transaction, so none of them can
   * claim again later.
   */
  async function ensureWelcome(userId: number, competitionSlug: string): Promise<void> {
    const key = `${userId}:${competitionSlug}`;
    if (welcomed.has(key)) return;
    const identities = await listIdentities(db, userId);
    const hashes = identities.map((identity) => hashProviderIdentity(identity.provider, identity.subject, identityHashSecret));
    const [first, ...others] = hashes;
    if (first === undefined) return;
    for (const hash of hashes) {
      if (await hasWelcomeClaim(db, hash, competitionSlug)) {
        welcomed.add(key);
        return;
      }
    }
    const settled = await db.begin(async (tx) => {
      const result = await grantWelcomePack(tx, { userId, competitionSlug, identityHash: first, now: now() });
      if (result.granted) {
        for (const hash of others) await recordWelcomeClaim(tx, hash, competitionSlug);
      }
      return result.granted || result.reason === 'ALREADY_CLAIMED';
    });
    if (settled) welcomed.add(key);
  }

  /** U9: the packs of every week that became final, granted once by whichever page load comes first. */
  async function ensureWeekly(competitionSlug: string): Promise<void> {
    const clock = now();
    const last = weekly.get(competitionSlug);
    const sinceLast = last ? clock.getTime() - last.checkedAt : Number.NaN;
    if (sinceLast >= 0 && sinceLast < WEEKLY_CHECK_EVERY_MS) return;
    const season = await latestSeason(db, competitionSlug);
    if (season === null) return;
    const finalWeeks = (await loadCompetitionWeeks(db, competitionSlug, season))
      .filter((week) => isWeekFinal(week, clock))
      .map((week) => `${season}:${week.tournamentId}:${week.weekLabel}`)
      .join('|');
    if (finalWeeks !== '' && finalWeeks !== last?.granted) {
      await grantFinalWeeklyPacks(db, { competitionSlug, season, now: clock });
    }
    weekly.set(competitionSlug, { checkedAt: clock.getTime(), granted: finalWeeks });
  }

  async function canDraw(competitionSlug: string): Promise<boolean> {
    if (drawable.has(competitionSlug)) return true;
    const pool = await loadPackPool(db, competitionSlug);
    const players = pool.cards.filter((card) => card.kind === 'player').length;
    const ready = players >= WELCOME_PLAYER_CARDS && pool.items.some((item) => item.tier === 'green');
    if (ready) drawable.add(competitionSlug);
    return ready;
  }

  return {
    async ensure(userId, competitionSlug) {
      await ensureWelcome(userId, competitionSlug);
      await ensureWeekly(competitionSlug);
    },

    async summary(userId, competitionSlug) {
      const packs = await listPacks(db, { userId, competitionSlug });
      const today = now().toISOString().slice(0, 10);
      const daily = packs.find((pack) => pack.source === 'daily' && pack.period === today) ?? null;
      const available = await canDraw(competitionSlug);
      return {
        packs,
        unopened: packs.filter((pack) => pack.openedAt === null),
        daily,
        available,
        dailyReady: available && daily === null,
      };
    },
  };
}
