// All sound is synthesised, so there is nothing to license or download.
let ctx, master = {}, eng; export const volume = { music: .5, effects: .8, ambience: .5 };
export function unlockAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
  for (const k in volume) { master[k] = ctx.createGain(); master[k].gain.value = volume[k]; master[k].connect(ctx.destination); }
  const n = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = n.getChannelData(0); let l = 0; for (let i = 0; i < d.length; i++) { l = l * .97 + (Math.random() * 2 - 1) * .03; d[i] = l * 6; } noise = n;
  const s = ctx.createBufferSource(); s.buffer = n; s.loop = true; wind = ctx.createGain(); wind.gain.value = .05; s.connect(wind).connect(master.ambience); s.start();
  music();
}
let noise, wind;
export const setVolume = (k, v) => { volume[k] = v; if (master[k]) master[k].gain.value = v; };
function tone(f, t0, len, vol, type = 'sine', out = 'effects', slide) { const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + t0; o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + len); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .008); g.gain.exponentialRampToValueAtTime(.0001, t + len); o.connect(g).connect(master[out]); o.start(t); o.stop(t + len + .02); }
function puff(freq, len, vol, out = 'effects') { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime; s.buffer = noise; f.type = 'bandpass'; f.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + len); s.connect(f).connect(g).connect(master[out]); s.start(t, Math.random()); s.stop(t + len); }
const FX = {
  place: () => { puff(500, .12, 1.4); tone(210 + Math.random() * 50, 0, .09, .22, 'triangle', 'effects', 130); }, erase: () => { puff(900, .16, 1.3); tone(320, 0, .1, .12, 'triangle', 'effects', 160); },
  step: () => puff(300 + Math.random() * 160, .07, .4), tap: () => tone(620, 0, .06, .12, 'triangle'), open: () => { tone(440, 0, .07, .1, 'triangle'); tone(660, .05, .08, .1, 'triangle'); }, no: () => { tone(220, 0, .12, .16, 'triangle'); tone(180, .09, .16, .16, 'triangle'); },
  coin: () => { tone(988, 0, .08, .13, 'square'); tone(1319, .08, .25, .1, 'square'); }, win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * .1, .35, .16, 'triangle')), sizzle: () => puff(3200, .7, .8), splash: () => puff(700, .4, 1.4), door: () => { puff(240, .14, 1.3); tone(140, 0, .1, .14, 'triangle'); }, whoosh: () => puff(1200, .35, 1),
  spray: () => puff(5200, .4, .9), jump: () => tone(300, 0, .12, .07, 'sine', 'effects', 470), horn: () => { tone(392, 0, .35, .12, 'sawtooth'); tone(494, 0, .35, .12, 'sawtooth'); }, say: () => tone(740, 0, .1, .1, 'sine', 'effects', 880), bird: () => { const f = 2200 + Math.random() * 1200; for (let i = 0; i < 3; i++) tone(f, i * .12, .08, .035, 'sine', 'ambience', f * 1.25); },
};
export const sfx = (n) => { if (ctx?.state === 'running') FX[n]?.(); };
export function engine(speed) {
  if (ctx?.state !== 'running') return;
  if (speed === null) { eng?.g.gain.setTargetAtTime(0, ctx.currentTime, .08); return; }
  if (!eng) { const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain(); o.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 420; g.gain.value = 0; o.connect(f).connect(g).connect(master.effects); o.start(); eng = { o, g }; }
  eng.o.frequency.setTargetAtTime(48 + Math.abs(speed) * 5.5, ctx.currentTime, .06); eng.g.gain.setTargetAtTime(.07 + Math.min(.06, Math.abs(speed) * .003), ctx.currentTime, .06);
}
export function ambience(night, wet) { if (!ctx) return; wind.gain.setTargetAtTime(.04 + wet * .5, ctx.currentTime, .5); if (Math.random() < (night > .5 ? .02 : .12) * (1 - wet)) sfx('bird'); }
/** Gentle generative tune: a slow chord walk with a pentatonic melody on top. */
function music() {
  const chords = [[196, 247, 294], [165, 196, 247], [131, 165, 196], [147, 185, 220]], pent = [392, 440, 494, 587, 659, 784]; let i = 0;
  const bar = () => { if (ctx.state === 'running' && volume.music > 0 && !document.hidden) { const c = chords[(i >> 1) % 4]; c.forEach(f => tone(f, 0, 3.8, .035, 'sine', 'music')); for (let k = 0; k < 4; k++) if (Math.random() < .55) tone(pent[(Math.random() * 6) | 0], k * .5 + (Math.random() < .3 ? .25 : 0), 1.1, .035, 'triangle', 'music'); i++; } setTimeout(bar, 2000); }; bar();
}
