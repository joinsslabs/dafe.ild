/**
 * Dafeild Studio — generation engine and provider clients
 *
 * Order: the provider that matches the chosen model and has a key -> free HuggingFace ZeroGPU
 * Spaces -> local animatic preview. The preview is not AI video and is always flagged with
 * isPreview, together with the reason no AI provider produced a clip.
 */

const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const {
  getFfmpegBinary,
  probeMedia,
  processRawDiffusionVideo,
  encodeRealH264Mp4FromFrames,
  encodeAnimaticMp4,
  stitchRealH264MovieMp4
} = require("./ffmpeg-engine");
const voiceEngine = require("./voice-engine");
const { rendersDir, currentUser, serverEnv } = require("./paths");

// Set DAFEILD_OFFLINE=1 to never contact the free cloud services.
const isOffline = () => process.env.DAFEILD_OFFLINE === "1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function rawRequest(urlStr, options = {}, bodyPayload = null, timeoutMs = 45000, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      return reject(new Error(`Invalid URL: ${urlStr}`));
    }

    const lib = parsed.protocol === "https:" ? https : http;
    const reqOpts = {
      method: options.method || "GET",
      headers: {
        "User-Agent": "Dafeild-Studio/2.5",
        ...(options.headers || {})
      },
      timeout: timeoutMs
    };

    const req = lib.request(parsed, reqOpts, (res) => {
      if (
        [301, 302, 303, 307, 308].includes(res.statusCode) &&
        res.headers.location &&
        redirectsLeft > 0
      ) {
        const nextUrl = new URL(res.headers.location, parsed).toString();
        res.resume();
        if (new URL(nextUrl).host !== parsed.host && options.headers) {
          const { Authorization, ...safe } = options.headers; // never forward credentials to another host
          options = { ...options, headers: safe };
        }
        return resolve(rawRequest(nextUrl, options, bodyPayload, timeoutMs, redirectsLeft - 1));
      }

      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          buffer,
          text: () => buffer.toString("utf8"),
          json: () => JSON.parse(buffer.toString("utf8"))
        });
      });
    });

    req.on("timeout", () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms: ${urlStr}`));
    });
    req.on("error", reject);

    if (bodyPayload) {
      if (Buffer.isBuffer(bodyPayload) || typeof bodyPayload === "string") {
        req.write(bodyPayload);
      } else {
        req.write(JSON.stringify(bodyPayload));
      }
    }
    req.end();
  });
}

async function downloadToRenders(urlStr, filename, headers = {}, timeoutMs = 120000) {
  const res = await rawRequest(urlStr, { method: "GET", headers }, null, timeoutMs);
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`HTTP ${res.statusCode} downloading ${urlStr}`);
  }
  const destPath = path.join(rendersDir(), filename);
  fs.writeFileSync(destPath, res.buffer);
  return { publicUrl: `/renders/${filename}`, buffer: res.buffer, destPath };
}

/**
 * Calls a REAL live AI LLM (Google Gemini if key provided, or 100% Free Keyless Pollinations OpenAI endpoint)
 */
async function callFreeAiLlm(systemPrompt, userPrompt, geminiKey = null) {
  const activeGeminiKey = geminiKey || process.env.GEMINI_API_KEY;
  if (activeGeminiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(activeGeminiKey)}`;
      const res = await rawRequest(
        url,
        { method: "POST", headers: { "Content-Type": "application/json" } },
        {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }]
        },
        15000
      );
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const data = res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return text.trim();
      }
    } catch (_) {}
  }

  if (isOffline()) throw new Error("Offline mode");

  // Free keyless LLM (text only) via the Pollinations OpenAI-compatible endpoint
  const res = await rawRequest(
    "https://text.pollinations.ai/openai",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" }
    },
    {
      model: "openai",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.4
    },
    18000
  );

  if (res.statusCode >= 200 && res.statusCode < 300) {
    const data = res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (content) return content.trim();
  }
  throw new Error(`Free AI LLM returned HTTP ${res.statusCode}`);
}

const FAL_ENDPOINTS = {
  "higgsfield-dop-1.5": "https://fal.run/fal-ai/wan-t2v",
  "higgsfield-reelmagic-vfx": "https://fal.run/fal-ai/hunyuan-video",
  "higgsfield-speak-act1": "https://fal.run/fal-ai/ltx-video",
  "kling-2.0-master": "https://fal.run/fal-ai/kling-video/v1.6/pro/text-to-video",
  "runway-gen4-turbo": "https://fal.run/fal-ai/runway-gen3/turbo/image-to-video",
  "luma-ray-2-dream-machine": "https://fal.run/fal-ai/luma-dream-machine/ray-2",
  "google-veo-3-pro": "https://fal.run/fal-ai/veo3",
  "kling-2.1-master": "https://fal.run/fal-ai/kling-video/v2.1/master/text-to-video",
  "openai-sora-2-pro": "https://fal.run/fal-ai/sora-2/text-to-video",
  "hailuo-minimax-director": "https://fal.run/fal-ai/minimax/video-01-director",
  "pika-2.2-cinema": "https://fal.run/fal-ai/pika/v2.2/text-to-video",
  "skyreels-v1-human": "https://fal.run/fal-ai/hunyuan-video",
  "step-video-t2v-30b": "https://fal.run/fal-ai/wan-t2v",
  "wan-2.1-free-1.3b": "https://fal.run/fal-ai/wan-t2v",
  "wan-2.2-14b-cheap": "https://fal.run/fal-ai/wan-t2v",
  "ltx-video-2b-free": "https://fal.run/fal-ai/ltx-video",
  "ltx-2.5-audio-cheap": "https://fal.run/fal-ai/ltx-video",
  "hunyuan-video-13b-cheap": "https://fal.run/fal-ai/hunyuan-video",
  "cogvideox-2b-free": "https://fal.run/fal-ai/cogvideox-5b",
  "cogvideox-5b-i2v-cheap": "https://fal.run/fal-ai/cogvideox-5b",
  "seedance-1.0-pro": "https://fal.run/fal-ai/wan-t2v"
};

