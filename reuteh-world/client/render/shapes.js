import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const col = new THREE.Color();
const paint = (g, c) => {
  g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv');
  const n = g.attributes.position.count, a = new Float32Array(n * 3); col.set(c);
  for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
};
/** Box centred on x,z with its base at y. r = corner radius. */
export function box(w, h, d, x, y, z, c, r = 0) {
  const g = r ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d);
  g.translate(x, y + h / 2, z); return paint(g, c);
}
export function wheel(r, w, x, y, z) { const g = new THREE.CylinderGeometry(r, r, w, 14); g.rotateZ(Math.PI / 2); g.translate(x, y, z); const h = new THREE.CylinderGeometry(r * .5, r * .5, w + .03, 10); h.rotateZ(Math.PI / 2); h.translate(x, y, z); return mergeGeometries([paint(g, '#23262f'), paint(h, '#c3cad3')]); }
export const merge = (list) => (list.length ? mergeGeometries(list) : null);
/** Object catalogue parts -> [solid geometry, glowing geometry], in local block units. */
export function partsGeometry(parts, dx = 0, dz = 0) {
  const make = (list) => merge(list.map(([x, y, z, w, h, d, c]) => box(w, h, d, x + w / 2 - dx, y, z + d / 2 - dz, c)));
  return [make(parts.filter(p => !p[7])), make(parts.filter(p => p[7]))];
}
