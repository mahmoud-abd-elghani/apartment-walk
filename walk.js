// First-person walkthrough. Lighting is precomputed in Blender Cycles (lightmaps) from the approved v8 layout.
import * as THREE from 'three';
import { Reflector } from './lib/Reflector.js';

const $ = s => document.querySelector(s);
const DATA = './data/';
const EYE = 1.6, RADIUS = 0.19, SPEED = 1.5, LM_K = 0.5;
const NAMES = {
  REC: ['الريسبشن', '5.50 × 4.40 م'], HALL: ['المدخل', '2.20 × 1.20 م'], LOB: ['الطرقة', '6.79 × 1.10 م'],
  KIT: ['المطبخ', '2.20 × 3.60 م'], BATH: ['الحمام', '2.00 × 2.20 م'], MAST: ['غرفة النوم الرئيسية', '3.20 × 4.80 م'],
  BED1: ['غرفة الأطفال', '3.00 × 3.70 م'], BED2: ['المعيشة', '3.09 × 3.60 م'], TER1: ['تراس الخزين', '3.00 × 1.00 م'], TER2: ['تراس الريسبشن', '']
};
// where you land in each room: x, y on the plan (metres), and the point you look at
const SPOTS = {
  HALL: [8.05, 5.65, 5.0, 6.2], REC: [5.6, 5.55, 1.6, 8.2], LOB: [9.9, 4.35, 3.4, 4.3], KIT: [7.42, 3.45, 7.45, 0.6],
  BATH: [9.45, 3.3, 10.05, 1.9], MAST: [11.45, 3.95, 13.2, 1.2], BED1: [2.55, 3.95, 1.0, 1.7], BED2: [5.45, 3.3, 4.2, 0.9],
  TER1: [2.55, 0.78, 0.3, 0.45], TER2: [0.4, 7.0, 0.35, 5.4]
};
const TOUR = [['HALL', 1], ['REC', 1], ['REC2', 1], ['LOB1', 1], ['BED1', 1], ['BED2', 1], ['KIT', 1], ['BATH', 1], ['MAST', 1]];
const EXTRA = { REC2: [4.95, 6.1, 1.8, 5.2], LOB1: [5.0, 4.4, 9.6, 4.4] };

const GAIN = { KIT: 0.5, BATH: 0.62, BED2: 0.76, TER1: 0.8 };

const small = matchMedia('(pointer:coarse)').matches;
if (small) document.body.classList.add('touch');
$('#how').textContent = small
  ? 'امشي بالدايرة اللي على الشمال، ولف بصباعك على الشاشة. أو دوس على الأرض تروح لها. الموبايل بالعرض أحسن.'
  : 'امشي بالأسهم أو WASD، ولف بالسحب بالماوس. أو دوس على الأرض تروح لها.';

const fail = m => { const e = $('#err'); e.hidden = false; e.textContent = m; };
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: $('#view'), antialias: true, powerPreference: 'high-performance' });
} catch (e) { fail('المتصفح ده مش بيدعم العرض ثلاثي الأبعاد. جرّب تفتح اللينك من Chrome.'); throw e; }
renderer.toneMapping = THREE.CustomToneMapping;
const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, 1, 0.05, 200);
camera.rotation.order = 'YXZ';

/* ---------- shaders: the same AgX view transform as the Blender renders, stored as a 3D table ---------- */
const lutU = { value: null };
const TONE = `
uniform mediump sampler3D uLut;
vec3 viewTransform(vec3 c){
  vec3 t = clamp((log2(max(c, vec3(0.0009765625))) + 10.0) / 16.0, 0.0, 1.0);
  return texture(uLut, t * (31.0 / 32.0) + 0.5 / 32.0).rgb;
}`;
const OUTPUT = `
#ifdef TONE_MAPPING
  gl_FragColor.rgb = viewTransform(gl_FragColor.rgb) + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
#endif
`;
// lightmap decode (y = x/(x+k), stored as a square root) with smooth bicubic filtering in four taps
const BICUBIC = `
#ifdef USE_LIGHTMAP
vec3 lmSample(vec2 uv){
  vec2 sz = vec2(textureSize(lightMap, 0)), p = uv * sz - 0.5, f = fract(p), i = p - f + 0.5;
  vec2 f2 = f * f, f3 = f2 * f, w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, a = (i - 1.0 + w1 / g0) / sz, b = (i + 1.0 + w3 / g1) / sz;
  vec3 v = (texture2D(lightMap, a).rgb * g0.x + texture2D(lightMap, vec2(b.x, a.y)).rgb * g1.x) * g0.y
         + (texture2D(lightMap, vec2(a.x, b.y)).rgb * g0.x + texture2D(lightMap, b).rgb * g1.x) * g1.y;
  v *= v; return v * ${LM_K.toFixed(2)} / max(vec3(1.0) - v, vec3(0.01));
}
#endif`;
const CC = THREE.ShaderChunk;

