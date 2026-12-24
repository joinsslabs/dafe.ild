/**
 * Dafeild Studio — Local Animatic Renderer
 *
 * Used when no AI video provider is available. It is NOT AI video: it reads keywords from the
 * prompt (place, time of day, weather, subject), draws layered scenery in plain JavaScript and
 * lets FFmpeg animate the layers with parallax driven by the selected camera moves. The result is
 * a moving storyboard preview, so timing, framing, stitching and export can all be worked on
 * before spending GPU quota.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { CAMERA_PRESETS } = require("./catalog");

const FPS = 24;
const OVERSCAN_X = 1.4;
const OVERSCAN_Y = 1.3;

// ---------- tiny RGBA raster + PNG writer ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}

class Raster {
  constructor(w, h) {
    this.w = Math.round(w);
    this.h = Math.round(h);
    this.px = Buffer.alloc(this.w * this.h * 4);
  }
  blend(x, y, [r, g, b], a = 1) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 4;
    const p = this.px;
    const da = p[i + 3] / 255;
    const oa = a + da * (1 - a);
    p[i] = (r * a + p[i] * da * (1 - a)) / oa;
    p[i + 1] = (g * a + p[i + 1] * da * (1 - a)) / oa;
    p[i + 2] = (b * a + p[i + 2] * da * (1 - a)) / oa;
    p[i + 3] = oa * 255;
  }
  rect(x, y, w, h, color, a = 1) {
    const x1 = Math.min(this.w, Math.round(x + w));
    const y1 = Math.min(this.h, Math.round(y + h));
    for (let yy = Math.max(0, Math.round(y)); yy < y1; yy++)
      for (let xx = Math.max(0, Math.round(x)); xx < x1; xx++) this.blend(xx, yy, color, a);
  }
  /** Ellipse with a soft edge; soft=1 fades all the way from the centre (glow). */
  ellipse(cx, cy, rx, ry, color, a = 1, soft = 0.04) {
    for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(this.h - 1, cy + ry); y++)
      for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(this.w - 1, cx + rx); x++) {
        const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
        if (d < 1) this.blend(x, y, color, a * Math.min(1, (1 - d) / soft) ** (soft > 0.5 ? 2 : 1));
      }
  }
  ring(cx, cy, r, width, color, a = 1) {
    const outer = r + width;
    for (let y = Math.floor(cy - outer); y <= cy + outer; y++)
      for (let x = Math.floor(cx - outer); x <= cx + outer; x++) {
        const edge = width / 2 - Math.abs(Math.hypot(x - cx, y - cy) - r);
        if (edge > 0) this.blend(x, y, color, a * Math.min(1, edge));
      }
  }
  polygon(pts, color, a = 1) {
    const ys = pts.map((p) => p[1]);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(this.h - 1, Math.max(...ys)); y++) {
      const hits = [];
      pts.forEach(([x1, y1], i) => {
        const [x2, y2] = pts[(i + 1) % pts.length];
        if (y1 <= y !== y2 <= y) hits.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      });
      hits.sort((p, q) => p - q);
      for (let i = 0; i + 1 < hits.length; i += 2)
        for (let x = Math.max(0, Math.round(hits[i])); x < Math.min(this.w, hits[i + 1]); x++) this.blend(x, y, color, a);
    }
  }
  vGradient(stops, y0 = 0, y1 = this.h) {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(this.h, y1); y++)
      this.rect(0, y, this.w, 1, mixStops(stops, (y - y0) / (y1 - y0)));
  }
  /** Fill everything below height(x). */
  ground(height, color, a = 1) {
    for (let x = 0; x < this.w; x++) this.rect(x, height(x), 1, this.h, color, a);
  }
  writePng(file) {
    const raw = Buffer.alloc((this.w * 4 + 1) * this.h);
    for (let y = 0; y < this.h; y++) this.px.copy(raw, y * (this.w * 4 + 1) + 1, y * this.w * 4, (y + 1) * this.w * 4);
    const head = Buffer.alloc(13);
    head.writeUInt32BE(this.w, 0);
    head.writeUInt32BE(this.h, 4);
    head.set([8, 6, 0, 0, 0], 8);
    fs.writeFileSync(file, Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", head),
      pngChunk("IDAT", zlib.deflateSync(raw, { level: 1 })),
      pngChunk("IEND", Buffer.alloc(0))
    ]));
  }
}

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function mixStops(stops, t) {
  const p = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  return mix(stops[i], stops[i + 1], p - i);
}
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- prompt -> scene description ----------
const has = (text, words) => new RegExp(`\\b(?:${words})`, "i").test(text);

