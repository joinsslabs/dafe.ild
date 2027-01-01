#!/usr/bin/env node
/**
 * Dafeild Studio — Model Context Protocol (MCP) Server
 * Supports both:
 *   1. Standard MCP over stdio (`node mcp-server.js`) for Antigravity, Claude Desktop, Cursor, etc.
 *   2. Direct programmatic JSON-RPC handler exported for the HTTP/SSE bridge (`/api/mcp/rpc`).
 */

const readline = require("readline");
const fs = require("fs");
const path = require("path");
const {
  VIDEO_MODELS,
  CAMERA_PRESETS,
  LENS_OPTICS,
  MOTION_PRESETS,
  VFX_PRESETS,
  DEFAULT_SOUL_IDS,
  PHYSICS_GUARDRAILS,
  COLOR_GRADING_LUTS,
  AUDIO_SOUNDSCAPES
} = require("./catalog");
const { probeMedia, spliceSegmentMp4, extractThumbnail } = require("./ffmpeg-engine");
const { stateFile, rendersDir } = require("./paths");
const {
  callFreeAiLlm,
  executeRealGeneration,
  withCharacterPhoto,
  recognizeSceneProfile,
  generateAiBridgePrompt,
  stitchClipsIntoMovieMp4
} = require("./ai-engine");

const DEFAULT_STORY_SCRIPT =
  "Detective Kaelen discovers an encrypted holographic signal in rain-slicked Neo-Tokyo. He ascends to the floating Solarpunk Conservatory to meet Elara. Together they unlock the AURUM-9 chronometer as golden light fills the dome.";

function parseScriptBeats(scriptText = "") {
  const clean = (scriptText || DEFAULT_STORY_SCRIPT).trim();
  const sentences = clean
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 5);

  if (sentences.length === 0) {
    return [{ index: 0, beatNumber: 1, actLabel: "Act I • Opening Beat", text: DEFAULT_STORY_SCRIPT }];
  }

  return sentences.map((text, idx) => {
    const total = sentences.length;
    let actLabel = `Beat #${idx + 1}`;
    if (idx === 0) actLabel = `Beat #1 • Act I (Establishing)`;
    else if (idx === total - 1 && total > 1) actLabel = `Beat #${idx + 1} • Act III (Climax & Resolution)`;
    else actLabel = `Beat #${idx + 1} • Act II (Rising Action)`;
    return {
      index: idx,
      beatNumber: idx + 1,
      actLabel,
      text
    };
  });
}

function scorePromptAgainstBeat(promptText = "", beatText = "") {
  const stopWords = new Set(["the", "and", "in", "of", "to", "a", "an", "as", "at", "with", "on", "for", "from", "by", "he", "she", "they", "it", "is"]);
  const tokenize = (str) =>
    String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stopWords.has(w));

  const pTokens = tokenize(promptText);
  const bTokens = tokenize(beatText);
  if (pTokens.length === 0 || bTokens.length === 0) return 0;

  let score = 0;
  for (const pt of pTokens) {
    for (const bt of bTokens) {
      if (pt === bt) score += 3;
      else if (pt.length >= 4 && bt.length >= 4 && (pt.includes(bt) || bt.includes(pt))) score += 1.5;
    }
  }
  // Semantic domain synonyms for Neo-Tokyo / Solarpunk / Horology / Desert
  const pLow = promptText.toLowerCase();
  const bLow = beatText.toLowerCase();
  if ((pLow.includes("cyberpunk") || pLow.includes("alley") || pLow.includes("rain") || pLow.includes("tokyo")) &&
      (bLow.includes("tokyo") || bLow.includes("rain") || bLow.includes("signal") || bLow.includes("kaelen"))) {
    score += 4;
  }
  if ((pLow.includes("solarpunk") || pLow.includes("conservatory") || pLow.includes("biodome") || pLow.includes("clouds") || pLow.includes("elara")) &&
      (bLow.includes("solarpunk") || bLow.includes("conservatory") || bLow.includes("ascends") || bLow.includes("elara"))) {
    score += 5;
  }
  if ((pLow.includes("watch") || pLow.includes("aurum") || pLow.includes("chronometer") || pLow.includes("gears") || pLow.includes("gold")) &&
      (bLow.includes("aurum") || bLow.includes("chronometer") || bLow.includes("golden") || bLow.includes("unlock"))) {
    score += 5;
  }
  return score;
}

/**
 * Automatically aligns an incoming scene creation request (`body`) to fit the active Original Story Script
 * before compiling the director prompt and generating the video.
 */
