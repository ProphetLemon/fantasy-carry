/**
 * Visual capture harness (odd/tasks/aaa-visual.md, S6): seeds an isolated test schema with a rich, deterministic
 * fixture, runs the app in-process, and photographs every element of the registry with the local Chromium over the
 * DevTools protocol (no dependencies). The images are what designers look at and what blind reviewers judge.
 *
 * HOW TO RUN
 *   npm run visual:capture -- --out /tmp/opencode/aaa-shots/round-1
 *   npm run visual:capture -- --out <dir> --only E1,E4          # whole elements
 *   npm run visual:capture -- --out <dir> --only E1/player-gold # one shot (name prefix), or E4/reveal for a motion
 *   npm run visual:capture -- --list                            # what the registry holds
 *   --keep      keep the test schema (its name is printed; drop it with `drop schema <name> cascade`)
 *   --frames    also keep the individual frames of every motion next to its contact sheet
 *   needs: Postgres up (`npm run db:up`), `public/champions/manifest.json` (`npm run assets:champions`, downloads from
 *   Data Dragon; without it cards have no art), ImageMagick `magick`, and Chromium (env CHROME_PATH, default
 *   ~/.cache/ms-playwright/chromium-1217/chrome-linux64/chrome).
 *
 * OUTPUT
 *   <out>/<element>/<shot>@<width>.png            stills, at 390 px (DPR 3) and 1400 px (DPR 2) unless the entry says
 *   <out>/<element>/<motion>-frames@<width>.png   contact sheets of frame sequences (time offsets or pointer steps)
 *   <out>/manifest.json                           every file with size, sha1, URL, persona, warnings, fixture facts
 *   <out>/index.html                              a gallery of everything (open it in a browser)
 *   Exit code 1 when a shot failed; warnings (a selector that matched nothing, a broken image, a font that did not
 *   load, horizontal overflow, console errors) are printed and recorded but do not fail the run.
 *
 * DETERMINISM
 *   The fixture clock is fixed (`NOW` in seed.ts, served to the app and to the page's `Date`), the time zone is UTC,
 *   pack seeds and invite codes are fixed, fonts and images are awaited (`document.fonts.ready`, every `img.decode()`),
 *   the caret does not blink, finite animations are finished and endless ones are parked at the same phase before a
 *   still. Run twice: the sha1 of every still is the same unless the page itself is non-deterministic (an endless
 *   JavaScript animation, for example).
 *
 * HOW TO ADD AN ELEMENT OR A SHOT  (scripts/visual/elements.ts, declarative; nothing else to touch)
 *   1. Add a `Visit` to an element (or a new `Element` to `ELEMENTS`): url, who is signed in (`as: 'main' | 'casual' |
 *      'anon'`), optional `clock`, `lang`, `viewports`, and its `shots`.
 *   2. A shot is `{ name, clip?, nth?, pad?, viewportOnly?, actions? }`. No `clip`: the whole page. `clip` is a CSS
 *      selector or a list of fallbacks; markup changes then only need a selector adjusted. A selector that matches
 *      nothing falls back to the full page and records `clipMissing` in the manifest.
 *   3. Need a state first? `actions`: click, hover, move, scroll, focus, press, wait, eval. To clip an element no selector
 *      can name (say, the item that expires tomorrow), mark it with an `eval` action (`el.setAttribute('data-vc', 'x')`)
 *      and clip `[data-vc="x"]`.
 *      `position: fixed` elements (the mobile tab bar) are hidden in every photo except `viewportOnly` ones (set
 *      `keepFixed: true` on a shot to keep them).
 *   4. Need other data? Extend `seedWorld` in seed.ts through the project's own services (never raw rows).
 *
 * HOW TO ADD MOTION FRAMES
 *   Add a `Motion` to the element's `motions`:
 *     { name: 'reveal', url, kind: 'time', frames: [0, 150, 300, ...ms], clip: ['.reveal'] }
 *         the page's CSS/WAAPI animations are paused and sought to each offset (ms into the animation), the same
 *         instant on every run (byte-identical images). Add `before: [{ do: 'click', selector: '.pack' }]` and
 *         `engine: 'virtual'` for animations started by an action and driven by script (rAF, timers, springs): the
 *         page's clock is then stopped just before the action and advanced to each offset (CDP virtual time).
 *     { name: 'tilt', url, kind: 'pointer', target: '.card', path: [[0.5,0.5],[0.1,0.1],...], clip: ['.card'] }
 *         the pointer travels along `path` (fractions of the target box); one frame `stepMs` of virtual time after
 *         each move (the page's clock is stopped after the load). Physics driven by pointer events and rAF
 *         (springs) is captured exactly.
 *   Reviewers receive the contact sheet: a grid of frames labelled with their time or step.
 *
 * Reduced motion: any visit or motion can set `reducedMotion: true` to see the static equivalent.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { createTestDb } from '../../test/helpers/db.ts';
import { testAuthConfig } from '../../test/web/helpers.ts';
import { signIn, startApp } from '../../test/web/pages/helpers.ts';
import type { Clock } from '../../test/web/pages/helpers.ts';
import { Chrome, sleep } from './cdp.ts';
import type { Page, Rect } from './cdp.ts';
import { ELEMENTS, VIEWPORTS } from './elements.ts';
import type { Action, ElementSpec, Motion, Persona, Shot, Viewport, ViewportName, Visit } from './elements.ts';
import { NOW, NOW_ISO, seedWorld } from './seed.ts';
import type { World } from './seed.ts';
import { contactSheet, writeGallery } from './sheets.ts';
import type { Frame, GalleryEntry } from './sheets.ts';

const MAIN_NAME = 'Aria Voss';
const CASUAL_NAME = 'Milo Hart';
/** Endless animations are parked at this phase before a still, so every run shows the same frame. */
const PARK_PHASE_MS = 900;
const MAX_TEXTURE_PX = 16_000;

