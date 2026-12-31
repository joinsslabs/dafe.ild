import * as THREE from 'three';
import { box, merge } from './shapes.js';
import { solidMat } from './materials.js';
import { LOOK } from '../../shared/catalog.js';

const cache = new Map();
const dark = (h, k = .82) => '#' + new THREE.Color(h).multiplyScalar(k).getHexString();
function bodyParts(l, uniform) {
  const key = JSON.stringify(l) + (uniform ?? '');
  if (cache.has(key)) return cache.get(key);
  const skin = LOOK.skin[l.skin], hair = LOOK.hair[l.hair], top = uniform ?? LOOK.color[l.top], legs = LOOK.color[l.legs], shoe = LOOK.color[l.shoes], hat = LOOK.color[l.hatColor], eye = LOOK.eyes[l.eyes];
  const H = [box(.5, .46, .46, 0, 0, 0, skin, .1), box(.07, .1, .02, -.11, .2, .225, '#ffffff'), box(.07, .1, .02, .11, .2, .225, '#ffffff'), box(.05, .08, .02, -.1, .2, .235, eye), box(.05, .08, .02, .1, .2, .235, eye),
    box(.14, .025, .02, 0, .1, .226, dark(skin, .55)), box(.06, .05, .05, 0, .15, .235, dark(skin, .92)), box(.06, .1, .1, -.26, .16, 0, skin), box(.06, .1, .1, .26, .16, 0, skin)];
  const S = LOOK.hairStyle[l.hairStyle], cap = [box(.54, .16, .5, 0, .34, -.01, hair, .06), box(.54, .3, .14, 0, .14, -.2, hair, .04)];
  if (S !== 'None') H.push(...cap);
  if (S === 'Short') H.push(box(.52, .07, .08, 0, .36, .22, hair));
  if (S === 'Long') H.push(box(.56, .55, .12, 0, -.18, -.22, hair, .04), box(.07, .42, .3, -.27, -.02, -.08, hair), box(.07, .42, .3, .27, -.02, -.08, hair));
  if (S === 'Afro') H.push(box(.72, .42, .66, 0, .28, -.04, hair, .16));
  if (S === 'Bun') H.push(box(.26, .24, .26, 0, .46, -.1, hair, .09));
  if (S === 'Spiky') for (const [x, z] of [[-.16, .08], [0, .12], [.16, .08], [-.1, -.1], [.1, -.1]]) H.push(box(.1, .16, .1, x, .46, z, hair));
  if (S === 'Braids') for (const x of [-.24, .24]) H.push(box(.1, .5, .1, x, -.22, -.08, hair, .03), box(.12, .06, .12, x, -.2, -.08, '#ffd23f'));
  const h = LOOK.hat[l.hat];
  if (h === 'Cap') H.push(box(.57, .16, .54, 0, .4, -.01, hat, .06), box(.44, .04, .24, 0, .4, .32, dark(hat)));
  if (h === 'Beanie') H.push(box(.57, .22, .54, 0, .36, -.01, hat, .08), box(.13, .12, .13, 0, .56, 0, '#ffffff', .05));
  if (h === 'Sun hat') H.push(box(.9, .04, .9, 0, .41, 0, hat), box(.5, .17, .5, 0, .44, 0, hat, .06));
  if (h === 'Crown') H.push(box(.5, .1, .48, 0, .48, 0, '#ffc933'), ...[-.2, 0, .2].flatMap(x => [box(.08, .1, .06, x, .57, .21, '#ffc933'), box(.08, .1, .06, x, .57, -.21, '#ffc933')]));
  const g = LOOK.glasses[l.glasses];
  if (g !== 'None') { const c = g === 'Shades' ? '#23262f' : '#e8b93f'; for (const x of [-.11, .11]) g === 'Shades' ? H.push(box(.17, .12, .03, x, .19, .245, c)) : H.push(box(.17, .02, .02, x, .32, .25, c), box(.17, .02, .02, x, .18, .25, c), box(.02, .14, .02, x - .08, .18, .25, c), box(.02, .14, .02, x + .08, .18, .25, c)); H.push(box(.06, .02, .02, 0, .26, .25, c)); }
  const T = [box(.48, .56, .28, 0, 0, 0, top, .06), box(.2, .05, .2, 0, .54, 0, skin), box(.49, .07, .29, 0, 0, 0, dark(legs))];
  if (uniform) T.push(box(.1, .1, .02, .12, .36, .14, '#ffc933'));
  const kind = LOOK.bottom[l.bottom];
  if (kind === 'Skirt') T.push(box(.54, .24, .36, 0, -.18, 0, legs, .04));
  const A = [box(.15, .24, .18, 0, -.2, 0, top, .04), box(.13, .3, .15, 0, -.48, 0, skin, .03), box(.15, .12, .17, 0, -.58, 0, skin, .04)];
  const L = [box(.2, .3, .24, 0, -.32, 0, kind === 'Skirt' ? skin : legs), box(.19, .26, .22, 0, -.54, 0, kind === 'Trousers' ? legs : skin), box(.22, .13, .32, 0, -.64, .03, shoe, .03)];
  const r = { head: merge(H), torso: merge(T), arm: merge(A), leg: merge(L) };
  cache.set(key, r); return r;
}

export const ANIM = { idle: 0, walk: 1, run: 2, jump: 3, sit: 4, sleep: 5, drive: 6, wave: 7, dance: 8, cheer: 9, work: 10, fly: 11, build: 12 };
const ease = (a, b, k) => a + (b - a) * k;