function analyzePrompt(prompt = "", { vfxId = "none", hasCharacter = false } = {}) {
  const p = String(prompt);
  const place = has(p, "watch|tourbillon|chronometer|gears?\\b|horology|clockwork") ? "macro"
    : has(p, "space\\b|spaceship|planet|galaxy|orbit(?:al)? station|asteroid|nebula|astronaut|mars\\b") ? "space"
    : has(p, "conservatory|solarpunk|biodome|above (?:the |golden )?clouds|sky city|floating") ? "sky"
    : has(p, "city|tokyo|alley|street|neon|cyberpunk|rooftop|downtown|skyscraper|urban") ? "city"
    : has(p, "ocean|sea\\b|beach|waves?\\b|island|ship\\b|sail|coast|lake") ? "ocean"
    : has(p, "desert|dunes?\\b|salt flats?|sahara|rover|canyon") ? "desert"
    : has(p, "forest|jungle|trees?\\b|woods\\b|woodland") ? "forest"
    : "hills";
  const time = has(p, "sunset|sunrise|golden|dusk|twilight|dawn") ? "golden"
    : has(p, "night|midnight|moonl|neon|cyberpunk|noir|dark|stars") || place === "space" || place === "macro" ? "night"
    : "day";
  const weather = vfxId === "zero-g-rain" || has(p, "rain|storm|drizzle") ? "rain"
    : has(p, "snow|blizzard|winter|arctic") ? "snow"
    : vfxId === "ember-storm" || vfxId === "liquid-gold" || has(p, "embers?\\b|sparks?\\b|fire|explosion|volcano") ? "embers"
    : has(p, "dust|firefl|god rays|particles") || place === "macro" ? "motes"
    : null;
  const subject = place === "macro" ? "gear"
    : has(p, "cars?\\b|rover|truck|racing|motorbike|vehicle|chase") ? "vehicle"
    : hasCharacter || has(p, "man\\b|woman|girl|boy\\b|person|people|detective|warrior|astronaut|he\\b|she\\b|they\\b|kaelen|elara|hero") ? "person"
    : null;
  return { place, time, weather, subject };
}

const SKIES = {
  night: ["#05060f", "#101a3a", "#2b2350"],
  golden: ["#27304f", "#b0567a", "#ffb765"],
  day: ["#2f6fb0", "#79b2dc", "#dcecf2"]
};
const hazeOf = { night: hex("#2b2f5c"), golden: hex("#c9785f"), day: hex("#a9c6d6") };
const inkOf = { night: hex("#070912"), golden: hex("#24182c"), day: hex("#20313a") };

