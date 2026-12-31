import * as THREE from 'three';
import * as C from '../shared/constants.js';
import { B, BLOCKS, SOLID, OPAQUE } from '../shared/blocks.js';
import { OBJECTS, footprint } from '../shared/objects.js';
import { ObjectIndex } from '../shared/objindex.js';
import { CAREERS, VEHICLES, PHRASES, RECIPES, itemName, poiMatches } from '../shared/catalog.js';
import { cityContents, CELL, walkRoute } from '../shared/worldgen.js';
import { placeOnRoute, NPC_SPEED } from '../shared/npc.js';
import { moveBody, hits, raycast, rayBox } from '../shared/physics.js';
import { Volume, rotateVolume } from '../shared/volume.js';
import { Chunks } from './chunks.js';
import { Sky } from './render/sky.js';
import { Props, objectGeometry, objectMatrix } from './render/props.js';
import { Avatar, ANIM, label } from './render/avatar.js';
import { VehicleView, seatOffset } from './render/vehicles.js';
import { ghostMat } from './render/materials.js';
import { box } from './render/shapes.js';
import { mainColor } from './render/textures.js';
import { sfx, engine, ambience } from './audio.js';

/** Graphics levels. 0 is tuned for budget tablets such as the Amazon Fire. */
export const QUALITY = [
  { name: 'Light', view: 6, pr: .85, props: 34, shadow: 0, lights: 0, people: 30, traffic: 6 },
  { name: 'Balanced', view: 8, pr: 1, props: 52, shadow: 0, lights: 2, people: 48, traffic: 10 },
  { name: 'High', view: 10, pr: 1.5, props: 72, shadow: 1024, lights: 4, people: 70, traffic: 14 },
  { name: 'Ultra', view: 14, pr: 2, props: 96, shadow: 2048, lights: 5, people: 100, traffic: 16 },
];
const dirOf = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
const lerpAng = (a, b, k) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; };
const V3 = THREE.Vector3;

