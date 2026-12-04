/**
 * Card art (S3, ADR 0010): the signature champion's Data Dragon icon, served from our own origin.
 * The manifest is a git-ignored build artifact (`npm run assets:champions`); when it is missing or invalid there
 * is simply no art and every card shows its role glyph.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { championImagePath } from '../../assets/champions.ts';
import type { ChampionManifest } from '../../assets/champions.ts';
import type { Db } from '../../esports/repository.ts';
import { signatureChampions } from '../../game/signature/repository.ts';
import type { Translate } from '../i18n/index.ts';
import { fill } from './format.ts';

export const DEFAULT_CHAMPIONS_DIR = new URL('../../../public/champions/', import.meta.url).pathname;

export interface CardArt {
  src: string;
  alt: string;
}

function isManifest(value: unknown): value is ChampionManifest {
  if (typeof value !== 'object' || value === null) return false;
  const { version, champions } = value as Record<string, unknown>;
  return typeof version === 'string' && typeof champions === 'object' && champions !== null && !Array.isArray(champions);
}

/** Reads `<dir>/manifest.json`; null when it is absent or not a manifest. Never throws. */
export function loadChampionManifest(dir: string): ChampionManifest | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    return isManifest(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Art per player id. The icon URL carries `?v=<Data Dragon version>`: file names are stable across versions, so
 * the version keeps the one-year immutable cache safe when the icons are refreshed.
 */
export async function loadCardArt(
  db: Db,
  manifest: ChampionManifest | null,
  t: Translate,
  input: { competitionSlug: string; season: number | null; playerIds: readonly number[] },
): Promise<Map<number, CardArt>> {
  const art = new Map<number, CardArt>();
  if (!manifest || input.season === null || input.playerIds.length === 0) return art;
  const signatures = await signatureChampions(db, {
    competitionSlug: input.competitionSlug,
    season: input.season,
    playerIds: input.playerIds,
  });
  for (const [playerId, signature] of signatures) {
    const path = championImagePath(manifest, signature.champion);
    if (path === null) continue;
    art.set(playerId, {
      src: `${path}?v=${encodeURIComponent(manifest.version)}`,
      alt: fill(t('art.alt'), { champion: signature.champion }),
    });
  }
  return art;
}
