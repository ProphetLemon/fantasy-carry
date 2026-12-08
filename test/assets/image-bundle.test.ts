// The image bundle (ADR 0013-0015 amendment): the build restores the last good player photos, team logos and
// competition logos from a private repository before the Leaguepedia steps, honouring kill switches and withhold lists.
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { restoreImageBundle } from '../../src/assets/image-bundle.ts';

const REPO = 'ProphetLemon/fantasy-carry-images';
const TOKEN = 'secret-token-123';
const file = (letter: string) => `${letter.repeat(16)}.png`;
const exists = (path: string) => access(path).then(() => true, () => false);

let root: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'image-bundle-'));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});

/** What GitHub's tarball unpacks to: one top folder named after the repository and commit. */
async function writeBundle(into: string): Promise<void> {
  const top = join(into, 'ProphetLemon-fantasy-carry-images-abc1234');
  const kinds: [string, string, Record<string, unknown>][] = [
    [
      'players',
      'players',
      {
        Caps: { file: file('a'), width: 400, height: 500, source: 'Caps 2026.png', frame: { eye: 0.31, head: 0.3, top: 0.09, cx: 0.5 } },
        Upset: { file: file('b'), width: 400, height: 500, source: 'Upset.png' },
        Evil: { file: '../../escape.png', width: 400, height: 500, source: 'Evil.png' },
      },
    ],
    ['teams', 'teams', { 'G2 Esports': { file: file('d'), width: 256, height: 256, source: 'G2 Esportslogo square.png' } }],
    ['competitions', 'competitions', { lec: { file: file('e'), width: 384, height: 120, source: 'LEC 2023.png' } }],
  ];
  for (const [folder, property, entries] of kinds) {
    await mkdir(join(top, folder), { recursive: true });
    await writeFile(join(top, folder, 'manifest.json'), JSON.stringify({ generatedAt: '2026-12-08T12:00:00.000Z', width: 400, [property]: entries }));
    for (const entry of Object.values(entries) as { file: string }[]) {
      if (!entry.file.includes('/')) await writeFile(join(top, folder, entry.file), `bytes of ${entry.file}`);
    }
  }
  await writeFile(join(top, 'players', file('c')), 'a picture no entry names');
}

function fakeGitHub(status = 200) {
  const calls: { url: string; headers: Headers }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) });
    return new Response(status === 200 ? new Uint8Array([31, 139, 8]) : JSON.stringify({ message: 'Not Found' }), { status });
  }) as typeof fetch;
  return { fn, calls };
}

