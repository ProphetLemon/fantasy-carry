/**
 * Scoring calibration report (odd/tasks/calibration.md: S1, S2, S3, S4, S7).
 *
 *   node --env-file=.env src/calibration/scoring/report.ts
 *
 * Reads the season from the database inside a READ ONLY transaction and writes
 * docs/calibration/scoring-<season>.md. There is no randomness: two runs on the same data produce the
 * same file except for the "Generated" line.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createSql } from "../../db/client.ts";
import { loadCalibrationData, ROLES, type CalibrationData, type PlayerGameRow, type Role, type TeamGameRow } from "./data.ts";
import { fixed, markdownTable, percent, signedPercent, thousands } from "./format.ts";
import { findTierThresholds, hitRateInterval, type ThresholdResult } from "./goals.ts";
import { coachWeeklySums, playerPoints, STAT_UNITS, weeklyAverages, type PlayerStat, type RoleWeights } from "./points.ts";
import { mean, percentile, standardDeviation, summarize, type Summary } from "./stats.ts";
import {
  COACH_GOAL_STATS,
  GOAL_RATE_TOLERANCE,
  ITEM_TIERS,
  MIN_GAMES_FOR_SEASON_AVERAGE,
  PLAYER_GOAL_STATS,
  PROPOSED_ROLE_LINES,
  PROPOSED_WEIGHTS,
  REFERENCE_COACH_WEIGHTS,
  REFERENCE_WEIGHTS,
  ROLE_BALANCE_TOLERANCE,
  type GoalStat,
} from "./weights.ts";

const SEASON = 2026;

const BASELINE_STATS: readonly { key: PlayerStat; label: string; decimals: number }[] = [
  { key: "kills", label: "Kills", decimals: 2 },
  { key: "deaths", label: "Deaths", decimals: 2 },
  { key: "assists", label: "Assists", decimals: 2 },
  { key: "cs", label: "CS", decimals: 1 },
  { key: "gold", label: "Gold", decimals: 0 },
  { key: "visionScore", label: "Vision score", decimals: 1 },
  { key: "damageToChampions", label: "Damage to champions", decimals: 0 },
];

export interface ReportOptions {
  season: number;
  /** ISO date (YYYY-MM-DD) printed in the header; the only line that changes between runs. */
  generatedOn: string;
}

interface RoleBalance {
  roles: { role: Role; summary: Summary; deviation: number }[];
  average: number;
  maxDeviation: number;
  maxOverMin: number;
}

const upper = (competition: string): string => competition.toUpperCase();
const signed = (value: number): string => (value > 0 ? `+${value}` : `${value}`.replace("-", "−"));
const tournamentOf = (weekKey: string): string => weekKey.split(" | ")[0] as string;
/** "14" when every value is the same, "10–13" otherwise. */
const range = (values: readonly number[], format: (value: number) => string = String): string => {
  const low = format(Math.min(...values));
  const high = format(Math.max(...values));
  return low === high ? low : `${low}–${high}`;
};
const list = (items: readonly string[]): string =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

function roleBalance(rows: readonly PlayerGameRow[], weights: Readonly<Record<Role, RoleWeights>>): RoleBalance {
  const summaries = ROLES.map((role) => ({
    role,
    summary: summarize(rows.filter((row) => row.role === role).map((row) => playerPoints(row, weights[role]))),
  }));
  const means = summaries.map((entry) => entry.summary.mean);
  const average = mean(means);
  const roles = summaries.map((entry) => ({ ...entry, deviation: entry.summary.mean / average - 1 }));
  return {
    roles,
    average,
    maxDeviation: Math.max(...roles.map((entry) => Math.abs(entry.deviation))),
    maxOverMin: Math.max(...means) / Math.min(...means),
  };
}

function balanceTable(competitions: readonly string[], balances: ReadonlyMap<string, RoleBalance>): string {
  const rows = competitions.flatMap((competition) =>
    (balances.get(competition) as RoleBalance).roles.map(({ role, summary, deviation }) => [
      upper(competition),
      role,
      String(summary.n),
      fixed(summary.mean, 2),
      fixed(summary.p50, 1),
      fixed(summary.p90, 1),
      signedPercent(deviation),
      Math.abs(deviation) <= ROLE_BALANCE_TOLERANCE ? "PASS" : "FAIL",
    ]),
  );
  return markdownTable(
    ["Competition", "Role", "Player-games", "Mean", "p50", "p90", "vs average of roles", "Within ±10%"],
    rows,
    { numeric: [2, 3, 4, 5, 6] },
  );
}

function balanceSummary(competitions: readonly string[], balances: ReadonlyMap<string, RoleBalance>): string {
  return competitions
    .map((competition) => {
      const balance = balances.get(competition) as RoleBalance;
      return `- ${upper(competition)}: average of the role means ${fixed(balance.average, 2)}; largest deviation ${percent(balance.maxDeviation, 1)}; highest role mean / lowest role mean = ${fixed(balance.maxOverMin, 3)}.`;
    })
    .join("\n");
}

