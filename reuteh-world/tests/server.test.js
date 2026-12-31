// Real server, real sockets, real SQL. Set TEST_DATABASE_URL to run against PostgreSQL instead of PGlite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-'));
const db = process.env.TEST_DATABASE_URL ? { url: process.env.TEST_DATABASE_URL } : { dir };
const tag = Math.random().toString(36).slice(2, 6).replace(/\d/g, 'x');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
let S = await startServer({ port: 0, db, quiet: true });
const base = () => 'http://127.0.0.1:' + S.port;

class Player {
  async api(method, p, body, headers = {}) {
    const r = await fetch(base() + '/api/v1' + p, { method, headers: { ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), cookie: this.cookie ?? '', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const c = r.headers.get('set-cookie'); if (c) this.cookie = c.split(';')[0];
    return { status: r.status, ...(await r.json()) };
  }
  async signup(name) { this.name = name; const r = await this.api('POST', '/auth/register', { name, password: 'secret1' }); assert.equal(r.status, 200, r.error); this.id = r.user.id; this.recovery = r.recovery; return this; }
  connect(world, headers = {}) {
    this.log = []; this.ws = new WebSocket(`ws://127.0.0.1:${S.port}/ws?world=${world}`, { headers: { cookie: this.cookie ?? '', ...headers } });
    this.ws.on('message', (d) => this.log.push(JSON.parse(d)));
    return new Promise((ok, no) => { this.ws.on('error', no); this.wait('welcome').then(ok, no); });
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  async wait(t, f = () => true) { for (let i = 0; i < 200; i++) { const m = this.log?.find(q => q.t === t && f(q)); if (m) return m; await wait(25); } throw new Error(`${this.name}: no ${t}; got ${this.log.map(m => m.t + (m.code ?? ''))}`); }
}
const ada = await new Player().signup('Ada' + tag), ben = await new Player().signup('Ben' + tag), eve = await new Player().signup('Eve' + tag);
const at = [-21, 40, 17]; let world;

test('accounts: safe names, uniform login errors, recovery revokes old sessions', async () => {
  const x = new Player();
  assert.equal((await x.api('POST', '/auth/register', { name: 'sh1tty', password: 'secret1' })).error, 'bad_name');
  assert.equal((await x.api('POST', '/auth/register', { name: ada.name, password: 'secret1' })).error, 'name_taken');
  const a = await x.api('POST', '/auth/login', { name: ada.name, password: 'wrong1' }), b = await x.api('POST', '/auth/login', { name: 'nobodyhere', password: 'wrong1' });
  assert.deepEqual([a.status, a.error], [b.status, b.error]);
  const old = eve.cookie, r = await x.api('POST', '/auth/recover', { name: eve.name, phrase: eve.recovery.toUpperCase(), password: 'newsecret' });
  assert.equal(r.status, 200); eve.cookie = old; assert.equal((await eve.api('GET', '/auth/me')).status, 401); eve.cookie = x.cookie;
});
test('worlds are private: only invited players get in', async () => {
  world = (await ada.api('POST', '/worlds', { name: 'Family Town' })).world; assert(world.invite);
  assert.equal((await ben.api('GET', '/worlds/' + world.id)).status, 404);
  await assert.rejects(ben.connect(world.id), /404/);
  await assert.rejects(new Player().connect(world.id), /401/);
  await assert.rejects(ada.connect(world.id, { origin: 'http://evil.example' }), /403/);
  assert.equal((await ada.api('POST', '/worlds', { name: 'xx' }, { origin: 'http://evil.example' })).error, 'bad_origin');
  assert.equal((await ben.api('POST', '/worlds/join', { code: 'WRONGONE' })).error, 'bad_code');
  assert.equal((await ben.api('POST', '/worlds/join', { code: world.invite.toLowerCase() })).world.role, 'builder');
  assert.equal((await ben.api('GET', '/worlds/' + world.id)).world.invite, undefined);
});
test('two players see each other and build together; a restart keeps everything', async () => {
  await ada.connect(world.id); await ben.connect(world.id);
  for (const p of [ada, ben]) p.send({ t: 'sub', cols: [[-2, 1]] });
  await ben.wait('col'); await ada.wait('s', m => m.s.some(q => q[0] === ben.id));
  ben.send({ t: 'mv', p: [-20.5, 24, 17.5], y: 1, a: 1 }); await ada.wait('s', m => m.s.some(q => q[0] === ben.id && q[1] === -20.5));
  ada.send({ t: 'edit', cid: 1, ops: [...at, 0, 51], objs: [{ type: 'sofa', x: -21, y: 41, z: 17, rot: 0 }] });
  await ada.wait('ack'); const e = await ben.wait('edit'); assert.deepEqual(e.ops, [...at, 0, 51]);
  ben.send({ t: 'edit', cid: 2, ops: [-20, 40, 17, 0, 18] }); await ben.wait('ack');
  await S.stop(); S = await startServer({ port: 0, db, quiet: true });
  await ada.connect(world.id); ada.send({ t: 'sub', cols: [[-2, 1]] });
  const col = await ada.wait('col'); assert.equal(col.chunks.length, 1); assert(col.objs.some(o => o.id === e.add[0].id));
  const w = S.worlds.get(world.id).live; assert.equal(w.getBlock(...at), 51); assert.equal(w.getBlock(-20, 40, 17), 18);
});
test('an acknowledged edit survives a hard crash with no snapshot', async () => {
  ada.send({ t: 'edit', cid: 9, ops: [-19, 40, 17, 0, 19] }); await ada.wait('ack', m => m.cid === 9);
  const w = S.worlds.get(world.id).live; w.timers.forEach(clearInterval); w.closed = true; // die without saving
  await S.stop(); S = await startServer({ port: 0, db, quiet: true });
  await ada.connect(world.id); assert.equal(S.worlds.get(world.id).live.getBlock(-19, 40, 17), 19);
});
test('owner tools: undo one player, demote, remove', async () => {
  await ben.connect(world.id);
  assert.equal((await ben.api('POST', `/worlds/${world.id}/restore`, { minutes: 60 })).error, 'owner_only');
  const r = await ada.api('POST', `/worlds/${world.id}/restore`, { minutes: 60, userId: ben.id }); assert.equal(r.blocks, 1);
  assert.equal(S.worlds.get(world.id).live.getBlock(-20, 40, 17), 0); assert.equal(S.worlds.get(world.id).live.getBlock(...at), 51);
  await ada.api('PUT', `/worlds/${world.id}/members/${ben.id}`, { role: 'guest' }); await ben.wait('role');
  ben.send({ t: 'edit', cid: 3, ops: [-20, 40, 17, 0, 18] }); assert.equal((await ben.wait('err')).code, 'no_permission');
  ada.send({ t: 'report', id: ben.id, why: 'griefing' }); await ada.wait('done', m => m.what === 'report');
  await ada.api('PUT', `/worlds/${world.id}/members/${ben.id}`, { role: 'banned' }); await ben.wait('bye');
  await assert.rejects(ben.connect(world.id), /404/); assert.equal((await ben.api('POST', '/worlds/join', { code: world.invite })).error, 'bad_code');
});
test('money: concurrent spending never goes negative and the ledger balances', async () => {
  const w = S.worlds.get(world.id).live, o = [...w.objects.byId.values()].find(q => q.type === 'market_stall'), c = w.clients.get(ada.id); c.pos = [o.x, o.y, o.z];
  await Promise.all(Array.from({ length: 20 }, () => w.handle(c, { t: 'buy', oid: o.id, item: 'chicken', n: 10 })));
  assert.equal(c.money, 10); assert.equal(c.items.chicken, 70);
  assert.equal(Number((await S.db.query('SELECT sum(money) s FROM transactions WHERE world_id=$1 AND user_id=$2', [world.id, ada.id])).rows[0].s), 10);
  await assert.rejects(S.db.query('UPDATE transactions SET money=1'), /immutable/);
});
test('administration needs an admin and is audited; suspension takes effect at once', async () => {
  assert.equal((await ada.api('GET', '/admin/reports')).error, 'admin_only');
  await S.db.query('UPDATE users SET is_admin=true WHERE id=$1', [ada.id]);
  assert((await ada.api('GET', '/admin/reports')).reports.some(r => r.target === ben.name));
  await ada.api('POST', `/admin/users/${ben.id}/suspend`, { on: true }); assert.equal((await ben.api('GET', '/auth/me')).status, 401);
  const a = (await ada.api('GET', '/admin/audit')).audit; assert(a.some(x => x.action === 'admin.suspend' && x.actor === ada.name)); assert(a.some(x => x.action === 'world.restore'));
});
test.after(async () => { await S.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
