/**
 * Writes `public/textures/item-emblems.svg`: the emblems of item stats (E3, odd/tasks/aaa-visual.md) as low-relief
 * medals made of plain vector geometry. Run it after changing a drawing:
 *
 *   node scripts/build-item-emblems.ts
 *
 * Every emblem is a stack of parts, each a polygon drawn by hand below (48 x 48 units, y down). A part is chamfered:
 * one bevel facet per edge, shaded by how its normal faces the key light (top left, as everywhere in the game), and
 * a dark outline. The figure is an object seated in the socket of the medallion: it casts a shadow down and to the
 * right onto the socket's floor, its body shows under its face (the same outline, lower and darker), its dark edges
 * catch a rim light in the colour of the enamel, a band of light crosses the face of its main metal part, and it
 * has one specular highlight, on the largest facet that faces the light. Its enamel is emissive: it glows around
 * itself and has a hot core. Metal parts take the inherited `fill` and enamel parts take `currentColor`, so one drawing serves every
 * tier (`public/css/items.css` sets both). Around its foot, a faint swollen copy of its outline is the occlusion
 * where it meets the floor. No filters and no images: the relief is geometry (two gradients of light lie over it), so it holds at any size
 * and costs nothing to draw.
 */
import { writeFileSync } from 'node:fs';

type Point = [number, number];
type Material = 'metal' | 'enamel' | 'void';

interface Part {
  material: Material;
  points: Point[];
  /** Width of the bevel, in units. */
  bevel: number;
  /** A cell cut into the figure instead of a raised part: the light and the shade swap sides. */
  sunk: boolean;
}

const OUTPUT = new URL('../public/textures/item-emblems.svg', import.meta.url);

/** Toward the light: from the top left. */
const LIGHT: Point = [-0.6, -0.8];

/** Facets by how much they face the light: overlay colour and opacity. Side facets are slightly shaded too. */
const SHADES = {
  lit: ['#fff', '.8'],
  half: ['#fff', '.38'],
  side: ['#000', '.26'],
  dim: ['#000', '.6'],
  dark: ['#000', '.86'],
} as const;
type Shade = keyof typeof SHADES;

const FILL: Record<Material, string> = { metal: '', enamel: ' fill="currentColor"', void: ' fill="#04050c"' };

const num = (value: number): string => String(Math.round(value * 10) / 10).replace(/^(-?)0\./, '$1.');
const path = (points: Point[]): string =>
  `M${points.map(([x, y], index) => `${index === 1 ? 'L' : index ? ' ' : ''}${num(x)} ${num(y)}`).join('')}z`;

/** Twice the signed area; negative when the polygon runs clockwise on screen. */
function signedArea(points: Point[]): number {
  return points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length] as Point;
    return sum + (nextX - x) * (nextY + y);
  }, 0);
}

function rotate(points: Point[], degrees: number): Point[] {
  const angle = (degrees * Math.PI) / 180;
  return points.map(([x, y]) => [24 + (x - 24) * Math.cos(angle) - (y - 24) * Math.sin(angle), 24 + (x - 24) * Math.sin(angle) + (y - 24) * Math.cos(angle)]);
}

const mirror = (points: Point[]): Point[] => points.map(([x, y]) => [48 - x, y]);

function polygon(cx: number, cy: number, radius: number, sides: number, start = -90): Point[] {
  return Array.from({ length: sides }, (_, index) => {
    const angle = ((start + (360 / sides) * index) * Math.PI) / 180;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  });
}

function star(outer: number, inner: number, tips: number, start = -90): Point[] {
  return Array.from({ length: tips * 2 }, (_, index) => {
    const angle = ((start + (180 / tips) * index) * Math.PI) / 180;
    const radius = index % 2 ? inner : outer;
    return [24 + radius * Math.cos(angle), 24 + radius * Math.sin(angle)];
  });
}

const diamond = (cx: number, cy: number, rx: number, ry = rx): Point[] => [[cx, cy - ry], [cx + rx, cy], [cx, cy + ry], [cx - rx, cy]];

interface Chamfered {
  outline: string;
  facets: Record<Shade, string[]>;
  /** The ridges between the lit facets and the face. */
  ridges: string;
  /** The dark edges, a little inside the outline: where the rim light runs. */
  rim: string;
  /** The largest facet that faces the light, and its area. */
  best: { quad: Point[]; area: number } | null;
  /** The face inside the bevel. */
  face: Point[];
}

