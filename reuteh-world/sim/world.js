// The authoritative world. Every shared state change goes through here, whether it is hosted by the
// Node server (PostgreSQL store) or by the offline preview (memory store). It never trusts a client.
import * as C from '../shared/constants.js';
import { isBlock, SOLID, BLOCKS } from '../shared/blocks.js';
import { OBJECTS, footprint } from '../shared/objects.js';
import { ObjectIndex } from '../shared/objindex.js';
import { encodeChunk, decodeChunk, toB64 } from '../shared/codec.js';
import { genColumn, cityContents, isProtected, SPAWN, CELL } from '../shared/worldgen.js';
import * as K from '../shared/catalog.js';
import { makeCitizens, activityAt, planTo, placeOnRoute } from '../shared/npc.js';

const dist = (a, x, y, z) => Math.hypot(a[0] - x, a[1] - y, a[2] - z);
const r2 = (n) => Math.round(n * 100) / 100;
const fail = (code) => { throw Object.assign(new Error(code), { user: true }); };
const finite = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
const uuid = () => globalThis.crypto.randomUUID();

/** Token bucket. */
class Rate { constructor(cap, per) { this.cap = this.t = cap; this.per = per; this.at = Date.now(); } take(n = 1) { const now = Date.now(); this.t = Math.min(this.cap, this.t + ((now - this.at) / 1000) * this.per); this.at = now; if (this.t < n) return false; this.t -= n; return true; } }

export class World {
  constructor(meta, store, log = () => {}) {
    this.meta = { seed: 1, mode: 'free', protectCity: false, clock: C.DAY_SECONDS * 0.36, ...meta };
    this.store = store; this.log = log;
    this.cols = new Map(); this.edited = new Set(); this.dirty = new Set();
    this.objects = new ObjectIndex(); this.dirtyObjects = new Set();
    this.vehicles = new Map(); this.designs = {};
    this.clients = new Map(); this.lastEvent = 0; this.queue = Promise.resolve(); this.closed = false;
  }

  // ------------------------------------------------------------ lifecycle
  async open() {
    const d = await this.store.load();
    const { objects, pois } = cityContents();
    this.pois = pois; this.poi = Object.fromEntries(pois.map(p => [p.id, p]));
    for (const o of objects) this.objects.add({ ...o });
    for (const { key, data } of d.chunks) { const [cx, cy, cz] = key.split(',').map(Number); this.col(cx, cz).set(decodeChunk(data), cy * 4096); this.edited.add(key); }
    for (const { id, data } of d.objects) data ? this.objects.add({ ...data, id }) : this.objects.remove(id);
    // replay edits newer than the last snapshot: acknowledged work is never lost
    for (const e of d.events) { const o = e.payload.ops ?? []; for (let i = 0; i < o.length; i += 5) this.setBlock(o[i], o[i + 1], o[i + 2], o[i + 4]); this.lastEvent = Math.max(this.lastEvent, e.id); }
    for (const v of d.vehicles) this.vehicles.set(v.id, { ...v, seats: [], rev: 1, speed: 0 });
    for (const x of d.designs) this.designs[x.id] = x;
    if (!this.vehicles.size) this._publicVehicles();
    this.startAt = Date.now(); this.startClock = Number(this.meta.clock);
    this.npcs = makeCitizens(pois, this.meta.seed);
    this.plans = new Map();
    for (const n of this.npcs) this._plan(n, true);
    this.timers = [setInterval(() => this.tick(), 100), setInterval(() => this.second(), 1000), setInterval(() => this.snapshot().catch(e => this.log('snapshot failed', e)), 30000)];
    for (const t of this.timers) t.unref?.();
    return this;
  }
  async close() {
    if (this.closed) return; this.closed = true;
    this.timers.forEach(clearInterval);
    for (const c of [...this.clients.values()]) await this.leave(c);
    await this.snapshot();
  }
  get clock() { return this.startClock + (Date.now() - this.startAt) / 1000; }
  set clock(v) { this.startClock = v; this.startAt = Date.now(); }
  /** Serialise database work so events are stored in the order they were applied. */
  enqueue(fn) { const p = this.queue.then(fn); this.queue = p.catch(() => {}); return p; }

  snapshot() {
    return this.enqueue(async () => {
      const keys = [...this.dirty], objs = [...this.dirtyObjects], lastEvent = this.lastEvent;
      this.dirty.clear(); this.dirtyObjects.clear();
      const chunks = keys.map(key => { const [cx, cy, cz] = key.split(',').map(Number); return { key, data: encodeChunk(this.col(cx, cz).subarray(cy * 4096, cy * 4096 + 4096)) }; });
      try {
        await this.store.snapshot({ chunks, lastEvent, clock: this.clock, objects: objs.map(id => ({ id, data: this.objData(this.objects.byId.get(id)) })) });
        for (const v of this.vehicles.values()) if (v.dirty) { v.dirty = false; await this.store.saveVehicle(this.vehData(v)); }
        for (const c of this.clients.values()) await this.savePlayer(c);
      } catch (e) { keys.forEach(k => this.dirty.add(k)); objs.forEach(k => this.dirtyObjects.add(k)); throw e; }
    });
  }

