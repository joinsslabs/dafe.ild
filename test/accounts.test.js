const h = require("./helpers"); // first: temp dirs, offline
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");

const PORT = 4600 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
let server;

const call = async (url, { cookie, token, body, method = body ? "POST" : "GET", headers = {} } = {}) => {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(cookie && { cookie }), ...(token && { authorization: `Bearer ${token}` }), ...headers },
    body: typeof body === "string" ? body : body && JSON.stringify(body)
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, cookie: (res.headers.get("set-cookie") || "").split(";")[0], setCookie: res.headers.get("set-cookie") };
};
const signup = async (email) => (await call("/api/auth/signup", { body: { email, password: "correct horse" } })).cookie;

before(async () => {
  fs.mkdirSync(h.renders, { recursive: true });
  fs.writeFileSync(path.join(h.renders, "legacy.mp4"), "owner's old render");
  server = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT, DAFEILD_ACCOUNTS: "1", STRIPE_WEBHOOK_SECRET: "whsec_test" },
    stdio: "ignore"
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/api/auth/me`).catch(() => null)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
});
after(() => server.kill());

test("the studio and its videos need a sign-in; the page itself does not", async () => {
  for (const url of ["/api/catalog", "/renders/legacy.mp4", "//renders/legacy.mp4", "/%2Frenders/legacy.mp4", "/RENDERS/legacy.mp4"]) {
    assert.notStrictEqual((await call(url)).status, 200, url);
  }
  assert.strictEqual((await call("/")).status, 200);
  assert.strictEqual((await call("/api/generate", { body: { prompt: "x" } })).status, 401);
});

test("sign up, sign out, sign in", async () => {
  const bad = await call("/api/auth/signup", { body: { email: "a@b.co", password: "short" } });
  assert.strictEqual(bad.status, 400);
  const made = await call("/api/auth/signup", { body: { email: "Ann@Example.com", password: "correct horse" } });
  assert.deepStrictEqual([made.status, made.json.user.email, made.json.user.plan], [200, "ann@example.com", "free"]);
  assert.match(made.setCookie, /HttpOnly; SameSite=Lax/);
  assert.strictEqual((await call("/api/auth/signup", { body: { email: "ann@example.com", password: "another one!" } })).status, 409);
  const stored = fs.readFileSync(path.join(process.env.DAFEILD_DATA_DIR, "users.json"), "utf8");
  assert.ok(!stored.includes("correct horse") && !stored.includes(made.cookie.split("=")[1]), "no plain secrets on disk");

  assert.strictEqual((await call("/api/auth/logout", { cookie: made.cookie, method: "POST" })).status, 200);
  assert.strictEqual((await call("/api/catalog", { cookie: made.cookie })).status, 401);
  assert.strictEqual((await call("/api/auth/login", { body: { email: "ann@example.com", password: "wrong pass" } })).status, 401);
  const back = await call("/api/auth/login", { body: { email: "ann@example.com", password: "correct horse" } });
  assert.strictEqual((await call("/api/catalog", { cookie: back.cookie })).status, 200);
});

test("each account has its own library and files", async () => {
  const [bo, cy] = [await signup("bo@example.com"), await signup("cy@example.com")];
  const { json } = await call("/api/generate", { cookie: bo, body: { prompt: "a red lighthouse", durationSec: 2 } });
  const url = json.clip.videoUrl;
  assert.strictEqual((await call(url, { cookie: bo })).status, 200);
  assert.strictEqual((await call(url, { cookie: cy })).status, 404);
  const theirs = (await call("/api/catalog", { cookie: cy })).json.generations;
  assert.ok(!theirs.some((g) => g.id === json.clip.id));
  assert.strictEqual((await call(`/api/generations/${json.clip.id}`, { cookie: cy, method: "DELETE" })).status, 404);

  const { token } = (await call("/api/auth/token", { cookie: bo, method: "POST" })).json;
  const mine = await call("/api/catalog", { token });
  assert.ok(mine.json.generations.some((g) => g.id === json.clip.id));
  assert.strictEqual((await call("/api/mcp/servers", { cookie: bo, body: { endpoint: "http://127.0.0.1:1" } })).status, 403);
});

test("a background render belongs to the account that started it", async () => {
  const [ed, fi] = [await signup("ed@example.com"), await signup("fi@example.com")];
  const started = await call("/api/generate", { cookie: ed, headers: { prefer: "respond-async" }, body: { standalone: true, prompt: "a kite", durationSec: 2 } });
  assert.strictEqual(started.status, 202);
  const url = `/api/jobs/${started.json.jobId}`;
  assert.strictEqual((await call(url, { cookie: fi })).status, 404);
  let job = {};
  for (let i = 0; i < 200 && !job.done; i++) {
    await new Promise((r) => setTimeout(r, 100));
    job = (await call(url, { cookie: ed })).json;
  }
  assert.strictEqual((await call(job.body.clip.videoUrl, { cookie: ed })).status, 200);
});

test("only a signed Stripe webhook changes a plan", async () => {
  const cookie = await signup("di@example.com");
  const { id } = (await call("/api/auth/me", { cookie })).json.user;
  const send = (event, secret = "whsec_test") => {
    const body = JSON.stringify(event);
    const t = Math.floor(Date.now() / 1000);
    const v1 = crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
    return call("/api/billing/webhook", { body, headers: { "stripe-signature": `t=${t},v1=${v1}` } });
  };
  const plan = async () => (await call("/api/auth/me", { cookie })).json.user.plan;
  const paid = { type: "checkout.session.completed", data: { object: { payment_status: "paid", subscription: "sub_1", metadata: { userId: id, planId: "studio" } } } };

  assert.strictEqual((await send(paid, "forged")).status, 400);
  assert.strictEqual(await plan(), "free");
  assert.strictEqual((await send(paid)).status, 200);
  assert.strictEqual(await plan(), "studio");
  await send({ type: "customer.subscription.deleted", data: { object: { id: "sub_1" } } });
  assert.strictEqual(await plan(), "free");
});
