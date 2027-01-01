/**
 * Dafeild Studio — Main Web & API Server + Real AI MP4 Engine + MCP Bridge
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const {
  VIDEO_MODELS,
  CAMERA_PRESETS,
  LENS_OPTICS,
  MOTION_PRESETS,
  VFX_PRESETS,
  PHYSICS_GUARDRAILS,
  COLOR_GRADING_LUTS,
  AUDIO_SOUNDSCAPES
} = require("./catalog");
const {
  MCP_TOOLS,
  handleMcpJsonRpc,
  compileDirectorPrompt,
  buildComfyWorkflowJson,
  alignIncomingSceneToScript,
  autoAlignScenesToScript,
  performSceneRecognitionAndAutoPatch,
  performStitchFullMovie,
  performScriptToFullMovie,
  performSurgicalSceneRetake,
  renderClip,
  saveTimelineArrangement,
  timelineEntry,
  clampDuration,
  loadState,
  saveState,
  updateState
} = require("./mcp-server");
const { renderAnimaticPreview, probeExternalMcpServer, saveDataUrlImage } = require("./ai-engine");
const { cropToVerticalMp4, buildTrailerMp4, getFfmpegBinary } = require("./ffmpeg-engine");
const { RENDERS_DIR, rendersDir, currentUser, runAs, serverEnv } = require("./paths");
const accounts = require("./accounts");
const jobs = require("./jobs");
const { speak } = require("./voice-engine");
const https = require("https");

const PORT = process.env.PORT || 3456;
// The API can delete scenes, spend provider credits and start local MCP commands, and it has no
// login, so it listens on this computer only unless HOST says otherwise.
const HOST = process.env.HOST || "127.0.0.1";
const LOOPBACK = /^(localhost|127(\.\d+){3}|\[?::1\]?)$/i;
const IS_LOCAL_ONLY = LOOPBACK.test(HOST);
const hostnameOf = (hostHeader = "") => hostHeader.replace(/:\d+$/, "");
const PUBLIC_DIR = path.join(__dirname, "public");
// Accounts are required as soon as other machines can reach the studio (DAFEILD_ACCOUNTS=1/0 overrides)
const ACCOUNTS = process.env.DAFEILD_ACCOUNTS === "1" || (!IS_LOCAL_ONLY && process.env.DAFEILD_ACCOUNTS !== "0");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".webm": "video/webm",
  ".mp4": "video/mp4"
};

function sendJson(res, statusCode, payload) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8"
  });
  res.end(body);
}

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

function readJsonBody(req) {
  if (req.parsedBody) return Promise.resolve(req.parsedBody); // already read for a background job
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 50 * 1024 * 1024) {
        reject(httpError(413, "Payload too large"));
        req.pause();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!size) return resolve({});
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!body || typeof body !== "object") throw new Error("not an object");
        resolve(body);
      } catch (e) {
        reject(httpError(400, "Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

const DEMO_SEC = 8;

function ensureInitialDemoClips() {
  const state = loadState();
  // Only on first run: an emptied library stays empty
  if (state.demoSeeded || state.generations.length > 0) return state;
  state.demoSeeded = true;

  const demo1 = compileDirectorPrompt({
    prompt: "Cyberpunk rain-slicked alley in Neo-Tokyo at night, neon reflections rippling in wet asphalt puddles as detective Kaelen inspects a glowing holographic clue",
    modelId: "google-gemini-omni-free",
    cameraStack: ["dolly-in", "orbit-360"],
    cameraIntensity: 0.88,
    lensId: "cooke-anamorphic",
    motionId: "hero-walk",
    vfxId: "cyber-glitch",
    soulId: "soul-kaelen",
    dialogueText: "The signal originates beneath Sector Nine.",
    aspectRatio: "2.39:1",
    durationSec: 300
  });

  const demo2 = compileDirectorPrompt({
    prompt: "Floating solarpunk glass botanical conservatory above golden clouds at sunrise, wind turbines spinning gently in warm volumetric god rays",
    modelId: "google-gemini-omni-1.2-flash",
    cameraStack: ["fpv-drone", "crane-up"],
    cameraIntensity: 0.92,
    lensId: "imax-70mm",
    motionId: "slowmo-turn",
    vfxId: "none",
    soulId: "soul-elara",
    aspectRatio: "16:9",
    durationSec: 180
  });

  const demo3 = compileDirectorPrompt({
    prompt: "Extreme macro close-up of luxury rose-gold skeleton tourbillon wristwatch gears spinning in zero gravity amidst golden light sparks",
    modelId: "ltx-2.5-audio-cheap",
    cameraStack: ["bullet-time", "crash-zoom"],
    cameraIntensity: 0.95,
    lensId: "laowa-probe",
    motionId: "product-float",
    vfxId: "liquid-gold",
    soulId: "soul-aurum",
    aspectRatio: "16:9",
    durationSec: 300
  });

  state.generations = [
    {
      id: "clip-demo-1",
      createdAt: new Date(Date.now() - 360000).toISOString(),
      prompt: "Cyberpunk rain-slicked alley in Neo-Tokyo at night, neon reflections rippling in wet asphalt puddles as detective Kaelen inspects a glowing holographic clue",
      generationMode: "text-to-video",
      compiledPrompt: demo1.compiledPrompt,
      modelId: demo1.model.id,
      modelName: demo1.model.name,
      tier: demo1.model.tier,
      costUsd: 0,
      cameraStack: demo1.selectedCameras.map((c) => ({ id: c.id, name: c.name, vec: c.vec })),
      cameraIntensity: 0.88,
      lens: demo1.lens,
      motion: demo1.motion,
      vfx: demo1.vfx,
      soul: demo1.soul,
      dialogueText: "The signal originates beneath Sector Nine.",
      durationSec: DEMO_SEC,
      aspectRatio: "2.39:1",
      status: "completed",
      providerUsed: "Local animatic preview (not AI video)",
      isPreview: true
    },
    {
      id: "clip-demo-2",
      createdAt: new Date(Date.now() - 180000).toISOString(),
      prompt: "Floating solarpunk glass botanical conservatory above golden clouds at sunrise, wind turbines spinning gently in warm volumetric god rays",
      generationMode: "text-to-video",
      compiledPrompt: demo2.compiledPrompt,
      modelId: demo2.model.id,
      modelName: demo2.model.name,
      tier: demo2.model.tier,
      costUsd: 0,
      cameraStack: demo2.selectedCameras.map((c) => ({ id: c.id, name: c.name, vec: c.vec })),
      cameraIntensity: 0.92,
      lens: demo2.lens,
      motion: demo2.motion,
      vfx: demo2.vfx,
      soul: demo2.soul,
      dialogueText: "",
      durationSec: DEMO_SEC,
      aspectRatio: "16:9",
      status: "completed",
      providerUsed: "Local animatic preview (not AI video)",
      isPreview: true
    },
    {
      id: "clip-demo-3",
      createdAt: new Date(Date.now() - 60000).toISOString(),
      prompt: "Extreme macro close-up of luxury rose-gold skeleton tourbillon wristwatch gears spinning in zero gravity amidst golden light sparks",
      generationMode: "image-to-video",
      compiledPrompt: demo3.compiledPrompt,
      modelId: demo3.model.id,
      modelName: demo3.model.name,
      tier: demo3.model.tier,
      costUsd: 0,
      cameraStack: demo3.selectedCameras.map((c) => ({ id: c.id, name: c.name, vec: c.vec })),
      cameraIntensity: 0.95,
      lens: demo3.lens,
      motion: demo3.motion,
      vfx: demo3.vfx,
      soul: demo3.soul,
      dialogueText: "",
      durationSec: DEMO_SEC,
      aspectRatio: "16:9",
      status: "completed",
      providerUsed: "Local animatic preview (not AI video)",
      isPreview: true
    }
  ];

  state.timeline = [
    {
      timelineId: "tl-demo-1",
      clipId: "clip-demo-1",
      prompt: state.generations[0].prompt,
      modelName: state.generations[0].modelName,
      durationSec: DEMO_SEC,
      transition: "cut"
    },
    {
      timelineId: "tl-demo-2",
      clipId: "clip-demo-2",
      prompt: state.generations[1].prompt,
      modelName: state.generations[1].modelName,
      durationSec: DEMO_SEC,
      transition: "whip-stitch"
    },
    {
      timelineId: "tl-demo-3",
      clipId: "clip-demo-3",
      prompt: state.generations[2].prompt,
      modelName: state.generations[2].modelName,
      durationSec: DEMO_SEC,
      transition: "cross-dissolve"
    }
  ];

  saveState(state);
  return state;
}

const hydrations = new Map(); // one per library
/** Renders a local preview for any library clip whose video file is missing (demo clips on first run). */
function hydrateMissingClips() {
  const key = rendersDir();
  if (!hydrations.has(key)) hydrations.set(key, renderMissingClips().finally(() => hydrations.delete(key)));
  return hydrations.get(key);
}

