import * as THREE from 'three';
import { box, wheel, merge } from './shapes.js';
import { solidMat, glowMat } from './materials.js';
import { VEHICLES } from '../../shared/catalog.js';

const cache = new Map(), GL = '#26384e';
export function vehicleGeometry(type, color) {
  const key = type + color; if (cache.has(key)) return cache.get(key);
  const d = VEHICLES[type], [w, h, l] = d.dims, P = [], G = [], c = color, r = d.kind === 'bus' ? .5 : .38;
  const wheels = () => { for (const x of [-w / 2 + .12, w / 2 - .12]) for (const z of [-l * .32, l * .32]) P.push(wheel(r, .28, x, r, z)); };
  const lights = (y) => { for (const x of [-w * .33, w * .33]) { G.push(box(.34, .18, .06, x, y, l / 2 - .01, '#fff6cf')); G.push(box(.34, .16, .06, x, y, -l / 2 + .01, '#ff4a4a')); } P.push(box(w * .8, .16, .1, 0, .28, l / 2, '#c3cad3'), box(w * .8, .16, .1, 0, .28, -l / 2, '#c3cad3')); };
  const beacon = (y, z = 0) => { if (d.beacon) G.push(box(.9, .16, .28, 0, y, z, d.beacon)); };
  if (d.kind === 'car') {
    const b = h * .5; P.push(box(w, b, l, 0, .24, 0, c, .16)); const cl = l * .5, cz = -l * .06;
    P.push(box(w * .84, h * .42, cl, 0, .2 + b, cz, GL, .14), box(w * .8, .07, cl * .82, 0, h - .03, cz, c, .03), box(w * .86, h * .36, .1, 0, .22 + b, cz, c)); lights(.24 + b * .55); beacon(h + .02, cz); wheels();
    if (type === 'sport') P.push(box(w * .9, .06, .35, 0, h * .84, -l * .44, c), box(.08, .2, .1, -w * .3, h * .7, -l * .44, c), box(.08, .2, .1, w * .3, h * .7, -l * .44, c), box(.3, .02, l * .98, 0, .24 + b, 0, '#ffffff'));
    if (type === 'taxi') P.push(box(w + .02, .16, l * .5, 0, .5, 0, '#23262f'));
  } else if (d.kind === 'van') {
    P.push(box(w, h - .4, l * .7, 0, .3, -l * .14, c, .12), box(w * .97, h * .5, l * .3, 0, .3, l * .34, c, .12), box(w * .88, h * .32, l * .2, 0, .3 + h * .44, l * .3, GL, .08)); lights(.6); beacon(h - .08, l * .1); wheels();
    P.push(type === 'ambulance' ? box(w + .02, .2, l * .69, 0, 1.0, -l * .14, '#e8433f') : box(w + .02, .7, .8, 0, 1, -l * .2, '#ff8a5c'));
  } else if (d.kind === 'pickup') {
    P.push(box(w, .75, l, 0, .3, 0, c, .12), box(w * .88, h - .95, l * .3, 0, 1, l * .1, GL, .1), box(w * .84, .08, l * .26, 0, h - .06, l * .1, c), box(w, .32, .1, 0, 1, -l / 2 + .06, c), box(.1, .32, l * .42, -w / 2 + .06, 1, -l * .28, c), box(.1, .32, l * .42, w / 2 - .06, 1, -l * .28, c)); lights(.7); wheels();
  } else if (d.kind === 'bus') {
    P.push(box(w, h - .4, l, 0, .4, 0, c, .16), box(w + .03, h * .3, l * .9, 0, h * .5, 0, GL), box(w * .86, h * .36, .08, 0, h * .44, l / 2, GL), box(w + .04, .14, l * .98, 0, .95, 0, '#ffffff')); lights(.75); beacon(h, l * .36); wheels();
    if (type === 'fire') P.push(box(.5, .12, l * .8, 0, h + .02, -.3, '#c3cad3'), box(.5, .12, l * .8, 0, h + .2, -.3, '#c3cad3'));
  } else {
    const R = type === 'moto' ? .36 : .34;
    P.push(wheel(R, .12, 0, R, l * .36), wheel(R, .12, 0, R, -l * .36), box(.1, .1, l * .62, 0, .52, 0, c), box(.24, .1, .46, 0, .82, -l * .16, '#23262f', .04), box(.08, .34, .08, 0, .52, -l * .16, c), box(.08, .6, .08, 0, .5, l * .3, c), box(.62, .07, .07, 0, 1.04, l * .27, '#23262f'));
    if (type === 'moto') P.push(box(.3, .36, .8, 0, .4, 0, c, .08), box(.34, .26, .46, 0, .72, l * .1, c, .08)); G.push(box(.16, .14, .06, 0, .9, l * .34, '#fff6cf'));
  }
  const g = [merge(P), merge(G)]; cache.set(key, g); return g;
}
export class VehicleView {
  constructor(type, color) { this.type = type; this.root = new THREE.Group(); this.a = new THREE.Mesh(undefined, solidMat); this.b = new THREE.Mesh(undefined, glowMat); this.a.castShadow = true; this.root.add(this.a, this.b); this.paint(color); }
  paint(color) { this.color = color; [this.a.geometry, this.b.geometry] = vehicleGeometry(this.type, color); }
  dispose() { this.root.removeFromParent(); }
}
/** Seat offset in the vehicle's local space [x, y, z]. */
export function seatOffset(type, i) {
  const d = VEHICLES[type], [w, h, l] = d.dims;
  if (d.kind === 'bike') return [0, .34, -l * .16 - i * .5];
  if (d.kind === 'bus') return [(i & 1 ? -1 : 1) * w * .25, .75, l * .34 - (i >> 1) * 1.6];
  return [(i & 1 ? -1 : 1) * w * .22, d.kind === 'car' ? .12 : .5, (d.kind === 'van' ? l * .28 : 0) - (i >> 1) * 1.05];
}