function alignIncomingSceneToScript(body = {}, state = null) {
  const activeState = state || loadState();
  const scriptText = (body.originalStory || activeState.originalStory || DEFAULT_STORY_SCRIPT).trim();
  const beats = parseScriptBeats(scriptText);
  const rawPrompt = (body.prompt || "").trim();

  // Find best-matching beat or next sequential beat
  let bestBeat = beats[0];
  let bestScore = -1;
  beats.forEach((b) => {
    const sc = scorePromptAgainstBeat(rawPrompt, b.text);
    if (sc > bestScore) {
      bestScore = sc;
      bestBeat = b;
    }
  });

  // If prompt has zero lexical overlap with any specific beat, align it to the next beat in the timeline progression
  if (bestScore <= 0 && beats.length > 0) {
    const nextIdx = (activeState.timeline ? activeState.timeline.length : 0) % beats.length;
    bestBeat = beats[nextIdx];
  }

  // Detect character mentioned in matched beat or script if none explicitly locked
  let alignedSoulId = body.soulId;
  if (!alignedSoulId && activeState.soulIds && activeState.soulIds.length > 0) {
    const combinedLow = `${rawPrompt} ${bestBeat.text} ${scriptText}`.toLowerCase();
    const matchedSoul = activeState.soulIds.find((s) => {
      const firstName = s.name.split(/[\s(]/)[0].toLowerCase();
      return firstName.length > 2 && combinedLow.includes(firstName);
    });
    alignedSoulId = (matchedSoul || activeState.soulIds[0]).id;
  }

  return {
    ...body,
    soulId: alignedSoulId || body.soulId,
    originalStory: scriptText,
    scriptBeatIndex: bestBeat.index,
    scriptBeatNumber: bestBeat.beatNumber,
    scriptBeatLabel: bestBeat.actLabel,
    scriptBeatText: bestBeat.text,
    scriptAlignmentNote: `Auto-aligned to ${bestBeat.actLabel}: "${bestBeat.text}"`
  };
}

/**
 * Automatically aligns ALL generated scenes (`state.generations`) and the active Movie Sequence (`state.timeline`)
 * so that every scene fits the Original Story Script (`state.originalStory`) in exact narrative order.
 */
function autoAlignScenesToScript(state, originalStoryOverride = null, options = {}) {
  if (!state) return { alignedScenes: [], patchesApplied: [] };
  if (originalStoryOverride && typeof originalStoryOverride === "string" && originalStoryOverride.trim()) {
    state.originalStory = originalStoryOverride.trim();
  } else if (!state.originalStory) {
    state.originalStory = DEFAULT_STORY_SCRIPT;
  }

  const scriptText = state.originalStory;
  const beats = parseScriptBeats(scriptText);
  const anchorSoul = (state.soulIds && state.soulIds[0]) || DEFAULT_SOUL_IDS[0];
  const anchorLens = LENS_OPTICS[0];
  const patchesApplied = [];

  if (!Array.isArray(state.generations)) state.generations = [];
  if (!Array.isArray(state.timeline)) state.timeline = [];

  // 1. Align every generated clip to its best-fitting Script Beat & harmonize continuity
  state.generations.forEach((clip, idx) => {
    let bestBeat = beats[idx % beats.length];
    let bestScore = -1;
    beats.forEach((b) => {
      const sc = scorePromptAgainstBeat(clip.prompt || "", b.text);
      if (sc > bestScore) {
        bestScore = sc;
        bestBeat = b;
      }
    });

    clip.scriptBeatIndex = bestBeat.index;
    clip.scriptBeatNumber = bestBeat.beatNumber;
    clip.scriptBeatLabel = bestBeat.actLabel;
    clip.scriptBeatText = bestBeat.text;
    clip.scriptAlignmentNote = `Aligned to ${bestBeat.actLabel}: "${bestBeat.text}"`;

    // Ensure character continuity is bound to the script
    if (!clip.soul) {
      const textLow = `${clip.prompt || ""} ${bestBeat.text}`.toLowerCase();
      const matchedSoul = (state.soulIds || []).find((s) =>
        textLow.includes(s.name.split(/[\s(]/)[0].toLowerCase())
      );
      clip.soul = matchedSoul || anchorSoul;
      patchesApplied.push(
        `Scene (${clip.id}): Locked Character Continuity to '${clip.soul.name.split("(")[0].trim()}' for ${bestBeat.actLabel}`
      );
    }

    if (!clip.lens) {
      clip.lens = anchorLens;
    }
  });

  // 2. If a newly created clip was passed in options.includeClipId, ensure it is in the timeline
  if (options.includeClipId) {
    const alreadyInTimeline = state.timeline.some((t) => t.clipId === options.includeClipId);
    if (!alreadyInTimeline) {
      const clipObj = state.generations.find((g) => g.id === options.includeClipId);
      if (clipObj) {
        state.timeline.push({
          timelineId: "tl-auto-" + Date.now().toString(36) + "-" + Math.floor(Math.random() * 999),
          clipId: clipObj.id,
          prompt: clipObj.prompt,
          modelName: clipObj.modelName,
          durationSec: clipObj.durationSec,
          transition: "cross-dissolve"
        });
        patchesApplied.push(
          `Added new scene (${clipObj.id}) to Master Sequence & auto-aligned to ${clipObj.scriptBeatLabel}`
        );
      }
    }
  }

  // 3. Sort the Movie Sequence into script order, unless the user arranged it by hand.
  if (state.timeline.length > 0) {
    const enrichedTimeline = state.timeline
      .map((item, origIdx) => {
        const clipObj = state.generations.find((g) => g.id === item.clipId);
        const beatIdx = clipObj && typeof clipObj.scriptBeatIndex === "number" ? clipObj.scriptBeatIndex : origIdx % beats.length;
        const beatObj = beats[beatIdx] || beats[0];
        const profile = clipObj ? recognizeSceneProfile(clipObj) : { setting: "Cinema Scene", lighting: "Dramatic" };
        return {
          ...item,
          prompt: clipObj ? clipObj.prompt : item.prompt,
          durationSec: clipObj ? clipObj.durationSec : item.durationSec,
          scriptBeatIndex: beatObj.index,
          scriptBeatNumber: beatObj.beatNumber,
          scriptBeatLabel: beatObj.actLabel,
          scriptBeatText: beatObj.text,
          setting: profile.setting,
          lighting: profile.lighting,
          _origIdx: origIdx
        };
      })
      .sort((a, b) => {
        if (!state.timelineManual && a.scriptBeatIndex !== b.scriptBeatIndex) return a.scriptBeatIndex - b.scriptBeatIndex;
        return a._origIdx - b._origIdx;
      });

    state.timeline = enrichedTimeline.map((item, idx) => {
      const prev = idx > 0 ? enrichedTimeline[idx - 1] : null;
      let transition = "cut";
      if (item.transitionLocked) {
        transition = item.transition;
      } else if (idx > 0) {
        transition = prev && prev.setting !== item.setting ? "whip-stitch" : "cross-dissolve";
      }
      const { _origIdx, ...cleanItem } = item;
      return {
        ...cleanItem,
        sequenceOrder: idx + 1,
        transition
      };
    });
  }

  const alignedScenes = state.timeline.map((t, idx) => {
    const c = state.generations.find((g) => g.id === t.clipId);
    const prof = c ? recognizeSceneProfile(c) : { setting: t.setting || "Scene", lighting: t.lighting || "Matched", character: "Locked" };
    return {
      shotNumber: idx + 1,
      clipId: t.clipId,
      scriptBeatNumber: t.scriptBeatNumber || idx + 1,
      scriptBeatLabel: t.scriptBeatLabel || `Beat #${idx + 1}`,
      scriptBeatText: t.scriptBeatText || "",
      setting: prof.setting,
      lighting: prof.lighting,
      character: prof.character,
      transition: t.transition,
      prompt: t.prompt
    };
  });

  if (patchesApplied.length === 0 && alignedScenes.length > 0) {
    patchesApplied.push(
      `All ${alignedScenes.length} scenes in Master Sequence are auto-aligned to the ${beats.length}-beat story script in narrative order.`
    );
  }

  state.lastAlignmentReport = {
    originalStory: scriptText,
    scriptBeatsCount: beats.length,
    beats,
    recognizedScenes: alignedScenes,
    patchesApplied,
    updatedAt: new Date().toISOString()
  };

  return state.lastAlignmentReport;
}

function loadState() {
  try {
    if (fs.existsSync(stateFile())) {
      return JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    }
  } catch (_) {}
  return {
    soulIds: [...DEFAULT_SOUL_IDS],
    generations: [],
    movies: [],
    customModels: [],
    timeline: [],
    connectedMcpServers: [
      {
        id: "dafeild-local",
        name: "Dafeild Video & Cinema MCP (Built-in)",
        transport: "stdio + http-rpc",
        endpoint: "http://localhost:3456/api/mcp/rpc",
        status: "connected",
        verified: true,
        toolsCount: MCP_TOOLS.length
      }
    ]
  };
}

function saveState(state) {
  fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
  const tmp = `${stateFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmp, stateFile());
}

/**
 * Applies a synchronous change to the freshest state and saves it. Renders take seconds to minutes,
 * so state loaded before a render is stale afterwards; always write results through this.
 */
function updateState(change) {
  const state = loadState();
  const result = change(state);
  saveState(state);
  return { state, result };
}

function newClipId(prefix = "clip") {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const clampDuration = (value, fallback) => Math.min(300, Math.max(1, Number(value) || fallback));

/** The library entry for a finished render. Duration and cost are what was really produced. */
function buildClipRecord(id, args, compiled, gen) {
  return {
    id,
    createdAt: new Date().toISOString(),
    prompt: String(args.prompt).trim(),
    generationMode: args.generationMode || "text-to-video",
    compiledPrompt: compiled.compiledPrompt,
    modelId: compiled.model.id,
    modelName: compiled.model.name,
    tier: compiled.model.tier,
    costUsd: gen.costUsd,
    cameraStack: compiled.selectedCameras.map((c) => ({ id: c.id, name: c.name, vec: c.vec })),
    cameraIntensity: Number(args.cameraIntensity ?? 0.85),
    lens: compiled.lens,
    motion: compiled.motion || null,
    vfx: compiled.vfx,
    soul: compiled.soul || null,
    secondarySoul: compiled.secondarySoul || null,
    physics: compiled.physics,
    lut: compiled.lut,
    dialogueText: (args.dialogueText || "").trim(),
    voiceId: args.voiceId || "",
    speech: gen.speech || null,
    frameUrl: gen.frameUrl || null,
    videoUrl: gen.videoUrl,
    mp4Url: gen.mp4Url,
    durationSec: gen.durationSec,
    requestedDurationSec: args.durationSec,
    aspectRatio: args.aspectRatio || "2.39:1",
    renderQuality: args.renderQuality === "master" ? "master" : "draft",
    status: "completed",
    isPreview: gen.isPreview,
    notice: gen.notice || null,
    providerUsed: gen.providerUsed,
    logs: gen.logs || []
  };
}

/** Compiles the prompt, renders the clip and returns its (unsaved) record. */
async function renderClip(args, idPrefix = "clip") {
  if (!args.prompt || !String(args.prompt).trim()) throw new Error("Please provide a scene prompt.");
  const compiled = compileDirectorPrompt(args);
  const id = newClipId(idPrefix);
  const source = withCharacterPhoto(args, loadState().soulIds);
  return buildClipRecord(id, args, compiled, await executeRealGeneration(id, compiled, source, buildComfyWorkflowJson));
}

function compileDirectorPrompt({
  prompt,
  generationMode = "text-to-video",
  modelId = "google-gemini-omni-free",
  cameraStack = ["dolly-in"],
  cameraIntensity = 0.85,
  lensId = "cooke-anamorphic",
  motionId = "hero-walk",
  vfxId = "none",
  soulId = null,
  secondarySoulId = null,
  physicsId = "rigid-realism",
  lutId = "kodak-2383",
  dialogueText = "",
  aspectRatio = "2.39:1",
  durationSec = 30,
  scriptBeatLabel = "",
  scriptBeatText = ""
}) {
  const state = loadState();
  const allModels = [...VIDEO_MODELS, ...(state.customModels || [])];
  const model = allModels.find((m) => m.id === modelId) || VIDEO_MODELS[0];
  const lens = LENS_OPTICS.find((l) => l.id === lensId) || LENS_OPTICS[0];
  const motion = MOTION_PRESETS.find((m) => m.id === motionId);
  const vfx = VFX_PRESETS.find((v) => v.id === vfxId) || VFX_PRESETS[0];
  const soul = soulId ? state.soulIds.find((s) => s.id === soulId) : null;
  const secondarySoul =
    secondarySoulId && secondarySoulId !== soulId
      ? state.soulIds.find((s) => s.id === secondarySoulId)
      : null;
  const physics = PHYSICS_GUARDRAILS.find((p) => p.id === physicsId) || PHYSICS_GUARDRAILS[0];
  const lut = COLOR_GRADING_LUTS.find((l) => l.id === lutId) || COLOR_GRADING_LUTS[0];

  const selectedCameras = (Array.isArray(cameraStack) ? cameraStack : [cameraStack])
    .map((cid) => CAMERA_PRESETS.find((c) => c.id === cid))
    .filter(Boolean);

  const cameraDirective =
    selectedCameras.length > 0
      ? `[CAMERA RIG STACK (Intensity ${Math.round(cameraIntensity * 100)}%)]: ` +
        selectedCameras.map((c, idx) => `Move ${idx + 1}: ${c.promptTag}`).join(" + COMBINED WITH ")
      : "[CAMERA RIG]: Locked-off tripod shot";

  const opticsDirective = `[OPTICS & SENSOR]: Shot on ${lens.name} (${lens.focal}, ${lens.aperture}) — ${lens.look}`;
  const lutDirective = `[MASTER COLOR SCIENCE LUT]: ${lut.promptTag}`;
  const physicsDirective = `[PHYSICS & GEOMETRY SOLVER]: ${physics.promptTag} (SUPPRESS: ${physics.negativeTag})`;
  const motionDirective = motion ? `[MOTION CHOREOGRAPHY]: ${motion.promptTag}` : "";
  const vfxDirective = vfx && vfx.promptTag ? `[VFX MIX]: ${vfx.promptTag}` : "";
  const dialogueDirective = dialogueText
    ? `[LIP-SYNC & PHONEME VISEMES]: Character speaks "${dialogueText}" with frame-locked consonant visemes and matching room acoustics`
    : "";
  const soulDirective = soul
    ? `[PRIMARY ACTOR LOCK (Screen-Left, Seed ${soul.seed}, Weight ${soul.consistencyWeight})]: ${soul.appearancePrompt}`
    : "";
  const secondarySoulDirective = secondarySoul
    ? `[CO-STAR SPATIAL BLOCKING & 180° EYELINE LOCK (Screen-Right, Seed ${secondarySoul.seed}, Zero Attribute Bleed)]: ${secondarySoul.appearancePrompt}`
    : "";
  const scriptAlignmentDirective = scriptBeatText
    ? `[SCRIPT CONTINUITY ALIGNMENT (${scriptBeatLabel || "Story Beat"})]: Align visual action and tone with script beat "${scriptBeatText}"`
    : "";

  const compiledPrompt = [
    `[MODE: ${generationMode.toUpperCase()}]`,
    soulDirective,
    secondarySoulDirective,
    `[SCENE ACTION]: ${prompt}`,
    scriptAlignmentDirective,
    motionDirective,
    vfxDirective,
    dialogueDirective,
    cameraDirective,
    opticsDirective,
    lutDirective,
    physicsDirective,
    `[TECHNICAL SPECS]: ${aspectRatio} aspect ratio, ${durationSec}s (${(durationSec / 60).toFixed(1)} min) MP4 output, photorealistic temporal coherence.`
  ]
    .filter(Boolean)
    .join(" | ");

  return {
    model,
    lens,
    motion,
    vfx,
    soul,
    secondarySoul,
    physics,
    lut,
    selectedCameras,
    compiledPrompt
  };
}

/**
 * A ComfyUI API-format workflow (Wan 2.1 text-to-video) made only of ComfyUI's built-in nodes.
 * Model files: https://comfyanonymous.github.io/ComfyUI_examples/wan/
 */
function buildComfyWorkflowJson(compiled, clipArgs = {}) {
  const [width, height] = clipArgs.aspectRatio === "9:16" ? [480, 832] : clipArgs.aspectRatio === "1:1" ? [624, 624] : [832, 480];
  const fps = 16;
  // Wan is trained on ~5s shots; frame count must be 4n+1.
  const length = Math.round((Math.min(5, Math.max(1, Number(clipArgs.durationSec) || 5)) * fps) / 4) * 4 + 1;
  const node = (title, class_type, inputs) => ({ class_type, inputs, _meta: { title } });
  return {
    1: node("Wan 2.1 diffusion model", "UNETLoader", { unet_name: "wan2.1_t2v_1.3B_fp16.safetensors", weight_dtype: "default" }),
    2: node("Text encoder", "CLIPLoader", { clip_name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: "wan" }),
    3: node("VAE", "VAELoader", { vae_name: "wan_2.1_vae.safetensors" }),
    4: node("Sampling shift", "ModelSamplingSD3", { model: ["1", 0], shift: 8 }),
    5: node("Director prompt", "CLIPTextEncode", { clip: ["2", 0], text: compiled.compiledPrompt }),
    6: node("Negative prompt", "CLIPTextEncode", {
      clip: ["2", 0],
      text: `blurry, warped face, inconsistent identity, jittery camera, watermark, ${compiled.physics.negativeTag}`
    }),
    7: node("Video latent", "EmptyHunyuanLatentVideo", { width, height, length, batch_size: 1 }),
    8: node("Sampler", "KSampler", {
      model: ["4", 0],
      positive: ["5", 0],
      negative: ["6", 0],
      latent_image: ["7", 0],
      seed: compiled.soul ? compiled.soul.seed : Math.floor(Math.random() * 2 ** 32),
      steps: 30,
      cfg: 6,
      sampler_name: "uni_pc",
      scheduler: "simple",
      denoise: 1
    }),
    9: node("Decode", "VAEDecode", { samples: ["8", 0], vae: ["3", 0] }),
    10: node("Assemble video", "CreateVideo", { images: ["9", 0], fps }),
    11: node("Save MP4", "SaveVideo", { video: ["10", 0], filename_prefix: "video/dafeild_shot", format: "mp4", codec: "h264" })
  };
}

const MCP_TOOLS = [
  {
    name: "list_video_models",
    description:
      "List available AI video generation models in Dafeild Studio, including Google Flow (Gemini Omni 1.2 Flash & Free AI Studio Nano Banana), 100% FREE open-source models (Wan 2.1 Free, LTX-Video Free, CogVideoX Free, Mochi 1), and ultra-cheap serverless models ($0.02-$0.14/shot).",
    inputSchema: {
      type: "object",
      properties: {
        tier: {
          type: "string",
          enum: ["all", "free", "cheap", "pro"],
          description: "Filter models by pricing tier ('free' = $0.00, 'cheap' = $0.02-$0.14, 'pro' = studio)."
        },
        maxCostUsd: {
          type: "number",
          description: "Optional maximum cost per clip in USD."
        }
      }
    }
  },
  {
    name: "generate_ai_video",
    description:
      "Generate an .mp4 video shot with stacked camera controls, lens optics, character Soul IDs and VFX presets. Uses a configured provider key or the free HuggingFace GPU Spaces. If no AI provider can serve the request it returns a local, non-AI animatic preview: check `clip.isPreview` and `clip.notice`.",
    inputSchema: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: {
          type: "string",
          description: "Core visual description of the scene and subject action."
        },
        generationMode: {
          type: "string",
          enum: ["text-to-video", "image-to-video", "first-last-frame", "lip-sync"],
          description: "Generation workflow mode."
        },
        modelId: {
          type: "string",
          description: "Model ID (e.g. 'wan-2.1-free-1.3b', 'ltx-video-2b-free', 'wan-2.2-14b-cheap', 'hunyuan-video-13b-cheap'). Defaults to free Wan 2.1."
        },
        cameraStack: {
          type: "array",
          items: { type: "string" },
          description: "Up to 3 Higgsfield camera move IDs to stack (e.g. ['dolly-in', 'orbit-360', 'fpv-drone'])."
        },
        cameraIntensity: {
          type: "number",
          description: "Camera motion magnitude from 0.1 to 1.0 (default 0.85)."
        },
        lensId: {
          type: "string",
          description: "Cinema lens ID (e.g. 'cooke-anamorphic', 'arri-signature', 'panavision-vintage', 'imax-70mm')."
        },
        motionId: {
          type: "string",
          description: "Motion/action preset ID (e.g. 'hero-walk', 'slowmo-turn', 'expressive-talk', 'cyber-action')."
        },
        vfxId: {
          type: "string",
          description: "Higgsfield VFX Mix ID (e.g. 'none', 'cyber-glitch', 'ember-storm', 'liquid-gold', 'lightning-arc', 'zero-g-rain')."
        },
        soulId: {
          type: "string",
          description: "Optional Soul ID for persistent character identity across cuts (e.g. 'soul-kaelen', 'soul-elara')."
        },
        voiceId: {
          type: "string",
          enum: ["female", "male", "female-british", "male-british"],
          description: "Optional voice for the spoken dialogue."
        },
        dialogueText: {
          type: "string",
          description: "Optional line spoken aloud in the clip (up to 500 characters). Mouth movements are not synced."
        },
        durationSec: {
          type: "number",
          description: "Requested duration in seconds (1-300). AI providers return what their model supports, usually 3-12s; `clip.durationSec` is the real length."
        },
        aspectRatio: {
          type: "string",
          enum: ["16:9", "2.39:1", "9:16", "1:1"],
          description: "Output aspect ratio."
        }
      }
    }
  },
  {
    name: "manage_soul_id",
    description:
      "List or create Higgsfield-style 'Soul ID' persistent character identities so characters stay visually identical across multiple video shots.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["list", "create"],
          description: "Whether to list existing Soul IDs or create a new one."
        },
        name: { type: "string", description: "Character or product name (for 'create')." },
        role: { type: "string", description: "Character archetype or role (for 'create')." },
        appearancePrompt: {
          type: "string",
          description: "Detailed facial, outfit, and visual anchor traits to lock across shots."
        },
        consistencyWeight: {
          type: "number",
          description: "Identity lock strength from 0.5 to 1.0 (default 0.94)."
        }
      }
    }
  },
  {
    name: "list_camera_and_optics_presets",
    description:
      "Return all Higgsfield-inspired stackable camera moves, cinema lenses, VFX mixes, and character motion choreography presets.",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "add_clip_to_timeline",
    description:
      "Append a generated video clip ID to the multi-scene studio timeline sequencer.",
    inputSchema: {
      type: "object",
      required: ["clipId"],
      properties: {
        clipId: { type: "string", description: "ID of the generated video clip." },
        transition: {
          type: "string",
          enum: ["cut", "cross-dissolve", "whip-stitch", "flash-frame"],
          description: "Transition style into this clip."
        }
      }
    }
  },
  {
    name: "estimate_project_cost",
    description:
      "Calculate cost comparison between Free Open-Weights, Ultra-Cheap Serverless (Wan 2.2 / LTX 2.5), and Legacy Closed Commercial APIs for a multi-shot storyboard.",
    inputSchema: {
      type: "object",
      required: ["numClips"],
      properties: {
        numClips: { type: "number", description: "Number of video shots in the project." },
        modelId: { type: "string", description: "Selected model ID." }
      }
    }
  },
  {
    name: "export_comfyui_workflow",
    description:
      "Export a ComfyUI API-format workflow (Wan 2.1 text-to-video, built-in nodes only) carrying the full director prompt and the Soul ID seed.",
    inputSchema: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string", description: "Scene prompt." },
        modelId: { type: "string", description: "Open-weights model ID." },
        cameraStack: { type: "array", items: { type: "string" } },
        lensId: { type: "string" },
        soulId: { type: "string" },
        durationSec: { type: "number", description: "Duration in seconds (up to 300s / 5 mins)." }
      }
    }
  },
  {
    name: "auto_patch_story_continuity",
    description:
      "Recognize scenes across generated video clips, detect character/lighting/story continuity gaps against the original story, and auto-patch the sequence (including generating a bridge scene .MP4) so the movie follows the original story.",
    inputSchema: {
      type: "object",
      properties: {
        originalStory: {
          type: "string",
          description: "The original story script or narrative premise to align all scenes against."
        },
        clipIds: {
          type: "array",
          items: { type: "string" },
          description: "Optional list of clip IDs to analyze and patch (defaults to timeline or recent clips)."
        },
        generateBridgeClip: {
          type: "boolean",
          description: "Whether to generate a new AI bridge clip (.MP4) to patch narrative jumps."
        }
      }
    }
  },
  {
    name: "stitch_full_movie",
    description:
      "Stitch multiple generated clips into a single multi-scene Full Movie .MP4 file on disk.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Movie title." },
        clipIds: {
          type: "array",
          items: { type: "string" },
          description: "Ordered list of clip IDs to stitch into the full movie (defaults to current timeline)."
        }
      }
    }
  },
  {
    name: "generate_movie_from_script",
    description:
      "Solves multi-shot storytelling & credit-burning: takes a full story script or paragraph, automatically breaks it into sequential scenes with locked character identity, physics guardrails, and matched color LUT, renders all scenes as .MP4 clips, and stitches them into a single Full Movie .MP4.",
    inputSchema: {
      type: "object",
      required: ["scriptText"],
      properties: {
        scriptText: { type: "string", description: "Multi-sentence story script or film treatment." },
        modelId: { type: "string", description: "Model ID (defaults to free 'google-gemini-omni-free')." },
        durationPerSceneSec: { type: "number", description: "Duration per scene in seconds (up to 300s)." }
      }
    }
  },
  {
    name: "surgical_scene_retake",
    description:
      "Solves 'Black Box' whole-clip re-renders: surgically patches a specific time window (startSec to endSec) or object in an existing clip while keeping the character seed, camera trajectory, and surrounding frames locked.",
    inputSchema: {
      type: "object",
      required: ["clipId", "retakeInstruction"],
      properties: {
        clipId: { type: "string", description: "ID of the clip to surgically patch." },
        startSec: { type: "number", description: "Start timestamp of the local retake in seconds." },
        endSec: { type: "number", description: "End timestamp of the local retake in seconds." },
        retakeInstruction: { type: "string", description: "What specific detail to fix without changing the rest of the shot." }
      }
    }
  }
];

async function performSceneRecognitionAndAutoPatch({
  originalStory = "",
  clipIds = [],
  modelId = "google-gemini-omni-free",
  generateBridgeClip = true,
  apiKeys = {}
} = {}) {
  const state = loadState();
  let targetClips = [];
  if (Array.isArray(clipIds) && clipIds.length > 0) {
    targetClips = clipIds.map((id) => state.generations.find((g) => g.id === id)).filter(Boolean);
  } else if (state.timeline && state.timeline.length > 0) {
    targetClips = state.timeline.map((t) => state.generations.find((g) => g.id === t.clipId)).filter(Boolean);
  } else {
    targetClips = state.generations.slice(0, 3);
  }

  if (targetClips.length === 0) {
    throw new Error("No clips available to recognize or auto-patch.");
  }

  const recognizedScenes = targetClips.map((c, idx) => ({
    shotNumber: idx + 1,
    ...recognizeSceneProfile(c),
    prompt: c.prompt
  }));

  const anchorClip = targetClips[0];
  const anchorSoul = anchorClip.soul || state.soulIds[0];
  const anchorLens = anchorClip.lens || LENS_OPTICS[0];
  const storyTheme = (originalStory || anchorClip.prompt || "Cinematic story").trim();

  const patchesApplied = [];
  const harmonizedIds = [];

  // 1. Harmonize Character Identity (Soul ID) & Lens Optics across clips
  targetClips.forEach((clip, idx) => {
    if (!clip.soul || clip.soul.id !== anchorSoul.id) {
      const prevChar = clip.soul ? clip.soul.name : "Unbound";
      clip.soul = anchorSoul;
      patchesApplied.push(
        `Shot #${idx + 1} (${clip.id}): Patched Character Continuity from '${prevChar}' -> '${anchorSoul.name}' (Seed ${anchorSoul.seed})`
      );
    }
    harmonizedIds.push(clip.id);
    if (!clip.lens || clip.lens.id !== anchorLens.id) {
      clip.lens = anchorLens;
      patchesApplied.push(
        `Shot #${idx + 1} (${clip.id}): Harmonized Optical Grade to '${anchorLens.name}'`
      );
    }
  });

  // 2. Detect Scene Setting Jump & Synthesize an AI Story Bridge Clip (.MP4) using Live AI LLM
  let bridgeClip = null;
  if (generateBridgeClip) {
    const firstScene = recognizedScenes[0];
    const lastScene = recognizedScenes[recognizedScenes.length - 1];
    const bridgePrompt = await generateAiBridgePrompt(
      targetClips[0],
      targetClips[targetClips.length - 1],
      firstScene,
      lastScene,
      storyTheme
    );

    const bridgeArgs = {
      prompt: bridgePrompt,
      generationMode: "story-auto-patch",
      modelId: modelId || anchorClip.modelId || "google-gemini-omni-free",
      cameraStack: ["dolly-in", "parallax-slide"],
      cameraIntensity: 0.85,
      lensId: anchorLens.id,
      motionId: "hero-walk",
      vfxId: anchorClip.vfx?.id || "none",
      soulId: anchorSoul.id,
      aspectRatio: anchorClip.aspectRatio || "2.39:1",
      renderQuality: anchorClip.renderQuality,
      durationSec: 5,
      apiKeys
    };
    bridgeClip = { ...(await renderClip(bridgeArgs, "clip-patch")), isAutoPatchedBridge: true };
    patchesApplied.push(
      `Inserted bridge scene ${bridgeClip.id} (${bridgeClip.durationSec}s, ${bridgeClip.providerUsed}) connecting '${firstScene.setting}' -> '${lastScene.setting}'.`
    );
  }

  // 3. Rebuild the sequence on fresh state: keep the user's cuts, add the bridge after the first shot
  const { state: saved, result: alignReport } = updateState((fresh) => {
    fresh.generations.forEach((clip) => {
      if (harmonizedIds.includes(clip.id)) Object.assign(clip, { soul: anchorSoul, lens: anchorLens });
    });
    const sequence = targetClips
      .filter((c) => fresh.generations.some((g) => g.id === c.id))
      .map((c, i) => fresh.timeline.find((t) => t.clipId === c.id) || timelineEntry(c, i ? "cross-dissolve" : "cut"));
    if (bridgeClip) {
      fresh.generations.unshift(bridgeClip);
      sequence.splice(1, 0, timelineEntry(bridgeClip, "cross-dissolve"));
    }
    fresh.timeline = sequence;
    // The bridge has a deliberate position, so this order must not be re-sorted.
    fresh.timelineManual = true;
    return autoAlignScenesToScript(fresh, storyTheme);
  });

  return {
    originalStory: storyTheme,
    recognizedScenes: alignReport.recognizedScenes || recognizedScenes,
    patchesApplied: [...patchesApplied, ...(alignReport.patchesApplied || [])],
    bridgeClip,
    timeline: saved.timeline,
    generations: saved.generations,
    alignmentReport: alignReport
  };
}

