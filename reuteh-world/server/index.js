import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { openDb } from './db.js';
import { PgStore } from './pg-store.js';
import { Auth, ApiError, cleanName, COOKIE_AGE } from './auth.js';
import { World } from '../sim/world.js';
import { GEN_VERSION } from '../shared/constants.js';
import { cleanLook } from '../shared/catalog.js';
import { volumeFromJSON, volumeToJSON } from '../shared/volume.js';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 8 }, () => CODE[randomInt(CODE.length)]).join('');
const log = (level, msg, extra) => console[level === 'error' ? 'error' : 'log'](JSON.stringify({ at: new Date().toISOString(), level, msg, ...extra }));

export async function startServer({ port = Number(process.env.PORT ?? 8080), db: dbOpts, maxPlayers = Number(process.env.MAX_PLAYERS ?? 16), quiet = false } = {}) {
  const db = await openDb(dbOpts), auth = new Auth(db), worlds = new Map(), limits = new Map(), started = Date.now();
  const say = quiet ? () => {} : log;

  const limit = (k, max, secs) => { // fixed window
    const now = Date.now(), e = limits.get(k);
    if (!e || e.until < now) { limits.set(k, { n: 1, until: now + secs * 1000 }); if (limits.size > 20000) for (const [q, v] of limits) if (v.until < now) limits.delete(q); return; }
    if (++e.n > max) throw new ApiError(429, 'slow_down');
  };
  const one = async (s, p) => (await db.query(s, p)).rows[0];
  const audit = (actor, action, target, detail) => db.query('INSERT INTO audit_logs(actor_id,action,target,detail) VALUES ($1,$2,$3,$4)', [actor, action, target, JSON.stringify(detail ?? {})]);
  const member = async (wid, uid) => (UUID.test(wid) ? await one('SELECT w.*, m.role FROM worlds w JOIN world_members m ON m.world_id=w.id AND m.user_id=$2 WHERE w.id=$1', [wid, uid]) : null);
  const need = async (wid, uid, owner) => { const w = await member(wid, uid); if (!w || w.role === 'banned') throw new ApiError(404, 'no_world'); if (owner && w.role !== 'owner') throw new ApiError(403, 'owner_only'); return w; };
  const view = (w) => ({ id: w.id, name: w.name, mode: w.mode, protectCity: w.protect_city, role: w.role, joinRole: w.join_role, online: worlds.get(w.id)?.live?.clients.size ?? 0, ...(w.role === 'owner' ? { invite: w.invite_code } : {}) });

  /** Load a world once and share it between everyone who joins; unload it when it has been empty for a while. */
  function live(id) {
    let e = worlds.get(id);
    if (!e) {
      e = { idle: null, ready: null, live: null };
      worlds.set(id, e);
      e.ready = (async () => {
        const w = await one('SELECT * FROM worlds WHERE id=$1', [id]);
        const world = new World({ id, name: w.name, seed: w.seed, mode: w.mode, protectCity: w.protect_city, clock: w.clock }, new PgStore(db, id), (msg, err) => say('error', msg, { world: id, err: err?.stack ?? String(err ?? '') }));
        world.onLook = (c) => db.query('UPDATE users SET look=$2 WHERE id=$1', [c.id, JSON.stringify(c.look)]).catch(() => {});
        world.onBlock = (c, other, off) => UUID.test(other) && db.query(off ? 'DELETE FROM player_blocks WHERE user_id=$1 AND blocked_id=$2' : 'INSERT INTO player_blocks SELECT $1, id FROM users WHERE id=$2 ON CONFLICT DO NOTHING', [c.id, other]).catch(() => {});
        return (e.live = await world.open());
      })();
      e.ready.catch(() => worlds.delete(id));
    }
    return e;
  }
  async function unload(id) {
    const e = worlds.get(id); if (!e?.live || e.live.clients.size || e.joining) return;
    e.closing = e.live.close(); await e.closing; if (worlds.get(id) === e) worlds.delete(id);
  }
  const sweep = setInterval(() => { for (const [id, e] of worlds) { if (!e.live || e.closing) continue; if (e.live.clients.size) e.idle = null; else if (!e.idle) e.idle = Date.now(); else if (Date.now() - e.idle > 60000) unload(id).catch(err => say('error', 'unload', { err: err.message })); } }, 15000);

  // -------------------------------------------------------------- REST
  const R = [];
  const route = (method, pattern, fn, opts = {}) => R.push({ method, re: new RegExp('^/api/v1' + pattern.replace(/:\w+/g, '([^/]+)') + '$'), fn, ...opts });
  const signedIn = (res, out) => { res.cookie = out.token; return { user: out.user, recovery: out.recovery }; };
  route('POST', '/auth/register', ({ body, ip, res }) => { limit('reg' + ip, 10, 3600); return auth.register(body).then(o => signedIn(res, o)); }, { open: true });
  route('POST', '/auth/login', ({ body, ip, res }) => { limit('in' + ip, 20, 300); limit('inn' + String(body.name).toLowerCase(), 10, 300); return auth.login(body).then(o => signedIn(res, o)); }, { open: true });
  route('POST', '/auth/recover', ({ body, ip, res }) => { limit('rec' + ip, 8, 900); return auth.recover(body).then(o => signedIn(res, o)); }, { open: true });
  route('POST', '/auth/logout', async ({ token, res }) => { await auth.logout(token); res.cookie = ''; return {}; });
  route('GET', '/auth/me', ({ user }) => ({ user }));
  route('PUT', '/players/me/character', async ({ user, body }) => { const look = cleanLook(body); await db.query('UPDATE users SET look=$2 WHERE id=$1', [user.id, JSON.stringify(look)]); return { look }; });

  route('GET', '/worlds', async ({ user }) => ({ worlds: (await db.query("SELECT w.*, m.role FROM worlds w JOIN world_members m ON m.world_id=w.id WHERE m.user_id=$1 AND m.role<>'banned' ORDER BY m.last_played DESC", [user.id])).rows.map(view) }));
  route('POST', '/worlds', async ({ user, body }) => {
    const name = cleanName(body.name, 2, 24), mode = body.mode === 'resource' ? 'resource' : 'free', id = randomUUID();
    if ((await one('SELECT count(*)::int n FROM worlds WHERE owner_id=$1', [user.id])).n >= 10) throw new ApiError(400, 'too_many_worlds');
    await db.tx(async (q) => {
      await q('INSERT INTO worlds(id,name,owner_id,seed,gen_version,mode,invite_code) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, name, user.id, randomInt(1, 2 ** 30), GEN_VERSION, mode, newCode()]);
      await q("INSERT INTO world_members(world_id,user_id,role) VALUES ($1,$2,'owner')", [id, user.id]);
    });
    return { world: view(await member(id, user.id)) };
  });
  route('POST', '/worlds/join', async ({ user, body, ip }) => {
    limit('join' + ip, 20, 300);
    const w = await one('SELECT * FROM worlds WHERE invite_code=$1', [String(body.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')]);
    if (!w || await one('SELECT 1 FROM player_blocks WHERE user_id=$1 AND blocked_id=$2', [w.owner_id, user.id])) throw new ApiError(404, 'bad_code');
    await db.query('INSERT INTO world_members(world_id,user_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [w.id, user.id, w.join_role]);
    const m = await member(w.id, user.id); if (m.role === 'banned') throw new ApiError(404, 'bad_code');
    return { world: view(m) };
  });
  route('GET', '/worlds/:id', async ({ user, p }) => {
    const w = await need(p[0], user.id);
    return { world: view(w), members: (await db.query('SELECT u.id, u.name, m.role FROM world_members m JOIN users u ON u.id=m.user_id WHERE m.world_id=$1 ORDER BY u.name', [w.id])).rows };
  });
  route('PATCH', '/worlds/:id', async ({ user, p, body }) => {
    const w = await need(p[0], user.id, true), e = worlds.get(w.id), live_ = e && await e.ready;
    if ('protectCity' in body) { await db.query('UPDATE worlds SET protect_city=$2 WHERE id=$1', [w.id, !!body.protectCity]); if (live_) live_.meta.protectCity = !!body.protectCity; }
    if (['builder', 'guest'].includes(body.joinRole)) await db.query('UPDATE worlds SET join_role=$2 WHERE id=$1', [w.id, body.joinRole]);
    if (live_) live_.broadcast({ t: 'world', world: live_.publicMeta() });
    await audit(user.id, 'world.settings', w.id, body); return { world: view(await member(w.id, user.id)) };
  });
  route('POST', '/worlds/:id/invite', async ({ user, p }) => { const w = await need(p[0], user.id, true), code = newCode(); await db.query('UPDATE worlds SET invite_code=$2 WHERE id=$1', [w.id, code]); await audit(user.id, 'world.new_invite', w.id); return { invite: code }; });
  route('PUT', '/worlds/:id/members/:uid', async ({ user, p, body }) => {
    const w = await need(p[0], user.id, true);
    if (!UUID.test(p[1]) || p[1] === user.id || !['builder', 'guest', 'banned'].includes(body.role)) throw new ApiError(400, 'bad_request');
    await db.query('UPDATE world_members SET role=$3 WHERE world_id=$1 AND user_id=$2', [w.id, p[1], body.role]);
    const lw = worlds.get(w.id)?.live, c = lw?.clients.get(p[1]);
    if (c && body.role === 'banned') { c.send({ t: 'bye', why: 'removed' }); await lw.leave(c); } else if (c) { c.role = body.role; c.send({ t: 'role', role: body.role }); }
    await audit(user.id, 'world.member', w.id, { member: p[1], role: body.role }); return {};
  });
  route('GET', '/worlds/:id/history', async ({ user, p }) => { const w = await need(p[0], user.id, true); return { events: (await db.query("SELECT e.id, u.name, e.user_id AS \"userId\", e.kind, e.created_at AS at, jsonb_array_length(e.payload->'ops')/5 AS blocks FROM world_edit_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.world_id=$1 ORDER BY e.id DESC LIMIT 60", [w.id])).rows }; });
  route('POST', '/worlds/:id/restore', async ({ user, p, body }) => {
    const w = await need(p[0], user.id, true), mins = Number(body.minutes);
    if (!(mins > 0 && mins <= 60 * 24 * 30) || (body.userId && !UUID.test(body.userId))) throw new ApiError(400, 'bad_request');
    const out = await (await live(w.id).ready).restore(user.id, Date.now() - mins * 60000, body.userId);
    await audit(user.id, 'world.restore', w.id, { mins, userId: body.userId, ...out }); return out;
  });

  route('GET', '/blueprints', async ({ user }) => ({ blueprints: (await db.query('SELECT id, name, data FROM blueprints WHERE user_id=$1 ORDER BY created_at DESC', [user.id])).rows }));
  route('POST', '/blueprints', async ({ user, body }) => {
    let data; try { data = volumeToJSON(volumeFromJSON(body.data)); } catch { throw new ApiError(400, 'bad_request'); }
    if ((await one('SELECT count(*)::int n FROM blueprints WHERE user_id=$1', [user.id])).n >= 60) throw new ApiError(400, 'too_many_builds');
    const id = randomUUID(), name = cleanName(body.name, 1, 24);
    await db.query('INSERT INTO blueprints(id,user_id,name,data) VALUES ($1,$2,$3,$4)', [id, user.id, name, JSON.stringify(data)]); return { id, name };
  });
  route('DELETE', '/blueprints/:id', async ({ user, p }) => { if (UUID.test(p[0])) await db.query('DELETE FROM blueprints WHERE id=$1 AND user_id=$2', [p[0], user.id]); return {}; });

  // ---- administration (audited)
  const A = { admin: true };
  route('GET', '/admin/overview', async () => ({ uptime: Math.round((Date.now() - started) / 1000), memoryMB: Math.round(process.memoryUsage().rss / 1048576), users: (await one('SELECT count(*)::int n FROM users')).n, worlds: (await one('SELECT count(*)::int n FROM worlds')).n, live: [...worlds].filter(([, e]) => e.live).map(([id, e]) => ({ id, name: e.live.meta.name, players: e.live.clients.size, columns: e.live.cols.size, unsaved: e.live.dirty.size })) }), A);
  route('GET', '/admin/reports', async () => ({ reports: (await db.query('SELECT r.*, a.name AS reporter, b.name AS target, b.suspended_at IS NOT NULL AS suspended FROM moderation_reports r LEFT JOIN users a ON a.id=r.reporter_id LEFT JOIN users b ON b.id=r.target_id ORDER BY r.id DESC LIMIT 100')).rows }), A);
  route('POST', '/admin/reports/:id/close', async ({ user, p }) => { await db.query("UPDATE moderation_reports SET status='closed' WHERE id=$1", [Number(p[0]) || 0]); await audit(user.id, 'admin.report_close', p[0]); return {}; }, A);
  route('GET', '/admin/users', async ({ url }) => ({ users: (await db.query('SELECT id, name, is_admin AS admin, suspended_at AS suspended, created_at AS created FROM users WHERE name_key LIKE $1 ORDER BY created_at DESC LIMIT 50', ['%' + (url.searchParams.get('q') ?? '').toLowerCase().replace(/[%_\\\s]/g, '') + '%'])).rows }), A);
  route('POST', '/admin/users/:id/suspend', async ({ user, p, body }) => {
    if (!UUID.test(p[0]) || p[0] === user.id) throw new ApiError(400, 'bad_request');
    await db.query('UPDATE users SET suspended_at = CASE WHEN $2 THEN now() END WHERE id=$1', [p[0], !!body.on]);
    if (body.on) { await auth.revokeAll(p[0]); for (const e of worlds.values()) { const c = e.live?.clients.get(p[0]); if (c) { c.send({ t: 'bye', why: 'removed' }); await e.live.leave(c); } } }
    await audit(user.id, body.on ? 'admin.suspend' : 'admin.unsuspend', p[0]); return {};
  }, A);
  route('GET', '/admin/transactions', async () => ({ transactions: (await db.query('SELECT t.id, u.name, t.money, t.items, t.reason, t.created_at AS at FROM transactions t LEFT JOIN users u ON u.id=t.user_id ORDER BY t.id DESC LIMIT 100')).rows }), A);
  route('GET', '/admin/audit', async () => ({ audit: (await db.query('SELECT a.id, u.name AS actor, a.action, a.target, a.detail, a.created_at AS at FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 100')).rows }), A);

  const cookieOf = (req) => /(?:^|;\s*)rw_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const sameOrigin = (req) => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } };
  // Only believe X-Forwarded-For when told we sit behind a proxy.
  const ipOf = (req) => (process.env.TRUST_PROXY ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() : '') || req.socket.remoteAddress;

  async function api(req, res, url) {
    const send = (status, body) => {
      const h = { 'content-type': 'application/json', 'cache-control': 'no-store' };
      if (res.cookie !== undefined) h['set-cookie'] = `rw_session=${res.cookie}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${res.cookie ? COOKIE_AGE : 0}${process.env.SECURE_COOKIES ? '; Secure' : ''}`;
      res.writeHead(status, h).end(JSON.stringify(body));
    };
    try {
      if (url.pathname === '/api/v1/health') { await db.query('SELECT 1'); return send(200, { ok: true, db: db.kind }); }
      const r = R.find(q => q.method === req.method && q.re.test(url.pathname));
      if (!r) throw new ApiError(404, 'not_found');
      const ip = ipOf(req); limit('api' + ip, 600, 60);
      if (!sameOrigin(req)) throw new ApiError(403, 'bad_origin');
      let body = {};
      if (req.method !== 'GET') {
        if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new ApiError(415, 'json_only');
        let s = '', n = 0; for await (const c of req) { n += c.length; if (n > 600000) throw new ApiError(413, 'too_big'); s += c; }
        try { body = JSON.parse(s || '{}'); } catch { throw new ApiError(400, 'bad_json'); }
        if (!body || typeof body !== 'object') throw new ApiError(400, 'bad_json');
      }
      const token = cookieOf(req), user = r.open ? null : await auth.who(token);
      if (!r.open && !user) throw new ApiError(401, 'sign_in');
      if (r.admin && !user.admin) throw new ApiError(403, 'admin_only');
      let p; try { p = r.re.exec(url.pathname).slice(1).map(decodeURIComponent); } catch { throw new ApiError(400, 'bad_request'); }
      send(200, await r.fn({ user, body, p, ip, token, res, url }));
    } catch (e) {
      if (!(e instanceof ApiError)) say('error', 'api', { path: url.pathname, err: e.stack });
      if (!res.headersSent) send(e.status ?? 500, { error: e.code && e.status ? e.code : 'server_error' });
    }
  }
  const server = http.createServer((req, res) => {
    let url; try { url = new URL(req.url, 'http://x'); } catch { return res.writeHead(400).end(); }
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('x-frame-options', 'SAMEORIGIN');
    if (url.pathname.startsWith('/api/')) return api(req, res, url);
    let f; try { f = path.normalize(path.join(DIST, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname === '/admin' ? '/admin.html' : url.pathname))); } catch { return res.writeHead(400).end(); }
    if (!f.startsWith(DIST + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' ws: wss:" });
    fs.createReadStream(f).pipe(res);
  });

  // -------------------------------------------------------------- live connection
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20, perMessageDeflate: { threshold: 1024 } });
  server.on('upgrade', async (req, sock, head) => {
    const deny = (s) => { sock.end(`HTTP/1.1 ${s}\r\nConnection: close\r\n\r\n`); };
    sock.on('error', () => {});
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname !== '/ws' || !sameOrigin(req)) return deny('403 Forbidden');
      const user = await auth.who(cookieOf(req)); if (!user) return deny('401 Unauthorized');
      const w = await member(url.searchParams.get('world') ?? '', user.id); if (!w || w.role === 'banned') return deny('404 Not Found');
      wss.handleUpgrade(req, sock, head, (ws) => connect(ws, user, w).catch(e => { say('error', 'connect', { err: e.stack }); ws.close(1011); }));
    } catch (e) { say('error', 'upgrade', { err: e.message }); deny('500 Error'); }
  });
  async function connect(ws, user, w) {
    const early = []; let c = null, world, closed = false;
    const onMsg = (raw) => { let m; try { m = JSON.parse(raw); } catch { return; } if (!c) { if (early.length < 50) early.push(m); return; } world.handle(c, m); };
    ws.alive = true; ws.on('pong', () => { ws.alive = true; }); ws.on('message', onMsg); ws.on('error', () => {});
    ws.on('close', () => { closed = true; if (c) world.leave(c); });
    const old = worlds.get(w.id); if (old?.closing) await old.closing.catch(() => {});
    if (old?.closing) worlds.delete(w.id);
    const e = live(w.id); e.joining = (e.joining ?? 0) + 1;
    try {
      world = await e.ready;
      if (world.clients.size >= maxPlayers && !world.clients.has(user.id)) { ws.send(JSON.stringify({ t: 'bye', why: 'full' })); return ws.close(); }
      user.blocked = (await db.query('SELECT blocked_id FROM player_blocks WHERE user_id=$1', [user.id])).rows.map(r => r.blocked_id);
      await db.query('UPDATE world_members SET last_played=now() WHERE world_id=$1 AND user_id=$2', [w.id, user.id]);
      if (closed) return;
      const send = (m) => {
        if (ws.readyState !== 1) return;
        if (ws.bufferedAmount > 8e6) return ws.terminate(); // hopelessly behind: let it reconnect cleanly
        ws.send(JSON.stringify(m)); if (m.t === 'bye') ws.close();
      };
      c = await world.join(user, w.role, send);
      if (closed) return world.leave(c);
      for (const m of early) world.handle(c, m);
    } finally { e.joining--; }
  }
  const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 15000);

  await new Promise((ok, no) => { server.once('error', no); server.listen(port, ok); });
  say('info', `REUTEH WORLD is running on http://localhost:${server.address().port}`, { db: db.kind });
  let stopping;
  return {
    port: server.address().port, db, worlds,
    stop: () => (stopping ??= (async () => {
      clearInterval(beat); clearInterval(sweep);
      for (const e of worlds.values()) { const w = await e.ready.catch(() => null); if (w) { w.broadcast({ t: 'restart' }); await w.close(); } }
      for (const ws of wss.clients) ws.terminate();
      server.closeAllConnections?.(); await new Promise(r => server.close(r)); await db.close();
    })()),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const s = await startServer();
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => s.stop().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); }));
}
