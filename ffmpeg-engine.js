/**
 * DAFEILD Studio — Real FFmpeg H.264 (avc1 + yuv420p) & Stereo AAC Video Engine
 * 1. Processes & remuxes real Cloud GPU Diffusion Text-to-Video (.mp4) streams (LTX-Video / Wan 2.1)
 *    with extracted .jpg thumbnails and stereo AAC soundtracks.
 * 2. Uses atomic .tmp.mp4 writes so the HTTP Range server never reads a partial 0-byte file.
 * 3. Stitches multiple real H.264 .mp4 clips into a single Full Movie .MP4.
 */

const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const { buildAnimatic } = require("./animatic-engine");

let ffmpegPath = null;

/** FFMPEG_PATH, then the bundled ffmpeg-static binary, then an `ffmpeg` already on PATH. */
function getFfmpegBinary() {
  if (ffmpegPath) return ffmpegPath;
  let bundled = null;
  try {
    bundled = require("ffmpeg-static");
  } catch (_) {}
  for (const candidate of [process.env.FFMPEG_PATH, bundled]) {
    if (candidate && fs.existsSync(candidate)) return (ffmpegPath = candidate);
  }
  if (spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0) return (ffmpegPath = "ffmpeg");
  return null;
}

/** Reads duration, frame size and audio presence of a media file (ffmpeg-static ships no ffprobe). */
function probeMedia(file, { audioOnly = false } = {}) {
  const bin = getFfmpegBinary();
  if (!bin) return Promise.reject(new Error("FFmpeg is not available"));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["-hide_banner", "-i", file], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (c) => (err += c));
    child.on("error", reject);
    child.on("close", () => {
      const d = err.match(/Duration: (\d+):(\d+):([\d.]+)/);
      const v = err.match(/Video: .*?\b(\d{2,5})x(\d{2,5})\b/);
      if (!d || (!v && !audioOnly)) return reject(new Error(`Not a readable video: ${path.basename(file)}`));
      resolve({
        durationSec: +d[1] * 3600 + +d[2] * 60 + +d[3],
        width: v ? +v[1] : 0,
        height: v ? +v[2] : 0,
        hasAudio: /Stream #.*Audio:/.test(err)
      });
    });
  });
}

let tmpCounter = 0;
const tmpFor = (dest, ext = "mp4") => `${dest}.${process.pid}-${Date.now()}-${tmpCounter++}.tmp.${ext}`;
/** Frame size for an aspect ratio; quality "master" is 1080p, anything else 720p. */
function dimsFor(aspectRatio, quality) {
  const [w, h] = aspectRatio === "9:16" ? [720, 1280] : aspectRatio === "1:1" ? [960, 960] : [1280, 720];
  const k = quality === "master" ? 1.5 : 1;
  return { w: w * k, h: h * k };
}
const fitFilter = (w, h) =>
  `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p`;
const H264 = ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "44100", "-ac", "2", "-b:a", "160k", "-movflags", "+faststart"];

