/**
 * Dafeild Studio — spoken dialogue. Uses OpenAI speech when a key is available, otherwise the free
 * Kokoro voice model, which runs on this computer (about 90MB, downloaded on first use).
 */
const fs = require("fs");
const path = require("path");
const { serverEnv } = require("./paths");
const { getFfmpegBinary, probeMedia, runFfmpeg } = require("./ffmpeg-engine");

// id -> [Kokoro voice, OpenAI voice, label]
const VOICES = {
  female: ["af_heart", "nova", "Woman (American)"],
  male: ["am_michael", "onyx", "Man (American)"],
  "female-british": ["bf_emma", "shimmer", "Woman (British)"],
  "male-british": ["bm_george", "fable", "Man (British)"]
};
const MAX_CHARS = 500;
const LEAD_SEC = 0.4;

function pickVoice(voice, soulId) {
  if (VOICES[voice]) return voice;
  return /kaelen|marcus|male-/i.test(soulId || "") ? "male" : "female";
}

let kokoro = null;
async function kokoroSpeak(text, voice, file) {
  if (process.env.DAFEILD_OFFLINE === "1") throw new Error("Offline mode: the voice model is disabled.");
  if (process.env.DAFEILD_LOCAL_VOICE === "0") throw new Error("The free voice is off on this server. Add an OpenAI key to use speech.");
  kokoro ||= import("kokoro-js")
    .then(({ KokoroTTS }) => KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" }))
    .catch((err) => {
      kokoro = null;
      throw err.code === "ERR_MODULE_NOT_FOUND" ? new Error("The voice model is not installed. Run `npm install`.") : err;
    });
  const audio = await (await kokoro).generate(text, { voice: VOICES[voice][0] });
  await audio.save(file);
}

async function openaiSpeak(text, voice, file, key) {
  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "tts-1", voice: VOICES[voice][1], input: text, response_format: "wav" }),
    signal: AbortSignal.timeout(60000)
  });
  if (!res.ok) throw new Error(`OpenAI speech failed (HTTP ${res.status})`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

/** Writes the spoken line to a WAV file and returns which engine spoke it. */
async function speak({ text, voice, soulId, file, apiKeys = {} }) {
  const line = String(text || "").trim().slice(0, MAX_CHARS);
  if (!line) throw new Error("Type a line of dialogue first.");
  const chosen = pickVoice(voice, soulId);
  const key = apiKeys.openaiKey || serverEnv().OPENAI_API_KEY;
  if (key && process.env.DAFEILD_OFFLINE !== "1") {
    try {
      await openaiSpeak(line, chosen, file, key);
      return "OpenAI speech";
    } catch (err) {
      console.error(`${err.message}; using the local voice instead.`);
    }
  }
  await module.exports.localSpeak(line, chosen, file);
  return "Kokoro (on this computer)";
}

/**
 * Lays a spoken WAV over a clip, lowering the existing sound under it. A line slightly too long is
 * sped up (at most 1.35x). Returns when the speech ends and whether it had to be cut off.
 */
async function addVoiceTrack({ videoPath, voicePath, volume = 1 }) {
  if (!getFfmpegBinary()) throw new Error("FFmpeg is not available");
  const video = await probeMedia(videoPath);
  const length = (await probeMedia(voicePath, { audioOnly: true })).durationSec;
  const room = Math.max(0.5, video.durationSec - LEAD_SEC);
  const tempo = Math.min(1.35, Math.max(1, length / room));
  const end = Math.min(video.durationSec, LEAD_SEC + length / tempo);
  const level = Math.min(1, Math.max(0, Number.isFinite(Number(volume)) ? Number(volume) : 1));
  const voice = `[1:a]atempo=${tempo.toFixed(3)},volume=${level},aformat=sample_rates=48000:channel_layouts=stereo,adelay=${LEAD_SEC * 1000}:all=1`;
  const duck = `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,volume='if(between(t,${LEAD_SEC},${end.toFixed(2)}),0.3,1)':eval=frame[bg]`;
  const filter = video.hasAudio ? `${duck};${voice}[v];[bg][v]amix=inputs=2:duration=first:normalize=0[a]` : `${voice},apad[a]`;
  const out = path.join(path.dirname(videoPath), `${path.basename(videoPath, ".mp4")}-voiced.mp4`);
  await runFfmpeg(["-y", "-i", videoPath, "-i", voicePath, "-filter_complex", filter, "-map", "0:v", "-map", "[a]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", String(video.durationSec), "-movflags", "+faststart", out]);
  fs.renameSync(out, videoPath);
  return { speechEndSec: Math.round(end * 10) / 10, cut: length / tempo > room + 0.05 };
}

module.exports = { VOICES, MAX_CHARS, pickVoice, speak, addVoiceTrack, localSpeak: kokoroSpeak };