export class Game {
  constructor(canvas, input, workerSource, ui) {
    this.ui = ui; this.input = input; this.canvas = canvas;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.toneMapping = THREE.NoToneMapping;
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(68, 1, .08, 900); this.scene.add(this.cam);
    this.objects = new ObjectIndex(); this.chunks = new Chunks(this.scene, this.objects, workerSource); this.props = new Props(this.scene, this.objects); this.chunks.onObjects = () => { this.props.dirty = true; };
    this.sky = new Sky(this.scene); this.pois = cityContents().pois; this.poi = Object.fromEntries(this.pois.map(p => [p.id, p]));
    this.pos = [0, 40, 0]; this.vel = [0, 0, 0]; this.yaw = 0; this.pitch = -.15; this.face = 0; this.third = true; this.zoom = 5; this.players = new Map(); this.vehicles = new Map(); this.npcs = new Map(); this.traffic = [];
    this.build = { on: false, tool: 'place', block: B.white, a: null, height: 3, ghost: null, undo: [], redo: [], pending: new Map(), cid: 0, mirror: false };
    this.outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.01, 1.01, 1.01)), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: .9 })); this.outline.visible = false; this.scene.add(this.outline);
    this.ghosts = new THREE.Group(); this.scene.add(this.ghosts); this.beam = new THREE.Mesh(new THREE.CylinderGeometry(.7, .7, 90, 12, 1, true), new THREE.MeshBasicMaterial({ color: '#ffc933', transparent: true, opacity: .32, side: THREE.DoubleSide, depthWrite: false, fog: false })); this.beam.visible = false; this.scene.add(this.beam);
    this.parts = []; this.mode = 'menu'; this.q = 1; this.t = 0; this.setQuality(1); this.resize(); addEventListener('resize', () => this.resize());
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.ui.fatal('graphics'); });
    document.fonts.load('600 40px "Fredoka Variable"').catch(() => {}).then(() => this.#signs()); this.last = performance.now(); const loop = (now) => { requestAnimationFrame(loop); this.frame(Math.min(.1, (now - this.last) / 1000), now); this.last = now; }; requestAnimationFrame(loop);
  }
  resize() { const w = innerWidth, h = innerHeight; this.gl.setPixelRatio(Math.min(devicePixelRatio || 1, QUALITY[this.q].pr)); this.gl.setSize(w, h, false); this.cam.aspect = w / h; this.cam.fov = w < h ? 78 : 66; this.cam.updateProjectionMatrix(); }
  setQuality(i) { this.q = i; const q = QUALITY[i]; this.chunks.view = q.view; this.gl.shadowMap.enabled = !!q.shadow; this.sky.shadows(!!q.shadow, q.shadow || 1024); this.props.setLights(q.lights); this.props.dirty = true; this.scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); this.resize(); }
  /** Auto graphics: watch real frame times, step down quickly and up carefully. */
  #autoQuality(dt) {
    if (!this.auto || this.mode !== 'play' || document.hidden) return; const A = (this.aq ??= { t: 0, n: 0, cap: 3 }); A.t += dt; A.n++;
    if (A.t < 6) return; const fps = A.n / A.t; this.fps = fps; A.t = A.n = 0; if (A.skip) { A.skip--; return; }
    if (fps < 27 && this.q > 0) { A.cap = this.q - 1; this.setQuality(this.q - 1); A.skip = 1; } else if (fps > 53 && this.q < Math.min(2, A.cap)) { this.setQuality(this.q + 1); A.skip = 1; }
  }

  // ------------------------------------------------------------ session
  start(net) { this.net = net; }
  stop() { this.net?.close(); this.net = null; this.mode = 'menu'; engine(null); this.#clear(); }
  #clear() { for (const p of this.players.values()) this.#dropPlayer(p); this.players.clear(); for (const v of this.vehicles.values()) v.view.dispose(); this.vehicles.clear(); for (const n of this.npcs.values()) { n.av?.dispose(); n.tag?.done(); } this.npcs.clear(); this.me?.dispose(); this.me = null; this.drive = null; this.pose = null; this.cancelGhost(); this.chunks.reset(this.chunks.seed); Object.assign(this.build, { on: false, a: null, undo: [], redo: [] }); this.build.pending.clear(); }
  on(m) { this['on_' + m.t]?.(m); this.ui.message(m); }
  on_welcome(m) {
    const again = this.mode === 'play' && this.world?.id === m.world.id;
    this.world = m.world; this.id = m.you; this.role = m.role; this.look = m.look; this.setClock(m.clock); this.designs = m.designs;
    if (!again) { this.#clear(); this.chunks.reset(m.world.seed); this.me = new Avatar(m.look); this.scene.add(this.me.root); this.yaw = m.yaw; this.third = true; }
    else { this.build.pending.clear(); for (const p of this.players.values()) this.#dropPlayer(p); this.players.clear(); for (const v of this.vehicles.values()) v.view.dispose(); this.vehicles.clear(); const l = this.chunks.resync(); for (let i = 0; i < l.length; i += 48) this.net.send({ t: 'sub', cols: l.slice(i, i + 48) }); }
    this.chunks.view = QUALITY[this.q].view; this.pos = [...m.pos]; this.vel = [0, 0, 0]; this.drive = null; this.pose = null; this.fly = false; this.mode = 'play'; this.input.enabled = true;
    if (!this.npcs.size) for (const n of m.npcs) this.npcs.set(n.id, { ...n }); for (const p of m.plans) this.npcs.get(p.id).plan = p;
    this.on_roster(m);
  }
  setClock(c) { this.ck = c; this.ckAt = performance.now(); }
  get clock() { return (this.ck ?? 430) + (performance.now() - (this.ckAt ?? 0)) / 1000; }
  on_time(m) { this.setClock(m.clock); }
  on_npc(m) { for (const p of m.plans) { const n = this.npcs.get(p.id); if (n) n.plan = p; } }
  on_col(m) { this.chunks.receive(m); }
  on_reload() { const l = this.chunks.resync(); for (let i = 0; i < l.length; i += 48) this.net.send({ t: 'sub', cols: l.slice(i, i + 48) }); this.build.undo = []; this.build.redo = []; }
  on_world(m) { this.world = m.world; } on_role(m) { this.role = m.role; if (m.role === 'guest') this.setBuild(false); }
  on_design(m) { this.designs[m.d.id] = m.d; }
  on_me(m) { this.state = m; const u = m.career && CAREERS[m.career].uniform; if (this.me && this.uniform !== u) { this.uniform = u; this.me.dress(this.look, u); } }
  on_roster(m) {
    this.roster = m.roster; const here = new Set(m.roster.map(r => r.id));
    for (const [id, p] of this.players) if (!here.has(id)) { this.#dropPlayer(p); this.players.delete(id); }
    for (const r of m.roster) { if (r.id === this.id) { this.look = r.look; this.me?.dress(r.look, r.career && CAREERS[r.career].uniform); } const p = this.players.get(r.id); if (p?.av) p.av.dress(r.look, r.career && CAREERS[r.career].uniform); }
  }
  #dropPlayer(p) { p.av?.dispose(); p.tag?.done(); p.bub?.done(); }
  on_s(m) {
    for (const [id, x, y, z, yaw, anim, veh, seat] of m.s) {
      let p = this.players.get(id); const r = this.roster.find(q => q.id === id); if (!r) continue;
      if (!p) { p = { id, pos: [x, y, z], yaw, av: new Avatar(r.look, r.career && CAREERS[r.career].uniform), tag: label(r.name) }; this.scene.add(p.av.root, p.tag); this.players.set(id, p); }
      if (Math.hypot(x - p.pos[0], z - p.pos[2]) > 14) p.pos = [x, y, z];
      Object.assign(p, { to: [x, y, z], toYaw: yaw, anim, veh, seat });
    }
    for (const [id, x, y, z, yaw, speed, steer, seats, color, type, owner] of m.v) {
      let v = this.vehicles.get(id);
      if (!v) { if (!type) continue; v = { id, type, owner, pos: [x, y, z], yaw, view: new VehicleView(type, color) }; this.scene.add(v.view.root); this.vehicles.set(id, v); }
      if (v.view.color !== color) v.view.paint(color); v.seats = seats;
      if (this.drive?.v === v && this.drive.seat === 0) continue;
      if (Math.hypot(x - v.pos[0], z - v.pos[2]) > 16) { v.pos = [x, y, z]; v.yaw = yaw; } Object.assign(v, { to: [x, y, z], toYaw: yaw, speed });
    }
    for (const id of m.gone) { const p = this.players.get(id); if (p) { this.#dropPlayer(p); this.players.delete(id); } const v = this.vehicles.get(id); if (v && this.drive?.v !== v) { v.view.dispose(); this.vehicles.delete(id); } }
  }
  on_tp(m) { this.pos = [...m.pos]; this.vel = [0, 0, 0]; this.pose = null; if (this.drive) this.#leaveSeat(); }
  on_seat(m) { const v = this.vehicles.get(m.vid); if (!v) return this.net.send({ t: 'exit' }); this.drive = { v, seat: m.seat, speed: 0, steer: 0 }; v.pos = [...m.pos]; v.yaw = m.yaw; this.yaw = m.yaw; this.pitch = -.22; this.pose = null; this.setBuild(false); sfx('door'); this.ui.refresh(); }
  on_vfix(m) { if (this.drive) { this.drive.v.pos = [...m.pos]; this.drive.v.yaw = m.yaw; this.drive.speed = 0; } }
  #leaveSeat() { this.drive = null; engine(null); this.ui.refresh(); }
  on_obj(m) { const o = this.objects.byId.get(m.id); if (o) { o.on = m.on; this.objects.refresh(o); this.props.dirty = true; sfx(OBJECTS[o.type].cat === 'Doors' ? 'door' : 'tap'); } }
  on_say(m) { const p = m.from === this.id ? { av: this.me, me: true } : this.players.get(m.from); if (!p) return; if (m.e) { if (p.me) this.emote = { a: ANIM[m.e], until: this.t + 4 }; return; } sfx('say'); if (p.me) { this.myBub?.done(); this.myBub = label(PHRASES[m.p], { bg: '#fff', fg: '#1d2350' }); this.myBub.until = this.t + 5; this.scene.add(this.myBub); } else { p.bub?.done(); p.bub = label(PHRASES[m.p], { bg: '#fff', fg: '#1d2350' }); p.bub.until = this.t + 5; this.scene.add(p.bub); } }

  // ------------------------------------------------------------ edits (predicted locally, confirmed by the server)
  applyOps(ops) { for (let i = 0; i < ops.length; i += 5) this.chunks.set(ops[i], ops[i + 1], ops[i + 2], ops[i + 4]); }
  on_edit(m) { this.applyOps(m.ops); for (const id of m.rm) this.objects.remove(id); for (const o of m.add) if (this.chunks.has(o.x, o.z)) this.objects.add(o); this.props.dirty = true; }
  commit({ ops = [], objs = [], rm = [] }, to = 'undo') {
    if (!ops.length && !objs.length && !rm.length) return false;
    if (this.role === 'guest') { this.ui.toast('no_permission'); return false; }
    if (ops.length > C.MAX_OPS * 5) { this.ui.toast('too_big'); return false; }
    const cid = ++this.build.cid, removed = rm.map(id => this.objects.byId.get(id)).filter(Boolean).map(({ type, x, y, z, rot, id }) => ({ type, x, y, z, rot, id }));
    if (!this.net.send({ t: 'edit', cid, ops, objs: objs.map(({ type, x, y, z, rot }) => ({ type, x, y, z, rot })), rm })) { this.ui.toast('offline'); return false; }
    this.build.pending.set(cid, { ops, removed, to }); this.applyOps(ops); for (const id of rm) this.objects.remove(id); this.props.dirty = true; return true;
  }
  on_ack(m) {
    const p = this.build.pending.get(m.cid); if (!p) return; this.build.pending.delete(m.cid);
    for (const o of m.add) this.objects.add(o); this.props.dirty = true;
    const inv = []; for (let i = p.ops.length - 5; i >= 0; i -= 5) inv.push(p.ops[i], p.ops[i + 1], p.ops[i + 2], p.ops[i + 4], p.ops[i + 3]);
    const e = { ops: inv, objs: p.removed, rm: m.add.map(o => o.id) }; const L = this.build[p.to === 'undo' || p.to === 'again' ? 'undo' : 'redo']; L.push(e); if (L.length > 60) L.shift(); if (p.to === 'undo') this.build.redo = []; this.ui.refresh();
  }
  on_err(m) {
    const p = this.build.pending.get(m.cid);
    if (p) { this.build.pending.delete(m.cid); for (let i = p.ops.length - 5; i >= 0; i -= 5) if (this.chunks.get(p.ops[i], p.ops[i + 1], p.ops[i + 2]) === p.ops[i + 4]) this.chunks.set(p.ops[i], p.ops[i + 1], p.ops[i + 2], p.ops[i + 3]); for (const o of p.removed) this.objects.add({ ...o }); this.props.dirty = true; }
    if (m.fix) for (let i = 0; i < m.fix.length; i += 4) this.chunks.set(m.fix[i], m.fix[i + 1], m.fix[i + 2], m.fix[i + 3]);
    if (m.code === 'too_far' && this.working) this.working = null;
  }
  undo() { const e = this.build.undo.pop(); if (e) { sfx('erase'); this.commit(e, 'redo'); this.ui.refresh(); } }
  redo() { const e = this.build.redo.pop(); if (e) { sfx('place'); this.commit(e, 'again'); this.ui.refresh(); } }

  // ------------------------------------------------------------ building tools
  setBuild(on) { if (on && this.role === 'guest') return this.ui.toast('no_permission'); if (on && this.drive) this.exitVehicle(); this.build.on = on; this.build.a = null; if (!on) { this.cancelGhost(); if (this.fly && !on) this.fly = false; } this.ui.refresh(); }
  setTool(t) { this.build.tool = t; this.build.a = null; this.cancelGhost(); this.#shape(null); this.ui.refresh(); }
  /** What is under the finger or crosshair. */
  pick(at) {
    const n = at && !at.centre ? new THREE.Vector2((at.x / innerWidth) * 2 - 1, 1 - (at.y / innerHeight) * 2) : new THREE.Vector2(0, 0);
    const rc = new THREE.Raycaster(); rc.setFromCamera(n, this.cam); const o = rc.ray.origin.toArray(), d = rc.ray.direction.toArray(), max = this.build.on ? 60 : 24;
    const h = raycast((x, y, z) => { const b = this.chunks.get(x, y, z); return b && !BLOCKS[b].liquid; }, o, d, max); let best = h && { ...h, kind: 'block' }, t = h ? h.t : max;
    const e = [o[0] + d[0] * t, o[2] + d[2] * t];
    for (const q of this.objects.near(Math.min(o[0], e[0]) - 1, Math.min(o[2], e[1]) - 1, Math.max(o[0], e[0]) + 1, Math.max(o[2], e[1]) + 1)) { const [w, H, D] = footprint(q.type, q.rot); let top = 0; for (const p of OBJECTS[q.type].parts) top = Math.max(top, p[1] + p[4]); const k = rayBox(o, d, [q.x, q.y, q.z, q.x + w, q.y + Math.max(.15, top), q.z + D]); if (k !== null && k < t) { t = k; const p = o.map((v, i) => v + d[i] * (k - .02)).map(Math.floor); best = { kind: 'object', o: q, t, x: p[0], y: p[1], z: p[2], nx: 0, ny: 0, nz: 0 }; } }
    if (!at?.centre && !this.build.on) for (const [kind, map] of [['npc', this.npcs], ['vehicle', this.vehicles]]) for (const q of map.values()) { const p = kind === 'npc' ? q.now : q.pos; if (!p) continue; const r = kind === 'npc' ? .45 : 1.5, k = rayBox(o, d, [p[0] - r, p[1], p[2] - r, p[0] + r, p[1] + 1.8, p[2] + r]); if (k !== null && k < t) { t = k; best = { kind, q, t }; } }
    return best;
  }
  cellFor(h) { return h && (h.kind === 'object' ? [h.x, h.y, h.z] : [h.x + h.nx, h.y + h.ny, h.z + h.nz]); }
  act(tap) {
    const b = this.build;
    if (b.ghost) { if (tap.erase) return this.cancelGhost(); this.#aimGhost(tap); if (!tap.touch && !tap.free) this.confirmGhost(); return; }
    const h = this.pick(tap); if (!h) return; const t = tap.erase ? 'erase' : b.tool;
    if (tap.pick && h.kind === 'block') { b.block = this.chunks.get(h.x, h.y, h.z); return this.ui.refresh(); }
    if (t === 'erase') { if (h.kind === 'object') { if (this.commit({ rm: [h.o.id] })) sfx('erase'); } else if (h.y > 0) { const id = this.chunks.get(h.x, h.y, h.z); if (this.commit({ ops: this.#mirror([[h.x, h.y, h.z]], () => 0) })) { sfx('erase'); this.burst(h.x, h.y, h.z, id); } } return; }
    if (t === 'paint') { if (h.kind !== 'block') return; const id = this.chunks.get(h.x, h.y, h.z); if (id === b.block) return; if (this.commit({ ops: this.#flood(h, id, b.block) })) { sfx('spray'); this.burst(h.x, h.y, h.z, b.block); } return; }
    if (t === 'place') { const c = this.cellFor(h); if (this.#blocked(c)) return sfx('no'); if (this.commit({ ops: this.#mirror([c], () => b.block, true) })) { sfx('place'); this.swing = this.t + .25; } return; }
    if (!b.a) { const c = h.kind === 'block' && h.ny !== 1 && t !== 'wall' ? this.cellFor(h) : this.cellFor(h); b.a = c; sfx('tap'); this.ui.refresh(); }
    else if (t === 'copy') { const e = this.#second(tap) ?? b.a, a = b.a; b.a = null; this.#shape(null); let top = a[1]; for (let y = a[1]; y < Math.min(C.WORLD_H, a[1] + 46); y++) for (let z = Math.min(a[2], e[2]); z <= Math.max(a[2], e[2]); z++) for (let x = Math.min(a[0], e[0]); x <= Math.max(a[0], e[0]); x++) if (this.chunks.get(x, y, z)) top = y; const v = this.capture([a[0], a[1] - 1, a[2]], [e[0], top, e[2]]); v ? this.ui.captured(v) : this.ui.toast('too_big'); }
    else { const cells = this.#cells(b.a, this.#second(tap) ?? b.a, t), ops = this.#ops(cells, () => b.block, t === 'floor'); if (this.commit({ ops })) sfx('place'); b.a = null; this.#shape(null); this.ui.refresh(); }
  }
  /** Don't let people wall themselves in. */
  #blocked([x, y, z]) { if (!SOLID[this.build.block]) return false; const p = this.pos, r = C.PLAYER.w / 2; return x < p[0] + r && x + 1 > p[0] - r && z < p[2] + r && z + 1 > p[2] - r && y < p[1] + C.PLAYER.h - .05 && y + 1 > p[1] + .3; }
  #ops(cells, id, over) { const out = []; for (const [x, y, z] of cells) { if (!C.inWorld(x, y, z) || y < 1 || !this.chunks.has(x, z)) continue; const cur = this.chunks.get(x, y, z), n = id(x, y, z); if (cur === n || (!over && n && SOLID[cur])) continue; out.push(x, y, z, cur, n); } return out; }
  #mirror(cells, id, place) { if (this.build.mirror) { const m = this.build.mirror; cells = [...cells, ...cells.map(([x, y, z]) => [2 * m[0] - x, y, z])].filter((c, i, a) => a.findIndex(q => q.every((v, k) => v === c[k])) === i); } return this.#ops(cells, id, !place); }
  /** Paint a whole connected flat patch of the same block, up to 400 cells. */
  #flood(h, from, to) { const ax = h.nx ? 0 : h.ny ? 1 : 2, open = (c) => !OPAQUE[this.chunks.get(c[0] + h.nx, c[1] + h.ny, c[2] + h.nz)], q = [[h.x, h.y, h.z]], seen = new Set([q[0].join()]), one = this.build.brush === 1; for (let i = 0; i < q.length && q.length < 400 && !one; i++) for (let a = 0; a < 3; a++) if (a !== ax) for (const s of [-1, 1]) { const c = [...q[i]]; c[a] += s; const k = c.join(); if (!seen.has(k) && this.chunks.get(...c) === from && open(c)) { seen.add(k); q.push(c); } } return this.#ops(q, () => to, true); }
  #second(tap) { // where the ray meets the starting height, so drags feel like drawing on the ground
    const n = tap && !tap.centre ? new THREE.Vector2((tap.x / innerWidth) * 2 - 1, 1 - (tap.y / innerHeight) * 2) : new THREE.Vector2(), rc = new THREE.Raycaster(); rc.setFromCamera(n, this.cam); const { origin: o, direction: d } = rc.ray, t = (this.build.a[1] + .02 - o.y) / d.y; if (!(t > 0) || t > 70) { const h = this.pick(tap); return h && this.cellFor(h); }
    const L = 40, c = (v, a) => C.clamp(Math.floor(v), a - L, a + L); return [c(o.x + d.x * t, this.build.a[0]), this.build.a[1], c(o.z + d.z * t, this.build.a[2])];
  }
  #cells(a, b, t) {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), z0 = Math.min(a[2], b[2]), z1 = Math.max(a[2], b[2]), y = a[1], H = this.build.height, out = [];
    if (t === 'floor' || t === 'copy') { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) out.push([x, y, z]); }
    else if (t === 'room') { for (let h = 0; h < H; h++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) if (x === x0 || x === x1 || z === z0 || z === z1) out.push([x, y + h, z]); }
    else { const X = x1 - x0 >= z1 - z0, n = X ? x1 - x0 : z1 - z0; for (let i = 0; i <= n; i++) for (let h = 0; h < H; h++) out.push(X ? [x0 + i, y + h, a[2]] : [a[0], y + h, z0 + i]); }
    return out;
  }
  #cube(color) { return (this.cubes ??= new Map()).get(color) ?? this.cubes.set(color, box(1, 1, 1, .5, 0, .5, color)).get(color); }
  #shape(cells) {
    const key = cells ? cells.length + cells[0].join() + cells.at(-1).join() + this.build.block : ''; if (key === this.shapeKey) return; this.shapeKey = key; this.shape?.dispose(); if (this.shape) this.scene.remove(this.shape); this.shape = null; if (!cells) return;
    const m = new THREE.InstancedMesh(this.#cube(mainColor(BLOCKS[this.build.block].tex[1])), ghostMat, cells.length), M = new THREE.Matrix4(); cells.forEach((c, i) => m.setMatrixAt(i, M.makeTranslation(...c))); m.frustumCulled = false; this.shape = m; this.scene.add(m);
  }
  /** Carry a house, blueprint or piece of furniture as a see-through preview until it is confirmed. */
  hold(g) { this.cancelGhost(); if (!this.build.on) this.setBuild(true); this.build.ghost = { rot: 0, ...g, at: null }; const f = dirOf(this.yaw, 0), d = g.vol ? 5 + Math.max(g.vol.w, g.vol.d) / 2 : 3.2; this.#ghostMesh(); this.#ghostTo([this.pos[0] + f[0] * d, null, this.pos[2] + f[2] * d]); if (g.vol) { this.pitch = Math.min(this.pitch, -.24); this.zoom = Math.max(this.zoom, 9); } this.ui.refresh(); }
  #ghostMesh() {
    this.ghosts.clear(); const g = this.build.ghost;
    if (g.type) { g.size = footprint(g.type, g.rot); for (const q of objectGeometry(g.type)) if (q) { const m = new THREE.Mesh(q, ghostMat); m.matrixAutoUpdate = false; objectMatrix({ type: g.type, x: 0, y: 0, z: 0, rot: g.rot }, m.matrix); this.ghosts.add(m); } return; }
    const v = (g.cur = rotateVolume(g.vol, g.rot)); g.size = [v.w, v.h, v.d]; const by = new Map();
    for (let y = 0; y < v.h; y++) for (let z = 0; z < v.d; z++) for (let x = 0; x < v.w; x++) { const b = v.get(x, y, z); if (!b) continue; if (x && y && z && x < v.w - 1 && y < v.h - 1 && z < v.d - 1 && OPAQUE[v.get(x - 1, y, z)] && OPAQUE[v.get(x + 1, y, z)] && OPAQUE[v.get(x, y + 1, z)] && OPAQUE[v.get(x, y, z - 1)] && OPAQUE[v.get(x, y, z + 1)]) continue; const c = mainColor(BLOCKS[b].tex[1]); if (!by.has(c)) by.set(c, []); by.get(c).push([x, y, z]); }
    const M = new THREE.Matrix4(); for (const [c, l] of by) { const m = new THREE.InstancedMesh(this.#cube(c), ghostMat, l.length); l.forEach((p, i) => m.setMatrixAt(i, M.makeTranslation(...p))); m.frustumCulled = false; this.ghosts.add(m); }
  }
  #ghostTo(p) {
    const g = this.build.ghost, [w, , d] = g.size, x = Math.round(p[0] - w / 2), z = Math.round(p[2] - d / 2); let y = p[1];
    if (y === null || g.vol) { y = this.groundAt(x + w / 2, Math.min(C.WORLD_H - 1, this.pos[1] + 3), z + d / 2); if (g.vol && g.sink !== false) y -= 1; }
    g.at = [x, Math.max(1, y), z]; this.ghosts.position.set(x + .001, g.at[1] + .004, z + .001);
  }
  groundAt(x, y, z) { let k = Math.floor(y); while (k > 0 && !this.chunks.solid(Math.floor(x), k, Math.floor(z))) k--; return k + 1; }
  #aimGhost(tap) { const g = this.build.ghost, h = this.pick(tap); if (!h || !g) return; const c = this.cellFor(h), front = h.kind === 'block' && !h.ny; const [w, , d] = g.size; this.#ghostTo([c[0] + (front && h.nx < 0 ? 1 - w / 2 : front && h.nx > 0 ? w / 2 : w & 1 ? .5 : 0), c[1], c[2] + (front && h.nz < 0 ? 1 - d / 2 : front && h.nz > 0 ? d / 2 : d & 1 ? .5 : 0)]); }
  nudgeGhost(dx, dy, dz) { const g = this.build.ghost; if (!g) return; g.at = [g.at[0] + dx, C.clamp(g.at[1] + dy, 1, C.WORLD_H - 2), g.at[2] + dz]; g.pinned = true; this.ghosts.position.set(...g.at); }
  turnGhost() { const g = this.build.ghost; if (!g) return; const c = [g.at[0] + g.size[0] / 2, g.at[1], g.at[2] + g.size[2] / 2]; g.rot = (g.rot + 1) & 3; this.#ghostMesh(); g.at = [Math.round(c[0] - g.size[0] / 2), c[1], Math.round(c[2] - g.size[2] / 2)]; this.ghosts.position.set(...g.at); sfx('tap'); }
  cancelGhost() { if (!this.build.ghost) return; this.build.ghost = null; this.ghosts.clear(); this.ui.refresh(); }
  confirmGhost() {
    const g = this.build.ghost; if (!g) return; const [X, Y, Z] = g.at;
    if (g.type) { if (this.commit({ objs: [{ type: g.type, x: X, y: Y, z: Z, rot: g.rot }] })) { sfx('place'); if (!g.again) this.cancelGhost(); } return; }
    const v = g.cur, ops = [], rm = new Set();
    for (let y = 0; y < v.h; y++) for (let z = 0; z < v.d; z++) for (let x = 0; x < v.w; x++) { const b = v.get(x, y, z), wx = X + x, wy = Y + y, wz = Z + z; if (!C.inWorld(wx, wy, wz) || !this.chunks.has(wx, wz)) continue; const cur = this.chunks.get(wx, wy, wz); if (b ? cur !== b : y > 0 && cur && this.#inside(v, x, y, z)) ops.push(wx, wy, wz, cur, b); }
    for (const o of this.objects.near(X, Z, X + v.w, Z + v.d)) if (o.x >= X && o.x < X + v.w && o.z >= Z && o.z < Z + v.d && o.y > Y && o.y < Y + v.h) rm.add(o.id);
    if (ops.length > C.MAX_OPS * 5) return this.ui.toast('too_big');
    if (this.commit({ ops, objs: v.objects.map(o => ({ ...o, x: o.x + X, y: o.y + Y, z: o.z + Z })), rm: [...rm].slice(0, C.MAX_OBJS) })) { sfx('win'); this.cancelGhost(); this.ui.event('bigbuild'); }
  }
  /** Empty blueprint cells under a roof should be cleared (so rooms aren't full of hillside); open-air ones are left alone. */
  #inside(v, x, y, z) { for (let k = y + 1; k < v.h; k++) if (v.get(x, k, z)) return true; return false; }
  capture(a, b) { const lo = a.map((v, i) => Math.min(v, b[i])), hi = a.map((v, i) => Math.max(v, b[i])); if (hi.some((v, i) => v - lo[i] >= 48)) return null; const v = new Volume(hi[0] - lo[0] + 1, hi[1] - lo[1] + 1, hi[2] - lo[2] + 1); for (let y = 0; y < v.h; y++) for (let z = 0; z < v.d; z++) for (let x = 0; x < v.w; x++) v.set(x, y, z, this.chunks.get(lo[0] + x, lo[1] + y, lo[2] + z)); for (const o of this.objects.near(lo[0], lo[2], hi[0], hi[2])) { const [w, , d] = footprint(o.type, o.rot); if (o.x >= lo[0] && o.x + w - 1 <= hi[0] && o.z >= lo[2] && o.z + d - 1 <= hi[2] && o.y >= lo[1] && o.y <= hi[1]) v.obj(o.type, o.x - lo[0], o.y - lo[1], o.z - lo[2], o.rot); } return v; }
  burst(x, y, z, id) { if (!BLOCKS[id]) return; const g = box(.16, .16, .16, 0, 0, 0, mainColor(BLOCKS[id].tex[1])); for (let i = 0; i < 7; i++) { const m = new THREE.Mesh(g, this.me.torso.material); m.position.set(x + Math.random(), y + Math.random(), z + Math.random()); m.v = [(Math.random() - .5) * 4, 2 + Math.random() * 3, (Math.random() - .5) * 4]; m.life = .6; this.scene.add(m); this.parts.push(m); } }

  // ------------------------------------------------------------ interaction: one list of nearby things you can do
  actions() {
    if (this.mode !== 'play') return []; const out = [], p = this.pos;
    if (this.drive) return [{ key: 'exit', label: VEHICLES[this.drive.v.type].kind === 'bike' ? 'Get off' : 'Get out', icon: 'exit', go: () => this.exitVehicle() }];
    if (this.pose) return [{ key: 'up', label: this.pose.anim === ANIM.sleep ? 'Wake up' : 'Stand up', icon: 'up', go: () => { this.pose = null; } }];
    const M = this.state?.mission;
    if (M) { const s = CAREERS[M.career].missions[M.i].steps[M.step], t = !s.build && this.poi[M.targets[M.n]]; if (t && Math.hypot(t.x + .5 - p[0], t.z + .5 - p[2]) < 8.5 && !s.ride) out.push({ key: 'work' + M.step + '.' + M.n, label: s.verb, icon: 'star', main: true, d: -9, secs: s.have ? 0 : s.secs, go: () => this.work(s) }); }
    if (!this.build.on) {
      for (const n of this.npcs.values()) if (n.now && !n.hidden) { const d = Math.hypot(n.now[0] - p[0], n.now[1] - p[1], n.now[2] - p[2]); if (d < 3) out.push({ key: n.id, label: 'Talk to ' + n.name, icon: 'chat', d: d + .8, go: () => { n.talk = this.t + 6; this.ui.talk(n); } }); }
      for (const v of this.vehicles.values()) { const d = Math.hypot(v.pos[0] - p[0], v.pos[1] - p[1], v.pos[2] - p[2]); if (d < 4.6) { const mine = !v.owner || v.owner === this.id, taken = v.seats?.[0]; out.push({ key: v.id, label: (mine && !taken ? (VEHICLES[v.type].kind === 'bike' ? 'Ride ' : 'Drive ') : 'Hop in: ') + VEHICLES[v.type].name.toLowerCase(), icon: 'car', d: d - 1.5, go: () => this.net.send({ t: 'enter', vid: v.id }) }); } }
    }
    const f = dirOf(this.face, 0);
    if (!this.build.on) for (const o of this.objects.near(p[0] - 4, p[2] - 4, p[0] + 4, p[2] + 4)) { const D = OBJECTS[o.type]; if (!D.use) continue; const [w, , d] = footprint(o.type, o.rot), dx = C.clamp(p[0], o.x, o.x + w) - p[0], dz = C.clamp(p[2], o.z, o.z + d) - p[2], l = Math.hypot(dx, dz); if (l > 2.3 || o.y > p[1] + 2.2 || o.y < p[1] - 1.2) continue; const facing = l > .1 ? (dx * f[0] + dz * f[2]) / l : 1; out.push({ key: o.id, label: D.label, icon: D.use, d: l + (1 - facing) * .9 + (D.light ? 1.2 : 0) + (D.use === 'sit' ? .3 : 0), go: () => this.use(o) }); }
    return out.sort((a, b) => a.d - b.d).slice(0, 2);
  }
  use(o) {
    const D = OBJECTS[o.type], [w, , d] = footprint(o.type, o.rot), c = [o.x + w / 2, o.y, o.z + d / 2], yaw = -o.rot * Math.PI / 2;
    if (Math.hypot(c[0] - this.pos[0], c[2] - this.pos[2]) > C.REACH_USE + 1) return this.ui.toast('too_far');
    if (D.use === 'sit') { this.pose = { anim: ANIM.sit, pos: [c[0], o.y + (o.type === 'school_desk' ? .02 : -.02), c[2]], yaw }; if (w > 1 || d > 1) { const s = o.rot & 1 ? 2 : 0, len = o.rot & 1 ? d : w; this.pose.pos[s] = (s ? o.z : o.x) + C.clamp(Math.floor(this.pos[s] - (s ? o.z : o.x)), 0, len - 1) + .5; } return; }
    if (D.use === 'sleep') { const f = dirOf(yaw, 0); this.pose = { anim: ANIM.sleep, pos: [c[0] - f[0] * .1, o.y + .42, c[2] - f[2] * .1], yaw: yaw + Math.PI, bed: true }; }
    if (['cook', 'perfume', 'wardrobe', 'jobs'].includes(D.use)) return this.ui.station(D.use, o);
    this.net.send({ t: D.use === 'shop' ? 'shop' : 'use', oid: o.id }); if (D.use === 'shower') sfx('splash');
  }
  work(s) { if (s.have && !(this.state.items[s.have] > 0)) return this.ui.toast(`You need ${itemName(s.have).toLowerCase()} first. ${Object.values(RECIPES).some(r => r.out === s.have) ? 'Make some at a cooker!' : 'Look in the shops!'}`); if (s.have) return this.net.send({ t: 'work', done: true }); if (this.working) return; this.net.send({ t: 'work' }); this.working = { until: this.t + s.secs, len: s.secs, at: [...this.pos] }; this.emote = { a: ANIM.work, until: this.t + s.secs }; }
  exitVehicle() { this.net.send({ t: 'exit' }); this.#leaveSeat(); sfx('door'); }
  target() { const M = this.state?.mission; if (M) { const s = CAREERS[M.career].missions[M.i].steps[M.step]; return s.build ? null : this.poi[M.targets[M.n]]; } return this.waypoint ? this.poi[this.waypoint] : null; }

  // ------------------------------------------------------------ frame
  /** Place names fade out up close so they never cover what you're building. */
  #fadeSigns() { for (const s of this.signs ?? []) { const d = s.position.distanceTo(this.cam.position), o = this.build.on ? 0 : C.clamp((d - 13) / 7, 0, 1); s.visible = o > 0; s.material.opacity = o; } }
  frame(dt, now) {
    this.#fadeSigns();
    this.t += dt; const I = this.input; this.#autoQuality(dt);
    if (this.mode === 'menu') { const a = now / 26000; this.menuAt = [Math.sin(a) * 86 - 18, 0, Math.cos(a) * 86 + 20]; this.chunks.view = Math.max(9, QUALITY[this.q].view); this.chunks.update(-18, 20, null, (cx, cz) => this.menuObjects(cx, cz)); this.cam.position.set(this.menuAt[0], 66 + Math.sin(a * 2) * 8, this.menuAt[2]); this.cam.lookAt(-18, 42, 20); this.sky.update(dt, C.DAY_SECONDS * .725 + now / 9000, 3, this.cam.position, new V3(-18, 24, 20), this.chunks.view * 16 + 40); this.props.update(-18, 24, 20, QUALITY[this.q].props, this.sky.night); this.#traffic(dt, now / 1000); this.gl.render(this.scene, this.cam); I.taps.length = 0; return; }
    I.poll(); this.yaw += I.look[0]; this.pitch = C.clamp(this.pitch + I.look[1], -1.45, 1.35); const turned = I.look[0] || I.look[1]; if (turned) this.lookAt = this.t; I.look = [0, 0]; if (I.zoom) { this.zoom = C.clamp(this.zoom + I.zoom, 2, 12); I.zoom = 0; }
    this.chunks.update(this.pos[0], this.pos[2], this.net);
    const ready = this.chunks.has(Math.floor(this.pos[0]), Math.floor(this.pos[2])); this.loaded = ready && this.chunks.cols.get(C.colKey(Math.floor(this.pos[0]) >> 4, Math.floor(this.pos[2]) >> 4)).meshed;
    if (ready) this.drive ? this.#driveStep(dt) : this.#walk(dt);
    this.#others(dt); this.#camera(dt); this.#tools(); this.#net(now); this.#traffic(dt, this.clock); this.#citizens(dt);
    if (this.working) { const w = this.working; if (Math.hypot(this.pos[0] - w.at[0], this.pos[2] - w.at[2]) > 3) { this.working = null; this.ui.toast('stay_close'); } else if (this.t >= w.until + .1) { this.working = null; this.net.send({ t: 'work', done: true }); } }
    const M = this.state?.mission; if (M && this.drive?.seat === 0 && !this.working) { const s = CAREERS[M.career].missions[M.i].steps[M.step], t = s.ride && this.poi[M.targets[M.n]]; if (t && Math.hypot(t.x - this.pos[0], t.z - this.pos[2]) < 15 && Math.abs(this.drive.speed) < 3) this.work(s); }
    const tg = this.target(); this.beam.visible = !!tg; if (tg) { this.beam.position.set(tg.x + .5, tg.y + 45, tg.z + .5); this.beam.material.opacity = .24 + Math.sin(this.t * 3) * .08; if (this.waypoint && !M && Math.hypot(tg.x - this.pos[0], tg.z - this.pos[2]) < 6) { this.waypoint = null; this.ui.arrived(tg); } }
    for (let i = this.parts.length - 1; i >= 0; i--) { const p = this.parts[i]; p.life -= dt; p.v[1] -= 14 * dt; p.position.x += p.v[0] * dt; p.position.y += p.v[1] * dt; p.position.z += p.v[2] * dt; if (p.life <= 0) { this.scene.remove(p); this.parts.splice(i, 1); } }
    this.sky.update(dt, this.clock, this.world.seed, this.cam.position, new V3(...this.pos), this.chunks.view * 16 - 6); this.props.update(...this.pos, QUALITY[this.q].props, this.sky.night);
    if ((this.amb = (this.amb ?? 0) + dt) > 1) { this.amb = 0; ambience(this.sky.night, this.sky.wet); }
    this.gl.render(this.scene, this.cam); this.ui.tick(this, now);
  }
  menuObjects(cx, cz) { if (!this.menuIdx) { this.menuIdx = new ObjectIndex(); for (const o of cityContents().objects) this.menuIdx.add({ ...o }); } return this.menuIdx.column(cx, cz).map(o => ({ ...o })); }

  #walk(dt) {
    const I = this.input, [mx, my] = I.move, P = C.PLAYER, v = this.vel, len = Math.min(1, Math.hypot(mx, my));
    if (this.pose) { if (len > .3 || I.jump) { this.pose = null; const h = this.groundAt(this.pos[0], this.pos[1] + 1.2, this.pos[2]); if (hits(this.chunks, ...this.pos)) { for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0], [0, 2], [2, 0], [0, -2], [-2, 0]]) if (!hits(this.chunks, this.pos[0] + dx, h, this.pos[2] + dz)) { this.pos = [this.pos[0] + dx, h, this.pos[2] + dz]; break; } } } else { this.pos = [...this.pose.pos]; this.face = this.pose.yaw; this.anim = this.pose.anim; this.me.root.position.set(...this.pos); this.me.root.rotation.y = this.face; this.me.update(dt, this.anim); return; } }
    const f = [Math.sin(this.yaw), Math.cos(this.yaw)], r = [-Math.cos(this.yaw), Math.sin(this.yaw)], feet = this.chunks.get(Math.floor(this.pos[0]), Math.floor(this.pos[1] + .5), Math.floor(this.pos[2])), wet = !!BLOCKS[feet]?.liquid, tired = (this.state?.energy ?? 100) < 10;
    const run = I.run && !tired, sp = this.fly ? (run ? P.fly * 1.5 : P.fly * .8) : wet ? 3.2 : run ? P.run : P.walk, k = 1 - Math.exp(-dt * (this.ground || this.fly ? 14 : 5));
    v[0] += ((f[0] * my + r[0] * mx) * sp - v[0]) * k; v[2] += ((f[1] * my + r[1] * mx) * sp - v[2]) * k;
    if (this.fly) v[1] += (((I.jump ? 1 : 0) - (I.down ? 1 : 0)) * 9 - v[1]) * k; else if (wet) { v[1] = Math.max(v[1] - 9 * dt, -2.2); if (I.jump) v[1] = 4.2; } else { v[1] = Math.max(-42, v[1] - P.gravity * dt); if (I.jump && this.ground) { v[1] = P.jump; this.ground = false; sfx('jump'); } }
    const air = !this.ground, fall = v[1], s = moveBody(this.chunks, this.pos, v, dt, this.fly ? { step: 0 } : undefined); this.ground = s.ground; if (this.fly && s.ground && I.down) this.fly = false; if (air && s.ground && fall < -9) sfx('step');
    if (wet && s.wall && len > .2) v[1] = 5; // climb out of pools
    if (this.pos[1] < -4) this.net.send({ t: 'home' });
    const mov = Math.hypot(v[0], v[2]); if (len > .1) this.face = lerpAng(this.face, Math.atan2(v[0], v[2]), 1 - Math.exp(-dt * 13)); else if (this.build.on && this.swing > this.t) this.face = lerpAng(this.face, this.yaw, 1 - Math.exp(-dt * 13));
    let a = this.fly ? ANIM.fly : !this.ground && !wet ? ANIM.jump : mov > 5.6 ? ANIM.run : mov > .4 ? ANIM.walk : ANIM.idle; if (!this.ground && !this.fly && v[1] > -3 && v[1] < 0 && !I.jump) a = mov > .4 ? ANIM.walk : ANIM.idle;
    if (this.emote) { if (this.emote.until < this.t || (len > .2 && this.emote.a !== ANIM.work)) this.emote = null; else if (a === ANIM.idle) a = this.emote.a; } if (a === ANIM.idle && this.swing > this.t) a = ANIM.build; this.anim = a;
    if ((a === 1 || a === 2) && (this.st = (this.st ?? 0) + dt) > (a === 2 ? .27 : .38)) { this.st = 0; sfx('step'); }
    this.sy = (this.sy ?? this.pos[1]) + (this.pos[1] - (this.sy ?? this.pos[1])) * Math.min(1, dt * (this.ground ? 18 : 60)); if (Math.abs(this.sy - this.pos[1]) > 1.3) this.sy = this.pos[1];
    this.me.root.position.set(this.pos[0], this.sy, this.pos[2]); this.me.root.rotation.y = this.face; this.me.update(dt, a, this.fly ? Math.min(1, mov / 6) : 1, this.pitch * (len > .1 ? 0 : 1));
  }
  toggleFly() { if (this.world.mode !== 'free') return this.ui.toast('no_fly'); this.fly = !this.fly; if (this.fly) { this.vel[1] = 4; this.pose = null; sfx('whoosh'); } this.ui.refresh(); }

  #driveStep(dt) {
    const D = this.drive, v = D.v, d = VEHICLES[v.type], [mx, my] = this.input.move;
    if (D.seat === 0) {
      const brake = this.input.jump; if (brake) D.speed *= Math.exp(-dt * 4); else if (my) { const rev = my < 0 && D.speed > .5; D.speed += my * d.accel * (rev ? 2.2 : 1) * dt; } else D.speed *= Math.exp(-dt * .9);
      D.speed = C.clamp(D.speed, -d.speed * .35, d.speed * (Math.abs(my) > .05 ? Math.max(.35, Math.abs(my)) : 1)); if (Math.abs(D.speed) < .05) D.speed = 0;
      D.steer += (-mx - D.steer) * Math.min(1, dt * 8); const grip = Math.min(1, Math.abs(D.speed) / 5) / (1 + Math.abs(D.speed) / 26); const yaw = v.yaw + D.steer * d.turn * grip * Math.sign(D.speed) * dt;
      const f = [Math.sin(yaw), Math.cos(yaw)], nx = v.pos[0] + f[0] * D.speed * dt, nz = v.pos[2] + f[1] * D.speed * dt, L = d.dims[2] * .46, W = d.dims[0] * .42; let hit = false, ys = [];
      for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = nx + f[0] * L * a + f[1] * W * b, z = nz + f[1] * L * a - f[0] * W * b, X = Math.floor(x), Z = Math.floor(z); let y = Math.floor(v.pos[1] + 1.05); if (this.chunks.solid(X, y, Z) || this.chunks.solid(X, y + 1, Z) || this.chunks.boxes(x - .05, v.pos[1] + .3, z - .05, x + .05, v.pos[1] + 1.2, z + .05).length || BLOCKS[this.chunks.get(X, Math.floor(v.pos[1] - .2), Z)]?.liquid) { hit = true; break; } while (y > 0 && !this.chunks.solid(X, y - 1, Z) && y > v.pos[1] - 6) y--; ys.push(y); }
      if (!hit) for (const o of this.vehicles.values()) if (o !== v && Math.hypot(o.pos[0] - nx, o.pos[2] - nz) < (d.dims[2] + VEHICLES[o.type].dims[2]) * .34 && Math.hypot(o.pos[0] - nx, o.pos[2] - nz) < Math.hypot(o.pos[0] - v.pos[0], o.pos[2] - v.pos[2])) hit = true;
      if (hit) { if (Math.abs(D.speed) > 4) { sfx('door'); this.shake = .25; } D.speed *= -.28; } else { v.yaw = yaw; const g = Math.max(...ys); v.pos = [nx, v.pos[1] + C.clamp(g - v.pos[1], -11 * dt, 9 * dt), nz]; }
      v.view.root.rotation.z = -D.steer * grip * .045; engine(D.speed); if (!turnedRecently(this)) this.yaw = lerpAng(this.yaw, v.yaw, 1 - Math.exp(-dt * 3.2)); if (now_() - (D.sent ?? 0) > 66) { D.sent = now_(); this.net.send({ t: 'vmv', p: v.pos.map(r3), y: r3(v.yaw), s: r3(D.speed), w: r3(D.steer) }); }
    } else if (!turnedRecently(this)) this.yaw = lerpAng(this.yaw, v.yaw, 1 - Math.exp(-dt * 3.2));
    this.#seat(this.me, v, D.seat, dt); this.pos = [...v.pos]; this.anim = ANIM.drive;
  }
  #seat(av, v, seat, dt) { const o = seatOffset(v.type, seat), s = Math.sin(v.yaw), c = Math.cos(v.yaw); av.root.position.set(v.pos[0] + c * o[0] + s * o[2], v.pos[1] + o[1], v.pos[2] - s * o[0] + c * o[2]); av.root.rotation.y = v.yaw; av.update(dt, ANIM.drive); }

  #others(dt) {
    const k = 1 - Math.exp(-dt * 11);
    for (const v of this.vehicles.values()) { if (v.to && !(this.drive?.v === v && this.drive.seat === 0)) { for (let i = 0; i < 3; i++) v.pos[i] += (v.to[i] - v.pos[i]) * k; v.yaw = lerpAng(v.yaw, v.toYaw, k); } v.view.root.position.set(...v.pos); v.view.root.rotation.y = v.yaw; }
    for (const p of this.players.values()) {
      const veh = p.veh && this.vehicles.get(p.veh); if (veh) { p.pos = [...veh.pos]; this.#seat(p.av, veh, p.seat, dt); } else if (p.to) { for (let i = 0; i < 3; i++) p.pos[i] += (p.to[i] - p.pos[i]) * k; p.yaw = lerpAng(p.yaw, p.toYaw, k); p.av.root.position.set(...p.pos); p.av.root.rotation.y = p.yaw; p.av.update(dt, p.anim); }
      const y = p.av.root.position.y + 2.05; p.tag.position.set(p.av.root.position.x, y, p.av.root.position.z); if (p.bub) { p.bub.position.copy(p.tag.position); p.bub.position.y += .42; if (p.bub.until < this.t) { p.bub.done(); p.bub = null; } }
    }
    if (this.myBub) { this.myBub.position.copy(this.me.root.position); this.myBub.position.y += 2.1; if (this.myBub.until < this.t) { this.myBub.done(); this.myBub = null; } }
  }
  #citizens(dt) {
    const r = QUALITY[this.q].people, ck = this.clock;
    for (const n of this.npcs.values()) {
      if (!n.plan) continue; const q = placeOnRoute(n.plan, ck), d = Math.hypot(q.x - this.pos[0], q.z - this.pos[2]); n.hidden = d > r || (!q.walking && (n.plan.act === 'sleep' || n.plan.act === 'home'));
      if (n.hidden) { if (n.av) n.av.root.visible = false; if (n.tag) n.tag.visible = false; if (d > r * 1.5 && n.av) { n.av.dispose(); n.av = null; n.tag.done(); n.tag = null; } n.now = null; continue; }
      if (!n.av) { n.av = new Avatar(n.look, n.job === 'Chef' || n.job === 'Doctor' ? '#ffffff' : n.job === 'Firefighter' ? '#c4282d' : n.job === 'Police officer' ? '#2f4672' : undefined); n.tag = label(n.name + ' · ' + n.job, { size: 30, bg: 'rgba(255,255,255,.86)', fg: '#1d2350' }); this.scene.add(n.av.root, n.tag); }
      n.av.root.visible = true; n.tag.visible = d < 12; const near = d < 4, a = q.walking ? ANIM.walk : n.talk > this.t ? ANIM.wave : n.plan.act === 'stroll' || n.plan.act === 'relax' ? ANIM.idle : near ? ANIM.idle : ANIM.work; n.now = [q.x, n.plan.y, q.z]; n.av.root.position.set(...n.now); n.tag.position.set(q.x, n.plan.y + 2.05, q.z);
      const yaw = !q.walking && near ? Math.atan2(this.pos[0] - q.x, this.pos[2] - q.z) : q.yaw; n.av.root.rotation.y = lerpAng(n.av.root.rotation.y, yaw, 1 - Math.exp(-dt * 8)); n.av.update(dt, a, .8);
    }
  }
  /** Background traffic: every client computes the same loop from the shared clock, so it costs no bandwidth. */
  #traffic(dt, ck) {
    const loops = this.loops ??= [[-3, -3, 0, -1], [0, -3, 3, 0], [-2, 0, 1, 2], [-4, -2, -2, 2], [1, 0, 4, 3]].map(([a, b, c, d]) => { const o = CELL, lo = 1.9, hi = 4.7, P = [[a * o + hi, b * o + lo], [c * o + lo, b * o + lo], [c * o + lo, d * o + hi], [a * o + hi, d * o + hi]]; const L = P.map((p, i) => Math.hypot(P[(i + 1) % 4][0] - p[0], P[(i + 1) % 4][1] - p[1])); return { P, L, len: L.reduce((x, y) => x + y) }; });
    const types = ['city', 'saloon', 'taxi', 'van', 'lux', 'bus', 'truck', 'city', 'saloon', 'sport'], cols = ['#ff8a5c', '#4a77b8', '#ffd23f', '#f4f3ef', '#2c303a', '#d9443f', '#3b7a57', '#4fa7a0', '#9b6be0', '#e8433f'], n = QUALITY[this.q].traffic, me = this.mode === 'menu' ? [16, 0, 12] : this.pos;
    for (let i = 0; i < 16; i++) {
      let c = this.traffic[i]; if (i >= n) { if (c) c.root.visible = false; continue; } if (!c) { c = this.traffic[i] = new VehicleView(types[i % 10], cols[(i * 3) % 10]); this.scene.add(c.root); }
      const l = loops[i % 5]; let d = (ck * 7 + (i * l.len) / 3.2 + i * 17) % l.len, k = 0; while (d > l.L[k]) { d -= l.L[k]; k++; } const a = l.P[k], b = l.P[(k + 1) % 4], t = d / l.L[k], x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, yaw = Math.atan2(b[0] - a[0], b[1] - a[1]); c.root.visible = Math.hypot(x - me[0], z - me[2]) < this.chunks.view * 16; c.root.position.set(x, C.GROUND, z); c.root.rotation.y = lerpAng(c.root.rotation.y, yaw, Math.min(1, dt * 6));
    }
  }
  #camera(dt) {
    const f = dirOf(this.yaw, this.pitch), by = this.drive ? this.me.root.position.y + .3 : this.pose?.bed ? this.pos[1] : this.sy ?? this.pos[1], e = [this.me.root.position.x, by + (this.pose?.bed ? .9 : this.pose ? 1.15 : C.PLAYER.eye), this.me.root.position.z], third = this.third || !!this.pose?.bed;
    let dist = 0; if (third) { const want = this.drive ? this.zoom + VEHICLES[this.drive.v.type].dims[2] * .75 : this.zoom; e[1] += this.drive ? .9 : .25; dist = want; for (const [ox, oy] of [[0, 0], [.22, 0], [-.22, 0], [0, .2], [0, -.2]]) { const o = [e[0] + f[2] * ox, e[1] + oy, e[2] - f[0] * ox], h = raycast((x, y, z) => { const b = this.chunks.get(x, y, z); return !!b && !!SOLID[b]; }, o, f.map(q => -q), want + .3); if (h) dist = Math.min(dist, Math.max(.3, h.t - .25)); } this.cd = dist < (this.cd ?? dist) ? dist : (this.cd ?? dist) + (dist - (this.cd ?? dist)) * Math.min(1, dt * 6); dist = this.cd; }
    const s = this.shake > 0 ? (this.shake -= dt, (Math.random() - .5) * .16) : 0; this.cam.position.set(e[0] - f[0] * dist, e[1] - f[1] * dist + s, e[2] - f[2] * dist); this.cam.lookAt(e[0] + f[0] * 10, e[1] + f[1] * 10, e[2] + f[2] * 10); this.me.root.visible = third && dist > .9;
    const fv = this.drive ? 1 + Math.abs(this.drive.speed) / 260 : 1; if (Math.abs((this.fv ?? 1) - fv) > .003) { this.fv = fv; this.cam.zoom = 1 / fv; this.cam.updateProjectionMatrix(); }
  }
  #tools() {
    const I = this.input, b = this.build, aim = I.locked || (I.pad && !I.hover) ? { centre: true } : I.hover ? { x: I.hover[0], y: I.hover[1] } : null;
    for (const t of I.taps.splice(0)) { if (b.on) this.act(t); else { const h = this.pick(t); if (h?.kind === 'object' && OBJECTS[h.o.type].use) this.use(h.o); else if (h?.kind === 'npc' && h.t < 14) { h.q.talk = this.t + 6; this.ui.talk(h.q); } else if (h?.kind === 'vehicle') this.net.send({ t: 'enter', vid: h.q.id }); } }
    if (b.on && I.hold && !b.ghost && (b.tool === 'place' || b.tool === 'erase' || I.hold.erase) && this.t > (this.rep ?? 0) && performance.now() - I.hold.at > (I.hold.lock ? 330 : 0)) { this.rep = this.t + .17; this.act({ ...I.hold, erase: I.hold.erase || b.tool === 'erase' }); }
    let show = false;
    if (b.on && b.ghost) { if (aim && !b.ghost.pinned && !I.ptr.size) this.#aimGhost(aim); }
    else if (b.on) { const h = aim && this.pick(aim); if (b.a) this.#shape(this.#cells(b.a, (aim && this.#second(aim)) ?? b.a, b.tool)); if (h) { const c = b.tool === 'erase' || b.tool === 'paint' ? [h.x, h.y, h.z] : this.cellFor(h); this.outline.position.set(c[0] + .5, c[1] + .5, c[2] + .5); this.outline.material.color.set(b.tool === 'erase' ? '#ff6b4a' : '#ffffff'); show = true; } }
    this.outline.visible = show;
  }
  #net(now) {
    if (this.drive || now - (this.sentAt ?? 0) < 90) return; const s = [this.pos.map(r3).join(), r3(this.face), this.anim].join(); if (s === this.sentS && now - this.sentAt < 2000) return; this.sentAt = now; this.sentS = s; this.net.send({ t: 'mv', p: this.pos.map(r3), y: r3(this.face), a: this.anim });
  }
  #signs() { this.signs = []; for (const p of this.pois) if (p.name) { const s = label(p.name, { size: 44, bg: '#1d2350', fg: '#ffffff' }); const south = p.z > p.spot[2]; s.position.set(p.x + (['plaza', 'park', 'plot', 'villa'].includes(p.kind) ? .5 : 0), p.y + 4.7, p.z + (south ? 1.4 : -.6)); s.scale.multiplyScalar(2.3); s.material.fog = true; this.signs.push(s); this.scene.add(s); } }
}
const r3 = (n) => Math.round(n * 1000) / 1000, now_ = () => performance.now(), turnedRecently = (g) => g.t - (g.lookAt ?? -9) < 1.6;
export { NPC_SPEED, walkRoute, poiMatches };
