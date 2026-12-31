// Deterministic hybrid world: an authored city map surrounded by procedural terrain.
// Client and server run this same code, so only *edited* chunks ever cross the network.
import { WORLD_R, WORLD_H, GROUND, SEA, hash2, rng, idx } from './constants.js';
import { B } from './blocks.js';
import { Volume, rotateVolume } from './volume.js';
import { makeHouse, tower, hall } from './architect.js';

export const CELL = 52, LOT = 40, LOT_OFF = 10;      // road 0-7, pavement 8-9, lot 10-49, pavement 50-51
export const CITY_MIN = -4, CITY_MAX = 3;            // lot cells
const C0 = CITY_MIN * CELL, C1 = (CITY_MAX + 1) * CELL + 10;

// One letter per lot, north to south. Edit this map (or extend it) to re-plan the city.
const MAP = [
  'GRRRRPRG',
  'RRPARRAR',
  'SAEOOMPR',
  'UHPOTOEA',
  'HFMZCQVP',
  'LBEOWOPG',
  'DDBOOMRR',
  'GKKKPGRG',
];
export const DISTRICTS = [
  { key: 'residential', name: 'Maple Heights', x0: -208, z0: -208, x1: 208, z1: -104 },
  { key: 'learning', name: 'Campus & Care', x0: -208, z0: -104, x1: -104, z1: 52 },
  { key: 'business', name: 'Skyline Quarter', x0: -104, z0: -104, x1: 52, z1: 104 },
  { key: 'government', name: 'Civic Park', x0: 0, z0: 0, x1: 156, z1: 52 },
  { key: 'transport', name: 'Motor Row', x0: -208, z0: 52, x1: -104, z1: 156 },
  { key: 'farm', name: 'Greenacre Farms', x0: -156, z0: 156, x1: 0, z1: 208 },
  { key: 'beach', name: 'Sunset Beach', x0: -384, z0: 250, x1: 384, z1: 384 },
];
export const districtAt = (x, z) => [...DISTRICTS].reverse().find(d => x >= d.x0 && x < d.x1 && z >= d.z0 && z < d.z1)?.name ?? (x > -210 && x < 220 && z > -210 && z < 220 ? 'Reuteh City' : 'The Wilds');

// Shops sell from shared/catalog.js SHOPS by poi kind.
const NAMES = {
  O: ['Orbit Tower', 'Keystone House', 'Summit One', 'Meridian Centre', 'Beacon Offices', 'Atlas Works', 'Nova Plaza', 'Harbour Point'],
  A: ['Willow Court', 'Garden View', 'Larch Apartments', 'Parkside Homes'], E: ['The Copper Pot', 'Blue Plate Kitchen', 'Olive & Thyme'], M: ['Corner Market', 'City Market', 'Sunrise Market'],
};
const WALLS = ['white', 'cream', 'coral', 'pink', 'sky', 'mint', 'lemon', 'lilac', 'brick_red', 'brick_sand', 'brick_grey', 'brick_white', 'planks', 'terracotta'];
const ROOFS = ['roof_red', 'roof_slate', 'roof_blue', 'roof_green'];

export const lotType = (ci, cj) => (ci >= CITY_MIN && ci <= CITY_MAX && cj >= CITY_MIN && cj <= CITY_MAX ? MAP[cj - CITY_MIN][ci - CITY_MIN] : null);

function tree(v, x, z, y = 1, kind = B.leaves, h = 5) {
  v.box(x - 2, y + h - 2, z - 2, x + 2, y + h - 1, z + 2, kind).box(x - 1, y + h, z - 1, x + 1, y + h + 1, z + 1, kind);
  for (const [a, b] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) v.set(x + a, y + h - 1, z + b, 0);
  v.box(x, y, z, x, y + h - 1, z, B.log);
}

