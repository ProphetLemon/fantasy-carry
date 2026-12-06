/** Contact sheets (ImageMagick `montage`) and the HTML gallery of a capture run. Dev tooling only. */
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface Frame {
  file: string;
  label: string;
}

/**
 * Lays `frames` out in a grid with a small caption each (`montage`). Cells keep each frame's aspect ratio; tall
 * mobile frames get narrow cells. Falls back to no captions when ImageMagick has no usable font.
 */
export async function contactSheet(frames: Frame[], out: string, frameSize: { width: number; height: number }): Promise<void> {
  const columns = Math.min(frames.length, frameSize.width > frameSize.height * 1.2 ? 3 : 6);
  const cellWidth = Math.round(3600 / columns);
  const cellHeight = Math.min(Math.round(cellWidth * 1.7), Math.round(cellWidth * (frameSize.height / frameSize.width)) + 4);
  const base = [
    'montage',
    '-background', '#0b0f16',
    '-fill', '#c8d1dc',
    '-pointsize', '26',
    '-tile', `${columns}x`,
    '-geometry', `${cellWidth}x${cellHeight}+10+10`,
  ];
  const labelled = frames.flatMap((frame) => ['-label', frame.label, frame.file]);
  try {
    await run('magick', [...base, ...labelled, out]);
  } catch {
    await run('magick', [...base, ...frames.map((frame) => frame.file), out]);
  }
}

export interface GalleryEntry {
  element: string;
  name: string;
  kind: 'shot' | 'frames';
  file: string;
  width: number;
  pixels: [number, number];
  bytes: number;
  sha1: string;
  url: string;
  persona: string;
  /** Things to look at (broken images, a selector that matched nothing, console errors...). */
  notes: string[];
  /** Plain facts (engine used, frame count). */
  info: string[];
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

/** `index.html`: every image of the run grouped by element, with its notes. No script, relative links. */
export function writeGallery(
  out: string,
  entries: GalleryEntry[],
  titles: Record<string, string>,
  warnings: string[],
  meta: { clock: string },
): void {
  const byElement = Map.groupBy(entries, (entry) => entry.element);
  const sections = [...byElement].map(([element, list]) => {
    const figures = list
      .map(
        (entry) => `      <figure${entry.notes.length > 0 ? ' class="warn"' : ''}>
        <a href="${escapeHtml(entry.file)}"><img loading="lazy" src="${escapeHtml(entry.file)}" alt="${escapeHtml(`${element} ${entry.name} @${entry.width}`)}"></a>
        <figcaption><b>${escapeHtml(entry.name)}</b> <span>@${entry.width}${entry.kind === 'frames' ? ' · frames' : ''}</span><small>${entry.pixels[0]}×${entry.pixels[1]} · ${Math.round(entry.bytes / 1024)} KB · ${escapeHtml(entry.sha1.slice(0, 10))}</small>${entry.info.map((line) => `<small>${escapeHtml(line)}</small>`).join('')}${entry.notes.map((note) => `<em>${escapeHtml(note)}</em>`).join('')}</figcaption>
      </figure>`,
      )
      .join('\n');
    return `    <section>\n      <h2>${escapeHtml(element)} <small>${escapeHtml(titles[element] ?? '')}</small></h2>\n      <div class="grid">\n${figures}\n      </div>\n    </section>`;
  });
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Visual capture</title>
<style>
  body { margin: 0; padding: 24px; background: #0b0f16; color: #c8d1dc; font: 14px/1.4 system-ui, sans-serif; }
  h1 { margin: 0 0 4px; } h2 { margin: 32px 0 12px; border-bottom: 1px solid #243042; padding-bottom: 6px; } h2 small { color: #7d8a9c; font-weight: 400; }
  .grid { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; }
  figure { margin: 0; max-width: 460px; background: #131a26; padding: 8px; border-radius: 8px; }
  figure.warn { outline: 2px solid #c9822b; }
  img { display: block; max-width: 100%; max-height: 520px; margin: 0 auto; background: #000; }
  figcaption { margin-top: 6px; } figcaption span, figcaption small { color: #7d8a9c; margin-left: 8px; } figcaption em { display: block; color: #e0a458; font-style: normal; }
  .warnings { background: #2a1d0c; padding: 8px 16px; border-radius: 8px; } a { color: #8ab4f8; }
</style></head><body>
  <h1>Visual capture</h1>
  <p>Fixture clock ${escapeHtml(meta.clock)} · ${entries.length} images · <a href="manifest.json">manifest.json</a></p>
${warnings.length > 0 ? `  <div class="warnings"><b>${warnings.length} warning(s)</b><ul>${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div>\n` : ''}${sections.join('\n')}
</body></html>
`;
  writeFileSync(join(out, 'index.html'), html);
}
