// Greedy mesher for one 16 x H x 16 column. Runs in a worker (or on the main thread as a fallback).
// Input: blocks padded by one cell on every side: index (x+1) + (z+1)*18 + (y+1)*324.
// Output vertex: position u8x4, data u8x4 = [u, v, texture layer, ao | glow<<2 | face<<4].
import { BLOCKS, OPAQUE, LAYERS } from '../../shared/blocks.js';

const PASS = new Uint8Array(1024), GLOW = new Uint8Array(1024), CROSS = new Uint8Array(1024);
for (const b of BLOCKS) if (b) { PASS[b.id] = { opaque: 0, glass: 1, water: 2, cut: 3 }[b.pass]; GLOW[b.id] = b.glow ? 1 : b.nightGlow ? 2 : 0; CROSS[b.id] = b.shape === 'cross' ? 1 : 0; }
const STR = [1, 324, 18]; // x, y, z strides

export function meshColumn(P, height) {
  const out = [0, 1, 2, 3].map(() => ({ p: [], d: [], i: [], n: 0 })), size = [16, height, 16];
  const quad = (o, c, data, flip, rev) => {
    for (let k = 0; k < 4; k++) { o.p.push(c[k][0], c[k][1], c[k][2], 0); o.d.push(data[k][0], data[k][1], data[k][2], data[k][3]); }
    const q = flip ? [1, 2, 3, 1, 3, 0] : [0, 1, 2, 0, 2, 3];
    for (let k = 0; k < 6; k++) o.i.push(o.n + (rev ? q[5 - k] : q[k]));
    o.n += 4;
  };
  const mask = new Int32Array(16 * 128);
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3, U = STR[u], V = STR[v], D = STR[d], nu = size[u], nv = size[v];
    for (let side = 0; side < 2; side++) {
      const N = side ? D : -D, face = d * 2 + side, tex = d === 1 ? (side ? 0 : 2) : 1;
      for (let s = 0; s < size[d]; s++) {
        let any = false;
        const base = 1 + 18 + 324 + s * D;
        for (let b = 0; b < nv; b++) for (let a = 0; a < nu; a++) {
          const i = base + a * U + b * V, id = P[i], m = a + b * nu;
          mask[m] = 0;
          if (!id || CROSS[id]) continue;
          const j = i + N, nb = P[j];
          if (OPAQUE[nb] || nb === id) continue;
          let ao = 255;
          if (OPAQUE[id]) {
            const l = OPAQUE[P[j - U]], r = OPAQUE[P[j + U]], f = OPAQUE[P[j - V]], g = OPAQUE[P[j + V]];
            const c = (x, y, q) => (x && y ? 0 : 3 - x - y - OPAQUE[P[q]]);
            ao = c(l, f, j - U - V) | (c(r, f, j + U - V) << 2) | (c(r, g, j + U + V) << 4) | (c(l, g, j - U + V) << 6);
          }
          mask[m] = (LAYERS[id * 3 + tex] + 1) | (ao << 8) | (GLOW[id] << 16) | (PASS[id] << 18);
          any = true;
        }
        if (!any) continue;
        for (let b = 0; b < nv; b++) for (let a = 0; a < nu;) {
          const k = mask[a + b * nu];
          if (!k) { a++; continue; }
          const a0 = (k >> 8) & 3, a1 = (k >> 10) & 3, a2 = (k >> 12) & 3, a3 = (k >> 14) & 3;
          let w = 1, h = 1;
          if (a0 === a1 && a3 === a2) while (a + w < nu && mask[a + w + b * nu] === k) w++;
          if (a0 === a3 && a1 === a2) grow: while (b + h < nv) { for (let q = 0; q < w; q++) if (mask[a + q + (b + h) * nu] !== k) break grow; h++; }
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[a + x + (b + y) * nu] = 0;
          const c = [[a, b], [a + w, b], [a + w, b + h], [a, b + h]].map(([p, q]) => { const r = [0, 0, 0]; r[d] = s + side; r[u] = p; r[v] = q; return r; });
          const L = (k & 255) - 1, gl = (k >> 16) & 3, uv = [[0, 0], [w, 0], [w, h], [0, h]], aos = [a0, a1, a2, a3];
          const data = uv.map(([p, q], n) => [d === 2 ? p : q, d === 2 ? q : p, L, aos[n] | (gl << 2) | (face << 4)]);
          quad(out[(k >> 18) & 3], c, data, a0 + a2 < a1 + a3, !side);
          a += w;
        }
      }
    }
  }
  for (let y = 0; y < height; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const id = P[x + 1 + (z + 1) * 18 + (y + 1) * 324];
    if (!CROSS[id]) continue;
    const L = LAYERS[id * 3 + 1], w = 3 | (3 << 4), D4 = [[0, 0, L, w], [1, 0, L, w], [1, 1, L, w], [0, 1, L, w]];
    quad(out[3], [[x, y, z], [x + 1, y, z + 1], [x + 1, y + 1, z + 1], [x, y + 1, z]], D4, false, false);
    quad(out[3], [[x + 1, y, z], [x, y, z + 1], [x, y + 1, z + 1], [x + 1, y + 1, z]], D4, false, false);
  }
  return out.map(o => (o.n ? { p: new Uint8Array(o.p), d: new Uint8Array(o.d), i: o.n > 65535 ? new Uint32Array(o.i) : new Uint16Array(o.i) } : null));
}