/** One chamfered part: its outline, its facets by shade, its lit ridges, its dark edges. */
function chamfer(part: Part): Chamfered {
  // Clockwise on screen (y down): the material is on the right of every edge.
  const points = signedArea(part.points) < 0 ? part.points : [...part.points].reverse();
  const count = points.length;
  const at = (index: number): Point => points[(index + count) % count] as Point;
  const inward = points.map(([x, y], index): Point => {
    const [nextX, nextY] = at(index + 1);
    const length = Math.hypot(nextX - x, nextY - y);
    return [-(nextY - y) / length, (nextX - x) / length];
  });
  const normal = (index: number): Point => inward[(index + count) % count] as Point;
  const inner = points.map(([x, y], index): Point => {
    const [ax, ay] = normal(index - 1);
    const [bx, by] = normal(index);
    const reach = Math.min(part.bevel / Math.max(1 + ax * bx + ay * by, 0.35), part.bevel * 1.9);
    return [x + (ax + bx) * reach, y + (ay + by) * reach];
  });
  const facets: Record<Shade, string[]> = { lit: [], half: [], side: [], dim: [], dark: [] };
  const ridges: string[] = [];
  const rim: string[] = [];
  let best: Chamfered['best'] = null;
  points.forEach((point, index) => {
    const [nx, ny] = normal(index);
    const facing = -(nx * LIGHT[0] + ny * LIGHT[1]) * (part.sunk ? -1 : 1);
    const shade: Shade = facing >= 0.45 ? 'lit' : facing >= 0.1 ? 'half' : facing >= -0.25 ? 'side' : facing >= -0.68 ? 'dim' : 'dark';
    const next = (index + 1) % count;
    const quad: Point[] = [point, at(next), inner[next] as Point, inner[index] as Point];
    facets[shade].push(path(quad));
    if (shade === 'lit') {
      const [fromX, fromY] = inner[index] as Point;
      const [toX, toY] = inner[next] as Point;
      ridges.push(`M${num(fromX)} ${num(fromY)}L${num(toX)} ${num(toY)}`);
      const area = Math.abs(signedArea(quad));
      if (!part.sunk && (best === null || area > best.area)) best = { quad, area };
    }
    if ((shade === 'dim' || shade === 'dark') && !part.sunk) {
      const [toX, toY] = at(next);
      rim.push(`M${num(point[0] + nx * 0.9)} ${num(point[1] + ny * 0.9)}L${num(toX + nx * 0.9)} ${num(toY + ny * 0.9)}`);
    }
  });
  return { outline: path(points), facets, ridges: ridges.join(''), rim: rim.join(''), best, face: inner };
}

/** A facet drawn smaller, around its own centre: the highlight sits inside the facet. */
function shrink(quad: Point[], factor: number): Point[] {
  const cx = quad.reduce((sum, [x]) => sum + x, 0) / quad.length;
  const cy = quad.reduce((sum, [, y]) => sum + y, 0) / quad.length;
  return quad.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor]);
}

/** What is left of a polygon on the side of a line where `side(point)` is not negative (Sutherland-Hodgman). */
function clip(points: Point[], side: (point: Point) => number): Point[] {
  const out: Point[] = [];
  points.forEach((from, index) => {
    const to = points[(index + 1) % points.length] as Point;
    const a = side(from);
    const b = side(to);
    if (a >= 0) out.push(from);
    if (a >= 0 !== b >= 0) out.push([from[0] + ((to[0] - from[0]) * a) / (a - b), from[1] + ((to[1] - from[1]) * a) / (a - b)]);
  });
  return out;
}

/** A band of light across a face, at right angles to the light: the face between two diagonals. */
function sweep(face: Point[], offset: number, width: number): string {
  const along = ([x, y]: Point): number => (x + y) / Math.SQRT2;
  const middle = face.reduce((sum, point) => sum + along(point), 0) / face.length + offset;
  const band = clip(clip(face, (point) => along(point) - (middle - width / 2)), (point) => middle + width / 2 - along(point));
  return band.length >= 3 ? path(band) : '';
}

/** How far the body shows under the face, and how far the shadow falls on the floor of the socket. */
const BODY = 'translate(2 2.9)';
const SHADOW = 'translate(5.4 7.6)';

