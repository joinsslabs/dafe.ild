const { renders, frameAt, difference, serve } = require("./helpers");
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const PORT = 20000 + (process.pid % 20000);
const BASE = `http://127.0.0.1:${PORT}`;
let child;

const call = async (url, body, method = body === undefined ? "GET" : "POST", headers = {}) => {
  const res = await fetch(BASE + url, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const rpc = async (method, params, id = 1) => (await call("/api/mcp/rpc", { jsonrpc: "2.0", id, method, params })).data;
const tool = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;
const generate = async (prompt, extra) => (await call("/api/generate", { prompt, durationSec: 2, aspectRatio: "16:9", ...extra })).data.clip;
const file = (id) => path.join(renders, `${id}.mp4`);

test.before(async () => {
  child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; i < 100; i++) {
    if (await fetch(BASE).then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
});
test.after(() => child.kill());

test("parallel renders are all kept", async () => {
  const [a, b] = await Promise.all([generate("city at night"), generate("ocean at noon")]);
  assert.notStrictEqual(a.id, b.id);
  assert.ok(a.isPreview && a.notice);
  const { data } = await call("/api/catalog");
  for (const c of [a, b]) {
    assert.ok(data.generations.some((g) => g.id === c.id));
    assert.ok(data.timeline.some((t) => t.clipId === c.id));
  }
});

test("timeline order, trims and transitions persist and drive the stitched movie", async () => {
  await call("/api/timeline", { action: "clear" });
  const a = await generate("Kaelen in Neo-Tokyo", { durationSec: 3 });
  const b = await generate("golden light fills the dome", { durationSec: 3 });
  let { timeline } = (await call("/api/catalog")).data;
  timeline = timeline.filter((t) => [a.id, b.id].includes(t.clipId)).reverse();
  timeline[0].trimOut = 1;
  timeline[1].transition = "cut";
  await call("/api/timeline", { action: "arrange", items: timeline });
  const after = (await call("/api/catalog")).data.timeline;
  assert.deepStrictEqual(after.map((t) => t.clipId), timeline.map((t) => t.clipId));
  assert.strictEqual(after[0].trimOut, 1);
  const { movie } = (await call("/api/movie/stitch", {})).data;
  assert.ok(Math.abs(movie.totalDurationSec - 4) < 0.2, `movie is ${movie.totalDurationSec}s`);
});

test("retake changes only its window, keeps the old take, and rejects bad input", async () => {
  const clip = await generate("quiet hills", { durationSec: 5 });
  const before = [0.5, 2, 4.5].map((t) => frameAt(file(clip.id), t));
  const { data } = await call("/api/movie/surgical-retake", { clipId: clip.id, startSec: 1, endSec: 3, retakeInstruction: "neon city at night" });
  const [head, mid, tail] = [0.5, 2, 4.5].map((t, i) => difference(before[i], frameAt(file(clip.id), t)));
  assert.ok(head < 3 && tail < 3, `outside changed: ${head}, ${tail}`);
  assert.ok(mid > 15, `window unchanged: ${mid}`);
  assert.ok(fs.existsSync(path.join(renders, path.basename(data.patchedClip.surgicalRetakeHistory[0].previousMp4Url))));
  assert.match((await call("/api/movie/surgical-retake", { clipId: "nope", retakeInstruction: "x" })).data.error, /not found/);
  assert.match((await call("/api/movie/surgical-retake", { clipId: clip.id, startSec: 50, endSec: 60, retakeInstruction: "x" })).data.error, /window/);
});

test("script to movie, story patch, and exports", async () => {
  const { data } = await call("/api/movie/from-script", { scriptText: "Kaelen finds a clue in Neo-Tokyo. He rises to the biodome. They unlock the chronometer.", durationPerSceneSec: 2 });
  assert.strictEqual(data.scenesGenerated, 3);
  assert.deepStrictEqual(data.timeline.map((t) => t.clipId), data.clips.map((c) => c.id));
  const patched = (await call("/api/movie/auto-patch", { originalStory: "A story" })).data;
  assert.strictEqual(patched.timeline[1].clipId, patched.bridgeClip.id);
  const vertical = (await call("/api/export/vertical", { clipId: data.clips[0].id })).data;
  const trailer = (await call("/api/export/trailer", {})).data;
  for (const url of [data.movie.mp4Url, vertical.mp4Url, trailer.mp4Url]) assert.strictEqual((await fetch(BASE + url)).status, 200);
});

test("deleting a scene removes its files", async () => {
  const clip = await generate("ocean");
  await call(`/api/generations/${clip.id}`, undefined, "DELETE");
  assert.ok(!fs.readdirSync(renders).some((f) => f.startsWith(clip.id)));
});

test("MCP protocol", async (t) => {
  assert.strictEqual((await rpc("initialize", {})).result.serverInfo.name, "dafeild-video-mcp");
  assert.deepStrictEqual((await rpc("ping")).result, {});
  assert.strictEqual((await rpc("tools/list")).result.tools.length, 11);
  assert.strictEqual((await rpc("nope")).error.code, -32601);
  assert.strictEqual((await call("/api/mcp/rpc", { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const free = (await tool("list_video_models", { tier: "free" })).structuredContent.models;
  assert.ok(free.length && free.every((m) => m.costPerClipUsd === 0));
  assert.strictEqual((await tool("add_clip_to_timeline", { clipId: "nope" })).isError, true);
  assert.ok((await tool("generate_ai_video", { prompt: "forest", durationSec: 2 })).structuredContent.clip.isPreview);

  const probe = async (endpoint) => (await call("/api/mcp/servers", { name: "x", endpoint })).data.server;
  assert.strictEqual((await probe(`${BASE}/api/mcp/rpc`)).toolsCount, 11);
  assert.strictEqual((await probe(`node "${path.join(__dirname, "..", "mcp-server.js")}"`)).toolsCount, 11);
  assert.strictEqual((await probe(await serve(t, (q, b, r) => r.writeHead(404).end("nope")))).verified, false);
  assert.strictEqual((await call("/api/mcp/servers", { name: "x" })).status, 400);
});

test("other websites cannot drive the server, and files outside public stay private", async () => {
  assert.strictEqual((await call("/api/timeline", { action: "clear" }, "POST", { Origin: "https://evil.example" })).status, 403);
  assert.strictEqual((await call("/api/timeline", { action: "arrange", items: [] }, "POST", { Origin: BASE })).status, 200);
  const raw = (p, headers = {}) => new Promise((resolve) => http.get({ port: PORT, host: "127.0.0.1", path: p, headers }, (r) => { r.resume(); resolve(r.statusCode); }));
  assert.strictEqual(await raw("/", { Host: "evil.example" }), 403);
  assert.notStrictEqual(await raw("/..%2fpackage.json"), 200);
  assert.notStrictEqual(await raw("/renders/..%2f..%2fdata/studio-state.json"), 200);
  assert.strictEqual((await call("/api/save-video", { clipId: "../../x", videoBase64: "AAAA" })).status, 404);
  const bad = await fetch(`${BASE}/api/generate`, { method: "POST", body: "{oops" });
  assert.strictEqual(bad.status, 400);
});

test("billing never activates a plan without Stripe", async () => {
  assert.strictEqual((await call("/api/billing/checkout", { planId: "pro" })).status, 501);
  assert.strictEqual((await call("/api/billing/session?id=cs_test_1")).status, 501);
  assert.strictEqual((await call("/api/billing/session?id=../x")).status, 400);
});

test("app icons and manifest are served with the right types", async () => {
  const types = { "/favicon.ico": "image/x-icon", "/icons/favicon.svg": "image/svg+xml", "/icons/apple-touch-icon.png": "image/png", "/site.webmanifest": "application/manifest+json" };
  for (const [url, type] of Object.entries(types)) {
    const res = await fetch(BASE + url);
    assert.deepStrictEqual([res.status, res.headers.get("content-type")], [200, type], url);
  }
  const manifest = await (await fetch(`${BASE}/site.webmanifest`)).json();
  assert.strictEqual(manifest.short_name, "Dafeild");
  for (const icon of manifest.icons) assert.strictEqual((await fetch(BASE + icon.src)).status, 200, icon.src);
});

test("the gallery makes standalone scenes and appends them to the movie on request", async () => {
  const post = async (url, body) => (await fetch(BASE + url, { method: "POST", body: JSON.stringify(body) })).json();
  const before = (await (await fetch(`${BASE}/api/catalog`)).json()).timeline.length;
  const { clip } = await post("/api/generate", { standalone: true, prompt: "a paper boat", durationSec: 2, soulId: null });
  assert.strictEqual(clip.soul, null);
  assert.strictEqual((await (await fetch(`${BASE}/api/catalog`)).json()).timeline.length, before);
  const { timeline } = await post("/api/timeline", { action: "append", clipId: clip.id });
  assert.strictEqual(timeline.at(-1).clipId, clip.id);
});

test("a photo character starts its scenes from the photo, and deleting it removes the photo", async () => {
  const post = async (url, body) => (await fetch(BASE + url, { method: "POST", body: JSON.stringify(body) })).json();
  const png = "data:image/png;base64," + fs.readFileSync(path.join(__dirname, "..", "public", "icons", "icon-192.png")).toString("base64");
  assert.match((await post("/api/soul-id", { name: "Bad", photoDataUrl: "data:text/html;base64,aGk=" })).error, /PNG, JPEG or WebP/);
  const { soul } = await post("/api/soul-id", { name: "Mira", photoDataUrl: png });
  assert.strictEqual((await fetch(BASE + soul.photoUrl)).status, 200);
  const { clip } = await post("/api/generate", { standalone: true, prompt: "waving hello", durationSec: 2, soulId: soul.id });
  assert.match(clip.providerUsed, /keyframe/i);
  await fetch(`${BASE}/api/soul-id/${soul.id}`, { method: "DELETE" });
  assert.strictEqual((await fetch(BASE + soul.photoUrl)).status, 404);
});

test("a slow render can run as a background job that is polled", async () => {
  const res = await fetch(`${BASE}/api/generate`, { method: "POST", headers: { prefer: "respond-async" }, body: JSON.stringify({ standalone: true, prompt: "a kite", durationSec: 2 }) });
  assert.strictEqual(res.status, 202);
  const { jobId } = await res.json();
  let job;
  for (let i = 0; i < 200 && !job?.done; i++) {
    await new Promise((r) => setTimeout(r, 100));
    job = await (await fetch(`${BASE}/api/jobs/${jobId}`)).json();
  }
  assert.strictEqual(job.status, 200);
  assert.strictEqual(job.body.clip.prompt, "a kite");
  assert.strictEqual((await fetch(`${BASE}/api/jobs/nope`)).status, 404);
});