function patch(mat, probe) {
  mat.onBeforeCompile = s => {
    s.uniforms.uLut = lutU; s.uniforms.uGain = { value: mat.userData.gain || 1 };
    s.uniforms.bMin = { value: probe.min }; s.uniforms.bMax = { value: probe.max }; s.uniforms.bPos = { value: probe.pos };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    const env = CC.envmap_physical_pars_fragment.replace(
      'reflectVec = inverseTransformDirection( reflectVec, viewMatrix );',
      `reflectVec = inverseTransformDirection( reflectVec, viewMatrix );
       vec3 q1 = (bMax - vW) / reflectVec, q2 = (bMin - vW) / reflectVec, q = max(q1, q2);
       reflectVec = vW + reflectVec * max(min(min(q.x, q.y), q.z), 0.0) - bPos;`);
    const lights = CC.lights_fragment_maps
      .replace('vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;',
        `vec3 lmv = lmSample(vLightMapUv) * uGain;
         vec3 lightMapIrradiance = lmv * PI;`)
      .replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '')
      .replace('radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );',
        `radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
        #ifdef USE_LIGHTMAP
          radiance *= mix(0.12, 1.0, smoothstep(0.0, 0.16, dot(lmv, vec3(0.3, 0.6, 0.1))));
        #endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform vec3 bMin, bMax, bPos; uniform float uGain;' + TONE)
      .replace('#include <lightmap_pars_fragment>', '#include <lightmap_pars_fragment>' + BICUBIC)
      .replace('#include <envmap_physical_pars_fragment>', env)
      .replace('#include <lights_fragment_maps>', lights)
      .replace('#include <tonemapping_fragment>', OUTPUT)
      .replace('#include <colorspace_fragment>', '');
  };
  mat.customProgramCacheKey = () => 'apt';
  return mat;
}

/* ---------- loading ---------- */
let got = 0, total = 9773045;
const bump = n => { got += n; $('#bar i').style.width = Math.min(97, 100 * got / total) + '%'; };
async function bytes(f) {
  const r = await fetch(DATA + f);
  if (!r.ok) throw new Error(f + ' ' + r.status);
  if (!r.body) { const b = await r.arrayBuffer(); bump(b.byteLength); return b; }
  const rd = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; bump(value.length); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}
const binary = async f => { // base64 text in a .json file
  const t = atob(JSON.parse(new TextDecoder().decode(await bytes(f)))), a = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i);
  return a.buffer;
};
async function image(f) {
  const b = new Blob([await bytes(f)], { type: { png: 'image/png', jpg: 'image/jpeg' }[f.slice(-3)] || 'image/webp' });
  return createImageBitmap(b, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}
async function texture(f, srgb, repeat) {
  const t = new THREE.Texture(await image(f));
  t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = repeat ? maxAniso : 1; t.needsUpdate = true;
  return t;
}

const world = new THREE.Group(); world.rotation.x = -Math.PI / 2; scene.add(world);
const rooms = {}, probes = {}, mirrors = [];
let cfg, grid, sky;

async function load() {
  cfg = JSON.parse(new TextDecoder().decode(await bytes('scene.json')));
  const texNames = Object.entries(cfg.mats).filter(([, m]) => m.t);
  const lm = {};
  const [bin, lut, pano, gridImg] = await Promise.all([
    binary('scene-bin.json'), binary('lut-bin.json'), texture('pano.webp', false, false), image('grid.png'),
    ...['W', 'A', 'B', 'C', 'D'].map(async k => { lm[k] = await texture(`lm_${k}.jpg`, false, false); lm[k].channel = 1; lm[k].generateMipmaps = false; lm[k].minFilter = THREE.LinearFilter; }),
    ...texNames.map(async ([, m]) => { m.tex = await texture(m.t, true, !m.clamp); })
  ]);
  const l3 = new THREE.Data3DTexture(new Uint8Array(lut), 32, 32, 32);
  l3.minFilter = l3.magFilter = THREE.LinearFilter; l3.unpackAlignment = 1; l3.needsUpdate = true; lutU.value = l3;

  for (const [k, [x0, y0, x1, y1]] of Object.entries(cfg.rooms)) {
    const p = probes[k] = { min: new THREE.Vector3(x0 / 1000, 0, y0 / 1000), max: new THREE.Vector3(x1 / 1000, 2.9, y1 / 1000), pos: new THREE.Vector3() };
    p.pos.addVectors(p.min, p.max).multiplyScalar(0.5); p.pos.y = 1.5;
    if (k[0] === 'T') { p.min.set(-60, -14, -60); p.max.set(60, 60, 60); }
    rooms[k] = new THREE.Group(); world.add(rooms[k]);
  }
  rooms.ALL = new THREE.Group(); world.add(rooms.ALL); probes.ALL = probes.REC;
  probes.HALL = probes.REC = Object.assign(probes.REC, {});
  probes.REC.pos.set(4.6, 1.5, 6.2);

  const cache = {};
  const material = (part) => {
    const key = [part.m, part.r, part.a].join();
    if (cache[key]) return cache[key];
    const m = cfg.mats[part.m], pr = probes[part.r];
    let mat;
    if (m.k === 'core') mat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...m.c), side: THREE.DoubleSide });
    else if (m.e) mat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...m.c).multiplyScalar(m.e > 10 ? 12 : m.e) });
    else {
      mat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...m.c), roughness: Math.max(m.r, 0.04), metalness: m.m, map: m.tex || null });
      if (m.k === 'glass') Object.assign(mat, { transparent: true, opacity: 0.1, roughness: 0.03, depthWrite: false });
      if (m.k === 'frost') { Object.assign(mat, { transparent: true, opacity: 0.9, roughness: 0.4 }); mat.emissive.setRGB(0.5, 0.56, 0.6); }
      if (part.a !== 'Z') mat.lightMap = lm[part.a];
      if (part.m === 'lampshade' || part.m === 'curtain_linen' || part.m === 'leaf') mat.side = THREE.DoubleSide;
      if (part.m === 'mirror') mat.lightMap = null;
      if (part.m === 'leaf') mat.envMapIntensity = 0.5;
    }
    mat.userData.probe = pr; mat.userData.gain = GAIN[part.r]; // small bright rooms: exposure like an eye adapting
    return cache[key] = patch(mat, pr);
  };
  for (const p of cfg.parts) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Uint16Array(bin, p.p, p.nv * 4), 4, true));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, p.n, p.nv * 4), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bin, p.u, p.nv * 2), 2));
    g.setAttribute('uv1', new THREE.BufferAttribute(new Uint16Array(bin, p.l, p.nv * 2), 2, true));
    g.setIndex(new THREE.BufferAttribute(p.w === 4 ? new Uint32Array(bin, p.i, p.ni) : new Uint16Array(bin, p.i, p.ni), 1));
    const mesh = new THREE.Mesh(g, material(p));
    mesh.position.set(...cfg.lo); mesh.scale.setScalar(cfg.span);
    mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
    rooms[p.r].add(mesh);
    if (p.m === 'mirror') addMirror(mesh, p.r);
  }
  // outside view, rendered from the terrace
  sky = new THREE.Mesh(new THREE.SphereGeometry(90, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { t: { value: pano }, uLut: lutU },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 d; uniform sampler2D t; ${TONE}
      void main(){ vec3 n = normalize(d); vec2 uv = vec2(0.5 + atan(n.x, -n.z) / 6.2831853, 0.5 + asin(clamp(n.y, -1.0, 1.0)) / 3.14159265);
      vec3 c = textureLod(t, uv, 0.0).rgb; gl_FragColor = vec4(c * c * 8.0, 1.0); ${OUTPUT} }`
  }));
  sky.renderOrder = -1; sky.frustumCulled = false; scene.add(sky);
  readGrid(gridImg);
  world.updateMatrixWorld(true);
  await makeProbes();
}