async function dispatchFalVideo(clipId, compiled, body, falKey) {
  const endpoint =
    compiled.model.falEndpoint ||
    FAL_ENDPOINTS[compiled.model.id] ||
    "https://fal.run/fal-ai/ltx-video";
  const payload = {
    prompt: compiled.compiledPrompt,
    negative_prompt: "blurry, low quality, distorted face, watermark, jittery",
    num_inference_steps: 28,
    guidance_scale: 6.0,
    seed: compiled.soul ? compiled.soul.seed : Math.floor(Math.random() * 9999999),
    aspect_ratio: body.aspectRatio === "9:16" ? "9:16" : "16:9"
  };

  if (body.keyframeDataUrl) payload.image_url = body.keyframeDataUrl; // Fal accepts URLs and data URIs

  const res = await rawRequest(
    endpoint,
    {
      method: "POST",
      headers: {
        Authorization: `Key ${falKey}`,
        "Content-Type": "application/json"
      }
    },
    payload,
    600000 // fal.run is synchronous; high-end models take minutes
  );

  if (res.statusCode >= 200 && res.statusCode < 300) {
    const data = res.json();
    const remoteVideoUrl =
      data?.video?.url ||
      data?.videos?.[0]?.url ||
      data?.output?.video_url;
    if (remoteVideoUrl) {
      const dl = await downloadToRenders(remoteVideoUrl, `${clipId}.mp4`);
      return {
        ok: true,
        videoUrl: dl.publicUrl,
        mp4Url: dl.publicUrl,
        remoteVideoUrl,
        providerUsed: `Fal.ai (${new URL(endpoint).pathname.slice(1)})`,
        mode: "cloud-mp4"
      };
    }
  }
  throw new Error(`Fal.ai API returned HTTP ${res.statusCode}: ${res.text().slice(0, 220)}`);
}