function emblem(id: string, parts: Part[]): string {
  const solid = parts.filter((part) => part.material !== 'void');
  // The body: every raised part that is thick enough to have one, by material.
  const raised = solid.filter((part) => !part.sunk && part.bevel >= 2.3);
  const out = [`<symbol id="${id}" viewBox="-2 -2 60 60">`];
  const figure = solid.map((part) => path(part.points)).join('');
  out.push(`<path d="${figure}" fill="#02030a" fill-opacity=".92" transform="${SHADOW}"/>`);
  // The occlusion where the object meets the floor: its outline again, swollen and faint, under its body.
  out.push(`<path d="${figure}" fill="#02030a" stroke="#02030a" stroke-width="6" stroke-linejoin="round" opacity=".4" transform="${BODY}"/>`);
  for (const material of ['metal', 'enamel'] as const) {
    const body = raised.filter((part) => part.material === material).map((part) => path(part.points)).join('');
    if (!body) continue;
    out.push(`<path d="${body}"${FILL[material]} stroke="#04050c" stroke-width="1.3" paint-order="stroke" transform="${BODY}"/>`);
    out.push(`<path d="${body}" fill="#000" fill-opacity=".62" transform="${BODY}"/>`);
  }
  // The band of light crosses the face of the main metal part: the largest one.
  const main = raised.filter((part) => part.material === 'metal').sort((a, b) => Math.abs(signedArea(b.points)) - Math.abs(signedArea(a.points)))[0];
  // The rim highlight: the figure's outline in light, nudged toward the key light and laid under the figure, so it
  // shows only along the edges that face the light. It parts the object from whatever is behind it.
  out.push(`<path data-rim="" d="${figure}" fill="#fff" stroke="#fff" stroke-width="1.6" stroke-linejoin="round" opacity=".9" transform="translate(-1.2 -1.5)"/>`);
  let highlight: { quad: Point[]; area: number } | null = null;
  for (const part of parts) {
    if (part.material === 'void') {
      out.push(`<path d="${path(part.points)}"${FILL.void}/>`);
      continue;
    }
    const { outline, facets, ridges, rim, best, face } = chamfer(part);
    // Enamel is emissive: under it, two swollen copies of its outline in its own colour are its glow.
    if (part.material === 'enamel') {
      out.push(`<path d="${outline}" fill="none" stroke="currentColor" stroke-opacity=".22" stroke-width="8" stroke-linejoin="round"/>`);
      out.push(`<path d="${outline}" fill="none" stroke="currentColor" stroke-opacity=".4" stroke-width="4" stroke-linejoin="round"/>`);
    }
    out.push(`<path d="${outline}"${FILL[part.material]} stroke="#04050c" stroke-width="1.3" paint-order="stroke"/>`);
    for (const shade of Object.keys(SHADES) as Shade[]) {
      if (facets[shade].length > 0) out.push(`<path d="${facets[shade].join('')}" fill="${SHADES[shade][0]}" fill-opacity="${SHADES[shade][1]}"/>`);
    }
    if (ridges && !part.sunk) out.push(`<path d="${ridges}" fill="none" stroke="#fff" stroke-opacity=".95" stroke-width="1" stroke-linecap="round"/>`);
    // Light laid over the geometry: enamel glows from inside (bright core, dark edge), raised metal is polished
    // (lit toward the key light, shaded away from it). Then the band of light on the main metal face.
    if (part.material === 'enamel') out.push(`<path d="${outline}" fill="url(#e-glow) none"/>`);
    else if (!part.sunk) out.push(`<path d="${outline}" fill="url(#e-sheen) none"/>`);
    if (part === main) {
      const bands = sweep(face, -2.2, 3.4) + sweep(face, 1.8, 1.1);
      out.push(`<path data-sweep="" d="${bands}" fill="#fff" fill-opacity=".34"/>`);
    }
    // The rim light of a part is drawn with the part, so the parts laid over it cover it.
    if (rim && part.material === 'metal') {
      out.push(`<path d="${rim}" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="1" stroke-linecap="round"/>`);
      out.push(`<path d="${rim}" fill="none" stroke="currentColor" stroke-opacity=".5" stroke-width="1" stroke-linecap="round"/>`);
    }
    // The highlight belongs to the main part: the first one drawn large enough keeps it unless a larger facet comes.
    if (best && (highlight === null || best.area > highlight.area)) highlight = best;
  }
  if (highlight) out.push(`<path d="${path(shrink(highlight.quad, 0.62))}" fill="#fff"/>`);
  out.push('</symbol>');
  return out.join('');
}

