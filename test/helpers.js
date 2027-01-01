// Must be required before any app module: points the studio at throwaway folders and keeps it offline.
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawnSync } = require("child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dafeild-test-"));
process.env.DAFEILD_DATA_DIR = path.join(root, "data");
process.env.DAFEILD_RENDERS_DIR = path.join(root, "renders");
process.env.DAFEILD_OFFLINE = "1";
for (const k of ["GEMINI_API_KEY", "OPENAI_API_KEY", "RUNWAY_API_KEY", "FAL_KEY", "REPLICATE_API_TOKEN", "HF_TOKEN", "COMFYUI_URL", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "DAFEILD_ACCOUNTS", "DAFEILD_SIGNUP"]) delete process.env[k];
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));

const { getFfmpegBinary } = require("../ffmpeg-engine");

/** Average [r,g,b] and per-pixel spread of the frame at a given time. */
function frameAt(file, sec) {
  const { stdout } = spawnSync(getFfmpegBinary(), ["-v", "error", "-ss", String(sec), "-i", file, "-frames:v", "1", "-vf", "scale=64:36", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  if (stdout.length !== 64 * 36 * 3) throw new Error(`no frame at ${sec}s in ${file}`);
  const avg = [0, 1, 2].map((c) => stdout.filter((_, i) => i % 3 === c).reduce((a, b) => a + b, 0) / (64 * 36));
  const mean = (avg[0] + avg[1] + avg[2]) / 3;
  return { px: stdout, avg, contrast: Math.sqrt(stdout.reduce((a, b) => a + (b - mean) ** 2, 0) / stdout.length) };
}
const difference = (a, b) => a.px.reduce((sum, v, i) => sum + Math.abs(v - b.px[i]), 0) / a.px.length;

function solidClip(file, color, seconds, { size = "1280x720", audio = true } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const args = ["-y", "-v", "error", "-f", "lavfi", "-i", `color=${color}:s=${size}:r=24:d=${seconds}`];
  if (audio) args.push("-f", "lavfi", "-i", `sine=d=${seconds}`, "-shortest");
  const r = spawnSync(getFfmpegBinary(), [...args, "-pix_fmt", "yuv420p", file]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  return file;
}

/** Starts a local HTTP server; handler(req, bodyBuffer, res). */
async function serve(t, handler) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c)).on("end", () => handler(req, Buffer.concat(chunks), res));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

module.exports = { root, renders: process.env.DAFEILD_RENDERS_DIR, frameAt, difference, solidClip, serve };