async function dispatchHuggingFace(clipId, compiled, body, hfToken) {
  const repo = compiled.model.hfRepo || "Lightricks/LTX-Video";
  const url = `https://router.huggingface.co/hf-inference/models/${repo}`;

  const res = await rawRequest(
    url,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${hfToken}`,
        "Content-Type": "application/json"
      }
    },
    {
      inputs: compiled.compiledPrompt,
      parameters: {
        seed: compiled.soul ? compiled.soul.seed : 424242
      }
    },
    90000
  );

  if (res.statusCode >= 200 && res.statusCode < 300 && res.buffer.length > 1000) {
    const ctype = (res.headers["content-type"] || "").toLowerCase();
    if (ctype.includes("video") || ctype.includes("mp4") || ctype.includes("octet-stream")) {
      const file = `${clipId}.mp4`;
      fs.writeFileSync(path.join(rendersDir(), file), res.buffer);
      return {
        ok: true,
        videoUrl: `/renders/${file}`,
        mp4Url: `/renders/${file}`,
        providerUsed: `HuggingFace Inference (${repo})`,
        mode: "cloud-mp4"
      };
    }
  }
  throw new Error(`HuggingFace Inference HTTP ${res.statusCode}: ${res.text().slice(0, 200)}`);
}

/** Queues the workflow on a ComfyUI server, waits for it to finish and downloads the video. */
async function dispatchLocalComfyUI(clipId, workflow, comfyUrl, { timeoutMs = 30 * 60000, pollMs = 2000 } = {}) {
  const baseUrl = comfyUrl.replace(/\/+$/, "");
  const res = await rawRequest(
    `${baseUrl}/prompt`,
    { method: "POST", headers: { "Content-Type": "application/json" } },
    { prompt: workflow },
    15000
  );
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`ComfyUI rejected the workflow (HTTP ${res.statusCode}): ${res.text().slice(0, 400)}`);
  }
  const promptId = res.json().prompt_id;
  if (!promptId) throw new Error("ComfyUI did not return a prompt_id");

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    const poll = await rawRequest(`${baseUrl}/history/${promptId}`, {}, null, 15000);
    const job = poll.statusCode === 200 ? poll.json()[promptId] : null;
    if (!job) continue;
    if (job.status?.status_str === "error") {
      const failure = (job.status.messages || []).find((m) => m[0] === "execution_error");
      throw new Error(`ComfyUI job failed: ${failure?.[1]?.exception_message || "see the ComfyUI console"}`);
    }
    const files = Object.values(job.outputs || {}).flatMap((o) => Object.values(o).filter(Array.isArray).flat());
    const video = files.find((f) => f && /\.(mp4|webm|mov|mkv)$/i.test(f.filename || ""));
    if (video) {
      const q = new URLSearchParams({ filename: video.filename, subfolder: video.subfolder || "", type: video.type || "output" });
      const dl = await downloadToRenders(`${baseUrl}/view?${q}`, `${clipId}.mp4`);
      return { ok: true, videoUrl: dl.publicUrl, mp4Url: dl.publicUrl, providerUsed: `ComfyUI (${baseUrl})`, mode: "cloud-mp4" };
    }
    if (job.status?.completed) throw new Error("ComfyUI finished without producing a video file");
  }
  throw new Error("ComfyUI job timed out");
}

/**
 * Dispatches to Google Gemini API (Gemini Omni 1.2 Flash or AI Studio Free Tier)
 * Supports Interactions API v1beta for video/image generation + Real FFmpeg H.264 MP4 encoding.
 */
async function dispatchGoogleGeminiFlow(clipId, compiled, body, geminiKey) {
  const modelName = compiled.model.geminiModel || "gemini-omni-1.2-flash";
  const interactionsUrl = `https://generativelanguage.googleapis.com/v1beta/interactions?key=${encodeURIComponent(geminiKey)}`;

  const res = await rawRequest(
    interactionsUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" }
    },
    {
      model: modelName,
      input: compiled.compiledPrompt
    },
    90000
  );

  if (res.statusCode >= 200 && res.statusCode < 300) {
    const data = res.json();
    const outputs = data?.outputs || [];
    for (const out of outputs) {
      if (out.type === "video" && out.data) {
        const mp4Buf = Buffer.from(out.data, "base64");
        const mp4File = `${clipId}.mp4`;
        fs.writeFileSync(path.join(rendersDir(), mp4File), mp4Buf);
        return {
          ok: true,
          videoUrl: `/renders/${mp4File}`,
          mp4Url: `/renders/${mp4File}`,
          providerUsed: `Google Gemini (${modelName})`,
          mode: "cloud-mp4"
        };
      }
      if (out.type === "image" && out.data) {
        const imgBuf = Buffer.from(out.data, "base64");
        const jpgFile = `${clipId}.jpg`;
        const mp4File = `${clipId}.mp4`;
        const jpgPath = path.join(rendersDir(), jpgFile);
        const mp4Path = path.join(rendersDir(), mp4File);
        fs.writeFileSync(jpgPath, imgBuf);
        await encodeRealH264Mp4FromFrames({
          framePaths: [jpgPath],
          destMp4Path: mp4Path,
          durationSec: Number(body.durationSec || 10),
          lutId: compiled.lut.id,
          aspectRatio: body.aspectRatio || "2.39:1",
        quality: body.renderQuality,
          prompt: body.prompt
        });
        return {
          ok: true,
          frameUrl: `/renders/${jpgFile}`,
          videoUrl: `/renders/${mp4File}`,
          mp4Url: `/renders/${mp4File}`,
          providerUsed: `Google Gemini still image (${modelName})`,
          mode: "still-mp4"
        };
      }
    }
  }
  throw new Error(`Google Gemini API HTTP ${res.statusCode}: ${res.text().slice(0, 180)}`);
}

/**
 * Runs a named endpoint of a HuggingFace Space through Gradio's queue. The queue protocol is used
 * rather than /call because /call hides the reason for a failure (for example an exhausted quota).
 */
async function callGradioSpace(baseUrl, apiName, data, { timeoutMs = 180000, hfToken = "" } = {}) {
  const auth = hfToken ? { Authorization: `Bearer ${hfToken}` } : {};
  const json = { "Content-Type": "application/json", ...auth };
  const cfg = await rawRequest(`${baseUrl}/config`, { headers: auth }, null, 20000);
  if (cfg.statusCode !== 200) throw new Error(`Space is unavailable (HTTP ${cfg.statusCode})`);
  const fn = (cfg.json().dependencies || []).find((d) => d.api_name === apiName);
  if (!fn) throw new Error(`Space no longer offers "${apiName}"`);

  const session = Math.random().toString(36).slice(2, 12);
  const join = await rawRequest(
    `${baseUrl}/gradio_api/queue/join`,
    { method: "POST", headers: json },
    { data, fn_index: fn.id, session_hash: session },
    20000
  );
  if (join.statusCode !== 200) throw new Error(`Space refused the job (HTTP ${join.statusCode}): ${join.text().slice(0, 160)}`);

  return new Promise((resolve, reject) => {
    const url = new URL(`${baseUrl}/gradio_api/queue/data?session_hash=${session}`);
    const req = (url.protocol === "https:" ? https : http).get(url, { headers: { Accept: "text/event-stream", ...auth } });
    const timer = setTimeout(() => done(reject, new Error("Space timed out")), timeoutMs);
    const done = (settle, value) => {
      clearTimeout(timer);
      req.destroy();
      settle(value);
    };
    req.on("error", (err) => done(reject, err));
    req.on("response", (res) => {
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        buf += chunk;
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          let msg;
          try {
            msg = JSON.parse(line.slice(5));
          } catch (_) {
            continue;
          }
          if (msg.msg === "process_completed") {
            if (msg.success) return done(resolve, msg.output.data);
            return done(reject, new Error(msg.output?.error || msg.title || "The Space reported an error"));
          }
          if (msg.msg === "unexpected_error") return done(reject, new Error(msg.message || "The Space reported an error"));
        }
      });
      res.on("end", () => done(reject, new Error("Space closed the connection early")));
    });
  });
}

