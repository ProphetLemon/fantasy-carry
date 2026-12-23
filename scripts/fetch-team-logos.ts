// Downloads the Leaguepedia logo of every team of each competition's latest two seasons into public/teams/ (ADR 0014):
// <out>/<hash>.<ext> thumbnails and <out>/manifest.json keyed by the Leaguepedia team name.
// It is also the last step of `npm run assets:champions`, so Render's build command needs no change.
// A failure here never fails the build: it is logged, and teams without a logo keep their acronym emblem.
// Needs DATABASE_URL (the teams to look up) and network access to lol.fandom.com. Honors TEAM_LOGOS and
// TEAM_LOGO_WITHHOLD (see README).
// Usage: node --env-file-if-exists=.env scripts/fetch-team-logos.ts
import { fileURLToPath } from 'node:url';

import { picturedTournament } from '../src/assets/roster-scope.ts';
import { downloadTeamLogos, teamLogoConfig } from '../src/assets/team-logos.ts';
import { createSql, type Sql } from '../src/db/client.ts';
import { createLeaguepediaClient } from '../src/leaguepedia/client.ts';

export const TEAM_LOGOS_DIR = fileURLToPath(new URL('../public/teams', import.meta.url));

/** Names of the teams on the rosters the build needs pictures for (`picturedTournament`). A given client is not closed here. */
export async function rosterTeams(given?: Sql): Promise<string[]> {
  const sql = given ?? createSql();
  try {
    const rows = await sql<{ name: string }[]>`
      select distinct tm.leaguepedia_name as name
      from tournament_roster r
      join teams tm on tm.id = r.team_id
      join tournaments t on t.id = r.tournament_id
      where ${picturedTournament(sql)}
      order by name`;
    return rows.map((row) => row.name);
  } finally {
    if (!given) await sql.end({ timeout: 5 });
  }
}

/** Never throws: returns the one-line outcome that was logged. */
export async function fetchTeamLogos(outDir: string = TEAM_LOGOS_DIR): Promise<string> {
  const config = teamLogoConfig(process.env);
  let line: string;
  try {
    if (!config.enabled) {
      await downloadTeamLogos({ teams: [], client: createLeaguepediaClient(), outDir, config, log: () => undefined });
      line = 'Team logos are switched off (TEAM_LOGOS): none downloaded.';
    } else if (!process.env['DATABASE_URL']) {
      line = 'Team logos skipped: DATABASE_URL is not set, so there are no teams to look up. Teams keep their emblem.';
    } else {
      const teams = await rosterTeams();
      const result = await downloadTeamLogos({ teams, client: createLeaguepediaClient(), outDir, config, log: () => undefined });
      line =
        `Team logos ready: ${result.ready} of ${result.total} teams ` +
        `(${result.downloaded} downloaded, ${result.kept} kept, ${result.failed} failed, ` +
        `${result.total - result.ready} keep their emblem, ${(result.bytes / 1024).toFixed(0)} KiB) in ${outDir}` +
        (result.blocked ? '. The image host refuses automated downloads (Cloudflare challenge): the rest were not tried' : '');
    }
  } catch (error) {
    line = `Team logos failed (teams keep their emblem): ${error instanceof Error ? error.message : String(error)}`;
  }
  console.log(line);
  return line;
}

if (import.meta.main) await fetchTeamLogos();
