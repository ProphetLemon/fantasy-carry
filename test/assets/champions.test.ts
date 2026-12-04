import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildManifest,
  championImagePath,
  pickLatestVersion,
} from '../../src/assets/champions.ts';

const CHAMPION_JSON = {
  type: 'champion',
  version: '16.23.1',
  data: {
    MonkeyKing: { id: 'MonkeyKing', name: 'Wukong', image: { full: 'MonkeyKing.png' } },
    Kaisa: { id: 'Kaisa', name: "Kai'Sa", image: { full: 'Kaisa.png' } },
    Nunu: { id: 'Nunu', name: 'Nunu & Willump', image: { full: 'Nunu.png' } },
    Ahri: { id: 'Ahri', name: 'Ahri', image: { full: 'Ahri.png' } },
  },
};

describe('pickLatestVersion', () => {
  it('returns the first stable version of the list', () => {
    assert.equal(pickLatestVersion(['16.23.1', '16.22.1', '15.1.1']), '16.23.1');
  });

  it('skips entries that are not plain a.b.c versions', () => {
    assert.equal(pickLatestVersion(['lolpatch_3.7.8', '16.24.1-beta', '16.23.1']), '16.23.1');
  });

  it('throws when the payload is not a list or has no stable version', () => {
    assert.throws(() => pickLatestVersion({}), /versions/i);
    assert.throws(() => pickLatestVersion([]), /stable version/i);
    assert.throws(() => pickLatestVersion(['lolpatch_3.7.8']), /stable version/i);
  });
});

describe('buildManifest', () => {
  const now = new Date('2026-12-04T10:00:00.000Z');

  it('maps display names to id and icon file', () => {
    const manifest = buildManifest('16.23.1', CHAMPION_JSON, now);
    assert.equal(manifest.version, '16.23.1');
    assert.equal(manifest.generatedAt, '2026-12-04T10:00:00.000Z');
    assert.deepEqual(manifest.champions['Wukong'], { id: 'MonkeyKing', file: 'MonkeyKing.png' });
    assert.deepEqual(manifest.champions["Kai'Sa"], { id: 'Kaisa', file: 'Kaisa.png' });
    assert.deepEqual(manifest.champions['Nunu & Willump'], { id: 'Nunu', file: 'Nunu.png' });
    assert.equal(Object.keys(manifest.champions).length, 4);
  });

  it('rejects malformed payloads and unsafe file names', () => {
    assert.throws(() => buildManifest('16.23.1', {}, now), /champion\.json/);
    assert.throws(() => buildManifest('16.23.1', { data: {} }, now), /no champions/i);
    assert.throws(
      () =>
        buildManifest(
          '16.23.1',
          { data: { X: { id: 'X', name: 'X', image: { full: '../evil.png' } } } },
          now,
        ),
      /image file/i,
    );
  });
});

describe('championImagePath', () => {
  const manifest = buildManifest('16.23.1', CHAMPION_JSON, new Date(0));

  it('returns the public path of the icon', () => {
    assert.equal(championImagePath(manifest, 'Wukong'), '/champions/MonkeyKing.png');
    assert.equal(championImagePath(manifest, "Kai'Sa"), '/champions/Kaisa.png');
  });

  it('tolerates case and whitespace differences', () => {
    assert.equal(championImagePath(manifest, '  wukong '), '/champions/MonkeyKing.png');
    assert.equal(championImagePath(manifest, 'NUNU  &   willump'), '/champions/Nunu.png');
  });

  it('returns null for unknown, empty or missing names', () => {
    assert.equal(championImagePath(manifest, 'Nobody'), null);
    assert.equal(championImagePath(manifest, ''), null);
    assert.equal(championImagePath(manifest, null), null);
    assert.equal(championImagePath(null, 'Ahri'), null);
  });
});