/* reflections: one captured environment per room */
async function makeProbes() {
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
  const cc = new THREE.CubeCamera(0.05, 200, rt); scene.add(cc);
  const done = new Map();
  for (const [k, p] of Object.entries(probes)) {
    if (k !== 'ALL' && !done.has(p)) {
      setVisible(k); cc.position.copy(p.pos); sky.position.copy(p.pos); cc.update(renderer, scene);
      done.set(p, pm.fromCubemap(rt.texture).texture);
      await new Promise(r => setTimeout(r));
    }
  }
  scene.remove(cc); rt.dispose(); pm.dispose();
  world.traverse(o => { const m = o.material; if (m && m.isMeshStandardMaterial) { m.envMap = done.get(m.userData.probe); m.needsUpdate = true; } });
}
function setVisible(k) { const v = cfg.pvs[k]; for (const r in rooms) rooms[r].visible = r === 'ALL' || v.includes(r); }

/* mirrors: true planar reflection, only for the one you can see up close */
function addMirror(mesh, room) {
  const P = mesh.geometry.attributes.position, I = mesh.geometry.index, M = new THREE.Matrix4().makeRotationX(-Math.PI / 2).multiply(mesh.matrix);
  const v = i => new THREE.Vector3(P.getX(i), P.getY(i), P.getZ(i)).applyMatrix4(M);
  const groups = [];
  for (let i = 0; i < I.count; i += 3) {
    const t = [0, 1, 2].map(j => v(I.getX(i + j)));
    const n = t[1].clone().sub(t[0]).cross(t[2].clone().sub(t[0])), a = n.length(); if (a < 1e-7) continue; n.divideScalar(a);
    let g = groups.find(g => g.n.dot(n) > 0.99 && Math.abs(g.n.dot(t[0]) - g.d) < 0.004);
    if (!g) groups.push(g = { n, d: n.dot(t[0]), a: 0, t: [] });
    g.a += a; g.t.push(...t);
  }
  const g = groups.sort((a, b) => b.a - a.a)[0]; if (!g) return;
  if (room === 'MAST') { // the lit frame sits in front of the glass in the model: bring the glass forward
    for (const p of g.t) p.addScaledVector(g.n, 0.006);
    mesh.position.add(new THREE.Vector3(g.n.x, -g.n.z, g.n.y).multiplyScalar(0.006)); mesh.updateMatrix();
  }
  const c = g.t.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(g.t.length);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), g.n), qi = q.clone().invert();
  const geo = new THREE.BufferGeometry().setFromPoints(g.t.map(p => p.clone().sub(c).applyQuaternion(qi)));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.t.length * 2), 2));
  const R = new Reflector(geo, {
    textureWidth: small ? 512 : 1024, textureHeight: small ? 512 : 1024, multisample: 4, clipBias: 0.001,
    shader: {
      name: 'mirror', uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, uLut: { value: null } },
      vertexShader: 'uniform mat4 textureMatrix; varying vec4 vU; void main(){ vU = textureMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; varying vec4 vU; ${TONE} void main(){ gl_FragColor = vec4(texture2DProj(tDiffuse, vU).rgb * 0.92, 1.0); ${OUTPUT} }`
    }
  });
  R.material.uniforms.uLut = lutU;
  R.quaternion.copy(q); R.position.copy(c).addScaledVector(g.n, 0.0015); R.visible = false; scene.add(R);
  mirrors.push({ R, n: g.n, c, room });
}
function pickMirror() {
  let best = null, bd = 7;
  const f = camera.getWorldDirection(new THREE.Vector3());
  for (const m of mirrors) {
    m.R.visible = false;
    const d = camera.position.clone().sub(m.c), L = d.length();
    if (d.dot(m.n) < 0.03 || !cfg.pvs[here].includes(m.room) || (L > 0.8 && -d.dot(f) / L < 0.1)) continue;
    if (L < bd) { bd = L; best = m; }
  }
  if (best) best.R.visible = true;
}

