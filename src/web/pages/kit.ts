/** What the page modules share: the database, the clock and the helpers every competition page uses. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { User } from '../../accounts/index.ts';
import type { ChampionManifest } from '../../assets/champions.ts';
import type { Sql } from '../../db/client.ts';
import type { CompetitionWeek } from '../../game/weeks/index.ts';
import type { Translate } from '../i18n/index.ts';
import type { Portraits, TeamLogos } from './art.ts';
import { fill } from './format.ts';
import type { RewardSummary } from './rewards.ts';

export const NO_STORE = 'no-store';

/** Leaguepedia's "Week N" in the page language; any other label as stored. Only what is shown: URLs and forms keep it. */
export function displayWeek(t: Translate, label: string): string {
  const number = /^Week (\d+)$/.exec(label)?.[1];
  return number === undefined ? label : fill(t('results.weekName'), { n: number });
}

export interface Competition {
  id: number;
  slug: string;
  name: string;
}

/** The signed-in user in a competition. `rewards` is null for a user who is not a member. */
export interface MemberContext {
  user: User;
  competition: Competition;
  member: boolean;
  rewards: RewardSummary | null;
  /** The request's translator. */
  t: Translate;
}

export type NavTab = 'lineup' | 'results' | 'ranking' | 'cards' | 'packs';

/** What `views/competition-nav.eta` and `views/rewards-banner.eta` draw. */
export interface NavModel {
  slug: string;
  current: NavTab;
  resultsHref: string | null;
  /** Unopened packs. */
  unopened: number;
  /** Today's card can be claimed. */
  daily: boolean;
  /** Number on the Packs tab: unopened packs plus today's card; 0 hides the badge. */
  badge: number;
  /** The badge in words, for assistive technology. */
  waiting: string;
}

export interface PageKit {
  db: Sql;
  now: () => Date;
  /** Champion icons manifest (card art); null when there is none. */
  manifest: ChampionManifest | null;
  /** Player portraits that may be shown (ADR 0013); null when they are switched off. */
  portraits: Portraits | null;
  /** Team logos that may be shown (ADR 0014); null when they are switched off. */
  logos: TeamLogos | null;
  /**
   * The signed-in user (guaranteed by `requireUser`) and the competition, or null after answering: 404 for an
   * unknown competition, a redirect to the competitions list for a non-member when membership is required.
   * A member gets what they are owed (welcome and weekly packs) before the page is drawn.
   */
  memberContext(
    request: FastifyRequest,
    reply: FastifyReply,
    slug: string,
    rule: { requireMembership: boolean },
  ): Promise<MemberContext | null>;
  /** The competition tabs; the results tab points at the current week when there is one. */
  nav(context: MemberContext, current: NavTab, week?: { tournamentId: number; weekLabel: string } | null): Promise<NavModel>;
  currentWeek(slug: string): Promise<CompetitionWeek | null>;
  timeZoneOf(request: FastifyRequest): string;
}

/** The Packs tab badge: how many things wait there, and the same in words. */
export function waitingFor(t: Translate, rewards: RewardSummary | null): Pick<NavModel, 'unopened' | 'daily' | 'badge' | 'waiting'> {
  const unopened = rewards?.unopened.length ?? 0;
  const daily = rewards?.dailyReady ?? false;
  const words = [
    ...(unopened > 0 ? [fill(t('nav.unopenedPacks'), { count: String(unopened) })] : []),
    ...(daily ? [t('nav.dailyReady')] : []),
  ];
  return { unopened, daily, badge: unopened + (daily ? 1 : 0), waiting: words.join(', ') };
}
