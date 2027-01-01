/**
 * Dafeild Studio — user accounts: scrypt password hashes, cookie sessions, and one API token per
 * user for MCP agents. Stored in data/users.json; only hashes of secrets are written.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./paths");

const FILE = path.join(DATA_DIR, "users.json");
const SESSION_DAYS = 30;
const COOKIE = "dafeild_session";

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
const scrypt = (password, salt) =>
  new Promise((resolve, reject) => crypto.scrypt(password, salt, 64, (e, key) => (e ? reject(e) : resolve(key))));

function load() {
  // A damaged file must stop the request: treating it as empty would erase every account
  if (!fs.existsSync(FILE)) return { users: [], sessions: {} };
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

function update(change) {
  const db = load();
  const result = change(db);
  for (const [key, s] of Object.entries(db.sessions)) if (s.expires < Date.now()) delete db.sessions[key];
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
  return result;
}

const publicUser = (u) => ({ id: u.id, email: u.email, plan: u.plan });

function startSession(userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  update((db) => (db.sessions[sha(token)] = { userId, expires: Date.now() + SESSION_DAYS * 864e5 }));
  return token;
}

function credentials(body) {
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw fail(400, "Enter a valid email address.");
  if (password.length < 8 || password.length > 200) throw fail(400, "Password must be 8 to 200 characters.");
  return { email, password };
}

async function signup(body) {
  if (process.env.DAFEILD_SIGNUP === "closed") throw fail(403, "New sign-ups are closed on this studio.");
  const { email, password } = credentials(body);
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt)).toString("hex");
  const user = update((db) => {
    if (db.users.some((u) => u.email === email)) throw fail(409, "That email already has an account. Sign in instead.");
    const created = { id: "u-" + crypto.randomBytes(12).toString("hex"), email, salt, hash, plan: "free", createdAt: new Date().toISOString() };
    db.users.push(created);
    return created;
  });
  return { user: publicUser(user), token: startSession(user.id) };
}

const attempts = new Map(); // "ip email" -> { count, resetAt }

async function login(body, ip) {
  const { email, password } = credentials(body);
  const key = `${ip} ${email}`;
  const now = Date.now();
  for (const [k, v] of attempts) if (v.resetAt < now) attempts.delete(k);
  const seen = attempts.get(key) || { count: 0, resetAt: now + 15 * 60000 };
  if (seen.count >= 10) throw fail(429, "Too many attempts. Try again in 15 minutes.");
  seen.count++;
  attempts.set(key, seen);

  const user = load().users.find((u) => u.email === email);
  // Hash even for unknown emails so response time does not reveal who has an account
  const hash = await scrypt(password, user?.salt || "no-such-user");
  if (!user || !crypto.timingSafeEqual(hash, Buffer.from(user.hash, "hex"))) throw fail(401, "Wrong email or password.");
  attempts.delete(key);
  return { user: publicUser(user), token: startSession(user.id) };
}

const cookieToken = (req) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || "")?.[1];

/** The signed-in user for a request (session cookie or API token), or null. */
function authenticate(req) {
  const db = load();
  const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization || "")?.[1];
  let user;
  if (bearer) {
    const hash = sha(bearer);
    user = db.users.find((u) => u.apiTokenHash === hash);
  } else {
    const session = db.sessions[sha(cookieToken(req) || "")];
    if (session && session.expires > Date.now()) user = db.users.find((u) => u.id === session.userId);
  }
  return user ? publicUser(user) : null;
}

function logout(req) {
  const token = cookieToken(req);
  if (token) update((db) => delete db.sessions[sha(token)]);
}

/** Replaces the user's API token; the plain value is only ever returned here. */
function createApiToken(userId) {
  const token = "daf_" + crypto.randomBytes(32).toString("base64url");
  update((db) => (db.users.find((u) => u.id === userId).apiTokenHash = sha(token)));
  return token;
}

/** Records what Stripe says about a user's subscription. */
function setPlan(match, plan, stripe = {}) {
  return update((db) => {
    const user = db.users.find(match);
    if (user) Object.assign(user, { plan }, stripe);
    return Boolean(user);
  });
}

function sessionCookie(req, token) {
  const secure = req.headers["x-forwarded-proto"] === "https" || /^https:/.test(process.env.PUBLIC_URL || "");
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_DAYS * 86400 : 0}${secure ? "; Secure" : ""}`;
}

/** Checks Stripe's webhook signature header against the raw body. */
function validStripeSignature(raw, header, secret, now = Date.now()) {
  const parts = String(header || "").split(",").map((p) => p.split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!t || Math.abs(now / 1000 - Number(t)) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.`).update(raw).digest();
  return parts.some(([k, v]) => k === "v1" && v?.length === 64 && crypto.timingSafeEqual(expected, Buffer.from(v, "hex")));
}

module.exports = { signup, login, logout, authenticate, createApiToken, setPlan, sessionCookie, validStripeSignature };