/** Runs FFmpeg into a temp file and moves it into place only on success. */
async function encodeTo(destMp4Path, args, timeoutMs) {
  const tmp = tmpFor(destMp4Path);
  try {
    await runFfmpeg([...args, tmp], timeoutMs);
    atomicMove(tmp, destMp4Path);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Long clips are one short seamless cycle repeated without re-encoding, so 5 minutes renders in seconds. */
function planCycle(durationSec) {
  const total = Math.max(1, Math.min(300, Number(durationSec) || 6));
  const loops = Math.ceil(total / 20);
  return { total, loops, cycleSec: total / loops };
}

async function repeatInto(cyclePath, destMp4Path, loops, total) {
  await encodeTo(destMp4Path, ["-y", "-stream_loop", String(loops - 1), "-i", cyclePath, "-t", String(total), "-c", "copy", "-movflags", "+faststart"], 120000);
}

function runFfmpeg(args, timeoutMs = 120000) {
  const bin = getFfmpegBinary();
  if (!bin) {
    return Promise.reject(new Error("FFmpeg is not available. Run `npm install`, or set FFMPEG_PATH."));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`FFmpeg timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ ok: true, stderr });
      } else {
        // The first complaint names the cause; the tail is only its consequences
        const cause = stderr.split("\n").find((l) => /error|invalid|no such|not (match|found)|constant/i.test(l) && !/^\s*(lib|config)/.test(l));
        reject(new Error(`FFmpeg failed (code ${code}): ${(cause || stderr.slice(-300)).trim()}`));
      }
    });
  });
}

function atomicMove(tmpPath, destPath) {
  if (fs.existsSync(tmpPath)) {
    try {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    } catch (_) {}
    fs.renameSync(tmpPath, destPath);
  }
}

/**
 * Action-Matched Auto Sound FX / Foley Profile Detector:
 * Analyzes prompt keywords and synthesizes matching stereo cinematic foley + score with ZERO gabble.
 */
function buildCinematicAudioLavfi(durationSec = 8, promptText = "") {
  const d = Math.max(1, Math.min(30, Number(durationSec || 8)));
  const p = String(promptText || "").toLowerCase();

  // Base warm cinematic drone (A1 55Hz + E2 82.5Hz) shaped by smooth envelope
  let baseL = "0.22*sin(2*PI*55.0*t)*sin(PI*t/" + d + ")+0.11*sin(2*PI*82.5*t)*sin(PI*t/" + d + ")";
  let baseR = "0.22*sin(2*PI*55.1*t)*sin(PI*t/" + d + ")+0.11*sin(2*PI*82.6*t)*sin(PI*t/" + d + ")";

  if (/\b(rain|storm|thunder|wet|puddle|alley|neon)\b/.test(p)) {
    // Soft rain/thunder swell + warm noir chord
    baseL += "+0.04*sin(2*PI*110.0*t)*(0.6+0.4*sin(2*PI*0.18*t))";
    baseR += "+0.04*sin(2*PI*110.3*t)*(0.6+0.4*cos(2*PI*0.18*t))";
  } else if (/\b(car|chase|rover|engine|drift|speed|race|spaceship|rocket|jet)\b/.test(p)) {
    // Low mechanical engine purr (38Hz + 76Hz) + kinetic pulse
    baseL += "+0.10*sin(2*PI*38.0*t)+0.05*sin(2*PI*76.0*t)*(0.7+0.3*sin(2*PI*1.2*t))";
    baseR += "+0.10*sin(2*PI*38.2*t)+0.05*sin(2*PI*76.3*t)*(0.7+0.3*cos(2*PI*1.2*t))";
  } else if (/\b(watch|clock|gear|horology|tick|tourbillon|aurum)\b/.test(p)) {
    // Precision crystalline chime harmonic (220Hz + 440Hz soft shimmer)
    baseL += "+0.05*sin(2*PI*220.0*t)*exp(-2*mod(t,1))+0.02*sin(2*PI*440.0*t)*exp(-4*mod(t,1))";
    baseR += "+0.05*sin(2*PI*220.0*t)*exp(-2*mod(t,1))+0.02*sin(2*PI*440.5*t)*exp(-4*mod(t,1))";
  } else if (/\b(ocean|sea|water|waterfall|wave|beach|river)\b/.test(p)) {
    // Rolling surf swell (0.16Hz slow tide wave)
    baseL += "+0.08*sin(2*PI*110.0*t)*(0.5+0.5*sin(2*PI*0.16*t))";
    baseR += "+0.08*sin(2*PI*110.2*t)*(0.5+0.5*cos(2*PI*0.16*t))";
  } else {
    baseL += "+0.04*sin(2*PI*110.0*t)";
    baseR += "+0.04*sin(2*PI*110.2*t)";
  }

  return `aevalsrc='${baseL}|${baseR}':s=44100:d=${d}`;
}

/**
 * Normalizes a video returned by an AI provider to 24fps H.264 + stereo AAC at the scene's aspect
 * ratio and extracts a thumbnail. The provider's own audio is kept; silent videos get a synthesized bed.
 */
async function processRawDiffusionVideo({
  rawMp4Path,
  destMp4Path,
  destJpgPath,
  lutId = "arri-logc3",
  aspectRatio = "2.39:1",
  quality,
  prompt = ""
}) {
  const info = await probeMedia(rawMp4Path);
  const { w, h } = dimsFor(aspectRatio, quality);
  const args = ["-y", "-i", rawMp4Path];
  if (!info.hasAudio) args.push("-f", "lavfi", "-i", buildCinematicAudioLavfi(Math.min(30, info.durationSec), prompt));
  args.push(
    "-vf", `${fitFilter(w, h)},${buildLutFilter(lutId, aspectRatio, h)},format=yuv420p`,
    "-map", "0:v:0", "-map", info.hasAudio ? "0:a:0" : "1:a:0", "-af", "apad",
    "-t", String(info.durationSec), ...H264
  );
  await encodeTo(destMp4Path, args, 180000);
  if (rawMp4Path !== destMp4Path) fs.rmSync(rawMp4Path, { force: true });
  if (destJpgPath) await extractThumbnail(destMp4Path, destJpgPath);
  return { destMp4Path, destJpgPath, durationSec: info.durationSec };
}

async function extractThumbnail(mp4Path, jpgPath, atSec = 0.25) {
  const tmp = tmpFor(jpgPath, "jpg");
  await runFfmpeg(["-y", "-ss", String(atSec), "-i", mp4Path, "-frames:v", "1", "-q:v", "3", tmp], 25000);
  atomicMove(tmp, jpgPath);
}

function buildLutFilter(lutId = "kodak-2383", aspectRatio = "2.39:1", height = 720) {
  let colorFilter = "eq=contrast=1.06:saturation=1.08";
  if (lutId === "cyber-teal-amber") {
    colorFilter = "colorbalance=rs=-0.06:gs=0.02:bs=0.10:rh=0.08:gh=0.03:bh=-0.06,eq=contrast=1.12:saturation=1.16";
  } else if (lutId === "bleach-bypass") {
    colorFilter = "eq=contrast=1.22:saturation=0.65:brightness=-0.02";
  } else if (lutId === "solarpunk-gold") {
    colorFilter = "colorbalance=rm=0.06:gm=0.03:bm=-0.05:rh=0.08:gh=0.05:bh=-0.06,eq=contrast=1.06:saturation=1.14";
  } else if (lutId === "arri-logc3") {
    colorFilter = "eq=contrast=1.02:saturation=0.98";
  }

  if (aspectRatio === "2.39:1") {
    const barH = Math.round(height * 0.11);
    return `${colorFilter},drawbox=x=0:y=0:w=iw:h=${barH}:color=black:t=fill,drawbox=x=0:y=ih-${barH}:w=iw:h=${barH}:color=black:t=fill`;
  }
  return colorFilter;
}

/**
 * Encodes one still image, or a cross-fade between several (first frame -> last frame), as an MP4.
 * Stills are held, never zoomed.
 */
async function encodeRealH264Mp4FromFrames({
  framePaths = [],
  destMp4Path,
  durationSec = 8,
  lutId = "kodak-2383",
  aspectRatio = "2.39:1",
  quality,
  prompt = ""
}) {
  const frames = framePaths.filter((p) => p && fs.existsSync(p));
  if (frames.length === 0) throw new Error("No valid keyframe images found for encoding");
  const { w, h } = dimsFor(aspectRatio, quality);
  // A single held frame can repeat; a transition must play once across the full length.
  const { total, loops, cycleSec } = frames.length === 1 ? planCycle(durationSec) : { ...planCycle(durationSec), loops: 1, cycleSec: planCycle(durationSec).total };
  const fade = frames.length > 1 ? Math.min(2, total / (frames.length * 2)) : 0;
  const seg = (cycleSec + fade * (frames.length - 1)) / frames.length;
  const args = ["-y"];
  frames.forEach((p) => args.push("-loop", "1", "-framerate", "24", "-t", seg.toFixed(3), "-i", p));
  args.push("-f", "lavfi", "-i", buildCinematicAudioLavfi(Math.min(30, cycleSec), prompt));
  const filters = frames.map((_, i) => `[${i}:v]${fitFilter(w, h)},settb=AVTB[v${i}]`);
  let label = "v0";
  for (let i = 1; i < frames.length; i++) {
    filters.push(`[${label}][v${i}]xfade=transition=fade:duration=${fade.toFixed(3)}:offset=${(i * (seg - fade)).toFixed(3)}[x${i}]`);
    label = `x${i}`;
  }
  filters.push(`[${label}]${buildLutFilter(lutId, aspectRatio, h)},format=yuv420p[vout]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-map", `${frames.length}:a`, "-af", `aloop=loop=-1:size=${Math.round(Math.min(30, cycleSec) * 44100)}`, "-t", cycleSec.toFixed(3), ...H264);
  const cyclePath = loops > 1 ? tmpFor(destMp4Path, "cycle.mp4") : destMp4Path;
  try {
    await encodeTo(cyclePath, args, 60000 + cycleSec * 2000);
    if (loops > 1) await repeatInto(cyclePath, destMp4Path, loops, total);
  } finally {
    if (loops > 1) fs.rmSync(cyclePath, { force: true });
  }
  return { destMp4Path, durationSec: total };
}

/** Renders the local, non-AI animatic preview for a prompt (see animatic-engine.js). */
async function encodeAnimaticMp4({
  destMp4Path,
  destJpgPath = null,
  durationSec = 6,
  aspectRatio = "2.39:1",
  quality,
  lutId = "kodak-2383",
  prompt = "",
  cameraStack = [],
  cameraIntensity = 0.85,
  vfxId = "none",
  hasCharacter = false,
  seed = 1
}) {
  const { w, h } = dimsFor(aspectRatio, quality);
  const { total, loops, cycleSec } = planCycle(durationSec);
  const scene = buildAnimatic({ prompt, width: w, height: h, cycleSec, loops, cameraStack, cameraIntensity, vfxId, hasCharacter, seed });
  const cyclePath = loops > 1 ? tmpFor(destMp4Path, "cycle.mp4") : destMp4Path;
  try {
    await encodeTo(cyclePath, [
      "-y", ...scene.inputs,
      "-f", "lavfi", "-i", buildCinematicAudioLavfi(cycleSec, prompt),
      "-filter_complex", `${scene.filters.join(";")};[${scene.label}]${buildLutFilter(lutId, aspectRatio, h)},format=yuv420p[vout]`,
      "-map", "[vout]", "-map", `${scene.inputCount}:a`, "-af", "apad", "-t", cycleSec.toFixed(3), ...H264
    ], 180000);
    if (loops > 1) await repeatInto(cyclePath, destMp4Path, loops, total);
  } finally {
    scene.cleanup();
    if (loops > 1) fs.rmSync(cyclePath, { force: true });
  }
  if (destJpgPath) await extractThumbnail(destMp4Path, destJpgPath, Math.min(1, total / 2));
  return { destMp4Path, durationSec: total };
}

const XFADES = {
  crossfade: "fade",
  "cross-dissolve": "fade",
  "whip-stitch": "slideleft",
  "flash-frame": "fadewhite",
  wipeleft: "wipeleft",
  wiperight: "wiperight",
  circleopen: "circleopen"
};

/**
 * Joins clips into one movie, honouring each clip's trimIn/trimOut and the transition into it.
 * clips: [{ path, trimIn?, trimOut?, transition? }]
 */
async function stitchRealH264MovieMp4({ clips = [], destMp4Path }) {
  if (clips.length === 0) throw new Error("No clips to stitch");
  const infos = await Promise.all(clips.map((c) => probeMedia(c.path)));
  const { width: w, height: h } = infos[0];
  const args = ["-y"];
  const filters = [];
  const lengths = clips.map((clip, i) => {
    const full = infos[i].durationSec;
    const start = Math.min(Math.max(0, Number(clip.trimIn) || 0), Math.max(0, full - 0.5));
    const end = Math.min(Number(clip.trimOut) || full, full);
    const len = Math.max(0.5, end - start);
    args.push("-ss", start.toFixed(3), "-t", len.toFixed(3), "-i", clip.path);
    filters.push(`[${i}:v]${fitFilter(w, h)},tpad=stop_mode=clone:stop_duration=1,trim=duration=${len.toFixed(3)},setpts=PTS-STARTPTS,fps=24,settb=AVTB[v${i}]`);
    const source = infos[i].hasAudio ? `[${i}:a]` : "anullsrc=r=44100:cl=stereo,";
    filters.push(`${source}aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,apad,atrim=duration=${len.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
    return len;
  });
  let total = lengths[0];
  let [v, a] = ["v0", "a0"];
  for (let i = 1; i < clips.length; i++) {
    const effect = XFADES[clips[i].transition];
    const overlap = effect ? Math.min(0.6, lengths[i] / 3, lengths[i - 1] / 3) : 0;
    if (effect) {
      filters.push(`[${v}][v${i}]xfade=transition=${effect}:duration=${overlap.toFixed(3)}:offset=${(total - overlap).toFixed(3)}[vj${i}]`);
      filters.push(`[${a}][a${i}]acrossfade=d=${overlap.toFixed(3)}[aj${i}]`);
    } else {
      filters.push(`[${v}][${a}][v${i}][a${i}]concat=n=2:v=1:a=1[vc${i}][aj${i}]`, `[vc${i}]fps=24,settb=AVTB[vj${i}]`);
    }
    total += lengths[i] - overlap;
    [v, a] = [`vj${i}`, `aj${i}`];
  }
  args.push("-filter_complex", filters.join(";"), "-map", `[${v}]`, "-map", `[${a}]`, ...H264);
  await encodeTo(destMp4Path, args, 120000 + total * 2000);
  return { destMp4Path, clipsStitched: clips.length, totalDurationSec: (await probeMedia(destMp4Path)).durationSec };
}

/**
 * Replaces only [startSec, endSec] of a clip with new footage. The picture outside the window and
 * the whole original soundtrack are kept.
 */
async function spliceSegmentMp4({ baseMp4Path, segmentMp4Path, startSec, endSec, destMp4Path }) {
  const base = await probeMedia(baseMp4Path);
  const window = (endSec - startSec).toFixed(3);
  const fit = fitFilter(base.width, base.height);
  const parts = [];
  const labels = [];
  if (startSec > 0) {
    parts.push(`[0:v]trim=0:${startSec},setpts=PTS-STARTPTS,${fit}[head]`);
    labels.push("[head]");
  }
  parts.push(`[1:v]${fit},tpad=stop_mode=clone:stop_duration=${window},trim=duration=${window},setpts=PTS-STARTPTS[patch]`);
  labels.push("[patch]");
  if (endSec < base.durationSec - 0.05) {
    parts.push(`[0:v]trim=start=${endSec},setpts=PTS-STARTPTS,${fit}[tail]`);
    labels.push("[tail]");
  }
  parts.push(`${labels.join("")}concat=n=${labels.length}:v=1:a=0[vout]`);
  await encodeTo(destMp4Path, [
    "-y", "-i", baseMp4Path, "-i", segmentMp4Path,
    "-filter_complex", parts.join(";"),
    "-map", "[vout]", "-map", "0:a?", ...H264
  ], 120000 + base.durationSec * 2000);
}

/** Real 9:16 vertical crop (center crop, scaled to 1080x1920) of an existing MP4. */
async function cropToVerticalMp4({ srcMp4Path, destMp4Path }) {
  const info = await probeMedia(srcMp4Path);
  await encodeTo(destMp4Path, [
    "-y", "-i", srcMp4Path,
    "-vf", "crop='min(iw,ih*9/16)':ih,scale=1080:1920,setsar=1",
    ...H264, "-preset", "veryfast", "-crf", "20"
  ], 120000 + info.durationSec * 3000);
  return { destMp4Path };
}

/** Real trailer: an equal slice of each clip, joined into one MP4 of at most totalSec. */
async function buildTrailerMp4({ clipMp4Paths = [], destMp4Path, totalSec = 15 }) {
  const paths = clipMp4Paths.filter((p) => p && fs.existsSync(p)).slice(0, totalSec);
  if (paths.length === 0) throw new Error("No valid clips for trailer");
  const per = totalSec / paths.length;
  await stitchRealH264MovieMp4({ clips: paths.map((p) => ({ path: p, trimOut: per, transition: "cut" })), destMp4Path });
  return { destMp4Path, clipsUsed: paths.length };
}

module.exports = {
  getFfmpegBinary,
  probeMedia,
  runFfmpeg,
  extractThumbnail,
  processRawDiffusionVideo,
  encodeRealH264Mp4FromFrames,
  encodeAnimaticMp4,
  stitchRealH264MovieMp4,
  spliceSegmentMp4,
  cropToVerticalMp4,
  buildTrailerMp4
};