function timelineEntry(clip, transition = "cut") {
  return {
    timelineId: newClipId("tl"),
    clipId: clip.id,
    prompt: clip.prompt,
    modelName: clip.modelName,
    durationSec: clip.durationSec,
    transition
  };
}

/** Saves the user's own arrangement: order, trims and transitions. */
function saveTimelineArrangement(state, items) {
  if (!Array.isArray(items)) throw new Error("items must be an array of timeline entries");
  const byId = new Map(state.timeline.map((t) => [t.timelineId, t]));
  const arranged = items.map((it) => {
    const entry = byId.get(it.timelineId);
    if (!entry) return null;
    byId.delete(it.timelineId);
    const dur = entry.durationSec;
    const trimIn = Math.min(Math.max(0, Number(it.trimIn) || 0), Math.max(0, dur - 0.5));
    const trimOut = Math.min(dur, Math.max(trimIn + 0.5, Number(it.trimOut) || dur));
    return {
      ...entry,
      trimIn,
      trimOut,
      transition: it.transition || entry.transition,
      transitionLocked: true // an arrangement is explicit; auto-align must not re-guess it
    };
  });
  const kept = arranged.filter(Boolean);
  const before = state.timeline.map((t) => t.timelineId).join();
  state.timeline = [...kept, ...byId.values()];
  if (state.timeline.map((t) => t.timelineId).join() !== before) state.timelineManual = true;
  return state.timeline;
}

