// Downloads the Leaguepedia logo of the LEC and the LES into public/competitions/ (ADR 0015): <out>/<hash>.<ext>
// thumbnails and <out>/manifest.json keyed by the competition slug.
// It also runs after the other downloads of `npm run assets:champions`, so Render's build command needs no change.
// A failure here never fails the build: it is logged, and a competition without a logo keeps our own emblem.
// Needs network access to lol.fandom.com (no database). Honors COMPETITION_LOGOS and COMPETITION_LOGO_WITHHOLD (see
// README).
// Usage: node --env-file-if-exists=.env scripts/fetch-competition-logos.ts
import { fileURLToPath } from 'node:url';

import { competitionLogoConfig, downloadCompetitionLogos } from '../src/assets/competition-logos.ts';
import { createLeaguepediaClient } from '../src/leaguepedia/client.ts';

export const COMPETITION_LOGOS_DIR = fileURLToPath(new URL('../public/competitions', import.meta.url));

export interface FetchCompetitionLogosOptions {
  /** Used for the wiki API and the images; injectable for tests. */
  fetch?: typeof fetch;
  env?: Readonly<Record<string, string | undefined>>;
  log?: (line: string) => void;
}

/** Never throws: returns the one-line outcome that was logged. */
export async function fetchCompetitionLogos(
  outDir: string = COMPETITION_LOGOS_DIR,
  options: FetchCompetitionLogosOptions = {},
): Promise<string> {
  const config = competitionLogoConfig(options.env ?? process.env);
  let line: string;
  try {
    const client = createLeaguepediaClient({ fetch: options.fetch });
    const result = await downloadCompetitionLogos({ client, fetch: options.fetch, outDir, config, log: () => undefined });
    line = !config.enabled
      ? 'Competition logos are switched off (COMPETITION_LOGOS): none downloaded.'
      : `Competition logos ready: ${result.ready} of ${result.total} competitions ` +
        `(${result.downloaded} downloaded, ${result.kept} kept, ${result.failed} failed, ` +
        `${result.total - result.ready} keep their emblem, ${(result.bytes / 1024).toFixed(0)} KiB) in ${outDir}` +
        (result.blocked ? '. The image host refuses automated downloads (Cloudflare challenge): the rest were not tried' : '');
  } catch (error) {
    line = `Competition logos failed (competitions keep their emblem): ${error instanceof Error ? error.message : String(error)}`;
  }
  (options.log ?? console.log)(line);
  return line;
}

if (import.meta.main) await fetchCompetitionLogos();
