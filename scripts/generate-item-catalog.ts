// Generates the item catalog of a competition from a season's data (odd/tasks/m3-cards-packs.md S2).
// Usage: npm run items:generate -- --competition lec --season 2026
//
// Reads the season inside a READ ONLY transaction (the calibration loader), computes the goal thresholds per
// role, stat and tier with the scoring calibration (docs/calibration/scoring-2026.md §4), and replaces the
// competition + season's item definitions through the items repository. Idempotent: a re-run on the same data
// changes nothing.
import { parseArgs } from 'node:util';

import { loadCalibrationData } from '../src/calibration/scoring/data.ts';
import { createSql } from '../src/db/client.ts';
import { getCompetitionBySlug } from '../src/esports/repository.ts';
import { ITEM_TIERS } from '../src/game/config.ts';
import { buildItemCatalog, listItemDefinitions, replaceItemCatalog } from '../src/items/index.ts';

const USAGE = 'Usage: npm run items:generate -- --competition <slug> --season <year>';

async function main(): Promise<number> {
  let competition: string | undefined;
  let season: number;
  try {
    const { values } = parseArgs({ options: { competition: { type: 'string' }, season: { type: 'string' } } });
    competition = values.competition;
    season = Number(values.season);
    if (!competition || !Number.isInteger(season)) throw new Error('missing or invalid arguments');
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    return 2;
  }

  const sql = createSql();
  try {
    if (!(await getCompetitionBySlug(sql, competition))) {
      console.error(`Unknown competition "${competition}"`);
      return 1;
    }
    const data = await loadCalibrationData(sql, season);
    const catalog = buildItemCatalog(data, competition);
    if (catalog.length === 0) {
      console.error(`No ${competition} games found for season ${season}. Run the ingestion first (npm run ingest).`);
      return 1;
    }
    const result = await replaceItemCatalog(sql, { competitionSlug: competition, season }, catalog);
    const active = await listItemDefinitions(sql, { competitionSlug: competition, season });

    console.log(`${competition} ${season}: ${result.active} active item definitions, ${result.deactivated} deactivated`);
    for (const target of ['player', 'coach'] as const) {
      const counts = ITEM_TIERS.map((tier) => `${tier} ${active.filter((d) => d.target === target && d.tier === tier).length}`);
      console.log(`  ${target}: ${counts.join(', ')}`);
    }
    return 0;
  } catch (error) {
    console.error(`Item catalog generation failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

process.exitCode = await main();