function drawLayers(scene, W, H, seed) {
  const rand = rng(seed);
  const LW = W * OVERSCAN_X;
  const LH = H * OVERSCAN_Y;
  const u = Math.min(W, H) / 720;
  const horizon = LH * 0.62;
  const { place, time } = scene;
  const haze = hazeOf[time];
  const ink = inkOf[time];
  const NEON = ["#ff2e88", "#19d3f3", "#ffb020", "#8a5cff"].map(hex);
  const ridge = (base, amp, len) => {
    const o = [0, 1, 2].map(() => rand() * 9);
    return (x) => base - amp * (Math.sin(x / len + o[0]) * 0.55 + Math.sin(x / (len * 0.43) + o[1]) * 0.3 + Math.sin(x / (len * 0.17) + o[2]) * 0.15);
  };

  // --- back: sky ---
  const back = new Raster(LW, LH);
  const sky = place === "macro" ? ["#08070b", "#1c1418", "#3a2418"] : place === "space" ? ["#020308", "#0a0a20", "#1a1038"] : SKIES[time];
  back.vGradient(sky.map(hex), 0, ["macro", "space", "sky"].includes(place) ? LH : horizon * 1.1);
  if (time === "night" && place !== "macro")
    for (let i = 0; i < 320; i++) back.ellipse(rand() * LW, rand() * (place === "space" ? LH : horizon * 0.8), (0.8 + rand() * 1.6) * u, (0.8 + rand() * 1.6) * u, [230, 235, 255], 0.3 + rand() * 0.6, 0.8);
  if (place === "space") {
    back.ellipse(LW * 0.66, LH * 0.42, 330 * u, 330 * u, hex("#5a7dff"), 0.25, 1);
    back.ellipse(LW * 0.66, LH * 0.42, 190 * u, 190 * u, hex("#3d5fae"), 1, 0.02);
    back.ellipse(LW * 0.63, LH * 0.38, 150 * u, 150 * u, hex("#a7c4ff"), 0.6, 1);
  } else if (place !== "macro") {
    const cx = LW * (0.35 + rand() * 0.3);
    const cy = time === "golden" ? horizon * 0.86 : horizon * 0.42;
    const orb = time === "night" ? hex("#dfe6ff") : hex("#fff1c4");
    back.ellipse(cx, cy, 340 * u, 340 * u, orb, time === "night" ? 0.22 : 0.55, 1);
    back.ellipse(cx, cy, 46 * u, 46 * u, orb, 1, 0.06);
  } else {
    back.ellipse(LW / 2, LH / 2, 520 * u, 420 * u, hex("#d08a4a"), 0.45, 1);
  }

  // --- mid: scenery in the distance ---
  const mid = new Raster(LW, LH);
  const midInk = mix(ink, haze, 0.55);
  if (place === "city") {
    mid.rect(0, horizon - 90 * u, LW, 140 * u, NEON[0], 0.12);
    for (let x = 0; x < LW; ) {
      const w = (38 + rand() * 70) * u;
      const h = (130 + rand() * 260) * u;
      mid.rect(x, horizon - h, w + 1, LH, midInk);
      for (let wy = horizon - h + 10 * u; wy < horizon - 8 * u; wy += 13 * u)
        for (let wx = x + 6 * u; wx < x + w - 8 * u; wx += 11 * u)
          if (rand() < (time === "day" ? 0.12 : 0.34)) mid.rect(wx, wy, 5 * u, 7 * u, rand() < 0.8 ? hex("#ffd98a") : NEON[1], 0.75);
      x += w;
    }
  } else if (place === "sky") {
    for (let i = 0; i < 46; i++) mid.ellipse(rand() * LW, horizon + (rand() * 0.5 - 0.02) * LH * 0.6, (110 + rand() * 190) * u, (34 + rand() * 46) * u, mix([255, 244, 232], haze, 0.35), 0.75, 0.9);
  } else if (place === "macro") {
    [[0.28, 0.36, 150], [0.74, 0.3, 190], [0.8, 0.74, 130], [0.2, 0.78, 170]].forEach(([x, y, r]) => drawGear(mid, LW * x, LH * y, r * u, hex("#5b3a26")));
  } else if (place !== "space") {
    mid.ground(ridge(horizon - 70 * u, (place === "desert" || place === "ocean" ? 34 : 90) * u, 210 * u), midInk);
  }

  // --- near: ground and foreground ---
  const near = new Raster(LW, LH);
  if (place === "city") {
    near.vGradient([mix(ink, haze, 0.35), ink], horizon, LH);
    const signs = [];
    for (const side of [0, 1])
      for (let i = 0; i < 3; i++) {
        const w = (130 - i * 26) * u;
        const x = side ? LW * 0.9 - i * 92 * u : LW * 0.1 - w + i * 92 * u;
        near.rect(x, horizon - (560 - i * 110) * u, w, LH, mix(ink, haze, i * 0.1));
        const c = NEON[Math.floor(rand() * NEON.length)];
        const sy = horizon - (250 + rand() * 130 - i * 40) * u;
        const sx = x + w * 0.35;
        near.ellipse(sx + 14 * u, sy + 45 * u, 110 * u, 130 * u, c, 0.35, 1);
        near.rect(sx, sy, 26 * u, 90 * u, c, 0.95);
        for (let k = 0; k < 4; k++) near.rect(sx + 6 * u, sy + (9 + k * 20) * u, 14 * u, 9 * u, [255, 255, 255], 0.85);
        signs.push([sx + 13 * u, c]);
      }
    signs.forEach(([sx, c]) => { // reflections in the wet street
      for (let k = 0; k < 16; k++) near.ellipse(sx + (rand() - 0.5) * 50 * u, horizon + (20 + k * 17) * u, (36 + rand() * 40) * u, 5 * u, c, 0.32 * (1 - k / 18), 0.9);
    });
  } else if (place === "ocean") {
    near.vGradient([mix(haze, hex("#1c5b78"), 0.6), mix(ink, hex("#0b2f45"), 0.7)], horizon, LH);
    for (let i = 0; i < 240; i++) {
      const d = rand() ** 1.6;
      near.ellipse(rand() * LW, horizon + 4 * u + d * (LH - horizon), (14 + d * 90) * u, (1 + d * 4) * u, mix(haze, [255, 255, 255], 0.5), 0.35, 0.9);
    }
  } else if (place === "sky") {
    near.rect(0, horizon + 60 * u, LW, 16 * u, ink);
    for (let x = 0; x < LW; x += 90 * u) near.rect(x, horizon + 60 * u, 7 * u, LH, ink);
    for (const c of [0.12, 0.88]) for (let r = 150; r <= 330; r += 60) near.ring(LW * c, horizon + 70 * u, r * u, 6 * u, ink);
    near.rect(0, horizon + 170 * u, LW, LH, ink);
  } else if (place === "forest") {
    near.ground(ridge(horizon + 40 * u, 14 * u, 160 * u), ink);
    for (let i = 0; i < 22; i++) {
      const x = ((i + rand() * 0.8) / 22) * LW;
      if (Math.abs(x / LW - 0.5) < 0.1) continue;
      const s = (0.7 + rand() * 0.9) * u;
      for (let k = 0; k < 4; k++) near.polygon([[x, horizon - (300 - k * 60) * s], [x - (38 + k * 20) * s, horizon - (180 - k * 65) * s], [x + (38 + k * 20) * s, horizon - (180 - k * 65) * s]], ink);
      near.rect(x - 7 * s, horizon, 14 * s, 80 * u, ink);
    }
  } else if (place === "macro") {
    // subject layer carries the hero gear
  } else if (place === "space") {
    near.ground(ridge(LH * 0.8, 22 * u, 240 * u), hex("#0b0d18"));
  } else {
    const tone = place === "desert" ? mix(hex("#8a5a34"), ink, time === "night" ? 0.7 : 0.35) : mix(hex("#2c4a34"), ink, time === "day" ? 0.2 : 0.65);
    near.ground(ridge(horizon + 26 * u, 30 * u, 260 * u), tone);
    near.ground(ridge(horizon + 120 * u, 24 * u, 200 * u), mix(tone, ink, 0.5));
  }

  // --- subject ---
  const subject = new Raster(LW, LH);
  const foot = place === "space" ? LH * 0.82 : horizon + 130 * u;
  const rim = place === "city" ? NEON[1] : mix(haze, [255, 255, 255], 0.4);
  if (scene.subject === "gear") {
    drawGear(subject, LW / 2, LH / 2, 215 * u, hex("#e0a070"));
    drawGear(subject, LW / 2 + 285 * u, LH / 2 + 95 * u, 95 * u, hex("#b87848"));
    subject.ring(LW / 2, LH / 2, 120 * u, 5 * u, hex("#ffe0b0"));
    subject.rect(LW / 2 - 4 * u, LH / 2 - 112 * u, 8 * u, 116 * u, hex("#fff2d8"));
    subject.rect(LW / 2, LH / 2 - 4 * u, 76 * u, 8 * u, hex("#fff2d8"));
  } else if (scene.subject === "person") {
    drawPerson(subject, LW / 2 + 3 * u, foot, 1.02 * u, rim);
    drawPerson(subject, LW / 2, foot, u, mix(ink, [0, 0, 0], 0.3));
  } else if (scene.subject === "vehicle") {
    const x = LW / 2;
    const body = [[-150, -30], [-140, -62], [-75, -70], [-45, -108], [48, -108], [88, -68], [148, -56], [154, -28]];
    subject.polygon(body.map(([a, b]) => [x + a * u, foot + (b - 4) * u]), rim);
    subject.polygon(body.map(([a, b]) => [x + a * u, foot + b * u]), mix(ink, [0, 0, 0], 0.2));
    for (const dx of [-88, 92]) {
      subject.ellipse(x + dx * u, foot - 26 * u, 29 * u, 29 * u, [6, 6, 8]);
      subject.ring(x + dx * u, foot - 26 * u, 16 * u, 4 * u, rim);
    }
    subject.ellipse(x + 200 * u, foot - 46 * u, 90 * u, 32 * u, hex("#fff0b8"), 0.6, 1);
  }

  // --- weather: a tile twice the frame height, scrolled by exactly one frame height per cycle ---
  let fx = null;
  if (scene.weather) {
    fx = new Raster(W, H * 2);
    const count = { rain: 260, snow: 190, embers: 90, motes: 70 }[scene.weather];
    for (let i = 0; i < count; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const s = (0.6 + rand()) * u;
      for (const oy of [-H, 0, H, 2 * H]) {
        if (scene.weather === "rain") for (let k = 0; k < 30 * s; k++) fx.blend(Math.round(x - k * 0.12), Math.round(y + oy + k), [190, 215, 245], 0.3 * s / u);
        else fx.ellipse(x, y + oy, (scene.weather === "snow" ? 3.4 : 2.8) * s, (scene.weather === "snow" ? 3.4 : 2.8) * s, scene.weather === "snow" ? [245, 249, 255] : hex(rand() < 0.5 ? "#ff9a3c" : "#ffd27a"), 0.85, 0.8);
      }
    }
  }
  return { back, mid, near, subject, fx };
}

