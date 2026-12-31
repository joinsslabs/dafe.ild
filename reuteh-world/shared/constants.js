// World-wide engineering constants, shared by client and server.
export const CHUNK = 16;
export const WORLD_H = 96;               // blocks (6 vertical chunks)
export const CHUNKS_Y = WORLD_H / CHUNK;
export const WORLD_R = 384;              // world spans [-R, R) on x and z
export const GROUND = 24;                // standing height in the city
export const SEA = 20;
export const GEN_VERSION = 1;            // bump when worldgen output changes; stored per world

export const DAY_SECONDS = 1200;         // one in-game day, in real seconds
export const PLAYER = { w: 0.6, h: 1.75, eye: 1.6, walk: 4.6, run: 7.6, fly: 14, jump: 8.2, gravity: 24, step: 1.05 };
export const REACH_USE = 6;
export const REACH_BUILD = 72;
export const MAX_OPS = 12000;             // block changes allowed in one edit command
export const MAX_OBJS = 200;
export const AOI = 128;                  // area of interest radius for entities

export const colKey = (cx, cz) => cx + ',' + cz;
export const inWorld = (x, y, z) => x >= -WORLD_R && x < WORLD_R && z >= -WORLD_R && z < WORLD_R && y >= 0 && y < WORLD_H;
/** index inside a 16x96x16 column; each 4096-slice is one 16^3 chunk */
export const idx = (lx, y, lz) => lx + lz * 16 + y * 256;

export function hash2(x, z, s = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Hour of day [0,24) from the shared world clock (seconds). */
export const hourOf = (clock) => (((clock / DAY_SECONDS) * 24) % 24 + 24) % 24;
export function weatherOf(clock, seed) {
  if (clock < DAY_SECONDS) return 'clear'; // a sunny first day
  const n = hash2(Math.floor(clock / 300), 77, seed);
  return n < 0.62 ? 'clear' : n < 0.82 ? 'cloudy' : 'rain';
}
