// Two tablets, touch only, against a real server. Needs Playwright (not a dependency): npm run build && npm run test:e2e
// SHOTS=dir saves screenshots. PART=build or PART=drive runs one half, so the two can run side by side.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.js';
const { chromium } = createRequire(import.meta.url)('playwright');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-e2e-')), wait = (ms) => new Promise(r => setTimeout(r, ms)), t0 = Date.now(), errors = [];
let S = await startServer({ port: 0, db: { dir }, quiet: true }); const port = S.port;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

class Tablet {
  constructor(name) { this.name = name; }
  async open() {
    this.ctx = await browser.newContext({ viewport: { width: 960, height: 600 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 11; KFTRWI) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120.4 like Chrome/120.0 Safari/537.36' });
    this.p = await this.ctx.newPage(); this.p.setDefaultTimeout(20000); this.cdp = await this.ctx.newCDPSession(this.p);
    await this.p.addInitScript(() => localStorage.setItem('rw.set', JSON.stringify({ q: 0, sens: 1, music: 0, effects: 0, ambience: 0 })));
    // 401 before signing in and 404 for the wrong invite code are expected
    this.p.on('pageerror', e => errors.push(this.name + ': ' + e.stack)); this.p.on('console', m => { if (m.type() === 'error' && !/WebSocket|ERR_CONNECTION|401|404/.test(m.text())) errors.push(this.name + ' console: ' + m.text()); });
    await this.p.goto(`http://127.0.0.1:${port}/`); return this;
  }
  tap(name, exact = true) { return this.p.getByRole('button', { name, exact }).first().tap(); }
  at(x, y) { return this.p.touchscreen.tap(x, y); }
  g(f, a) { return this.p.evaluate(f, a); }
  until(f, a, timeout = 20000) { return this.p.waitForFunction(f, a, { timeout }); }
  /** A real finger drag. */
  async drag(x, y, x2, y2, hold = 0) {
    const ev = (type, px, py) => this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
    await ev('touchStart', x, y); for (let i = 1; i <= 5; i++) await ev('touchMove', x + (x2 - x) * i / 5, y + (y2 - y) * i / 5); await wait(hold); await ev('touchEnd');
  }
  async signup() {
    await this.tap('New player'); await this.p.locator('#name').fill(this.name); await this.p.locator('#pass').fill('blocks1'); await this.tap('Start playing');
    await this.tap('We wrote them down');
  }
  async ready() { await this.p.waitForSelector('.hud', { timeout: 45000 }); if (await this.p.locator('.panel').count()) await this.p.locator('.panel .go').first().tap(); await this.p.waitForSelector('.panel', { state: 'detached' }); }
  async zoom(place) { await this.tap('Open map'); await this.p.locator('.map').getByRole('button', { name: place, exact: true }).first().dispatchEvent('click'); await this.tap('Zoom there'); await wait(1500); await this.until(() => __game.loaded !== false); }
  shot(n) { return process.env.SHOTS && this.p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); }
}
let failed = 0; const step = async (name, f, part) => { if (part && process.env.PART && process.env.PART !== part) return; const t = Date.now(); try { await f(); console.log(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 6).join('\n     ')}`); await A.shot('fail-a'); await B.shot('fail-b'); } };
const A = new Tablet('Zuri'), B = new Tablet('Kofi'); await Promise.all([A.open(), B.open()]);
let invite, house, block;

await step('both sign up; one makes a world', async () => {
  await Promise.all([A.signup(), B.signup()]);
  await A.tap('Make a world'); await A.tap('Create'); await A.ready();
  await A.tap('Menu'); await A.tap('World owner tools'); invite = (await A.p.locator('.phrase').innerText()).replace(/\s/g, ''); assert.match(invite, /^\w{8}$/); await A.shot('owner'); await A.g(() => __ui.close());
});
await step('a wrong code is refused, the right one joins', async () => {
  const code = B.p.getByLabel('Invite code'); await code.fill('ZZZZZZZZ'); await B.tap('Join'); await B.until(() => document.querySelector('.err')?.textContent);
  await code.fill(invite); await B.tap('Join'); await B.ready();
});
await step('they see each other', async () => { for (const t of [A, B]) await t.until(() => __game.players.size === 1); });
await step('the thumb stick walks', async () => {
  const p = await A.g(() => [...__game.pos]); await A.drag(120, 480, 120, 420, 1200); const q = await A.g(() => [...__game.pos]); assert(Math.hypot(q[0] - p[0], q[2] - p[2]) > 1.5, 'did not move');
  const y = await A.g(() => __game.yaw); await A.drag(600, 250, 700, 250); await wait(200); assert(Math.abs(await A.g(() => __game.yaw) - y) > .2, 'did not look round');
});
await step('zoom to the free plot by map', async () => {
  await Promise.all([A.zoom('Free Building Plot'), B.zoom('Free Building Plot')]);
  const [a, b] = await Promise.all([A, B].map(t => t.g(() => [...__game.pos]))); assert(Math.hypot(a[0] - b[0], a[2] - b[2]) < 8); await wait(2500);
});
await step('tapping puts a block down and the friend sees it', async () => {
  await A.g(() => { __game.yaw = 0; __game.pitch = -.45; }); await wait(500); await A.tap('Build'); await A.shot('build');
  for (const [x, y] of [[480, 200], [560, 210], [400, 210]]) { if (await A.g(() => __game.build.undo.length)) break; await A.at(x, y); await wait(700); }
  block = await A.g(() => { const e = __game.build.undo.at(-1); if (!e) return; const [x, y, z, now, was] = e.ops; return [x, y, z, was, now]; }); // undo keeps the reverse
  assert(block?.length >= 5, 'nothing placed: ' + JSON.stringify(await A.g(() => __game.build.undo)));
  await B.until(([x, y, z, , n]) => __game.chunks.get(x, y, z) === n, block);
}, 'build');
await step('undo takes it away for both', async () => {
  await A.tap('Undo'); await B.until(([x, y, z, p]) => __game.chunks.get(x, y, z) === p, block);
  await A.tap('Redo'); await B.until(([x, y, z, , n]) => __game.chunks.get(x, y, z) === n, block);
}, 'build');
await step('a whole house from the house maker', async () => {
  const n = await B.g(() => __game.objects.byId.size); await A.tap('House'); await A.shot('houses'); await A.tap('Ready-made'); await A.p.getByText('Cosy cottage', { exact: true }).tap(); await wait(600); await A.shot('ghost'); await A.tap('Place it');
  await B.until((n) => __game.objects.byId.size > n + 4, n); await wait(800); await A.shot('house'); await B.shot('house-friend');
  house = await A.g(() => { const o = [...__game.objects.byId.values()].filter(o => o.type === 'stove').sort((a, b) => Math.hypot(a.x - __game.pos[0], a.z - __game.pos[2]) - Math.hypot(b.x - __game.pos[0], b.z - __game.pos[2]))[0]; return o && { ...o }; });
}, 'build');
await step('put down a cooker and cook pancakes', async () => {
  await A.g(() => { __game.yaw = Math.PI; __game.pitch = -.6; }); await A.tap('Furniture'); await A.tap('Kitchen'); await A.p.getByText('Cooker', { exact: true }).tap(); await wait(500); await A.tap('Place it'); await wait(800); await A.tap('Done');
  const o = await A.g(() => { const g = __game, o = [...g.objects.byId.values()].filter(o => o.type === 'stove').sort((a, b) => Math.hypot(a.x - g.pos[0], a.z - g.pos[2]) - Math.hypot(b.x - g.pos[0], b.z - g.pos[2]))[0]; return o && [o.x, o.y, o.z]; }); assert(o);
  await A.g((o) => { const g = __game; g.yaw = Math.atan2(o[0] + .5 - g.pos[0], o[2] + .5 - g.pos[2]); }, o);
  for (let i = 0; i < 6 && !(await A.p.getByRole('button', { name: 'Cook', exact: true }).count()); i++) { await A.g((o) => { const g = __game; g.yaw = Math.atan2(o[0] + .5 - g.pos[0], o[2] + .5 - g.pos[2]); }, o); await A.drag(120, 480, 120, 440, 450); await wait(300); }
  await A.tap('Cook'); await A.p.locator('.item', { hasText: 'Pancakes' }).getByRole('button', { name: 'Cook', exact: true }).tap();
  await A.tap('Whisk the batter'); await A.tap('Pour into the pan'); await A.p.getByRole('button', { name: 'Now!' }).waitFor(); await wait(3000); await A.shot('cook'); await A.tap('Now!'); await A.until(() => __game.state.items.pancakes > 0); await wait(400); await A.shot('cooked'); await A.g(() => __ui.close());
}, 'build');
await step('friends say hello with a phrase', async () => { await B.tap('Friends and phrases'); await B.shot('friends'); await B.p.locator('.panel .grid .cell').first().tap(); await A.until(() => /Hello|Hi/i.test(document.body.innerText) || [...__game.players.values()].some(p => p.say || p.bubble)); }, 'drive');
await step('get in a car, drive it, friend sees it move, get out', async () => {
  await B.zoom('Founders Plaza'); const v = await B.g(() => { const g = __game; return [...g.vehicles.values()].filter(v => !/^(bicycle|bike|motorbike|scooter)$/.test(v.type) && !v.owner).map(v => ({ id: v.id, pos: [...v.pos], d: Math.hypot(v.pos[0] - g.pos[0], v.pos[2] - g.pos[2]) })).sort((a, b) => a.d - b.d)[0]; }); assert(v, 'no car near');
  // walk there with the stick, steering by turning the camera
  for (let i = 0; i < 40; i++) { const d = await B.g((v) => { const g = __game; g.yaw = Math.atan2(v.pos[0] - g.pos[0], v.pos[2] - g.pos[2]); return Math.hypot(v.pos[0] - g.pos[0], v.pos[2] - g.pos[2]); }, v); if (d < 3.5) break; await B.drag(120, 480, 120, 415, Math.min(1500, d * 90)); if (i % 4 === 3) await B.tap('Jump').catch(() => {}); }
  await B.shot('car'); await B.p.getByRole('button', { name: /^Drive / }).first().tap(); await B.until(() => __game.drive); await A.zoom('Founders Plaza');
  const id = await B.g(() => __game.drive.v.id), p0 = await A.g((i) => [...__game.vehicles.get(i).pos], id); await B.drag(120, 480, 120, 415, 2500); await B.shot('drive'); await wait(600);
  const p1 = await A.g((i) => [...__game.vehicles.get(i).pos], id), pb = await B.g(() => [...__game.drive.v.pos]); assert(Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) > 3, `friend saw no movement ${p0} ${p1}`); assert(Math.hypot(p1[0] - pb[0], p1[2] - pb[2]) < 6, 'positions disagree');
  await B.tap(/^Get o/); await B.until(() => !__game.drive);
}, 'drive');
await step('the server restarts mid-game: both come back by themselves, nothing lost', async () => {
  const plot = () => A.g(([x, , z]) => { let h = 7; for (let i = x - 14; i < x + 14; i++) for (let k = z - 14; k < z + 14; k++) for (let y = 20; y < 50; y++) h = (h * 31 + __game.chunks.get(i, y, k)) | 0; return [h, [...__game.objects.near(x - 14, z - 14, x + 14, z + 14)].length]; }, block);
  await A.zoom('Free Building Plot'); await wait(1500); const before = await plot(); assert(before[1] > 4);
  await S.stop(); await wait(500); S = await startServer({ port, db: { dir }, quiet: true });
  for (const t of [A, B]) await t.until(() => __game.net?.ws.readyState === 1 && __game.players.size === 1, null, 30000);
  await wait(2500); assert.deepEqual(await plot(), before); assert(await A.g((id) => __game.objects.byId.has(id), house.id), 'house lost');
}, 'build');
await step('close the tab, open it again, still signed in, house still there', async () => {
  await A.p.reload(); await A.tap('Play'); await A.p.locator('.item .go').first().tap(); await A.ready(); await A.zoom('Free Building Plot'); await A.until((id) => __game.objects.byId.has(id), house.id); assert(await A.g(() => __game.state.items.pancakes > 0)); await A.shot('return');
}, 'build');
await browser.close(); await S.stop(); fs.rmSync(dir, { recursive: true, force: true });
if (errors.length) { failed++; console.log('Browser errors:\n' + [...new Set(errors)].join('\n')); }
console.log(`${failed ? failed + ' FAILED' : 'all passed'} in ${((Date.now() - t0) / 1000).toFixed(0)}s`); process.exit(failed ? 1 : 0);
