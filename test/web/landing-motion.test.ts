// The landing must stay smooth on a modest machine. Measured 2026-12-08 with a 6x-throttled CPU at 1400x900, idle:
// four endless animations (a background-position drift of the haze and the dust, the button's sheen, an inherited
// custom property sweeping the gold card) held 20 fps; moved to transforms, the drift still made the compositor redraw
// the whole blended, masked and blurred stage on every frame (16 fps); with nothing moving, 60 fps. So the landing
// opens with its motion (the deal, one sweep of the foil, three passes of the sheen) and then holds still.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';

const COMPOSITED = new Set(['transform', 'translate', 'rotate', 'scale', 'opacity']);

/** Every @keyframes block of a stylesheet: its name and the properties its frames set. */
function keyframes(css: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const match of css.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
    let depth = 1;
    let index = match.index + match[0].length;
    while (depth > 0 && index < css.length) {
      if (css[index] === '{') depth++;
      if (css[index] === '}') depth--;
      index++;
    }
    const body = css.slice(match.index + match[0].length, index - 1);
    found.set(match[1]!, new Set([...body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]!)));
  }
  return found;
}

describe('landing motion', () => {
  test('the landing holds still once it has opened: no endless animation', async () => {
    const css = await readFile(new URL('../../public/css/pages.css', import.meta.url), 'utf8');
    const endless = [...css.matchAll(/animation\s*:\s*([^;]+);/g)].map((m) => m[1]!).filter((value) => /\binfinite\b/.test(value));
    assert.deepEqual(endless, []);
  });

  test('no endless animation anywhere repaints or restyles: only transform, translate, rotate, scale or opacity', async () => {
    // Measured 2026-12-08 at a 6x-throttled CPU: an opened pack's endless background-position motes and sweep cost
    // 1877 ms of work every 4 s (38 fps), the featured league's endless rim 14 fps; paused, 60 fps on both.
    const { readdir } = await import('node:fs/promises');
    const dir = new URL('../../public/css/', import.meta.url);
    const offenders: string[] = [];
    for (const file of (await readdir(dir)).filter((name) => name.endsWith('.css'))) {
      const css = await readFile(new URL(file, dir), 'utf8');
      const frames = keyframes(css);
      for (const [, value] of css.matchAll(/animation\s*:\s*([^;]+);/g)) {
        // One animation per comma outside parentheses (a cubic-bezier() has commas of its own).
        for (const part of value!.split(/,(?![^(]*\))/).filter((one) => /\binfinite\b/.test(one))) {
          for (const name of part.split(/\s+/).filter((word) => frames.has(word))) {
            const painted = [...frames.get(name)!].filter((property) => !COMPOSITED.has(property));
            if (painted.length > 0) offenders.push(`${file}: ${name} (${painted.join(', ')})`);
          }
        }
      }
    }
    assert.deepEqual([...new Set(offenders)], []);
  });

  test("the gold card's sweep of light is not tied to the motion state: letting the card go never runs it again", async () => {
    // Bound to `.card:not(.is-live)`, the sweep was dealt again each time the card was let go: 2.9 s of restyling the
    // whole gold card under its two drop shadows after every tap (measured 2026-12-08 on a 4x-throttled phone).
    const css = (await readFile(new URL('../../public/css/pages.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...css.matchAll(/([^{}]+)\{[^}]*animation:\s*fan-foil\b[^}]*\}/g)].map((m) => m[1]!.trim());
    assert.ok(selectors.length > 0, 'the gold card still sweeps once');
    for (const selector of selectors) assert.doesNotMatch(selector, /is-live/, selector);
  });

  test("the button's sheen moves only what the compositor moves, and runs a bounded number of times", async () => {
    const css = await readFile(new URL('../../public/css/pages.css', import.meta.url), 'utf8');
    const painted = [...(keyframes(css).get('play-sheen') ?? assert.fail('no play-sheen'))].filter((property) => !COMPOSITED.has(property));
    assert.deepEqual(painted, []);
    assert.match(css, /animation:\s*play-sheen\s+[\d.]+s\s+[\w-]+\s+\d+\b/);
  });
});