async function renderMissingClips() {
  if (!getFfmpegBinary()) return;
  for (const { id } of loadState().generations) {
    const clip = loadState().generations.find((g) => g.id === id);
    if (!clip || fs.existsSync(path.join(rendersDir(), `${id}.mp4`))) continue;
    const args = {
      prompt: clip.prompt,
      modelId: clip.modelId,
      cameraStack: (clip.cameraStack || []).map((c) => c.id),
      cameraIntensity: clip.cameraIntensity,
      lensId: clip.lens?.id,
      vfxId: clip.vfx?.id,
      soulId: clip.soul?.id,
      lutId: clip.lut?.id,
      aspectRatio: clip.aspectRatio,
      durationSec: clip.durationSec || 8
    };
    try {
      const { frameUrl, videoUrl, mp4Url, providerUsed, isPreview } = await renderAnimaticPreview(id, compileDirectorPrompt(args), args);
      updateState((fresh) => {
        const target = fresh.generations.find((g) => g.id === id);
        if (target) Object.assign(target, { frameUrl, videoUrl, mp4Url, providerUsed, isPreview, costUsd: 0 });
      });
    } catch (err) {
      console.error(`Could not render preview for ${id}: ${err.message}`);
    }
  }
}

/** Blocks other websites (and DNS-rebinding pages) from driving this server through the browser. */
function rejectForeignRequest(req) {
  const host = req.headers.host || "";
  if (IS_LOCAL_ONLY && !LOOPBACK.test(hostnameOf(host))) return "Unknown host";
  const { origin } = req.headers;
  if (origin) {
    try {
      if (new URL(origin).host !== host) return "Cross-origin requests are not allowed";
    } catch (_) {
      return "Cross-origin requests are not allowed";
    }
  }
  return null;
}

