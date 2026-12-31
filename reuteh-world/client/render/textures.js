// Every block texture is painted here at start-up: original art, no downloads, one array texture.
import * as THREE from 'three';
import { TEXTURES } from '../../shared/blocks.js';
import { rng } from '../../shared/constants.js';

export const T = 32;
const rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const shade = (c, k) => c.map(v => Math.max(0, Math.min(255, v * k)));
export const mainColor = (spec) => { const p = spec.split(':'); return p[1]; };

function paint(spec) {
  const [kind, c1, c2] = spec.split(':'), A = rgb(c1), Bc = c2 ? rgb(c2) : shade(A, 0.8), R = rng([...spec].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7));
  const d = new Uint8Array(T * T * 4);
  const px = (x, y, c, a = 255) => { x &= 31; y &= 31; const i = (y * T + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = a; };
  const rect = (x, y, w, h, c, a) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) px(i, j, c, a); };
  const each = (f, a) => { for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const c = f(x, y); if (c) px(x, y, c, a); } };
  const noise = (c, n, size = 2) => { const g = Array.from({ length: 256 }, () => 1 - n / 2 + R() * n); each((x, y) => shade(c, g[((y / size) & 15) * 16 + ((x / size) & 15)])); };
  const edge = (k = 1.06, j = 0.92) => { for (let i = 0; i < T; i++) for (const [x, y, m] of [[i, 31, k], [0, i, k], [i, 0, j], [31, i, j]]) { const o = (y * T + x) * 4; px(x, y, shade([d[o], d[o + 1], d[o + 2]], m), d[o + 3]); } };
  const P = {
    speck: () => { noise(A, 0.13, 4); for (let i = 0; i < 26; i++) rect((R() * 30) | 0, (R() * 30) | 0, 2, 2, shade(A, R() < .5 ? 0.88 : 1.1)); },
    flat: () => { noise(A, 0.04); }, slab: () => { noise(A, 0.06, 4); edge(1.06, 0.86); },
    grass: () => { noise(A, 0.12, 4); for (let i = 0; i < 40; i++) { const x = (R() * 32) | 0, y = (R() * 32) | 0; rect(x, y, 1, 3, shade(A, R() < .5 ? 0.86 : 1.13)); } },
    grass_side: () => { noise(Bc, 0.13, 4); for (let x = 0; x < T; x += 2) rect(x, 31 - 5 - ((R() * 5) | 0), 2, 12, shade(A, 0.92 + R() * .12)); },
    plaster: () => { noise(A, 0.035, 4); edge(1.03, 0.95); },
    brick: () => { rect(0, 0, 32, 32, Bc); for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) { const s = shade(A, 0.9 + R() * 0.2), x = c * 16 + (r & 1 ? 8 : 0); rect(x + 1, r * 8 + 1, 14, 6, s); rect(x + 1, r * 8 + 6, 14, 1, shade(s, 1.1)); } },
    planks: () => { for (let r = 0; r < 4; r++) { const s = shade(A, 0.93 + R() * 0.13); rect(0, r * 8, 32, 8, s); for (let i = 0; i < 5; i++) rect((R() * 32) | 0, r * 8 + 2 + ((R() * 4) | 0), 5 + ((R() * 8) | 0), 1, shade(s, 0.93)); rect(0, r * 8, 32, 1, shade(s, 0.76)); rect((R() * 32) | 0, r * 8, 1, 8, shade(s, 0.76)); } },
    parquet: () => { for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) { const s = shade(A, 0.92 + R() * 0.15), x = c * 16 + r * 8; rect(x, r * 8, 16, 8, s); rect(x, r * 8, 16, 1, shade(s, 0.86)); rect(x, r * 8, 1, 8, shade(s, 0.86)); } },
    bark: () => { for (let x = 0; x < T; x += 2) { const s = shade(A, 0.8 + R() * 0.35); rect(x, 0, 2, 32, s); rect(x, (R() * 32) | 0, 2, 4, shade(s, 0.82)); } },
    rings: () => each((x, y) => { const q = Math.max(Math.abs(x - 15.5), Math.abs(y - 15.5)) | 0; return q > 12 ? Bc : q % 4 < 2 ? A : shade(A, 0.87); }),
    leaves: () => { noise(A, 0.3, 4); for (let i = 0; i < 26; i++) { const x = (R() * 32) | 0, y = (R() * 32) | 0, s = shade(A, 0.75 + R() * 0.5); rect(x, y, 3, 2, s); rect(x + 1, y + 1, 2, 2, shade(s, 1.1)); } },
    water: () => { noise(A, 0.05, 4); for (let i = 0; i < 7; i++) rect((R() * 32) | 0, (R() * 32) | 0, 8, 1, shade(A, 1.18)); for (let i = 3; i < d.length; i += 4) d[i] = 175; },
    glass: () => { rect(0, 0, 32, 32, A, 70); for (let i = 6; i < 15; i++) { px(i, 31 - (20 - i) + 4, [255, 255, 255], 150); px(i + 1, 31 - (20 - i) + 4, [255, 255, 255], 150); } for (let i = 0; i < T; i++) for (const q of [0, 31]) { px(i, q, [255, 255, 255], 190); px(q, i, [255, 255, 255], 190); } },
    window: () => { each((x, y) => shade(A, 0.82 + (y / 32) * 0.4)); for (let i = 0; i < 9; i++) rect(5 + i, 20 - i, 3, 1, shade(A, 1.45)); rect(0, 0, 32, 2, [214, 220, 228]); rect(0, 0, 2, 32, [214, 220, 228]); },
    marble: () => { noise(A, 0.02, 4); for (let k = 0; k < 3; k++) { let x = (R() * 32) | 0; for (let y = 0; y < T; y++) { x += ((R() * 3) | 0) - 1; px(x + 32, y, shade(A, 0.88)); } } edge(1.02, 0.93); },
    tiles: () => { rect(0, 0, 32, 32, Bc); for (const x of [1, 17]) for (const y of [1, 17]) rect(x, y, 14, 14, shade(A, 0.98 + R() * .04)); },
    check: () => each((x, y) => ((x >> 4) ^ (y >> 4) ? A : Bc)),
    cloth: () => each((x, y) => shade(A, 0.95 + (((x >> 1) + (y >> 1)) & 1) * 0.07)),
    shingle: () => { for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { const s = shade(A, 0.86 + R() * 0.24), x = c * 8 + (r & 1) * 4; rect(x, r * 8, 8, 8, s); rect(x, r * 8, 8, 1, shade(s, 0.7)); rect(x, r * 8, 1, 7, shade(s, 0.8)); } },
    metal: () => { each((x, y) => shade(A, 0.96 + ((y * 7) % 5) * 0.018)); edge(1.14, 0.82); },
    lamp: () => { each((x, y) => { const q = Math.max(Math.abs(x - 15.5), Math.abs(y - 15.5)); return q > 13 ? shade(A, 0.8) : A.map(v => v + (255 - v) * Math.max(0, 0.6 - q / 20)); }); },
    cobble: () => { rect(0, 0, 32, 32, shade(A, 0.72)); for (const [x, y, w, h] of [[1, 1, 9, 7], [11, 1, 12, 9], [24, 1, 7, 6], [1, 9, 6, 10], [8, 11, 11, 9], [20, 11, 11, 8], [24, 8, 7, 2], [1, 20, 12, 10], [14, 21, 8, 10], [23, 20, 8, 11]]) rect(x, y, w, h, shade(A, 0.9 + R() * 0.22)); },
    furrow: () => each((x, y) => shade(A, (y & 7) < 4 ? 1.08 + R() * .06 : 0.78 + R() * .06)),
    line: () => { noise(A, 0.1, 4); rect(0, 12, 32, 8, Bc); rect(12, 0, 8, 32, Bc); },
    blades: () => { for (let i = 0; i < 13; i++) { let x = 2 + ((R() * 28) | 0); const h = 10 + ((R() * 15) | 0), s = shade(A, 0.8 + R() * .4); for (let y = 0; y < h; y++) { rect(x, y, 2, 1, s); if (y % 7 === 6) x += R() < .5 ? 1 : -1; } } },
    flower: () => { for (const [x, h] of [[7, 15], [16, 21], [24, 13]]) { rect(x, 0, 2, h, [74, 150, 70]); rect(x + 2, (h / 2) | 0, 3, 2, [90, 170, 80]); rect(x - 2, h - 1, 6, 6, A); rect(x - 3, h + 1, 8, 2, A); rect(x, h + 1, 2, 2, [255, 236, 140]); } },
    crop: () => { for (let x = 2; x < 31; x += 5) { const h = 18 + ((R() * 6) | 0); rect(x, 0, 1, h, shade(A, 0.85)); rect(x - 1, h - 4, 3, 10, A); rect(x, h, 1, 5, shade(A, 1.15)); } },
  };
  P[kind]();
  return d;
}

export let layersData = null;
export function buildTextureArray() {
  const n = TEXTURES.length, data = new Uint8Array(T * T * 4 * n);
  TEXTURES.forEach((s, i) => data.set(paint(s), i * T * T * 4));
  layersData = data;
  const t = new THREE.DataArrayTexture(data, T, T, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