const lotCache = new Map();
let nameCount;
/** Build one 40x40 lot. Local y=0 replaces the ground surface block (world y = GROUND-1). */
export function buildLot(ci, cj) {
  const key = ci + ',' + cj;
  if (lotCache.has(key)) return lotCache.get(key);
  const t = lotType(ci, cj), R = rng((hash2(ci, cj, 5) * 4294967296) >>> 0), pick = (a) => a[(R() * a.length) | 0];
  if (!nameCount) { // stable names regardless of build order
    nameCount = {}; const seen = {};
    for (let j = CITY_MIN; j <= CITY_MAX; j++) for (let i = CITY_MIN; i <= CITY_MAX; i++) { const l = lotType(i, j); nameCount[i + ',' + j] = seen[l] = (seen[l] ?? -1) + 1; }
  }
  const nm = (l) => NAMES[l][nameCount[key] % NAMES[l].length];
  let tall = 24;
  if ('OTA'.includes(t)) tall = 94 - GROUND;
  const v = new Volume(LOT, tall, LOT);
  const put = (src, x, z) => v.paste(src, x, 0, z);
  const pave = (id = B.pavement) => v.box(0, 0, 0, 39, 0, 39, id);
  const lawn = () => v.box(0, 0, 0, 39, 0, 39, B.grass);
  const lampCorners = () => { for (const [x, z] of [[1, 1], [38, 1], [1, 38], [38, 38]]) v.obj('street_lamp', x, 1, z); };

  if (t === 'R') {
    lawn();
    for (let q = 0; q < 4; q++) {
      const w = 10 + ((R() * 5) | 0), d = 9 + ((R() * 4) | 0);
      let h = makeHouse({ w, d, floors: R() < 0.55 ? 2 : 1, wall: pick(WALLS), roof: pick(ROOFS), trim: pick(['planks_dark', 'white', 'charcoal']), style: R() < 0.7 ? 'gable' : 'flat', floor: pick(['wood_floor', 'planks', 'tile']), pool: false });
      h.poi({ kind: 'house', x: h.door[0], y: 1, z: 0, spot: [h.door[0], 1, h.door[2] + 2] });
      const right = q & 1, south = q >> 1;
      if (south) h = rotateVolume(h, 2);
      put(h, right ? 21 : 2, south ? 40 - h.d : 0);
      tree(v, right ? 37 : 17, south ? 23 : 17, 1, pick([B.leaves, B.leaves_pink, B.leaves]), 4);
    }
  } else if (t === 'A') {
    lawn(); lampCorners();
    put(tower({ w: 24, d: 18, floors: 5 + ((R() * 3) | 0), wall: pick(['brick_red', 'cream', 'brick_sand', 'white']), win: 'window_dark', accent: 'planks_dark', style: 1, name: nm('A'), kind: 'home' }), 8, 6);
    v.box(19, 0, 0, 20, 0, 5, B.pavement); tree(v, 5, 32); tree(v, 20, 32, 1, B.leaves_pink); tree(v, 34, 32); v.obj('bench', 12, 1, 31, 2);
  } else if (t === 'O') {
    pave(); lampCorners();
    const s = (R() * 3) | 0;
    put(tower({ w: 26 - s * 2, d: 24, floors: 7 + ((R() * 6) | 0), wall: pick(['white', 'grey', 'charcoal', 'navy']), win: s === 1 ? 'window_dark' : 'window', accent: pick(['steel', 'white', 'gold']), style: s, name: nm('O') }), 7 + s, 6);
    v.box(3, 1, 34, 36, 1, 36, B.hedge); tree(v, 4, 20, 1, B.leaves, 5); tree(v, 36, 20, 1, B.leaves, 5);
  } else if (t === 'T') {
    pave(B.marble); lampCorners();
    put(tower({ w: 30, d: 20, floors: 11, wall: 'cream', win: 'window_dark', accent: 'gold', style: 1, name: 'Grand Reuteh Hotel', kind: 'home' }), 5, 6);
    v.box(8, 0, 29, 31, 0, 37, B.tile).box(10, 0, 30, 29, 0, 36, B.water);
  } else if (t === 'Z') {
    pave(); lampCorners();
    for (let i = 0; i < 40; i++) for (let k = 0; k < 40; k++) { const q = Math.max(Math.abs(i - 19.5), Math.abs(k - 19.5)); if (q > 8 && q < 10) v.set(i, 0, k, B.marble); if (q > 14 && ((i + k) & 7) === 0) v.set(i, 0, k, B.marble); }
    v.box(15, 1, 15, 24, 1, 24, B.marble).box(16, 1, 16, 23, 1, 23, B.water).box(19, 1, 19, 20, 4, 20, B.marble).box(18, 5, 18, 21, 5, 21, B.water);
    for (const [x, z, r] of [[12, 19, 3], [27, 19, 1], [19, 12, 0], [19, 27, 2]]) v.obj('bench', x, 1, z, r);
    for (const [x, z] of [[5, 5], [34, 5], [5, 34], [34, 34]]) { v.walls(x - 1, 1, z - 1, x + 1, 1, z + 1, B.brick_white).set(x, 1, z, B.grass); tree(v, x, z, 2, x === z ? B.leaves_pink : B.leaves, 5); }
    v.obj('market_stall', 9, 1, 3, 2).obj('market_stall', 28, 1, 3, 2);
    v.poi({ kind: 'plaza', name: 'Founders Plaza', x: 20, y: 1, z: 1, spot: [13, 1, 6] });
  } else if (t === 'P') {
    lawn(); lampCorners();
    v.box(18, 0, 0, 21, 0, 39, B.gravel).box(0, 0, 18, 39, 0, 21, B.gravel);
    if (R() < .6) v.box(5, 0, 25, 14, 0, 34, B.sand).box(6, 0, 26, 13, 0, 33, B.water);
    for (let i = 0; i < 9; i++) { const x = 4 + ((R() * 32) | 0), z = 4 + ((R() * 32) | 0); if ((x < 15 || x > 24) && (z < 15 || z > 24) && v.get(x, 0, z) === B.grass) tree(v, x, z, 1, pick([B.leaves, B.leaves, B.leaves_pink, B.leaves_gold]), 5); }
    for (let i = 0; i < 90; i++) { const x = (R() * 40) | 0, z = (R() * 40) | 0; if (v.get(x, 0, z) === B.grass && !v.get(x, 1, z)) v.set(x, 1, z, pick([B.flower_red, B.flower_yellow, B.flower_purple, B.tall_grass, B.tall_grass])); }
    v.obj('bench', 16, 1, 10, 3).obj('bench', 23, 1, 28, 1).obj('bench', 9, 1, 16, 0);
    v.poi({ kind: 'park', name: ['Lime Park', 'Heron Gardens', 'Kite Green', 'Rose Walk', 'Civic Lawn', 'Fern Park', 'Orchard Green'][nameCount[key] % 7], x: 20, y: 1, z: 1, spot: [20, 1, 14] });
  } else if (t === 'C') {
    pave(B.marble); lampCorners();
    const h = hall({ w: 34, d: 24, floors: 2, wall: 'marble', band: 'gold', floor: 'tile_check', win: 'window', kind: 'cityhall', name: 'City Hall', fit: (q, m) => { q.box(m - 1, 0, 1, m, 0, 18, B.carpet_red).obj('shop_counter', m - 1, 1, 9, 2); for (let z = 3; z < 9; z += 2) q.obj('bench', 5, 1, z, 0).obj('bench', 26, 1, z, 0); q.obj('desk', 6, 7, 6).obj('desk', 14, 7, 6); } });
    put(h, 3, 9);
    for (let x = 4; x < 37; x += 5) if (x < 17 || x > 22) v.box(x, 1, 6, x, 11, 6, B.marble);
    v.box(3, 12, 5, 36, 12, 9, B.marble).box(12, 13, 14, 27, 16, 27, B.marble).box(14, 17, 16, 25, 19, 25, B.gold).box(17, 20, 19, 22, 21, 22, B.gold);
  } else if (t === 'V') {
    lawn(); v.walls(0, 1, 0, 39, 2, 39, B.brick_white).box(17, 1, 0, 22, 2, 0, 0).box(18, 0, 0, 21, 0, 12, B.marble);
    const h = makeHouse({ w: 26, d: 16, floors: 3, wall: 'white', trim: 'gold', roof: 'roof_blue', style: 'flat', garden: false, floor: 'marble' });
    put(h, 6, 11); v.box(16, 6, 9, 24, 6, 11, B.marble); for (const x of [16, 24]) v.box(x, 1, 9, x, 5, 9, B.marble);
    v.box(8, 0, 30, 31, 0, 37, B.tile).box(10, 0, 31, 29, 0, 36, B.water);
    for (const x of [6, 33]) tree(v, x, 6, 1, B.leaves_pink, 4);
    v.poi({ kind: 'villa', name: 'Presidential Villa', x: 20, y: 1, z: 0, spot: [20, 1, 6] });
  } else if (t === 'G') {
    lawn(); for (let i = 0; i < 40; i++) { v.set((R() * 40) | 0, 1, (R() * 40) | 0, pick([B.tall_grass, B.flower_yellow])); }
    v.poi({ kind: 'plot', name: 'Free Building Plot', x: 20, y: 1, z: 1, spot: [20, 1, 5] });
  } else if (t === 'K') {
    lawn(); v.box(2, 0, 16, 37, 0, 37, B.farmland);
    for (let x = 3; x < 37; x++) for (let z = 17; z < 37; z++) if (x % 9 !== 2) v.set(x, 1, z, B.wheat);
    put(hall({ w: 14, d: 11, wall: 'red', band: 'white', floor: 'planks', win: 'glass', kind: 'farm', name: ['Greenacre Barn', 'Hillside Farm', 'Meadow Farm'][nameCount[key] % 3], fit: (q) => { for (let i = 0; i < 4; i++) q.obj('crate', 2 + i, 1, 8); q.obj('shop_counter', 6, 1, 6, 2); } }), 13, 2);
    tree(v, 5, 7, 1, B.leaves, 5); tree(v, 34, 7, 1, B.leaves_gold, 5);
  } else { // public halls & shops
    pave(); lampCorners();
    const rows = (type, q, x0, x1, z0, z1, dx, dz, rot = 0, y = 1) => { for (let z = z0; z <= z1; z += dz) for (let x = x0; x <= x1; x += dx) q.obj(type, x, y, z, rot); };
    const cfg = {
      H: { w: 34, d: 26, floors: 3, wall: 'white', band: 'red', kind: 'hospital', name: ['Reuteh General Hospital', 'Sunrise Clinic'][nameCount[key] % 2], fit: (q, m) => { q.obj('shop_counter', m - 1, 1, 9, 2); for (let f = 0; f < 3; f++) rows('hospital_bed', q, 3, 11, 14, 19, 4, 5, 0, 1 + f * 6); } },
      S: { w: 34, d: 24, floors: 2, wall: 'lemon', band: 'sky', floor: 'planks', kind: 'school', name: ['Maple Primary School', 'Brookside School'][nameCount[key] % 2], fit: (q) => { for (let f = 0; f < 2; f++) { rows('school_desk', q, 4, 13, 10, 16, 3, 2, 2, 1 + f * 6); q.obj('bookshelf', 24, 1 + f * 6, 5).obj('easel', 8, 1 + f * 6, 5); } } },
      U: { w: 36, d: 28, floors: 3, wall: 'brick_red', band: 'cream', floor: 'wood_floor', win: 'window_dark', kind: 'school', name: 'Reuteh University', fit: (q) => { for (let f = 0; f < 3; f++) { rows('school_desk', q, 4, 13, 12, 20, 3, 2, 2, 1 + f * 6); rows('bookshelf', q, 22, 30, 12, 20, 4, 4, 0, 1 + f * 6); } } },
      F: { w: 32, d: 22, wall: 'red', band: 'white', floor: 'grey', kind: 'fire', name: 'Fire Station 1', fit: (q) => { rows('cabinet', q, 3, 7, 18, 18, 2, 2, 2); } },
      L: { w: 32, d: 22, wall: 'navy', band: 'white', kind: 'police', name: 'Police Station', fit: (q, m) => { q.obj('shop_counter', m - 1, 1, 9, 2).obj('desk', 5, 1, 12).obj('desk', 9, 1, 12); } },
      B: { w: 32, d: 16, wall: 'steel', band: 'lemon', floor: 'pavement', kind: 'depot', name: ['Central Bus Station', 'Parcel Depot'][nameCount[key] % 2], fit: (q, m) => { rows('bench', q, 4, 24, 5, 5, 5, 3); rows('crate', q, 3, 8, 12, 12, 1, 1); } },
      D: { w: 34, d: 20, wall: 'charcoal', band: 'coral', floor: 'tile_check', win: 'glass', kind: 'dealer', name: ['Reuteh Motors', 'Torque Garage'][nameCount[key] % 2], fit: (q, m) => { q.obj('shop_counter', m - 1, 1, 9, 2); } },
      E: { w: 28, d: 20, wall: 'brick_sand', band: 'coral', floor: 'tile_check', win: 'glass', kind: 'restaurant', name: t === 'E' ? nm('E') : '', fit: (q, m) => { rows('dining_table', q, 3, 8, 4, 8, 5, 4); rows('dining_table', q, 20, 20, 4, 8, 5, 4); rows('chair', q, 5, 10, 4, 8, 5, 4, 1); q.obj('shop_counter', m - 1, 1, 9, 2); ['fridge', 'counter', 'stove', 'stove', 'counter', 'sink'].forEach((k, i) => q.obj(k, m - 4 + i, 1, 18, 2)); } },
      M: { w: 32, d: 24, wall: 'mint', band: 'forest', win: 'glass', kind: 'market', name: t === 'M' ? nm('M') : '', fit: (q, m) => { rows('shelf', q, 3, 11, 5, 17, 4, 3); rows('shelf', q, 20, 28, 5, 17, 4, 3); q.obj('shop_counter', m - 1, 1, 9, 2); } },
      W: { w: 28, d: 20, wall: 'lilac', band: 'pink', floor: 'marble', win: 'glass', kind: 'perfumery', name: 'Maison Reuteh Perfumery', fit: (q, m) => { rows('perfume_station', q, 3, 9, 6, 12, 5, 5); rows('shelf', q, 19, 23, 6, 12, 4, 5); q.obj('shop_counter', m - 1, 1, 9, 2); } },
      Q: { w: 30, d: 22, wall: 'planks', band: 'navy', floor: 'wood_floor', win: 'glass', kind: 'furniture', name: 'Nest & Co Home Store', fit: (q, m) => { q.obj('sofa', 3, 1, 5).obj('armchair', 7, 1, 5).obj('coffee_table', 3, 1, 7).obj('double_bed', 3, 1, 14).obj('wardrobe', 7, 1, 14).obj('dining_table', 22, 1, 5).obj('bookshelf', 22, 1, 14).obj('desk', 25, 1, 14).obj('shop_counter', m - 1, 1, 9, 2); } },
    }[t];
    const h = hall(cfg); put(h, (40 - h.w) >> 1, 'DB'.includes(t) ? 16 : 7);
    if (!'DB'.includes(t)) { tree(v, 5, 36, 1, B.leaves, 4); tree(v, 34, 36, 1, B.leaves, 4); }
  }
  lotCache.set(key, v);
  return v;
}

