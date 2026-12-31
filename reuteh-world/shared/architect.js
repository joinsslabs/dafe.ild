// Parametric structures. The same generator furnishes the city's houses and powers the in-game House Maker.
import { Volume } from './volume.js';
import { B } from './blocks.js';
import { clamp } from './constants.js';

export const HOUSE_DEFAULTS = { w: 12, d: 10, floors: 1, wall: 'white', trim: 'planks_dark', floor: 'wood_floor', roof: 'roof_slate', style: 'gable', furnish: true, garden: true, pool: false };

/** Front door faces -z. One margin block all round for eaves; garden adds a front yard. */
export function makeHouse(opts = {}) {
  const o = { ...HOUSE_DEFAULTS, ...opts };
  const w = clamp(o.w | 0, 9, 28), d = clamp(o.d | 0, 8, 24), floors = clamp(o.floors | 0, 1, 6);
  const wall = B[o.wall] ?? B.white, trim = B[o.trim] ?? B.planks_dark, floor = B[o.floor] ?? B.wood_floor, roof = B[o.roof] ?? B.roof_slate;
  const yard = o.garden ? 5 : 1, back = o.pool ? 8 : 1, H = 5;
  const roofH = o.style === 'gable' ? Math.ceil((d + 2) / 2) + 1 : 3;
  const v = new Volume(w + 2, floors * H + 1 + roofH, d + yard + back);
  const x0 = 1, z0 = yard, x1 = w, z1 = z0 + d - 1, mid = x0 + (w >> 1);

  if (o.garden || o.pool) v.box(0, 0, 0, v.w - 1, 0, v.d - 1, B.grass);
  if (o.garden) {
    v.box(mid, 0, 0, mid, 0, z0 - 1, B.pavement);
    for (let x = 0; x < v.w; x++) if (x !== mid) v.obj('fence', x, 1, 0, 0);
    for (let x = x0; x <= x1; x += 2) if (Math.abs(x - mid) > 1) v.set(x, 1, z0 - 1, [B.flower_red, B.flower_yellow, B.flower_purple][x % 3]);
    v.obj('mailbox', mid + 1, 1, 1, 2);
  }
  for (let f = 0; f < floors; f++) {
    const y = f * H;
    v.box(x0, y, z0, x1, y, z1, floor).walls(x0, y, z0, x1, y, z1, f ? trim : floor);
    v.walls(x0, y + 1, z0, x1, y + H - 1, z1, wall);
    for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) v.box(cx, y + 1, cz, cx, y + H - 1, cz, trim);
    // windows: pairs along every wall
    for (let x = x0 + 2; x < x1 - 1; x += 4) for (const z of [z0, z1]) {
      if (z === z0 && f === 0 && x <= mid + 1 && x + 1 >= mid - 1) continue;
      v.box(x, y + 2, z, x + 1, y + 3, z, B.glass);
    }
    for (let z = z0 + 2; z < z1 - 1; z += 4) for (const x of [x0, x1]) v.box(x, y + 2, z, x, y + 3, z + 1, B.glass);
  }
  v.box(mid, 1, z0, mid, 2, z0, 0).obj('door', mid, 1, z0, 2);
  v.set(mid, 3, z0, trim);

  // stairs along the back wall, one block per step (characters step up automatically)
  for (let f = 0; f < floors - 1; f++) {
    const y = f * H, zs = z1 - 1;
    for (let i = 0; i < 4; i++) {
      const x = f & 1 ? x1 - 1 - i : x0 + 1 + i;
      v.box(x, y + 1, zs, x, y + 1 + i, zs, trim).set(x, y + H, zs, 0);
    }
  }

  const top = floors * H;
  v.box(x0, top, z0, x1, top, z1, trim);
  if (o.style === 'gable') {
    for (let i = 0; i <= (d + 1) >> 1; i++) {
      const za = z0 - 1 + i, zb = z1 + 1 - i;
      if (za > zb) break;
      v.box(x0 - 1, top + i, za, x1 + 1, top + i, za, roof).box(x0 - 1, top + i, zb, x1 + 1, top + i, zb, roof);
      if (i) for (const x of [x0, x1]) v.box(x, top + i, za + 1, x, top + i, zb - 1, wall);
    }
  } else {
    v.box(x0 - 1, top, z0 - 1, x1 + 1, top, z1 + 1, roof).walls(x0 - 1, top + 1, z0 - 1, x1 + 1, top + 1, z1 + 1, roof);
  }

  if (o.furnish) {
    const X = x1 - 1; // inner right column
    // kitchen on the right wall, living room on the left
    ['fridge', 'counter', 'stove', 'sink'].forEach((t, i) => { if (z0 + 2 + i < z1 - 1) v.obj(t, X, 1, z0 + 2 + i, 1); });
    v.obj('tv', x0 + 2, 1, z0 + 1, 0).obj('sofa', x0 + 1, 1, z0 + 4, 2).obj('rug', x0 + 1, 1, z0 + 2, 0);
    if (w >= 11) v.obj('dining_table', X - 4, 1, z0 + 3, 0).obj('chair', X - 5, 1, z0 + 3, 3).obj('chair', X - 2, 1, z0 + 4, 1);
    v.obj('ceiling_lamp', mid, H - 1, z0 + (d >> 1), 0).obj('plant', X, 1, z0 + 1, 0);
    const bedroom = (y, bx) => { v.obj('double_bed', bx, y, z0 + 1, 0).obj('floor_lamp', bx + 2, y, z0 + 1, 0); };
    if (floors === 1) v.obj('bed', x0 + 1, 1, z1 - 2, 0).obj('floor_lamp', x0 + 2, 1, z1 - 1, 0).obj('wardrobe', x0 + 4, 1, z1 - 1, 2);
    for (let f = 1; f < floors; f++) {
      const y = f * H + 1;
      if (f === 1) { bedroom(y, x0 + 1); v.obj('wardrobe', x0 + 5, y, z0 + 1, 0).obj('shower', X, y, z0 + 1, 3).obj('toilet', X, y, z0 + 2, 1).obj('bookshelf', X, y, z0 + 4, 1); }
      else v.obj('desk', x0 + 2, y, z0 + 1, 0).obj('chair', x0 + 2, y, z0 + 2, 2).obj('sofa', X - 3, y, z0 + 1, 0).obj('palm', X, y, z0 + 1, 0);
      v.obj('ceiling_lamp', mid, f * H + H - 1, z0 + (d >> 1), 0);
    }
  }
  if (o.pool) {
    const pz = z1 + 2, px = x0 + 1;
    v.box(px, 0, pz, x1 - 1, 0, v.d - 1, B.tile).box(px + 1, 0, pz + 1, x1 - 2, 0, v.d - 2, B.water);
  }
  v.door = [mid, 1, z0];
  return v;
}