function playerWeekAverages(rows: readonly PlayerGameRow[], weights: Readonly<Record<Role, RoleWeights>>): number[] {
  return ROLES.flatMap((role) =>
    weeklyAverages(
      rows.filter((row) => row.role === role),
      (row) => playerPoints(row, weights[role]),
    ).map((week) => week.average),
  );
}

function seasonAverages(rows: readonly PlayerGameRow[], weights: RoleWeights): number[] {
  const byPlayer = new Map<number, number[]>();
  for (const row of rows) {
    const points = byPlayer.get(row.playerId) ?? [];
    points.push(playerPoints(row, weights));
    byPlayer.set(row.playerId, points);
  }
  return [...byPlayer.values()].filter((points) => points.length >= MIN_GAMES_FOR_SEASON_AVERAGE).map(mean);
}

function distributionRow(label: string, values: readonly number[]): string[] {
  const summary = summarize(values);
  return [
    label,
    String(summary.n),
    fixed(summary.mean, 1),
    fixed(standardDeviation(values), 1),
    fixed(percentile(values, 10), 1),
    fixed(summary.p25, 1),
    fixed(summary.p50, 1),
    fixed(summary.p75, 1),
    fixed(summary.p90, 1),
  ];
}

function goalCell(stat: GoalStat<string>, result: ThresholdResult | null): string {
  if (!result) return "—";
  const symbol = stat.direction === "atLeast" ? "≥" : "≤";
  return `${symbol} ${thousands(result.threshold, stat.decimals)} (${percent(result.hitRate)})`;
}

interface GoalTable {
  markdown: string;
  /** Rendered tier cells per stat key. */
  cells: Map<string, string[]>;
  /** Largest |measured hit rate - target| among the proposed thresholds. */
  largestGap: number;
  missing: number;
}

function goalTable<Key extends string>(
  stats: readonly GoalStat<Key>[],
  weeklyValues: (stat: GoalStat<Key>) => number[],
): GoalTable {
  const targets = ITEM_TIERS.map((tier) => tier.targetRate);
  let largestGap = 0;
  let missing = 0;
  const cells = new Map<string, string[]>();
  const rows = stats.map((stat) => {
    const tiers = findTierThresholds(weeklyValues(stat), targets, {
      direction: stat.direction,
      step: stat.step,
      tolerance: GOAL_RATE_TOLERANCE,
    });
    tiers.forEach((result, index) => {
      if (!result) missing += 1;
      else largestGap = Math.max(largestGap, Math.abs(result.hitRate - (targets[index] as number)));
    });
    cells.set(stat.key, tiers.map((result) => goalCell(stat, result)));
    return [stat.label, ...(cells.get(stat.key) as string[])];
  });
  const headers = ["Stat (weekly average per game)", ...ITEM_TIERS.map((tier) => `${tier.name} (~${percent(tier.targetRate)})`)];
  return { markdown: markdownTable(headers, rows), cells, largestGap, missing };
}

