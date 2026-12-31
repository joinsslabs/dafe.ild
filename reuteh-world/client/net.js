// Transport. The game only knows send() and on(message); it can't tell a server from the offline preview.
export class ApiError extends Error {}
export async function api(method, path, body) {
  let r;
  try { r = await fetch('/api/v1' + path, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }); }
  catch { throw new ApiError('offline'); }
  const j = await r.json().catch(() => ({ error: 'server_error' }));
  if (!r.ok) throw new ApiError(j.error);
  return j;
}
/** WebSocket with automatic reconnection. */
export class Remote {
  constructor(worldId, on, status) { this.url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?world=${worldId}`; this.on = on; this.status = status; this.tries = 0; this.open(); }
  open() {
    const ws = (this.ws = new WebSocket(this.url));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'welcome') { this.tries = 0; this.status('on'); } if (m.t === 'bye') this.done = true; this.on(m); };
    ws.onclose = () => { if (this.done || this.ws !== ws) return; if (++this.tries > 12) return this.status('lost'); this.status('retry'); this.timer = setTimeout(() => this.open(), Math.min(6000, 400 * 1.6 ** this.tries)); };
  }
  send(m) { if (this.ws.readyState === 1) { this.ws.send(JSON.stringify(m)); return true; } return false; }
  close() { this.done = true; clearTimeout(this.timer); this.ws.close(); }
}