const WORDS = {
  wall: { white: 'white', cream: 'cream', coral: 'coral', orange: 'coral', pink: 'pink', blue: 'sky', sky: 'sky', mint: 'mint', yellow: 'lemon', lemon: 'lemon', purple: 'lilac', lilac: 'lilac', red: 'red', navy: 'navy', green: 'forest', black: 'charcoal', grey: 'grey', gray: 'grey', concrete: 'grey', brick: 'brick_red', stone: 'stone', wood: 'planks', wooden: 'planks', marble: 'marble' },
  num: { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, single: 1, double: 2, triple: 3 },
};
/** Smart Building Assistant: rule-based text -> house options. Offline, predictable, no user text leaves the game. */
export function describeHouse(text) {
  const t = String(text).toLowerCase().slice(0, 200), o = {};
  const num = (s) => WORDS.num[s] ?? parseInt(s, 10);
  const fl = t.match(/(\d+|one|two|three|four|five|six|single|double|triple)[\s-]*(?:floor|stor)/);
  if (fl) o.floors = num(fl[1]);
  const size = t.match(/(\d+)\s*(?:x|by|×)\s*(\d+)/);
  if (size) { o.w = +size[1]; o.d = +size[2]; }
  else if (/mansion|huge|villa/.test(t)) Object.assign(o, { w: 24, d: 16, floors: o.floors ?? 3 });
  else if (/big|large/.test(t)) Object.assign(o, { w: 18, d: 13, floors: o.floors ?? 2 });
  else if (/small|tiny|cabin|cottage/.test(t)) Object.assign(o, { w: 9, d: 8 });
  const roof = t.match(/(red|blue|green|grey|gray|slate|black)\s+roof/);
  if (roof) o.roof = { red: 'roof_red', blue: 'roof_blue', green: 'roof_green' }[roof[1]] ?? 'roof_slate';
  for (const w of t.replace(/(red|blue|green|grey|gray|slate|black)\s+roof/, '').split(/[^a-z]+/)) if (WORDS.wall[w]) { o.wall = w === 'brick' && /white brick/.test(t) ? 'brick_white' : WORDS.wall[w]; if (w === 'brick') break; }
  if (/flat|modern/.test(t)) o.style = 'flat';
  if (/gable|pitched|cosy|cozy|cottage/.test(t)) o.style = 'gable';
  if (/pool|swimming/.test(t)) o.pool = true;
  if (/no garden|without (a )?garden/.test(t)) o.garden = false;
  if (/empty|unfurnished/.test(t)) o.furnish = false;
  return { ...HOUSE_DEFAULTS, ...o };
}

