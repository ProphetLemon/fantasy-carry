import { chooseLineup } from "./lineup.ts";
import {
  LINEUP_SIZE,
  MAX_TIER,
  addItem,
  newCollection,
  openCard,
  openPack,
  slotsForTier,
  type Collection,
  type CostModel,
  type PackParams,
} from "./model.ts";
import { deriveSeed, mulberry32, type Rng } from "./prng.ts";

export interface EconomyParams extends PackParams {
  /** Probability that a daily-login card is an item (decided: daily card is a player or an item). */
  dailyItemShare: number;
  /** Probability that a weekly score beats the competition average (extra pack). */
  aboveAvgProb: number;
  weeks: number;
  /** ASSUMPTION welcome pack: 1 blue + 2 green players + 1 item. */
  welcome: { blue: number; green: number; itemTier: number };
  /** ASSUMPTION (U1): extra packs given at join per missed week (0 = no catch-up). */
  catchUpPacksPerMissedWeek: number;
}

export function defaultParams(): EconomyParams {
  return {
    poolSize: 60,
    packSize: 3,
    itemShare: 0.35,
    weights: [55, 25, 12, 6, 2],
    itemCap: 15,
    dupesForTierUp: 3,
    dailyItemShare: 0.5,
    aboveAvgProb: 0.5,
    weeks: 7,
    welcome: { blue: 1, green: 2, itemTier: 1 },
    catchUpPacksPerMissedWeek: 0,
  };
}

export function defaultCosts(): CostModel {
  return { card: [1, 2, 3, 5, 7], item: [0, 1, 2, 3, 4], cap: 24 };
}

export interface CohortSpec {
  name: string;
  users: number;
  joinWeek: number;
  /** Probability of logging in on a given day (7 days per week). */
  loginProb: number;
  /** Probability of setting a lineup in a given week. */
  lineupProb: number;
}

export interface UserWeek {
  week: number;
  lineupSet: boolean;
  /** Cards of the pool per tier at lineup lock (gray..gold). */
  tierCounts: number[];
  itemsOwned: number;
  /** Item slots of the best card of each role (what the collection could host, ignoring the cap). */
  bestSlots: number;
  fieldedSlots: number;
  equipped: number;
  cost: number;
  highFielded: number;
  /** Purple/gold fielded cards that hold at least one item (optimistic: items spread one per card). */
  highWithItems: number;
  /** Purple/gold fielded cards that could be filled to 3 items (optimistic: items concentrated). */
  fullyLoadedHigh: number;
  maxed: boolean;
  legal: boolean;
  /** Cumulative items discarded by the inventory cap and received, at the end of the week. */
  discardedCum: number;
  itemsReceivedCum: number;
  /** Items left in the inventory at the end of the week (expire at split end). */
  itemsEnd: number;
}

function pickDistinct(rng: Rng, poolSize: number, count: number): number[] {
  const chosen: number[] = [];
  while (chosen.length < count) {
    const card = Math.floor(rng() * poolSize);
    if (!chosen.includes(card)) chosen.push(card);
  }
  return chosen;
}

function giveWelcomePack(rng: Rng, c: Collection, p: EconomyParams): void {
  const cards = pickDistinct(rng, p.poolSize, p.welcome.blue + p.welcome.green);
  cards.forEach((card, i) => (c.tier[card] = i < p.welcome.blue ? 2 : 1));
  addItem(c, p.welcome.itemTier, p.itemCap);
}

function presentTiers(c: Collection): boolean[][] {
  const present = Array.from({ length: LINEUP_SIZE }, () => [false, false, false, false, false]);
  for (let card = 0; card < c.tier.length; card++) present[card % LINEUP_SIZE][c.tier[card]] = true;
  return present;
}

/** Simulates one user from the join week to the end of the split. Pure given the generator. */
export function simulateUser(rng: Rng, p: EconomyParams, costs: CostModel, spec: CohortSpec): UserWeek[] {
  const c = newCollection(p.poolSize);
  const records: UserWeek[] = [];
  for (let week = spec.joinWeek; week <= p.weeks; week++) {
    if (week === spec.joinWeek) {
      giveWelcomePack(rng, c, p);
      const catchUp = Math.round((spec.joinWeek - 1) * p.catchUpPacksPerMissedWeek);
      for (let i = 0; i < catchUp; i++) openPack(rng, c, p);
    }

    // Lineup lock: the user spends the inventory collected so far.
    const present = presentTiers(c);
    const tierCounts = [0, 0, 0, 0, 0];
    for (const t of c.tier) tierCounts[t]++;
    const itemsOwned = c.items.reduce((sum, v) => sum + v, 0);
    const bestSlots = present.reduce((sum, row) => sum + slotsForTier(row.lastIndexOf(true)), 0);
    const lineupSet = rng() < spec.lineupProb;

    let fieldedSlots = 0;
    let equipped = 0;
    let cost = 0;
    let highFielded = 0;
    let legal = true;
    if (lineupSet) {
      const lineup = chooseLineup({ present, items: c.items, costs });
      for (let t = 1; t <= MAX_TIER; t++) c.items[t] -= lineup.equipped[t];
      fieldedSlots = lineup.slots;
      equipped = lineup.itemCount;
      cost = lineup.totalCost;
      legal = lineup.legal;
      highFielded = lineup.cardTiers.filter((t) => t >= 3).length;
    }

    // The week goes by: daily logins, then the end-of-week packs.
    for (let day = 0; day < 7; day++) {
      if (rng() < spec.loginProb) openCard(rng, c, p, p.dailyItemShare);
    }
    openPack(rng, c, p);
    if (lineupSet && rng() < p.aboveAvgProb) openPack(rng, c, p);

    records.push({
      week,
      lineupSet,
      tierCounts,
      itemsOwned,
      bestSlots,
      fieldedSlots,
      equipped,
      cost,
      highFielded,
      highWithItems: Math.min(highFielded, equipped),
      fullyLoadedHigh: Math.min(highFielded, Math.floor(equipped / 3)),
      maxed: lineupSet && highFielded === LINEUP_SIZE && equipped === fieldedSlots,
      legal,
      discardedCum: c.discarded,
      itemsReceivedCum: c.itemsReceived,
      itemsEnd: c.items.reduce((sum, v) => sum + v, 0),
    });
  }
  return records;
}

function nameHash(name: string): number {
  let h = 0;
  for (const ch of name) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return h;
}

/** One user's records per entry; each user has an independent seed derived from (seed, cohort, index). */
export function simulateCohort(seed: number, p: EconomyParams, costs: CostModel, spec: CohortSpec): UserWeek[][] {
  const base = deriveSeed(seed, nameHash(spec.name));
  return Array.from({ length: spec.users }, (_, u) => simulateUser(mulberry32(deriveSeed(base, u)), p, costs, spec));
}