function drawPerson(r, x, foot, s, c) {
  r.ellipse(x, foot - 212 * s, 17 * s, 21 * s, c); // head
  r.polygon([[-9, -196], [9, -196], [34, -180], [40, -110], [46, -56], [-46, -56], [-40, -110], [-34, -180]].map(([a, b]) => [x + a * s, foot + b * s]), c); // coat
  r.polygon([[-30, -60], [-4, -60], [-12, 0], [-34, 0]].map(([a, b]) => [x + a * s, foot + b * s]), c);
  r.polygon([[4, -60], [30, -60], [36, 0], [14, 0]].map(([a, b]) => [x + a * s, foot + b * s]), c);
}

function drawGear(r, cx, cy, radius, c) {
  const teeth = Math.max(12, Math.round(radius / 9));
  const outline = [];
  for (let i = 0; i < teeth * 4; i++) {
    const a = (i / (teeth * 4)) * Math.PI * 2;
    const rr = i % 4 < 2 ? radius : radius * 0.88;
    outline.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  r.polygon(outline, c);
  r.ring(cx, cy, radius * 0.7, radius * 0.05, mix(c, [255, 255, 255], 0.35));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    r.ellipse(cx + Math.cos(a) * radius * 0.42, cy + Math.sin(a) * radius * 0.42, radius * 0.16, radius * 0.16, mix(c, [0, 0, 0], 0.75));
  }
  r.ellipse(cx, cy, radius * 0.12, radius * 0.12, mix(c, [255, 255, 255], 0.5));
}

