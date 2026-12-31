import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../sim/world.js';
import { MemoryStore } from '../sim/memory-store.js';
import { genColumn, buildLot, cityContents, SPAWN } from '../shared/worldgen.js';
import { encodeChunk, decodeChunk } from '../shared/codec.js';
import { makeHouse, describeHouse } from '../shared/architect.js';
import { rotateVolume, volumeToJSON, volumeFromJSON } from '../shared/volume.js';
import { moveBody } from '../shared/physics.js';
import { SOLID, B } from '../shared/blocks.js';
import { DAY_SECONDS, hourOf } from '../shared/constants.js';
import * as K from '../shared/catalog.js';

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function setup(meta = {}, store = new MemoryStore()) {
  const w = await new World({ id: 'w', name: 'T', seed: 42, ...meta }, store, (...a) => console.error(...a)).open();
  const add = async (id, role = 'builder') => { const log = []; const c = await w.join({ id, name: id }, role, (m) => log.push(m)); c.log = log; c.last = (t) => log.findLast(m => m.t === t); return c; };
  return { w, store, add };
}
const at = [-21, 40, 17]; // open air above the plaza

test('world generation is deterministic and chunks round-trip', () => {
  assert.deepEqual(genColumn(-2, 1, 42), genColumn(-2, 1, 42));
  const a = genColumn(3, -9, 42).subarray(4096, 8192);
  assert.deepEqual(decodeChunk(encodeChunk(a)), new Uint16Array(a));
  assert.throws(() => decodeChunk(new Uint8Array(4)));
});
test('every recipe, career step and shop refers to real content', () => {
  const kinds = new Set(cityContents().pois.map(p => p.kind));
  for (const r of Object.values(K.RECIPES)) { assert(K.ITEMS[r.out]); for (const k in r.needs) assert(K.ITEMS[k], k); }
  for (const c of Object.values(K.CAREERS)) { assert(kinds.has(c.at), c.at); for (const m of c.missions) for (const s of m.steps) { if (s.have) assert(K.ITEMS[s.have]); if (!s.build) assert([...kinds].some(k => K.poiMatches(k, s.go ?? s.at)), s.go); } }
  for (const s of Object.values(K.SHOPS)) for (const i of s.sells ?? []) assert(K.ITEMS[i], i);
});
test('house maker: description, rotation and blueprint round trip', () => {
  const o = describeHouse('A big 3 floor pink house with a blue roof and a pool');
  assert.equal(o.floors, 3); assert.equal(o.wall, 'pink'); assert.equal(o.roof, 'roof_blue'); assert(o.pool);
  const v = makeHouse(o), r = rotateVolume(v, 4 - 0);
  assert.deepEqual(r.blocks, v.blocks);
  let q = v; for (let i = 0; i < 4; i++) q = rotateVolume(q, 1);
  assert.deepEqual(q.blocks, v.blocks); assert.deepEqual(q.objects, v.objects);
  assert.deepEqual(volumeFromJSON(volumeToJSON(v)).blocks, v.blocks);
  assert.throws(() => volumeFromJSON({ w: 900, h: 1, d: 1, rle: [], objects: [] }));
});
test('physics: stands on ground, steps one block, stops at walls', () => {
  const world = { solid: (x, y, z) => y < 0 || (x === 3 && y === 0) || (x === 6 && y < 3), boxes: () => [] };
  const p = [0.5, 0, 0.5], v = [4, -1, 0];
  for (let i = 0; i < 60; i++) { v[0] = 4; v[1] -= 0.4; moveBody(world, p, v, 1 / 60); }
  assert(p[0] > 4, 'climbed the step');
  for (let i = 0; i < 120; i++) { v[0] = 4; v[1] -= 0.4; moveBody(world, p, v, 1 / 60); }
  assert(p[0] < 5.75 && p[1] === 0);
});
test('edits: validated, acknowledged, broadcast, rejected for guests and stale clients', async () => {
  const { w, add } = await setup(); const a = await add('a', 'owner'), b = await add('b'), g = await add('g', 'guest');
  for (const c of [a, b, g]) await w.handle(c, { t: 'sub', cols: [[-2, 1]] });
  await w.handle(a, { t: 'edit', cid: 1, ops: [...at, 0, B.gold] });
  assert.equal(a.last('ack').cid, 1); assert.equal(w.getBlock(...at), B.gold);
  assert.deepEqual(b.last('edit').ops, [...at, 0, B.gold]);
  await w.handle(b, { t: 'edit', cid: 2, ops: [...at, 0, B.red] });
  assert.equal(b.last('err').code, 'changed_meanwhile'); assert.deepEqual(b.last('err').fix, [...at, B.gold]);
  await w.handle(g, { t: 'edit', cid: 3, ops: [...at, B.gold, 0] });
  assert.equal(g.last('err').code, 'no_permission');
  for (const ops of [[...at, B.gold, 9999], [1, 2], [300, 40, 300, 0, 1], [-21, 0, 17, 3, 0], [0.5, 40, 17, 0, 1]]) { await w.handle(a, { t: 'edit', cid: 4, ops }); assert.equal(a.last('err').cid, 4); }
  assert.equal(w.getBlock(...at), B.gold); await w.close();
});
test('city protection allows free plots only', async () => {
  const { w, add } = await setup({ protectCity: true }); const a = await add('a', 'owner');
  await w.handle(a, { t: 'edit', cid: 1, ops: [...at, 0, 1] }); assert.equal(a.last('err').code, 'protected');
  a.pos = [-190, 30, -190]; await w.handle(a, { t: 'edit', cid: 2, ops: [-190, 30, -190, 0, 1] }); assert.equal(a.last('ack').cid, 2); await w.close();
});
test('persistence: reload after a crash (no snapshot) and after a clean close', async () => {
  const store = new MemoryStore(); let { w, add } = await setup({}, store); let a = await add('a', 'owner');
  await w.handle(a, { t: 'edit', cid: 1, ops: [...at, 0, B.gold], objs: [{ type: 'sofa', x: -21, y: 41, z: 17, rot: 1 }] });
  const id = a.last('ack').add[0].id; w.timers.forEach(clearInterval); // simulated crash
  ({ w, add } = await setup({}, store)); assert.equal(w.getBlock(...at), B.gold); assert(w.objects.byId.get(id));
  a = await add('a', 'owner'); await w.handle(a, { t: 'edit', cid: 2, rm: [id], ops: [...at, B.gold, B.red] }); await w.close();
  ({ w } = await setup({}, store)); assert.equal(w.getBlock(...at), B.red); assert(!w.objects.byId.get(id)); await w.close();
});
test('restore rewinds the world, or only one player', async () => {
  const { w, add } = await setup(); const a = await add('a', 'owner'), b = await add('b');
  await w.handle(a, { t: 'edit', cid: 1, ops: [...at, 0, B.gold] }); await wait(5); const t = Date.now(); await wait(5);
  await w.handle(b, { t: 'edit', cid: 2, ops: [...at, B.gold, 0, -20, 40, 17, 0, B.red], objs: [{ type: 'bed', x: -21, y: 42, z: 17, rot: 0 }] });
  await w.handle(a, { t: 'edit', cid: 3, ops: [-19, 40, 17, 0, B.navy] });
  assert.deepEqual(await w.restore('a', t, 'b'), { blocks: 2, objects: 1 });
  assert.equal(w.getBlock(...at), B.gold); assert.equal(w.getBlock(-19, 40, 17), B.navy);
  await w.restore('a', t); assert.equal(w.getBlock(-19, 40, 17), 0); assert.equal(w.getBlock(...at), B.gold); await w.close();
});
test('resource mode charges materials and refuses when empty', async () => {
  const { w, add } = await setup({ mode: 'resource' }); const a = await add('a', 'owner'); const n = a.items['b:27'];
  await w.handle(a, { t: 'edit', cid: 1, ops: [...at, 0, 27] }); assert.equal(a.items['b:27'], n - 1);
  await w.handle(a, { t: 'edit', cid: 2, ops: [...at, 27, B.gold] }); assert.equal(a.last('err').code, 'not_enough_items'); assert.equal(w.getBlock(...at), 27); await w.close();
});
test('economy: clients cannot mint, overspend or go negative, even in parallel', async () => {
  const { w, add, store } = await setup(); const a = await add('a');
  const o = [...w.objects.byId.values()].find(q => q.type === 'market_stall'); a.pos = [o.x, o.y, o.z];
  await Promise.all(Array.from({ length: 30 }, () => w.handle(a, { t: 'buy', oid: o.id, item: 'chicken', n: 10, money: 1e9 })));
  assert.equal(a.money, 500 - 7 * 70); assert.equal(a.items.chicken, 70);
  await w.handle(a, { t: 'buy', oid: o.id, item: 'chicken', n: -5 }); assert(a.money <= 10);
  await w.handle(a, { t: 'sell', oid: o.id, item: 'pizza' }); assert.equal(a.last('err').code, 'not_enough_items');
  assert.equal(store.ledger.filter(e => e.userId === 'a').reduce((s, e) => s + (e.money ?? 0), 0), a.money); await w.close();
});
test('cooking: ingredients consumed once, early taps refused, good timing doubles', async () => {
  const { w, add } = await setup(); const a = await add('a'); const s = [...w.objects.byId.values()].find(q => q.type === 'stove'); a.pos = [s.x, s.y, s.z];
  await w.handle(a, { t: 'cook', oid: s.id, recipe: 'omelette' }); assert.equal(a.items.egg, 2);
  await wait(300); await w.handle(a, { t: 'cookstep' }); await w.handle(a, { t: 'cookstep' }); assert(a.last('cook').early);
  await wait(3000); await w.handle(a, { t: 'cookstep' }); await w.handle(a, { t: 'cookstep' });
  assert.equal(a.items.omelette, 2); assert(a.last('done').perfect); await w.close();
});
test('perfume: names come from safe lists and use up ingredients', async () => {
  const { w, add } = await setup(); const a = await add('a'); const s = [...w.objects.byId.values()].find(q => q.type === 'perfume_station'); a.pos = [s.x, s.y, s.z];
  const m = { t: 'perfume', oid: s.id, notes: ['rose', 'jasmine', 'vanilla'], bottle: 1, color: 2, first: 0, second: 0, label: 0 };
  await w.handle(a, { ...m, first: 'rude' }); assert.equal(a.last('err').code, 'bad_request');
  await w.handle(a, m); const id = a.last('done').item; assert.equal(a.items[id], 1); assert.equal(w.designs[id].name, 'Midnight Bloom');
  await w.handle(a, m); assert.equal(a.last('err').code, 'not_enough_items'); await w.close();
});
test('movement and vehicles: speed hacks and theft are refused', async () => {
  const { w, add } = await setup({ mode: 'resource' }); const a = await add('a'), b = await add('b');
  await w.handle(a, { t: 'mv', p: [100, 24, 100], y: 0 }); assert.deepEqual(a.pos, SPAWN); assert(a.last('tp'));
  await w.handle(a, { t: 'mv', p: [NaN, 24, 100], y: 0 }); assert.deepEqual(a.pos, SPAWN);
  a.money = 0; const v = w._spawnFor(a, 'city', '#fff'); b.pos = [v.x, v.y, v.z]; a.pos = [v.x, v.y, v.z];
  await w.handle(b, { t: 'enter', vid: v.id }); assert.equal(b.seat, 1, 'non-owner only gets a passenger seat');
  await w.handle(b, { t: 'vmv', p: [v.x + 1, v.y, v.z], y: 0 }); assert.equal(v.x, a.pos[0]);
  await w.handle(a, { t: 'enter', vid: v.id }); assert.equal(a.seat, 0);
  const x = v.x; await w.handle(a, { t: 'vmv', p: [x + 2, v.y, v.z], y: 0, s: 5 }); assert.equal(v.x, x + 2); assert.equal(b.pos[0], x + 2);
  await w.handle(a, { t: 'vmv', p: [x + 90, v.y, v.z], y: 0 }); assert.equal(v.x, x + 2); assert(a.last('vfix'));
  await w.handle(a, { t: 'exit' }); assert.equal(a.veh, null); await w.close();
});
test('missions: distance, timing and pay are checked by the server', async () => {
  const { w, add } = await setup(); const a = await add('a');
  await w.handle(a, { t: 'career', id: 'farmer' }); await w.handle(a, { t: 'mission', i: 0 });
  await w.handle(a, { t: 'work', done: true }); assert.equal(a.last('err').code, 'too_far');
  for (let i = 0; i < 9 && a.mission; i++) { const p = w.poi[a.mission.targets[a.mission.n]]; a.pos = [p.x, p.y, p.z]; await w.handle(a, { t: 'work' }); a.mission.since -= 9000; await w.handle(a, { t: 'work', done: true }); }
  assert.equal(a.mission, null); assert.equal(a.money, 585); assert.equal(a.last('done').level, 2); await w.close();
});
test('sleep skips to morning only when everyone sleeps; chat is preset-only and honours blocks', async () => {
  const { w, add } = await setup(); const a = await add('a'), b = await add('b'); w.clock = DAY_SECONDS * (22 / 24);
  const beds = [...w.objects.byId.values()].filter(o => o.type === 'double_bed'); for (const c of [a, b]) c.pos = [beds[0].x, beds[0].y, beds[0].z];
  await w.handle(a, { t: 'use', oid: beds[0].id }); w.second(); assert(hourOf(w.clock) > 21);
  await w.handle(b, { t: 'use', oid: beds[0].id }); w.second(); assert(Math.abs(hourOf(w.clock) - 7) < 0.1);
  await w.handle(a, { t: 'say', p: 'free text' }); assert.equal(a.last('err').code, 'bad_request'); assert(!b.last('say'));
  await w.handle(a, { t: 'say', p: 0 }); assert(b.last('say'));
  await w.handle(b, { t: 'block', id: 'a' }); const n = b.log.filter(m => m.t === 'say').length; await w.handle(a, { t: 'say', p: 1 }); assert.equal(b.log.filter(m => m.t === 'say').length, n); await w.close();
});
test('houses are walkable: every city front door has a clear way in', () => {
  for (let j = -4; j < 4; j++) for (let i = -4; i < 4; i++) { const v = buildLot(i, j); for (const p of v.pois) if (!['plot', 'park'].includes(p.kind)) for (const y of [1, 2]) assert(!SOLID[v.get(p.x, y, p.z)], `${p.kind} ${p.name} ${i},${j} blocked`); }
});

test('fast travel goes to a known place in free worlds only; home returns to the bed', async () => {
  const { w, add } = await setup({ mode: 'free' }); const c = await add('a');
  const p = w.pois.find(p => p.kind === 'house');
  await w.handle(c, { t: 'goto', poi: p.id });
  assert(Math.hypot(c.pos[0] - p.x, c.pos[2] - p.z) < 4);
  const here = [...c.pos];
  await w.handle(c, { t: 'goto', poi: '__proto__' }); assert.deepEqual(c.pos, here);
  c.s.home = here; await w.handle(c, { t: 'home', plaza: 1 }); assert.deepEqual([...c.pos], [...SPAWN]);
  await w.handle(c, { t: 'home' }); assert.deepEqual([...c.pos], here);
  w.meta.mode = 'story'; await w.handle(c, { t: 'goto', poi: w.pois[0].id }); assert.deepEqual([...c.pos], here);
});
