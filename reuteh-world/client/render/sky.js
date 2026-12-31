import * as THREE from 'three';
import { hourOf, weatherOf, rng } from '../../shared/constants.js';
import { uniforms } from './materials.js';

const K = [ // hour, zenith, horizon, sun colour, sun strength, ambient strength
  [0, '#0b1233', '#1f2c5c', '#9db4ff', .35, .75], [5, '#1b2558', '#5a5a94', '#9db4ff', .35, .8], [6.3, '#5f8fd8', '#ffb98a', '#ffc58a', 1.5, 1.3], [8.5, '#3f97e6', '#bfe3f7', '#fff2d6', 2.35, 1.75],
  [16, '#3f97e6', '#c6e6f7', '#fff2d6', 2.35, 1.75], [18.3, '#5a78c4', '#ffab78', '#ffae6b', 1.8, 1.4], [19.6, '#27316e', '#8a6a9c', '#c0a8e8', .5, .95], [21, '#0b1233', '#1f2c5c', '#9db4ff', .35, .75], [24, '#0b1233', '#1f2c5c', '#9db4ff', .35, .75],
];
const a = new THREE.Color(), b = new THREE.Color();
export class Sky {
  constructor(scene) {
    this.scene = scene; this.sun = new THREE.DirectionalLight('#fff', 2.5); this.hemi = new THREE.HemisphereLight('#fff', '#8a7a68', 1.6); scene.add(this.sun, this.sun.target, this.hemi);
    this.fog = scene.fog = new THREE.Fog('#c6e6f7', 40, 120);
    this.u = { zen: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sun: { value: new THREE.Vector3() }, sunC: { value: new THREE.Color() }, night: { value: 0 } };
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: this.u,
      vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position,1.); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 d; uniform vec3 zen,hor,sun,sunC; uniform float night;
        float h(vec3 p){ p=fract(p*.3183+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){ vec3 n=normalize(d); float y=max(n.y,0.); vec3 c=mix(hor,zen,pow(y,.55)); float s=dot(n,sun);
          vec3 q=abs(n-sun); float disc=step(max(q.x,max(q.y,q.z)),.055); c+=sunC*disc*.9; c+=sunC*pow(max(s,0.),24.)*.22;
          vec3 m=abs(n+sun); c+=vec3(.85,.9,1.)*step(max(m.x,max(m.y,m.z)),.04)*night;
          c+=step(.9975,h(floor(n*90.)))*night*smoothstep(0.,.25,y); gl_FragColor=vec4(c,1.);
          #include <colorspace_fragment>
        }` }));
    this.dome.frustumCulled = false; this.dome.renderOrder = -10; scene.add(this.dome);
    const R = rng(5), n = 46; this.clouds = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: .85, fog: false }), n * 3); const m = new THREE.Matrix4(); this.cl = [];
    for (let i = 0; i < n; i++) { const x = (R() - .5) * 700, z = (R() - .5) * 700, w = 22 + R() * 30, d = 14 + R() * 20; for (let k = 0; k < 3; k++) { m.makeScale(w * (1 - k * .27), 4, d * (1 - k * .27)); m.setPosition(x + (R() - .5) * w * .4, 128 + k * 3, z + (R() - .5) * d * .4); this.clouds.setMatrixAt(i * 3 + k, m); } }
    this.clouds.frustumCulled = false; scene.add(this.clouds);
    const N = 900, p = new Float32Array(N * 6); this.rainSeed = Array.from({ length: N }, () => [R() * 40 - 20, R() * 24, R() * 40 - 20]);
    this.rain = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3)), new THREE.LineBasicMaterial({ color: '#bcd8f0', transparent: true, opacity: .5 })); this.rain.frustumCulled = false; this.rain.visible = false; scene.add(this.rain);
    this.wet = 0; this.night = 0;
  }
  shadows(on, size = 2048) { const s = this.sun; s.castShadow = on; if (on) { s.shadow.mapSize.set(size, size); const c = s.shadow.camera; c.left = c.bottom = -52; c.right = c.top = 52; c.near = 1; c.far = 260; c.updateProjectionMatrix(); s.shadow.bias = -.0006; s.shadow.normalBias = .05; } }
  update(dt, clock, seed, cam, focus, view) {
    const h = hourOf(clock); let i = 0; while (K[i + 1][0] <= h) i++;
    const p = K[i], q = K[i + 1], t = (h - p[0]) / (q[0] - p[0]), w = weatherOf(clock, seed), mix = (n, out) => out.copy(a.set(p[n]).lerp(b.set(q[n]), t));
    this.weather = w; this.wet += ((w === 'rain' ? 1 : 0) - this.wet) * Math.min(1, dt * .7); const grey = w === 'clear' ? 0 : w === 'cloudy' ? .35 : .55; this.g = (this.g ?? grey) + (grey - (this.g ?? grey)) * Math.min(1, dt * .5);
    mix(1, this.u.zen.value); mix(2, this.u.hor.value); mix(3, this.u.sunC.value);
    const lum = .15 + .55 * Math.min(1, p[4] / 2.6 + (q[4] - p[4]) / 2.6 * t); b.setRGB(lum * .8, lum * .88, lum); this.u.zen.value.lerp(b, this.g); this.u.hor.value.lerp(b, this.g * .8);
    const ang = ((h - 6) / 12) * Math.PI, dayUp = h > 5.6 && h < 19; const dir = this.u.sun.value.set(Math.cos(ang), Math.sin(ang), .35).normalize();
    this.night = THREE.MathUtils.clamp(1 - (p[4] + (q[4] - p[4]) * t - .35) / 1.1, 0, 1); this.u.night.value = this.night; uniforms.uNight.value = this.night; uniforms.uTime.value = (uniforms.uTime.value + dt) % 3600;
    const S = 1 - this.g * .75; this.sun.color.copy(this.u.sunC.value); this.sun.intensity = (p[4] + (q[4] - p[4]) * t) * S; this.hemi.intensity = (p[5] + (q[5] - p[5]) * t) * (1 - this.g * .15); this.hemi.color.copy(this.u.hor.value).lerp(b.set('#ffffff'), .6);
    const sd = dayUp ? dir : dir.clone().negate(), y = Math.max(.35, sd.y), sx = Math.round(focus.x / 2) * 2, sz = Math.round(focus.z / 2) * 2, sy = Math.round(focus.y / 4) * 4;
    this.sun.position.set(sx + sd.x * 110, sy + y * 110, sz + sd.z * 110); this.sun.target.position.set(sx, sy, sz);
    this.fog.color.copy(this.u.hor.value); this.fog.far = view * (1 - this.wet * .2); this.fog.near = this.fog.far * .62;
    this.clouds.position.set(((clock * 1.2) % 700) - 350 + Math.round(cam.x / 700) * 700, 0, 0); this.clouds.material.color.copy(this.u.hor.value).lerp(b.set('#fff'), .75 * (1 - this.night) * (1 - this.g * .5)); this.clouds.material.opacity = .82 - this.night * .55;
    this.rain.visible = this.wet > .05;
    if (this.rain.visible) { const A = this.rain.geometry.attributes.position, T = performance.now() / 1000; this.rainSeed.forEach(([x, y, z], k) => { const yy = ((y - T * 26) % 24 + 24) % 24 - 8, X = cam.x + x, Z = cam.z + z; A.setXYZ(k * 2, X, cam.y + yy, Z); A.setXYZ(k * 2 + 1, X + .05, cam.y + yy + .7, Z); }); A.needsUpdate = true; this.rain.material.opacity = this.wet * .5; }
  }
}
