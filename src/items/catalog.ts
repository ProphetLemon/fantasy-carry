/**
 * Item catalog generation (odd/tasks/m3-cards-packs.md S2): item definitions computed from the season's data with
 * the scoring calibration (docs/calibration/scoring-2026.md §4), never hand-typed. Pure: same data, same catalog.
 *
 * - One item per competition × role × stat × tier whose calibrated threshold exists (a "—" cell has no item).
 * - Player stats are role-specific (U5: only that role may equip them), thresholds measured on that role's
 *   player-weeks. Deaths is the generic (any role) stat, measured on every role's player-weeks pooled: its
 *   distribution is close across roles (calibration §4.2), so the goal does not favour one role.
 * - Support kills and Support CS are left out: too low and too coarse for a good goal (calibration §4.2 notes).
 * - Coach items use the per-game team totals of the calibration (rift heralds excluded there).
 */
import { ROLES, type CalibrationData, type PlayerGameRow, type Role, type TeamGameRow } from "../calibration/scoring/data.ts";
import { findTierThresholds } from "../calibration/scoring/goals.ts";
import { weeklyAverages } from "../calibration/scoring/points.ts";
import {
  COACH_GOAL_STATS,
  GOAL_RATE_TOLERANCE,
  ITEM_TIERS as CALIBRATION_TIERS,
  PLAYER_GOAL_STATS,
  type GoalStat,
} from "../calibration/scoring/weights.ts";
import { ITEM_TIERS } from "../game/config.ts";
import type { CoachGoalStat, PlayerGoalStat } from "../game/scoring/index.ts";
import type { ItemDefinitionInput } from "./types.ts";

/** Player stats whose items any role may equip. */
export const GENERIC_PLAYER_STATS: readonly PlayerGoalStat[] = ["deaths"];

/** Role × stat pairs with no item (calibration §4.2 notes). */
const EXCLUDED_ROLE_STATS: ReadonlySet<string> = new Set(["Support:kills", "Support:cs"]);

/** Calibration field name → database column name (the stat names of src/game/scoring). */
const PLAYER_COLUMNS: Readonly<Record<(typeof PLAYER_GOAL_STATS)[number]["key"], PlayerGoalStat>> = {
  kills: "kills",
  deaths: "deaths",
  assists: "assists",
  cs: "cs",
  gold: "gold",
  visionScore: "vision_score",
  damageToChampions: "damage_to_champions",
};

const COACH_COLUMNS: Readonly<Record<(typeof COACH_GOAL_STATS)[number]["key"], CoachGoalStat>> = {
  kills: "kills",
  towers: "towers",
  dragons: "dragons",
  barons: "barons",
  inhibitors: "inhibitors",
  voidGrubs: "void_grubs",
};

if (CALIBRATION_TIERS.length !== ITEM_TIERS.length) {
  throw new Error("The calibration item tiers and the game item tiers differ");
}
const TARGET_RATES = CALIBRATION_TIERS.map((tier) => tier.targetRate);

/** One definition per tier that has a distinct calibrated threshold, easiest tier first. */
function tierItems<Key extends string>(
  stat: GoalStat<Key>,
  values: readonly number[],
  definition: Omit<ItemDefinitionInput, "op" | "threshold" | "tier">,
): ItemDefinitionInput[] {
  if (values.length === 0) return [];
  const results = findTierThresholds(values, TARGET_RATES, { direction: stat.direction, step: stat.step, tolerance: GOAL_RATE_TOLERANCE });
  const op = stat.direction === "atLeast" ? ">=" : "<=";
  return results.flatMap((result, index) =>
    result ? [{ ...definition, op, threshold: result.threshold, tier: ITEM_TIERS[index] as (typeof ITEM_TIERS)[number] }] : [],
  );
}

/** The item catalog of one competition, from the calibration sample of a season (all competitions may be in it). */
export function buildItemCatalog(data: CalibrationData, competitionSlug: string): ItemDefinitionInput[] {
  const players = data.playerGames.filter((row) => row.competition === competitionSlug);
  const weekly = (rows: readonly PlayerGameRow[], key: keyof typeof PLAYER_COLUMNS): number[] =>
    weeklyAverages(rows, (row) => row[key]).map((week) => week.average);
  const catalog: ItemDefinitionInput[] = [];

  for (const role of ROLES) {
    const rows = players.filter((row) => row.role === role);
    for (const stat of PLAYER_GOAL_STATS) {
      const column = PLAYER_COLUMNS[stat.key];
      if (GENERIC_PLAYER_STATS.includes(column) || EXCLUDED_ROLE_STATS.has(`${role}:${column}`)) continue;
      catalog.push(...tierItems(stat, weekly(rows, stat.key), { target: "player", role: role as Role, stat: column }));
    }
  }

  for (const stat of PLAYER_GOAL_STATS) {
    const column = PLAYER_COLUMNS[stat.key];
    if (!GENERIC_PLAYER_STATS.includes(column)) continue;
    catalog.push(...tierItems(stat, weekly(players, stat.key), { target: "player", role: null, stat: column }));
  }

  // weeklyAverages groups by `playerId`; for coach goals the unit is the team (as in the calibration report).
  const teams = data.teamGames
    .filter((row: TeamGameRow) => row.competition === competitionSlug)
    .map((row) => ({ ...row, playerId: row.teamId }));
  for (const stat of COACH_GOAL_STATS) {
    const values = weeklyAverages(teams, (row) => row[stat.key]).map((week) => week.average);
    catalog.push(...tierItems(stat, values, { target: "coach", role: null, stat: COACH_COLUMNS[stat.key] }));
  }
  return catalog;
}