  // ------------------------------------------------------------ voxels
  col(cx, cz) {
    const k = C.colKey(cx, cz);
    let a = this.cols.get(k);
    if (!a) {
      a = genColumn(cx, cz, this.meta.seed); this.cols.set(k, a);
      if (this.cols.size > 700) for (const [q] of this.cols) { // evict pristine columns; they can always be regenerated
        if (q !== k && !this.hasEdits(q)) { this.cols.delete(q); if (this.cols.size <= 500) break; }
      }
    }
    return a;
  }
  hasEdits(q) { const [x, z] = q.split(','); for (let y = 0; y < C.CHUNKS_Y; y++) if (this.edited.has(`${x},${y},${z}`)) return true; return false; }
  getBlock(x, y, z) { return C.inWorld(x, y, z) ? this.col(x >> 4, z >> 4)[C.idx(x & 15, y, z & 15)] : 0; }
  setBlock(x, y, z, id) { this.col(x >> 4, z >> 4)[C.idx(x & 15, y, z & 15)] = id; const k = `${x >> 4},${y >> 4},${z >> 4}`; this.edited.add(k); this.dirty.add(k); }
  objData(o) { if (!o) return null; const { type, x, y, z, rot, on } = o; return { type, x, y, z, rot, ...(on ? { on } : {}) }; }

  // ------------------------------------------------------------ players
  async join(user, role, send) {
    const old = this.clients.get(user.id);
    if (old) { old.send({ t: 'bye', why: 'elsewhere' }); await this.leave(old); }
    const data = await this.store.loadPlayer(user.id);
    if (data.isNew) {
      const b = await this.store.economy([{ userId: user.id, money: 500, items: { flour: 4, egg: 4, milk: 2, butter: 2, cheese: 1, rose: 1, jasmine: 1, vanilla: 1, bottle: 1, ...(this.meta.mode === 'resource' ? { 'b:10': 120, 'b:27': 80, 'b:47': 60, 'b:35': 20, 'f:door': 2, 'f:bed': 1 } : {}) } }], 'welcome');
      Object.assign(data, b.get(user.id));
    }
    const s = { pos: SPAWN, yaw: 0, energy: 100, career: null, xp: {}, ...data.state };
    const c = { id: user.id, name: user.name, look: K.cleanLook(user.look), role, send, money: data.money, items: data.items, s, pos: [...s.pos], yaw: s.yaw, pitch: 0, anim: 0, rev: 1, seen: new Map(), vseen: new Map(), subs: new Set(), blocked: new Set(user.blocked ?? []), budget: 6, lastMove: Date.now(), rate: new Rate(60, 30), editRate: new Rate(30, 12), sayRate: new Rate(4, 0.7), mission: null, job: null, veh: null };
    // never spawn inside something built since last time
    for (let i = 0; i < 80 && SOLID[this.getBlock(Math.floor(c.pos[0]), Math.floor(c.pos[1] + 0.5 + 0), Math.floor(c.pos[2]))]; i++) c.pos[1]++;
    this.clients.set(user.id, c);
    c.send({ t: 'welcome', you: c.id, name: c.name, look: c.look, role, world: this.publicMeta(), pos: c.pos, yaw: c.yaw, clock: this.clock, npcs: this.npcs, plans: [...this.plans.values()], designs: this.designs, roster: this.roster() });
    this.sendMe(c); this.broadcast({ t: 'roster', roster: this.roster(), joined: c.name }, c);
    return c;
  }
  publicMeta() { const { id, name, seed, mode, protectCity } = this.meta; return { id, name, seed, mode, protectCity, gen: C.GEN_VERSION }; }
  roster() { return [...this.clients.values()].map(c => ({ id: c.id, name: c.name, look: c.look, role: c.role, career: c.s.career })); }
  sendMe(c) { c.send({ t: 'me', money: c.money, items: c.items, energy: Math.round(c.s.energy), career: c.s.career, xp: c.s.xp, mission: c.mission }); }
  savePlayer(c) { return this.store.savePlayer(c.id, { ...c.s, pos: c.pos.map(r2), yaw: r2(c.yaw) }); }
  async leave(c) {
    if (this.clients.get(c.id) !== c) return;
    this._exit(c); this.clients.delete(c.id);
    await this.enqueue(() => this.savePlayer(c)).catch(e => this.log('save player failed', e));
    this.broadcast({ t: 'roster', roster: this.roster(), left: c.name });
  }
  broadcast(m, except) { for (const c of this.clients.values()) if (c !== except) c.send(m); }
  /** Send to everyone looking at any of these columns. */
  toCols(keys, m, except) { for (const c of this.clients.values()) if (c !== except && [...keys].some(k => c.subs.has(k))) c.send(m); }
  async pay(c, change, reason) { const b = await this.store.economy([{ userId: c.id, ...change }], reason); this._balance(b); return b; }
  _balance(b) { for (const [id, v] of b ?? []) { const c = this.clients.get(id); if (c) { c.money = v.money; c.items = v.items; this.sendMe(c); } } }

  // ------------------------------------------------------------ message entry point
  async handle(c, m) {
    if (this.clients.get(c.id) !== c || !m || typeof m.t !== 'string') return;
    if (m.t !== 'sub' && m.t !== 'mv' && m.t !== 'vmv' && !c.rate.take()) return c.send({ t: 'err', code: 'slow_down', cid: m.cid });
    const fn = Object.hasOwn(HANDLERS, m.t) && m.t[0] !== '_' && HANDLERS[m.t];
    if (!fn) return;
    try { await fn.call(this, c, m); }
    catch (e) {
      const known = e.user || ['not_enough_coins', 'not_enough_items'].includes(e.message);
      if (!known) this.log('handler ' + m.t, e);
      c.send({ t: 'err', code: known ? e.message : 'server_error', cid: m.cid, fix: e.fix });
    }
  }

