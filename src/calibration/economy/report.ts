/**
 * Runs the pack-economy and cost calibration (S5, S6) and writes docs/calibration/economy.md.
 * Usage: node src/calibration/economy/report.ts
 * Deterministic: fixed seed, no database, no network, no timestamps in the output.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import {
  COHORTS,
  TARGETS,
  economyTargetsMet,
  evaluate,
  mean,
  median,
  quantile,
  weekRecords,
  type Evaluation,
} from "./analysis.ts";
import { TIER_NAMES, cheapestMaxedLineupCost, validateCosts, type CostModel } from "./model.ts";
import {
  CARD_COST_SETS,
  ITEM_COST_SETS,
  ITEM_SHARES,
  PACK_SIZES,
  WEIGHT_SETS,
  measureCosts,
  pickCosts,
  pickEconomy,
  searchCosts,
  sweepEconomy,
} from "./search.ts";
import { defaultCosts, defaultParams, simulateCohort, type EconomyParams, type UserWeek } from "./simulate.ts";

const SEED = 2027;
const USERS = 1000;
const COST_SEARCH_USERS = 400;
const OUT = new URL("../../../docs/calibration/economy.md", import.meta.url);

const f = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");
const pct = (n: number) => (Number.isFinite(n) ? `${(n * 100).toFixed(1)}%` : "n/a");
const yes = (ok: boolean) => (ok ? "met" : "NOT met");
const w = (ws: readonly number[]) => ws.join("/");

function table(head: string[], rows: (string | number)[][]): string {
  return [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

function weeklyTable(cohort: UserWeek[][], weeks: number): string {
  const rows: (string | number)[][] = [];
  for (let wk = 1; wk <= weeks; wk++) {
    const r = weekRecords(cohort, wk);
    if (r.length === 0) continue;
    rows.push([
      wk,
      [0, 1, 2, 3, 4].map((t) => f(mean(r.map((x) => x.tierCounts[t])), 1)).join(" / "),
      f(median(r.map((x) => x.bestSlots)), 0),
      f(mean(r.map((x) => x.fieldedSlots)), 1),
      f(mean(r.map((x) => x.itemsOwned)), 1),
      f(mean(r.map((x) => x.equipped)), 1),
      f(mean(r.map((x) => x.itemsEnd)), 1),
      f(mean(r.map((x) => x.discardedCum)), 2),
      `${f(median(r.map((x) => x.highWithItems)), 1)} / ${f(mean(r.map((x) => x.highWithItems)))}`,
      pct(r.filter((x) => x.maxed).length / r.length),
    ]);
  }
  return table(
    ["Week", "Cards per tier (gray / green / blue / purple / gold)", "Best slots (median)", "Fielded slots", "Items owned at lock", "Items equipped", "Items left at week end", "Discarded (cum.)", "Purple/gold with items (median / mean)", "Maxed lineups"],
    rows,
  );
}

const base = defaultParams();
const baseCosts = defaultCosts();

// 1. Economy sweep and pick.
const sweep = sweepEconomy(SEED, base, baseCosts, USERS);
const chosen = pickEconomy(sweep);
if (!chosen) throw new Error("empty sweep");
const params: EconomyParams = { ...base, packSize: chosen.packSize, itemShare: chosen.itemShare, weights: chosen.weights };

// 2. Cost search on the chosen economy.
const costCandidates = searchCosts(SEED, params, COST_SEARCH_USERS);
const costPick = pickCosts(costCandidates);
const costs: CostModel = costPick?.costs ?? baseCosts;

// 3. Final evaluation with the recommended values.
const final = evaluate(SEED, params, costs, USERS);
const met = economyTargetsMet(final);
const costErrors = validateCosts(costs);
const allRecords = Object.values(final.cohorts).flatMap((c) => c.flat());
const vetEnd = weekRecords(final.cohorts.engaged, params.weeks);
const casualEnd = weekRecords(final.cohorts.casual, params.weeks);
const hwiMedian = median(vetEnd.map((r) => r.highWithItems));
const hwiMean = mean(vetEnd.map((r) => r.highWithItems));
const hwiOk = hwiMedian >= TARGETS.highWithItems[0] && hwiMedian <= TARGETS.highWithItems[1];
const maxedOk = final.maxedShare <= TARGETS.maxMaxedShare;
const grayOk = costErrors.length === 0 && final.illegalLineups === 0;

// 4. Supplementary sweeps on the recommended economy.
const catchUp = [0, 0.5, 1].map((c) => ({ c, e: evaluate(SEED, { ...params, catchUpPacksPerMissedWeek: c }, costs, USERS, ["engaged", "late-engaged"]) }));
const dailyShare = [0.3, 0.5, 0.7].map((s) => ({ s, e: evaluate(SEED, { ...params, dailyItemShare: s }, costs, USERS, ["engaged", "late-engaged"]) }));
const pools = [48, 60].map((poolSize) => ({ poolSize, e: evaluate(SEED, { ...params, poolSize }, costs, USERS, ["engaged", "late-engaged"]) }));

const noCap = simulateCohort(SEED, params, { ...costs, cap: 1000 }, { ...COHORTS[0] });
const noCapEnd = weekRecords(noCap, params.weeks);
const capRows: (string | number)[][] = [];
const maxCap = cheapestMaxedLineupCost(costs) - 1;
for (let cap = costs.card[0] * 6; cap <= maxCap + 4; cap += 4) {
  const c = { ...costs, cap };
  const m = measureCosts(SEED, params, c, USERS);
  capRows.push([cap, validateCosts(c).length === 0 ? "valid" : "invalid", f(m.highWithItemsMedian, 1), f(m.highWithItemsMean), pct(m.maxedShare)]);
}

// 5. Markdown.
const out: string[] = [];
const push = (...lines: string[]) => out.push(...lines, "");

push(
  "# Pack economy and cost calibration (S5, S6)",
  "Generated by `node src/calibration/economy/report.ts` (feature `odd/tasks/calibration.md`, task C2). **Recommendations only**: the owner decides which values become rules. Re-running the script reproduces this file byte for byte.",
  `Seed \`${SEED}\` · ${USERS} users per cohort · ${params.weeks} weeks (one split) · pool ${params.poolSize} cards · no database.`,
);

push(
  "## Recommended values",
  table(
    ["Parameter", "Recommended", "Status"],
    [
      ["Pack size (cards per pack)", params.packSize, "proposal (design doc §6 leaves it to playtesting)"],
      ["Share of items per pack card", `${pct(params.itemShare)} items / ${pct(1 - params.itemShare)} players`, "proposal"],
      ["Daily login card: item share", pct(params.dailyItemShare), "proposal (the decided rule only says player or item)"],
      ["Rarity weights gray / green / blue / purple / gold", w(params.weights) + " (items ignore gray: renormalised)", "proposal"],
      ["Card cost by tier gray / green / blue / purple / gold", w(costs.card), "proposal (U2)"],
      ["Item cost by tier green / blue / purple / gold", w(costs.item.slice(1)), "proposal (U2)"],
      ["Lineup cost cap", `${costs.cap} (cheapest maxed lineup costs ${cheapestMaxedLineupCost(costs)})`, "proposal (U2)"],
      ["Welcome pack", "1 blue + 2 green players + 1 green item", "assumption kept (U1)"],
      ["Late-join catch-up", "none beyond the welcome pack (see catch-up sweep)", "proposal (U1)"],
      ["Tier-up", `${params.dupesForTierUp} duplicates at the current tier`, "assumption kept"],
      ["Inventory cap / expiry", `${params.itemCap} items, discard lowest tier; expire at split end`, "assumption kept (U10)"],
    ],
  ),
);

push(
  "## Targets and verdict",
  table(
    ["Spec", "Target", "Result", "Verdict"],
    [
      ["S5 scarcity", `engaged veteran: share of weeks (2-7) whose owned items fill every slot of the best collection within ${pct(TARGETS.minFillShare)}-${pct(TARGETS.maxFillShare)}`, pct(final.fillShare), yes(met.scarcity)],
      ["S5 hoarding", `items lost to the inventory cap <= ${pct(TARGETS.maxDiscardShare)}`, pct(final.discardShare), yes(met.discards)],
      ["S5 late joiner", `week-4 joiner reaches >= ${pct(TARGETS.minLateRatio)} of the veteran median best slots at week 7`, `${pct(final.lateRatio)} (vs veteran at week 4: ${pct(final.lateTenureRatio)})`, yes(met.lateJoiner)],
      ["S6 no maxed lineup", `share of user-weeks with 6 purple/gold cards and every slot filled <= ${pct(TARGETS.maxMaxedShare)}`, pct(final.maxedShare), yes(maxedOk)],
      ["S6 gray-only legal", "6 x gray cost <= cap and no simulated user ever lacked a legal lineup", `${costs.card[0] * 6} <= ${costs.cap}; illegal lineups: ${final.illegalLineups}`, yes(grayOk)],
      ["S6 high-tier with items", `median veteran at week 7 fields ~2 purple/gold cards with items (${TARGETS.highWithItems[0]}-${TARGETS.highWithItems[1]})`, `median ${f(hwiMedian, 1)}, mean ${f(hwiMean)}`, yes(hwiOk)],
    ],
  ),
);

push(
  "## Header: seed, scope, parameters",
  `- Seed: \`${SEED}\`. Each user has an independent PRNG stream derived from (seed, cohort name, user index), so results do not depend on iteration order. PRNG: mulberry32.`,
  `- Cohorts, ${USERS} users each: ${COHORTS.map((c) => `**${c.name}** (joins week ${c.joinWeek}, login prob. ${c.loginProb}/day, lineup set prob. ${c.lineupProb}/week)`).join("; ")}.`,
  `- One split = ${params.weeks} weeks x 7 days. No database is used. Pool: ${params.poolSize} cards (10 teams x 5 roles + 10 coaches); a LES-sized pool of 48 is compared below.`,
  "- Cost search: 400 engaged veterans per candidate; sweeps and final tables: 1000 users per cohort.",
  "",
  "**Decided rules modelled** (design doc §3-§6): all cards start gray; daily login = 1 card (player or item); end of week = 1 pack for everyone + 1 extra pack if above the competition average (modelled as a probability of 50%, only for users who set a lineup); item slots gray 0 / green 1 / blue 2 / purple 3 / gold 3; items are consumed when equipped; the lineup is 5 roles + coach; each week the user equips the best items that fit the slots and the cost cap (maximising the sum of equipped item tiers; ties prefer more slots, then lower cost).",
  "",
  "**Assumptions (proposed rules, not decided)**:",
  "",
  "1. Welcome pack = 1 blue + 2 green players + 1 green item (U1).",
  "2. Tier-up needs 3 duplicates of the card's current tier. A pull of a higher tier than owned replaces it; a pull of a lower tier is wasted.",
  "3. Inventory cap 15 items; when full, the lowest-tier item (possibly the incoming one) is discarded and counted (U10).",
  "4. Items expire at split end; with a single 7-week split this only shows as \"items left at week end\".",
  "5. Daily login probability: engaged 0.9, casual 0.5. Casual users also set a lineup in only 80% of the weeks (U3: they still receive the weekly pack but never the extra one).",
  "6. The daily-login card is an item with the share above and a player card otherwise; it uses the same rarity weights as packs.",
  "7. A card pulled for a player is drawn uniformly from the pool (players and coaches alike).",
  "8. Item value to the user = item tier; costs are integers; a lineup is legal when card costs + equipped item costs <= cap.",
);

push(
  "## Per-week results with the recommended values",
  "Columns: *cards per tier* = mean cards of the pool at each tier at lineup lock; *best slots* = item slots of the best card per role (what the collection could host, ignoring the cap); *fielded slots* = slots of the lineup actually chosen under the cost cap; *purple/gold with items* is optimistic (one item per high-tier card is enough).",
);
for (const spec of COHORTS) {
  push(`### ${spec.name} (${spec.users} users)`, weeklyTable(final.cohorts[spec.name], params.weeks));
}

push(
  "## Sweep 1: pack size x item share x rarity weights",
  `Engaged veterans and week-4 engaged joiners, ${USERS} users each, costs fixed at the search start (cost ${w(baseCosts.card)} / ${w(baseCosts.item.slice(1))}, cap ${baseCosts.cap}) because these metrics ignore the cap. *Fill* = share of weeks whose owned items fill every slot of the best collection. The row marked ★ was recommended: it meets the most targets, ties broken by the fill share closest to the middle of the allowed band. The verdict table above re-evaluates that row with the recommended costs (a larger cap lets users spend more items per week, so the fill share differs slightly).`,
  table(
    ["Pack", "Item share", "Weights", "Fill", "Discarded", "Late/veteran", "Best slots (veteran w7)", "Scarcity", "Hoarding", "Late joiner"],
    sweep.map((c) => {
      const m = economyTargetsMet(c.evaluation);
      const star = c === chosen ? " ★" : "";
      return [c.packSize + star, pct(c.itemShare), w(c.weights), pct(c.evaluation.fillShare), pct(c.evaluation.discardShare), pct(c.evaluation.lateRatio), f(c.evaluation.vetBestSlotsEnd, 0), yes(m.scarcity), yes(m.discards), yes(m.lateJoiner)];
    }),
  ),
  `Grid: pack sizes ${PACK_SIZES.join(", ")}; item shares ${ITEM_SHARES.map(pct).join(", ")}; weight sets ${WEIGHT_SETS.map(w).join(" | ")}.`,
);

push(
  "## Sweep 2: late-join catch-up (U1)",
  "Extra packs a week-4 joiner receives at join, per missed week, on top of the welcome pack.",
  table(
    ["Catch-up packs per missed week", "Extra packs at join", "Late/veteran best slots (w7)", "Late vs veteran at same tenure (w4)"],
    catchUp.map(({ c, e }) => [c, Math.round(3 * c), pct(e.lateRatio), pct(e.lateTenureRatio)]),
  ),
);

push(
  "## Sweep 3: daily-login item share and pool size",
  table(
    ["Daily card item share", "Fill", "Discarded", "Late/veteran", "Best slots (veteran w7)"],
    dailyShare.map(({ s, e }) => [pct(s), pct(e.fillShare), pct(e.discardShare), pct(e.lateRatio), f(e.vetBestSlotsEnd, 0)]),
  ),
  table(
    ["Pool", "Fill", "Discarded", "Late/veteran", "Best slots (veteran w7)", "Max best slots"],
    pools.map(({ poolSize, e }) => [`${poolSize} cards${poolSize === 48 ? " (LES, 8 teams)" : " (LEC, 10 teams)"}`, pct(e.fillShare), pct(e.discardShare), pct(e.lateRatio), f(e.vetBestSlotsEnd, 0), 18]),
  ),
);

push(
  "## Cost model search (S6)",
  `${costCandidates.length} valid candidates were evaluated (card cost sets ${CARD_COST_SETS.map(w).map((s) => `[${s}]`).join(", ")} x item cost sets ${ITEM_COST_SETS.map((s) => s.slice(1)).map(w).map((s) => `[${s}]`).join(", ")} x every second cap value up to the cheapest maxed lineup). ${costCandidates.filter((c) => c.highWithItemsMedian >= 1.5 && c.highWithItemsMedian <= 2.5 && c.maxedShare <= TARGETS.maxMaxedShare).length} of them hit the median target; the pick is the one whose mean is closest to 2. Validation (\`validateCosts\`): costs are positive integers that strictly grow with the tier, a gray-only lineup is always legal, and the cap is below the cheapest maxed lineup (6 purple cards with 18 green items).`,
  `Recommended: card costs ${w(costs.card)}, item costs (green..gold) ${w(costs.item.slice(1))}, cap **${costs.cap}**. Validation errors: ${costErrors.length === 0 ? "none" : costErrors.join("; ")}.`,
  "",
  "**Cap sensitivity** (recommended costs, engaged veterans at week 7):",
  table(["Cap", "Validity", "Purple/gold with items (median)", "(mean)", "Maxed lineups"], capRows),
  "",
  "The result is sensitive to the cap (see how the mean moves between neighbouring rows), so tune it during playtesting. A maxed lineup never appears at any valid cap in one split because collections rarely reach six purple/gold cards plus 18 items (the inventory cap of 15 also makes 18 filled slots impossible); the cap is the structural guard, the economy is the practical one.",
  "",
  "**Distribution at week 7 with the recommended cap vs no cap at all** (engaged veterans):",
  table(
    ["Metric", "p50", "p90", "p99", "max"],
    [
      ["Purple/gold fielded, recommended cap", ...[0.5, 0.9, 0.99, 1].map((q) => f(quantile(vetEnd.map((r) => r.highFielded), q), 1))],
      ["Purple/gold with items, recommended cap", ...[0.5, 0.9, 0.99, 1].map((q) => f(quantile(vetEnd.map((r) => r.highWithItems), q), 1))],
      ["Purple/gold fielded, no cap", ...[0.5, 0.9, 0.99, 1].map((q) => f(quantile(noCapEnd.map((r) => r.highFielded), q), 1))],
      ["Items equipped, no cap", ...[0.5, 0.9, 0.99, 1].map((q) => f(quantile(noCapEnd.map((r) => r.equipped), q), 1))],
    ],
  ),
  `The casual cohort at week 7: median best slots ${f(median(casualEnd.map((r) => r.bestSlots)), 0)}, mean purple/gold with items ${f(mean(casualEnd.map((r) => r.highWithItems)))}.`,
);

push(
  "## Undecided rules this report informs",
  table(
    ["Rule", "What the simulation says"],
    [
      ["U1 welcome pack and late-join growth", `With the assumed welcome pack a week-4 joiner reaches ${pct(catchUp[0].e.lateRatio)} of a veteran's best slots at week 7 with no catch-up; ${pct(catchUp[2].e.lateRatio)} with 1 extra pack per missed week. See sweep 2.`],
      ["U2 cap and costs", "Recommended costs and cap above; the cap sensitivity table shows how strongly the high-tier count reacts, so the exact value needs playtesting."],
      ["U3 incomplete or missing lineup", "Casual users skip 20% of lineups and keep their items. Counts show what that does to the inventory; the rule (extra pack, scoring) is not decided here."],
      ["U9 competition average", "Modelled as a fixed 50% probability of an extra pack. Who forms the average only matters if it shifts that probability."],
      ["U10 inventory cap behaviour", `Discarding the lowest tier loses ${pct(final.discardShare)} of received items for engaged veterans, so the cap rarely bites when items are used every week.`],
      ["U4 / U6 carry-over and unequip", "Not modelled: each week the user re-equips from the inventory and equipped items are consumed. Allowing unequip would make items less scarce."],
      ["U5 role-specific items", "Not modelled: items have no role and no kinds."],
      ["U7, U8, U11", "Not informed (data corrections, day boundary, delete-and-rejoin). Daily login probability abstracts U8."],
    ],
  ),
);

push(
  "## Caveats",
  "- Players score no points from tiers (decided), so the only reason to field a high-tier card is its item slots; the \"rational\" user model maximises the sum of equipped item tiers. Real users also choose cards for their real-world form, which this model ignores.",
  "- The 2-players-per-team limit and role/team availability are not modelled; \"purple/gold with items\" counts one item per high-tier card (optimistic).",
  "- Items have no kinds or role restrictions (U5) and no goal hit rate: an equipped item is always \"used\" (consumed whether or not the goal is met, as decided).",
  "- \"Above average\" is a fixed 50% coin flip independent of the lineup; the real distribution rewards lineup quality, so engaged users would earn more extra packs.",
  "- All behaviour parameters (login 0.9/0.5, lineup 1/0.8) are guesses; the verdicts should be re-checked against real activity after launch.",
  "- A single 7-week split: expiry never discards anything inside it, and multi-split carry-over is not simulated.",
  "- Rarity weights apply identically to packs and daily cards; a real design could use different tables.",
  "- Cost recommendations depend on the chosen economy (the cost search runs on the recommended pack parameters); if the economy changes, re-run the script.",
);

mkdirSync(new URL(".", OUT), { recursive: true });
writeFileSync(OUT, out.join("\n").replace(/\n{3,}/g, "\n\n"));
console.log(`wrote ${OUT.pathname}`);
