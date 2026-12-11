// Competition logos (ADR 0015): which wiki file is each competition's logo and the names of the shared pieces
// (`wiki-images.ts`: kill switch, withhold list, manifest and download). The logos are their owners' trademarks and
// only identify their competition, never our brand. See the ADR for the safeguards.
import type { LeaguepediaImageClient } from '../leaguepedia/client.ts';
import { downloadWikiImages, imageConfig, parseImageEntries } from './wiki-images.ts';
import type { DownloadImagesResult, ImageConfig, ImageDownloadSettings, ImageEntry } from './wiki-images.ts';

/** Width of the thumbnails, in pixels: both logos are wide wordmarks. */
export const COMPETITION_LOGO_WIDTH = 384;

/**
 * The wiki file of each competition's logo, by `competitions.slug`: the `image` of its 2026 tournament infoboxes.
 * The `Leagues` table has no image field. Only the competitions the ADR names are listed.
 */
export const COMPETITION_LOGO_FILES: ReadonlyMap<string, string> = new Map([
  ['lec', 'LEC 2023.png'],
  ['les', 'LES logo.png'],
  // The maintainer asked for the LGC Rising icon on 2026-12-11 (ADR 0015 amendment); its 2026 infobox image.
  ['lgc', 'LGC 2025 Rising.png'],
]);

export type CompetitionLogoEntry = ImageEntry;
export type CompetitionLogoConfig = ImageConfig;

export interface CompetitionLogoManifest {
  generatedAt: string;
  width: number;
  /** Keyed by the competition's slug (`competitions.slug`). */
  competitions: Record<string, CompetitionLogoEntry>;
}

/**
 * Reads `COMPETITION_LOGOS` (kill switch, default on) and `COMPETITION_LOGO_WITHHOLD` (competition slugs). The list is
 * case-insensitive: a removal written as `LEC` must not be silently ignored.
 */
export function competitionLogoConfig(env: Readonly<Record<string, string | undefined>>): CompetitionLogoConfig {
  const config = imageConfig(env, 'COMPETITION_LOGOS', 'COMPETITION_LOGO_WITHHOLD');
  return { ...config, withhold: new Set([...config.withhold].map((slug) => slug.toLowerCase())) };
}

/** The valid entries of a parsed `manifest.json`, by competition slug. */
export function parseCompetitionLogoManifest(value: unknown): Map<string, CompetitionLogoEntry> {
  return parseImageEntries(value, 'competitions');
}

export interface DownloadCompetitionLogosOptions extends ImageDownloadSettings {
  client: Pick<LeaguepediaImageClient, 'imageThumbnails'>;
}

/** Downloads the logo of every listed competition (see `downloadWikiImages` for the rules). */
export function downloadCompetitionLogos(options: DownloadCompetitionLogosOptions): Promise<DownloadImagesResult> {
  return downloadWikiImages({
    ...options,
    keys: [...COMPETITION_LOGO_FILES.keys()],
    sources: async (slugs) => new Map(slugs.map((slug) => [slug, COMPETITION_LOGO_FILES.get(slug)!])),
    width: COMPETITION_LOGO_WIDTH,
    property: 'competitions',
    disabledMessage: 'Competition logos are switched off (COMPETITION_LOGOS): nothing downloaded.',
  });
}