async function performStitchFullMovie({ title = "Dafeild Stitched Master Movie", clipIds = [] } = {}) {
  const state = loadState();
  const find = (id) => state.generations.find((g) => g.id === id);
  const picked =
    Array.isArray(clipIds) && clipIds.length > 0
      ? clipIds.map((clipId) => ({ transition: "cut", ...state.timeline.find((t) => t.clipId === clipId), clipId }))
      : state.timeline.length > 0
      ? state.timeline
      : state.generations.slice(0, 3).map((g) => ({ clipId: g.id, transition: "cut" }));
  const entries = picked
    .map(({ clipId, trimIn, trimOut, transition }) => ({ clip: find(clipId), trimIn, trimOut, transition }))
    .filter((e) => e.clip);

  if (entries.length === 0) {
    throw new Error("No clips found to stitch into a movie.");
  }
  const orderedClips = entries.map((e) => e.clip);

  const movieId = newClipId("movie");
  const stitchRes = await stitchClipsIntoMovieMp4(movieId, entries);

  const movieRecord = {
    id: movieId,
    title,
    createdAt: new Date().toISOString(),
    mp4Url: stitchRes.mp4Url,
    totalDurationSec: stitchRes.totalDurationSec,
    clipsCount: stitchRes.clipsCount,
    clipIds: orderedClips.map((c) => c.id),
    scenes: orderedClips.map((c, i) => ({
      order: i + 1,
      clipId: c.id,
      prompt: c.prompt,
      durationSec: c.durationSec,
      frameUrl: c.frameUrl
    }))
  };

  const { state: saved } = updateState((fresh) => {
    fresh.movies = [movieRecord, ...(fresh.movies || [])];
  });
  return { movie: movieRecord, movies: saved.movies };
}