/* ---------- walking: distance-to-obstacle field ---------- */
let W, H, dist;
function readGrid(img) {
  const c = document.createElement('canvas'); W = c.width = img.width; H = c.height = img.height;
  const x = c.getContext('2d', { willReadFrequently: true }); x.translate(0, H); x.scale(1, -1); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, W, H).data; grid = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) grid[i] = d[i * 4] > 127 ? 1 : 0;
  // two-pass chamfer distance, in metres
  dist = new Float32Array(W * H); const a = 1, b = Math.SQRT2;
  for (let i = 0; i < W * H; i++) dist[i] = grid[i] ? 0 : 1e6;
  const at = (x, y) => x < 0 || y < 0 || x >= W || y >= H ? 0 : dist[y * W + x];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) dist[y * W + x] = Math.min(dist[y * W + x], at(x - 1, y) + a, at(x, y - 1) + a, at(x - 1, y - 1) + b, at(x + 1, y - 1) + b);
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) dist[y * W + x] = Math.min(dist[y * W + x], at(x + 1, y) + a, at(x, y + 1) + a, at(x + 1, y + 1) + b, at(x - 1, y + 1) + b);
  for (let i = 0; i < W * H; i++) dist[i] *= cfg.cell;
}
function clear(x, y) { // bilinear distance at plan metres
  const u = x / cfg.cell - 0.5, v = y / cfg.cell - 0.5, i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j;
  if (i < 0 || j < 0 || i >= W - 1 || j >= H - 1) return 0;
  const k = j * W + i;
  return (dist[k] * (1 - f) + dist[k + 1] * f) * (1 - g) + (dist[k + W] * (1 - f) + dist[k + W + 1] * f) * g;
}
const pos = { x: 0, y: 0 };
function step(dx, dy) {
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.02)); let moved = false;
  for (let i = 0; i < n; i++) {
    let x = pos.x + dx / n, y = pos.y + dy / n;
    for (let k = 0; k < 3; k++) { // push out along the wall normal, so you slide instead of sticking
      const c = clear(x, y); if (c >= RADIUS) break;
      const e = 0.03, gx = clear(x + e, y) - clear(x - e, y), gy = clear(x, y + e) - clear(x, y - e), l = Math.hypot(gx, gy);
      if (l < 1e-5) break;
      x += gx / l * (RADIUS - c + 1e-4); y += gy / l * (RADIUS - c + 1e-4);
    }
    if (clear(x, y) < RADIUS - 0.012 || Math.hypot(x - pos.x, y - pos.y) > 0.06) break;
    if (Math.hypot(x - pos.x, y - pos.y) > 1e-4) moved = true;
    pos.x = x; pos.y = y;
  }
  return moved;
}
function nearest(x, y, max = 1.2) {
  if (clear(x, y) >= RADIUS) return [x, y];
  for (let r = 0.05; r < max; r += 0.05) for (let a = 0; a < 24; a++) {
    const p = x + r * Math.cos(a * Math.PI / 12), q = y + r * Math.sin(a * Math.PI / 12);
    if (clear(p, q) >= RADIUS + 0.01 && reach(p, q)) return [p, q];
  }
  return null;
}
let region = null;
function reach(x, y) { return !region || region[Math.floor(y / cfg.cell) * W + Math.floor(x / cfg.cell)]; }
function flood(x, y) {
  region = new Uint8Array(W * H); const s = [Math.floor(y / cfg.cell) * W + Math.floor(x / cfg.cell)]; region[s[0]] = 1;
  while (s.length) { const k = s.pop(); for (const d of [1, -1, W, -W]) { const n = k + d; if (!region[n] && dist[n] >= RADIUS) { region[n] = 1; s.push(n); } } }
}
function route(x0, y0, x1, y1) { // A* that prefers the middle of passages, then straightened
  const C = cfg.cell, S = Math.floor(y0 / C) * W + Math.floor(x0 / C), E = Math.floor(y1 / C) * W + Math.floor(x1 / C);
  const g = new Float32Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1), done = new Uint8Array(W * H);
  const heap = [[0, S]]; g[S] = 0; const ex = E % W, ey = E / W | 0;
  const push = n => { let i = heap.push(n) - 1; while (i) { const p = i - 1 >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const r = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return r; };
  while (heap.length) {
    const k = pop()[1]; if (k === E) break; if (done[k]) continue; done[k] = 1;
    const x = k % W;
    for (const [dx, dy, l] of [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]]) {
      const n = k + dx + dy * W; if (x + dx < 0 || x + dx >= W || n < 0 || n >= W * H || done[n] || (dist[n] < RADIUS - 0.01 && n !== E)) continue;
      const c = g[k] + l * (1 + 1.5 * Math.max(0, 0.42 - dist[n]) / 0.42);
      if (c < g[n]) { g[n] = c; from[n] = k; push([c + Math.hypot(n % W - ex, (n / W | 0) - ey), n]); }
    }
  }
  if (from[E] < 0) return null;
  const pts = []; for (let k = E; k >= 0; k = from[k]) pts.push([(k % W + 0.5) * C, ((k / W | 0) + 0.5) * C]); pts.reverse();
  const free = (a, b, m) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(l / 0.03); for (let i = 0; i <= n; i++) if (clear(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) < m) return false; return true; };
  const out = [pts[0]]; let i = 0;
  while (i < pts.length - 1) { let j = Math.min(pts.length - 1, i + 90); while (j > i + 1 && !free(pts[i], pts[j], RADIUS + 0.04)) j--; out.push(pts[j]); i = j; }
  return out;
}

