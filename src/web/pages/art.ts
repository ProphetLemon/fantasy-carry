/**
 * Card art (S3, ADR 0010 and 0012): the signature champion's Data Dragon art, served from our own origin. Every card
 * has the square icon; large card faces also get the portrait loading-screen art when the build downloaded it.
 * The manifests are git-ignored build artifacts (`npm run assets:champions`); when the icon manifest is missing or
 * invalid there is simply no art and every card shows its role glyph, and without the loading-art manifest every
 * card keeps its icon.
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

/**
 * ADR 0012: large card faces use the loading-screen art. Set to false to go back to the square icon everywhere
 * (for example if Riot's review asks for it); nothing else needs to change.
 */
const LOADING_SCREEN_ART = true;

/** Pixel size of a Data Dragon loading-screen image. */
export const SPLASH_SIZE = { width: 308, height: 560 } as const;

export interface CardArt {
  /** The square icon. */
  src: string;
  alt: string;
  /** The portrait loading-screen art for large card faces; null or absent when there is none. */
  splash?: string | null;
}

const SAFE_ID = /^[A-Za-z0-9]+$/;

/** Champion ids whose loading-screen art was downloaded, per icon manifest. */
const loadingArt = new WeakMap<ChampionManifest, ReadonlySet<string>>();

/** Reads `<dir>/loading/manifest.json`: the ids with loading-screen art. Empty when absent or invalid. Never throws. */
function loadLoadingIds(dir: string): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, 'loading', 'manifest.json'), 'utf8'));
    const ids = typeof parsed === 'object' && parsed !== null ? (parsed as { ids?: unknown }).ids : null;
    if (!Array.isArray(ids)) return new Set();
    return new Set(ids.filter((id): id is string => typeof id === 'string' && SAFE_ID.test(id)));
  } catch {
    return new Set();
  }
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
    if (!isManifest(parsed)) return null;
    if (LOADING_SCREEN_ART) loadingArt.set(parsed, loadLoadingIds(dir));
    return parsed;
  } catch {
    return null;
  }
}

/** Data Dragon id of the champion behind an icon path (`/champions/<file>`), or null. */
function championId(manifest: ChampionManifest, path: string): string | null {
  const file = path.slice(path.lastIndexOf('/') + 1);
  return Object.values(manifest.champions).find((entry) => entry.file === file)?.id ?? null;
}

/**
 * Art per player id. The URLs carry `?v=<Data Dragon version>`: file names are stable across versions, so
 * the version keeps the one-year immutable cache safe when the art is refreshed.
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
    const version = encodeURIComponent(manifest.version);
    const id = championId(manifest, path);
    art.set(playerId, {
      src: `${path}?v=${version}`,
      alt: fill(t('art.alt'), { champion: signature.champion }),
      splash: id !== null && loadingArt.get(manifest)?.has(id) ? `/champions/loading/${id}_0.jpg?v=${version}` : null,
    });
  }
  return art;
}
