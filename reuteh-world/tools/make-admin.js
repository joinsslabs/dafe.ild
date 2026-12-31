// Usage: npm run make-admin -- "Player Name"   (stop the server first when using the built-in database)
import { openDb } from '../server/db.js';
const db = await openDb();
const r = await db.query('UPDATE users SET is_admin=true WHERE name_key=$1 RETURNING name', [(process.argv[2] ?? '').toLowerCase().replace(/[\s'’-]/g, '')]);
console.log(r.rows.length ? `${r.rows[0].name} is now an administrator` : 'No player with that name');
await db.close();