const metal = (points: Point[], bevel: number): Part => ({ material: 'metal', points, bevel, sunk: false });
const gem = (points: Point[], bevel: number): Part => ({ material: 'enamel', points, bevel, sunk: false });
const cell = (points: Point[], bevel: number): Part => ({ material: 'enamel', points, bevel, sunk: true });
const gap = (points: Point[]): Part => ({ material: 'void', points, bevel: 0, sunk: false });

/** A sword pointing up, then turned: a ridged blade, a guard, a grip, a pommel and a stone on the guard. */
function sword(half: number, degrees: number): Part[] {
  return [
    metal(rotate([[24, -1], [24 + half, 8], [24 + half, 30], [24 - half, 30], [24 - half, 8]], degrees), half * 0.9),
    metal(rotate([[19.5, 30], [28.5, 30], [28.5, 41], [19.5, 41]], degrees), 2.6),
    metal(rotate([[7.5, 25.5], [40.5, 25.5], [37, 35], [11, 35]], degrees), 3.4),
    metal(rotate(diamond(24, 44, 6), degrees), 2.8),
    gem(rotate(diamond(24, 30.2, 3.6), degrees), 1.5),
  ];
}

const SKULL_EYE: Point[] = [[11, 16.5], [21.8, 16.5], [21.8, 25.5], [17.5, 30], [11, 30]];
const MASK_EYE: Point[] = [[13.5, 21.5], [22.4, 25.2], [22.4, 31], [13, 28]];
const BRACKET: Point[] = [[10.5, 7], [16, 11.5], [10, 24], [16, 36.5], [10.5, 41], [1, 24]];
const FANG: Point[] = [[12.5, 12], [17, 0.5], [22.5, 9.5]];