const MAX_SCRIPT_SCENES = 8;

/**
 * Solves Limitation #6 & #1: 1-Click Script-to-Full-Movie Autonomous Director
 * Splits a story into sequential scenes, locks Character Soul ID, Lens Optics, Color LUT & Physics Guardrails,
 * renders each scene to .MP4, and stitches the entire sequence into a single Full Movie .MP4!
 */
async function performScriptToFullMovie({
  scriptText = "",
  modelId = "google-gemini-omni-free",
  soulId = "soul-kaelen",
  secondarySoulId = "soul-elara",
  lensId = "cooke-anamorphic",
  lutId = "kodak-2383",
  physicsId = "rigid-realism",
  durationPerSceneSec = 10,
  aspectRatio = "2.39:1",
  renderQuality = "draft",
  apiKeys = {}
} = {}) {
  if (!String(scriptText).trim()) throw new Error("Please provide a story script.");
  let rawBeats = scriptText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 8);

  if (rawBeats.length < 2 && scriptText.trim().length > 5) {
    try {
      const llmBeats = await callFreeAiLlm(
        "You are a film director breaking a premise into 3 sequential visual shots. Return exactly 3 lines, one sentence per line, no numbering.",
        scriptText,
        apiKeys.geminiKey
      );
      const parsed = llmBeats.split(/\n+/).map((s) => s.replace(/^\d+[\).\s-]*/, "").trim()).filter((s) => s.length > 10);
      if (parsed.length >= 2) rawBeats = parsed.slice(0, 3);
    } catch (_) {}
  }

  const beats =
    rawBeats.length >= 2
      ? rawBeats.slice(0, MAX_SCRIPT_SCENES)
      : [
          `Establishing shot: ${scriptText || "Detective Kaelen discovers an encrypted beacon in rain-slicked Neo-Tokyo"}`,
          `Rising action: ${scriptText || "Kaelen ascends to the Solarpunk Conservatory and confronts Elara over the signal"}`,
          `Climax & resolution: ${scriptText || "Together they unlock the AURUM-9 chronometer as golden light fills the dome"}`
        ];

  const cameraProgression = [
    ["dolly-in", "orbit-360"],
    ["fpv-drone", "crane-up"],
    ["parallax-slide", "handheld-doc"],
    ["bullet-time", "crash-zoom"]
  ];

  const createdClips = [];

  for (let i = 0; i < beats.length; i++) {
    const beatPrompt = beats[i];
    const sceneDur = clampDuration(durationPerSceneSec, 10);
    const sceneArgs = {
      prompt: `Scene ${i + 1} of ${beats.length}: ${beatPrompt}`,
      generationMode: "script-to-movie",
      modelId,
      cameraStack: cameraProgression[i % cameraProgression.length],
      cameraIntensity: 0.86,
      lensId,
      motionId: i === 0 ? "hero-walk" : i === 1 ? "expressive-talk" : "slowmo-turn",
      vfxId: "none",
      soulId,
      secondarySoulId,
      physicsId,
      lutId,
      aspectRatio,
      renderQuality,
      durationSec: sceneDur,
      apiKeys
    };

    const newClip = await renderClip(sceneArgs, `clip-s${i + 1}`);
    createdClips.push(newClip);
    // Save each scene as it finishes, so a later failure does not lose it
    updateState((fresh) => fresh.generations.unshift(newClip));
  }

  updateState((fresh) => {
    fresh.originalStory = scriptText.trim();
    fresh.timelineManual = true; // already in script order
    fresh.timeline = createdClips.map((c, i) => timelineEntry(c, i ? "cross-dissolve" : "cut"));
  });

  const stitched = await performStitchFullMovie({
    title: "Dafeild Script-to-Movie Master",
    clipIds: createdClips.map((c) => c.id)
  });

  const finalState = loadState();
  return {
    scenesGenerated: createdClips.length,
    clips: createdClips,
    movie: stitched.movie,
    timeline: finalState.timeline,
    generations: finalState.generations
  };
}

