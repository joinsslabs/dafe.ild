import { OBJECTS, footprint } from './objects.js';

/** A small editable block volume plus the objects standing in it. Used by the city, blueprints and House Maker. */
export class Volume {
  constructor(w, h, d) { this.w = w; this.h = h; this.d = d; this.blocks = new Uint16Array(w * h * d); this.objects = []; this.pois = []; }
  i(x, y, z) { return x + z * this.w + y * this.w * this.d; }
  has(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < this.w && y < this.h && z < this.d; }
  get(x, y, z) { return this.has(x, y, z) ? this.blocks[this.i(x, y, z)] : 0; }
  set(x, y, z, id) { if (this.has(x, y, z)) this.blocks[this.i(x, y, z)] = id; return this; }
  box(x0, y0, z0, x1, y1, z1, id) {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.set(x, y, z, id);
    return this;
  }
  /** four walls, no floor or ceiling */
  walls(x0, y0, z0, x1, y1, z1, id) {
    return this.box(x0, y0, z0, x1, y1, z0, id).box(x0, y0, z1, x1, y1, z1, id).box(x0, y0, z0, x0, y1, z1, id).box(x1, y0, z0, x1, y1, z1, id);
  }
  obj(type, x, y, z, rot = 0, extra) {
    if (!OBJECTS[type]) throw new Error('unknown object ' + type);
    this.objects.push({ type, x, y, z, rot, ...extra });
    return this;
  }
  poi(p) { this.pois.push(p); return this; }
  paste(src, ox, oy, oz) {
    for (let y = 0; y < src.h; y++) for (let z = 0; z < src.d; z++) for (let x = 0; x < src.w; x++) {
      const id = src.blocks[src.i(x, y, z)];
      if (id) this.set(ox + x, oy + y, oz + z, id);
    }
    for (const o of src.objects) this.objects.push({ ...o, x: o.x + ox, y: o.y + oy, z: o.z + oz });
    for (const p of src.pois) this.pois.push({ ...p, x: p.x + ox, y: p.y + oy, z: p.z + oz, spot: p.spot && [p.spot[0] + ox, p.spot[1] + oy, p.spot[2] + oz] });
    return this;
  }
}

/** Rotate by r quarter turns: cell (x,z) -> (D-1-z, x). */
export function rotateVolume(v, r) {
  r &= 3;
  for (; r > 0; r--) {
    const n = new Volume(v.d, v.h, v.w);
    for (let y = 0; y < v.h; y++) for (let z = 0; z < v.d; z++) for (let x = 0; x < v.w; x++) n.blocks[n.i(v.d - 1 - z, y, x)] = v.blocks[v.i(x, y, z)];
    n.objects = v.objects.map(o => { const [, , fz] = footprint(o.type, o.rot); return { ...o, x: v.d - fz - o.z, z: o.x, rot: (o.rot + 1) & 3 }; });
    n.pois = v.pois.map(p => ({ ...p, x: v.d - 1 - p.z, z: p.x, spot: p.spot && [v.d - 1 - p.spot[2], p.spot[1], p.spot[0]] }));
    v = n;
  }
  return v;
}

/** JSON form stored in blueprints: run-length pairs. */
export function volumeToJSON(v) {
  const rle = [];
  for (let i = 0; i < v.blocks.length;) { let j = i; while (j < v.blocks.length && v.blocks[j] === v.blocks[i]) j++; rle.push(j - i, v.blocks[i]); i = j; }
  return { w: v.w, h: v.h, d: v.d, rle, objects: v.objects.map(({ type, x, y, z, rot }) => ({ type, x, y, z, rot })) };
}
export function volumeFromJSON(j) {
  const ok = [j.w, j.h, j.d].every(n => Number.isInteger(n) && n > 0 && n <= 64);
  if (!ok || !Array.isArray(j.rle) || !Array.isArray(j.objects)) throw new Error('bad blueprint');
  const v = new Volume(j.w, j.h, j.d);
  let p = 0;
  for (let i = 0; i < j.rle.length; i += 2) { v.blocks.fill(j.rle[i + 1], p, p + j.rle[i]); p += j.rle[i]; }
  if (p !== v.blocks.length) throw new Error('bad blueprint');
  for (const o of j.objects) if (OBJECTS[o.type] && [o.x, o.y, o.z].every(Number.isInteger)) v.obj(o.type, o.x, o.y, o.z, o.rot & 3);
  return v;
}