interface Entry extends GalleryEntry {
  viewport: ViewportName;
}

interface Run {
  chrome: Chrome;
  page: Page;
  baseUrl: string;
  world: World;
  clock: Clock;
  cookies: Record<Persona, Record<string, string>>;
  out: string;
  keepFrames: boolean;
  entries: Entry[];
  warnings: string[];
  failures: string[];
}

// --- Selection ----------------------------------------------------------------------------------------------------

type Filter = { element: string; prefix: string | null }[] | null;

function parseOnly(value: string | undefined): Filter {
  if (!value) return null;
  return value.split(',').map((token) => {
    const [element, prefix] = token.trim().split('/');
    return { element: (element ?? '').toUpperCase(), prefix: prefix ?? null };
  });
}

const wants = (filter: Filter, element: string, name: string): boolean =>
  filter === null || filter.some((f) => f.element === element.toUpperCase() && (f.prefix === null || name.startsWith(f.prefix)));

// --- Page helpers -------------------------------------------------------------------------------------------------

const urlOf = (value: string | ((world: World) => string), world: World): string => (typeof value === 'function' ? value(world) : value);

async function prepare(
  run: Run,
  page: Page,
  options: { as?: Persona; clock?: string; lang?: 'en' | 'es'; reducedMotion?: boolean; viewport: Viewport },
): Promise<void> {
  const { viewport } = options;
  await page.setViewport(viewport.width, viewport.height, viewport.dpr, viewport.mobile);
  await page.clearCookies();
  const persona = options.as ?? 'main';
  if (persona !== 'anon') await page.setCookies(run.cookies[persona], run.baseUrl);
  await page.setReducedMotion(options.reducedMotion === true);
  await page.setLanguage(options.lang === 'es' ? 'es-ES,es' : 'en-GB,en');
  await page.setClock(options.clock ?? NOW_ISO);
  run.clock.now = new Date(options.clock ?? NOW_ISO);
  page.complaints = [];
}