/**
 * Surgical retake: renders new footage for [startSec, endSec] and splices it into the clip. The
 * picture outside that window and the soundtrack stay as they were. The previous take is kept.
 */
async function performSurgicalSceneRetake({
  clipId,
  startSec = 0,
  endSec = 10,
  retakeInstruction = "",
  apiKeys = {}
} = {}) {
  const target = loadState().generations.find((g) => g.id === clipId);
  if (!target) throw new Error(`Clip '${clipId}' not found.`);
  if (!String(retakeInstruction).trim()) throw new Error("Please describe what the retake should change.");

  const basePath = path.join(rendersDir(), `${target.id}.mp4`);
  const total = (await probeMedia(basePath)).durationSec;
  const start = Math.max(0, Number(startSec) || 0);
  const end = Math.min(total, Number(endSec) || total);
  if (end - start < 0.5) {
    throw new Error(`Choose a window of at least 0.5s inside this ${total.toFixed(1)}s clip (got ${startSec}s-${endSec}s).`);
  }

  const args = {
    prompt: `${target.prompt}. ${retakeInstruction}`,
    modelId: target.modelId,
    cameraStack: (target.cameraStack || []).map((c) => c.id),
    cameraIntensity: target.cameraIntensity ?? 0.85,
    lensId: target.lens?.id,
    motionId: target.motion?.id,
    vfxId: target.vfx?.id,
    soulId: target.soul?.id || null,
    secondarySoulId: target.secondarySoul?.id || null,
    physicsId: target.physics?.id,
    lutId: target.lut?.id,
    aspectRatio: target.aspectRatio,
    renderQuality: target.renderQuality,
    durationSec: end - start,
    apiKeys
  };
  // A retake that covers the spoken line has to speak it again
  if (start < (target.speech?.speechEndSec || 0)) {
    Object.assign(args, { dialogueText: target.dialogueText, voiceId: target.voiceId });
  }
  const take = (target.surgicalRetakeHistory || []).length + 1;
  const segmentId = `${target.id}-segment${take}`;
  const previousFile = `${target.id}-take${take}.mp4`;
  const source = withCharacterPhoto(args, loadState().soulIds);
  const gen = await executeRealGeneration(segmentId, compileDirectorPrompt(args), source, buildComfyWorkflowJson);

  const segmentPath = path.join(rendersDir(), `${segmentId}.mp4`);
  fs.copyFileSync(basePath, path.join(rendersDir(), previousFile));
  await spliceSegmentMp4({ baseMp4Path: basePath, segmentMp4Path: segmentPath, startSec: start, endSec: end, destMp4Path: basePath });
  if (start < 0.25) await extractThumbnail(basePath, path.join(rendersDir(), `${target.id}.jpg`));
  for (const ext of ["mp4", "jpg"]) fs.rmSync(path.join(rendersDir(), `${segmentId}.${ext}`), { force: true });

  const { state, result: patchedClip } = updateState((fresh) => {
    const clip = fresh.generations.find((g) => g.id === clipId);
    if (!clip) throw new Error("The clip was removed while the retake was rendering.");
    clip.notice = gen.notice || null;
    clip.surgicalRetakeHistory = [
      ...(clip.surgicalRetakeHistory || []),
      {
        at: new Date().toISOString(),
        window: `${start}s-${Math.round(end * 10) / 10}s`,
        instruction: retakeInstruction,
        providerUsed: gen.providerUsed,
        isPreview: gen.isPreview,
        previousMp4Url: `/renders/${previousFile}`
      }
    ];
    return clip;
  });
  return { patchedClip, generations: state.generations };
}

