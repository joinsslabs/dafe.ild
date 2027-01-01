const h = require("./helpers"); // first: temp dirs, offline
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { spawnSync } = require("child_process");
const voice = require("../voice-engine");
const { getFfmpegBinary, probeMedia } = require("../ffmpeg-engine");
const { renderClip, performSurgicalSceneRetake, updateState } = require("../mcp-server");

const fakeVoice = (seconds) => async (text, voiceId, file) => {
  const r = spawnSync(getFfmpegBinary(), ["-y", "-v", "error", "-f", "lavfi", "-i", `sine=f=3000:d=${seconds}`, file]);
  assert.strictEqual(r.status, 0);
};
/** Loudness (dB) of the 3kHz "speech" tone between two times. */
function toneLevel(file, from, to) {
  const { stderr } = spawnSync(getFfmpegBinary(), ["-ss", String(from), "-t", String(to - from), "-i", file, "-af", "highpass=f=2700,lowpass=f=3300,volumedetect", "-f", "null", "-"]);
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(String(stderr))[1]);
}
const fileOf = (clip) => path.join(h.renders, path.basename(clip.videoUrl));

test("a line of dialogue is audible in the clip, at the time it should be", async () => {
  voice.localSpeak = fakeVoice(1.5);
  const clip = await renderClip({ prompt: "a quiet harbour", durationSec: 5, dialogueText: "Hello there." });
  assert.ok(clip.speech, clip.notice);
  assert.deepStrictEqual([clip.speech.speechEndSec, clip.speech.cut], [1.9, false]);
  const file = fileOf(clip);
  assert.ok(toneLevel(file, 0.6, 1.6) > toneLevel(file, 3, 4.5) + 15);
  assert.ok(Math.abs((await probeMedia(file)).durationSec - 5) < 0.3);

  updateState((s) => s.generations.unshift(clip));
  await performSurgicalSceneRetake({ clipId: clip.id, startSec: 0, endSec: 3, retakeInstruction: "at dusk" });
  assert.ok(toneLevel(file, 0.6, 1.6) > toneLevel(file, 3.5, 4.5) + 15, "a retake over the line keeps it spoken");
});

test("a line longer than the clip is reported as cut off", async () => {
  voice.localSpeak = fakeVoice(9);
  const clip = await renderClip({ prompt: "a quiet harbour", durationSec: 3, dialogueText: "A very long speech." });
  assert.strictEqual(clip.speech.cut, true);
  assert.match(clip.notice, /cut off/);
});

test("a voice failure keeps the video and says why; voices follow the character", async () => {
  voice.localSpeak = async () => { throw new Error("no voice model"); };
  const clip = await renderClip({ prompt: "a quiet harbour", durationSec: 3, dialogueText: "Hi." });
  assert.strictEqual(clip.speech, null);
  assert.match(clip.notice, /not spoken. no voice model/);
  assert.strictEqual(voice.pickVoice("", "soul-kaelen"), "male");
  assert.strictEqual(voice.pickVoice("", "soul-elara"), "female");
  assert.strictEqual(voice.pickVoice("female-british", "soul-kaelen"), "female-british");
});