async function uploadToGradioSpace(baseUrl, filePath, hfToken = "") {
  const boundary = `----dafeild${Date.now().toString(36)}`;
  const name = path.basename(filePath);
  const type = /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg";
  const res = await rawRequest(
    `${baseUrl}/gradio_api/upload`,
    {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        ...(hfToken ? { Authorization: `Bearer ${hfToken}` } : {})
      }
    },
    Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
      fs.readFileSync(filePath),
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ]),
    60000
  );
  if (res.statusCode !== 200) throw new Error(`Keyframe upload failed (HTTP ${res.statusCode})`);
  return { path: res.json()[0], orig_name: name, meta: { _type: "gradio.FileData" } };
}

const space = (name) => `https://${name}.hf.space`;

/** Free ZeroGPU Spaces. `image` is an uploaded keyframe, or null for text-to-video. */
const FREE_SPACES = [
  {
    name: "Wan 2.1 Fast",
    models: ["wan", "higgsfield", "skyreels"],
    needsImage: true,
    baseUrl: space("multimodalart-wan2-1-fast"),
    api: () => "generate_video",
    data: (p) => [p.image, p.prompt, p.h, p.w, p.negative, p.seconds, 1, 4, p.seed, false]
  },
  {
    name: "LTX-Video Distilled",
    models: ["ltx"],
    baseUrl: space("lightricks-ltx-video-distilled"),
    api: (p) => (p.image ? "image_to_video" : "text_to_video"),
    data: (p) => [p.prompt, p.negative, p.image, null, p.h, p.w, p.image ? "image-to-video" : "text-to-video", p.seconds, 9, p.seed, false, 1, true]
  },
  {
    name: "LTX-Video ZeroGPU Optimized",
    models: [],
    baseUrl: space("deeprat-ltx-video-zerogpu-optimized"),
    api: (p) => (p.image ? "image_to_video" : "text_to_video"),
    data: (p) => [p.prompt, p.negative, p.image, null, p.h, p.w, p.image ? "image-to-video" : "text-to-video", p.seconds, 9, p.seed, false, 1, true, false]
  },
  {
    name: "LTX-Video Fast",
    models: [],
    baseUrl: space("upsampler-ltx-video"),
    api: () => "generate_video",
    data: (p) => [p.image, p.prompt, p.seconds, false, p.seed, false, p.h, p.w]
  }
];

async function dispatchFreeCloudGpu(clipId, compiled, body, keyframePath = null, spaces = FREE_SPACES) {
  const hfToken = (body.apiKeys?.hfToken || serverEnv().HF_TOKEN || "").trim();
  const [w, h] = body.aspectRatio === "9:16" ? [512, 896] : body.aspectRatio === "1:1" ? [640, 640] : [896, 512];
  const actors = [compiled.soul, compiled.secondarySoul].filter(Boolean).map((s) => s.appearancePrompt);
  const cameras = compiled.selectedCameras.map((c) => c.name).join(" and ") || "locked-off tripod";
  const params = {
    prompt: [...actors, body.prompt, "natural cinematic motion", `camera: ${cameras}`, `shot on ${compiled.lens.name}`].join(". "),
    negative: "worst quality, static image, blurry, jittery, distorted, watermark, text",
    seconds: Math.min(5, Math.max(2, Number(body.durationSec) || 3)),
    seed: (compiled.soul ? compiled.soul.seed : Math.floor(Math.random() * 999999)) % 999999,
    w,
    h
  };

  const usable = spaces.filter((s) => keyframePath || !s.needsImage);
  const prefers = (s) => s.models.some((m) => compiled.model.id.includes(m));
  const failures = [];
  for (const target of [...usable.filter(prefers), ...usable.filter((s) => !prefers(s))]) {
    try {
      const image = keyframePath ? await uploadToGradioSpace(target.baseUrl, keyframePath, hfToken) : null;
      const p = { ...params, image };
      const out = await callGradioSpace(target.baseUrl, target.api(p), target.data(p), { hfToken });
      const videoUrl = out?.[0]?.video?.url || out?.[0]?.url;
      if (!videoUrl) throw new Error("Space returned no video");
      const dl = await downloadToRenders(videoUrl, `${clipId}.mp4`, hfToken && new URL(videoUrl).host === new URL(target.baseUrl).host ? { Authorization: `Bearer ${hfToken}` } : {});
      return {
        ok: true,
        videoUrl: dl.publicUrl,
        mp4Url: dl.publicUrl,
        seed: params.seed,
        providerUsed: `HuggingFace ZeroGPU — ${target.name} (free)`,
        isFree: true,
        notice: prefers(target) ? null : `Made with ${target.name}: ${compiled.model.name.split("—")[0].trim()} was not available with your current keys.`,
        mode: "cloud-mp4"
      };
    } catch (err) {
      if (/quota|runs limit/i.test(err.message)) {
        // Quota is per account/IP, so the other Spaces would refuse as well.
        throw new Error(
          hfToken
            ? "Your free HuggingFace GPU quota is used up for now. Try again later or add a Fal/Replicate key."
            : "The free GPU quota for anonymous use is exhausted. Add a free HuggingFace token (huggingface.co/settings/tokens) under API Keys."
        );
      }
      failures.push(`${target.name}: ${err.message}`);
    }
  }
  throw new Error(failures.join("; ") || "No free Space is available");
}

