// World store on PostgreSQL. Same contract as sim/memory-store.js.
export class PgStore {
  constructor(db, worldId) { this.db = db; this.w = worldId; }
  async load() {
    const q = (s) => this.db.query(s, [this.w]).then(r => r.rows);
    const [chunks, events, objects, vehicles, designs] = [
      await q('SELECT chunk_key AS key, payload AS data FROM voxel_chunks WHERE world_id=$1'),
      await q('SELECT e.id, e.payload FROM world_edit_events e JOIN worlds w ON w.id=e.world_id WHERE e.world_id=$1 AND e.id > w.snapshot_event ORDER BY e.id'),
      await q('SELECT id, data FROM world_objects WHERE world_id=$1'), await q('SELECT data FROM vehicles WHERE world_id=$1'), await q('SELECT data FROM designs WHERE world_id=$1')];
    return { chunks, events: events.map(e => ({ ...e, id: Number(e.id) })), objects, vehicles: vehicles.map(r => r.data), designs: designs.map(r => r.data) };
  }
  async loadPlayer(id) {
    const st = (await this.db.query('SELECT state FROM player_states WHERE world_id=$1 AND user_id=$2', [this.w, id])).rows[0];
    const acc = (await this.db.query('SELECT balance FROM currency_accounts WHERE world_id=$1 AND user_id=$2', [this.w, id])).rows[0];
    return { state: st?.state ?? null, isNew: !acc, money: acc?.balance ?? 0, items: await this.#items((s, p) => this.db.query(s, p), id) };
  }
  async #items(q, id) { return Object.fromEntries((await q('SELECT item, qty FROM inventory_items WHERE world_id=$1 AND user_id=$2 AND qty > 0', [this.w, id])).rows.map(r => [r.item, r.qty])); }
  savePlayer(id, state) { return this.db.query('INSERT INTO player_states(world_id,user_id,state) VALUES ($1,$2,$3) ON CONFLICT (world_id,user_id) DO UPDATE SET state=$3, updated_at=now()', [this.w, id, JSON.stringify(state)]); }

  async #econ(q, entries, reason) {
    const out = new Map();
    for (const e of [...entries].sort((a, b) => (a.userId < b.userId ? -1 : 1))) { // fixed lock order avoids deadlocks
      await q('INSERT INTO currency_accounts(world_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [this.w, e.userId]);
      const cur = (await q('SELECT balance FROM currency_accounts WHERE world_id=$1 AND user_id=$2 FOR UPDATE', [this.w, e.userId])).rows[0].balance;
      const money = cur + (e.money ?? 0);
      if (money < 0) throw new Error('not_enough_coins');
      if (e.money) await q('UPDATE currency_accounts SET balance=$3 WHERE world_id=$1 AND user_id=$2', [this.w, e.userId, money]);
      for (const [item, n] of Object.entries(e.items ?? {})) {
        if (n > 0) await q('INSERT INTO inventory_items(world_id,user_id,item,qty) VALUES ($1,$2,$3,$4) ON CONFLICT (world_id,user_id,item) DO UPDATE SET qty=inventory_items.qty+$4', [this.w, e.userId, item, n]);
        else if (n < 0 && !(await q('UPDATE inventory_items SET qty=qty+$4 WHERE world_id=$1 AND user_id=$2 AND item=$3 AND qty+$4>=0 RETURNING qty', [this.w, e.userId, item, n])).rows.length) throw new Error('not_enough_items');
      }
      await q('INSERT INTO transactions(world_id,user_id,money,items,reason) VALUES ($1,$2,$3,$4,$5)', [this.w, e.userId, e.money ?? 0, JSON.stringify(e.items ?? {}), reason]);
      out.set(e.userId, { money, items: await this.#items(q, e.userId) });
    }
    return out;
  }
  economy(entries, reason) { return this.db.tx((q) => this.#econ(q, entries, reason)); }
  commit(ev, { objects = [], econ = [] } = {}) {
    return this.db.tx(async (q) => {
      const balances = econ.length ? await this.#econ(q, econ, 'build') : null;
      const id = Number((await q('INSERT INTO world_edit_events(world_id,user_id,kind,payload) VALUES ($1,$2,$3,$4) RETURNING id', [this.w, ev.userId, ev.kind, JSON.stringify(ev.payload)])).rows[0].id);
      await this.#objects(q, objects);
      return { id, balances };
    });
  }
  async #objects(q, list) {
    if (list.length) await q(`INSERT INTO world_objects(world_id,id,data) SELECT $1, x->>'id', CASE WHEN jsonb_typeof(x->'data')='object' THEN x->'data' END FROM jsonb_array_elements($2::jsonb) x ON CONFLICT (world_id,id) DO UPDATE SET data=excluded.data`, [this.w, JSON.stringify(list.map(o => ({ id: o.id, data: o.data ?? null })))]);
  }
  snapshot({ chunks, lastEvent, objects = [], clock }) {
    return this.db.tx(async (q) => {
      for (const c of chunks) await q('INSERT INTO voxel_chunks(world_id,chunk_key,payload) VALUES ($1,$2,$3) ON CONFLICT (world_id,chunk_key) DO UPDATE SET payload=$3, version=voxel_chunks.version+1, updated_at=now()', [this.w, c.key, Buffer.from(c.data)]);
      await this.#objects(q, objects);
      await q('UPDATE worlds SET snapshot_event=GREATEST(snapshot_event,$2), clock=$3, updated_at=now() WHERE id=$1', [this.w, lastEvent, clock]);
    });
  }
  async eventsSince(ms) { return (await this.db.query('SELECT id, user_id AS "userId", payload FROM world_edit_events WHERE world_id=$1 AND created_at > $2 ORDER BY id', [this.w, new Date(ms).toISOString()])).rows.map(r => ({ ...r, id: Number(r.id) })); }
  saveVehicle(v) { return this.db.query('INSERT INTO vehicles(world_id,id,owner_id,data) VALUES ($1,$2,$3,$4) ON CONFLICT (world_id,id) DO UPDATE SET data=$4', [this.w, v.id, v.ownerId, JSON.stringify(v)]); }
  saveDesign(d) { return this.db.query('INSERT INTO designs(id,world_id,user_id,data) VALUES ($1,$2,$3,$4)', [d.id, this.w, d.by, JSON.stringify(d)]); }
  report(r) { return this.db.query('INSERT INTO moderation_reports(world_id,reporter_id,target_id,reason,position) VALUES ($1,$2,$3,$4,$5)', [this.w, r.from, r.target, r.why, JSON.stringify(r.pos)]); }
}