/** Resolves a /renders/... URL to its file, or null. */
function renderFile(url) {
  const name = path.basename(String(url || "").split("?")[0]);
  const file = path.join(rendersDir(), name);
  return name && fs.existsSync(file) ? file : null;
}

function stripeRequest(method, apiPath, form = "") {
  return new Promise((resolve, reject) => {
    const r = https.request(
      `https://api.stripe.com/v1/${apiPath}`,
      {
        method,
        timeout: 20000,
        headers: {
          Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(form)
        }
      },
      (sr) => {
        let d = "";
        sr.on("data", (c) => (d += c));
        sr.on("end", () => {
          try {
            resolve({ status: sr.statusCode, json: JSON.parse(d || "{}") });
          } catch (_) {
            reject(new Error(`Stripe returned HTTP ${sr.statusCode}`));
          }
        });
      }
    );
    r.on("timeout", () => r.destroy(new Error("Stripe timed out")));
    r.on("error", reject);
    r.end(form);
  });
}

const server = http.createServer(handleRequest);

async function handleRequest(req, res) {
  try {
    const refusal = rejectForeignRequest(req);
    if (refusal) return sendJson(res, 403, { error: refusal });
    const parsedUrl = new URL(req.url, "http://localhost");
    const pathname = parsedUrl.pathname;

    if (!ACCOUNTS && pathname === "/api/auth/me") return sendJson(res, 200, { accounts: false });
    if (ACCOUNTS) {
      if (pathname === "/api/billing/webhook" && req.method === "POST") return await handleStripeWebhook(req, res);
      if (pathname.startsWith("/api/auth/")) return await handleAuth(req, res, pathname);
      // Older single-user renders must not be reachable through any spelling of a public path
      const asFile = path.join(PUBLIC_DIR, decodeURIComponent(pathname)).toLowerCase();
      const isPrivate = asFile.startsWith(path.join(PUBLIC_DIR, "renders").toLowerCase()) || pathname.startsWith("/api/");
      if (isPrivate && !currentUser()) {
        const user = accounts.authenticate(req);
        if (!user) return sendJson(res, 401, { error: "Please sign in." });
        return await runAs(user, () => {
          ensureInitialDemoClips();
          hydrateMissingClips().catch((err) => console.error("Preview rendering stopped:", err.message));
          return handleRequest(req, res);
        });
      }
    }

    // Slow renders can run in the background: "Prefer: respond-async" returns a job to poll
    if (req.method === "POST" && SLOW_ROUTES.has(pathname) && req.headers.prefer === "respond-async") {
      const body = await readJsonBody(req);
      const id = jobs.start(() => runCaptured({ method: "POST", url: req.url, headers: { host: req.headers.host }, socket: req.socket, parsedBody: body }));
      return id ? sendJson(res, 202, { jobId: id }) : sendJson(res, 429, { error: "Too many renders waiting. Let some finish first." });
    }
    if (pathname.startsWith("/api/jobs/") && req.method === "GET") {
      const job = jobs.get(pathname.slice("/api/jobs/".length));
      return job ? sendJson(res, 200, job) : sendJson(res, 404, { error: "That render is no longer tracked. Reload to see your scenes." });
    }

    // 1. Studio Full Catalog & State
    if (pathname === "/api/catalog" && req.method === "GET") {
      const state = ensureInitialDemoClips();
      const alignmentReport = autoAlignScenesToScript(state);
      saveState(state);
      hydrateMissingClips().catch((err) => console.error("Preview rendering stopped:", err.message));
      return sendJson(res, 200, {
        models: [...VIDEO_MODELS, ...(state.customModels || [])],
        cameraPresets: CAMERA_PRESETS,
        lensOptics: LENS_OPTICS,
        motionPresets: MOTION_PRESETS,
        vfxPresets: VFX_PRESETS,
        physicsGuardrails: PHYSICS_GUARDRAILS,
        colorGradingLuts: COLOR_GRADING_LUTS,
        audioSoundscapes: AUDIO_SOUNDSCAPES,
        soulIds: state.soulIds,
        generations: state.generations,
        timeline: state.timeline,
        originalStory: state.originalStory,
        alignmentReport,
        movies: state.movies || [],
        mcpTools: MCP_TOOLS,
        paidKeysOnServer: ["GEMINI_API_KEY", "OPENAI_API_KEY", "RUNWAY_API_KEY", "FAL_KEY", "REPLICATE_API_TOKEN"].some((k) => serverEnv()[k]),
        connectedMcpServers: state.connectedMcpServers || [],
        mcpServerConfigPath: currentUser() ? null : path.join(__dirname, "mcp-server.js")
      });
    }

    // 2. Real AI Generation Endpoint (Supports 5s up to 300s / 5 Minutes MP4 + Always Auto-Aligned to Script)
    if (pathname === "/api/generate" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (!body.prompt || !body.prompt.trim()) {
        return sendJson(res, 400, { error: "Please provide a scene prompt." });
      }

      // The gallery makes standalone scenes: no story alignment, and nothing is added to the movie
      if (body.standalone) {
        const newClip = await renderClip({ ...body, durationSec: clampDuration(body.durationSec, 8) });
        const { state } = updateState((fresh) => fresh.generations.unshift(newClip));
        return sendJson(res, 200, { clip: newClip, generations: state.generations });
      }

      const args = alignIncomingSceneToScript({ ...body, durationSec: clampDuration(body.durationSec, 10) }, loadState());
      const newClip = { ...(await renderClip(args)), motionTrajectory: body.motionTrajectory || [] };
      const { state, result: alignmentReport } = updateState((fresh) => {
        fresh.generations.unshift(newClip);
        // Adds the scene to the movie sequence in script order
        return autoAlignScenesToScript(fresh, args.originalStory, { includeClipId: newClip.id });
      });

      return sendJson(res, 200, {
        clip: newClip,
        generations: state.generations,
        timeline: state.timeline,
        alignmentReport
      });
    }

    // Preview a line of dialogue in the chosen voice
    if (pathname === "/api/speak" && req.method === "POST") {
      const body = await readJsonBody(req);
      const wav = path.join(rendersDir(), `speak-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.wav`);
      try {
        await speak({ text: body.text, voice: body.voiceId, soulId: body.soulId, file: wav, apiKeys: body.apiKeys });
        const audio = fs.readFileSync(wav);
        res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": audio.length, "Cache-Control": "no-store" });
        return res.end(audio);
      } catch (err) {
        return sendJson(res, 502, { error: err.message });
      } finally {
        fs.rmSync(wav, { force: true });
      }
    }

    // 2b. Save Recorded Video File (.mp4 or .webm) to Disk
    if (pathname === "/api/save-video" && req.method === "POST") {
      const body = await readJsonBody(req);
      const { clipId, videoBase64, mimeType = "video/mp4" } = body;
      if (!clipId || !videoBase64) {
        return sendJson(res, 400, { error: "Missing clipId or videoBase64" });
      }
      if (!loadState().generations.some((g) => g.id === clipId)) {
        return sendJson(res, 404, { error: "Clip not found" });
      }
      const isMp4 = mimeType.includes("mp4");
      const cleanB64 = videoBase64.replace(/^data:video\/[a-zA-Z0-9+-]+(;codecs=[^;]+)?;base64,/, "");
      const ext = isMp4 ? "mp4" : "webm";
      const filename = `${clipId}.${ext}`;
      const destPath = path.join(rendersDir(), filename);
      fs.writeFileSync(destPath, Buffer.from(cleanB64, "base64"));

      const state = loadState();
      const target = state.generations.find((g) => g.id === clipId);
      if (target) {
        if (isMp4) {
          target.mp4Url = `/renders/${filename}`;
          target.videoUrl = `/renders/${filename}`;
        } else {
          target.webmUrl = `/renders/${filename}`;
          if (!target.mp4Url) target.videoUrl = `/renders/${filename}`;
        }
        saveState(state);
      }

      return sendJson(res, 200, {
        saved: true,
        videoUrl: `/renders/${filename}`,
        mp4Url: target?.mp4Url || `/renders/${clipId}.mp4`,
        diskPath: destPath
      });
    }

    // 2c. Export ComfyUI Open-Weights Workflow JSON
    if (pathname === "/api/comfy-workflow" && req.method === "POST") {
      const body = await readJsonBody(req);
      const compiled = compileDirectorPrompt(body);
      const workflow = buildComfyWorkflowJson(compiled, body);
      return sendJson(res, 200, workflow);
    }

    // 2d. Delete / Discard a Scene That User Does Not Like
    if (pathname.startsWith("/api/generations/") && req.method === "DELETE") {
      const clipId = pathname.replace("/api/generations/", "").trim();
      const state = loadState();
      const clipIdx = state.generations.findIndex((g) => g.id === clipId);
      if (clipIdx === -1) {
        return sendJson(res, 404, { error: `Scene ${clipId} not found` });
      }

      // Remove from generations array
      state.generations.splice(clipIdx, 1);

      // Also remove from timeline sequence if present
      state.timeline = state.timeline.filter((t) => t.clipId !== clipId);

      // Remove the scene's files, including keyframes, crops and earlier takes
      for (const file of fs.readdirSync(rendersDir())) {
        if (file.startsWith(`${clipId}.`) || file.startsWith(`${clipId}-`)) {
          try { fs.unlinkSync(path.join(rendersDir(), file)); } catch (_) {}
        }
      }

      saveState(state);
      return sendJson(res, 200, {
        deleted: true,
        clipId,
        generations: state.generations,
        timeline: state.timeline
      });
    }

    // 2e. Update / Rename Scene Title (Prompt) Endpoint
    if (pathname.startsWith("/api/generations/") && req.method === "PATCH") {
      const clipId = pathname.replace("/api/generations/", "").trim();
      const body = await readJsonBody(req);
      const state = loadState();
      const target = state.generations.find((g) => g.id === clipId);
      if (!target) {
        return sendJson(res, 404, { error: `Scene ${clipId} not found` });
      }
      if (body.prompt && body.prompt.trim()) {
        target.prompt = body.prompt.trim();
      }
      state.timeline.forEach((t) => {
        if (t.clipId === clipId && body.prompt) t.prompt = body.prompt.trim();
      });
      saveState(state);
      return sendJson(res, 200, {
        updated: true,
        clip: target,
        generations: state.generations,
        timeline: state.timeline
      });
    }

    // 3. Soul ID Management
    if (pathname === "/api/soul-id" && req.method === "POST") {
      const body = await readJsonBody(req);
      const state = loadState();
      const newSoul = {
        id: "soul-" + Date.now().toString(36),
        name: (body.name || "Untitled Character").trim(),
        role: (body.role || "Protagonist").trim(),
        seed: Number(body.seed) || Math.floor(1000000 + Math.random() * 9000000),
        consistencyWeight: Number(body.consistencyWeight ?? 0.94),
        avatarColor: body.avatarColor || "#f59e0b",
        appearancePrompt: (body.appearancePrompt || "Consistent character appearance across scenes").trim(),
        voiceProfile: body.voiceProfile || "Cinematic Studio Sync",
        referenceTags: body.referenceTags || ["Face Lock v3", "Outfit Lock", "Seed Lock"]
      };
      if (body.photoDataUrl) {
        if (String(body.photoDataUrl).length > 11 * 1024 * 1024) return sendJson(res, 413, { error: "Use a photo under 8 MB." });
        const file = saveDataUrlImage(body.photoDataUrl, newSoul.id);
        if (!file) return sendJson(res, 400, { error: "Use a PNG, JPEG or WebP photo." });
        newSoul.photoUrl = `/renders/${path.basename(file)}`;
      }
      state.soulIds.unshift(newSoul);
      saveState(state);
      return sendJson(res, 200, { soul: newSoul, soulIds: state.soulIds });
    }

    if (pathname.startsWith("/api/soul-id/") && req.method === "DELETE") {
      const soulId = pathname.replace("/api/soul-id/", "");
      const state = loadState();
      const photo = renderFile(state.soulIds.find((s) => s.id === soulId)?.photoUrl);
      if (photo) fs.rmSync(photo, { force: true });
      state.soulIds = state.soulIds.filter((s) => s.id !== soulId);
      saveState(state);
      return sendJson(res, 200, { soulIds: state.soulIds });
    }

    // 3b. Import / Register Custom Video Model (Higgsfield / Movie Platforms / HuggingFace / Fal)
    if (pathname === "/api/models" && req.method === "POST") {
      const body = await readJsonBody(req);
      const state = loadState();
      if (!Array.isArray(state.customModels)) state.customModels = [];

      const rawName = (body.name || "Custom Cinema Video Model").trim();
      const customId =
        (body.id || rawName.toLowerCase().replace(/[^a-z0-9]+/g, "-")).replace(/^-|-$/g, "") +
        "-" +
        Date.now().toString(36).slice(-4);
      const costNum = Math.max(0, Number(body.costPerClipUsd || 0));

      const newModel = {
        id: customId,
        name: rawName,
        provider: (body.provider || "Custom Movie Platform / HF Router").trim(),
        platformGroup: body.platformGroup || "custom",
        tier: costNum === 0 ? "free" : costNum <= 0.15 ? "cheap" : "pro",
        costPerClipUsd: costNum,
        speedSec: Number(body.speedSec || 12),
        maxResolution: (body.maxResolution || "1920x1080 (1080p Full HD)").trim(),
        maxDurationSec: 300,
        license: body.license || "Custom / Open Router",
        vramRequired: "0GB Cloud Router",
        badges: ["CUSTOM IMPORTED", body.platformGroup === "higgsfield" ? "HIGGSFIELD" : "MOVIE PLATFORM", "5 MIN MP4"],
        capabilities: ["text-to-video", "image-to-video", "camera-control", "soul-id", "long-form-5m"],
        qualityScore: 9.6,
        hfRepo: (body.hfRepo || "Lightricks/LTX-Video").trim(),
        falEndpoint: (!currentUser() || /^https:\/\/(queue\.)?fal\.run\//.test(body.falEndpoint) ? body.falEndpoint || "https://fal.run/fal-ai/wan-t2v" : "https://fal.run/fal-ai/wan-t2v").trim(),
        description: (body.description || `Custom imported model (${rawName}) routed through Dafeild's 24fps H.264 + AAC .MP4 cinema engine.`).trim()
      };

      state.customModels.unshift(newModel);
      saveState(state);
      return sendJson(res, 200, {
        model: newModel,
        models: [...VIDEO_MODELS, ...state.customModels]
      });
    }

    // 4. Storyboard Timeline Sequencer (Always Auto-Aligned to Script)
    if (pathname === "/api/timeline" && req.method === "POST") {
      const body = await readJsonBody(req);
      const state = loadState();
      if (body.action === "clear") {
        state.timeline = [];
        state.timelineManual = false;
        saveState(state);
        return sendJson(res, 200, { timeline: state.timeline });
      }
      if (body.action === "append") {
        const added = state.generations.find((g) => g.id === body.clipId);
        if (!added) return sendJson(res, 404, { error: "Clip not found" });
        state.timeline.push(timelineEntry(added));
        state.timelineManual = true;
        saveState(state);
        return sendJson(res, 200, { timeline: state.timeline });
      }
      if (body.action === "arrange") {
        saveTimelineArrangement(state, body.items);
        saveState(state);
        return sendJson(res, 200, { timeline: state.timeline });
      }
      if (body.action === "remove" && body.timelineId) {
        state.timeline = state.timeline.filter((t) => t.timelineId !== body.timelineId);
        const alignmentReport = autoAlignScenesToScript(state, body.originalStory);
        saveState(state);
        return sendJson(res, 200, { timeline: state.timeline, generations: state.generations, alignmentReport });
      }
      const clip = state.generations.find((g) => g.id === body.clipId);
      if (!clip) return sendJson(res, 404, { error: "Clip not found" });
      const alignmentReport = autoAlignScenesToScript(state, body.originalStory, {
        includeClipId: clip.id
      });
      saveState(state);
      return sendJson(res, 200, { timeline: state.timeline, generations: state.generations, alignmentReport });
    }

    // 4a. Instant Auto-Align All Scenes to Script Endpoint
    if (pathname === "/api/movie/align-script" && req.method === "POST") {
      const body = await readJsonBody(req);
      const state = loadState();
      state.timelineManual = false; // asking to align overrides a manual order
      const alignmentReport = autoAlignScenesToScript(state, body.originalStory);
      saveState(state);
      return sendJson(res, 200, {
        timeline: state.timeline,
        generations: state.generations,
        alignmentReport
      });
    }

    // 4b. Scene Recognition & Story Continuity Auto-Patcher
    if (pathname === "/api/movie/auto-patch" && req.method === "POST") {
      const body = await readJsonBody(req);
      const patchResult = await performSceneRecognitionAndAutoPatch(body);
      return sendJson(res, 200, patchResult);
    }

    // 4c. Stitch Multiple Clips into a Single Full Movie (.MP4)
    if (pathname === "/api/movie/stitch" && req.method === "POST") {
      const body = await readJsonBody(req);
      await hydrateMissingClips(); // the demo scenes may still be rendering
      const stitchResult = await performStitchFullMovie(body);
      return sendJson(res, 200, stitchResult);
    }

    // 4d. 1-Click Script-to-Full-Movie Autonomous Director
    if (pathname === "/api/movie/from-script" && req.method === "POST") {
      const body = await readJsonBody(req);
      const scriptMovieRes = await performScriptToFullMovie(body);
      return sendJson(res, 200, scriptMovieRes);
    }

    // 4e. Surgical Scene Frame-Range Retake (No Full Re-Render Required)
    if (pathname === "/api/movie/surgical-retake" && req.method === "POST") {
      const body = await readJsonBody(req);
      const retakeRes = await performSurgicalSceneRetake(body);
      return sendJson(res, 200, retakeRes);
    }

    // 4f. Real Stripe Checkout (requires STRIPE_SECRET_KEY + STRIPE_PRICE_PRO / STRIPE_PRICE_STUDIO)
    if (pathname === "/api/billing/checkout" && req.method === "POST") {
      const body = await readJsonBody(req);
      const planId = body.planId === "studio" ? "studio" : body.planId === "pro" ? "pro" : "free";
      if (planId === "free") return sendJson(res, 200, { ok: true, plan: "free" });

      const secret = process.env.STRIPE_SECRET_KEY;
      const priceId = planId === "studio" ? process.env.STRIPE_PRICE_STUDIO : process.env.STRIPE_PRICE_PRO;
      if (!secret || !priceId) {
        return sendJson(res, 501, {
          ok: false,
          error: "Payments not configured. Set STRIPE_SECRET_KEY, STRIPE_PRICE_PRO and STRIPE_PRICE_STUDIO."
        });
      }
      const origin = (process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/+$/, "");
      const form = new URLSearchParams({
        mode: "subscription",
        "line_items[0][price]": priceId,
        "line_items[0][quantity]": "1",
        success_url: `${origin}/studio.html?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/studio.html?checkout=cancel`,
        "metadata[planId]": planId,
        "subscription_data[metadata][planId]": planId,
        ...(currentUser() && {
          "metadata[userId]": currentUser().id,
          client_reference_id: currentUser().id,
          customer_email: currentUser().email
        })
      }).toString();

      const stripeRes = await stripeRequest("POST", "checkout/sessions", form);
      if (stripeRes.status >= 300 || !stripeRes.json.url) {
        return sendJson(res, 502, { ok: false, error: stripeRes.json.error?.message || "Stripe error" });
      }
      // The plan is not active yet; the page confirms it below once Stripe redirects back.
      return sendJson(res, 200, { ok: true, checkoutUrl: stripeRes.json.url });
    }

    // 4f-2. Ask Stripe whether a checkout session was really paid
    if (pathname === "/api/billing/session" && req.method === "GET") {
      const id = parsedUrl.searchParams.get("id") || "";
      if (!/^cs_\w+$/.test(id)) return sendJson(res, 400, { ok: false, error: "Invalid checkout session" });
      if (!process.env.STRIPE_SECRET_KEY) return sendJson(res, 501, { ok: false, error: "Payments not configured." });
      const session = await stripeRequest("GET", `checkout/sessions/${id}`);
      let paid = session.status === 200 && session.json.status === "complete" && session.json.payment_status !== "unpaid";
      if (paid && currentUser()) {
        // Someone else's checkout id must not upgrade this account, nor an old one revive a cancelled plan
        paid = session.json.metadata?.userId === currentUser().id;
        const fresh = Date.now() / 1000 - session.json.created < 86400;
        if (paid && fresh) accounts.setPlan((u) => u.id === currentUser().id, session.json.metadata.planId || "pro", { stripeSubscriptionId: session.json.subscription });
      }
      return sendJson(res, 200, { ok: paid, plan: paid ? session.json.metadata?.planId || "pro" : "free" });
    }

    // 4g. Real 9:16 vertical crop of a clip
    if (pathname === "/api/export/vertical" && req.method === "POST") {
      const body = await readJsonBody(req);
      const state = loadState();
      const clip = state.generations.find((g) => g.id === body.clipId);
      const srcPath = clip && renderFile(clip.mp4Url);
      if (!srcPath) return sendJson(res, 404, { error: "Clip has no MP4" });
      const outName = `${clip.id}-9x16.mp4`;
      await cropToVerticalMp4({ srcMp4Path: srcPath, destMp4Path: path.join(rendersDir(), outName) });
      return sendJson(res, 200, { ok: true, mp4Url: `/renders/${outName}` });
    }

    // 4h. Real 15s trailer from timeline clips (falls back to latest generations)
    if (pathname === "/api/export/trailer" && req.method === "POST") {
      await hydrateMissingClips();
      const state = loadState();
      const ids = state.timeline.length ? state.timeline.map((t) => t.clipId) : state.generations.slice(0, 5).map((g) => g.id);
      const paths = ids
        .map((id) => state.generations.find((g) => g.id === id))
        .map((g) => g && renderFile(g.mp4Url))
        .filter(Boolean);
      if (!paths.length) return sendJson(res, 400, { error: "Create a scene first; there is nothing to cut a trailer from." });
      const outName = `trailer-${Date.now()}.mp4`;
      const r = await buildTrailerMp4({ clipMp4Paths: paths, destMp4Path: path.join(rendersDir(), outName), totalSec: 15 });
      return sendJson(res, 200, { ok: true, mp4Url: `/renders/${outName}`, clipsUsed: r.clipsUsed });
    }

    // 5. MCP JSON-RPC 2.0 Endpoint (/api/mcp/rpc)
    if (pathname === "/api/mcp/rpc" && req.method === "POST") {
      const rpcReq = await readJsonBody(req);
      const rpcRes = await handleMcpJsonRpc(rpcReq);
      if (!rpcRes) {
        res.writeHead(202);
        return res.end();
      }
      return sendJson(res, 200, rpcRes);
    }

    // 6. Real External MCP Server Probe & Connection
    if (pathname === "/api/mcp/servers" && req.method === "POST") {
      const body = await readJsonBody(req);
      body.endpoint = String(body.endpoint || "").trim();
      if (!body.endpoint) return sendJson(res, 400, { error: "Please provide the server's URL or command." });
      const isHttp = /^https?:\/\//i.test(body.endpoint);
      if (currentUser()) {
        return sendJson(res, 403, { error: "External MCP servers can't be added on a studio with accounts." });
      }
      if (!isHttp && !IS_LOCAL_ONLY) {
        return sendJson(res, 403, { error: "Command-based MCP servers can only be added when the studio runs on this computer only." });
      }

      let probeResult = { verified: false, toolsCount: 0, tools: [], error: null };
      try {
        probeResult = await probeExternalMcpServer({
          name: body.name,
          endpoint: body.endpoint,
          transport: body.transport || "http-rpc"
        });
      } catch (err) {
        probeResult.error = err.message;
      }

      const srv = {
        id: "mcp-" + Date.now().toString(36),
        name: body.name || "External MCP Server",
        transport: isHttp ? "http-rpc" : "stdio",
        endpoint: body.endpoint,
        status: probeResult.verified ? "connected" : "unreachable",
        verified: probeResult.verified,
        toolsCount: probeResult.toolsCount,
        tools: probeResult.tools,
        error: probeResult.error
      };
      const { state } = updateState((fresh) => {
        fresh.connectedMcpServers = [...(fresh.connectedMcpServers || []), srv];
      });
      return sendJson(res, 200, {
        server: srv,
        connectedMcpServers: state.connectedMcpServers
      });
    }

    // 7. Static File Serving (with HTTP 206 Range Support for native HTML5 <video> MP4 playback)
    const decoded = decodeURIComponent(pathname);
    const inRenders = decoded.startsWith("/renders/");
    const root = inRenders ? rendersDir() : PUBLIC_DIR;
    const filePath = path.join(root, inRenders ? decoded.slice("/renders/".length) : decoded === "/" ? "index.html" : decoded);
    if (!filePath.startsWith(root + path.sep)) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const stat = fs.statSync(filePath);
      if (stat.size === 0) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        return res.end("Empty file");
      }
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      const range = req.headers.range;

      if (range && (ext === ".mp4" || ext === ".webm")) {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = parts[0] ? parseInt(parts[0], 10) || 0 : Math.max(0, stat.size - (parseInt(parts[1], 10) || 0));
        const end = parts[0] && parts[1] ? Math.min(stat.size - 1, parseInt(parts[1], 10)) : stat.size - 1;
        if (start > end || start >= stat.size) {
          res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
          return res.end();
        }
        const chunksize = end - start + 1;
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": chunksize,
          "Content-Type": contentType,
          "Cache-Control": "no-store"
        });
        const stream = fs.createReadStream(filePath, { start, end });
        stream.on("error", () => { try { res.end(); } catch (_) {} });
        return stream.pipe(res);
      }

      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": stat.size,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store"
      });
      const stream = fs.createReadStream(filePath);
      stream.on("error", () => { try { res.end(); } catch (_) {} });
      return stream.pipe(res);
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  } catch (err) {
    const status = err.statusCode || (err instanceof URIError ? 400 : 500);
    if (status === 500) console.error(`${req.method} ${req.url}:`, err.message);
    sendJson(res, status, { error: err.message || "Internal server error" });
  }
}