/** Local, non-AI storyboard preview. */
async function renderAnimaticPreview(clipId, compiled, body) {
  await encodeAnimaticMp4({
    destMp4Path: path.join(rendersDir(), `${clipId}.mp4`),
    destJpgPath: path.join(rendersDir(), `${clipId}.jpg`),
    durationSec: Number(body.durationSec || 6),
    aspectRatio: body.aspectRatio || "2.39:1",
        quality: body.renderQuality,
    lutId: compiled.lut.id,
    prompt: body.prompt || "",
    cameraStack: compiled.selectedCameras,
    cameraIntensity: Number(body.cameraIntensity ?? 0.85),
    vfxId: compiled.vfx.id,
    hasCharacter: Boolean(compiled.soul && compiled.soul.id !== "soul-aurum"),
    seed: [...`${body.prompt}${clipId}`].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7)
  });
  return {
    ok: true,
    frameUrl: `/renders/${clipId}.jpg`,
    videoUrl: `/renders/${clipId}.mp4`,
    mp4Url: `/renders/${clipId}.mp4`,
    providerUsed: "Local animatic preview (not AI video)",
    mode: "animatic",
    isPreview: true
  };
}

async function dispatchOpenAISora(clipId, compiled, body, openaiKey) {
  const modelName = compiled.model.openaiModel || "sora-2";
  const size = body.aspectRatio === "9:16" ? "720x1280" : "1280x720";
  const res = await rawRequest(
    "https://api.openai.com/v1/videos",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiKey}`,
        "Content-Type": "application/json"
      }
    },
    {
      model: modelName,
      prompt: compiled.compiledPrompt,
      size,
      seconds: String([4, 8, 12].find((s) => s >= Number(body.durationSec || 8)) || 12) // the API only accepts 4, 8 or 12
    },
    60000
  );
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`OpenAI Sora API HTTP ${res.statusCode}: ${res.text().slice(0, 200)}`);
  }
  const job = res.json();
  const jobId = job.id;
  if (!jobId) throw new Error("OpenAI Sora did not return a video job id");

  for (let i = 0; i < 200; i++) {
    await sleep(3000);
    const poll = await rawRequest(
      `https://api.openai.com/v1/videos/${jobId}`,
      { method: "GET", headers: { Authorization: `Bearer ${openaiKey}` } },
      null,
      15000
    );
    if (poll.statusCode >= 200 && poll.statusCode < 300) {
      const pData = poll.json();
      if (pData.status === "completed") {
        const dl = await downloadToRenders(
          `https://api.openai.com/v1/videos/${jobId}/content`,
          `${clipId}.mp4`,
          { Authorization: `Bearer ${openaiKey}` }
        );
        return {
          ok: true,
          videoUrl: dl.publicUrl,
          mp4Url: dl.publicUrl,
          providerUsed: `OpenAI Sora (${modelName})`,
          mode: "cloud-mp4"
        };
      }
      if (pData.status === "failed") {
        throw new Error(pData.error?.message || "OpenAI Sora job failed");
      }
    }
  }
  throw new Error("OpenAI Sora polling timed out");
}

async function dispatchRunwayApi(clipId, compiled, body, runwayKey) {
  const modelName = compiled.model.runwayModel || "gen4_turbo";
  const res = await rawRequest(
    "https://api.dev.runwayml.com/v1/text_to_video",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${runwayKey}`,
        "X-Runway-Version": "2024-11-06",
        "Content-Type": "application/json"
      }
    },
    {
      model: modelName,
      promptText: compiled.compiledPrompt.slice(0, 1000),
      ratio: body.aspectRatio === "9:16" ? "720:1280" : "1280:720",
      duration: Number(body.durationSec || 5) > 5 ? 10 : 5
    },
    45000
  );
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`Runway API HTTP ${res.statusCode}: ${res.text().slice(0, 200)}`);
  }
  const taskId = res.json().id;
  if (!taskId) throw new Error("Runway API did not return a task id");

  for (let i = 0; i < 200; i++) {
    await sleep(3000);
    const poll = await rawRequest(
      `https://api.dev.runwayml.com/v1/tasks/${taskId}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${runwayKey}`, "X-Runway-Version": "2024-11-06" }
      },
      null,
      15000
    );
    if (poll.statusCode >= 200 && poll.statusCode < 300) {
      const pData = poll.json();
      if (pData.status === "SUCCEEDED" && pData.output?.[0]) {
        const dl = await downloadToRenders(pData.output[0], `${clipId}.mp4`);
        return {
          ok: true,
          videoUrl: dl.publicUrl,
          mp4Url: dl.publicUrl,
          remoteVideoUrl: pData.output[0],
          providerUsed: `RunwayML (${modelName})`,
          mode: "cloud-mp4"
        };
      }
      if (pData.status === "FAILED") {
        throw new Error(pData.failure || "Runway task failed");
      }
    }
  }
  throw new Error("Runway polling timed out");
}