  near(c, oid, use) {
    const o = this.objects.byId.get(String(oid));
    if (!o) fail('gone');
    const [w, , d] = footprint(o.type, o.rot);
    if (dist(c.pos, o.x + w / 2, o.y, o.z + d / 2) > C.REACH_USE + 1.5) fail('too_far');
    if (use && OBJECTS[o.type].use !== use) fail('bad_request');
    return o;
  }

  // ------------------------------------------------------------ building
  /** One atomic edit: block ops [x,y,z,prev,next]*, new objects, removed object ids. */
  async edit(c, m) {
    if (c.role === 'guest') fail('no_permission');
    const ops = m.ops ?? [], objs = m.objs ?? [], rm = m.rm ?? [];
    if (!Array.isArray(ops) || !Array.isArray(objs) || !Array.isArray(rm) || ops.length % 5 || ops.length > C.MAX_OPS * 5 || objs.length > C.MAX_OBJS || rm.length > C.MAX_OBJS || !(ops.length + objs.length + rm.length)) fail('bad_request');
    if (!c.editRate.take(1 + ops.length / 2500)) fail('slow_down');
    const guard = (x, y, z) => {
      if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || !C.inWorld(x, y, z) || y < 1) fail('out_of_bounds');
      if (dist(c.pos, x, y, z) > C.REACH_BUILD + 40) fail('too_far');
      if (this.meta.protectCity && isProtected(x, z)) fail('protected');
    };
    const cost = {}, add = (k, n) => { cost[k] = (cost[k] ?? 0) + n; }, cells = new Set(), stale = [];
    let placed = 0;
    for (let i = 0; i < ops.length; i += 5) {
      const [x, y, z, prev, next] = ops.slice(i, i + 5);
      guard(x, y, z);
      const k = x + ',' + y + ',' + z;
      if (!Number.isInteger(next) || next < 0 || !isBlock(next) || cells.has(k)) fail('bad_request');
      cells.add(k);
      const cur = this.getBlock(x, y, z);
      if (cur !== prev) stale.push(x, y, z, cur);
      if (prev && !BLOCKS[prev]?.liquid) add('b:' + prev, 1);
      if (next) { add('b:' + next, -1); placed++; }
    }
    if (stale.length) throw Object.assign(new Error('changed_meanwhile'), { user: true, fix: stale });
    const removed = [...new Set(rm.map(String))].map(id => { const o = this.objects.byId.get(id); if (!o) fail('gone'); guard(o.x, o.y, o.z); add('f:' + o.type, 1); return o; });
    const gone = new Set(removed), added = objs.map(o => {
      if (!o || !Object.hasOwn(OBJECTS, o.type) || ![0, 1, 2, 3].includes(o.rot)) fail('bad_request');
      const [w, , d] = footprint(o.type, o.rot);
      guard(o.x, o.y, o.z); guard(o.x + w - 1, o.y, o.z + d - 1);
      if (objs.length === 1 && OBJECTS[o.type].solid) for (const q of this.objects.near(o.x, o.z, o.x + w, o.z + d)) { // no stacking furniture in the same cells
        const [qw, , qd] = footprint(q.type, q.rot);
        if (!gone.has(q) && OBJECTS[q.type].solid && q.y === o.y && q.x < o.x + w && q.x + qw > o.x && q.z < o.z + d && q.z + qd > o.z) fail('occupied');
      }
      add('f:' + o.type, -1);
      return { id: 'o' + uuid(), type: o.type, x: o.x, y: o.y, z: o.z, rot: o.rot };
    });
    const econ = this.meta.mode === 'resource' ? [{ userId: c.id, items: Object.fromEntries(Object.entries(cost).filter(([, n]) => n)) }] : [];
    if (econ.length) for (const [k, n] of Object.entries(econ[0].items)) if ((c.items[k] ?? 0) + n < 0) fail('not_enough_items');
    await this.apply(c, ops, added, removed, econ, 'edit', m.cid);
    if (c.mission && placed) this._missionBuild(c, placed);
  }

  /** Apply in memory, persist, then acknowledge and broadcast. Rolls back if the database refuses. */
  apply(c, ops, added, removed, econ, kind, cid) {
    const cols = new Set();
    for (let i = 0; i < ops.length; i += 5) { this.setBlock(ops[i], ops[i + 1], ops[i + 2], ops[i + 4]); cols.add(C.colKey(ops[i] >> 4, ops[i + 2] >> 4)); }
    for (const o of removed) { this.objects.remove(o.id); cols.add(ObjectIndex.key(o.x, o.z)); }
    for (const o of added) { this.objects.add(o); cols.add(ObjectIndex.key(o.x, o.z)); }
    const full = (o) => ({ id: o.id, ...this.objData(o) });
    return this.enqueue(async () => {
      try {
        const r = await this.store.commit({ kind, userId: c.id, payload: { ops, add: added.map(full), rm: removed.map(full) } }, { econ, objects: [...added.map(o => ({ id: o.id, data: this.objData(o) })), ...removed.map(o => ({ id: o.id, data: null }))] });
        this.lastEvent = r.id;
        this._balance(r.balances);
      } catch (e) {
        const fix = [];
        for (let i = 0; i < ops.length; i += 5) { const [x, y, z, p, n] = ops.slice(i, i + 5); if (this.getBlock(x, y, z) === n) this.setBlock(x, y, z, p); fix.push(x, y, z, this.getBlock(x, y, z)); }
        for (const o of added) this.objects.remove(o.id);
        for (const o of removed) this.objects.add(o);
        throw Object.assign(e, { fix });
      }
      if (kind !== 'edit') return this.broadcast({ t: 'reload' });
      c.send?.({ t: 'ack', cid, add: added.map(full) });
      this.toCols(cols, { t: 'edit', by: c.id, ops, add: added.map(full), rm: removed.map(o => o.id) }, c);
    });
  }

  /** Owner tool: put the world back to how it was at `ms`, or undo one player's changes since then. */
  async restore(byUser, ms, onlyUser) {
    await this.queue;
    const ev = (await this.store.eventsSince(ms)).filter(e => !onlyUser || e.userId === onlyUser);
    const cells = new Map(), back = new Map(), drop = new Set();
    for (let i = ev.length - 1; i >= 0; i--) {
      const { ops = [], add = [], rm = [] } = ev[i].payload;
      for (let k = ops.length - 5; k >= 0; k -= 5) {
        const [x, y, z, prev, next] = ops.slice(k, k + 5), id = x + ',' + y + ',' + z;
        const cur = cells.has(id) ? cells.get(id)[3] : this.getBlock(x, y, z);
        if (cur === next) cells.set(id, [x, y, z, prev]); // skip cells someone else changed later
      }
      for (const o of add) { if (back.has(o.id)) back.delete(o.id); else drop.add(o.id); }
      for (const o of rm) back.set(o.id, o);
    }
    const ops = [];
    for (const [x, y, z, prev] of cells.values()) { const cur = this.getBlock(x, y, z); if (cur !== prev) ops.push(x, y, z, cur, prev); }
    const removed = [...drop].map(id => this.objects.byId.get(id)).filter(Boolean), added = [...back.values()].filter(o => !this.objects.byId.has(o.id)).map(o => ({ ...o }));
    if (ops.length || removed.length || added.length) await this.apply({ id: byUser }, ops, added, removed, [], 'restore');
    await this.snapshot();
    return { blocks: ops.length / 5, objects: removed.length + added.length };
  }

  // ------------------------------------------------------------ vehicles
  _publicVehicles() {
    const kinds = ['city', 'bike', 'taxi', 'van', 'saloon', 'bike', 'moto', 'truck', 'police', 'ambulance', 'fire', 'bus', 'sport', 'city', 'bike', 'lux'];
    kinds.forEach((type, i) => {
      const ci = [-1, -1, -3, -4, -2, 1, 0, -3, -3, -3, -4, -3, -2, 1, 2, 0][i], cj = [0, 0, 1, 2, 0, -2, 1, 2, 1, 0, 0, 1, 2, -4, -3, 1][i];
      this._addVehicle({ type, x: ci * CELL + 18 + (i % 3) * 7, y: C.GROUND, z: cj * CELL + 6.9, yaw: Math.PI / 2, ownerId: null, color: K.VEHICLES[type].color });
    });
  }
  _addVehicle(v) { const o = { id: 'v' + uuid().slice(0, 8), ...v, seats: [], rev: 1, speed: 0, dirty: true }; o.home = [o.x, o.y, o.z, o.yaw]; this.vehicles.set(o.id, o); return o; }
  /** Nearest road lane to the player, kept clear of parked vehicles. */
  _park(v, c) {
    const [px, , pz] = c.pos, z = Math.round((pz - 6) / CELL) * CELL + 6.9;
    let x = C.clamp(px, -190, 200);
    for (let i = 0; i < 12 && [...this.vehicles.values()].some(o => o !== v && Math.hypot(o.x - x, o.z - z) < 7); i++) x += 7;
    Object.assign(v, { x, z: C.clamp(z, -201.1, 214.9), y: C.GROUND, yaw: Math.PI / 2, speed: 0, dirty: true }); v.rev++;
  }
  _spawnFor(c, type, color) { const v = this._addVehicle({ type, x: 0, y: C.GROUND, z: 0, yaw: 0, ownerId: c.id, color }); this._park(v, c); return v; }
  vehData({ id, type, x, y, z, yaw, ownerId, color, home }) { return { id, type, x: r2(x), y: r2(y), z: r2(z), yaw: r2(yaw), ownerId, color, home }; }
  _exit(c) {
    const v = c.veh && this.vehicles.get(c.veh); c.veh = null;
    if (!v) return;
    v.seats = v.seats.map(s => (s === c.id ? null : s)); v.speed = 0; v.rev++; v.dirty = true; c.rev++;
    const w = K.VEHICLES[v.type].dims[0] / 2 + 0.7;
    for (const [dx, dz] of [[Math.cos(v.yaw) * w, -Math.sin(v.yaw) * w], [-Math.cos(v.yaw) * w, Math.sin(v.yaw) * w], [0, 0]]) {
      const p = [v.x + dx, v.y + 0.05, v.z + dz];
      if ((dx === 0 && dz === 0) || !SOLID[this.getBlock(Math.floor(p[0]), Math.floor(p[1] + .5), Math.floor(p[2]))]) { this.teleport(c, p); break; }
    }
  }
  teleport(c, p) { c.pos = [...p]; c.budget = 10; c.rev++; c.send({ t: 'tp', pos: c.pos }); }

  // ------------------------------------------------------------ citizens
  _plan(n, instant) {
    const [, id, act] = activityAt(n, C.hourOf(this.clock)), key = id + act, cur = this.plans.get(n.id);
    if (n.at === key) return;
    const from = cur ? placeOnRoute(cur, this.clock) : null;
    n.at = key;
    const p = planTo(n, from ? [from.x, from.z] : null, this.poi[id], act, this.clock, instant || !from);
    this.plans.set(n.id, p); return p;
  }

  // ------------------------------------------------------------ missions
  _targets(c, step) {
    if (step.build) return [];
    const kind = step.go ?? step.at, all = this.pois.filter(p => K.poiMatches(p.kind, kind));
    const d = (p) => Math.hypot(p.x - c.pos[0], p.z - c.pos[2]);
    const pool = all.sort((a, b) => d(a) - d(b)).slice(0, Math.max(step.n ?? 1, 6)), out = [];
    while (out.length < (step.n ?? 1) && pool.length) out.push(pool.splice(step.n > 1 ? (Math.random() * pool.length) | 0 : 0, 1)[0].id);
    while (out.length < (step.n ?? 1)) out.push(all[0].id); // fewer places than visits: return to the same one
    return out;
  }
  _step(c) { const M = c.mission; return K.CAREERS[M.career].missions[M.i].steps[M.step]; }
  async _advance(c) {
    const M = c.mission, step = this._step(c), def = K.CAREERS[M.career].missions[M.i];
    M.n++; M.since = 0;
    if (M.n < (step.n ?? 1)) return this.sendMe(c);
    M.step++; M.n = 0;
    if (M.step < def.steps.length) { M.targets = this._targets(c, def.steps[M.step]); return this.sendMe(c); }
    const lvl = K.levelOf(c.s.xp[M.career] ?? 0), pay = Math.round(def.pay * (1 + 0.1 * (lvl - 1)));
    c.mission = null; c.s.xp[M.career] = (c.s.xp[M.career] ?? 0) + 40;
    await this.pay(c, { money: pay }, 'mission:' + M.career);
    c.send({ t: 'done', what: 'mission', name: def.name, pay, level: K.levelOf(c.s.xp[M.career]), up: K.levelOf(c.s.xp[M.career]) > lvl });
  }
  _missionBuild(c, n) {
    const s = this._step(c); if (!s.build) return;
    c.mission.built = Math.min(s.build, (c.mission.built ?? 0) + n);
    if (c.mission.built >= s.build) { c.mission.built = 0; this._advance(c).catch(e => this.log('mission', e)); } else this.sendMe(c);
  }

  // ------------------------------------------------------------ ticking
  tick() {
    const V = [...this.vehicles.values()];
    for (const c of this.clients.values()) {
      const s = [], v = [], gone = [];
      for (const o of this.clients.values()) {
        if (o === c) continue;
        const near = Math.hypot(o.pos[0] - c.pos[0], o.pos[2] - c.pos[2]) < C.AOI;
        if (near && c.seen.get(o.id) !== o.rev) { c.seen.set(o.id, o.rev); s.push([o.id, r2(o.pos[0]), r2(o.pos[1]), r2(o.pos[2]), r2(o.yaw), o.anim, o.veh, o.seat ?? 0]); }
        else if (!near && c.seen.delete(o.id)) gone.push(o.id);
      }
      for (const o of V) {
        const near = Math.hypot(o.x - c.pos[0], o.z - c.pos[2]) < C.AOI;
        if (near && c.vseen.get(o.id) !== o.rev) {
          const first = !c.vseen.has(o.id); c.vseen.set(o.id, o.rev);
          v.push([o.id, r2(o.x), r2(o.y), r2(o.z), r2(o.yaw), r2(o.speed), r2(o.steer ?? 0), o.seats.map(x => x ?? 0), o.color, first ? o.type : 0, o.ownerId ?? 0]);
        } else if (!near && c.vseen.delete(o.id)) gone.push(o.id);
      }
      for (const id of c.seen.keys()) if (!this.clients.has(id)) { c.seen.delete(id); gone.push(id); }
      if (s.length || v.length || gone.length) c.send({ t: 's', s, v, gone });
    }
  }
  second() {
    this.secs = (this.secs ?? 0) + 1;
    const plans = this.npcs.map(n => this._plan(n)).filter(Boolean);
    if (plans.length) this.broadcast({ t: 'npc', plans });
    if (this.secs % 10 === 0) { this.broadcast({ t: 'time', clock: this.clock }); for (const c of this.clients.values()) { c.s.energy = Math.max(5, c.s.energy - 0.5); } }
    if (this.secs % 30 === 0) for (const c of this.clients.values()) this.sendMe(c);
    const all = [...this.clients.values()];
    if (all.length && all.every(c => c.sleeping)) {
      const h = C.hourOf(this.clock), night = h >= 18.5 || h < 6;
      if (night) { this.clock += (((7 - h + 24) % 24) / 24) * C.DAY_SECONDS; this.broadcast({ t: 'time', clock: this.clock, morning: true }); }
      for (const c of all) { c.sleeping = false; c.s.energy = 100; this.sendMe(c); c.send({ t: 'wake', night }); }
    }
  }
}