const SLOW_ROUTES = new Set(["/api/generate", "/api/movie/stitch", "/api/movie/surgical-retake", "/api/movie/from-script", "/api/movie/auto-patch", "/api/export/vertical", "/api/export/trailer"]);

/** Runs a request through the normal routes and keeps the JSON answer. */
async function runCaptured(req) {
  const out = { status: 200, body: {} };
  const res = {
    headersSent: false,
    setHeader() {},
    writeHead(status) { out.status = status; },
    end(text) { this.headersSent = true; out.body = JSON.parse(text || "{}"); }
  };
  await handleRequest(req, res);
  return out;
}

async function handleAuth(req, res, pathname) {
  const signedIn = (result) => {
    res.setHeader("Set-Cookie", accounts.sessionCookie(req, result.token));
    return sendJson(res, 200, { user: result.user });
  };
  if (pathname === "/api/auth/me" && req.method === "GET") {
    return sendJson(res, 200, { accounts: true, user: accounts.authenticate(req), signupOpen: process.env.DAFEILD_SIGNUP !== "closed" });
  }
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  if (pathname === "/api/auth/signup") return signedIn(await accounts.signup(await readJsonBody(req)));
  if (pathname === "/api/auth/login") return signedIn(await accounts.login(await readJsonBody(req), req.socket.remoteAddress));
  if (pathname === "/api/auth/logout") {
    accounts.logout(req);
    res.setHeader("Set-Cookie", accounts.sessionCookie(req, ""));
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === "/api/auth/token") {
    const user = accounts.authenticate(req);
    if (!user) return sendJson(res, 401, { error: "Please sign in." });
    return sendJson(res, 200, { token: accounts.createApiToken(user.id) });
  }
  return sendJson(res, 404, { error: "Not found" });
}

