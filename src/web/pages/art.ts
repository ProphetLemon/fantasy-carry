/**
 * Card art (S3, ADR 0010 and 0012): the signature champion's Data Dragon art, served from our own origin. Every card
 * has the square icon; large card faces also get the portrait loading-screen art when the build downloaded it.
 * The manifests are git-ignored build artifacts (`npm run assets:champions`); when the icon manifest is missing or
 * invalid there is simply no art and every card shows its role glyph, and without the loading-art manifest every
 * card keeps its icon.
 *
 * ADR 0013: a player with a Leaguepedia portrait (downloaded at build into `public/players/`, found by the canonical
 * page, never by name) shows it instead, on large faces and small rows alike, unless portraits are switched off
 * (`PLAYER_PORTRAITS=off`) or the person is on the withhold list (`PORTRAIT_WITHHOLD`). A head coach's portrait is
 * loaded the same way when the caller asks for their id and the card is a coach card (ADR 0013 amendment, 2026-12-17);
 * other coaches have no played games and never get champion art here.
 *
 * ADR 0014: view models of coach cards and team names carry the team's Leaguepedia logo (`public/teams/`), under the
 * same safeguards (`TEAM_LOGOS`, `TEAM_LOGO_WITHHOLD`). Without one the acronym emblem stays.
 *
 * ADR 0015: a competition's view model carries its Leaguepedia logo (`public/competitions/`), under the same safeguards
 * (`COMPETITION_LOGOS`, `COMPETITION_LOGO_WITHHOLD`). Without one our own typographic emblem stays.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { championImagePath } from '../../assets/champions.ts';
import type { ChampionManifest } from '../../assets/champions.ts';
import { parseCompetitionLogoManifest } from '../../assets/competition-logos.ts';
import type { CompetitionLogoConfig, CompetitionLogoEntry } from '../../assets/competition-logos.ts';
import { parsePortraitManifest } from '../../assets/portraits.ts';
import type { PortraitConfig, PortraitEntry, PortraitFrame } from '../../assets/portraits.ts';
import { parseTeamLogoManifest } from '../../assets/team-logos.ts';
import type { TeamLogoConfig } from '../../assets/team-logos.ts';
import type { ImageConfig, ImageEntry } from '../../assets/wiki-images.ts';
import type { Db } from '../../esports/repository.ts';
import { signatureChampions } from '../../game/signature/repository.ts';
import type { Translate } from '../i18n/index.ts';
import { fill } from './format.ts';

export const DEFAULT_CHAMPIONS_DIR = new URL('../../../public/champions/', import.meta.url).pathname;
export const DEFAULT_PORTRAITS_DIR = new URL('../../../public/players/', import.meta.url).pathname;
export const DEFAULT_TEAM_LOGOS_DIR = new URL('../../../public/teams/', import.meta.url).pathname;
export const DEFAULT_COMPETITION_LOGOS_DIR = new URL('../../../public/competitions/', import.meta.url).pathname;

/**
 * ADR 0012: large card faces use the loading-screen art. Set to false to go back to the square icon everywhere
 * (for example if Riot's review asks for it); nothing else needs to change.
 */
const LOADING_SCREEN_ART = true;

/** Pixel size of a Data Dragon loading-screen image. */
export const SPLASH_SIZE = { width: 308, height: 560 } as const;

export interface CardArt {
  /** The square icon, or the player's portrait thumbnail when `portrait` is set. */
  src: string;
  alt: string;
  /** The portrait loading-screen art for large card faces; null or absent when there is none. */
  splash?: string | null;
  /** Set when `src` is the player's portrait (ADR 0013): the pixel size of that thumbnail. */
  portrait?: { width: number; height: number; frame?: PortraitFrame } | null;
}

/** Portraits that may be shown, by canonical Leaguepedia page. */
export type Portraits = ReadonlyMap<string, PortraitEntry>;

/**
 * The entries of `<dir>/manifest.json` whose file exists and whose key is not withheld. Null when switched off; empty
 * when the manifest is absent or invalid. Never throws.
 */