async function dispatchReplicateVideo(clipId, compiled, body, replicateKey) {
  const res = await rawRequest(
    "https://api.replicate.com/v1/models/wavespeedai/wan-2.1-t2v-720p/predictions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${replicateKey}`,
        "Content-Type": "application/json",
        Prefer: "wait=60"
      }
    },
    {
      input: {
        prompt: compiled.compiledPrompt,
        aspect_ratio: body.aspectRatio === "9:16" ? "9:16" : "16:9"
      }
    },
    65000
  );
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`Replicate API HTTP ${res.statusCode}: ${res.text().slice(0, 200)}`);
  }
  const pred = res.json();
  const vidUrl = Array.isArray(pred.output) ? pred.output[0] : pred.output;
  if (typeof vidUrl === "string" && vidUrl.startsWith("http")) {
    const dl = await downloadToRenders(vidUrl, `${clipId}.mp4`);
    return {
      ok: true,
      videoUrl: dl.publicUrl,
      mp4Url: dl.publicUrl,
      remoteVideoUrl: vidUrl,
      providerUsed: "Replicate (Wan 2.1 720p)",
      mode: "cloud-mp4"
    };
  }
  throw new Error("Replicate prediction did not complete with a video URL");
}

function saveDataUrlImage(dataUrl, basename) {
  const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/s.exec(dataUrl || "");
  if (!m) return null;
  const file = path.join(rendersDir(), `${basename}.${m[1] === "jpeg" ? "jpg" : m[1]}`);
  fs.writeFileSync(file, Buffer.from(m[2], "base64"));
  return file;
}

/** Tries each provider the user has configured, best match for the chosen model first. */
/** A character saved with a photo starts its scenes from that photo, unless a start image was chosen. */
function withCharacterPhoto(args, souls = []) {
  const soul = souls.find((s) => s.id === args.soulId);
  if (!soul?.photoUrl || args.keyframeDataUrl) return args;
  const file = path.join(rendersDir(), path.basename(soul.photoUrl));
  if (!fs.existsSync(file)) return args;
  const type = path.extname(file).slice(1).replace("jpg", "jpeg");
  return { ...args, keyframeDataUrl: `data:image/${type};base64,${fs.readFileSync(file).toString("base64")}` };
}

async function generateWithProviders(clipId, compiled, body, buildComfyWorkflowJson, keyframes, logs) {
  const keys = body.apiKeys || {};
  const { model } = compiled;
  const env = serverEnv();
  const gemini = keys.geminiKey || env.GEMINI_API_KEY;
  const openai = keys.openaiKey || env.OPENAI_API_KEY;
  const runway = keys.runwayKey || env.RUNWAY_API_KEY;
  const comfy = currentUser() ? env.COMFYUI_URL : keys.comfyUrl || env.COMFYUI_URL;
  const fal = keys.falKey || env.FAL_KEY;
  const replicate = keys.replicateKey || env.REPLICATE_API_TOKEN;
  const hf = keys.hfToken || env.HF_TOKEN;

  const attempts = [
    ["Google Gemini", gemini && (model.id.startsWith("google-gemini") || model.geminiModel), () => dispatchGoogleGeminiFlow(clipId, compiled, body, gemini)],
    ["OpenAI Sora", openai && (model.id.includes("sora") || model.openaiModel), () => dispatchOpenAISora(clipId, compiled, body, openai)],
    ["Runway", runway && (model.id.includes("runway") || model.runwayModel), () => dispatchRunwayApi(clipId, compiled, body, runway)],
    ["ComfyUI", /^https?:/.test(comfy || ""), () => dispatchLocalComfyUI(clipId, buildComfyWorkflowJson(compiled, body), comfy)],
    ["Fal.ai", fal, () => dispatchFalVideo(clipId, compiled, body, fal)],
    ["Replicate", replicate, () => dispatchReplicateVideo(clipId, compiled, body, replicate)],
    ["HuggingFace Inference", hf && !keyframes.length, () => dispatchHuggingFace(clipId, compiled, body, hf)],
    ["Free cloud GPU", !isOffline(), () => dispatchFreeCloudGpu(clipId, compiled, body, keyframes[0])]
  ];
  for (const [name, enabled, run] of attempts) {
    if (!enabled) continue;
    try {
      return await run();
    } catch (err) {
      logs.push(`${name}: ${err.message}`);
    }
  }
  return null;
}

/**
 * Generates a clip and returns what was really produced: actual duration, which engine made it,
 * and (for previews and stills) a notice explaining why it is not AI video.
 */