/** Keeps plans in step with Stripe: renewals, failed payments and cancellations. */
async function handleStripeWebhook(req, res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > 1024 * 1024) return sendJson(res, 413, { error: "Payload too large" });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !accounts.validStripeSignature(raw, req.headers["stripe-signature"], secret)) {
    return sendJson(res, 400, { error: "Invalid signature" });
  }
  const { type, data } = JSON.parse(raw.toString("utf8"));
  const obj = data?.object || {};
  if (type === "checkout.session.completed" && obj.payment_status !== "unpaid" && obj.metadata?.userId) {
    accounts.setPlan((u) => u.id === obj.metadata.userId, obj.metadata.planId || "pro", { stripeSubscriptionId: obj.subscription });
  } else if (type === "customer.subscription.deleted" || type === "customer.subscription.updated") {
    const active = type.endsWith("updated") && ["active", "trialing"].includes(obj.status);
    const plan = active ? obj.metadata?.planId || "pro" : "free";
    accounts.setPlan((u) => u.stripeSubscriptionId === obj.id, plan);
  }
  return sendJson(res, 200, { received: true });
}

server.on("error", (err) => {
  console.error(err.code === "EADDRINUSE" ? `Port ${PORT} is already in use. Set PORT to another number.` : err.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  if (!ACCOUNTS) ensureInitialDemoClips();
  if (!getFfmpegBinary()) console.error("⚠ FFmpeg not found. Run `npm install`, or set FFMPEG_PATH.");
  if (!ACCOUNTS) hydrateMissingClips().catch((err) => console.error("Preview rendering stopped:", err.message));
  console.log(`\n==================================================================`);
  console.log(`🎬 Dafeild AI Video Studio + Real MP4 Engine running at:`);
  console.log(`   👉 Web Studio:   http://localhost:${PORT}`);
  console.log(`   🔌 MCP JSON-RPC: http://localhost:${PORT}/api/mcp/rpc`);
  console.log(`   💻 MCP Stdio:    node "${path.join(__dirname, "mcp-server.js")}"`);
  console.log(`==================================================================\n`);
});
