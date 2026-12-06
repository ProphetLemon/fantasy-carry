/**
 * Blind side-by-side composite for reviewers (odd/tasks/aaa-visual.md, S4): our capture and a reference image next
 * to each other, in a random order, labelled only "A" and "B".
 *
 * USAGE
 *   npm run visual:pair -- --ours <png> --theirs <png|jpg> --out <dir> --key <file> [--label "E2 lineup"]
 *                          [--theirs-crop WxH+X+Y] [--ours-crop WxH+X+Y] [--height <px>] [--seed <n>]
 *
 *   --out    where the composite goes: this is the ONLY thing a reviewer receives. Its file name is the label (or
 *            "pair") plus a random suffix: nothing in the name, the image or its metadata says which panel is which.
 *   --key    JSON recording which panel is ours; it must NOT be inside --out (refused otherwise), so a folder handed
 *            to a reviewer never contains the answer.
 *   --theirs-crop / --ours-crop   crop an image first (ImageMagick geometry: 600x800+120+40), e.g. to cut branding.
 *   --height the common panel height in px. Default: the smaller of the two (the sharper image is scaled down to the
 *            blurrier one, so resolution does not give ours away), at least 400 and at most 1800.
 *   --seed   makes the A/B choice reproducible (tests only; real runs use the OS random source).
 *
 * Both panels are scaled to the same height, separated by a neutral dark gutter, each under a big "A" or "B".
 * Needs ImageMagick (`magick`). Prints the composite's path on stdout.
 */
import { execFile } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';

const run = promisify(execFile);

const BACKGROUND = '#14171c';
const LABEL_COLOUR = '#c8ccd2';
const GUTTER = 56;
const MARGIN = 28;
const LABEL_BAND = 84;
const GEOMETRY = /^\d+x\d+\+\d+\+\d+$/;

function fail(message: string): never {
  console.error(`visual:pair: ${message}`);
  process.exit(2);
}

async function magick(...args: string[]): Promise<string> {
  try {
    return (await run('magick', args, { maxBuffer: 1 << 28 })).stdout;
  } catch (error) {
    throw new Error(`magick ${args.slice(0, 3).join(' ')} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function sizeOf(file: string): Promise<[number, number]> {
  const [width, height] = (await magick('identify', '-format', '%w %h', `${file}[0]`)).trim().split(' ').map(Number);
  return [width as number, height as number];
}

/** Flattens (no transparency), optionally crops, strips metadata: a clean PNG. */
async function prepare(input: string, crop: string | undefined, output: string): Promise<void> {
  await magick(
    `${input}[0]`,
    ...(crop ? ['-crop', crop, '+repage'] : []),
    '-background', BACKGROUND,
    '-alpha', 'remove', '-alpha', 'off',
    '-strip',
    output,
  );
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      ours: { type: 'string' },
      theirs: { type: 'string' },
      out: { type: 'string' },
      key: { type: 'string' },
      label: { type: 'string' },
      'theirs-crop': { type: 'string' },
      'ours-crop': { type: 'string' },
      height: { type: 'string' },
      seed: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log('usage: npm run visual:pair -- --ours <png> --theirs <png|jpg> --out <dir> --key <file> [--label "E2 lineup"] [--theirs-crop WxH+X+Y] [--ours-crop WxH+X+Y] [--height px]');
    return;
  }
  const { ours, theirs, out, key } = values;
  if (!ours || !theirs || !out || !key) fail('--ours, --theirs, --out and --key are required (see --help)');
  for (const [flag, value] of [['--theirs-crop', values['theirs-crop']], ['--ours-crop', values['ours-crop']]] as const) {
    if (value !== undefined && !GEOMETRY.test(value)) fail(`${flag} must look like WxH+X+Y (got "${value}")`);
  }
  const outDir = resolve(out);
  const keyFile = resolve(key);
  const inside = relative(outDir, keyFile);
  if (inside !== '' && !inside.startsWith('..') && !isAbsolute(inside)) {
    fail(`--key (${keyFile}) is inside --out (${outDir}): the reviewer would receive the answer. Put it elsewhere.`);
  }
  const forcedHeight = values.height === undefined ? null : Number(values.height);
  if (forcedHeight !== null && (!Number.isInteger(forcedHeight) || forcedHeight < 100 || forcedHeight > 6000)) fail('--height must be an integer between 100 and 6000');

  const work = mkdtempSync(join(tmpdir(), 'fc-visual-pair-'));
  try {
    const a = join(work, 'ours.png');
    const b = join(work, 'theirs.png');
    await prepare(resolve(ours), values['ours-crop'], a);
    await prepare(resolve(theirs), values['theirs-crop'], b);
    const [[, ourHeight], [, theirHeight]] = [await sizeOf(a), await sizeOf(b)] as [number, number][];
    const height = forcedHeight ?? Math.min(1800, Math.max(400, Math.min(ourHeight as number, theirHeight as number)));

    // Random assignment, written only to the key file.
    const oursFirst = values.seed === undefined ? randomInt(2) === 0 : Number(values.seed) % 2 === 0;
    const order = oursFirst ? [{ who: 'ours', file: a }, { who: 'theirs', file: b }] : [{ who: 'theirs', file: b }, { who: 'ours', file: a }];

    const panels: string[] = [];
    for (const [index, panel] of order.entries()) {
      const target = join(work, `panel-${index}.png`);
      await magick(
        panel.file,
        '-filter', 'Lanczos', '-resize', `x${height}`,
        '-background', BACKGROUND,
        '-gravity', 'north', '-splice', `0x${LABEL_BAND}`,
        '-fill', LABEL_COLOUR, '-pointsize', '56',
        '-annotate', '+0+10', index === 0 ? 'A' : 'B',
        target,
      );
      panels.push(target);
    }
    const suffix = randomBytes(3).toString('hex');
    const name = `${slug(values.label ?? '') || 'pair'}-${suffix}.png`;
    mkdirSync(outDir, { recursive: true });
    const composite = join(outDir, name);
    await magick(
      panels[0] as string,
      '(', '-size', `${GUTTER}x${height + LABEL_BAND}`, `xc:${BACKGROUND}`, ')',
      panels[1] as string,
      '-background', BACKGROUND, '-gravity', 'north', '+append',
      '-bordercolor', BACKGROUND, '-border', String(MARGIN),
      '-strip',
      composite,
    );

    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(
      keyFile,
      `${JSON.stringify(
        {
          composite,
          label: values.label ?? null,
          A: order[0]?.who,
          B: order[1]?.who,
          ours: resolve(ours),
          theirs: resolve(theirs),
          oursCrop: values['ours-crop'] ?? null,
          theirsCrop: values['theirs-crop'] ?? null,
          panelHeight: height,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
    console.error(`key written to ${keyFile}`);
    console.log(composite);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`visual:pair: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