async function executeMcpTool(name, args = {}) {
  const state = loadState();

  if (name === "list_video_models") {
    let models = [...VIDEO_MODELS, ...(state.customModels || [])];
    if (args.tier && args.tier !== "all") {
      models = models.filter((m) => m.tier === args.tier);
    }
    if (typeof args.maxCostUsd === "number") {
      models = models.filter((m) => m.costPerClipUsd <= args.maxCostUsd);
    }
    return {
      count: models.length,
      models
    };
  }

  if (name === "list_camera_and_optics_presets") {
    return {
      cameraPresets: CAMERA_PRESETS,
      lensOptics: LENS_OPTICS,
      motionPresets: MOTION_PRESETS,
      vfxPresets: VFX_PRESETS
    };
  }

  if (name === "manage_soul_id") {
    if (args.action === "create") {
      const newSoul = {
        id: "soul-" + Date.now().toString(36),
        name: args.name || "Untitled Character",
        role: args.role || "Custom Identity",
        seed: Math.floor(1000000 + Math.random() * 9000000),
        consistencyWeight: args.consistencyWeight || 0.94,
        avatarColor: "#10b981",
        appearancePrompt: args.appearancePrompt || "Consistent cinematic character identity",
        voiceProfile: "Natural Studio Sync",
        referenceTags: ["Face Lock v3", "Seed Lock", "Cross-Cut Match"]
      };
      state.soulIds.unshift(newSoul);
      saveState(state);
      return { created: newSoul, totalSoulIds: state.soulIds.length };
    }
    return { soulIds: state.soulIds };
  }

  if (name === "generate_ai_video") {
    const clip = { ...(await renderClip({ ...args, durationSec: clampDuration(args.durationSec, 10) })), source: "mcp-tool" };
    updateState((fresh) => fresh.generations.unshift(clip));
    return {
      message: `Rendered '${clip.id}' (${clip.durationSec}s) with ${clip.providerUsed}.${clip.notice ? ` ${clip.notice}` : ""}`,
      clip
    };
  }

  if (name === "add_clip_to_timeline") {
    const clip = state.generations.find((g) => g.id === args.clipId);
    if (!clip) {
      throw new Error(`Clip '${args.clipId}' not found in generations.`);
    }
    const entry = { ...timelineEntry(clip, args.transition || "cut"), transitionLocked: Boolean(args.transition) };
    state.timeline.push(entry);
    saveState(state);
    return { added: entry, timelineLength: state.timeline.length };
  }

  if (name === "estimate_project_cost") {
    const numClips = Math.max(1, Number(args.numClips) || 10);
    const selected = VIDEO_MODELS.find((m) => m.id === args.modelId) || VIDEO_MODELS[0];
    return {
      numClips,
      selectedModel: {
        name: selected.name,
        costPerClipUsd: selected.costPerClipUsd,
        totalCostUsd: +(selected.costPerClipUsd * numClips).toFixed(2)
      },
      comparisons: {
        freeOpenWeightsTier: { model: "Wan 2.1 (1.3B Free) / LTX-Video Free", totalUsd: 0.0 },
        ultraCheapBestValue: { model: "Wan 2.2 14B MoE ($0.05/clip)", totalUsd: +(0.05 * numClips).toFixed(2) },
        fastestBudgetApi: { model: "LTX-Video 2.5 ($0.02/clip)", totalUsd: +(0.02 * numClips).toFixed(2) },
        legacyClosedProprietary: { model: "Legacy Closed Commercial Video APIs (~$1.20/clip)", totalUsd: +(1.2 * numClips).toFixed(2) }
      },
      savingsVsLegacyUsd: +((1.2 - selected.costPerClipUsd) * numClips).toFixed(2)
    };
  }

  if (name === "export_comfyui_workflow") {
    const compiled = compileDirectorPrompt(args);
    return buildComfyWorkflowJson(compiled, args);
  }

  if (name === "auto_patch_story_continuity") {
    return await performSceneRecognitionAndAutoPatch(args);
  }

  if (name === "stitch_full_movie") {
    return await performStitchFullMovie(args);
  }

  if (name === "generate_movie_from_script") {
    return await performScriptToFullMovie(args);
  }

  if (name === "surgical_scene_retake") {
    return await performSurgicalSceneRetake(args);
  }

  throw new Error(`Unknown MCP tool: ${name}`);
}