function withLang(path: string, lang: 'en' | 'es' | undefined): string {
  if (lang !== 'es') return path;
  return `${path}${path.includes('?') ? '&' : '?'}lang=es`;
}

/** Fonts and images ready; nothing here needs animation frames, so it also works with a stopped virtual clock. */
async function settleAssets(page: Page): Promise<{ fonts: string[]; images: string[] }> {
  return page.evaluate(async () => {
    for (const image of document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')) image.loading = 'eager';
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map(async (image) => {
        if (!image.complete) {
          await new Promise<void>((done) => {
            image.addEventListener('load', () => done(), { once: true });
            image.addEventListener('error', () => done(), { once: true });
          });
        }
        try {
          await image.decode();
        } catch {
          // Reported below as a broken image.
        }
      }),
    );
    return {
      fonts: [...document.fonts].filter((font) => font.status === 'error').map((font) => font.family),
      images: [...document.images].filter((image) => !image.complete || image.naturalWidth === 0).map((image) => image.currentSrc || image.src),
    };
  });
}

/** Finite animations and transitions are finished, endless ones parked at the same phase, then two frames settle. */
async function settleAnimations(page: Page): Promise<void> {
  await page.evaluate(async (phase: number) => {
    for (const animation of document.getAnimations()) {
      try {
        const end = animation.effect?.getComputedTiming().endTime;
        if (end === Infinity) {
          animation.pause();
          animation.currentTime = phase;
        } else {
          animation.finish();
        }
      } catch {
        // An animation that cannot be finished is left as it is.
      }
    }
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }, PARK_PHASE_MS);
}

/**
 * `position: fixed` elements (the mobile tab bar, banners) are hidden for every photo except a first screen: a
 * full-page or element photo is taken beyond the viewport, where a fixed bar would float in the middle of the image.
 * Returns what to pass to `restoreFixed`.
 */
async function hideFixed(page: Page): Promise<number> {
  return page.evaluate(() => {
    const hidden: [HTMLElement, string][] = [];
    for (const element of document.querySelectorAll<HTMLElement>('body *')) {
      if (getComputedStyle(element).position === 'fixed') {
        hidden.push([element, element.style.visibility]);
        element.style.visibility = 'hidden';
      }
    }
    (window as unknown as { __vcHidden: typeof hidden }).__vcHidden = hidden;
    return hidden.length;
  });
}

async function restoreFixed(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hidden = (window as unknown as { __vcHidden?: [HTMLElement, string][] }).__vcHidden ?? [];
    for (const [element, visibility] of hidden) element.style.visibility = visibility;
  });
}

/** Caret blink off, through the DevTools style sheet API (it is not subject to the page's CSP). */
async function muteCaret(page: Page): Promise<void> {
  try {
    const { frameTree } = await page.send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
    const { styleSheetId } = await page.send<{ styleSheetId: string }>('CSS.createStyleSheet', { frameId: frameTree.frame.id });
    await page.send('CSS.setStyleSheetText', { styleSheetId, text: '*, *::before, *::after { caret-color: transparent !important; }' });
  } catch {
    // Cosmetic only.
  }
}

interface Found {
  selector: string;
  /** Document coordinates. */
  rect: Rect;
  /** Viewport coordinates of the centre (for the pointer). */
  centre: { x: number; y: number };
  box: Rect;
}

/** The first selector that has an `nth` match with a visible box. The element is scrolled into view first. */
async function find(page: Page, selectors: string[], nth: number, scroll: boolean): Promise<Found | null> {
  return page.evaluate(
    (arg: { selectors: string[]; nth: number; scroll: boolean }) => {
      for (const selector of arg.selectors) {
        let matches: NodeListOf<Element>;
        try {
          matches = document.querySelectorAll(selector);
        } catch {
          continue;
        }
        const element = matches[arg.nth];
        if (!element) continue;
        if (arg.scroll) element.scrollIntoView({ block: 'center', inline: 'center' });
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        return {
          selector,
          rect: { x: box.left + scrollX, y: box.top + scrollY, width: box.width, height: box.height },
          centre: { x: box.left + box.width / 2, y: box.top + box.height / 2 },
          box: { x: box.left, y: box.top, width: box.width, height: box.height },
        };
      }
      return null;
    },
    { selectors, nth, scroll },
  );
}

