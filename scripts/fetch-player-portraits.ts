// Downloads the current Leaguepedia portrait of every player of each competition's latest two seasons into
// public/players/ (ADR 0013): <out>/<hash>.<ext> thumbnails and <out>/manifest.json keyed by the Leaguepedia page.
// It is also the last step of `npm run assets:champions`, so Render's build command needs no change.
// A failure here never fails the build: it is logged, and cards without a portrait show their champion art.
// Needs DATABASE_URL (the players to look up) and network access to lol.fandom.com. Honors PLAYER_PORTRAITS and
// PORTRAIT_WITHHOLD (see README). With ImageMagick 7 (`magick`) on the machine, each portrait's eye line and head size
// are measured into the manifest so every card frames the face the same way; without it the cards frame by proportions.
// Usage: node --env-file-if-exists=.env scripts/fetch-player-portraits.ts
import { fileURLToPath } from 'node:url';

import { downloadPortraits, portraitConfig, readAlphaWithMagick } from '../src/assets/portraits.ts';
import { picturedTournament } from '../src/assets/roster-scope.ts';
import { createSql, type Sql } from '../src/db/client.ts';
import { createLeaguepediaClient } from '../src/leaguepedia/client.ts';

export const PORTRAITS_DIR = fileURLToPath(new URL('../public/players', import.meta.url));

/**
 * Canonical pages of the players and coaches on the rosters of each competition's latest season and the one before
 * it, promotion and showmatch pages aside (ADR 0013 amendment: head coaches' portraits are downloaded too; only the head coach's is ever shown).
 * Between seasons the new rosters are published team by team, and collections still hold last season's cards, so one
 * season is not enough (the signature champion falls back the same way, ADR 0010). A given client is the caller's
 * and is not closed here.
 */
export async function rosterPages(given?: Sql): Promise<string[]> {
  const sql = given ?? createSql();
  try {
    const rows = await sql<{ page: string }[]>`
      select distinct p.leaguepedia_page as page
      from tournament_roster r
      join players p on p.id = r.player_id
      join tournaments t on t.id = r.tournament_id
      where ${picturedTournament(sql)}
      order by page`;
    return rows.map((row) => row.page);
  } finally {
    if (!given) await sql.end({ timeout: 5 });
  }
}

/** Never throws: returns the one-line outcome that was logged. */
export async function fetchPlayerPortraits(outDir: string = PORTRAITS_DIR): Promise<string> {
  const config = portraitConfig(process.env);
  let line: string;
  try {
    if (!config.enabled) {
      await downloadPortraits({ pages: [], client: createLeaguepediaClient(), outDir, config });
      line = 'Player portraits are switched off (PLAYER_PORTRAITS): none downloaded.';
    } else if (!process.env['DATABASE_URL']) {
      line = 'Player portraits skipped: DATABASE_URL is not set, so there is no roster to look up. Cards use champion art.';
    } else {
      const pages = await rosterPages();
      const result = await downloadPortraits({ pages, client: createLeaguepediaClient(), outDir, config, log: () => undefined, readAlpha: readAlphaWithMagick });
      line =
        `Player portraits ready: ${result.ready} of ${result.total} players ` +
        `(${result.downloaded} downloaded, ${result.kept} kept, ${result.failed} failed, ` +
        `${result.total - result.ready} fall back to champion art, ${result.framed} framed by their eye line, ` +
        `${(result.bytes / 1024).toFixed(0)} KiB) in ${outDir}` +
        (result.blocked ? '. The image host refuses automated downloads (Cloudflare challenge): the rest were not tried' : '');
    }
  } catch (error) {
    line = `Player portraits failed (cards use champion art): ${error instanceof Error ? error.message : String(error)}`;
  }
  console.log(line);
  return line;
}

if (import.meta.main) await fetchPlayerPortraits();
