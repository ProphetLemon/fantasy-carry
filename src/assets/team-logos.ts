// Team logos (ADR 0014): which wiki file is a team's logo and the names of the shared pieces (`wiki-images.ts`: kill
// switch, withhold list, manifest and download). The logos are the clubs' trademarks. See the ADR for the safeguards.
import { cargoString } from '../leaguepedia/client.ts';
import type { LeaguepediaImageClient } from '../leaguepedia/client.ts';
import { downloadWikiImages, imageConfig, parseImageEntries } from './wiki-images.ts';
import type { DownloadImagesResult, ImageConfig, ImageDownloadSettings, ImageEntry } from './wiki-images.ts';

/** Width of the thumbnails, in pixels: the logo files are square. */
export const TEAM_LOGO_WIDTH = 256;

const TEAMS_PER_QUERY = 25;

export type TeamLogoEntry = ImageEntry;
export type TeamLogoConfig = ImageConfig;

export interface TeamLogoManifest {
  generatedAt: string;
  width: number;
  /** Keyed by the team's Leaguepedia name (`teams.leaguepedia_name`). */
  teams: Record<string, TeamLogoEntry>;
}

/** Reads `TEAM_LOGOS` (kill switch, default on) and `TEAM_LOGO_WITHHOLD` (Leaguepedia team names). */
export function teamLogoConfig(env: Readonly<Record<string, string | undefined>>): TeamLogoConfig {
  return imageConfig(env, 'TEAM_LOGOS', 'TEAM_LOGO_WITHHOLD');
}

/** The valid entries of a parsed `manifest.json`, by team name. */
export function parseTeamLogoManifest(value: unknown): Map<string, TeamLogoEntry> {
  return parseImageEntries(value, 'teams');
}

export interface DownloadTeamLogosOptions extends ImageDownloadSettings {
  /** Leaguepedia names of the teams (`teams.leaguepedia_name`). */
  teams: readonly string[];
  client: Pick<LeaguepediaImageClient, 'cargoQuery' | 'imageThumbnails'>;
}

/** `Teams.Image` of every team that has one. */
async function teamImages(client: DownloadTeamLogosOptions['client'], teams: readonly string[]): Promise<Map<string, string>> {
  const wanted = new Set(teams);
  const images = new Map<string, string>();
  for (let start = 0; start < teams.length; start += TEAMS_PER_QUERY) {
    const names = teams.slice(start, start + TEAMS_PER_QUERY).map(cargoString).join(',');
    const rows = await client.cargoQuery({ tables: 'Teams=T', fields: 'T.Name=Name,T.Image=Image', where: `T.Name IN (${names})` });
    for (const row of rows) {
      const name = row['Name'] ?? '';
      const image = (row['Image'] ?? '').trim();
      if (wanted.has(name) && image !== '') images.set(name, image);
    }
  }
  return images;
}

/** Downloads the logo of every team (see `downloadWikiImages` for the rules). */
export function downloadTeamLogos({ teams, ...options }: DownloadTeamLogosOptions): Promise<DownloadImagesResult> {
  return downloadWikiImages({
    ...options,
    keys: teams,
    sources: (keys) => teamImages(options.client, keys),
    width: TEAM_LOGO_WIDTH,
    property: 'teams',
    disabledMessage: 'Team logos are switched off (TEAM_LOGOS): nothing downloaded.',
  });
}