async function handleMcpJsonRpc(request) {
  if (!request || typeof request !== "object" || typeof request.method !== "string") {
    return { jsonrpc: "2.0", id: request?.id ?? null, error: { code: -32600, message: "Invalid Request" } };
  }
  const { jsonrpc = "2.0", id, method, params = {} } = request;

  try {
    if (method === "initialize") {
      return {
        jsonrpc,
        id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: {
            name: "dafeild-video-mcp",
            version: "2.2.0"
          },
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false }
          }
        }
      };
    }

    // Notifications never get a reply
    if (id === undefined) return null;

    if (method === "ping") return { jsonrpc, id, result: {} };

    if (method === "tools/list") {
      return {
        jsonrpc,
        id,
        result: {
          tools: MCP_TOOLS
        }
      };
    }

    if (method === "tools/call") {
      const toolName = params.name;
      const toolArgs = params.arguments || {};
      let output;
      try {
        output = await executeMcpTool(toolName, toolArgs);
      } catch (err) {
        // Per the MCP spec, tool failures are results the model can read, not protocol errors
        return { jsonrpc, id, result: { content: [{ type: "text", text: err.message }], isError: true } };
      }
      return {
        jsonrpc,
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(output, null, 2)
            }
          ],
          structuredContent: output,
          isError: false
        }
      };
    }

    if (method === "resources/list") {
      const state = loadState();
      return {
        jsonrpc,
        id,
        result: {
          resources: [
            {
              uri: "dafeild://models/catalog",
              name: "Dafeild AI Video Models Catalog (Google Flow, Free & Ultra-Cheap, up to 5m MP4)",
              mimeType: "application/json"
            },
            {
              uri: "dafeild://characters/soul-ids",
              name: `Soul ID Character Vault (${state.soulIds.length} profiles)`,
              mimeType: "application/json"
            },
            {
              uri: "dafeild://studio/generations",
              name: `Generated MP4 Video Clips (${state.generations.length} clips)`,
              mimeType: "application/json"
            }
          ]
        }
      };
    }

    if (method === "resources/read") {
      const state = loadState();
      const uri = params.uri;
      let data = {};
      if (uri === "dafeild://models/catalog" || uri === "dafield://models/catalog") data = VIDEO_MODELS;
      else if (uri === "dafeild://characters/soul-ids" || uri === "dafield://characters/soul-ids") data = state.soulIds;
      else if (uri === "dafeild://studio/generations" || uri === "dafield://studio/generations") data = state.generations;
      else return { jsonrpc, id, error: { code: -32002, message: `Resource not found: ${uri}` } };
      return {
        jsonrpc,
        id,
        result: {
          contents: [
            {
              uri,
              mimeType: "application/json",
              text: JSON.stringify(data, null, 2)
            }
          ]
        }
      };
    }

    return {
      jsonrpc,
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`
      }
    };
  } catch (err) {
    return {
      jsonrpc,
      id,
      error: {
        code: -32000,
        message: err.message || "Internal MCP Server error"
      }
    };
  }
}

if (require.main === module) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false
  });

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed);
      const res = await handleMcpJsonRpc(req);
      if (res) {
        process.stdout.write(JSON.stringify(res) + "\n");
      }
    } catch (err) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: " + err.message }
        }) + "\n"
      );
    }
  });
}

module.exports = {
  MCP_TOOLS,
  handleMcpJsonRpc,
  executeMcpTool,
  compileDirectorPrompt,
  buildComfyWorkflowJson,
  parseScriptBeats,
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
};
