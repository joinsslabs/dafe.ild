// One database interface, two engines: real PostgreSQL when DATABASE_URL is set, otherwise PGlite
// (PostgreSQL compiled to WASM, stored in ./data) so the game runs with zero setup.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function openDb({ url = process.env.DATABASE_URL, dir = process.env.DATA_DIR ?? path.join(here, '../data/pg') } = {}) {
  let db;
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    pool.on('error', (e) => console.error('database pool error', e.message));
    db = {
      kind: 'postgres', query: (s, p) => pool.query(s, p),
      async tx(fn) {
        const c = await pool.connect();
        try { await c.query('BEGIN'); const r = await fn((s, p) => c.query(s, p)); await c.query('COMMIT'); return r; }
        catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
      },
      exec: (s) => pool.query(s), close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    if (dir !== 'memory://') fs.mkdirSync(dir, { recursive: true });
    const lite = await PGlite.create(dir);
    db = { kind: 'pglite', query: (s, p) => lite.query(s, p), tx: (fn) => lite.transaction((t) => fn((s, p) => t.query(s, p))), exec: (s) => lite.exec(s), close: () => lite.close() };
  }
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query('SELECT name FROM schema_migrations')).rows.map(r => r.name));
  for (const f of fs.readdirSync(path.join(here, 'migrations')).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(here, 'migrations', f), 'utf8');
    await db.exec(`BEGIN; ${sql}; INSERT INTO schema_migrations(name) VALUES ('${f}'); COMMIT;`);
  }
  return db;
}