/* ---------- state ---------- */
let here = 'HALL', yaw = 0, pitch = -0.06, vx = 0, vy = 0, path = null, tour = null, dirty = 3, running = false;
const keys = new Set(), stick = { x: 0, y: 0 };
const yawTo = (dx, dy) => Math.atan2(-dx, -dy);
const roomAt = (x, y) => { let b = here, bd = 1e9; for (const [k, r] of Object.entries(cfg.rooms)) { const dx = Math.max(r[0] / 1000 - x, 0, x - r[2] / 1000), dy = Math.max(r[1] / 1000 - y, 0, y - r[3] / 1000), d = dx * dx + dy * dy; if (d < bd - 1e-6) { bd = d; b = k; } } return b; };
function setRoom(k) { here = k; $('#room b').textContent = NAMES[k][0]; $('#room span').textContent = NAMES[k][1]; }
function place([x, y, tx, ty]) { const p = nearest(x, y) || [x, y]; pos.x = p[0]; pos.y = p[1]; yaw = yawTo(tx - pos.x, ty - pos.y); pitch = -0.1; vx = vy = 0; setRoom(roomAt(pos.x, pos.y)); dirty = 3; }
function stopAuto() { path = null; if (tour) { tour = null; $('#tour').classList.remove('on'); $('#tour').textContent = 'جولة تلقائية'; } }
function walkTo(x, y, look) {
  const t = nearest(x, y); if (!t || !reach(t[0], t[1])) return false;
  const r = route(pos.x, pos.y, t[0], t[1]); if (!r) return false;
  path = { pts: r, i: 1, look }; dirty = 3; return true;
}
function nextStop() {
  if (!tour) return;
  if (tour.i >= TOUR.length) { stopAuto(); return; }
  const s = EXTRA[TOUR[tour.i][0]] || SPOTS[TOUR[tour.i][0]]; tour.i++;
  if (!walkTo(s[0], s[1], [s[2], s[3]])) nextStop();
}
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

