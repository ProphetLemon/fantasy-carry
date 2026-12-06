/**
 * CLI: `npm run ingest -- --competition les --season 2026`
 * Ingests every tournament of a competition season from Leaguepedia.
 */
import { parseArgs } from "node:util";
import { createSql } from "../db/client.ts";
import { createLeaguepediaClient } from "../leaguepedia/client.ts";
import { ingestCompetitionSeason } from "./pipeline.ts";

export interface CliArgs {
  competitionSlug: string;
  season: number;
}

const REQUEST_INTERVAL_MS = 3000;
const MAX_RETRIES = 8;

const USAGE = "Usage: npm run ingest -- --competition <slug> --season <year>   (e.g. --competition les --season 2026)";

/** Parses and validates argv (without node/script). Throws an Error with a user-facing message. */
export function parseCliArgs(argv: string[]): CliArgs {
  const { values } = parseArgs({
    args: argv,
    options: { competition: { type: "string", multiple: true }, season: { type: "string", multiple: true } },
    strict: true,
  });
  for (const name of ["competition", "season"] as const) {
    if ((values[name]?.length ?? 0) > 1) throw new Error(`--${name} may be given only once`);
  }
  const competition = values.competition?.[0];
  const season = values.season?.[0];
  if (!competition) throw new Error("--competition is required");
  if (season === undefined) throw new Error("--season is required");
  if (!/^\d{4}$/.test(season)) throw new Error(`--season must be a year like 2026, got "${season}"`);
  return { competitionSlug: competition.toLowerCase(), season: Number(season) };
}

export function formatSummary(counts: Record<string, number>): string {
  return Object.entries(counts)
    .map(([name, value]) => `  ${name}: ${value}`)
    .join("\n");
}

async function main(): Promise<number> {
  let args: CliArgs;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    return 1;
  }

  const sql = createSql();
  try {
    const { runId, counts, itemExpiriesExtended } = await ingestCompetitionSeason({
      db: sql,
      // A season is ~70 requests in a burst and Leaguepedia rate-limits bursts (observed with the 1.5 s
      // default): space requests out and wait through long cooldowns instead of failing the run.
      client: createLeaguepediaClient({ minIntervalMs: REQUEST_INTERVAL_MS, maxRetries: MAX_RETRIES }),
      competitionSlug: args.competitionSlug,
      season: args.season,
      log: (line) => console.log(line),
    });
    console.log(`Ingestion run ${runId} succeeded:\n${formatSummary({ ...counts, itemExpiriesExtended })}`);
    return 0;
  } catch (error) {
    console.error(`Ingestion failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  process.exitCode = await main();
}
