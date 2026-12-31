// In-memory implementation of the world store contract. Used by tests and the offline solo preview.
// server/pg-store.js implements the same contract on PostgreSQL.
export class MemoryStore {
  constructor() { this.chunks = new Map(); this.events = []; this.objects = new Map(); this.vehicles = new Map(); this.players = new Map(); this.designs = new Map(); this.ledger = []; this.snapshotEvent = 0; this.meta = {}; this.reports = []; this.keys = new Set(); }
  async load() {
    return { chunks: [...this.chunks].map(([key, data]) => ({ key, data })), events: this.events.filter(e => e.id > this.snapshotEvent), objects: [...this.objects].map(([id, data]) => ({ id, data })), vehicles: [...this.vehicles.values()], designs: [...this.designs.values()] };
  }
  player(id) { if (!this.players.has(id)) this.players.set(id, { money: 0, items: {}, state: null }); return this.players.get(id); }
  async loadPlayer(id) { const p = this.player(id); return structuredClone({ ...p, isNew: p.state === null }); }
  async savePlayer(id, state) { this.player(id).state = structuredClone(state); }
  #check(entries) {
    const next = new Map();
    for (const e of entries) {
      const p = next.get(e.userId) ?? structuredClone(this.player(e.userId));
      p.money += e.money ?? 0;
      if (p.money < 0) throw new Error('not_enough_coins');
      for (const [k, n] of Object.entries(e.items ?? {})) { p.items[k] = (p.items[k] ?? 0) + n; if (p.items[k] < 0) throw new Error('not_enough_items'); if (!p.items[k]) delete p.items[k]; }
      next.set(e.userId, p);
    }
    return next;
  }
  /** Atomic: every balance and item change succeeds or none do. Returns new balances. */
  async economy(entries, reason, key) {
    if (key && this.keys.has(key)) throw new Error('duplicate_transaction');
    const next = this.#check(entries);
    for (const [id, p] of next) this.players.set(id, p);
    if (key) this.keys.add(key);
    for (const e of entries) this.ledger.push({ ...e, reason, at: Date.now() });
    return new Map([...next].map(([id, p]) => [id, { money: p.money, items: { ...p.items } }]));
  }
  /** Append a world event with its object changes and any material cost, atomically. */
  async commit(ev, { objects = [], econ = [] } = {}) {
    const balances = econ.length ? await this.economy(econ, 'build') : null;
    const id = this.events.length + 1;
    this.events.push(structuredClone({ ...ev, id, at: ev.at ?? Date.now() }));
    for (const o of objects) this.objects.set(o.id, structuredClone(o.data));
    return { id, balances };
  }
  async snapshot({ chunks, lastEvent, objects = [], clock }) { for (const c of chunks) this.chunks.set(c.key, c.data); for (const o of objects) this.objects.set(o.id, structuredClone(o.data)); this.snapshotEvent = Math.max(this.snapshotEvent, lastEvent); this.meta.clock = clock; }
  async eventsSince(ms) { return this.events.filter(e => e.at > ms); }
  async saveVehicle(v) { this.vehicles.set(v.id, structuredClone(v)); }
  async saveDesign(d) { this.designs.set(d.id, d); }
  async report(r) { this.reports.push(r); }
}