function update(dt) {
  let fx = 0, fy = 0;
  const k = c => keys.has(c);
  if (k('KeyW') || k('ArrowUp')) fy++; if (k('KeyS') || k('ArrowDown')) fy--;
  if (k('KeyD')) fx++; if (k('KeyA')) fx--;
  if (k('ArrowRight') || k('KeyE')) { yaw -= 1.7 * dt; dirty = 2; if (path) stopAuto(); }
  if (k('ArrowLeft') || k('KeyQ')) { yaw += 1.7 * dt; dirty = 2; if (path) stopAuto(); }
  fx += stick.x; fy += stick.y;
  let l = Math.hypot(fx, fy); if (l > 1) { fx /= l; fy /= l; }
  if (l > 0.05) stopAuto();
  const sp = SPEED * (k('ShiftLeft') || k('ShiftRight') ? 1.7 : 1);
  let tx = 0, ty = 0;
  if (path) {
    if (path.hold !== undefined) { // arrived: look around, then continue the tour
      path.hold -= dt; dirty = 2;
      if (path.look) turn(yawTo(path.look[0] - pos.x, path.look[1] - pos.y) + (tour ? 0.35 * Math.sin((path.T - path.hold) * 0.7) : 0), dt, 1.4);
      if (path.hold <= 0) { path = null; if (tour) nextStop(); }
    } else {
      const p = path.pts[path.i], dx = p[0] - pos.x, dy = p[1] - pos.y, d = Math.hypot(dx, dy), last = path.i === path.pts.length - 1;
      if (d < (last ? 0.05 : 0.14)) { if (last) { path.T = path.hold = tour ? 4.8 : path.look ? 1.2 : 0; } else path.i++; }
      else {
        const s = Math.min(sp * (tour ? 0.72 : 1), last ? 0.25 + d * 2.2 : 9);
        const err = turn(yawTo(dx, dy), dt, tour ? 1.9 : 2.8), slow = Math.max(0.15, 1 - Math.abs(err) * 0.7);
        tx = dx / d * s * slow; ty = dy / d * s * slow;
      }
      path.stuck = (path.stuck || 0) + dt; if (path.stuck > 25) stopAuto();
      dirty = 2;
    }
    pitch += (-0.07 - pitch) * Math.min(1, dt * 1.5);
  } else if (l > 0.05) {
    const s = Math.sin(yaw), c = Math.cos(yaw);
    tx = (fx * c - fy * s) * sp; ty = (-fx * s - fy * c) * sp;
  }
  const a = Math.min(1, dt * 9); vx += (tx - vx) * a; vy += (ty - vy) * a;
  if (Math.hypot(vx, vy) > 0.004) { if (step(vx * dt, vy * dt)) dirty = Math.max(dirty, 2); } else vx = vy = 0;
}
function turn(target, dt, rate) { const e = wrap(target - yaw); yaw += e * Math.min(1, dt * rate); return e; }