export class Avatar {
  constructor(look, uniform, shadows = true) {
    this.root = new THREE.Group(); this.body = new THREE.Group(); this.root.add(this.body);
    this.torso = new THREE.Mesh(undefined, solidMat); this.head = new THREE.Mesh(undefined, solidMat);
    this.arms = [-1, 1].map(() => new THREE.Mesh(undefined, solidMat)); this.legs = [-1, 1].map(() => new THREE.Mesh(undefined, solidMat));
    this.torso.position.y = .62; this.head.position.y = .59; this.torso.add(this.head);
    this.arms.forEach((a, i) => { a.position.set((i ? 1 : -1) * .325, .5, 0); this.torso.add(a); });
    this.legs.forEach((a, i) => { a.position.set((i ? 1 : -1) * .12, .64, 0); this.body.add(a); });
    this.body.add(this.torso); this.t = Math.random() * 9; this.p = { al: 0, ar: 0, zl: 0, zr: 0, ll: 0, lr: 0, y: 0, tilt: 0, lie: 0, nod: 0, twist: 0 };
    this.root.traverse(o => { if (o.isMesh) o.castShadow = shadows; });
    this.dress(look, uniform);
  }
  dress(look, uniform) { const g = bodyParts(look, uniform); this.look = look; this.torso.geometry = g.torso; this.head.geometry = g.head; this.arms.forEach(a => { a.geometry = g.arm; }); this.legs.forEach(a => { a.geometry = g.leg; }); }
  /** Blend limbs toward the pose for `anim`. speed scales the stride. */
  update(dt, anim, speed = 1, pitch = 0) {
    this.t += dt; const t = this.t, q = { al: 0, ar: 0, zl: -.06, zr: .06, ll: 0, lr: 0, y: 0, tilt: 0, lie: 0, nod: -pitch * .5, twist: 0 };
    const s = Math.sin, w = s(t * (anim === 2 ? 13 : 9.5) * speed);
    if (anim === 1 || anim === 2) { const k = anim === 2 ? 1.05 : .62; Object.assign(q, { al: -w * k, ar: w * k, ll: w * k, lr: -w * k, y: Math.abs(w) * .05, tilt: anim === 2 ? .12 : .02 }); }
    else if (anim === 3) Object.assign(q, { al: -2.4, ar: -2.4, zl: -.4, zr: .4, ll: .4, lr: -.3 });
    else if (anim === 4 || anim === 6) Object.assign(q, { ll: -1.5, lr: -1.5, y: -.34, al: anim === 6 ? -1.15 : -.5, ar: anim === 6 ? -1.15 : -.5 });
    else if (anim === 5) Object.assign(q, { lie: 1, nod: 0, y: s(t * 1.6) * .012 });
    else if (anim === 7) Object.assign(q, { ar: -2.7, zr: .5 + s(t * 11) * .4 });
    else if (anim === 8) Object.assign(q, { al: -1.6 + s(t * 7) * 1.1, ar: -1.6 - s(t * 7) * 1.1, ll: s(t * 7) * .5, lr: -s(t * 7) * .5, y: Math.abs(s(t * 7)) * .16, twist: s(t * 3.5) * .7 });
    else if (anim === 9) Object.assign(q, { al: -2.9, ar: -2.9, zl: -.35 + s(t * 14) * .2, zr: .35 - s(t * 14) * .2, y: Math.abs(s(t * 8)) * .3 });
    else if (anim === 10) Object.assign(q, { al: -1 + s(t * 8) * .3, ar: -1 - s(t * 8) * .3, nod: .25 });
    else if (anim === 11) Object.assign(q, { al: -.3, ar: -.3, zl: -1.1 + s(t * 3) * .1, zr: 1.1 - s(t * 3) * .1, ll: .2, lr: .35, tilt: .16 * Math.min(1, speed) });
    else if (anim === 12) Object.assign(q, { ar: -1.3 + s(t * 16) * .5 });
    else Object.assign(q, { y: s(t * 2) * .008, zl: -.07 + s(t * 2) * .02, zr: .07 - s(t * 2) * .02 });
    const k = 1 - Math.exp(-dt * 14), p = this.p; for (const n in q) p[n] = ease(p[n], q[n], k);
    this.arms[0].rotation.set(p.al, 0, p.zl); this.arms[1].rotation.set(p.ar, 0, p.zr); this.legs[0].rotation.x = p.ll; this.legs[1].rotation.x = p.lr;
    this.body.position.y = p.y + p.lie * .22; this.body.rotation.set(p.tilt - p.lie * Math.PI / 2, p.twist, 0); this.body.position.z = p.lie * .85; this.head.rotation.x = p.nod;
  }
  dispose() { this.root.removeFromParent(); }
}

export function label(text, { bg = 'rgba(29,35,80,.82)', fg = '#fff', size = 40 } = {}) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), font = `600 ${size}px "Fredoka Variable", system-ui, sans-serif`;
  x.font = font; c.width = Math.ceil(x.measureText(text).width) + size * 1.1; c.height = size * 1.65;
  x.font = font; x.fillStyle = bg; x.beginPath(); x.roundRect(0, 0, c.width, c.height, size * .5); x.fill(); x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, c.width / 2, c.height * .53);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: true, depthWrite: false, fog: false }));
  s.scale.set((c.width / c.height) * .34, .34, 1); s.done = () => { t.dispose(); s.material.dispose(); s.removeFromParent(); }; return s;
}
