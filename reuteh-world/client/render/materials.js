import * as THREE from 'three';
import { buildTextureArray } from './textures.js';

export const uniforms = { uTex: { value: null }, uNight: { value: 0 }, uTime: { value: 0 } };

function patch(m, { water = false, cut = false } = {}) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aData; uniform float uTime;
        varying vec2 vT; varying float vAo; flat varying float vLayer; flat varying float vGlow; varying vec3 vW; varying vec3 vC;
        const vec3 FN[6] = vec3[6](vec3(-1.,0.,0.),vec3(1.,0.,0.),vec3(0.,-1.,0.),vec3(0.,1.,0.),vec3(0.,0.,-1.),vec3(0.,0.,1.));`)
      .replace('#include <beginnormal_vertex>', `int bits = int(aData.w + .5);
        vec3 objectNormal = FN[(bits >> 4) & 7]; vAo = float(bits & 3); vGlow = float((bits >> 2) & 3); vLayer = aData.z; vT = aData.xy;`)
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position); vW = (modelMatrix * vec4(transformed, 1.)).xyz; vC = vW - objectNormal * .5; // centre of the block behind this face
        ${water ? 'if (((bits >> 4) & 7) == 3) transformed.y -= .16 + .035 * sin(uTime * 1.6 + vW.x * .7 + vW.z * .5);' : ''}
        ${cut ? 'transformed.x += (vT.y) * .07 * sin(uTime * 1.9 + vW.x + vW.z * 1.3);' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2DArray uTex; uniform float uNight; uniform float uTime;
        varying vec2 vT; varying float vAo; flat varying float vLayer; flat varying float vGlow; varying vec3 vW; varying vec3 vC;
        float h3(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }`)
      .replace('#include <map_fragment>', `${water ? 'vec2 tuv = vW.xz * .5 + uTime * vec2(.04, .03);' : 'vec2 tuv = vT;'}
        vec4 tx = texture(uTex, vec3(tuv, vLayer)); ${cut ? 'if (tx.a < .5) discard;' : ''}
        diffuseColor *= tx;
        diffuseColor.rgb *= (.52 + .16 * vAo) * (${water || cut ? '1.' : '.97 + .06 * h3(floor(vC))'});`)
      .replace('#include <emissivemap_fragment>', `
        if (vGlow > .5 && vGlow < 1.5) totalEmissiveRadiance += tx.rgb * (.35 + .75 * uNight);
        if (vGlow > 1.5) { float on = step(.45, h3(floor(vC / vec3(2., 5., 2.)) + 3.)); totalEmissiveRadiance += vec3(1., .78, .42) * uNight * on * .85 * smoothstep(.05, .3, fract(vT.y)); }`);
  };
  m.customProgramCacheKey = () => `vox${water}${cut}`;
  return m;
}
export function voxelMaterials() {
  uniforms.uTex.value = buildTextureArray();
  return [
    patch(new THREE.MeshLambertMaterial()),
    patch(new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false })),
    patch(new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }), { water: true }),
    patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), { cut: true }),
  ];
}
/** Shared by furniture, people and vehicles: colour lives in the vertices. */
export const solidMat = new THREE.MeshLambertMaterial({ vertexColors: true });
export const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
export const ghostMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.7, depthWrite: false });