const EMBLEMS: Record<string, Part[]> = {
  'e-kills': sword(7.5, 45),
  'e-team-kills': [...sword(5.6, -45), ...sword(5.6, 45)],
  'e-deaths': [
    metal([[15, 2.5], [33, 2.5], [42.5, 12], [42.5, 28.5], [35.5, 33.5], [35.5, 44.5], [12.5, 44.5], [12.5, 33.5], [5.5, 28.5], [5.5, 12]], 4),
    cell(SKULL_EYE, 2),
    cell(mirror(SKULL_EYE), 2),
    gap([[24, 28], [27.4, 34.8], [20.6, 34.8]]),
    gap([[18.2, 38], [20.9, 38], [20.9, 45.2], [18.2, 45.2]]),
    gap([[27.1, 38], [29.8, 38], [29.8, 45.2], [27.1, 45.2]]),
  ],
  'e-assists': [metal(diamond(32, 24, 16), 4.2), cell(diamond(32, 24, 5.6), 1.7), metal(diamond(16, 24, 16), 4.2), cell(diamond(16, 24, 5.6), 1.7)],
  // Creep score: the helmet of a lane minion, with its crest and a lit visor.
  'e-cs': [
    metal([[19.5, 0], [28.5, 0], [30, 13], [18, 13]], 2.6),
    metal([[6, 23], [11.5, 11], [24, 6], [36.5, 11], [42, 23], [42, 41], [31.5, 47.5], [31.5, 35], [16.5, 35], [16.5, 47.5], [6, 41]], 4.2),
    cell([[10.5, 20.5], [37.5, 20.5], [37.5, 28], [10.5, 28]], 1.8),
  ],
  'e-gold': [
    metal([[14.5, 5.5], [33.5, 5.5], [38, 22], [10, 22]], 3.8),
    metal([[26.5, 25], [44, 25], [48.5, 41.5], [22, 41.5]], 3.8),
    metal([[4, 25], [21.5, 25], [26, 41.5], [-0.5, 41.5]], 3.8),
    gem(diamond(24, 13.8, 4.8, 3.8), 1.5),
  ],
  'e-vision': [
    metal([[-0.5, 24], [13.5, 8.5], [34.5, 8.5], [48.5, 24], [34.5, 39.5], [13.5, 39.5]], 4.2),
    cell(polygon(24, 24, 10.8, 8, -67.5), 2.2),
    metal(polygon(24, 24, 4.8, 8, -67.5), 2),
  ],
  // Damage: a burst, one four-pointed star laid over another, around a stone.
  'e-damage': [metal(star(18.5, 8.5, 4, -45), 3), metal(star(25.5, 9.5, 4), 3.8), gem(polygon(24, 24, 6.4, 8, -67.5), 2.3)],
  'e-towers': [
    metal([[14, 18], [34, 18], [34, 36], [14, 36]], 3.4),
    metal([[7.5, 33], [40.5, 33], [40.5, 47], [7.5, 47]], 3.4),
    metal([[9, 1.5], [17, 1.5], [17, 7.5], [20.5, 7.5], [20.5, 1.5], [27.5, 1.5], [27.5, 7.5], [31, 7.5], [31, 1.5], [39, 1.5], [39, 15.5], [33.5, 21.5], [14.5, 21.5], [9, 15.5]], 2.9),
    cell([[19.5, 47], [19.5, 37.5], [22, 33.8], [26, 33.8], [28.5, 37.5], [28.5, 47]], 1.5),
  ],
  'e-dragons': [
    metal([[3.5, -0.5], [18, 10], [24, 5.5], [30, 10], [44.5, -0.5], [38.5, 20], [42, 29], [31, 48], [17, 48], [6, 29], [9.5, 20]], 4),
    cell(MASK_EYE, 1.4),
    cell(mirror(MASK_EYE), 1.4),
    gap([[21, 40], [23, 40], [23, 43], [21, 43]]),
    gap([[25, 40], [27, 40], [27, 43], [25, 43]]),
  ],
  'e-barons': [
    metal([[1.5, 4.5], [12.5, 13.5], [18.5, 2], [24, 12.5], [29.5, 2], [35.5, 13.5], [46.5, 4.5], [40.5, 30], [24, 48], [7.5, 30]], 4),
    gem(diamond(24, 23, 4.8, 5.6), 1.8),
    gem(diamond(14, 26, 3.3, 4), 1.4),
    gem(diamond(34, 26, 3.3, 4), 1.4),
  ],
  'e-heralds': [
    metal([[10, 6], [38, 6], [38, 46.5], [24, 37], [10, 46.5]], 4),
    metal([[5, 1], [43, 1], [43, 10], [5, 10]], 2.9),
    cell(diamond(24, 22.8, 7.4, 8.8), 2.1),
    metal(diamond(24, 22.8, 3, 3.7), 1.3),
  ],
  'e-inhibitors': [metal(BRACKET, 2.4), metal(mirror(BRACKET), 2.4), gem([[24, -0.5], [34.5, 17], [34.5, 31], [24, 48.5], [13.5, 31], [13.5, 17]], 5.2)],
  'e-grubs': [
    metal([[11.5, 31.5], [24, 39.5], [36.5, 31.5], [36.5, 40], [24, 48], [11.5, 40]], 2.9),
    metal([[7, 18], [24, 29.5], [41, 18], [41, 28], [24, 39.5], [7, 28]], 3.4),
    metal(FANG, 1.8),
    metal(mirror(FANG), 1.8),
    metal(diamond(24, 14.5, 9.6, 8.4), 3.4),
    gem(diamond(24, 14.5, 3.5, 3.1), 1.4),
  ],
};

/**
 * The two gradients of light, in the units of the part they are laid over. A browser looks their names up in this
 * file or in the page that uses an emblem, depending on the browser, so `src/web/views/icons.eta` repeats them
 * (a test keeps the two copies identical). Without them an emblem is the same object, less polished.
 */
export const LIGHT_GRADIENTS =
  '<linearGradient id="e-sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".62"/><stop offset=".4" stop-color="#fff" stop-opacity="0"/><stop offset=".58" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".6"/></linearGradient>' +
  '<radialGradient id="e-glow" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".32" stop-color="#fff" stop-opacity=".2"/><stop offset=".62" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient>';

const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs>${LIGHT_GRADIENTS}</defs>${Object.entries(EMBLEMS).map(([id, parts]) => emblem(id, parts)).join('')}</svg>\n`;
writeFileSync(OUTPUT, svg);
console.log(`${OUTPUT.pathname}: ${Object.keys(EMBLEMS).length} emblems, ${svg.length} bytes`);