// ---------------------------------------------------------------- terrain
const sm = (t) => t * t * (3 - 2 * t);
function vnoise(x, z, s) {
  const xi = Math.floor(x), zi = Math.floor(z), u = sm(x - xi), w = sm(z - zi);
  const a = hash2(xi, zi, s), b = hash2(xi + 1, zi, s), c = hash2(xi, zi + 1, s), d = hash2(xi + 1, zi + 1, s);
  return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
}
const step01 = (a, b, x) => sm(Math.max(0, Math.min(1, (x - a) / (b - a))));

/** y of the topmost solid terrain block. */
export function terrainHeight(x, z, seed) {
  const out = Math.max(C0 - 6 - x, x - C1 - 4, C0 - 6 - z, z - C1 - 4, 0);
  if (!out) return GROUND - 1;
  const t = step01(0, 70, out);
  const n = vnoise(x / 70, z / 70, seed) * 0.65 + vnoise(x / 28, z / 28, seed + 1) * 0.25 + vnoise(x / 11, z / 11, seed + 2) * 0.1;
  const north = step01(-200, -360, z), h = GROUND - 1 + t * ((n - 0.36) * 34 + north * n * n * 60);
  const sea = step01(236, 292, z), island = Math.max(0, vnoise(x / 40, z / 40, seed + 3) - 0.62) * 46 * step01(300, 330, z);
  return Math.max(4, Math.min(WORLD_H - 14, Math.round(h * (1 - sea) + (11 + island) * sea)));
}
function forest(x, z, seed) { return vnoise(x / 45, z / 45, seed + 9); }

