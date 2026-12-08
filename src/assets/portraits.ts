// Player portraits (ADR 0013): which wiki file is a player's portrait and the names of the shared pieces
// (`wiki-images.ts`: kill switch, withhold list, manifest and download). See the ADR for the safeguards.
import { execFile } from 'node:child_process';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { cargoString } from '../leaguepedia/client.ts';
import type { LeaguepediaImageClient } from '../leaguepedia/client.ts';
import { downloadWikiImages, imageConfig, isSafeImageFile, parseImageEntries } from './wiki-images.ts';
import type { DownloadImagesResult, ImageConfig, ImageDownloadSettings, ImageEntry } from './wiki-images.ts';

/** Width of the thumbnails, in pixels: the large card face at twice the density is about this wide. */
export const PORTRAIT_WIDTH = 400;

const PAGES_PER_QUERY = 25;

/**
 * Where the face sits in a portrait, so every card can show it at one eye line and one head size. Measured at build
 * from the picture's alpha (the portraits are cut-outs): `eye` is the eye line and `top` the top of the head (0 when
 * the head is cut by the top edge), as fractions of the height; `head` is the width of the head and `cx` the middle of
 * the head (absent in a manifest written before it was measured), as fractions of the width.
 */
export interface PortraitFrame {
  eye: number;
  head: number;
  top: number;
  cx?: number;
}

export type PortraitEntry = ImageEntry & { frame?: PortraitFrame };
export type PortraitConfig = ImageConfig;
export interface DownloadPortraitsResult extends DownloadImagesResult {
  /** Portraits of the manifest whose face could be measured. */
  framed: number;
}

/** Side of the square alpha mask a portrait is measured on. */
export const FRAME_MASK_SIZE = 64;

/** Reads a picture's alpha as a `size`×`size` mask (one byte per pixel, row by row), or null when it cannot. */
export type ReadAlpha = (file: string, size: number) => Promise<Uint8Array | null>;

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
  const entries: Map<string, PortraitEntry> = parseImageEntries(value, 'players');
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)['players'] : null;
  for (const [page, entry] of entries) {
    const frame = parseFrame((raw as Record<string, Record<string, unknown>>)[page]?.['frame']);
    if (frame) entries.set(page, { ...entry, frame });
  }
  return entries;
}