/** Straight-shaft tower with a lobby, lift and rooftop. Front faces -z. */
export function tower({ w = 20, d = 20, floors = 10, wall = 'white', win = 'window', accent = 'steel', style = 0, name, kind = 'office' }) {
  const H = 5, v = new Volume(w, floors * H + 8, d), A = B[wall], N = B[win], C = B[accent];
  for (let f = 0; f < floors; f++) {
    const y = f * H;
    v.box(0, y, 0, w - 1, y, d - 1, f ? B.grey : B.marble).walls(0, y, 0, w - 1, y, d - 1, A).walls(0, y + 1, 0, w - 1, y + 4, d - 1, style === 1 ? A : N);
    if (style === 0) v.walls(0, y + 1, 0, w - 1, y + 1, d - 1, A);
    if (style === 1) { // punched windows
      for (let x = 2; x < w - 2; x += 3) v.box(x, y + 2, 0, x + 1, y + 3, 0, N).box(x, y + 2, d - 1, x + 1, y + 3, d - 1, N);
      for (let z = 2; z < d - 2; z += 3) v.box(0, y + 2, z, 0, y + 3, z + 1, N).box(w - 1, y + 2, z, w - 1, y + 3, z + 1, N);
    }
    if (style === 2) for (let x = 0; x < w; x += 4) v.box(x, y, 0, x, y + 4, 0, C).box(x, y, d - 1, x, y + 4, d - 1, C);
    v.obj('lift', w - 4, y + 1, d - 2, 2);
    v.obj('ceiling_lamp', w >> 1, y + 4, d >> 1, 0);
    if (f && kind === 'office') v.obj('desk', 3, y + 1, 3, 0).obj('chair', 3, y + 1, 4, 2).obj('desk', 7, y + 1, 3, 0).obj('chair', 7, y + 1, 4, 2).obj('palm', 1, y + 1, 1, 0);
    if (f && kind === 'home') v.obj('double_bed', 2, y + 1, 1, 0).obj('sofa', 2, y + 1, d - 2, 2).obj('stove', w - 2, y + 1, 4, 1).obj('fridge', w - 2, y + 1, 5, 1).obj('counter', w - 2, y + 1, 3, 1).obj('dining_table', 7, y + 1, 6, 0);
  }
  for (const [x, z] of [[0, 0], [w - 1, 0], [0, d - 1], [w - 1, d - 1]]) v.box(x, 0, z, x, floors * H, z, C);
  const top = floors * H, m = w >> 1;
  v.box(0, top, 0, w - 1, top, d - 1, B.grey).walls(0, top + 1, 0, w - 1, top + 1, d - 1, A);
  v.box(3, top + 1, 3, 7, top + 3, 7, C).box(5, top + 4, 5, 5, top + 7, 5, B.neon_cyan);
  v.obj('lift', w - 4, top + 1, d - 2, 2).obj('bench', m, top + 1, 2, 2);
  // glazed lobby entrance
  v.box(m - 2, 1, 0, m + 1, 3, 0, B.glass).box(m - 1, 1, 0, m, 3, 0, 0).box(m - 3, 4, 0, m + 2, 4, 0, B.lamp);
  v.obj('sofa', 2, 1, 4, 3).obj('palm', 1, 1, 1, 0).obj('shop_counter', m - 1, 1, 6, 2).obj('rug', m - 1, 1, 3, 0);
  v.poi({ kind, name, x: m, y: 1, z: 0, spot: [m, 1, 8] });
  return v;
}

/** Low public building: big rooms, sign colour band, furnished by `fit`. Front faces -z. */
export function hall({ w = 30, d = 22, floors = 1, wall = 'white', band = 'red', floor = 'tile', win = 'glass_tint', kind, name, fit }) {
  const H = 6, v = new Volume(w, floors * H + 6, d), A = B[wall], C = B[band], m = w >> 1;
  for (let f = 0; f < floors; f++) {
    const y = f * H;
    v.box(0, y, 0, w - 1, y, d - 1, B[floor]).walls(0, y + 1, 0, w - 1, y + 5, d - 1, A).walls(0, y + 5, 0, w - 1, y + 5, d - 1, C);
    for (let x = 2; x < w - 3; x += 5) v.box(x, y + 2, 0, x + 2, y + 4, 0, B[win]).box(x, y + 2, d - 1, x + 2, y + 4, d - 1, B[win]);
    for (let z = 3; z < d - 3; z += 5) v.box(0, y + 2, z, 0, y + 4, z + 2, B[win]).box(w - 1, y + 2, z, w - 1, y + 4, z + 2, B[win]);
    for (let x = 5; x < w - 2; x += 10) v.obj('ceiling_lamp', x, y + 5, d >> 1, 0);
    if (floors > 1) v.obj('lift', w - 4, y + 1, d - 2, 2);
  }
  v.box(0, floors * H, 0, w - 1, floors * H, d - 1, B.grey).walls(0, floors * H + 1, 0, w - 1, floors * H + 1, d - 1, A);
  v.box(m - 3, 1, 0, m + 2, 4, 0, B.glass).box(m - 1, 1, 0, m, 3, 0, 0);
  v.poi({ kind, name, x: m, y: 1, z: 0, spot: [m, 1, 7] });
  fit?.(v, m);
  return v;
}
