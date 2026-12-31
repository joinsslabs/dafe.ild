import { PLAYER } from './constants.js';
/**
 * Swept-by-substep AABB character controller. `solid(x,y,z)` answers for block cells,
 * `boxes(minx,miny,minz,maxx,maxy,maxz)` returns object boxes that overlap a region.
 */
export function hits(world, x, y, z, w = PLAYER.w, h = PLAYER.h) {
  const r = w / 2, x0 = x - r, x1 = x + r, z0 = z - r, z1 = z + r, y1 = y + h;
  for (let by = Math.floor(y); by < y1; by++) for (let bz = Math.floor(z0); bz < z1; bz++) for (let bx = Math.floor(x0); bx < x1; bx++) if (world.solid(bx, by, bz)) return true;
  for (const b of world.boxes(x0, y, z0, x1, y1, z1)) if (b[0] < x1 && b[3] > x0 && b[1] < y1 && b[4] > y && b[2] < z1 && b[5] > z0) return true;
  return false;
}
export function moveBody(world, p, v, dt, { step = PLAYER.step, w = PLAYER.w, h = PLAYER.h } = {}) {
  const out = { ground: false, wall: false };
  const n = Math.max(1, Math.ceil((Math.hypot(v[0], v[1], v[2]) * dt) / 0.35));
  const stuck = hits(world, p[0], p[1], p[2], w, h);
  if (stuck) { // someone built on us: rise to free space
    for (let i = 1; i <= 40; i++) if (!hits(world, p[0], Math.floor(p[1]) + i * .5, p[2], w, h)) { p[1] = Math.floor(p[1]) + i * .5; break; }
  }
  for (let i = 0; i < n; i++) {
    const dy = (v[1] * dt) / n;
    if (dy) {
      if (!hits(world, p[0], p[1] + dy, p[2], w, h)) p[1] += dy;
      else {
        let lo = 0, hi = 1; // settle exactly on the surface
        for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (hits(world, p[0], p[1] + dy * m, p[2], w, h)) hi = m; else lo = m; }
        p[1] += dy * lo;
        if (dy < 0) { out.ground = true; const r = Math.round(p[1]); if (Math.abs(r - p[1]) < 0.01 && !hits(world, p[0], r, p[2], w, h)) p[1] = r; }
        v[1] = 0;
      }
    }
    for (const a of [0, 2]) {
      const d = (v[a] * dt) / n;
      if (!d) continue;
      const q = [p[0], p[1], p[2]]; q[a] += d;
      if (!hits(world, q[0], q[1], q[2], w, h)) { p[a] = q[a]; continue; }
      let up = 0;
      const grounded = out.ground || hits(world, p[0], p[1] - 0.06, p[2], w, h);
      if (step && grounded) for (let s = 0.25; s <= step + .001; s += 0.2) if (!hits(world, q[0], q[1] + s, q[2], w, h) && !hits(world, p[0], p[1] + s, p[2], w, h)) { up = s; break; }
      if (up) { p[a] = q[a]; p[1] += up; } else { out.wall = true; v[a] = 0; }
    }
  }
  if (!out.ground && v[1] <= 0) out.ground = hits(world, p[0], p[1] - 0.03, p[2], w, h);
  return out;
}
/** Voxel ray walk. Returns {x,y,z,nx,ny,nz,t} for the first cell where test() is true. */
export function raycast(test, o, d, max) {
  let x = Math.floor(o[0]), y = Math.floor(o[1]), z = Math.floor(o[2]);
  const s = d.map(Math.sign), inv = d.map(v => (v ? Math.abs(1 / v) : Infinity));
  const t = [0, 1, 2].map(i => (d[i] > 0 ? (Math.floor(o[i]) + 1 - o[i]) * inv[i] : d[i] < 0 ? (o[i] - Math.floor(o[i])) * inv[i] : Infinity));
  let n = [0, 0, 0], dist = 0;
  while (dist <= max) {
    if (test(x, y, z)) return { x, y, z, nx: n[0], ny: n[1], nz: n[2], t: dist };
    const a = t[0] < t[1] ? (t[0] < t[2] ? 0 : 2) : t[1] < t[2] ? 1 : 2;
    dist = t[a]; t[a] += inv[a]; n = [0, 0, 0]; n[a] = -s[a];
    if (a === 0) x += s[0]; else if (a === 1) y += s[1]; else z += s[2];
  }
  return null;
}
export function rayBox(o, d, b) {
  let t0 = 0, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < b[i] || o[i] > b[i + 3]) return null; continue; }
    let a = (b[i] - o[i]) / d[i], c = (b[i + 3] - o[i]) / d[i];
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, c);
    if (t0 > t1) return null;
  }
  return t0;
}