/** Builds the whole Markdown report. Pure: same data and options, same text. */
export function buildReport(data: CalibrationData, options: ReportOptions): string {
  const competitions = [...new Set(data.tournaments.map((tournament) => tournament.competition))].sort();
  const playerRows = new Map(competitions.map((c) => [c, data.playerGames.filter((row) => row.competition === c)]));
  const teamRows = new Map(competitions.map((c) => [c, data.teamGames.filter((row) => row.competition === c)]));
  const players = (competition: string): PlayerGameRow[] => playerRows.get(competition) as PlayerGameRow[];
  const teams = (competition: string): TeamGameRow[] => teamRows.get(competition) as TeamGameRow[];
  const roleRows = (competition: string, role: Role): PlayerGameRow[] => players(competition).filter((row) => row.role === role);
  const games = (competition: string): number => new Set(players(competition).map((row) => row.gameId)).size;

  const reference = new Map(competitions.map((c) => [c, roleBalance(players(c), REFERENCE_WEIGHTS)]));
  const proposed = new Map(competitions.map((c) => [c, roleBalance(players(c), PROPOSED_WEIGHTS)]));
  const balanced = competitions.every((c) => (proposed.get(c) as RoleBalance).maxDeviation <= ROLE_BALANCE_TOLERANCE);

  // S3: one player slot (weekly average, proposed weights, all roles pooled) against the coach slot.
  const coach = new Map(
    competitions.map((competition) => {
      const playerWeeks = playerWeekAverages(players(competition), PROPOSED_WEIGHTS);
      const teamWeeks = coachWeeklySums(teams(competition), REFERENCE_COACH_WEIGHTS);
      const sums = teamWeeks.map((week) => week.sum);
      const perGame = teamWeeks.map((week) => week.sum / week.games);
      const playerMean = mean(playerWeeks);
      const coachMean = mean(sums);
      const factor = Number((playerMean / coachMean).toFixed(1));
      return [competition, { playerWeeks, teamWeeks, sums, perGame, playerMean, coachMean, factor }] as const;
    }),
  );
  const coachOf = (competition: string) => coach.get(competition) as NonNullable<ReturnType<typeof coach.get>>;

  // S4: thresholds per competition and role, measured on player-weeks.
  const playerGoals = new Map(
    competitions.map((competition) => [
      competition,
      new Map(
        ROLES.map((role) => {
          const rows = roleRows(competition, role);
          return [role, goalTable(PLAYER_GOAL_STATS, (stat) => weeklyAverages(rows, (row) => row[stat.key]).map((week) => week.average))];
        }),
      ),
    ]),
  );
  const coachGoals = new Map(
    competitions.map((competition) => {
      // weeklyAverages groups by `playerId`; here the scoring unit is the team.
      const rows = teams(competition).map((row) => ({ ...row, playerId: row.teamId }));
      return [competition, goalTable(COACH_GOAL_STATS, (stat) => weeklyAverages(rows, (row) => row[stat.key]).map((week) => week.average))];
    }),
  );
  const playerGoalsOf = (competition: string, role: Role): GoalTable =>
    (playerGoals.get(competition) as Map<Role, GoalTable>).get(role) as GoalTable;

  // Facts quoted in the prose, so the text cannot drift from the tables.
  const statMean = (competition: string, role: Role, stat: PlayerStat): number =>
    mean(roleRows(competition, role).map((row) => row[stat]));
  const variation = (role: Role, stat: PlayerStat): number => {
    const values = data.playerGames.filter((row) => row.role === role).map((row) => row[stat]);
    return standardDeviation(values) / mean(values);
  };
  const referenceAbove = ROLES.filter((role) =>
    competitions.every((c) => ((reference.get(c) as RoleBalance).roles.find((entry) => entry.role === role)?.deviation ?? 0) > 0),
  );
  const referenceBelow = ROLES.filter((role) =>
    competitions.every((c) => ((reference.get(c) as RoleBalance).roles.find((entry) => entry.role === role)?.deviation ?? 0) < 0),
  );
  const bestOverMedian = competitions.flatMap((competition) =>
    ROLES.map((role) => {
      const season = seasonAverages(roleRows(competition, role), PROPOSED_WEIGHTS[role]);
      return Math.max(...season) / percentile(season, 50);
    }),
  );
  const p90OverMedianWeek = competitions.flatMap((competition) =>
    ROLES.map((role) => {
      const weeks = weeklyAverages(roleRows(competition, role), (row) => playerPoints(row, PROPOSED_WEIGHTS[role])).map((week) => week.average);
      return percentile(weeks, 90) / percentile(weeks, 50);
    }),
  );
  const tournamentBalances = data.tournaments.map((tournament) => {
    const rows = players(tournament.competition).filter((row) => tournamentOf(row.weekKey) === tournament.overviewPage);
    return { tournament, games: new Set(rows.map((row) => row.gameId)).size, balance: roleBalance(rows, PROPOSED_WEIGHTS) };
  });
  const outsideBand = tournamentBalances.filter((entry) => entry.balance.maxDeviation > ROLE_BALANCE_TOLERANCE);
  const meanToMeanRatios = competitions.map((c) => coachOf(c).coachMean / coachOf(c).playerMean);
  const spreadRatios = competitions.map((c) => standardDeviation(coachOf(c).sums) / standardDeviation(coachOf(c).playerWeeks));
  const coachDominates = Math.max(...meanToMeanRatios) > 1.25 || Math.max(...spreadRatios) > 1.5;
  const playersPerRole = competitions.flatMap((c) => ROLES.map((role) => new Set(roleRows(c, role).map((row) => row.playerId)).size));
  const weeksPerPlayer = competitions.flatMap((c) =>
    ROLES.map((role) => weeklyAverages(roleRows(c, role), () => 0).length / new Set(roleRows(c, role).map((row) => row.playerId)).size),
  );
  const firstFactor = coachOf(competitions[0] as string).factor;
  const scaledCoach = (value: number): string => signed(Number((value * firstFactor).toFixed(2)));

  const out: string[] = [];
  const add = (...lines: string[]): void => void out.push(...lines);

  // ---------------------------------------------------------------- header
  add(
    `# Scoring calibration — ${options.season} season`,
    "",
    "> Generated by `src/calibration/scoring/report.ts`. Do not edit by hand: change the script or the proposed",
    "> values in `src/calibration/scoring/weights.ts` and run it again. Every number is a **recommendation**;",
    "> nothing here is a game rule until it is copied into `docs/game-design.md`.",
    "",
    `- Generated: ${options.generatedOn}`,
    `- Scope: season ${options.season}, competitions ${competitions.map(upper).join(" and ")}, every tournament listed below (regular seasons and playoffs), every game with a complete scoreboard.`,
    `- Source: the project database (tables \`tournaments\`, \`matches\`, \`games\`, \`player_game_stats\`, \`game_team_stats\`), read inside a \`READ ONLY\` transaction. The data comes from [Leaguepedia](https://lol.fandom.com/) (CC BY-SA 3.0).`,
    `- Scoreboard rows left out because a stat is unknown: ${data.excludedPlayerRows} player rows, ${data.excludedTeamRows} team rows.`,
    "- Fantasy week: a tournament plus its Leaguepedia tab (`matches.week_label`, e.g. `Week 3`, `Round 1`, `Finals`).",
    `- Role: the role played in the game (\`player_game_stats.role\`). It differs from the player's roster role of the tournament in ${data.roleMismatchRows} rows.`,
    "- Percentiles use linear interpolation. The script has no random component, so there is no seed: two runs on the same data differ only in the `Generated` line.",
    "- Reproduce: `npm run db:up && npm run db:migrate`, ingest both competitions (`npm run ingest -- --competition lec --season 2026`, then `les`), and run `node --env-file=.env src/calibration/scoring/report.ts`.",
    "",
    markdownTable(
      ["Competition", "Tournament (OverviewPage)", "Dates", "Format", "Series", "Games", "Weeks"],
      data.tournaments.map((tournament) => [
        upper(tournament.competition),
        tournament.overviewPage,
        `${tournament.startDate ?? "?"} → ${tournament.endDate ?? "?"}`,
        tournament.format,
        String(tournament.series),
        String(tournament.games),
        String(tournament.weeks),
      ]),
      { numeric: [4, 5, 6] },
    ),
    "",
    markdownTable(
      ["Competition", "Games", "Player-games per role", "Players per role", "Player-weeks per role", "Team-weeks"],
      competitions.map((competition) => {
        const perRole = ROLES.map((role) => roleRows(competition, role));
        const distinct = perRole.map((rows) => new Set(rows.map((row) => row.playerId)).size);
        const weeks = perRole.map((rows) => weeklyAverages(rows, () => 0).length);
        return [
          upper(competition),
          String(games(competition)),
          range(perRole.map((rows) => rows.length)),
          range(distinct),
          range(weeks),
          String(coachOf(competition).teamWeeks.length),
        ];
      }),
      { numeric: [1, 2, 3, 4, 5] },
    ),
    "",
  );

  // ---------------------------------------------------------------- recommended values
  const example = competitions[0] as string;
  add(
    "## Recommended values",
    "",
    "**Player points per game** (the weekly score is the average over the games played, design doc §7):",
    "",
    markdownTable(
      ["Role", "Kill", "Assist", "Death", "Role line"],
      ROLES.map((role) => [
        role,
        signed(PROPOSED_WEIGHTS[role].kills),
        signed(PROPOSED_WEIGHTS[role].assists),
        signed(PROPOSED_WEIGHTS[role].deaths),
        PROPOSED_ROLE_LINES[role],
      ]),
    ),
    "",
    `Role means per game with these values: ${competitions
      .map((c) => {
        const balance = proposed.get(c) as RoleBalance;
        const means = balance.roles.map((entry) => entry.summary.mean);
        return `${upper(c)} ${fixed(Math.min(...means), 1)}–${fixed(Math.max(...means), 1)} (largest deviation ${percent(balance.maxDeviation, 1)})`;
      })
      .join(", ")}. With the reference values (kill +5, assist +2, death −3 for everyone) the largest deviation is ${competitions
      .map((c) => `${percent((reference.get(c) as RoleBalance).maxDeviation, 1)} in ${upper(c)}`)
      .join(" and ")}. ±10% check: **${balanced ? "PASS" : "FAIL"}** (§2).`,
    "",
    `**Coach / team card:** keep the reference values per game (win ${signed(REFERENCE_COACH_WEIGHTS.win)}, loss ${signed(REFERENCE_COACH_WEIGHTS.loss)}, tower ${signed(REFERENCE_COACH_WEIGHTS.tower)}, dragon or herald ${signed(REFERENCE_COACH_WEIGHTS.dragon)}, inhibitor ${signed(REFERENCE_COACH_WEIGHTS.inhibitor)}, baron ${signed(REFERENCE_COACH_WEIGHTS.baron)}) and the weekly sum, and multiply the weekly sum by ${competitions
      .map((c) => `**${fixed(coachOf(c).factor, 1)} in ${upper(c)}**`)
      .join(" and ")}. Unscaled, the coach slot averages ${competitions
      .map((c) => `${fixed(coachOf(c).coachMean / coachOf(c).playerMean, 1)}× a player slot in ${upper(c)}`)
      .join(" and ")} (§3).`,
    "",
    `**Item bonus per tier:** ${ITEM_TIERS.map((tier) => `${tier.name} +${tier.bonus} (goal hit ~${percent(tier.targetRate)} of the weeks)`).join(", ")}. The same bonuses work for coach items once the coach sum is scaled.`,
    "",
    `**Item goal thresholds:** one table per competition and role in §4, on the weekly average per game. Example, ${upper(example)} Support vision score: ${(playerGoalsOf(example, "Support").cells.get("visionScore") as string[]).join(" / ")} (measured hit rate in brackets). Coach goals in §4.3.`,
    "",
  );

  // ---------------------------------------------------------------- S1
  add(
    "## 1. Role baselines per game (S1)",
    "",
    "Per player and game (two players per role in every game), all tournaments of the season. Only verified scoreboard fields (design doc §8).",
    "",
  );
  for (const competition of competitions) {
    add(
      `### ${upper(competition)}`,
      "",
      markdownTable(
        ["Role", "Stat", "Player-games", "Mean", "p25", "p50", "p75", "p90"],
        ROLES.flatMap((role) => {
          const rows = roleRows(competition, role);
          return BASELINE_STATS.map((stat) => {
            const summary = summarize(rows.map((row) => row[stat.key]));
            return [
              role,
              stat.label,
              String(summary.n),
              thousands(summary.mean, stat.decimals),
              thousands(summary.p25, stat.decimals),
              thousands(summary.p50, stat.decimals),
              thousands(summary.p75, stat.decimals),
              thousands(summary.p90, stat.decimals),
            ];
          });
        }),
        { numeric: [2, 3, 4, 5, 6, 7] },
      ),
      "",
    );
  }

  // ---------------------------------------------------------------- S2
  add(
    "## 2. Player scoring weights per role (S2)",
    "",
    "### 2.1 Reference values: kill +5, assist +2, death −3 for every role",
    "",
    "Points per game. \"vs average of roles\" compares the role mean with the average of the five role means of the competition.",
    "",
    balanceTable(competitions, reference),
    "",
    balanceSummary(competitions, reference),
    "",
    `In every competition the reference values put ${list(referenceAbove)} above the average and ${list(referenceBelow)} below it: the roles below would be picked only to fill the slot.`,
    "",
    "### 2.2 Proposed weights",
    "",
    markdownTable(
      ["Role", "Kill", "Assist", "Death", "Per 10 CS", "Per 10 vision", "Per 1,000 damage", "On a card"],
      ROLES.map((role) => {
        const weights = PROPOSED_WEIGHTS[role];
        const optional = (value: number): string => (value === 0 ? "—" : signed(value));
        return [
          role,
          signed(weights.kills),
          signed(weights.assists),
          signed(weights.deaths),
          optional(weights.cs),
          optional(weights.visionScore),
          optional(weights.damageToChampions),
          PROPOSED_ROLE_LINES[role],
        ];
      }),
    ),
    "",
    `Units: CS per ${STAT_UNITS.cs}, vision score per ${STAT_UNITS.visionScore}, damage to champions per ${thousands(STAT_UNITS.damageToChampions)}. Gold is not used.`,
    "",
    "### 2.3 Result with the proposed weights",
    "",
    balanceTable(competitions, proposed),
    "",
    balanceSummary(competitions, proposed),
    "",
    `**±10% check: ${balanced ? "PASS" : "FAIL"}** in ${balanced ? "every competition" : "at least one competition"}. The same weights are used in every competition. The level differs between competitions because the games do (team kills per game: ${competitions
      .map((c) => `${fixed(mean(teams(c).map((row) => row.kills)), 1)} in ${upper(c)}`)
      .join(", ")}); that is harmless, since users only compete inside one competition.`,
    "",
    "Rationale:",
    "",
    "- Kill +5 and death −3 stay the same for everyone, so a card needs one extra line at most.",
    "- Bot is the anchor: it already has the highest mean with the reference values, so the other roles are raised to it instead of adding numbers everywhere.",
    `- Top gets damage: its mean damage per game is close in every competition (${competitions
      .map((c) => `${thousands(statMean(c, "Top", "damageToChampions"))} in ${upper(c)}`)
      .join(", ")}), which keeps the role balanced everywhere with one value.`,
    "- Jungle gets vision (the highest vision score outside Support) and Mid gets CS; both are small corrections.",
    `- Support gets assist +3. A vision line would also balance the mean, but a support's vision score changes much less from game to game than their assists (standard deviation / mean: ${percent(variation("Support", "visionScore"))} against ${percent(variation("Support", "assists"))}), so it would mostly add the same points to every support and flatten the differences between them. Vision is used for item goals instead (§4).`,
    "- Gold is left out: it follows kills and CS closely and adds nothing readable.",
    "",
    "### 2.4 Spread: does a good pick still matter?",
    "",
    `Weekly average per player-week with the proposed weights, and season average per player (players with at least ${MIN_GAMES_FOR_SEASON_AVERAGE} games in the role).`,
    "",
    markdownTable(
      ["Competition", "Role", "Player-weeks", "Weekly mean", "Weekly p50", "Weekly p90", "Players", "Best player", "Median player", "Best / median"],
      competitions.flatMap((competition) =>
        ROLES.map((role) => {
          const rows = roleRows(competition, role);
          const weekly = summarize(weeklyAverages(rows, (row) => playerPoints(row, PROPOSED_WEIGHTS[role])).map((week) => week.average));
          const season = seasonAverages(rows, PROPOSED_WEIGHTS[role]);
          const best = Math.max(...season);
          const median = percentile(season, 50);
          return [
            upper(competition),
            role,
            String(weekly.n),
            fixed(weekly.mean, 1),
            fixed(weekly.p50, 1),
            fixed(weekly.p90, 1),
            String(season.length),
            fixed(best, 1),
            fixed(median, 1),
            `${fixed(best / median, 2)}×`,
          ];
        }),
      ),
      { numeric: [2, 3, 4, 5, 6, 7, 8, 9] },
    ),
    "",
    `Over the season the best player of a role scores ${range(bestOverMedian, (value) => fixed(value, 2))}× the median player of that role, and a p90 week is worth ${range(p90OverMedianWeek, (value) => fixed(value, 2))}× a median week: picking well still pays, and the role lines did not flatten the scores.`,
    "",
    "### 2.5 Stability by tournament",
    "",
    "Deviation of each role mean from the average of the five role means, per tournament, with the proposed weights. Small tournaments are noisy; see Caveats.",
    "",
    markdownTable(
      ["Competition", "Tournament", "Games", ...ROLES, "Largest"],
      tournamentBalances.map(({ tournament, games: count, balance }) => [
        upper(tournament.competition),
        tournament.overviewPage,
        String(count),
        ...balance.roles.map((entry) => signedPercent(entry.deviation)),
        percent(balance.maxDeviation, 1),
      ]),
      { numeric: [2, 3, 4, 5, 6, 7, 8] },
    ),
    "",
  );

  // ---------------------------------------------------------------- S3
  add(
    "## 3. Coach / team card scale (S3)",
    "",
    `Coach points per game with the reference values (win ${signed(REFERENCE_COACH_WEIGHTS.win)}, loss ${signed(REFERENCE_COACH_WEIGHTS.loss)}, tower ${signed(REFERENCE_COACH_WEIGHTS.tower)}, dragon ${signed(REFERENCE_COACH_WEIGHTS.dragon)}, herald ${signed(REFERENCE_COACH_WEIGHTS.riftHerald)}, inhibitor ${signed(REFERENCE_COACH_WEIGHTS.inhibitor)}, baron ${signed(REFERENCE_COACH_WEIGHTS.baron)}), win and loss counted **per game**, summed over the team's games of the week (decided rule, design doc §7). A player slot is the weekly average of one player with the proposed weights, all roles pooled.`,
    "",
  );
  for (const competition of competitions) {
    const stats = coachOf(competition);
    add(
      `### ${upper(competition)}`,
      "",
      markdownTable(
        ["Slot", "Weeks", "Mean", "SD", "p10", "p25", "p50", "p75", "p90"],
        [
          distributionRow("Player slot: weekly average (proposed weights)", stats.playerWeeks),
          distributionRow("Coach: weekly sum (reference values)", stats.sums),
          distributionRow(`Coach: weekly sum × ${fixed(stats.factor, 1)} (recommended)`, stats.sums.map((sum) => sum * stats.factor)),
          distributionRow("Coach: average per game (alternative)", stats.perGame),
        ],
        { numeric: [1, 2, 3, 4, 5, 6, 7, 8] },
      ),
      "",
      markdownTable(
        ["Games played by the team in the week", "Team-weeks", "Mean coach sum", "Lowest", "Highest"],
        [...new Set(stats.teamWeeks.map((week) => week.games))]
          .sort((a, b) => a - b)
          .map((count) => {
            const sums = stats.teamWeeks.filter((week) => week.games === count).map((week) => week.sum);
            return [String(count), String(sums.length), fixed(mean(sums), 1), fixed(Math.min(...sums), 0), fixed(Math.max(...sums), 0)];
          }),
        { numeric: [0, 1, 2, 3, 4] },
      ),
      "",
    );
  }
  add(
    "### Does one slot dominate?",
    "",
    markdownTable(
      ["Competition", "Coach mean / player mean", "Coach SD / player SD", "Coach share of an average lineup (5 players + coach)", "Same, with the recommended factor"],
      competitions.map((competition) => {
        const stats = coachOf(competition);
        const scaled = stats.coachMean * stats.factor;
        return [
          upper(competition),
          `${fixed(stats.coachMean / stats.playerMean, 2)}×`,
          `${fixed(standardDeviation(stats.sums) / standardDeviation(stats.playerWeeks), 2)}×`,
          percent(stats.coachMean / (5 * stats.playerMean + stats.coachMean)),
          percent(scaled / (5 * stats.playerMean + scaled)),
        ];
      }),
      { numeric: [1, 2, 3, 4] },
    ),
    "",
    coachDominates
      ? `**Yes, the coach slot dominates.** With six equal slots each would carry about 17% of a lineup. The unscaled coach is worth ${range(meanToMeanRatios, (value) => fixed(value, 1))}× a player slot on average and its weekly spread is ${range(spreadRatios, (value) => fixed(value, 1))}× a player's, so the coach pick would weigh more than any player pick. The sum also grows with the number of games the team plays that week (second table of each competition), which is the intended effect of the rule but adds to the spread.`
      : "**No slot dominates:** the coach weekly sum is on the same scale as a player slot.",
    "",
    "Recommendation (the decided rule \"coach = weekly sum\" is kept):",
    "",
    `- **Multiply the coach weekly sum by a factor per competition**: ${competitions.map((c) => `${fixed(coachOf(c).factor, 1)} in ${upper(c)}`).join(", ")}. The factor is the mean player slot divided by the mean coach sum, rounded to one decimal, so an average coach week is worth an average player week. The factor differs because teams play a different number of games per week in each competition (${competitions.map((c) => `${fixed(mean(coachOf(c).teamWeeks.map((week) => week.games)), 1)} in ${upper(c)}`).join(", ")}).`,
    `- Equivalent wording: scale every coach value instead of the sum (for a factor of ${fixed(firstFactor, 1)}: win ${scaledCoach(REFERENCE_COACH_WEIGHTS.win)}, loss ${scaledCoach(REFERENCE_COACH_WEIGHTS.loss)}, tower ${scaledCoach(REFERENCE_COACH_WEIGHTS.tower)}, dragon or herald ${scaledCoach(REFERENCE_COACH_WEIGHTS.dragon)}, inhibitor ${scaledCoach(REFERENCE_COACH_WEIGHTS.inhibitor)}, baron ${scaledCoach(REFERENCE_COACH_WEIGHTS.baron)}). A single multiplier is easier to explain.`,
    "- Alternative, not recommended because it changes the decided rule: score the coach on the average per game (last row of each table). Its scale is already close to a player slot, but playing two series would no longer be worth more than one.",
    "- Even scaled, the coach stays the most volatile slot (compare the SD columns). That is acceptable for a slot meant to reward reading the week's matchups, but coach item bonuses should not be larger than player item bonuses.",
    "",
  );

  // ---------------------------------------------------------------- S4
  const playerWeekMean = mean(competitions.flatMap((c) => coachOf(c).playerWeeks));
  add(
    "## 4. Item goal thresholds (S4)",
    "",
    "A goal is a single stat compared with a threshold on the **weekly average per game** (design doc §7). The hit rate is the share of player-weeks of the season (team-weeks for coach goals) that met it. Thresholds are the multiples of a readable step whose measured hit rate is closest to the target; the measured rate is shown in brackets. \"—\" means the stat is too coarse for a distinct goal at that tier.",
    "",
    "### 4.1 Tiers and proposed bonuses",
    "",
    markdownTable(
      ["Item tier", "Target hit rate", "Proposed bonus", "Expected points per use"],
      ITEM_TIERS.map((tier) => [tier.name, percent(tier.targetRate), `+${tier.bonus}`, fixed(tier.targetRate * tier.bonus, 2)]),
      { numeric: [1, 2, 3] },
    ),
    "",
    `The bonus scale is a design proposal, not a measurement. An average player-week is worth ${fixed(playerWeekMean, 1)} points with the proposed weights, so every item is worth about ${percent((ITEM_TIERS[0] as (typeof ITEM_TIERS)[number]).targetRate * (ITEM_TIERS[0] as (typeof ITEM_TIERS)[number]).bonus / playerWeekMean)}–${percent((ITEM_TIERS[ITEM_TIERS.length - 1] as (typeof ITEM_TIERS)[number]).targetRate * (ITEM_TIERS[ITEM_TIERS.length - 1] as (typeof ITEM_TIERS)[number]).bonus / playerWeekMean)} of it on average. The expected value rises only slightly with the tier: a higher tier buys a bigger upside on a harder goal, not a guaranteed lead, in line with tiers not multiplying points (design doc §3).`,
    "",
    `Steps: ${PLAYER_GOAL_STATS.map((stat) => `${stat.label.toLowerCase()} ${thousands(stat.step, stat.decimals)}`).join(", ")}. Deaths are an \"at most\" goal.`,
    "",
    "### 4.2 Player goals",
    "",
  );
  for (const competition of competitions) {
    for (const role of ROLES) {
      const table = playerGoalsOf(competition, role);
      const weeks = weeklyAverages(roleRows(competition, role), () => 0).length;
      add(`#### ${upper(competition)} — ${role} (${weeks} player-weeks)`, "", table.markdown, "");
    }
  }
  add(
    "Notes:",
    "",
    `- Largest gap between a measured hit rate and its target: ${competitions
      .map((c) => `${fixed(Math.max(...ROLES.map((role) => playerGoalsOf(c, role).largestGap)) * 100, 1)} points in ${upper(c)}`)
      .join(", ")}. Gaps come from the step size: halves for kills, assists and deaths leave few candidates.`,
    "- Support kills and Support CS are too low and too coarse to make good goals; do not print those items.",
    "- Role-specific items (design doc §5) can take the thresholds of the stat that defines the role: vision for Support and Jungle, CS for Bot and Mid, damage for Top, Mid and Bot.",
    "",
    "### 4.3 Coach goals",
    "",
    "Weekly average of the team's per-game totals. Only columns that exist in `game_team_stats` are used: no team gold and no first-objective goals (design doc §8). Rift heralds are left out because a team takes at most one per game.",
    "",
  );
  for (const competition of competitions) {
    const table = coachGoals.get(competition) as GoalTable;
    add(`#### ${upper(competition)} (${coachOf(competition).teamWeeks.length} team-weeks)`, "", table.markdown, "");
  }
  add(
    `Steps: ${COACH_GOAL_STATS.map((stat) => `${stat.label.toLowerCase()} ${thousands(stat.step, stat.decimals)}`).join(", ")}. Largest gap to target: ${competitions
      .map((c) => `${fixed((coachGoals.get(c) as GoalTable).largestGap * 100, 1)} points in ${upper(c)}`)
      .join(", ")}. Team stats move together with winning, so coach goals are less independent of the coach's own score than player goals are.`,
    "",
  );

  // ---------------------------------------------------------------- caveats
  const z = 1.959963984540054;
  add(
    "## Caveats",
    "",
    "**Sample size.** A hit rate measured on a few hundred weeks is an estimate. The table gives the 95% Wilson interval of a rate measured exactly at each target, for the number of player-weeks per role of each competition, and the number of independent weeks needed to know the rate within ±5 points.",
    "",
    markdownTable(
      ["Tier target", ...competitions.map((c) => `${upper(c)} (n = ${weeklyAverages(roleRows(c, ROLES[0] as Role), () => 0).length})`), "Weeks needed for ±5 points"],
      ITEM_TIERS.map((tier) => [
        `${tier.name} ${percent(tier.targetRate)}`,
        ...competitions.map((c) => {
          const n = weeklyAverages(roleRows(c, ROLES[0] as Role), () => 0).length;
          const interval = hitRateInterval(Math.round(tier.targetRate * n), n);
          return `${percent(interval.low)}–${percent(interval.high)}`;
        }),
        String(Math.ceil((z * z * tier.targetRate * (1 - tier.targetRate)) / 0.05 ** 2)),
      ]),
      { numeric: [competitions.length + 1] },
    ),
    "",
    `- These intervals assume independent weeks. They are not: each role has only ${range(playersPerRole)} players per competition and a player's weeks resemble each other (design effect 1 + (m − 1) × ICC, with m ≈ ${fixed(mean(weeksPerPlayer), 0)} weeks per player), so the real uncertainty is wider. Read a threshold as \"about 40%\", never as \"40%\".`,
    "- Thresholds were chosen and measured on the same weeks (no hold-out season), which makes the measured rates look slightly better than they will be on new data.",
    `- The ±10% check holds on the pooled season of each competition, not on every stage (§2.5). Tournaments outside the band: ${
      outsideBand.length === 0
        ? "none"
        : outsideBand.map((entry) => `${entry.tournament.overviewPage} (${entry.games} games, ${percent(entry.balance.maxDeviation, 1)})`).join("; ")
    }. With few games a role mean moves by several points by chance alone.`,
    "",
    "**Series format.** The sample mixes Bo1 (LEC Versus season), Bo3 and Bo5 (playoffs). A weekly average over one or two games is much more extreme than one over five, so goals are easier to hit (and to miss badly) in short weeks. Playoff weeks contain fewer and stronger teams. Thresholds are pooled over all formats; if a 2027 split is Bo1 only, re-run the script on Bo1 weeks before using them.",
    "",
    "**Coach.** Win and loss are counted per game. If they are meant per series, the coach sum shrinks and the factor has to be recomputed. The factor depends on the number of games per team and week, so a calendar change in 2027 (more or fewer series per week) changes it. Coach goals use the weekly average, like player goals; a goal on the weekly total would again reward the schedule.",
    "",
    "**Patch and meta drift to 2027.** Kills per game, game length, vision habits and objective rules (void grubs, heralds, dragons) change between seasons and even between patches inside a season. Every number here describes 2026. Plan to re-run the script after the first two or three weeks of a 2027 split and to adjust thresholds between splits, never inside a week that is already locked.",
    "",
    `**Roles.** Stats are grouped by the role played in the game. A card's role is the official roster role (design doc §3); they differ in ${data.roleMismatchRows} of ${data.playerGames.length} player rows of this sample. When a player is swapped to another role, the card keeps its own weights but the stats follow the role played.`,
    "",
  );

  return out.join("\n");
}

async function main(): Promise<number> {
  const sql = createSql();
  try {
    const data = await loadCalibrationData(sql, SEASON);
    if (data.playerGames.length === 0) {
      console.error(`No games found for season ${SEASON}. Run the ingestion first (npm run ingest).`);
      return 1;
    }
    const report = buildReport(data, { season: SEASON, generatedOn: new Date().toISOString().slice(0, 10) });
    const target = new URL(`../../../docs/calibration/scoring-${SEASON}.md`, import.meta.url);
    await mkdir(new URL(".", target), { recursive: true });
    await writeFile(target, report);
    console.log(`Wrote ${fileURLToPath(target)} (${data.playerGames.length} player rows, ${data.teamGames.length} team rows)`);
    return 0;
  } catch (error) {
    console.error(`Calibration report failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  process.exitCode = await main();
}
