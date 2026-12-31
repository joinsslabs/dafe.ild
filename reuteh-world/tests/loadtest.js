// Simulated players on real sockets, with the server in its own process.
//   node tests/loadtest.js [players=16] [seconds=20]     TEST_DATABASE_URL uses PostgreSQL instead of PGlite.
// Everyone walks around the same plaza (the worst case for sharing positions) and one in three builds twice a second.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
const N = Number(process.argv[2] ?? 16), SECS = Number(process.argv[3] ?? 20), PORT = 20000 + (process.pid % 20000), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-load-'));
const wait = (ms) => new Promise(r => setTimeout(r, ms)), tag = Math.random().toString(36).slice(2, 7).replace(/\d/g, 'x'), pct = (a, p) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] ?? NaN;
const env = { ...process.env, PORT, DATA_DIR: dir, MAX_PLAYERS: N, TRUST_PROXY: '1' }; delete env.DATABASE_URL; if (process.env.TEST_DATABASE_URL) env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const srv = spawn(process.execPath, [new URL('../server/index.js', import.meta.url).pathname], { env, stdio: ['ignore', 'ignore', 'inherit'] }), base = `http://127.0.0.1:${PORT}/api/v1`;
const usage = () => { const s = fs.readFileSync(`/proc/${srv.pid}/stat`, 'utf8').split(') ')[1].split(' '); return { cpu: (+s[11] + +s[12]) / 100, mb: Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${srv.pid}/status`, 'utf8'))[1]) / 1024 }; };
const post = async (p, body, b) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie: b.cookie ?? '', 'x-forwarded-for': b.ip }, body: JSON.stringify(body) }), j = await r.json(); if (!r.ok) throw new Error(p + ' ' + j.error); const c = r.headers.get('set-cookie'); if (c) b.cookie = c.split(';')[0]; return j; };
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/auth/me'); break; } catch { await wait(150); } }
  const bots = Array.from({ length: N }, (_, i) => ({ i, ip: `10.0.0.${i + 1}`, name: 'Bot' + tag + String.fromCharCode(97 + i % 26, 97 + Math.floor(i / 26)), bytes: 0, gaps: [], acks: [], errs: {}, cols: 0 }));
  for (const b of bots) { const r = await post('/auth/register', { name: b.name, password: 'secret1' }, b); b.id = r.user.id; }
  const { world } = await post('/worlds', { name: 'Load Town' }, bots[0]); for (const b of bots.slice(1)) await post('/worlds/join', { code: world.invite }, b);
  await Promise.all(bots.map(b => new Promise((ok, no) => {
    b.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?world=${world.id}`, { headers: { cookie: b.cookie, 'x-forwarded-for': b.ip } }); b.ws.on('error', no); b.ws.on('close', () => { b.closed = true; });
    b.ws.on('message', (d) => { b.bytes += d.length; const m = JSON.parse(d); if (m.t === 'welcome') { b.pos = [...m.pos]; ok(); } else if (m.t === 's') { const t = performance.now(); if (b.last) b.gaps.push(t - b.last); b.last = t; } else if (m.t === 'ack') b.acks.push(performance.now() - b.sent[m.cid]); else if (m.t === 'err') b.errs[m.code] = (b.errs[m.code] ?? 0) + 1; else if (m.t === 'tp') { b.tp = (b.tp ?? 0) + 1; b.pos = [...m.pos]; } else if (m.t === 'col') b.cols++; });
  })));
  for (const b of bots) { b.sent = {}; const cx = Math.floor(b.pos[0] / 16), cz = Math.floor(b.pos[2] / 16), cols = []; for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) cols.push([cx + x, cz + z]); b.ws.send(JSON.stringify({ t: 'sub', cols: cols.slice(0, 48) })); b.ws.send(JSON.stringify({ t: 'sub', cols: cols.slice(48) })); }
  await wait(1000); for (const b of bots) { b.bytes = 0; b.gaps = []; } const u0 = usage(), t0 = performance.now(); let k = 0;
  const step = setInterval(() => { k++; for (const b of bots) { const a = k * .06 + b.i; b.ws.send(JSON.stringify({ t: 'mv', p: [b.pos[0] + Math.cos(a) * 1.5, b.pos[1] + 1.2, b.pos[2] + Math.sin(a) * 1.5], y: a % 6.28, a: 1 }));
    if (b.i % 3 === 0 && k % 5 === b.i % 5) { const c = k; b.sent[c] = performance.now(); const x = Math.floor(b.pos[0]) - 8 + (b.i % 16), y = 40 + Math.floor(b.i / 16), z = Math.floor(b.pos[2]) + ((k - 1) / 5 | 0) % 14, on = (((k - 1) / 5 | 0) / 14 | 0) % 2; b.ws.send(JSON.stringify({ t: 'edit', cid: c, ops: [x, y, z, on ? 51 : 0, on ? 0 : 51] })); } } }, 100);
  await wait(SECS * 1000); clearInterval(step); await wait(500); const secs = (performance.now() - t0) / 1000, u = usage(), gaps = bots.flatMap(b => b.gaps), acks = bots.flatMap(b => b.acks), errs = {}; for (const b of bots) for (const [c, n] of Object.entries(b.errs)) errs[c] = (errs[c] ?? 0) + n;
  const r = { players: N, database: env.DATABASE_URL ? 'PostgreSQL' : 'PGlite', seconds: +secs.toFixed(1), stillConnected: bots.filter(b => !b.closed).length, updateGapMs: { median: +pct(gaps, .5).toFixed(0), p99: +pct(gaps, .99).toFixed(0) }, editAckMs: { count: acks.length, median: +pct(acks, .5).toFixed(1), p99: +pct(acks, .99).toFixed(1) }, sentEdits: bots.reduce((a, b) => a + Object.keys(b.sent).length, 0), rejected: errs, teleports: bots.reduce((a, b) => a + (b.tp ?? 0), 0), kbPerSecondEach: +(bots.reduce((a, b) => a + b.bytes, 0) / N / secs / 1024).toFixed(1), serverCpuPercentOfOneCore: +((u.cpu - u0.cpu) / secs * 100).toFixed(0), serverMb: +u.mb.toFixed(0) };
  console.log(JSON.stringify(r, null, 1)); for (const b of bots) b.ws.close(); await wait(300);
  process.exitCode = r.stillConnected === N && r.updateGapMs.p99 < 300 && acks.length + Object.values(errs).reduce((a, b) => a + b, 0) === r.sentEdits ? 0 : 1;
} finally { srv.kill('SIGTERM'); await new Promise(r => { srv.once('exit', r); setTimeout(() => { srv.kill('SIGKILL'); r(); }, 8000); }); fs.rmSync(dir, { recursive: true, force: true }); }
