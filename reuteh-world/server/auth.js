import { scrypt, randomBytes, timingSafeEqual, createHash, randomUUID, randomInt } from 'node:crypto';
import { promisify } from 'node:util';
import { randomLook, cleanLook } from '../shared/catalog.js';

const kdf = promisify(scrypt), sha = (s) => createHash('sha256').update(s).digest('hex');
const DAYS = 30;
export class ApiError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }

async function hash(secret) { const salt = randomBytes(16); return salt.toString('hex') + ':' + (await kdf(secret, salt, 32)).toString('hex'); }
async function verify(secret, stored) { const [s, h] = stored.split(':'); return timingSafeEqual(await kdf(secret, Buffer.from(s, 'hex'), 32), Buffer.from(h, 'hex')); }
const DUMMY = await hash('nobody');

const RUDE = /fuck|shit|bitch|cunt|nigg|fag|rape|porn|sex|dick|cock|pussy|nazi|hitler|slut|whore|penis|vagina/;
/** Letters, digits, single spaces. Checked with look-alike digits folded so "sh1t" fails too. */
export function cleanName(s, min = 3, max = 16) {
  const n = String(s ?? '').trim().replace(/\s+/g, ' ');
  const flat = n.toLowerCase().replace(/[013457]/g, d => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' }[d])).replace(/[^a-z]/g, '');
  if (n.length < min || n.length > max || !/^[\p{L}\p{N}][\p{L}\p{N} '’-]*$/u.test(n) || RUDE.test(flat)) throw new ApiError(400, 'bad_name');
  return n;
}
const key = (n) => n.toLowerCase().replace(/[\s'’-]/g, '');
const WORDS = 'apple river tiger cloud mango rocket panda castle ocean lemon drum forest kite moon pencil robin sunny train violet zebra bread candle dolphin garden honey island jelly koala lion music nest orange planet queen rabbit star turtle umbrella water yellow anchor bridge comet daisy engine feather guitar harbour'.split(' ');
const recoveryPhrase = () => Array.from({ length: 5 }, () => WORDS[randomInt(WORDS.length)]).join(' ') + ' ' + randomInt(100, 1000);
const normal = (s) => String(s ?? '').toLowerCase().trim().replace(/\s+/g, ' ');

export class Auth {
  constructor(db) { this.db = db; }
  #user(r) { return { id: r.id, name: r.name, look: cleanLook(r.look), admin: r.is_admin }; }
  #pass(p) { if (typeof p !== 'string' || p.length < 6 || p.length > 100) throw new ApiError(400, 'short_password'); return p; }
  async register({ name, password }) {
    const n = cleanName(name); this.#pass(password);
    const phrase = recoveryPhrase(), id = randomUUID();
    const r = await this.db.query('INSERT INTO users(id,name,name_key,pass_hash,recovery_hash,look) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (name_key) DO NOTHING RETURNING *', [id, n, key(n), await hash(password), await hash(phrase), JSON.stringify(randomLook())]);
    if (!r.rows.length) throw new ApiError(409, 'name_taken');
    return { user: this.#user(r.rows[0]), recovery: phrase, token: await this.issue(id) };
  }
  async login({ name, password }) {
    const r = (await this.db.query('SELECT * FROM users WHERE name_key=$1', [key(String(name ?? ''))])).rows[0];
    const ok = await verify(String(password ?? '').slice(0, 100), r?.pass_hash ?? DUMMY); // same work whether or not the name exists
    if (!r || !ok) throw new ApiError(401, 'bad_login');
    if (r.suspended_at) throw new ApiError(403, 'suspended');
    return { user: this.#user(r), token: await this.issue(r.id) };
  }
  async recover({ name, phrase, password }) {
    this.#pass(password);
    const r = (await this.db.query('SELECT * FROM users WHERE name_key=$1', [key(String(name ?? ''))])).rows[0];
    const ok = await verify(normal(phrase).slice(0, 200), r?.recovery_hash ?? DUMMY);
    if (!r || !ok) throw new ApiError(401, 'bad_recovery');
    await this.db.query('UPDATE users SET pass_hash=$2 WHERE id=$1', [r.id, await hash(password)]);
    await this.revokeAll(r.id);
    return { user: this.#user(r), token: await this.issue(r.id) };
  }
  async issue(id) {
    const t = randomBytes(32).toString('base64url');
    await this.db.query(`INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2, now() + interval '${DAYS} days')`, [sha(t), id]);
    await this.db.query('DELETE FROM sessions WHERE expires_at < now()');
    return t;
  }
  async who(token) {
    if (!token) return null;
    const r = (await this.db.query('SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now() AND u.suspended_at IS NULL', [sha(token)])).rows[0];
    if (!r) return null;
    if (new Date(r.expires_at) - Date.now() < (DAYS - 1) * 864e5) await this.db.query(`UPDATE sessions SET expires_at = now() + interval '${DAYS} days' WHERE token_hash=$1`, [sha(token)]);
    return this.#user(r);
  }
  logout(token) { return this.db.query('DELETE FROM sessions WHERE token_hash=$1', [sha(token ?? '')]); }
  revokeAll(id) { return this.db.query('DELETE FROM sessions WHERE user_id=$1', [id]); }
}
export const COOKIE_AGE = DAYS * 86400;