/* ---------- drawing, with resolution that adapts to the device ---------- */
let dpr = Math.min(devicePixelRatio || 1, small ? 1.75 : 2), scale = 1, slow = 0, fast = 0, last = 0;
function resize() {
  const w = innerWidth, h = innerHeight; renderer.setPixelRatio(dpr * scale); renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const hfov = 84 * Math.PI / 180; // keep a natural width of view; limit the vertical in portrait
  camera.fov = Math.min(78, Math.max(52, 2 * Math.atan(Math.tan(hfov / 2) / camera.aspect) * 180 / Math.PI));
  camera.updateProjectionMatrix(); dirty = 3;
}
function draw() {
  const r = roomAt(pos.x, pos.y); if (r !== here) setRoom(r);
  setVisible(here);
  camera.position.set(pos.x, EYE, pos.y); camera.rotation.set(pitch, yaw, 0); camera.updateMatrixWorld();
  sky.position.copy(camera.position); pickMirror();
  renderer.render(scene, camera); drawMap();
}
function frame(t) {
  requestAnimationFrame(frame);
  const raw = t - last; last = t; const dt = Math.min(raw / 1000, 0.05);
  update(dt);
  if (dirty > 0) {
    dirty--; draw();
    if (raw < 200) { // sustained slow frames lower the resolution, sustained fast ones raise it again
      if (raw > 27) { slow++; fast = 0; } else { slow = Math.max(0, slow - 1); fast++; }
      if (slow > 14 && scale > 0.5) { scale = Math.max(0.5, scale - 0.13); slow = fast = 0; resize(); }
      else if (fast > 900 && scale < 1) { scale = Math.min(1, scale + 0.13); fast = 0; resize(); }
    }
  }
}

/* ---------- plan map ---------- */
const mc = $('#map canvas'); let base;
function makeMap() {
  const X0 = -0.1, Y0 = 0, w = 14.2, h = 9.55, k = 44; mc.width = w * k; mc.height = h * k; mc.k = k;
  base = document.createElement('canvas'); base.width = mc.width; base.height = mc.height;
  const x = base.getContext('2d'); x.fillStyle = '#fffdf9';
  for (const [n, r] of Object.entries(cfg.rooms)) { x.fillStyle = n[0] === 'T' ? '#dcd3c3' : '#fffdf9'; x.fillRect(r[0] / 1000 * k, r[1] / 1000 * k, (r[2] - r[0]) / 1000 * k, (r[3] - r[1]) / 1000 * k); }
  x.fillStyle = '#4a3324'; const c = cfg.cell * k;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (grid[j * W + i]) x.fillRect(i * c, j * c, c + 0.5, c + 0.5);
}
function drawMap() {
  const x = mc.getContext('2d'), k = mc.k; x.clearRect(0, 0, mc.width, mc.height); x.drawImage(base, 0, 0);
  x.save(); x.translate(pos.x * k, pos.y * k); x.rotate(-yaw);
  x.fillStyle = 'rgba(180,83,47,.3)'; x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 90, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); x.fill();
  x.fillStyle = '#b4532f'; x.beginPath(); x.arc(0, 0, 15, 0, 7); x.fill(); x.lineWidth = 5; x.strokeStyle = '#fff'; x.stroke(); x.restore();
}
mc.addEventListener('click', e => {
  const b = mc.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * mc.width / mc.k, y = (e.clientY - b.top) / b.height * mc.height / mc.k;
  let hit = Object.keys(cfg.rooms).find(k => { const r = cfg.rooms[k]; return x * 1000 >= r[0] && x * 1000 <= r[2] && y * 1000 >= r[1] && y * 1000 <= r[3]; });
  if (!hit) hit = roomAt(x, y);
  stopAuto(); place(SPOTS[hit]);
});