async function executeRealGeneration(clipId, compiled, body, buildComfyWorkflowJson) {
  if (!getFfmpegBinary()) throw new Error("FFmpeg is not available. Run `npm install`, or set FFMPEG_PATH.");
  const logs = [];
  const keyframes = [
    saveDataUrlImage(body.keyframeDataUrl, `${clipId}-keyframe`),
    saveDataUrlImage(body.endFrameDataUrl, `${clipId}-endframe`)
  ].filter(Boolean);
  const mp4 = path.join(rendersDir(), `${clipId}.mp4`);
  const jpg = path.join(rendersDir(), `${clipId}.jpg`);

  let result = await generateWithProviders(clipId, compiled, body, buildComfyWorkflowJson, keyframes, logs);
  if (result && result.mode === "cloud-mp4") {
    const raw = path.join(rendersDir(), `${clipId}-raw.mp4`);
    fs.renameSync(mp4, raw);
    try {
      await processRawDiffusionVideo({
        rawMp4Path: raw,
        destMp4Path: mp4,
        destJpgPath: jpg,
        lutId: compiled.lut.id,
        aspectRatio: body.aspectRatio || "2.39:1",
        quality: body.renderQuality,
        prompt: body.prompt
      });
      result.frameUrl = `/renders/${clipId}.jpg`;
    } catch (err) {
      logs.push(`${result.providerUsed} returned an unusable video: ${err.message}`);
      fs.rmSync(raw, { force: true });
      result = null;
    }
  }

  const why = () => (logs.length ? logs[logs.length - 1] : "No AI video provider is configured.");
  if (!result && keyframes.length) {
    await encodeRealH264Mp4FromFrames({
      framePaths: keyframes,
      destMp4Path: mp4,
      durationSec: Number(body.durationSec || 8),
      lutId: compiled.lut.id,
      aspectRatio: body.aspectRatio || "2.39:1",
        quality: body.renderQuality,
      prompt: body.prompt
    });
    result = {
      ok: true,
      frameUrl: `/renders/${path.basename(keyframes[0])}`,
      videoUrl: `/renders/${clipId}.mp4`,
      mp4Url: `/renders/${clipId}.mp4`,
      providerUsed: "Your keyframe held as video (not AI video)",
      mode: "still-mp4",
      isPreview: true
    };
  }
  if (!result) result = await renderAnimaticPreview(clipId, compiled, body);
  if (result.isPreview) result.notice = `This is a preview, not AI video. ${why()}`;

  // Providers with native audio already voice the line from the prompt
  let speech = null;
  const line = String(body.dialogueText || "").trim();
  if (line && !/Sora|Veo/i.test(result.providerUsed)) {
    const wav = path.join(rendersDir(), `${clipId}-voice.wav`);
    try {
      const engine = await voiceEngine.speak({ text: line, voice: body.voiceId, soulId: body.soulId, file: wav, apiKeys: body.apiKeys });
      speech = { engine, ...(await voiceEngine.addVoiceTrack({ videoPath: mp4, voicePath: wav, volume: body.voiceVolume })) };
      if (speech.cut) result.notice = [result.notice, "The line is longer than the clip, so it was cut off."].filter(Boolean).join(" ");
    } catch (err) {
      logs.push(`Voice: ${err.message}`);
      result.notice = [result.notice, `The dialogue was not spoken. ${err.message}`].filter(Boolean).join(" ");
    } finally {
      fs.rmSync(wav, { force: true });
    }
  }

  // Only Fal and the free cloud GPU accept a start image; say so rather than ignore it silently
  if (keyframes.length && !result.isPreview && result.mode !== "still-mp4" && !/^(Fal|HuggingFace ZeroGPU)/.test(result.providerUsed)) {
    result.notice = [result.notice, `${result.providerUsed} did not use your photo.`].filter(Boolean).join(" ");
  }

  const { durationSec } = await probeMedia(mp4);
  return {
    speech,
    ...result,
    isPreview: Boolean(result.isPreview),
    costUsd: result.isPreview || result.isFree || result.mode === "still-mp4" ? 0 : compiled.model.costPerClipUsd,
    durationSec: Math.round(durationSec * 10) / 10,
    logs
  };
}

async function probeExternalMcpServer({ name, endpoint }) {
  if (endpoint.startsWith("http://") || endpoint.startsWith("https://")) {
    const mcpHeaders = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const initRes = await rawRequest(
      endpoint,
      {
        method: "POST",
        headers: mcpHeaders
      },
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          clientInfo: { name: "dafeild-mcp-client", version: "2.5.0" },
          capabilities: {}
        }
      },
      10000
    );
    if (initRes.headers["mcp-session-id"]) mcpHeaders["Mcp-Session-Id"] = initRes.headers["mcp-session-id"];

    const toolsRes = await rawRequest(
      endpoint,
      {
        method: "POST",
        headers: mcpHeaders
      },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {}
      },
      10000
    );

    const parseReply = (res) => {
      // Streamable HTTP servers may answer as an SSE event
      const text = res.text();
      const event = /^data:\s*(\{.*\})\s*$/m.exec(text);
      try {
        return JSON.parse(event ? event[1] : text);
      } catch (_) {
        throw new Error(`Not an MCP server (HTTP ${res.statusCode})`);
      }
    };
    const tools = parseReply(toolsRes)?.result?.tools;
    if (!Array.isArray(tools)) throw new Error("Server did not answer tools/list");
    const serverInfo = parseReply(initRes)?.result?.serverInfo || {};

    return {
      verified: true,
      serverInfo,
      toolsCount: tools.length,
      tools: tools.map((t) => ({ name: t.name, description: t.description }))
    };
  }

  return new Promise((resolve, reject) => {
    const parts = endpoint.match(/(?:[^\s"]+|"[^"]*")+/g) || [endpoint];
    const cmd = parts[0].replace(/^"|"$/g, "");
    const args = parts.slice(1).map((a) => a.replace(/^"|"$/g, ""));

    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdoutBuf = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Stdio MCP server timed out waiting for tools/list"));
    }, 8000);

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split("\n").filter(Boolean);
      for (const line of lines) {
        try {
          const msg = JSON.parse(line);
          if (msg.id === 2 && msg.result && msg.result.tools) {
            clearTimeout(timer);
            child.kill();
            return resolve({
              verified: true,
              toolsCount: msg.result.tools.length,
              tools: msg.result.tools.map((t) => ({ name: t.name, description: t.description }))
            });
          }
        } catch (_) {}
      }
    });

    child.stdin.on("error", () => {}); // the process may exit before reading
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`MCP server exited (code ${code}) before listing its tools`));
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {} }
      }) + "\n"
    );
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {}
      }) + "\n"
    );
  });
}