function loadImages(dir: string, config: ImageConfig, parse: (value: unknown) => Map<string, ImageEntry>): Map<string, ImageEntry> | null {
  if (!config.enabled) return null;
  const images = new Map<string, ImageEntry>();
  try {
    for (const [key, entry] of parse(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')))) {
      if (!config.withhold.has(key) && existsSync(join(dir, entry.file))) images.set(key, entry);
    }
  } catch {
    // No manifest: cards keep their champion art or emblem.
  }
  return images;
}

export function loadPortraits(dir: string, config: PortraitConfig): Portraits | null {
  return loadImages(dir, config, parsePortraitManifest);
}

/** A team's logo as a view draws it. */
export interface TeamLogo {
  url: string;
  width: number;
  height: number;
  /** The team name. */
  alt: string;
}

/** Team logos that may be shown, by team name (`teams.leaguepedia_name`). */
export type TeamLogos = ReadonlyMap<string, TeamLogo>;

export function loadTeamLogos(dir: string, config: TeamLogoConfig): TeamLogos | null {
  const entries = loadImages(dir, config, parseTeamLogoManifest);
  if (entries === null) return null;
  return new Map(
    [...entries].map(([name, { file, width, height }]) => [name, { url: `/teams/${file}`, width, height, alt: name }]),
  );
}

/** The logo of a team, or null (switched off, withheld, none, or no team). */
export function teamLogoOf(logos: TeamLogos | null, teamName: string | null | undefined): TeamLogo | null {
  return (teamName ? logos?.get(teamName) : undefined) ?? null;
}

/** A competition's logo as a view draws it. */
export interface CompetitionLogo {
  url: string;
  width: number;
  height: number;
  /** The competition's name. */
  alt: string;
}

/** Competition logos that may be shown, by competition slug. */
export type CompetitionLogos = ReadonlyMap<string, CompetitionLogoEntry>;

export function loadCompetitionLogos(dir: string, config: CompetitionLogoConfig): CompetitionLogos | null {
  return loadImages(dir, config, parseCompetitionLogoManifest);
}

/** The logo of a competition, or null (switched off, withheld or none). */
export function competitionLogoOf(logos: CompetitionLogos | null, competition: { slug: string; name: string }): CompetitionLogo | null {
  const entry = logos?.get(competition.slug);
  if (entry === undefined) return null;
  return { url: `/competitions/${entry.file}`, width: entry.width, height: entry.height, alt: competition.name };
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

/** Portrait art of the players that have one, by player id. */
async function loadPortraitArt(db: Db, portraits: Portraits, playerIds: readonly number[]): Promise<Map<number, CardArt>> {
  const art = new Map<number, CardArt>();
  if (portraits.size === 0 || playerIds.length === 0) return art;
  const rows = await db<{ id: number; page: string; name: string }[]>`
    select id, leaguepedia_page as page, display_name as name from players where id = any(${playerIds as number[]}::int[])`;
  for (const row of rows) {
    const entry = portraits.get(row.page);
    if (entry === undefined) continue;
    // File names are content hashes, so the URL never goes stale.
    art.set(row.id, { src: `/players/${entry.file}`, alt: row.name, splash: null, portrait: { width: entry.width, height: entry.height, ...(entry.frame ? { frame: entry.frame } : {}) } });
  }
  return art;
}

/**
 * Art per player id: the portrait when there is one (ADR 0013), else the signature champion. The champion URLs carry
 * `?v=<Data Dragon version>`: file names are stable across versions, so the version keeps the one-year immutable
 * cache safe when the art is refreshed.
 */
export async function loadCardArt(
  db: Db,
  manifest: ChampionManifest | null,
  t: Translate,
  input: { competitionSlug: string; season: number | null; playerIds: readonly number[]; portraits?: Portraits | null },
): Promise<Map<number, CardArt>> {
  const art = input.portraits ? await loadPortraitArt(db, input.portraits, input.playerIds) : new Map<number, CardArt>();
  const remaining = input.playerIds.filter((id) => !art.has(id));
  if (!manifest || input.season === null || remaining.length === 0) return art;
  const signatures = await signatureChampions(db, {
    competitionSlug: input.competitionSlug,
    season: input.season,
    playerIds: remaining,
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
