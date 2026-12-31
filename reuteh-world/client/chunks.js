import * as THREE from 'three';
import { genColumn } from '../shared/worldgen.js';
import { decodeChunk, fromB64 } from '../shared/codec.js';
import { colKey, idx, inWorld, WORLD_H, WORLD_R } from '../shared/constants.js';
import { SOLID } from '../shared/blocks.js';
import { meshColumn } from './render/mesher.js';
import { voxelMaterials } from './render/materials.js';

const CMAX = WORLD_R / 16;
/** Streams columns around the player, generates untouched terrain locally, and keeps meshes up to date. */
export class Chunks {
  constructor(scene, objects, workerSource) {
    this.scene = scene; this.objects = objects; this.cols = new Map(); this.mats = voxelMaterials(); this.queue = new Set(); this.jobs = new Map(); this.job = 0; this.view = 6; this.seed = 1; this.center = [1e9, 0]; this.want = [];
    this.workers = [];
    try { for (let i = 0; i < Math.min(2, Math.max(1, (navigator.hardwareConcurrency ?? 2) - 2)); i++) { const w = new Worker(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))); w.busy = 0; w.onmessage = ({ data }) => { w.busy--; this.finish(data.id, data.r); }; w.onerror = () => { this.workers = []; for (const [, j] of this.jobs) this.queue.add(j.k); this.jobs.clear(); }; this.workers.push(w); } }
    catch { this.workers = []; }
  }
  reset(seed) { for (const k of [...this.cols.keys()]) this.drop(k); this.seed = seed; this.queue.clear(); this.jobs.clear(); this.center = [1e9, 0]; this.want = []; }
  drop(k) { const c = this.cols.get(k); if (!c) return; for (const m of c.mesh) if (m) { this.scene.remove(m); m.geometry.dispose(); } if (c.data) for (const o of this.objects.column(c.cx, c.cz)) this.objects.remove(o.id); this.cols.delete(k); this.queue.delete(k); }
  /** local=true fills columns without asking a server (menu backdrop). */
  update(x, z, net, local) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16), R = this.view + 1;
    if (cx !== this.center[0] || cz !== this.center[1] || R !== this.center[2]) {
      this.center = [cx, cz, R]; this.want = [];
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) { const X = cx + dx, Z = cz + dz, d = dx * dx + dz * dz; if (d <= R * R + 2 && X >= -CMAX && X < CMAX && Z >= -CMAX && Z < CMAX && !this.cols.has(colKey(X, Z))) this.want.push([X, Z, d]); }
      this.want.sort((a, b) => b[2] - a[2]);
      const gone = []; for (const [k, c] of this.cols) if ((c.cx - cx) ** 2 + (c.cz - cz) ** 2 > (R + 2) ** 2) { gone.push([c.cx, c.cz]); this.drop(k); }
      if (gone.length) net?.send({ t: 'unsub', cols: gone });
    }
    if (this.want.length && (this.waiting ?? 0) < 24) {
      const batch = []; while (this.want.length && batch.length < (local ? 6 : 16)) { const [X, Z] = this.want.pop(); if (this.cols.has(colKey(X, Z))) continue; batch.push([X, Z]); }
      if (local) for (const [X, Z] of batch) this.receive({ cx: X, cz: Z, chunks: [], objs: local(X, Z) });
      else if (batch.length && net.send({ t: 'sub', cols: batch })) { this.waiting = (this.waiting ?? 0) + batch.length; for (const [X, Z] of batch) this.cols.set(colKey(X, Z), { cx: X, cz: Z, data: null, mesh: [] }); }
      else if (!local) for (const [X, Z] of batch) this.want.push([X, Z, 0]);
    }
    this.pump(cx, cz);
  }
  receive({ cx, cz, chunks, objs }) {
    const k = colKey(cx, cz); let c = this.cols.get(k); this.waiting = Math.max(0, (this.waiting ?? 0) - 1);
    if (!c) this.cols.set(k, (c = { cx, cz, data: null, mesh: [] }));
    const d = genColumn(cx, cz, this.seed); for (const [y, b] of chunks) d.set(decodeChunk(fromB64(b)), y * 4096);
    for (const o of this.objects.column(cx, cz)) this.objects.remove(o.id); for (const o of objs) this.objects.add(o);
    c.data = d; this.onObjects?.();
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.touch(cx + dx, cz + dz);
  }
  /** After a reconnect every column is asked for again so nothing stale survives. */
  resync() { this.waiting = 0; for (const k of [...this.cols.keys()]) if (!this.cols.get(k).data) this.cols.delete(k); this.want = [...this.cols.values()].map(c => [c.cx, c.cz, 0]); for (const c of this.cols.values()) c.stale = true; const list = [...this.cols.values()].map(c => [c.cx, c.cz]); this.want = []; this.center = [1e9, 0]; return list; }
  touch(cx, cz) { if (this.cols.get(colKey(cx, cz))?.data) this.queue.add(colKey(cx, cz)); }
  ready(cx, cz) { for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const X = cx + dx, Z = cz + dz; if (X >= -CMAX && X < CMAX && Z >= -CMAX && Z < CMAX && !this.cols.get(colKey(X, Z))?.data) return false; } return true; }
  pump(cx, cz) {
    if (!this.queue.size) return;
    const dist = (c) => (c.cx - cx) ** 2 + (c.cz - cz) ** 2, list = [];
    for (const k of this.queue) { const c = this.cols.get(k); if (!c) this.queue.delete(k); else if (!c.pending && this.ready(c.cx, c.cz)) list.push(c); }
    list.sort((a, b) => dist(a) - dist(b)); const t0 = performance.now();
    for (const c of list) {
      const k = colKey(c.cx, c.cz);
      if (this.workers.length) { const w = this.workers.reduce((a, b) => (a.busy <= b.busy ? a : b)); if (w.busy >= 2) break; const { pad, h } = this.pad(c), id = ++this.job; w.busy++; c.pending = true; this.jobs.set(id, { k, c }); this.queue.delete(k); w.postMessage({ id, pad, h }, [pad.buffer]); }
      else { const { pad, h } = this.pad(c); this.queue.delete(k); this.build(c, meshColumn(pad, h)); if (performance.now() - t0 > 6) break; }
    }
  }
  finish(id, r) { const j = this.jobs.get(id); this.jobs.delete(id); if (!j) return; j.c.pending = false; if (this.cols.get(j.k) === j.c) this.build(j.c, r); }
  pad(c) {
    let top = WORLD_H - 1; const D = c.data; outer: for (; top > 0; top--) for (let i = top * 256; i < top * 256 + 256; i++) if (D[i]) break outer;
    const h = Math.min(WORLD_H, top + 1), P = new Uint16Array(324 * (h + 2));
    for (let dz = -1; dz <= 16; dz++) for (let dx = -1; dx <= 16; dx++) {
      if (dx > 0 && dx < 15 && dz >= 0 && dz <= 15) { for (let y = 0; y < Math.min(h + 1, WORLD_H); y++) { const s = dx + dz * 16 + y * 256; P.set(D.subarray(s, s + 15 - dx), dx + 1 + (dz + 1) * 18 + (y + 1) * 324); } dx = 14; continue; }
      const n = dx >= 0 && dx < 16 && dz >= 0 && dz < 16 ? c : this.cols.get(colKey(c.cx + (dx >> 4), c.cz + (dz >> 4))), o = dx + 1 + (dz + 1) * 18, s = (dx & 15) + (dz & 15) * 16;
      if (n?.data) for (let y = 0; y < Math.min(h + 1, WORLD_H); y++) P[o + (y + 1) * 324] = n.data[s + y * 256]; else for (let y = 0; y < h + 1; y++) P[o + (y + 1) * 324] = 3;
    }
    P.fill(3, 0, 324); return { pad: P, h };
  }
  build(c, r) {
    r.forEach((g, i) => {
      let m = c.mesh[i]; if (!g) { if (m) { this.scene.remove(m); m.geometry.dispose(); c.mesh[i] = null; } return; }
      const G = new THREE.BufferGeometry(), p = new THREE.BufferAttribute(g.p, 4), d = new THREE.BufferAttribute(g.d, 4);
      G.setAttribute('position', p); G.setAttribute('aData', d); G.setIndex(new THREE.BufferAttribute(g.i, 1)); G.boundingSphere = new THREE.Sphere(new THREE.Vector3(8, 40, 8), 58); G.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(16, WORLD_H, 16));
      if (m) { m.geometry.dispose(); m.geometry = G; } else { m = c.mesh[i] = new THREE.Mesh(G, this.mats[i]); m.position.set(c.cx * 16, 0, c.cz * 16); m.updateMatrix(); m.matrixAutoUpdate = false; m.castShadow = i === 0; m.receiveShadow = i !== 2; m.renderOrder = i === 2 ? 1 : i === 1 ? 2 : 0; this.scene.add(m); }
    });
    c.meshed = true;
  }
  // block access used by physics, tools and the camera
  get(x, y, z) { if (!inWorld(x, y, z)) return 0; const c = this.cols.get(colKey(x >> 4, z >> 4)); return c?.data ? c.data[idx(x & 15, y, z & 15)] : 0; }
  has(x, z) { return !!this.cols.get(colKey(x >> 4, z >> 4))?.data; }
  set(x, y, z, id) { const cx = x >> 4, cz = z >> 4, c = this.cols.get(colKey(cx, cz)); if (!c?.data) return; c.data[idx(x & 15, y, z & 15)] = id; const lx = x & 15, lz = z & 15; for (let dz = lz ? 0 : -1; dz <= (lz === 15 ? 1 : 0); dz++) for (let dx = lx ? 0 : -1; dx <= (lx === 15 ? 1 : 0); dx++) this.touch(cx + dx, cz + dz); }
  solid(x, y, z) { if (x < -WORLD_R || x >= WORLD_R || z < -WORLD_R || z >= WORLD_R) return true; if (y < 0) return true; if (y >= WORLD_H) return false; const c = this.cols.get(colKey(x >> 4, z >> 4)); return c?.data ? !!SOLID[c.data[idx(x & 15, y, z & 15)]] : true; }
  boxes(...a) { return this.objects.boxes(...a); }
}