/**
 * Recognizes the semantic visual profile of a clip (environment, lighting, subject, mood)
 */
function recognizeSceneProfile(clip) {
  const text = `${clip.prompt || ""} ${clip.compiledPrompt || ""}`.toLowerCase();
  let setting = "Cinematic Exterior";
  let lighting = "Natural Dramatic";
  let mood = "Suspenseful";

  if (text.includes("cyberpunk") || text.includes("neo-tokyo") || text.includes("neon") || text.includes("alley")) {
    setting = "Neo-Tokyo Cyberpunk Urban Alley";
    lighting = "Rain-Slicked Neon Reflections (Night)";
    mood = "Cyber-Noir Mystery";
  } else if (text.includes("solarpunk") || text.includes("biodome") || text.includes("conservatory") || text.includes("clouds")) {
    setting = "Floating Solarpunk Sky Conservatory";
    lighting = "Golden Hour Volumetric God Rays";
    mood = "Utopian Wonder";
  } else if (text.includes("watch") || text.includes("tourbillon") || text.includes("gears") || text.includes("macro")) {
    setting = "Zero-Gravity Macro Horology Vault";
    lighting = "Specular Rose-Gold Studio Rim Light";
    mood = "Precision Luxury";
  } else if (text.includes("desert") || text.includes("salt") || text.includes("chase") || text.includes("rover")) {
    setting = "Twilight Salt Flats Expanse";
    lighting = "Dusk Ember & Heat Haze";
    mood = "High-Octane Action";
  }

  return {
    clipId: clip.id,
    setting,
    lighting,
    mood,
    character: clip.soul ? clip.soul.name : "Unbound Subject",
    soulId: clip.soul ? clip.soul.id : null,
    lens: clip.lens ? clip.lens.name : "Cooke Anamorphic 40mm",
    lensId: clip.lens ? clip.lens.id : "cooke-anamorphic",
    aspectRatio: clip.aspectRatio || "2.39:1",
    durationSec: clip.durationSec || 60
  };
}

/**
 * Real AI LLM Scene Continuity Bridge Generator
 */
async function generateAiBridgePrompt(prevClip, nextClip, prevProfile, nextProfile, originalStory = "") {
  try {
    const sys =
      "You are Dafeild AI Continuity Director. Write a single 1-sentence photorealistic text-to-video bridge shot prompt (max 38 words) that visually transitions from Shot A to Shot B while maintaining character identity, lighting progression, and the user's story.";
    const usr = `Story context: ${originalStory || "Seamless cinema feature"}\nShot A (${prevProfile.setting}, ${prevProfile.lighting}, Character: ${prevProfile.character}): ${prevClip.prompt}\nShot B (${nextProfile.setting}, ${nextProfile.lighting}, Character: ${nextProfile.character}): ${nextClip.prompt}\nOutput ONLY the 1-sentence bridge shot visual prompt:`;
    const aiText = await callFreeAiLlm(sys, usr);
    if (aiText && aiText.length > 15) {
      return aiText.replace(/^["']|["']$/g, "");
    }
  } catch (_) {}

  return `[AI CONTINUITY BRIDGE] ${
    prevProfile.character !== "Unbound Subject" ? prevProfile.character : nextProfile.character
  } moves from ${prevProfile.setting} (${prevProfile.lighting}) toward ${nextProfile.setting} (${nextProfile.lighting})${
    originalStory ? ` — advancing story: "${originalStory.slice(0, 90)}"` : ""
  }, smooth camera transition bridging visual atmosphere and character lock`;
}

/**
 * Stitches clips into one H.264 + AAC movie. Each entry is { clip, trimIn, trimOut, transition }.
 */
async function stitchClipsIntoMovieMp4(movieId, entries) {
  const clips = entries.map((e) => ({ ...e, path: path.join(rendersDir(), `${e.clip.id}.mp4`) }));
  const missing = clips.filter((c) => !fs.existsSync(c.path));
  if (missing.length) {
    throw new Error(`These scenes have no rendered video yet: ${missing.map((c) => c.clip.id).join(", ")}`);
  }
  const filename = `${movieId}.mp4`;
  const res = await stitchRealH264MovieMp4({ clips, destMp4Path: path.join(rendersDir(), filename) });
  return {
    movieId,
    mp4Url: `/renders/${filename}`,
    totalDurationSec: Math.round(res.totalDurationSec * 10) / 10,
    clipsCount: clips.length
  };
}

module.exports = {
  withCharacterPhoto,
  saveDataUrlImage,
  callFreeAiLlm,
  callGradioSpace,
  dispatchFreeCloudGpu,
  dispatchLocalComfyUI,
  executeRealGeneration,
  renderAnimaticPreview,
  probeExternalMcpServer,
  recognizeSceneProfile,
  generateAiBridgePrompt,
  stitchClipsIntoMovieMp4
};