describe('restoreImageBundle', () => {
  test('restores every referenced picture of the kinds that are on, without the withheld ones, keeping each entry as saved', async () => {
    const publicDir = join(root, 'restore');
    const github = fakeGitHub();
    const lines: string[] = [];
    const result = await restoreImageBundle({
      env: { IMAGE_BUNDLE_REPO: REPO, IMAGE_BUNDLE_TOKEN: TOKEN, PORTRAIT_WITHHOLD: 'Upset', COMPETITION_LOGOS: 'off' },
      publicDir,
      fetch: github.fn,
      extract: async (_archive, into) => writeBundle(into),
      log: (line) => lines.push(line),
    });

    assert.equal(github.calls.length, 1);
    assert.equal(github.calls[0]!.url, `https://api.github.com/repos/${REPO}/tarball/main`);
    assert.equal(github.calls[0]!.headers.get('authorization'), `Bearer ${TOKEN}`);

    assert.deepEqual(result.restored, { players: 1, teams: 1 });
    assert.deepEqual((await readdir(join(publicDir, 'players'))).sort(), [file('a'), 'manifest.json']);
    const players = JSON.parse(await readFile(join(publicDir, 'players', 'manifest.json'), 'utf8'));
    assert.deepEqual(Object.keys(players.players), ['Caps']);
    assert.deepEqual(players.players.Caps.frame, { eye: 0.31, head: 0.3, top: 0.09, cx: 0.5 }, 'the measured frame travels with the picture');
    assert.deepEqual((await readdir(join(publicDir, 'teams'))).sort(), [file('d'), 'manifest.json']);
    assert.equal(await exists(join(publicDir, 'competitions')), false, 'a switched-off kind is not restored');
    assert.equal(await exists(join(root, 'escape.png')), false);

    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /1 player photo/);
    assert.ok(!lines.join('\n').includes(TOKEN), 'the token is never logged');
  });

  test('without a repository or a token nothing is requested', async () => {
    const github = fakeGitHub();
    for (const env of [{}, { IMAGE_BUNDLE_REPO: REPO }, { IMAGE_BUNDLE_TOKEN: TOKEN }]) {
      const result = await restoreImageBundle({ env, publicDir: join(root, 'none'), fetch: github.fn, extract: async () => assert.fail('nothing to extract'), log: () => undefined });
      assert.deepEqual(result.restored, {});
    }
    assert.equal(github.calls.length, 0);
  });

  test('a repository name that is not owner/name is refused before any request', async () => {
    const github = fakeGitHub();
    const lines: string[] = [];
    await restoreImageBundle({ env: { IMAGE_BUNDLE_REPO: 'https://evil.example/x', IMAGE_BUNDLE_TOKEN: TOKEN }, publicDir: join(root, 'bad'), fetch: github.fn, log: (line) => lines.push(line) });
    assert.equal(github.calls.length, 0);
    assert.match(lines.join('\n'), /IMAGE_BUNDLE_REPO/);
  });

  test('a malformed token never reaches the log, even in the fetch error', async () => {
    const lines: string[] = [];
    const publicDir = join(root, 'leak');
    // The real fetch, to a closed local port: it rejects the header before connecting, quoting its value.
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => fetch('http://127.0.0.1:1/', init)) as typeof fetch;
    await restoreImageBundle({ env: { IMAGE_BUNDLE_REPO: 'me/bundle', IMAGE_BUNDLE_TOKEN: 'ghp_SECRET\nX' }, publicDir, fetch: fetchFn, log: (line) => lines.push(line) });
    assert.ok(lines.length > 0);
    assert.ok(lines.every((line) => !line.includes('ghp_SECRET')), lines.join('\n'));
  });

  test('a repository or ref with a ".." part is refused before any request', async () => {
    const github = fakeGitHub();
    for (const env of [
      { IMAGE_BUNDLE_REPO: '../x', IMAGE_BUNDLE_TOKEN: TOKEN },
      { IMAGE_BUNDLE_REPO: REPO, IMAGE_BUNDLE_TOKEN: TOKEN, IMAGE_BUNDLE_REF: '../../../../user' },
    ]) {
      await restoreImageBundle({ env, publicDir: join(root, 'dots'), fetch: github.fn, log: () => undefined });
    }
    assert.equal(github.calls.length, 0);
  });

  test('a kind folder that is a symbolic link is not followed', async () => {
    const publicDir = join(root, 'linked');
    const outside = join(root, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'manifest.json'), JSON.stringify({ competitions: { lec: { file: file('f'), width: 384, height: 120, source: 'x' } } }));
    await writeFile(join(outside, file('f')), 'outside bytes');
    const result = await restoreImageBundle({
      env: { IMAGE_BUNDLE_REPO: REPO, IMAGE_BUNDLE_TOKEN: TOKEN },
      publicDir,
      fetch: fakeGitHub().fn,
      extract: async (_archive, into) => {
        await writeBundle(into);
        const top = join(into, 'ProphetLemon-fantasy-carry-images-abc1234');
        await rm(join(top, 'competitions'), { recursive: true });
        await symlink(outside, join(top, 'competitions'));
      },
      log: () => undefined,
    });
    assert.equal(result.restored.competitions, undefined);
    assert.equal(await exists(join(publicDir, 'competitions', file('f'))), false);
  });

  test('a GitHub error is logged without the token, writes nothing and never throws', async () => {
    const publicDir = join(root, 'missing');
    const lines: string[] = [];
    const result = await restoreImageBundle({
      env: { IMAGE_BUNDLE_REPO: REPO, IMAGE_BUNDLE_TOKEN: TOKEN },
      publicDir,
      fetch: fakeGitHub(404).fn,
      extract: async () => assert.fail('nothing to extract'),
      log: (line) => lines.push(line),
    });
    assert.deepEqual(result.restored, {});
    assert.match(lines.join('\n'), /404/);
    assert.ok(!lines.join('\n').includes(TOKEN));
    assert.equal(await exists(publicDir), false);
  });
});