/** Fill one 16x96x16 column (all six chunks). */
export function genColumn(cx, cz, seed) {
  const a = new Uint16Array(256 * WORLD_H), X0 = cx * 16, Z0 = cz * 16;
  for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
    const x = X0 + lx, z = Z0 + lz, h = terrainHeight(x, z, seed);
    const city = x >= C0 && x < C1 && z >= C0 && z < C1;
    const beach = h <= SEA + 1, alpine = h > 58;
    for (let y = 0; y < h - 3; y++) a[idx(lx, y, lz)] = B.stone;
    for (let y = Math.max(0, h - 3); y < h; y++) a[idx(lx, y, lz)] = beach ? B.sand : B.dirt;
    a[idx(lx, h, lz)] = beach ? B.sand : alpine ? B.snow : h > 50 ? B.stone : B.grass;
    for (let y = h + 1; y <= SEA; y++) a[idx(lx, y, lz)] = B.water;
    if (city) a[idx(lx, GROUND - 1, lz)] = street(x, z);
    else if (!beach && !alpine && h < 50) { const r = hash2(x, z, seed + 4); if (r < 0.05) a[idx(lx, h + 1, lz)] = r < 0.034 ? B.tall_grass : r < 0.04 ? B.flower_red : r < 0.045 ? B.flower_yellow : B.flower_purple; }
  }
  // lots
  for (let cj = Math.floor((Z0 - 49) / CELL); cj <= Math.floor((Z0 + 15) / CELL); cj++) for (let ci = Math.floor((X0 - 49) / CELL); ci <= Math.floor((X0 + 15) / CELL); ci++) {
    if (!lotType(ci, cj)) continue;
    const ox = ci * CELL + LOT_OFF, oz = cj * CELL + LOT_OFF;
    if (ox > X0 + 15 || ox + LOT <= X0 || oz > Z0 + 15 || oz + LOT <= Z0) continue;
    const v = buildLot(ci, cj);
    for (let z = Math.max(oz, Z0); z < Math.min(oz + LOT, Z0 + 16); z++) for (let x = Math.max(ox, X0); x < Math.min(ox + LOT, X0 + 16); x++)
      for (let y = 0; y < v.h; y++) { const id = v.blocks[v.i(x - ox, y, z - oz)]; if (id) a[idx(x - X0, GROUND - 1 + y, z - Z0)] = id; }
  }
  // wild trees: one candidate per 7x7 cell, stamped across column borders
  for (let gz = Math.floor((Z0 - 3) / 7); gz <= Math.floor((Z0 + 18) / 7); gz++) for (let gx = Math.floor((X0 - 3) / 7); gx <= Math.floor((X0 + 18) / 7); gx++) {
    const r = hash2(gx, gz, seed + 6), tx = gx * 7 + ((r * 971) % 6 | 0), tz = gz * 7 + ((r * 577) % 6 | 0);
    if (tx > C0 - 5 && tx < C1 + 5 && tz > C0 - 5 && tz < C1 + 5) continue;
    if (hash2(gx, gz, seed + 7) > forest(tx, tz, seed) * 1.15 - 0.15) continue;
    const h = terrainHeight(tx, tz, seed);
    if (h <= SEA + 1 || h > 54) continue;
    const pine = h > 36, th = pine ? 8 : 5 + ((r * 3) | 0), lf = pine ? B.hedge : r > 0.93 ? B.leaves_gold : B.leaves;
    const put = (x, y, z, id, over) => { const lx = x - X0, lz = z - Z0; if (lx < 0 || lz < 0 || lx > 15 || lz > 15) return; const k = idx(lx, y, lz); if (over || !a[k] || a[k] > 57) a[k] = id; };
    for (let y = pine ? 2 : th - 2; y <= th + 1; y++) {
      const rad = pine ? Math.max(0, Math.round((th + 1 - y) / 2.4)) : y >= th ? 1 : 2;
      for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) if (rad < 2 || Math.abs(dx) + Math.abs(dz) < rad * 2) put(tx + dx, h + y, tz + dz, lf);
    }
    for (let y = 1; y < th; y++) put(tx, h + y, tz, B.log, true);
  }
  return a;
}
const mod = (n, m) => ((n % m) + m) % m;
function street(x, z) {
  const lx = mod(x, CELL), lz = mod(z, CELL), rx = lx < 8, rz = lz < 8;
  if (!rx && !rz) return lx >= 10 && lx < 50 && lz >= 10 && lz < 50 ? B.grass : B.pavement;
  if (rx && rz) return B.asphalt;
  const along = rx ? lz : lx, across = rx ? lx : lz;
  if (along === 9 || along === 10 || along === 49 || along === 50) return across & 1 ? B.crosswalk : B.asphalt;
  return (across === 3 || across === 4) && along % 6 < 3 && across === 3 ? B.road_line : B.asphalt;
}

