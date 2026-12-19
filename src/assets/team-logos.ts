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

/** The wide "profile" wordmark of a team has a square icon next to it on the wiki more often than not. */
const PROFILE_LOGO = /logo profile(\.[a-z]+)$/i;

/**
 * `Teams.Image` of every team that has one. A team matches by `Teams.Name` or by `Teams.OverviewPage` (our rosters
 * name some teams by their page: "Veni Vidi Vici (Spanish Team)" is Teams.Name "Veni Vidi Vici"). When the image is
 * the profile wordmark, the square icon is asked for first: a wordmark cannot be read at the size of a card's roundel.
 */
async function teamImages(client: DownloadTeamLogosOptions['client'], teams: readonly string[]): Promise<Map<string, string | readonly string[]>> {
  const wanted = new Set(teams);
  const images = new Map<string, string | readonly string[]>();
  for (let start = 0; start < teams.length; start += TEAMS_PER_QUERY) {
    const names = teams.slice(start, start + TEAMS_PER_QUERY).map(cargoString).join(',');
    const rows = await client.cargoQuery({
      tables: 'Teams=T',
      fields: 'T.Name=Name,T.Image=Image,T.OverviewPage=OverviewPage',
      where: `T.Name IN (${names}) OR T.OverviewPage IN (${names})`,
    });
    for (const row of rows) {
      const name = row['Name'] ?? '';
      const page = row['OverviewPage'] ?? '';
      const key = wanted.has(name) ? name : wanted.has(page) ? page : undefined;
      const image = (row['Image'] ?? '').trim();
      if (key === undefined || image === '') continue;
      images.set(key, PROFILE_LOGO.test(image) ? [image.replace(PROFILE_LOGO, 'logo square$1'), image] : image);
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