// ---------- camera ----------
function cameraVector(cameraStack = [], intensity = 0.85) {
  const v = { x: 0, y: 0, z: 0 };
  cameraStack.forEach((entry) => {
    const cam = CAMERA_PRESETS.find((c) => c.id === (entry && entry.id ? entry.id : entry));
    if (cam) for (const k of ["x", "y", "z"]) v[k] += (cam.vec[k] || 0) * intensity;
  });
  const clamp = (n, m) => Math.max(-m, Math.min(m, n));
  return { x: clamp(v.x, 2) / 2, y: clamp(v.y, 1.6) / 1.6, z: clamp(v.z, 3) / 3 };
}

/**
 * Builds FFmpeg inputs + filter graph for one seamless cycle of `cycleSec` seconds.
 * Returns { inputs, filters, label, cleanup }.
 */
function buildAnimatic({ prompt, width, height, cycleSec, loops, cameraStack, cameraIntensity, vfxId, hasCharacter, seed = 1 }) {
  const scene = analyzePrompt(prompt, { vfxId, hasCharacter });
  const layers = drawLayers(scene, width, height, seed);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dafeild-animatic-"));
  const cam = cameraVector(cameraStack, cameraIntensity);
  if (!cam.x && !cam.y && !cam.z) cam.x = 0.25; // a hint of drift even on a tripod
  // A repeating clip must end where it began; a single pass travels the whole move once.
  const T = cycleSec.toFixed(4);
  const phase = loops > 1 ? `(0.5-0.5*cos(2*PI*t/${T}))` : `(0.5-0.5*cos(PI*t/${T}))`;
  const inputs = [];
  const filters = [`color=c=black:s=${width}x${height}:r=${FPS}:d=${T},format=yuv420p[base0]`];
  let label = "base0";
  let n = 0;
  const addLayer = (raster, depth, bob) => {
    const file = path.join(dir, `layer${n}.png`);
    raster.writePng(file);
    inputs.push("-loop", "1", "-framerate", String(FPS), "-t", T, "-i", file);
    // Dolly in grows from 1x; dolly out starts close and pulls back to 1x.
    const reach = Math.abs(cam.z) * depth * 0.42;
    const zoom = reach < 0.004 ? "" : `(1+${reach.toFixed(4)}*${cam.z > 0 ? phase : `(1-${phase})`})`;
    const scale = zoom ? `scale=w='2*trunc(iw*${zoom}/2)':h='2*trunc(ih*${zoom}/2)':eval=frame:flags=bilinear,` : "";
    filters.push(`[${n}:v]format=rgba,${scale}setsar=1[l${n}]`);
    const dx = (cam.x * depth * width * 0.36).toFixed(2);
    const dy = (cam.y * depth * height * 0.24).toFixed(2);
    const bobExpr = bob ? `+${(height * 0.004).toFixed(2)}*sin(2*PI*t*${Math.max(1, Math.round(cycleSec * 0.8))}/${T})` : "";
    filters.push(`[${label}][l${n}]overlay=x='(W-w)/2-${dx}*(${phase}-0.5)':y='(H-h)/2+${dy}*(${phase}-0.5)${bobExpr}':eval=frame[o${n}]`);
    label = `o${n++}`;
  };
  addLayer(layers.back, 0.12);
  addLayer(layers.mid, 0.4);
  addLayer(layers.near, 0.8);
  if (scene.subject) addLayer(layers.subject, 1, scene.subject !== "gear");
  if (layers.fx) {
    const file = path.join(dir, "fx.png");
    layers.fx.writePng(file);
    inputs.push("-loop", "1", "-framerate", String(FPS), "-t", T, "-i", file);
    const secondsPerScreen = { rain: 0.6, snow: 6, embers: 5, motes: 12 }[scene.weather];
    const cycles = Math.max(1, Math.round(cycleSec / secondsPerScreen));
    const scroll = `mod(t*${cycles}/${T},1)*H`;
    const y = scene.weather === "rain" || scene.weather === "snow" ? `-H+${scroll}` : `-(${scroll})`;
    filters.push(`[${label}][${n}:v]overlay=x=0:y='${y}':eval=frame[o${n}]`);
    label = `o${n++}`;
  }
  return { scene, inputs, inputCount: n, filters, label, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

module.exports = { FPS, analyzePrompt, buildAnimatic };
