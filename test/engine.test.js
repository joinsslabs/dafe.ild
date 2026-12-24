const { root, renders, frameAt, difference, solidClip, serve } = require("./helpers");
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const ff = require("../ffmpeg-engine");
const { analyzePrompt } = require("../animatic-engine");
const { compileDirectorPrompt, buildComfyWorkflowJson } = require("../mcp-server");
const ai = require("../ai-engine");

const out = (name) => path.join(root, name);
const close = (a, b, tol = 0.15) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test("prompt analysis picks the scene", () => {
  assert.deepStrictEqual(analyzePrompt("Detective in a rainy Neo-Tokyo alley at night"), { place: "city", time: "night", weather: "rain", subject: "person" });
  assert.strictEqual(analyzePrompt("a rover crossing the desert at sunset").subject, "vehicle");
  assert.strictEqual(analyzePrompt("training a horse").weather, null); // "rain" inside a word
});

test("animatic is visible, moves, differs per prompt and has the requested length", async () => {
  const make = async (name, prompt, extra) => {
    await ff.encodeAnimaticMp4({ destMp4Path: out(name), prompt, durationSec: 3, cameraStack: ["parallax-slide"], aspectRatio: "16:9", ...extra });
    return out(name);
  };
  const city = await make("city.mp4", "neon city street at night");
  const sea = await make("sea.mp4", "ocean beach at noon", { aspectRatio: "9:16" });
  assert.ok(frameAt(city, 1).contrast > 12, "frame is blank");
  assert.ok(difference(frameAt(city, 0.1), frameAt(city, 2.8)) > 3, "nothing moves");
  assert.ok(difference(frameAt(city, 1), frameAt(sea, 1)) > 20, "prompt has no effect");
  const info = await ff.probeMedia(sea);
  assert.deepStrictEqual([info.width, info.height, info.hasAudio], [720, 1280, true]);
  close(info.durationSec, 3);
});

test("a five minute clip is really five minutes and loops without a jump", async () => {
  await ff.encodeAnimaticMp4({ destMp4Path: out("long.mp4"), prompt: "quiet hills", durationSec: 300, cameraStack: ["dolly-in"], aspectRatio: "16:9" });
  close((await ff.probeMedia(out("long.mp4"))).durationSec, 300, 0.5);
  assert.ok(difference(frameAt(out("long.mp4"), 19.9), frameAt(out("long.mp4"), 20.1)) < 2);
});

test("first/last frame clip fades from one image to the other", async () => {
  const frames = ["red", "blue"].map((c) => {
    solidClip(out(`${c}.mp4`), c, 1);
    return out(`${c}.mp4`);
  });
  const jpgs = [];
  for (const f of frames) {
    await ff.extractThumbnail(f, f.replace("mp4", "jpg"));
    jpgs.push(f.replace("mp4", "jpg"));
  }
  await ff.encodeRealH264Mp4FromFrames({ framePaths: jpgs, destMp4Path: out("fade.mp4"), durationSec: 4, aspectRatio: "16:9" });
  const [first, last] = [frameAt(out("fade.mp4"), 0.2).avg, frameAt(out("fade.mp4"), 3.7).avg];
  assert.ok(first[0] > 150 && first[2] < 60, `starts red: ${first}`);
  assert.ok(last[2] > 150 && last[0] < 60, `ends blue: ${last}`);
});

test("stitching applies trims and transitions, and mixes sizes and silent clips", async () => {
  const red = solidClip(out("s-red.mp4"), "red", 4);
  const blue = solidClip(out("s-blue.mp4"), "blue", 4, { size: "720x1280", audio: false });
  const green = solidClip(out("s-green.mp4"), "lime", 3);
  const res = await ff.stitchRealH264MovieMp4({
    clips: [{ path: red, trimIn: 1, trimOut: 3 }, { path: blue, transition: "cut" }, { path: green, transition: "cross-dissolve" }],
    destMp4Path: out("movie.mp4")
  });
  close(res.totalDurationSec, 2 + 4 + 3 - 0.6);
  assert.ok(frameAt(out("movie.mp4"), 1.5).avg[0] > 150);
  assert.ok(frameAt(out("movie.mp4"), 3).avg[2] > 60);
  assert.ok(frameAt(out("movie.mp4"), 7.8).avg[1] > 150);
});

test("splice replaces only the chosen window", async () => {
  const base = solidClip(out("p-base.mp4"), "red", 5);
  const patch = solidClip(out("p-patch.mp4"), "blue", 1); // shorter than the window
  await ff.spliceSegmentMp4({ baseMp4Path: base, segmentMp4Path: patch, startSec: 1, endSec: 3, destMp4Path: out("p.mp4") });
  close((await ff.probeMedia(out("p.mp4"))).durationSec, 5);
  const blueness = [0.5, 1.5, 2.7, 3.5].map((t) => frameAt(out("p.mp4"), t).avg[2] > 150);
  assert.deepStrictEqual(blueness, [false, true, true, false]);
});

const compiled = (extra) => compileDirectorPrompt({ prompt: "a fox in snow", modelId: "ltx-video-2b-free", aspectRatio: "16:9", durationSec: 3, ...extra });

