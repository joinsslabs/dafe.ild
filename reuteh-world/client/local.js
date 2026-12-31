// Offline solo preview: runs the very same authoritative World inside the page, with nothing saved.
import { World } from '../sim/world.js';
import { MemoryStore } from '../sim/memory-store.js';
export class Local {
  constructor(user, on) {
    this.q = []; this.ready = new World({ id: 'preview', name: 'Preview Town', seed: 20261, mode: 'free' }, new MemoryStore(), console.error).open().then(async (w) => {
      this.world = w; this.c = await w.join(user, 'owner', (m) => { const s = JSON.stringify(m); setTimeout(() => on(JSON.parse(s)), 0); });
      for (const m of this.q) w.handle(this.c, m);
    });
  }
  send(m) { m = JSON.parse(JSON.stringify(m)); this.c ? this.world.handle(this.c, m) : this.q.push(m); return true; }
  close() { this.ready.then(() => this.world.close()); }
}
const mem = { blueprints: [], look: {} };
export async function localApi(method, path, body) {
  if (path === '/blueprints') { if (method === 'GET') return { blueprints: [...mem.blueprints] }; const b = { id: crypto.randomUUID(), name: body.name, data: body.data }; mem.blueprints.unshift(b); return b; }
  if (path.startsWith('/blueprints/')) { mem.blueprints = mem.blueprints.filter(b => !path.endsWith(b.id)); return {}; }
  return {};
}