function parseFrame(value: unknown): PortraitFrame | null {
  if (typeof value !== 'object' || value === null) return null;
  const { eye, head, top, cx } = value as Record<string, unknown>;
  const fraction = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
  if (!fraction(eye) || !fraction(head) || !fraction(top)) return null;
  return fraction(cx) ? { eye, head, top, cx } : { eye, head, top };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The face of a bust, from its alpha mask (`size`×`size`, stretched from a `width`×`height` picture): the head is the
 * subject from its top row down to the neck (the narrowest row before the shoulders spread), the chin is at the neck,
 * the eyes are 0.42 head widths above the chin, and the middle of the head is the mean middle of its rows. Null when there is no bust to measure (nothing opaque, an opaque
 * rectangle, a head too small or too large).
 */
export function framePortrait(mask: Uint8Array, size: number, width: number, height: number): PortraitFrame | null {
  if (mask.length !== size * size) return null;
  const widths: number[] = [];
  const middles: number[] = [];
  for (let y = 0; y < size; y += 1) {
    let left = -1;
    let right = -1;
    for (let x = 0; x < size; x += 1) {
      if ((mask[y * size + x] ?? 0) < 128) continue;
      if (left < 0) left = x;
      right = x;
    }
    widths.push(left >= 0 && right > left ? right - left + 1 : 0);
    middles.push(left >= 0 && right > left ? (left + right + 1) / 2 : 0);
  }
  const top = widths.findIndex((w) => w > 0);
  if (top < 0 || top > size * 0.45) return null;
  const head = widths.slice(top + 3, top + 10).sort((a, b) => a - b);
  const base = head[Math.floor(head.length / 2)] ?? 0;
  let shoulders = widths.findIndex((w, y) => y >= top + 6 && w > base * 1.6);
  if (shoulders < 0) shoulders = size;
  let neck = -1;
  for (let y = top + 8; y < shoulders; y += 1) if (neck < 0 || (widths[y] ?? 0) < (widths[neck] ?? 0)) neck = y;
  if (neck < 0 || shoulders - (top + 8) < 2) return null;
  const headWidth = Math.max(...widths.slice(top, neck));
  if (headWidth < size * 0.12 || headWidth > size * 0.8) return null;
  const headPx = (headWidth / size) * width;
  const chin = ((neck + 0.5) / size) * height;
  const eye = (chin - 0.42 * headPx) / height;
  if (eye <= 0 || eye >= 1) return null;
  const headRows = middles.slice(top, neck);
  const cx = headRows.reduce((sum, middle) => sum + middle, 0) / headRows.length / size;
  return { eye: round3(eye), head: round3(headPx / width), top: round3(top / size), cx: round3(cx) };
}

/** The alpha of a picture through ImageMagick 7 (`magick`), when the build machine has it; null otherwise. */
export const readAlphaWithMagick: ReadAlpha = (file, size) =>
  new Promise((resolve) => {
    execFile(
      'magick',
      [file, '-alpha', 'extract', '-resize', `${size}x${size}!`, '-depth', '8', 'gray:-'],
      { encoding: 'buffer', timeout: 10_000, maxBuffer: size * size * 2 },
      (error, stdout) => resolve(error || stdout.length !== size * size ? null : new Uint8Array(stdout)),
    );
  });

/** Adds the frame of every portrait of the manifest in `outDir` that can be measured; returns how many were framed. */
async function frameManifest(outDir: string, readAlpha: ReadAlpha): Promise<number> {
  const path = join(outDir, 'manifest.json');
  let manifest: { players?: Record<string, Record<string, unknown>> };
  try {
    manifest = JSON.parse(await readFile(path, 'utf8')) as typeof manifest;
  } catch {
    return 0;
  }
  let framed = 0;
  for (const [page, entry] of parsePortraitManifest(manifest)) {
    const mask = await readAlpha(join(outDir, entry.file), FRAME_MASK_SIZE).catch(() => null);
    const raw = manifest.players?.[page];
    if (!raw) continue;
    // Nothing could be read (no ImageMagick on this machine): an earlier measurement of the same file stays.
    if (mask === null) {
      if (entry.frame) framed += 1;
      continue;
    }
    const frame = framePortrait(mask, FRAME_MASK_SIZE, entry.width, entry.height);
    delete raw['frame'];
    if (frame) {
      raw['frame'] = frame;
      framed += 1;
    }
  }
  const temp = `${path}.${process.pid}.frame.tmp`;
  await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(temp, path);
  return framed;
}

export interface DownloadPortraitsOptions extends ImageDownloadSettings {
  /** Canonical Leaguepedia pages of the players that need a card (`players.leaguepedia_page`). */
  pages: readonly string[];
  client: Pick<LeaguepediaImageClient, 'cargoQuery' | 'imageThumbnails'>;
  /** Reads a portrait's alpha to measure its face (`readAlphaWithMagick` at build); without it nothing is framed. */
  readAlpha?: ReadAlpha;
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

/**
 * Downloads the current portrait of every page (see `downloadWikiImages` for the rules), then measures the face of
 * every portrait of the manifest with `readAlpha`. Withheld pages and a switched-off build have no portrait to measure.
 */
export async function downloadPortraits({ pages, readAlpha, ...options }: DownloadPortraitsOptions): Promise<DownloadPortraitsResult> {
  const result = await downloadWikiImages({
    ...options,
    keys: pages,
    sources: (keys) => playerImages(options.client, keys),
    width: PORTRAIT_WIDTH,
    property: 'players',
    disabledMessage: 'Player portraits are switched off (PLAYER_PORTRAITS): nothing downloaded.',
  });
  const framed = readAlpha && options.config.enabled && result.ready > 0 ? await frameManifest(options.outDir, readAlpha) : 0;
  return { ...result, framed };
}
