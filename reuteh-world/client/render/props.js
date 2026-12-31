// Furniture and street props, drawn with one instanced mesh per type so a whole city stays cheap.
import * as THREE from 'three';
import { OBJECTS, footprint } from '../../shared/objects.js';
import { partsGeometry } from './shapes.js';
import { solidMat, glowMat } from './materials.js';

const geo = new Map(), dim = new THREE.MeshLambertMaterial({ vertexColors: true });
function variant(type, on) {
  const k = type + (on ? '+' : ''); if (geo.has(k)) return geo.get(k);
  const d = OBJECTS[type], [sx, , sz] = d.size; let parts = d.parts;
  if (on && d.onColor) parts = parts.map((p, i) => (i === 2 ? [...p.slice(0, 5), p[5] + .01, d.onColor, 1] : p));
  const g = partsGeometry(parts, sx / 2, sz / 2);
  if (on && d.cat === 'Doors') for (const q of g) if (q) { q.translate(.5, 0, 0); q.rotateY(-Math.PI / 2 + .12); q.translate(-.42, 0, -.02); }
  geo.set(k, g); return g;
}
export const objectGeometry = (type) => variant(type, false);

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0);
export function objectMatrix(o, m = M) { const [w, , d] = footprint(o.type, o.rot); return m.compose(P.set(o.x + w / 2, o.y, o.z + d / 2), Q.setFromAxisAngle(UP, -o.rot * Math.PI / 2), S); }

export class Props {
  constructor(scene, index) { this.scene = scene; this.index = index; this.meshes = new Map(); this.at = [1e9, 1e9]; this.dirty = true; this.lights = []; this.lit = []; }
  setLights(n) { while (this.lights.length > n) this.scene.remove(this.lights.pop()); while (this.lights.length < n) { const l = new THREE.PointLight('#ffd58a', 0, 13, 1.6); this.lights.push(l); this.scene.add(l); } }
  update(x, y, z, radius, night) {
    if (this.dirty || Math.hypot(x - this.at[0], z - this.at[1]) > 6) this.rebuild(x, z, radius);
    const L = this.lights;
    if (L.length) { const near = night > .05 ? this.lit.map(o => [Math.hypot(o.x - x, (o.y - y) * 1.5, o.z - z), o]).sort((a, b) => a[0] - b[0]) : []; L.forEach((l, i) => { const o = near[i]?.[1]; l.intensity = o ? night * 16 : 0; if (o) { l.position.set(o.x + .5, o.y + (o.type === 'street_lamp' ? 4.2 : o.type === 'ceiling_lamp' ? .1 : 1.7), o.z + .5); l.color.set(OBJECTS[o.type].light); } }); }
  }
  rebuild(x, z, r) {
    this.dirty = false; this.at = [x, z]; const lists = new Map(); this.lit = [];
    for (const o of this.index.near(x - r, z - r, x + r, z + r)) {
      if (Math.hypot(o.x - x, o.z - z) > r) continue;
      const k = o.type + (o.on ? '+' : ''); let l = lists.get(k); if (!l) lists.set(k, (l = [])); l.push(o);
      if (OBJECTS[o.type].light && !o.on) this.lit.push(o);
    }
    for (const [k, m] of this.meshes) if (!lists.has(k)) for (const q of m) if (q) q.count = 0;
    for (const [k, l] of lists) {
      let m = this.meshes.get(k);
      if (!m || m.cap < l.length) {
        m?.forEach(q => { if (q) { this.scene.remove(q); q.dispose(); } });
        const cap = Math.ceil(l.length * 1.4) + 4, on = k.endsWith('+'), type = on ? k.slice(0, -1) : k;
        m = variant(type, on).map((g, i) => { if (!g) return null; const q = new THREE.InstancedMesh(g, i ? (OBJECTS[type].light && on ? dim : glowMat) : solidMat, cap); q.frustumCulled = false; q.castShadow = !i; q.receiveShadow = !i; this.scene.add(q); return q; });
        m.cap = cap; this.meshes.set(k, m);
      }
      l.forEach((o, i) => { objectMatrix(o); for (const q of m) q?.setMatrixAt(i, M); });
      for (const q of m) if (q) { q.count = l.length; q.instanceMatrix.needsUpdate = true; }
    }
  }
}