/* ---------- input ---------- */
const cv = $('#view'), ptr = new Map();
let hintT;
function hint(t) { const h = $('#hint'); h.textContent = t; h.classList.remove('off'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.add('off'), 4200); }
cv.addEventListener('pointerdown', e => { if (!running) return; cv.focus({ preventScroll: true }); try { cv.setPointerCapture(e.pointerId); } catch { } ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), far: false }); cv.classList.add('drag'); $('#hint').classList.add('off'); });
cv.addEventListener('pointermove', e => {
  const p = ptr.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (!p.far && Math.hypot(p.x - p.sx, p.y - p.sy) < 7) return;
  if (!p.far) { p.far = true; if (path) stopAuto(); return; }
  const s = (e.pointerType === 'touch' ? 1.5 : 1.1) * camera.fov * Math.PI / 180 / innerHeight;
  yaw += dx * s; pitch = Math.max(-1.25, Math.min(1.25, pitch + dy * s)); dirty = 2;
});
const up = e => {
  const p = ptr.get(e.pointerId); if (!p) return; ptr.delete(e.pointerId); if (!ptr.size) cv.classList.remove('drag');
  if (e.type !== 'pointerup' || p.far || performance.now() - p.t > 450) return;
  // tap on the floor: walk there
  const v = new THREE.Vector3(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2, 0.5).unproject(camera).sub(camera.position).normalize();
  if (v.y > -0.04) return;
  stopAuto(); const t = Math.min(9, EYE / -v.y), x = pos.x + v.x * t, y = pos.y + v.z * t;
  for (let d = 0; d < 1; d += 0.02) if (clear(pos.x + v.x * t * d, pos.y + v.z * t * d) < 0.02 && d * t * -v.y < 0.4) return walkTo(pos.x + v.x * t * Math.max(0, d - 0.06), pos.y + v.z * t * Math.max(0, d - 0.06));
  walkTo(x, y);
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('contextmenu', e => e.preventDefault());
const st = $('#stick'), knob = $('#stick i'); let sid = null;
const mv = e => { const b = st.getBoundingClientRect(); let x = (e.clientX - b.left - b.width / 2) / 44, y = (e.clientY - b.top - b.height / 2) / 44; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } stick.x = Math.abs(x) < 0.12 ? 0 : x; stick.y = Math.abs(y) < 0.12 ? 0 : -y; knob.style.transform = `translate(${x * 40}px,${y * 40}px)`; };
st.addEventListener('pointerdown', e => { sid = e.pointerId; try { st.setPointerCapture(sid); } catch { } $('#hint').classList.add('off'); mv(e); });
st.addEventListener('pointermove', e => { if (e.pointerId === sid) mv(e); });
const rel = e => { if (e.pointerId !== sid) return; sid = null; stick.x = stick.y = 0; knob.style.transform = ''; };
for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) st.addEventListener(n, rel);
addEventListener('keydown', e => { if (!running || e.ctrlKey || e.metaKey) return; keys.add(e.code); if (/^Arrow|Space/.test(e.code) && e.target.tagName !== 'BUTTON') e.preventDefault(); });
addEventListener('keyup', e => keys.delete(e.code));
const release = () => { keys.clear(); stick.x = stick.y = 0; knob.style.transform = ''; };
addEventListener('blur', release); document.addEventListener('visibilitychange', () => { release(); dirty = 3; });
addEventListener('resize', resize);
addEventListener('pointerdown', e => { if (e.pointerType === 'touch') document.body.classList.add('touch'); }, true);
$('#tour').onclick = () => { if (tour) return stopAuto(); stopAuto(); tour = { i: 0 }; $('#tour').classList.add('on'); $('#tour').textContent = 'وقف الجولة'; nextStop(); };
const root = document.documentElement;
if (!root.requestFullscreen) $('#full').hidden = true;
$('#full').onclick = async () => { try { document.fullscreenElement ? await document.exitFullscreen() : await root.requestFullscreen(); } catch { $('#full').hidden = true; } };
document.addEventListener('fullscreenchange', () => { $('#full').textContent = document.fullscreenElement ? 'صغّر الشاشة' : 'ملء الشاشة'; });
cv.addEventListener('webglcontextlost', e => { e.preventDefault(); fail('العرض وقف عشان ذاكرة الجهاز. اقفل التطبيقات التانية وافتح الصفحة من جديد.'); });

/* ---------- start ---------- */
try {
  await load();
  makeMap(); place([5.95, 5.75, 1.3, 8.2]); resize(); draw();
  flood(SPOTS.HALL[0], SPOTS.HALL[1]);
  $('#bar i').style.width = '100%'; $('#go').disabled = false; $('#go').textContent = 'ادخل'; $('#go').focus();
  $('#go').onclick = () => {
    place(SPOTS.HALL); running = true; document.body.classList.add('in'); $('#start').classList.add('off'); $('#start').inert = true; cv.focus();
    hint(document.body.classList.contains('touch') ? 'حرّك الدايرة عشان تمشي، واسحب صباعك على الشاشة عشان تلف.' : 'امشي بالأسهم أو WASD، واسحب بالماوس عشان تلف.');
    requestAnimationFrame(t => { last = t; frame(t); });
  };
} catch (e) { console.error(e); fail('التحميل ما كملش. اتأكد من النت وافتح الصفحة تاني.'); }
export { setVisible, scene, camera, sky, pos, place, SPOTS, walkTo, route, step, clear, draw, reach, renderer, update };