/** Imitates a Gradio Space. `reply` builds the process_completed message. */
function gradio(t, reply, video) {
  const calls = { joins: [], uploads: 0 };
  const url = serve(t, (req, body, res) => {
    if (req.url === "/config") return res.end(JSON.stringify({ dependencies: [{ id: 4, api_name: "generate_video" }] }));
    if (req.url === "/gradio_api/upload") { calls.uploads++; return res.end(JSON.stringify(["/tmp/gradio/k.png"])); }
    if (req.url === "/gradio_api/queue/join") { calls.joins.push({ ...JSON.parse(body), auth: req.headers.authorization }); return res.end("{}"); }
    if (req.url.startsWith("/gradio_api/queue/data")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      return res.end(`data: {"msg":"estimation"}\n\ndata: ${JSON.stringify({ msg: "process_completed", ...reply(req.headers.host) })}\n\n`);
    }
    return res.end(fs.readFileSync(video));
  });
  return url.then((baseUrl) => ({ calls, space: { name: "Mock", models: [], baseUrl, api: () => "generate_video", data: (p) => [p.image, p.prompt] } }));
}

test("free GPU Space: downloads the video, sends the token and the keyframe", async (t) => {
  const video = solidClip(out("remote.mp4"), "lime", 2, { size: "512x320", audio: false });
  const { calls, space } = await gradio(t, (host) => ({ success: true, output: { data: [{ video: { url: `http://${host}/file.mp4` } }] } }), video);
  const keyframe = out("key.png");
  fs.writeFileSync(keyframe, "png");
  const res = await ai.dispatchFreeCloudGpu("clip-gpu", compiled(), { prompt: "a fox", apiKeys: { hfToken: "hf_x" } }, keyframe, [space]);
  assert.strictEqual(res.mode, "cloud-mp4");
  assert.ok(fs.existsSync(path.join(renders, "clip-gpu.mp4")));
  assert.strictEqual(calls.uploads, 1);
  assert.strictEqual(calls.joins[0].auth, "Bearer hf_x");
  assert.strictEqual(calls.joins[0].fn_index, 4);
  assert.strictEqual(calls.joins[0].data[0].path, "/tmp/gradio/k.png");
});

test("free GPU Space: an exhausted quota is explained, not hidden", async (t) => {
  const { calls, space } = await gradio(t, () => ({ success: false, output: { error: "You have exceeded your ZeroGPU quota" } }));
  await assert.rejects(ai.dispatchFreeCloudGpu("c", compiled(), { prompt: "a fox" }, null, [space, space]), /HuggingFace token/);
  assert.strictEqual(calls.joins.length, 1, "should not try other Spaces once quota is gone");
});

test("ComfyUI: queues a valid graph, waits, downloads the result", async (t) => {
  const video = solidClip(out("comfy.mp4"), "red", 1);
  let graph;
  let polls = 0;
  const url = await serve(t, (req, body, res) => {
    if (req.url === "/prompt") { graph = JSON.parse(body).prompt; return res.end('{"prompt_id":"p1"}'); }
    if (req.url === "/history/p1") return res.end(++polls < 2 ? "{}" : JSON.stringify({ p1: { status: { completed: true }, outputs: { 11: { images: [{ filename: "a.mp4", subfolder: "video", type: "output" }], animated: [true] } } } }));
    if (req.url.startsWith("/view?")) return res.end(fs.readFileSync(video));
    res.writeHead(404).end();
  });
  const c = compiled({ durationSec: 60 });
  await ai.dispatchLocalComfyUI("clip-comfy", buildComfyWorkflowJson(c, { durationSec: 60 }), url, { pollMs: 10 });
  assert.ok(fs.existsSync(path.join(renders, "clip-comfy.mp4")));
  for (const node of Object.values(graph)) {
    assert.ok(node.class_type);
    for (const v of Object.values(node.inputs)) if (Array.isArray(v)) assert.ok(graph[v[0]], `dangling link ${v}`);
  }
  assert.strictEqual((graph[7].inputs.length - 1) % 4, 0);
});

test("a cloud provider's clip reports its real length, price and thumbnail", async (t) => {
  const video = solidClip(out("fal.mp4"), "lime", 2, { audio: false });
  const url = await serve(t, (req, body, res) => (req.url === "/v.mp4" ? res.end(fs.readFileSync(video)) : res.end(JSON.stringify({ video: { url: `http://${req.headers.host}/v.mp4` } }))));
  const c = compiled({ modelId: "wan-2.2-14b-cheap" });
  c.model = { ...c.model, falEndpoint: `${url}/run` };
  const res = await ai.executeRealGeneration("clip-fal", c, { prompt: "x", durationSec: 60, aspectRatio: "16:9", apiKeys: { falKey: "a:b" } }, buildComfyWorkflowJson);
  assert.strictEqual(res.isPreview, false);
  assert.strictEqual(res.costUsd, c.model.costPerClipUsd);
  close(res.durationSec, 2);
  assert.ok(fs.existsSync(path.join(renders, "clip-fal.jpg")));
  assert.ok((await ff.probeMedia(path.join(renders, "clip-fal.mp4"))).hasAudio);
});

test("when the provider fails the clip is a labelled, free preview with the reason", async (t) => {
  const url = await serve(t, (req, body, res) => res.writeHead(403).end("balance exhausted"));
  const c = compiled();
  c.model = { ...c.model, falEndpoint: url };
  const res = await ai.executeRealGeneration("clip-prev", c, { prompt: "x", durationSec: 2, apiKeys: { falKey: "a:b" } }, buildComfyWorkflowJson);
  assert.strictEqual(res.isPreview, true);
  assert.strictEqual(res.costUsd, 0);
  assert.match(res.notice, /not AI video.*balance exhausted/);
});
