// Pure helpers for Data Dragon champion assets (ADR 0010). No I/O here.

export type ChampionEntry = { id: string; file: string };

export type ChampionManifest = {
  version: string;
  generatedAt: string;
  /** Keyed by the exact display name, which matches Leaguepedia (e.g. "Wukong", "Kai'Sa"). */
  champions: Record<string, ChampionEntry>;
};

const STABLE_VERSION = /^\d+\.\d+\.\d+$/;
const SAFE_IMAGE_FILE = /^[A-Za-z0-9_-]+\.png$/;

/** versions.json lists newest first; returns the first plain a.b.c entry. */
export function pickLatestVersion(payload: unknown): string {
  if (!Array.isArray(payload)) throw new Error('Data Dragon versions.json is not a list');
  const version = payload.find((v): v is string => typeof v === 'string' && STABLE_VERSION.test(v));
  if (version === undefined) throw new Error('Data Dragon versions.json has no stable version');
  return version;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Builds the display name -> icon manifest from a Data Dragon `champion.json` payload. */
export function buildManifest(version: string, championJson: unknown, now: Date): ChampionManifest {
  if (!isRecord(championJson) || !isRecord(championJson['data'])) {
    throw new Error('Data Dragon champion.json has no "data" object');
  }
  const champions: Record<string, ChampionEntry> = {};
  for (const entry of Object.values(championJson['data'])) {
    if (!isRecord(entry) || typeof entry['id'] !== 'string' || typeof entry['name'] !== 'string') {
      throw new Error('Data Dragon champion.json has a malformed champion entry');
    }
    const image = entry['image'];
    const file = isRecord(image) ? image['full'] : undefined;
    if (typeof file !== 'string' || !SAFE_IMAGE_FILE.test(file)) {
      throw new Error(`Data Dragon champion.json has an unsafe image file for ${entry['name']}`);
    }
    champions[entry['name']] = { id: entry['id'], file };
  }
  if (Object.keys(champions).length === 0) throw new Error('Data Dragon champion.json has no champions');
  return { version, generatedAt: now.toISOString(), champions };
}

function lookupKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

const indexes = new WeakMap<ChampionManifest, Map<string, ChampionEntry>>();

function indexOf(manifest: ChampionManifest): Map<string, ChampionEntry> {
  let index = indexes.get(manifest);
  if (index === undefined) {
    index = new Map(Object.entries(manifest.champions).map(([name, entry]) => [lookupKey(name), entry]));
    indexes.set(manifest, index);
  }
  return index;
}

/** Public URL path of a champion icon, or null when the champion or the manifest is unknown. */
export function championImagePath(
  manifest: ChampionManifest | null | undefined,
  displayName: string | null | undefined,
): string | null {
  if (!manifest || !displayName) return null;
  const entry = indexOf(manifest).get(lookupKey(displayName));
  return entry ? `/champions/${entry.file}` : null;
}