let city;
/** All generated objects and points of interest in world coordinates. Object ids are stable: g<lot>.<n>. */
export function cityContents() {
  if (city) return city;
  const objects = [], pois = [];
  for (let cj = CITY_MIN; cj <= CITY_MAX; cj++) for (let ci = CITY_MIN; ci <= CITY_MAX; ci++) {
    const v = buildLot(ci, cj), ox = ci * CELL + LOT_OFF, oz = cj * CELL + LOT_OFF, y = GROUND - 1, k = `${ci + 4}${cj + 4}`;
    v.objects.forEach((o, n) => objects.push({ ...o, id: `g${k}.${n}`, x: o.x + ox, y: o.y + y, z: o.z + oz }));
    v.pois.forEach((p, n) => pois.push({ ...p, id: `p${k}.${n}`, x: p.x + ox, y: p.y + y, z: p.z + oz, spot: [p.spot[0] + ox, p.spot[1] + y, p.spot[2] + oz] }));
  }
  return (city = { objects, pois });
}
export const SPAWN = [ -CELL + LOT_OFF + 20.5, GROUND, LOT_OFF + 7.5 ];
/** With city protection on, only free plots and the wilds can be edited. */
export function isProtected(x, z) {
  if (x < C0 || x >= C1 || z < C0 || z >= C1) return false;
  const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL), lx = mod(x, CELL), lz = mod(z, CELL);
  return !(lotType(ci, cj) === 'G' && lx >= 10 && lx < 50 && lz >= 10 && lz < 50);
}

/** Pavement route between two points in the city, as [x,z] corners. */
export function walkRoute(ax, az, bx, bz) {
  const side = (v) => { const c = Math.floor(v / CELL) * CELL, l = v - c; return l < 30 ? c + 9 : c + 51; };
  const za = side(az), zb = side(bz), vx = side(bx);
  const pts = [[ax, az], [ax, za], [vx, za], [vx, zb], [bx, zb], [bx, bz]];
  return pts.filter((p, i) => !i || Math.abs(p[0] - pts[i - 1][0]) + Math.abs(p[1] - pts[i - 1][1]) > 0.01);
}
