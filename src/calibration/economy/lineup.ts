import { LINEUP_SIZE, MAX_TIER, slotsForTier, type CostModel } from "./model.ts";

export interface LineupInput {
  /** present[role][tier]: the user owns at least one card of that role at that exact tier. */
  present: readonly (readonly boolean[])[];
  /** Item inventory counts by tier (index 0 unused). */
  items: ArrayLike<number>;
  costs: CostModel;
}

export interface Lineup {
  /** Tier fielded in each of the 6 slots (5 roles + coach). */
  cardTiers: number[];
  /** Items equipped by tier (index 0 unused); these are consumed. */
  equipped: number[];
  itemCount: number;
  /** Sum of the tiers of the equipped items (the value the user maximises). */
  itemValue: number;
  /** Item slots available in the fielded cards. */
  slots: number;
  totalCost: number;
  /** False only when no lineup fits the cap (cannot happen while gray cards of every role remain). */
  legal: boolean;
}

const MAX_SLOTS = LINEUP_SIZE * 3;

/**
 * Chooses the lineup a rational user fields: maximise the total tier of equipped items subject to the
 * cost cap; ties prefer more item slots, then lower cost. The 2-per-team rule is not modelled.
 */
export function chooseLineup({ present, items, costs }: LineupInput): Lineup {
  const cap = costs.cap;
  const width = cap + 1;

  // Reachability over the 6 slots: state = (slots so far, card cost so far).
  const choice: Uint8Array[] = [];
  let reach = new Uint8Array((MAX_SLOTS + 1) * width);
  reach[0] = 1;
  for (let role = 0; role < LINEUP_SIZE; role++) {
    const next = new Uint8Array((MAX_SLOTS + 1) * width);
    const picked = new Uint8Array((MAX_SLOTS + 1) * width).fill(255);
    for (let s = 0; s <= MAX_SLOTS; s++) {
      for (let k = 0; k <= cap; k++) {
        if (!reach[s * width + k]) continue;
        for (let t = 0; t <= MAX_TIER; t++) {
          if (!present[role][t]) continue;
          const ns = s + slotsForTier(t);
          const nk = k + costs.card[t];
          if (nk > cap) continue;
          const idx = ns * width + nk;
          if (!next[idx]) {
            next[idx] = 1;
            picked[idx] = t;
          }
        }
      }
    }
    choice.push(picked);
    reach = next;
  }

  // Item knapsack: dp[i][c][b] = best value using the first i items, <= c items, cost <= b.
  const list: number[] = [];
  for (let t = MAX_TIER; t >= 1; t--) for (let n = 0; n < items[t]; n++) list.push(t);
  const n = list.length;
  const cdim = MAX_SLOTS + 1;
  const dp = new Int16Array((n + 1) * cdim * width);
  const at = (i: number, c: number, b: number) => (i * cdim + c) * width + b;
  for (let i = 1; i <= n; i++) {
    const cost = costs.item[list[i - 1]];
    for (let c = 0; c < cdim; c++) {
      for (let b = 0; b <= cap; b++) {
        let best = dp[at(i - 1, c, b)];
        if (c > 0 && b >= cost) best = Math.max(best, dp[at(i - 1, c - 1, b - cost)] + list[i - 1]);
        dp[at(i, c, b)] = best;
      }
    }
  }

  let bestS = -1;
  let bestK = -1;
  let bestValue = -1;
  for (let s = 0; s <= MAX_SLOTS; s++) {
    for (let k = 0; k <= cap; k++) {
      if (!reach[s * width + k]) continue;
      const value = dp[at(n, s, cap - k)];
      if (value > bestValue || (value === bestValue && (s > bestS || (s === bestS && k < bestK)))) {
        bestValue = value;
        bestS = s;
        bestK = k;
      }
    }
  }

  if (bestS < 0) {
    // No lineup fits the cap: report the cheapest tiers as an illegal lineup.
    const cardTiers = present.map((row) => Math.max(0, row.findIndex(Boolean)));
    const totalCost = cardTiers.reduce((sum, t) => sum + costs.card[t], 0);
    return {
      cardTiers,
      equipped: [0, 0, 0, 0, 0],
      itemCount: 0,
      itemValue: 0,
      slots: cardTiers.reduce((sum, t) => sum + slotsForTier(t), 0),
      totalCost,
      legal: false,
    };
  }

  const cardTiers = new Array<number>(LINEUP_SIZE).fill(0);
  let s = bestS;
  let k = bestK;
  for (let role = LINEUP_SIZE - 1; role >= 0; role--) {
    const t = choice[role][s * width + k];
    cardTiers[role] = t;
    s -= slotsForTier(t);
    k -= costs.card[t];
  }

  const equipped = [0, 0, 0, 0, 0];
  let c = bestS;
  let b = cap - bestK;
  let itemCost = 0;
  for (let i = n; i >= 1; i--) {
    if (dp[at(i, c, b)] !== dp[at(i - 1, c, b)]) {
      const t = list[i - 1];
      equipped[t]++;
      c--;
      b -= costs.item[t];
      itemCost += costs.item[t];
    }
  }
  return {
    cardTiers,
    equipped,
    itemCount: equipped.reduce((sum, v) => sum + v, 0),
    itemValue: bestValue,
    slots: bestS,
    totalCost: bestK + itemCost,
    legal: true,
  };
}
