// Player portraits (ADR 0013): which wiki file is a player's portrait and the names of the shared pieces
// (`wiki-images.ts`: kill switch, withhold list, manifest and download). See the ADR for the safeguards.
import { cargoString } from '../leaguepedia/client.ts';
import type { LeaguepediaImageClient } from '../leaguepedia/client.ts';
import { downloadWikiImages, imageConfig, isSafeImageFile, parseImageEntries } from './wiki-images.ts';
import type { DownloadImagesResult, ImageConfig, ImageDownloadSettings, ImageEntry } from './wiki-images.ts';

/** Width of the thumbnails, in pixels: the large card face at twice the density is about this wide. */
export const PORTRAIT_WIDTH = 400;

const PAGES_PER_QUERY = 25;

export type PortraitEntry = ImageEntry;
export type PortraitConfig = ImageConfig;
export type DownloadPortraitsResult = DownloadImagesResult;

export interface PortraitManifest {
  generatedAt: string;
  width: number;
  /** Keyed by the canonical Leaguepedia page (`players.leaguepedia_page`), never by display name. */
  players: Record<string, PortraitEntry>;
}

/** Reads `PLAYER_PORTRAITS` (kill switch, default on) and `PORTRAIT_WITHHOLD` (Leaguepedia pages). */
export function portraitConfig(env: Readonly<Record<string, string | undefined>>): PortraitConfig {
  return imageConfig(env, 'PLAYER_PORTRAITS', 'PORTRAIT_WITHHOLD');
}

export const isSafePortraitFile = isSafeImageFile;

/** The valid entries of a parsed `manifest.json`, by page. */
export function parsePortraitManifest(value: unknown): Map<string, PortraitEntry> {
  return parseImageEntries(value, 'players');
}

export interface DownloadPortraitsOptions extends ImageDownloadSettings {
  /** Canonical Leaguepedia pages of the players that need a card (`players.leaguepedia_page`). */
  pages: readonly string[];
  client: Pick<LeaguepediaImageClient, 'cargoQuery' | 'imageThumbnails'>;
}

/**
 * The most recent headshot file of every page: `PlayerImages` rows (linked by the canonical player page) ordered by the
 * start date of their tournament. (`Players.Image` is empty for nearly every player, so it is not used.) Pages without a
 * headshot are absent. The wiki compares pages case-insensitively, so a row is matched to our page the same way.
 */
async function playerImages(client: DownloadPortraitsOptions['client'], pages: readonly string[]): Promise<Map<string, string>> {
  const byLowercase = new Map(pages.map((page) => [page.toLowerCase(), page]));
  const best = new Map<string, { file: string; date: string }>();
  for (let start = 0; start < pages.length; start += PAGES_PER_QUERY) {
    const batch = pages.slice(start, start + PAGES_PER_QUERY);
    const rows = await client.cargoQuery({
      tables: 'PlayerImages=PI,Tournaments=T',
      joinOn: 'PI.Tournament=T.OverviewPage',
      fields: 'PI.Link=Page,PI.FileName=File,T.DateStart=DateStart',
      where: `PI.Link IN (${batch.map(cargoString).join(',')}) AND PI.ImageType="Headshot"`,
      orderBy: 'PI.Link,T.DateStart DESC',
    });
    for (const row of rows) {
      const page = byLowercase.get((row['Page'] ?? '').toLowerCase());
      const file = (row['File'] ?? '').trim();
      const date = row['DateStart'] ?? '';
      if (page === undefined || file === '') continue;
      // ISO dates compare as text; a headshot without a date only counts when there is no dated one.
      const current = best.get(page);
      if (current === undefined || date > current.date) best.set(page, { file, date });
    }
  }
  return new Map([...best].map(([page, { file }]) => [page, file]));
}

/** Downloads the current portrait of every page (see `downloadWikiImages` for the rules). */
export function downloadPortraits({ pages, ...options }: DownloadPortraitsOptions): Promise<DownloadPortraitsResult> {
  return downloadWikiImages({
    ...options,
    keys: pages,
    sources: (keys) => playerImages(options.client, keys),
    width: PORTRAIT_WIDTH,
    property: 'players',
    disabledMessage: 'Player portraits are switched off (PLAYER_PORTRAITS): nothing downloaded.',
  });
}