const list = (value: string | string[] | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

async function perform(page: Page, action: Action): Promise<void> {
  switch (action.do) {
    case 'click': {
      const found = await find(page, [action.selector], action.nth ?? 0, true);
      if (!found) throw new Error(`click: nothing matches ${action.selector}`);
      await page.click(found.centre.x, found.centre.y);
      return;
    }
    case 'hover': {
      const found = await find(page, [action.selector], action.nth ?? 0, true);
      if (!found) throw new Error(`hover: nothing matches ${action.selector}`);
      const [fx, fy] = action.at ?? [0.5, 0.5];
      await page.mouseMove(found.box.x + found.box.width * fx, found.box.y + found.box.height * fy);
      return;
    }
    case 'move':
      await page.mouseMove(action.x, action.y);
      return;
    case 'scroll': {
      if (action.selector) {
        if (!(await find(page, [action.selector], action.nth ?? 0, true))) throw new Error(`scroll: nothing matches ${action.selector}`);
      } else {
        await page.evaluate((y: number) => window.scrollTo(0, y), action.y ?? 0);
      }
      return;
    }
    case 'focus': {
      const found = await find(page, [action.selector], action.nth ?? 0, true);
      if (!found) throw new Error(`focus: nothing matches ${action.selector}`);
      await page.evaluate((arg: { selector: string; nth: number }) => (document.querySelectorAll<HTMLElement>(arg.selector)[arg.nth] as HTMLElement).focus(), {
        selector: action.selector,
        nth: action.nth ?? 0,
      });
      return;
    }
    case 'press':
      await page.press(action.key);
      return;
    case 'wait':
      await sleep(action.ms);
      return;
    case 'eval':
      await page.evaluate(async (script: string) => {
        await (0, eval)(script);
      }, action.script);
      return;
  }
}

async function runActions(page: Page, actions: Action[] | undefined): Promise<void> {
  for (const action of actions ?? []) await perform(page, action);
}

interface PageFacts {
  width: number;
  height: number;
  scrollWidth: number;
  scrollHeight: number;
}

const facts = (page: Page): Promise<PageFacts> =>
  page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
  }));

/** The clip of a shot or frame: the element's box with padding, the viewport, or the whole page (capped). */
async function clipFor(
  page: Page,
  viewport: Viewport,
  spec: { clip?: string | string[]; nth?: number; pad?: number; viewportOnly?: boolean },
): Promise<{ rect: Rect; missing: boolean }> {
  const page_ = await facts(page);
  const maxHeight = Math.floor(MAX_TEXTURE_PX / viewport.dpr);
  const selectors = list(spec.clip);
  if (selectors.length > 0) {
    const found = await find(page, selectors, spec.nth ?? 0, false);
    if (found) {
      const pad = spec.pad ?? 12;
      const x = Math.max(0, found.rect.x - pad);
      const y = Math.max(0, found.rect.y - pad);
      const width = Math.min(Math.max(page_.scrollWidth, page_.width) - x, found.rect.width + pad * 2);
      return { rect: { x, y, width, height: Math.min(maxHeight, found.rect.height + pad * 2, page_.scrollHeight - y) }, missing: false };
    }
  }
  const height = spec.viewportOnly ? page_.height : Math.min(page_.scrollHeight, maxHeight);
  return { rect: { x: 0, y: 0, width: Math.max(page_.width, 1), height }, missing: selectors.length > 0 };
}

