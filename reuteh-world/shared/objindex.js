import { objectBox } from './objects.js';
/** Objects by id with a column index, so nearby lookups stay cheap. */
export class ObjectIndex {
  constructor() { this.byId = new Map(); this.cols = new Map(); }
  static key(x, z) { return (x >> 4) + ',' + (z >> 4); }
  add(o) {
    if (this.byId.has(o.id)) this.remove(o.id);
    this.byId.set(o.id, o);
    const k = ObjectIndex.key(o.x, o.z);
    if (!this.cols.has(k)) this.cols.set(k, new Set());
    this.cols.get(k).add(o);
    o.box = objectBox(o);
  }
  remove(id) { const o = this.byId.get(id); if (!o) return null; this.byId.delete(id); this.cols.get(ObjectIndex.key(o.x, o.z))?.delete(o); return o; }
  refresh(o) { o.box = objectBox(o); }
  column(cx, cz) { return [...(this.cols.get(cx + ',' + cz) ?? [])]; }
  *near(x0, z0, x1, z1) {
    for (let cz = (Math.floor(z0) - 3) >> 4; cz <= Math.floor(z1) >> 4; cz++) for (let cx = (Math.floor(x0) - 3) >> 4; cx <= Math.floor(x1) >> 4; cx++) {
      const s = this.cols.get(cx + ',' + cz); if (s) yield* s;
    }
  }
  boxes(x0, y0, z0, x1, y1, z1) {
    const out = [];
    for (const o of this.near(x0, z0, x1, z1)) { const b = o.box; if (b && b[0] < x1 && b[3] > x0 && b[1] < y1 && b[4] > y0 && b[2] < z1 && b[5] > z0) out.push(b); }
    return out;
  }
}