const HANDLERS = {
  sub(c, m) {
    if (!Array.isArray(m.cols) || m.cols.length > 64) fail('bad_request');
    for (const q of m.cols) {
      const [cx, cz] = q;
      if (!Number.isInteger(cx) || !Number.isInteger(cz) || !C.inWorld(cx * 16, 0, cz * 16) || c.subs.size > 1200) continue;
      const k = C.colKey(cx, cz), chunks = [];
      c.subs.add(k);
      for (let y = 0; y < C.CHUNKS_Y; y++) if (this.edited.has(`${cx},${y},${cz}`)) chunks.push([y, toB64(encodeChunk(this.col(cx, cz).subarray(y * 4096, y * 4096 + 4096)))]);
      c.send({ t: 'col', cx, cz, chunks, objs: this.objects.column(cx, cz).map(o => ({ id: o.id, ...this.objData(o) })) });
    }
  },
  unsub(c, m) { if (Array.isArray(m.cols)) for (const q of m.cols.slice(0, 2000)) c.subs.delete(C.colKey(q[0], q[1])); },

  mv(c, m) {
    if (c.veh || !finite(m.p, 3) || !Number.isFinite(m.y)) return;
    const now = Date.now(), dt = Math.min(1, (now - c.lastMove) / 1000); c.lastMove = now;
    const fly = this.meta.mode === 'free', vmax = fly ? 32 : 10.5;
    c.budget = Math.min(12, c.budget + dt * vmax * 1.25);
    const [x, y, z] = m.p, h = Math.hypot(x - c.pos[0], z - c.pos[2]), up = y - c.pos[1];
    const bad = !C.inWorld(Math.floor(x), C.clamp(Math.floor(y), 0, C.WORLD_H - 1), Math.floor(z)) || y < 0 || y > C.WORLD_H + 40 || h > c.budget || (!fly && up > 4 + dt * 9);
    const inside = (a, b, d) => SOLID[this.getBlock(Math.floor(a), Math.floor(b + 0.9), Math.floor(d))];
    if (bad || (inside(x, y, z) && !inside(...c.pos))) { c.send({ t: 'tp', pos: c.pos }); return; }
    c.budget -= h; c.pos = [x, y, z]; c.yaw = m.y; c.anim = Number.isInteger(m.a) ? C.clamp(m.a, 0, 20) : 0; c.rev++;
    if (h > 0.05) c.sleeping = false;
  },
  edit(c, m) { return this.edit(c, m); },

  use(c, m) {
    const o = this.near(c, m.oid), use = OBJECTS[o.type].use;
    if (use === 'toggle') {
      o.on = !o.on; this.objects.refresh(o); this.dirtyObjects.add(o.id);
      this.toCols([ObjectIndex.key(o.x, o.z)], { t: 'obj', id: o.id, on: o.on });
    } else if (use === 'sleep') { c.sleeping = true; c.s.home = [...c.pos]; const others = [...this.clients.values()].filter(q => !q.sleeping).length; c.send({ t: 'sleeping', waiting: others }); }
    else if (use === 'shower') { c.s.energy = Math.min(100, c.s.energy + 5); this.sendMe(c); }
    else if (use === 'fridge') {
      if (Date.now() - (c.snack ?? 0) < 60000) fail('snack_wait');
      c.snack = Date.now(); return this.pay(c, { items: { apple: 1 } }, 'snack');
    } else if (use === 'lift') {
      const stops = [...this.objects.near(o.x, o.z, o.x + 1, o.z + 1)].filter(q => q.type === 'lift' && q.x === o.x && q.z === o.z).sort((a, b) => a.y - b.y), i = stops.indexOf(o);
      const to = Number.isInteger(m.floor) ? stops[m.floor] : stops[(i + 1) % stops.length];
      if (!to || stops.length < 2) fail('one_floor');
      const [w, , d] = footprint(o.type, o.rot), f = [[0, 1], [-1, 0], [0, -1], [1, 0]][o.rot];
      this.teleport(c, [to.x + w / 2 + f[0] * .7, to.y + 0.02, to.z + d / 2 + f[1] * .7]); c.send({ t: 'floor', n: stops.indexOf(to), of: stops.length });
    }
  },

  // ---- cooking: the server owns the clock, so timing can't be faked by a client
  async cook(c, m) {
    this.near(c, m.oid, 'cook');
    const r = Object.hasOwn(K.RECIPES, m.recipe) && K.RECIPES[m.recipe]; if (!r) fail('bad_request');
    if (c.job) { const back = Object.fromEntries(Object.entries(K.RECIPES[c.job.recipe].needs)); if (c.job.step === 0) await this.pay(c, { items: back }, 'cook_cancel'); c.job = null; }
    await this.pay(c, { items: Object.fromEntries(Object.entries(r.needs).map(([k, n]) => [k, -n])) }, 'cook');
    c.job = { recipe: m.recipe, step: 0, at: Date.now(), good: true };
    c.send({ t: 'cook', recipe: m.recipe, step: 0 });
  },
  async cookstep(c) {
    const j = c.job; if (!j || j.busy) return;
    const r = K.RECIPES[j.recipe], s = r.steps[j.step], el = (Date.now() - j.at) / 1000;
    if (s.kind === 'time') { if (el < s.secs - K.TIME_WINDOW - 0.6) return c.send({ t: 'cook', recipe: j.recipe, step: j.step, early: true, left: s.secs - el }); if (Math.abs(el - s.secs) > K.TIME_WINDOW + 0.25) j.good = false; }
    else if (el < 0.25) return;
    j.step++; j.at = Date.now();
    if (j.step < r.steps.length) return c.send({ t: 'cook', recipe: j.recipe, step: j.step });
    j.busy = true; c.job = null;
    const n = j.good ? 2 : 1;
    await this.pay(c, { items: { [r.out]: n } }, 'cooked');
    c.send({ t: 'done', what: 'cook', item: r.out, n, perfect: j.good });
  },
  async eat(c, m) {
    const e = K.ITEMS[m.item]?.energy; if (!e) fail('bad_request');
    await this.pay(c, { items: { [m.item]: -1 } }, 'eat');
    c.s.energy = Math.min(100, c.s.energy + e); this.sendMe(c); c.send({ t: 'done', what: 'eat', item: m.item });
  },
  async perfume(c, m) {
    this.near(c, m.oid, 'perfume');
    const P = K.PERFUME, ok = (a, i) => Number.isInteger(i) && i >= 0 && i < a.length;
    if (!Array.isArray(m.notes) || m.notes.length !== 3 || !m.notes.every(n => P.notes.includes(n)) || !ok(P.bottles, m.bottle) || !ok(P.colors, m.color) || !ok(P.first, m.first) || !ok(P.second, m.second) || !ok(P.labels, m.label)) fail('bad_request');
    const items = { bottle: -1 }; for (const n of m.notes) items[n] = (items[n] ?? 0) - 1;
    const id = 'd:' + uuid(); items[id] = 1;
    const d = { id, by: c.id, name: P.first[m.first] + ' ' + P.second[m.second], notes: m.notes, bottle: m.bottle, color: m.color, label: m.label, price: K.perfumeValue(m.notes) };
    if ((c.items.bottle ?? 0) < 1) fail('not_enough_items');
    await this.store.saveDesign(d); await this.pay(c, { items }, 'perfume');
    this.designs[id] = d; this.broadcast({ t: 'design', d }); c.send({ t: 'done', what: 'perfume', item: id });
  },

  // ---- shops
  _shopKind(c, m) {
    const o = this.near(c, m.oid, 'shop');
    if (!o.id.startsWith('g')) return 'market';
    let best = null, bd = 60;
    for (const p of this.pois) { const d = Math.hypot(p.x - o.x, p.z - o.z); if (d < bd && K.SHOPS[p.kind]) { bd = d; best = p; } }
    return best?.kind ?? 'market';
  },
  shop(c, m) { c.send({ t: 'shop', oid: m.oid, kind: HANDLERS._shopKind.call(this, c, m) }); },
  async buy(c, m) {
    const s = K.SHOPS[HANDLERS._shopKind.call(this, c, m)], n = C.clamp(m.n | 0 || 1, 1, 99);
    if (!s.sells?.includes(m.item)) fail('not_sold_here');
    await this.pay(c, { money: -K.ITEMS[m.item].price * n, items: { [m.item]: n } }, 'buy:' + m.item);
    c.send({ t: 'done', what: 'buy', item: m.item, n });
  },
  async sell(c, m) {
    HANDLERS._shopKind.call(this, c, m);
    const price = this.designs[m.item]?.price ?? (K.ITEMS[m.item] ? Math.floor(K.ITEMS[m.item].price * K.SELL_RATE) : 0);
    if (!price) fail('not_sold_here');
    await this.pay(c, { money: price, items: { [m.item]: -1 } }, 'sell:' + m.item);
    c.send({ t: 'done', what: 'sell', item: m.item, pay: price });
  },
  async buyveh(c, m) {
    if (HANDLERS._shopKind.call(this, c, m) !== 'dealer') fail('not_sold_here');
    const d = Object.hasOwn(K.VEHICLES, m.type) && K.VEHICLES[m.type]; if (!d) fail('bad_request');
    if ([...this.vehicles.values()].filter(v => v.ownerId === c.id).length >= 8) fail('garage_full');
    await this.pay(c, { money: -d.price }, 'vehicle:' + m.type);
    const v = this._spawnFor(c, m.type, K.PAINTS.includes(m.color) ? m.color : d.color);
    await this.store.saveVehicle(this.vehData(v)); c.send({ t: 'done', what: 'vehicle', name: d.name, at: [v.x, v.z] });
  },

  // ---- vehicles
  enter(c, m) {
    const v = this.vehicles.get(m.vid); if (!v || c.veh) return;
    if (dist(c.pos, v.x, v.y, v.z) > 9) fail('too_far');
    const d = K.VEHICLES[v.type], mine = !v.ownerId || v.ownerId === c.id;
    let seat = -1; for (let i = mine ? 0 : 1; i < d.seats; i++) if (!v.seats[i]) { seat = i; break; }
    if (seat < 0) fail(mine ? 'vehicle_full' : 'not_yours');
    while (v.seats.length <= seat) v.seats.push(null);
    v.seats[seat] = c.id; c.veh = v.id; c.seat = seat; c.rev++; v.rev++; v.at = Date.now(); v.budget = 6;
    c.send({ t: 'seat', vid: v.id, seat, pos: [v.x, v.y, v.z], yaw: v.yaw });
  },
  exit(c) { this._exit(c); },
  vmv(c, m) {
    const v = this.vehicles.get(c.veh); if (!v || v.seats[0] !== c.id || !finite(m.p, 3) || !Number.isFinite(m.y)) return;
    const now = Date.now(), dt = Math.min(1, (now - v.at) / 1000), d = K.VEHICLES[v.type], [x, y, z] = m.p; v.at = now;
    v.budget = Math.min(d.speed, v.budget + dt * d.speed * 1.3);
    const go = Math.hypot(x - v.x, z - v.z);
    if (go > v.budget || !C.inWorld(Math.floor(x), Math.floor(y), Math.floor(z)) || y - v.y > 3 || SOLID[this.getBlock(Math.floor(x), Math.floor(y + 1.3), Math.floor(z))]) return c.send({ t: 'vfix', pos: [v.x, v.y, v.z], yaw: v.yaw });
    v.budget -= go; Object.assign(v, { x, y, z, yaw: m.y, speed: C.clamp(+m.s || 0, -d.speed, d.speed), steer: C.clamp(+m.w || 0, -1, 1), dirty: true }); v.rev++;
    for (const id of v.seats) { const p = id && this.clients.get(id); if (p) { p.pos = [x, y, z]; p.yaw = m.y; p.rev++; } }
  },
  async paint(c, m) {
    const v = this.vehicles.get(c.veh); if (!v || v.ownerId !== c.id || !K.PAINTS.includes(m.color)) fail('not_yours');
    await this.pay(c, { money: -50 }, 'paint'); v.color = m.color; v.rev++; v.dirty = true;
  },
  recall(c, m) {
    const v = this.vehicles.get(m.vid); if (!v || v.ownerId !== c.id) fail('not_yours');
    if (v.seats.some(Boolean)) fail('vehicle_full');
    this._park(v, c); c.send({ t: 'done', what: 'recall', name: K.VEHICLES[v.type].name });
  },
  garage(c) { c.send({ t: 'garage', list: [...this.vehicles.values()].filter(v => v.ownerId === c.id).map(v => this.vehData(v)) }); },

  // ---- careers
  career(c, m) {
    if (m.id !== null && !Object.hasOwn(K.CAREERS, m.id)) fail('bad_request');
    c.s.career = m.id; c.mission = null; this.sendMe(c); this.broadcast({ t: 'roster', roster: this.roster() });
  },
  mission(c, m) {
    const k = K.CAREERS[c.s.career]; if (!k) fail('no_career');
    if (m.quit) { c.mission = null; return this.sendMe(c); }
    const i = Number.isInteger(m.i) && k.missions[m.i] ? m.i : (Math.random() * k.missions.length) | 0;
    c.mission = { career: c.s.career, i, step: 0, n: 0, since: 0, targets: [] };
    c.mission.targets = this._targets(c, k.missions[i].steps[0]); this.sendMe(c);
  },
  async work(c, m) {
    const M = c.mission; if (!M || M.busy) return;
    const s = this._step(c); if (s.build) return;
    const p = this.poi[M.targets[M.n]];
    if (Math.hypot(p.x + .5 - c.pos[0], p.z + .5 - c.pos[2]) > (s.ride ? 16 : 9)) fail('too_far');
    if (s.ride && !c.veh) fail('need_vehicle');
    if (!m.done) { M.since = Date.now(); return; }
    if (s.have) { await this.pay(c, { items: { [s.have]: -1 } }, 'serve'); return this._advance(c); }
    if (!M.since || Date.now() - M.since < (s.secs - 0.25) * 1000) fail('too_soon');
    M.busy = true; try { await this._advance(c); } finally { M.busy = false; }
  },

  // ---- social: preset phrases and emotes only
  say(c, m) {
    if (!c.sayRate.take()) fail('slow_down');
    const msg = Number.isInteger(m.p) && K.PHRASES[m.p] ? { t: 'say', from: c.id, p: m.p } : K.EMOTES.includes(m.e) ? { t: 'say', from: c.id, e: m.e } : fail('bad_request');
    for (const o of this.clients.values()) if (!o.blocked.has(c.id) && !c.blocked.has(o.id)) o.send(msg);
  },
  home(c, m) { this._exit(c); this.teleport(c, (!m.plaza && c.s.home) || SPAWN); },
  goto(c, m) {
    const p = typeof m.poi === 'string' && Object.hasOwn(this.poi, m.poi) && this.poi[m.poi]; if (!p) fail('bad_request');
    if (this.meta.mode !== 'free' || c.mission) fail('no_travel');
    const z = p.z + (p.z > p.spot[2] ? 1.8 : -.8), y = p.y;
    const clear = (x) => { for (const a of [x - .4, x + .4]) for (const h of [0, 1]) if (SOLID[this.getBlock(Math.floor(a), y + h, Math.floor(z))]) return false; return ![...this.clients.values()].some(q => q !== c && Math.hypot(q.pos[0] - x, q.pos[2] - z) < 1); };
    const x = [.5, 1.7, -.7, 2.9, -1.9].map(d => p.x + d).find(clear) ?? p.x + .5; // friends land side by side
    this._exit(c); this.teleport(c, [x, y + .02, z]);
  },
  look(c, m) { c.look = K.cleanLook(m.look); this.broadcast({ t: 'roster', roster: this.roster() }); this.onLook?.(c); },
  block(c, m) { if (typeof m.id === 'string' && m.id !== c.id) { m.off ? c.blocked.delete(m.id) : c.blocked.add(m.id); this.onBlock?.(c, m.id, !!m.off); } },
  async report(c, m) {
    const why = ['unkind', 'griefing', 'cheating', 'bad_name', 'other'];
    if (typeof m.id !== 'string' || m.id === c.id || !this.clients.has(m.id) || !why.includes(m.why)) fail('bad_request');
    await this.store.report({ from: c.id, target: m.id, why: m.why, pos: c.pos.map(Math.round) }); c.send({ t: 'done', what: 'report' });
  },
  ping(c, m) { c.send({ t: 'pong', at: m.at }); },
};