const pngSize = (bytes: Buffer): [number, number] => [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
const sha1 = (bytes: Buffer): string => createHash('sha1').update(bytes).digest('hex');

function record(run: Run, element: ElementSpec, entry: Omit<Entry, 'element'>): void {
  run.entries.push({ ...entry, element: element.id });
  const notes = entry.notes.length > 0 ? `  ! ${entry.notes.join('; ')}` : entry.info.length > 0 ? `  (${entry.info.join(', ')})` : '';
  console.log(`  ${element.id}/${entry.name}@${entry.width}  ${entry.pixels[0]}x${entry.pixels[1]}  ${Math.round(entry.bytes / 1024)} KB${notes}`);
  for (const note of entry.notes) run.warnings.push(`${element.id}/${entry.name}@${entry.width}: ${note}`);
}

/** Console errors and failed requests the page produced since the last call (the favicon is never there). */
function complaintsOf(page: Page): string[] {
  const seen = page.complaints.filter((c) => !/favicon/i.test(c.text)).map((c) => `${c.kind}: ${c.text}`);
  page.complaints = [];
  return [...new Set(seen)];
}

// --- Stills -------------------------------------------------------------------------------------------------------

async function runVisit(run: Run, element: ElementSpec, visit: Visit, filter: Filter): Promise<void> {
  const shots = visit.shots.filter((shot) => wants(filter, element.id, shot.name));
  if (shots.length === 0) return;
  const path = withLang(urlOf(visit.url, run.world), visit.lang);
  const persona = visit.as ?? 'main';
  for (const name of visit.viewports ?? (['mobile', 'desktop'] as ViewportName[])) {
    const viewport = VIEWPORTS[name];
    const wanted = shots.filter((shot) => (shot.viewports ?? [name]).includes(name));
    if (wanted.length === 0) continue;
    const label = `${element.id} ${path} as ${persona} @${viewport.width}`;
    try {
      await prepare(run, run.page, { ...visit, viewport });
      await run.page.goto(`${run.baseUrl}${path}`);
      await muteCaret(run.page);
      const assets = await settleAssets(run.page);
      await settleAnimations(run.page);
      await runActions(run.page, visit.actions);
      const pageNotes = [
        ...assets.fonts.map((family) => `font failed to load: ${family}`),
        ...assets.images.map((src) => `image not decoded: ${src}`),
        ...complaintsOf(run.page),
      ];
      const overflow = await facts(run.page);
      if (overflow.scrollWidth > overflow.width + 1) pageNotes.push(`horizontal overflow: content ${overflow.scrollWidth}px wide in a ${overflow.width}px viewport`);
      for (const shot of wanted) await takeShot(run, element, shot, viewport, path, persona, pageNotes);
    } catch (error) {
      const message = `${label}: ${error instanceof Error ? error.message : String(error)}`;
      run.failures.push(message);
      console.error(`  FAILED ${message}`);
    }
  }
}

async function takeShot(run: Run, element: ElementSpec, shot: Shot, viewport: Viewport, path: string, persona: Persona, pageNotes: string[]): Promise<void> {
  const { page } = run;
  try {
    if (shot.actions?.length) {
      await runActions(page, shot.actions);
      await settleAssets(page);
      await settleAnimations(page);
    }
    const { rect, missing } = await clipFor(page, viewport, shot);
    const hide = shot.viewportOnly !== true && shot.keepFixed !== true;
    if (hide) await hideFixed(page);
    const bytes = await page.screenshot(rect);
    if (hide) await restoreFixed(page);
    const dir = join(run.out, element.id);
    mkdirSync(dir, { recursive: true });
    const file = `${shot.name}@${viewport.width}.png`;
    writeFileSync(join(dir, file), bytes);
    const notes = [...pageNotes, ...(missing ? [`clipMissing: no match for ${list(shot.clip).join(' | ')}; photographed the whole page`] : [])];
    record(run, element, {
      name: shot.name,
      kind: 'shot',
      file: `${element.id}/${file}`,
      width: viewport.width,
      viewport: viewport.name,
      pixels: pngSize(bytes),
      bytes: bytes.length,
      sha1: sha1(bytes),
      url: path,
      persona,
      notes,
      info: [],
    });
  } catch (error) {
    const message = `${element.id}/${shot.name}@${viewport.width}: ${error instanceof Error ? error.message : String(error)}`;
    run.failures.push(message);
    console.error(`  FAILED ${message}`);
  }
}

// --- Motion -------------------------------------------------------------------------------------------------------

/**
 * Frames at time offsets. Engine 'seek' (default): every CSS/WAAPI animation of the page is paused and set to the
 * offset (`animation.currentTime`), so each frame shows "N ms into the animations" exactly, on every run. Engine
 * 'virtual': the page's clock is stopped right before `before` runs (a click that starts a script-driven animation,
 * say) and advanced to each offset, so timers, rAF loops and transitions started by that action show the same
 * instant on every run; it does not rewind what happened during the load.
 */
async function framesByTime(run: Run, motion: Motion, viewport: Viewport, path: string, dir: string): Promise<{ frames: Frame[]; engine: string; size: Rect }> {
  const engine = motion.engine ?? 'seek';
  const offsets = motion.frames ?? [0, 200, 400, 800];
  const page = await run.chrome.newPage();
  try {
    await prepare(run, page, { ...motion, viewport });
    await page.goto(`${run.baseUrl}${path}`);
    await muteCaret(page);
    await settleAssets(page);
    if (engine === 'virtual') await page.setVirtualTime(true);
    await runActions(page, motion.before);
    if (motion.clip) await hideFixed(page);
    const frames: Frame[] = [];
    // One clip for every frame (taken at the first one), so the frames of a sheet line up.
    let size: Rect | null = null;
    let elapsed = 0;
    for (const [index, offset] of offsets.entries()) {
      if (engine === 'virtual') {
        await page.advance(offset - elapsed);
        elapsed = Math.max(offset, elapsed);
      } else {
        await page.evaluate(async (ms: number) => {
          for (const animation of document.getAnimations()) {
            animation.pause();
            animation.currentTime = ms;
          }
          // Two frames: the photo must not race the style update the seek caused.
          await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
        }, offset);
      }
      size ??= (await clipFor(page, viewport, { ...motion, viewportOnly: true })).rect;
      const bytes = engine === 'virtual' ? await page.screenshotStepping(size) : await page.screenshot(size);
      const file = join(dir, `${String(index).padStart(2, '0')}.png`);
      writeFileSync(file, bytes);
      frames.push({ file, label: `${offset} ms` });
    }
    return { frames, engine, size: size as Rect };
  } finally {
    await page.close();
  }
}

/** Frames of a pointer travelling along `path`, each a fixed virtual time after the move. */
async function framesByPointer(run: Run, motion: Motion, viewport: Viewport, path: string, dir: string): Promise<{ frames: Frame[]; engine: string; size: Rect }> {
  const page = await run.chrome.newPage();
  try {
    await prepare(run, page, { ...motion, viewport });
    await page.goto(`${run.baseUrl}${path}`);
    await muteCaret(page);
    await settleAssets(page);
    await settleAnimations(page);
    await runActions(page, motion.before);
    const target = await find(page, list(motion.target), motion.nth ?? 0, true);
    if (!target) throw new Error(`pointer motion: nothing matches ${list(motion.target).join(' | ')}`);
    // The clip is taken at rest: the element's box moves with its own transform while it tilts.
    const clip = (await clipFor(page, viewport, { clip: motion.clip, pad: motion.pad })).rect;
    if (motion.clip) await hideFixed(page);
    await page.setVirtualTime(true);
    const stepMs = motion.stepMs ?? 220;
    const steps: { label: string; x: number; y: number }[] = [
      { label: 'rest', x: 2, y: 2 },
      ...(motion.path ?? []).map(([fx, fy], index) => ({
        label: `step ${index + 1}`,
        x: target.box.x + target.box.width * fx,
        y: target.box.y + target.box.height * fy,
      })),
    ];
    const frames: Frame[] = [];
    for (const [index, step] of steps.entries()) {
      await page.mouseMove(step.x, step.y);
      await page.advance(index === 0 ? 60 : stepMs);
      const bytes = await page.screenshotStepping(clip);
      const file = join(dir, `${String(index).padStart(2, '0')}.png`);
      writeFileSync(file, bytes);
      frames.push({ file, label: step.label });
    }
    return { frames, engine: 'virtual', size: clip };
  } finally {
    await page.close();
  }
}

async function runMotion(run: Run, element: ElementSpec, motion: Motion, filter: Filter): Promise<void> {
  if (!wants(filter, element.id, motion.name)) return;
  const path = withLang(urlOf(motion.url, run.world), motion.lang);
  for (const name of motion.viewports ?? (['mobile', 'desktop'] as ViewportName[])) {
    const viewport = VIEWPORTS[name];
    // Frames of one sheet live in a scratch directory that is removed whatever happens.
    const scratch = mkdtempSync(join(tmpdir(), 'fc-visual-frames-'));
    try {
      const result = motion.kind === 'time' ? await framesByTime(run, motion, viewport, path, scratch) : await framesByPointer(run, motion, viewport, path, scratch);
      const dir = join(run.out, element.id);
      mkdirSync(dir, { recursive: true });
      const file = `${motion.name}-frames@${viewport.width}.png`;
      const target = join(dir, file);
      await contactSheet(result.frames, target, result.size);
      const bytes = readFileSync(target);
      if (run.keepFrames) {
        const keep = join(dir, `${motion.name}-frames@${viewport.width}`);
        mkdirSync(keep, { recursive: true });
        for (const frame of result.frames) writeFileSync(join(keep, `${frame.file.split('/').pop()}`), readFileSync(frame.file));
      }
      record(run, element, {
        name: `${motion.name}-frames`,
        kind: 'frames',
        file: `${element.id}/${file}`,
        width: viewport.width,
        viewport: name,
        pixels: pngSize(bytes),
        bytes: bytes.length,
        sha1: sha1(bytes),
        url: path,
        persona: motion.as ?? 'main',
        notes: [],
        info: [`engine: ${result.engine}`, `${result.frames.length} frames`],
      });
    } catch (error) {
      const message = `${element.id}/${motion.name}@${viewport.width}: ${error instanceof Error ? error.message : String(error)}`;
      run.failures.push(message);
      console.error(`  FAILED ${message}`);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}

// --- Main ---------------------------------------------------------------------------------------------------------

function describeRegistry(): void {
  // URLs that need fixture ids (a pack, a league) cannot be resolved without a seeded world.
  const show = (url: string | ((world: World) => string)): string => {
    try {
      return urlOf(url, { weeks: [], leagues: {}, packs: {}, tierUpPlayerId: '<id>' } as unknown as World);
    } catch {
      return '(depends on the fixture)';
    }
  };
  for (const element of ELEMENTS) {
    console.log(`${element.id}  ${element.title}`);
    for (const visit of element.visits) {
      console.log(`  visit ${show(visit.url)}${visit.as ? ` as ${visit.as}` : ''}${visit.clock ? ` @${visit.clock}` : ''}: ${visit.shots.map((s) => s.name).join(', ')}`);
    }
    for (const motion of element.motions) console.log(`  motion ${motion.name} (${motion.kind}${motion.engine ? `, ${motion.engine}` : ''}) ${show(motion.url)}`);
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      only: { type: 'string' },
      keep: { type: 'boolean', default: false },
      frames: { type: 'boolean', default: false },
      list: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help || (!values.out && !values.list)) {
    console.log('usage: npm run visual:capture -- --out <dir> [--only E1,E3/shot-prefix] [--keep] [--frames] | --list');
    return values.help ? 0 : 2;
  }
  if (values.list) {
    describeRegistry();
    return 0;
  }
  const out = resolve(values.out as string);
  const filter = parseOnly(values.only);
  if (filter) {
    const unknown = filter.filter((f) => !ELEMENTS.some((element) => element.id === f.element));
    if (unknown.length > 0) {
      console.error(`unknown element(s): ${unknown.map((f) => f.element).join(', ')} (known: ${ELEMENTS.map((e) => e.id).join(', ')})`);
      return 2;
    }
  }
  mkdirSync(out, { recursive: true });

  const cleanups: (() => Promise<void>)[] = [];
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    for (const fn of cleanups.reverse()) await fn().catch((error) => console.error(`cleanup: ${error instanceof Error ? error.message : String(error)}`));
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void cleanup().finally(() => process.exit(130)));
  }

  try {
    console.log('seeding an isolated schema...');
    const db = await createTestDb({ migrate: true });
    if (values.keep) console.log(`  schema kept: ${db.schema} (drop it with: drop schema ${db.schema} cascade)`);
    else cleanups.push(db.cleanup);
    if (values.keep) cleanups.push(async () => void (await db.sql.end({ timeout: 1 })));

    const clock: Clock = { now: NOW };
    const app: FastifyInstance = await startApp(db.sql, clock);
    cleanups.push(async () => void (await app.close()));
    const main = await signIn(app, MAIN_NAME);
    const casual = await signIn(app, CASUAL_NAME);
    const seedStart = Date.now();
    const world = await seedWorld(db.sql, {
      main: { name: MAIN_NAME },
      casual: { name: CASUAL_NAME },
      identityHashSecret: testAuthConfig().identityHashSecret,
      log: (message) => console.log(`  ${message.length > 160 ? `${message.slice(0, 157)}...` : message}`),
    });
    console.log(`  seeded in ${((Date.now() - seedStart) / 1000).toFixed(1)} s`);

    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (address === null || typeof address === 'string') throw new Error('The app has no TCP address');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const chrome = await Chrome.launch();
    cleanups.push(() => chrome.close());
    const page = await chrome.newPage();
    const run: Run = {
      chrome,
      page,
      baseUrl,
      world,
      clock,
      cookies: { main: Object.fromEntries(main.cookies), casual: Object.fromEntries(casual.cookies), anon: {} },
      out,
      keepFrames: values.frames === true,
      entries: [],
      warnings: [],
      failures: [],
    };

    // Visits at the fixture's clock first; visits that time-travel last, earliest first (a locked week stays locked).
    const queue = ELEMENTS.flatMap((element) => element.visits.map((visit) => ({ element, visit }))).sort(
      (a, b) => Number(a.visit.clock !== undefined) - Number(b.visit.clock !== undefined) || Date.parse(a.visit.clock ?? NOW_ISO) - Date.parse(b.visit.clock ?? NOW_ISO),
    );
    console.log(`capturing to ${out}`);
    for (const { element, visit } of queue) await runVisit(run, element, visit, filter);
    // Motions open their own tab each; the visits tab is closed first so only one tab is ever in front.
    await run.page.close();
    for (const element of ELEMENTS) for (const motion of element.motions) await runMotion(run, element, motion, filter);

    // Entries in registry order for the manifest and the gallery.
    const order = (entry: Entry) => ELEMENTS.findIndex((element) => element.id === entry.element);
    run.entries.sort((a, b) => order(a) - order(b));
    const manifest = {
      tool: 'scripts/visual/capture.ts',
      generatedAt: new Date().toISOString(),
      fixtureClock: NOW_ISO,
      viewports: VIEWPORTS,
      fixture: world.summary,
      counts: Object.fromEntries(ELEMENTS.map((element) => [element.id, run.entries.filter((entry) => entry.element === element.id).length])),
      entries: run.entries,
      warnings: run.warnings,
      failures: run.failures,
    };
    writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    writeGallery(out, run.entries, Object.fromEntries(ELEMENTS.map((element) => [element.id, element.title])), run.warnings, { clock: NOW_ISO });
    console.log(`done: ${run.entries.length} images, ${run.warnings.length} warning(s), ${run.failures.length} failure(s)`);
    console.log(`  gallery: ${join(out, 'index.html')}`);
    return run.failures.length > 0 ? 1 : 0;
  } finally {
    await cleanup();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? (error.stack ?? error.message) : error);
    process.exit(1);
  },
);
