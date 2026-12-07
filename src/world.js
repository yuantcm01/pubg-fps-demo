/**
 * world.js — 程序化海岛 / 村庄 / 植被 / 道具
 * 一切资源都由代码生成，无外部模型依赖。
 */
import * as THREE from '../vendor/three.module.js';

export const MAP_SIZE = 480;
export const ISLAND_RADIUS = 205;
export const WATER_LEVEL = 0;

/* ---------------- 数学工具 ---------------- */
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- 噪声 ---------------- */
function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}
function valueNoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function fbm(x, y, oct = 4) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { s += valueNoise(x * f, y * f) * amp; norm += amp; f *= 2; amp *= 0.5; }
  return s / norm;
}

/* 村庄/仓库所在的平整地块 */
const FLAT_SPOTS = [
  { x: 8, z: -12, r: 52, y: 3.4 },
  { x: -82, z: 52, r: 30, y: 2.8 },
  { x: 96, z: 66, r: 26, y: 3.1 }
];

/* ---------------- 地形高度场 ---------------- */
export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const island = 1 - smoothstep(ISLAND_RADIUS * 0.70, ISLAND_RADIUS, r);

  let h = (fbm(x * 0.0085 + 3.1, z * 0.0085 - 7.7, 4) - 0.45) * 40 + 6.2;
  h += (fbm(x * 0.027 + 11, z * 0.027 + 4, 3) - 0.5) * 6.5;
  h *= island;
  h -= (1 - island) * 10;

  for (const s of FLAT_SPOTS) {
    const d = Math.hypot(x - s.x, z - s.z);
    const t = (1 - smoothstep(s.r * 0.5, s.r, d)) * 0.97;
    if (t > 0) h = lerp(h, s.y, t);
  }
  return h;
}

export function terrainNormal(x, z) {
  const e = 1.2;
  const hL = terrainHeight(x - e, z), hR = terrainHeight(x + e, z);
  const hD = terrainHeight(x, z - e), hU = terrainHeight(x, z + e);
  const n = new THREE.Vector3(hL - hR, 2 * e, hD - hU).normalize();
  return n;
}

export function isLand(x, z) {
  return terrainHeight(x, z) > 1.0 && Math.hypot(x, z) < ISLAND_RADIUS - 6;
}

/* ---------------- 道路 ---------------- */
export const ROAD_A = [
  [-190, 14], [-120, 8], [-70, 2], [-30, -6], [8, -12], [48, -2], [92, 12], [150, 8], [196, 2]
];
export const ROAD_B = [
  [8, -12], [4, -50], [-2, -95], [6, -140], [14, -178]
];

function roadSamples(path, step = 6) {
  const pts = [];
  for (let i = 0; i < path.length - 1; i++) {
    const [x0, z0] = path[i], [x1, z1] = path[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(2, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      pts.push([lerp(x0, x1, t), lerp(z0, z1, t)]);
    }
  }
  const last = path[path.length - 1];
  pts.push([last[0], last[1]]);
  return pts;
}

function distToRoads(x, z) {
  let best = 1e9;
  for (const path of [ROAD_A, ROAD_B]) {
    for (let i = 0; i < path.length - 1; i++) {
      const ax = path[i][0], az = path[i][1];
      const bx = path[i + 1][0], bz = path[i + 1][1];
      const dx = bx - ax, dz = bz - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = clamp(t, 0, 1);
      const px = ax + dx * t, pz = az + dz * t;
      best = Math.min(best, Math.hypot(x - px, z - pz));
    }
  }
  return best;
}

function buildRoad(scene, path, width, color) {
  const samples = roadSamples(path, 5);
  const verts = [], idx = [], cols = [];
  const half = width / 2;
  const c = new THREE.Color(color);
  for (let i = 0; i < samples.length; i++) {
    const [x, z] = samples[i];
    const [xn, zn] = samples[Math.min(i + 1, samples.length - 1)];
    const [xp, zp] = samples[Math.max(i - 1, 0)];
    let tx = xn - xp, tz = zn - zp;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    const nx = -tz, nz = tx;
    for (const s of [-1, 1]) {
      const px = x + nx * half * s, pz = z + nz * half * s;
      verts.push(px, terrainHeight(px, pz) + 0.12, pz);
      cols.push(c.r, c.g, c.b);
    }
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

/* ---------------- 天空 ---------------- */
function buildSky(scene, sunDir) {
  const geo = new THREE.SphereGeometry(1400, 32, 18);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x4f7fae) },
      midColor: { value: new THREE.Color(0x9fb7c2) },
      horizonColor: { value: new THREE.Color(0xdad6c0) },
      sunDir: { value: sunDir.clone().normalize() },
      sunColor: { value: new THREE.Color(0xfff0c8) }
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 topColor, midColor, horizonColor, sunColor;
      uniform vec3 sunDir;
      varying vec3 vWorld;
      void main() {
        vec3 d = normalize(vWorld);
        float h = clamp(d.y, -1.0, 1.0);
        vec3 col = mix(horizonColor, midColor, smoothstep(-0.02, 0.28, h));
        col = mix(col, topColor, smoothstep(0.2, 0.85, h));
        float sun = pow(max(dot(d, normalize(sunDir)), 0.0), 24.0);
        col += sunColor * sun * 0.55;
        col += sunColor * pow(max(dot(d, normalize(sunDir)), 0.0), 260.0) * 1.2;
        gl_FragColor = vec4(col, 1.0);
      }`
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}


function makeGroundTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n1 = valueNoise(x * 0.09, y * 0.09);
      const n2 = valueNoise(x * 0.42 + 30, y * 0.42 + 70);
      const v = 0.82 + n1 * 0.14 + n2 * 0.1;
      const i = (y * size + x) * 4;
      const g = Math.min(255, Math.max(0, v * 255));
      img.data[i] = g; img.data[i + 1] = g; img.data[i + 2] = g; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(52, 52);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ---------------- 建筑 ---------------- */
class Builder {
  constructor(scene, x, z, rot, colliders) {
    this.scene = scene; this.g = new THREE.Group();
    this.g.position.set(x, 0, z); this.g.rotation.y = rot;
    scene.add(this.g);
    this.x = x; this.z = z; this.rot = rot; this.col = colliders;
    this.c = Math.cos(rot); this.s = Math.sin(rot);
  }
  box(lx, ly, lz, sx, sy, sz, mat, collide = true, rotLocal = 0, shadow = true) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(lx, ly, lz);
    m.rotation.y = rotLocal;
    m.castShadow = shadow; m.receiveShadow = true;
    this.g.add(m);
    if (collide) {
      const wx = this.x + this.c * lx + this.s * lz;
      const wz = this.z - this.s * lx + this.c * lz;
      this.col.push({
        cx: wx, cy: ly, cz: wz,
        hx: sx / 2, hy: sy / 2, hz: sz / 2,
        rot: this.rot + rotLocal, tag: 'building'
      });
    }
    return m;
  }
  /** 带洞口的墙：u 沿墙长度方向 */
  wall(cx, cz, len, height, thick, groundY, mat, rotLocal, hole) {
    const cos = Math.cos(rotLocal), sin = Math.sin(rotLocal);
    const put = (u, y, su, sy, sz2) => {
      const lx = cx + u * cos, lz = cz - u * sin;
      this.box(lx, y, lz, su, sy, sz2, mat, true, rotLocal);
    };
    if (!hole) {
      put(0, groundY + height / 2, len, height, thick);
      return;
    }
    const hStart = hole.offset - hole.width / 2;
    const hEnd = hole.offset + hole.width / 2;
    const leftLen = hStart + len / 2;
    const rightLen = len / 2 - hEnd;
    if (leftLen > 0.05) put(-len / 2 + leftLen / 2, groundY + height / 2, leftLen, height, thick);
    if (rightLen > 0.05) put(hEnd + rightLen / 2, groundY + height / 2, rightLen, height, thick);
    if (hole.bottom > 0.05) put(hole.offset, groundY + hole.bottom / 2, hole.width, hole.bottom, thick);
    const topH = height - hole.top;
    if (topH > 0.05) put(hole.offset, groundY + hole.top + topH / 2, hole.width, topH, thick);
  }
}

function makeHouse(scene, colliders, rng, x, z, rot, opt) {
  const W = opt.w, D = opt.d, H = opt.h;
  const groundY = Math.max(
    terrainHeight(x, z),
    terrainHeight(x + W / 2, z + D / 2),
    terrainHeight(x - W / 2, z + D / 2),
    terrainHeight(x + W / 2, z - D / 2),
    terrainHeight(x - W / 2, z - D / 2)
  ) + 0.12;

  const r = 0.92 + rng() * 0.16;
  const wallMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(opt.wall).multiplyScalar(r), roughness: 0.85, metalness: 0.02
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(opt.roof).multiplyScalar(0.9 + rng() * 0.2), roughness: 0.78
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x3b3a34, roughness: 0.9 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x7c7566, roughness: 1.0 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x2d3b40, roughness: 0.15, metalness: 0.6, transparent: true, opacity: 0.55
  });

  const b = new Builder(scene, x, z, rot, colliders);
  const t = 0.28;

  // 地基
  b.box(0, groundY - 0.12, 0, W + 0.36, 0.26, D + 0.36, floorMat, false);

  // 四壁（前墙带门）
  const doorW = opt.doorW || 1.7, doorH = Math.min(2.4, H - 0.9);
  b.wall(0, D / 2, W, H, t, groundY, wallMat, 0, { offset: 0, width: doorW, bottom: 0, top: doorH });
  b.wall(0, -D / 2, W, H, t, groundY, wallMat, 0, W > 7 ? { offset: -W / 4, width: 1.6, bottom: 1.05, top: 2.25 } : null);
  b.wall(-W / 2, 0, D, H, t, groundY, wallMat, Math.PI / 2, D > 6 ? { offset: 0, width: 1.5, bottom: 1.05, top: 2.25 } : null);
  b.wall(W / 2, 0, D, H, t, groundY, wallMat, Math.PI / 2, D > 6 ? { offset: 0, width: 1.5, bottom: 1.05, top: 2.25 } : null);

  // 窗框
  const winTrim = new THREE.MeshStandardMaterial({ color: 0x6b6455, roughness: 0.95 });
  const frameSet = (px, pz, w, rotL) => {
    b.box(px, groundY + 2.32, pz, w + 0.16, 0.1, 0.12, winTrim, false, rotL);
    b.box(px, groundY + 1.66, pz, w + 0.16, 0.1, 0.12, winTrim, false, rotL);
  };
  if (D > 6) { frameSet(-W / 2, 0, 1.5, Math.PI / 2); frameSet(W / 2, 0, 1.5, Math.PI / 2); }
  if (W > 7) frameSet(-W / 4, -D / 2, 1.6, 0);

  // 玻璃
  const glass = (px, pz, w, rotL) => b.box(px, groundY + 1.65, pz, w, 1.2, 0.08, glassMat, false, rotL, false);
  if (D > 6) {
    glass(-W / 2, 0, 1.5, Math.PI / 2);
    glass(W / 2, 0, 1.5, Math.PI / 2);
  }
  if (W > 7) glass(-W / 4, -D / 2, 1.6, 0);

  // 屋顶
  if (opt.pitched) {
    const rise = Math.min(W, D) * 0.34;
    const halfD = D / 2 + 0.35;
    const ang = Math.atan2(rise, halfD);
    const slopeLen = Math.hypot(halfD, rise);
    for (const sgn of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(W + 0.8, 0.26, slopeLen), roofMat);
      m.position.set(0, groundY + H + rise / 2, (sgn * halfD) / 2);
      m.rotation.x = sgn > 0 ? ang : Math.PI - ang;
      m.castShadow = true; m.receiveShadow = true;
      b.g.add(m);
    }
    // 山墙
    const gableMat = wallMat;
    for (const sgn of [-1, 1]) {
      const shape = new THREE.Shape();
      shape.moveTo(-D / 2, 0); shape.lineTo(D / 2, 0); shape.lineTo(0, rise); shape.lineTo(-D / 2, 0);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
      const m = new THREE.Mesh(geo, gableMat);
      m.position.set(sgn * (W / 2) - t / 2, groundY + H, 0);
      m.rotation.y = Math.PI / 2;
      m.castShadow = true;
      b.g.add(m);
    }
  } else {
    b.box(0, groundY + H + 0.16, 0, W + 0.5, 0.32, D + 0.5, roofMat, false);
    // 女儿墙
    const pw = 0.18;
    b.box(0, groundY + H + 0.65, D / 2, W + 0.5, 0.7, pw, roofMat, false);
    b.box(0, groundY + H + 0.65, -D / 2, W + 0.5, 0.7, pw, roofMat, false);
    b.box(W / 2, groundY + H + 0.65, 0, pw, 0.7, D + 0.5, roofMat, false);
    b.box(-W / 2, groundY + H + 0.65, 0, pw, 0.7, D + 0.5, roofMat, false);
  }

  // 室内杂物
  const crates = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < crates; i++) {
    const cx = (rng() - 0.5) * (W - 2.4);
    const cz = (rng() - 0.5) * (D - 2.4);
    const s = 0.8 + rng() * 0.5;
    b.box(cx, groundY + s / 2, cz, s, s, s, darkMat, false, rng() * Math.PI);
  }

  // 基座 / 门窗边框
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x77705f, roughness: 1.0 });
  b.box(0, groundY + 0.24, 0, W + 0.34, 0.48, D + 0.34, baseMat, false);
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x4a453a, roughness: 0.9 });
  // 门框
  b.box(-doorW / 2 - 0.07, groundY + doorH / 2, D / 2 + 0.03, 0.14, doorH, 0.12, frameMat, false);
  b.box(doorW / 2 + 0.07, groundY + doorH / 2, D / 2 + 0.03, 0.14, doorH, 0.12, frameMat, false);
  b.box(0, groundY + doorH + 0.09, D / 2 + 0.03, doorW + 0.4, 0.18, 0.12, frameMat, false);
  // 窗台
  if (D > 6) {
    b.box(-W / 2 - 0.03, groundY + 1.02, 0, 0.14, 0.1, 1.8, frameMat, false);
    b.box(W / 2 + 0.03, groundY + 1.02, 0, 0.14, 0.1, 1.8, frameMat, false);
  }
  if (W > 7) b.box(-W / 4, groundY + 1.02, -D / 2 - 0.03, 1.9, 0.1, 0.14, frameMat, false);

  // 室内地面
  b.box(0, groundY + 0.03, 0, W - 0.3, 0.1, D - 0.3, floorMat, false);

  // 门口台阶
  b.box(0, groundY + 0.06, D / 2 + 0.45, 2.4, 0.24, 0.9, floorMat, false);

  b.g.traverse(o => { if (o.isMesh) o.receiveShadow = true; });
  return { x, z, rot, W, D, H, groundY };
}

/* ---------------- 树木 / 石头 ---------------- */
function scatterTrees(scene, rng, colliders, spots) {
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.34, 4.4, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b4632, roughness: 0.95 });
  const leafGeo = new THREE.IcosahedronGeometry(1, 1);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
  const pineGeo = new THREE.ConeGeometry(1, 2.6, 7);
  const pineMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, flatShading: true });

  const positions = [];
  let guard = 0;
  while (positions.length < 340 && guard < 4000) {
    guard++;
    const x = (rng() - 0.5) * MAP_SIZE * 0.9;
    const z = (rng() - 0.5) * MAP_SIZE * 0.9;
    if (!isLand(x, z)) continue;
    if (distToRoads(x, z) < 7) continue;
    let tooClose = false;
    for (const s of FLAT_SPOTS) {
      if (Math.hypot(x - s.x, z - s.z) < s.r * 0.78) { tooClose = true; break; }
    }
    if (tooClose) continue;
    if (terrainNormal(x, z).y < 0.86) continue;
    positions.push([x, z, rng()]);
  }

  const broad = positions.filter(p => p[2] > 0.28);
  const pines = positions.filter(p => p[2] <= 0.28);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  const color = new THREE.Color();

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, positions.length);
  trunks.castShadow = true;
  let ti = 0;
  const place = (arr, mesh, leafMesh, leafScale, leafY, colorA, colorB) => {
    let i = 0;
    for (const [x, z, rnd] of arr) {
      const y = terrainHeight(x, z);
      const sc = 0.8 + rnd * 0.75;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd * 6.283);
      m.compose(v.set(x, y + 2.2 * sc, z), q, s.set(sc, sc, sc));
      mesh.setMatrixAt(i, m);
      const fs = sc * leafScale;
      m.compose(v.set(x, y + leafY * sc, z), q, s.set(fs, fs * 0.85, fs));
      leafMesh.setMatrixAt(i, m);
      color.set(colorA).lerp(new THREE.Color(colorB), rnd);
      leafMesh.setColorAt(i, color);
      i++;
    }
    mesh.count = i; leafMesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    leafMesh.instanceMatrix.needsUpdate = true;
    if (leafMesh.instanceColor) leafMesh.instanceColor.needsUpdate = true;
  };

  const broadLeaves = new THREE.InstancedMesh(leafGeo, leafMat, broad.length);
  broadLeaves.castShadow = true;
  place(broad, trunks, broadLeaves, 2.5, 4.3, 0x4c6b31, 0x6f8a44);

  // 树干也用于森林（复用一个 InstancedMesh 不方便，这里把两批树干的矩阵合并）
  let trunkIdx = 0;
  for (const arr of [broad, pines]) {
    for (const [x, z, rnd] of arr) {
      const y = terrainHeight(x, z);
      const sc = 0.8 + rnd * 0.75;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd * 6.283);
      m.compose(v.set(x, y + 2.2 * sc, z), q, s.set(sc, sc, sc));
      trunks.setMatrixAt(trunkIdx++, m);
      colliders.push({ cx: x, cy: y + 2.2 * sc, cz: z, hx: 0.34 * sc, hy: 2.2 * sc, hz: 0.34 * sc, rot: 0, tag: 'tree' });
    }
  }
  trunks.count = trunkIdx;
  trunks.instanceMatrix.needsUpdate = true;
  scene.add(trunks, broadLeaves);

  const pineMesh = new THREE.InstancedMesh(pineGeo, pineMat, pines.length);
  pineMesh.castShadow = true;
  place(pines, new THREE.InstancedMesh(new THREE.BufferGeometry(), trunkMat, pines.length), pineMesh, 1.9, 4.2, 0x35502b, 0x4a6633);
  pineMesh.count = pines.length;
  scene.add(pineMesh);
}


function scatterBushes(scene, rng, buildingSpots) {
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  const count = 300;
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const color = new THREE.Color();
  let i = 0, guard = 0;
  while (i < count && guard < 4000) {
    guard++;
    const x = (rng() - 0.5) * MAP_SIZE * 0.86;
    const z = (rng() - 0.5) * MAP_SIZE * 0.86;
    if (!isLand(x, z) || distToRoads(x, z) < 4) continue;
    if (Math.hypot(x - 12, z - 34) < 14) continue;
    let nearBuilding = false;
    for (const b of buildingSpots) if (Math.hypot(x - b.x, z - b.z) < Math.max(b.W, b.D) * 0.75 + 3) { nearBuilding = true; break; }
    if (nearBuilding) continue;
    const y = terrainHeight(x, z);
    const sc = 0.28 + rng() * 0.5;
    q.setFromEuler(new THREE.Euler(rng() * 0.4, rng() * 6.28, rng() * 0.4));
    m.compose(v.set(x, y + sc * 0.35, z), q, s.set(sc, sc * 0.66, sc));
    mesh.setMatrixAt(i, m);
    color.setHex(0x4b5c32).lerp(new THREE.Color(0x6d7a48), rng());
    mesh.setColorAt(i, color);
    i++;
  }
  mesh.count = i;
  scene.add(mesh);
}

function scatterRocks(scene, rng, colliders, count = 70) {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0x8b877a, roughness: 1, flatShading: true });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.castShadow = true; mesh.receiveShadow = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const color = new THREE.Color();
  let i = 0, guard = 0;
  while (i < count && guard < 2000) {
    guard++;
    const x = (rng() - 0.5) * MAP_SIZE * 0.85;
    const z = (rng() - 0.5) * MAP_SIZE * 0.85;
    if (!isLand(x, z) || distToRoads(x, z) < 6) continue;
    const y = terrainHeight(x, z);
    const sc = 0.5 + rng() * 1.8;
    q.setFromEuler(new THREE.Euler(rng() * 0.5, rng() * 6.2, rng() * 0.5));
    m.compose(v.set(x, y + sc * 0.35, z), q, s.set(sc, sc * 0.7, sc * 1.1));
    mesh.setMatrixAt(i, m);
    color.setHex(0x8b877a).multiplyScalar(0.75 + rng() * 0.45);
    mesh.setColorAt(i, color);
    if (sc > 0.9) colliders.push({ cx: x, cy: y + sc * 0.35, cz: z, hx: sc * 0.7, hy: sc * 0.5, hz: sc * 0.8, rot: 0, tag: 'rock' });
    i++;
  }
  mesh.count = i;
  scene.add(mesh);
}

function makeCrates(scene, rng, colliders, x, z) {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0x9a7443, roughness: 0.9 });
  const mat2 = new THREE.MeshStandardMaterial({ color: 0x6f7c5a, roughness: 0.9 });
  const mats = [mat, mat2, new THREE.MeshStandardMaterial({ color: 0x8f8c80, roughness: 0.85 })];
  const n = 2 + Math.floor(rng() * 4);
  for (let i = 0; i < n; i++) {
    const ox = (rng() - 0.5) * 7, oz = (rng() - 0.5) * 7;
    const px = x + ox, pz = z + oz;
    const gy = terrainHeight(px, pz);
    const s = 0.9 + rng() * 0.5;
    const rot = rng() * Math.PI;
    const m = new THREE.Mesh(geo, mats[Math.floor(rng() * mats.length)]);
    m.position.set(px, gy + s / 2, pz);
    m.scale.set(s, s * (0.8 + rng() * 0.5), s);
    m.rotation.y = rot;
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    if (rng() > 0.5) {
      const sy = m.scale.y;
      colliders.push({ cx: px, cy: gy + (s * sy) / 2, cz: pz, hx: s / 2, hy: (s * sy) / 2, hz: s / 2, rot, tag: 'crate' });
    }
  }
}

function makeBarrels(scene, rng, colliders, x, z) {
  const geo = new THREE.CylinderGeometry(0.42, 0.42, 1.05, 12);
  const colors = [0x8b3a2a, 0x3f5a63, 0x6b6b48];
  const n = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const px = x + (rng() - 0.5) * 6, pz = z + (rng() - 0.5) * 6;
    const gy = terrainHeight(px, pz);
    const mat = new THREE.MeshStandardMaterial({ color: colors[Math.floor(rng() * 3)], roughness: 0.85, metalness: 0.25 });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, gy + 0.53, pz);
    m.castShadow = true; m.receiveShadow = true;
    if (rng() > 0.75) { m.rotation.z = Math.PI / 2; m.position.y = gy + 0.42; }
    scene.add(m);
    colliders.push({ cx: px, cy: gy + 0.53, cz: pz, hx: 0.42, hy: 0.53, hz: 0.42, rot: 0, tag: 'barrel' });
  }
}

function makeFence(scene, colliders, x, z, len, rot) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x8a7f68, roughness: 0.95 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x6f6552, roughness: 1 });
  const n = Math.max(1, Math.round(len / 2.4));
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n - 0.5;
    const ox = Math.cos(rot) * len * t, oz = -Math.sin(rot) * len * t;
    const gy = terrainHeight(x + ox, z + oz);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(len / n, 0.12, 0.1), mat);
    rail.position.set(x + ox, gy + 0.95, z + oz);
    rail.rotation.y = rot;
    rail.castShadow = true;
    scene.add(rail);
    const rail2 = rail.clone();
    rail2.position.y = gy + 0.5;
    scene.add(rail2);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.25, 0.12), postMat);
    post.position.set(x + ox - (len / n / 2) * Math.cos(rot), gy + 0.62, z + oz + (len / n / 2) * Math.sin(rot));
    post.castShadow = true;
    scene.add(post);
  }
  colliders.push({
    cx: x + Math.cos(rot) * 0, cy: terrainHeight(x, z) + 0.65, cz: z,
    hx: len / 2, hy: 0.65, hz: 0.09, rot, tag: 'fence'
  });
}

function makeVehicle(scene, colliders, x, z, rot, color) {
  const gy = terrainHeight(x, z);
  const g = new THREE.Group();
  g.position.set(x, gy, z);
  g.rotation.y = rot;
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.15 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x25251f, roughness: 0.95 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x2a3a3d, roughness: 0.2, metalness: 0.6 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.0, 2.0), bodyMat);
  body.position.y = 1.05; body.castShadow = true; g.add(body);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.95, 1.85), bodyMat);
  cabin.position.set(-0.2, 1.95, 0); cabin.castShadow = true; g.add(cabin);

  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.7, 1.7), glassMat);
  glass.position.set(0.82, 1.98, 0); g.add(glass);
  const glass2 = glass.clone(); glass2.position.x = -1.22; g.add(glass2);

  const wheelGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.34, 12);
  for (const [wx, wz] of [[1.4, 0.95], [1.4, -0.95], [-1.4, 0.95], [-1.4, -0.95]]) {
    const w = new THREE.Mesh(wheelGeo, darkMat);
    w.position.set(wx, 0.48, wz);
    w.rotation.x = Math.PI / 2;
    w.castShadow = true;
    g.add(w);
  }
  scene.add(g);
  colliders.push({ cx: x, cy: gy + 1.2, cz: z, hx: 2.1, hy: 1.2, hz: 1.0, rot, tag: 'vehicle' });
  return { x, z };
}

function makePole(scene, x, z) {
  const gy = terrainHeight(x, z);
  if (gy < 1.2) return;
  const mat = new THREE.MeshStandardMaterial({ color: 0x6b6355, roughness: 0.95 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.18, 9, 6), mat);
  pole.position.set(x, gy + 4.5, z);
  pole.castShadow = true;
  scene.add(pole);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 0.12), mat);
  arm.position.set(x, gy + 8.4, z);
  scene.add(arm);
}

/* ---------------- 云 ---------------- */
function buildClouds(scene, rng) {
  const geo = new THREE.SphereGeometry(1, 8, 6);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xf1f4f6, transparent: true, opacity: 0.62,
    depthWrite: false, fog: true
  });
  const cluster = new THREE.InstancedMesh(geo, mat, 240);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  let i = 0;
  for (let c = 0; c < 40; c++) {
    const cx = (rng() - 0.5) * 1100, cz = (rng() - 0.5) * 1100;
    const cy = 130 + rng() * 70;
    for (let k = 0; k < 6 && i < 240; k++) {
      const sc = 12 + rng() * 22;
      m.compose(
        v.set(cx + (rng() - 0.5) * 60, cy + (rng() - 0.5) * 10, cz + (rng() - 0.5) * 60),
        q.setFromEuler(new THREE.Euler(0, rng() * 6.2, 0)),
        s.set(sc, sc * 0.45, sc)
      );
      cluster.setMatrixAt(i++, m);
    }
  }
  cluster.count = i;
  cluster.frustumCulled = false;
  scene.add(cluster);
}

/* ---------------- 主构建 ---------------- */
export function buildWorld(scene, onProgress = () => {}) {
  const colliders = [];
  const rng = mulberry32(20241207);

  scene.background = new THREE.Color(0xc9cfc0);
  scene.fog = new THREE.Fog(0xd2d5c6, 190, 900);

  const sunDir = new THREE.Vector3(0.42, 0.72, 0.35).normalize();
  buildSky(scene, sunDir);
  onProgress(0.1);

  const hemi = new THREE.HemisphereLight(0xc6d9e9, 0x515a3c, 1.15);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffeed2, 1.85);
  sun.position.copy(sunDir).multiplyScalar(160);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 400;
  const sc = 90;
  sun.shadow.camera.left = -sc; sun.shadow.camera.right = sc;
  sun.shadow.camera.top = sc; sun.shadow.camera.bottom = -sc;
  sun.shadow.bias = -0.0009;
  sun.shadow.normalBias = 0.035;
  scene.add(sun);
  scene.add(sun.target);

  const amb = new THREE.AmbientLight(0xffffff, 0.25);
  scene.add(amb);
  onProgress(0.16);

  /* --- 地形 --- */
  const SEG = 180;
  const geo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cTmp = new THREE.Color();
  const sand = new THREE.Color(0xc3b58c);
  const wetSand = new THREE.Color(0x8f8468);
  const grass = new THREE.Color(0x55612f);
  const dryGrass = new THREE.Color(0x767745);
  const highGrass = new THREE.Color(0x4e5a2c);
  const dirt = new THREE.Color(0x7d6f4a);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const y = terrainHeight(x, z);
    pos.setY(i, y);
    const n = fbm(x * 0.045 + 5, z * 0.045 - 3, 3);
    if (y < 0.5) cTmp.copy(wetSand);
    else if (y < 1.8) cTmp.copy(sand);
    else {
      cTmp.copy(grass).lerp(dryGrass, smoothstep(0.45, 0.8, n));
      if (y > 12) cTmp.lerp(highGrass, 0.5);
      if (n > 0.8) cTmp.lerp(dirt, 0.4);
    }
    const fine = fbm(x * 0.33 + 2, z * 0.33 - 9, 2);
    const shade = (0.88 + n * 0.2) * (0.93 + fine * 0.14);
    colors[i * 3] = cTmp.r * shade;
    colors[i * 3 + 1] = cTmp.g * shade;
    colors[i * 3 + 2] = cTmp.b * shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: makeGroundTexture(), roughness: 0.97, metalness: 0 });
  const terrain = new THREE.Mesh(geo, terrainMat);
  terrain.receiveShadow = true;
  scene.add(terrain);
  onProgress(0.35);

  /* --- 海 --- */
  const waterGeo = new THREE.PlaneGeometry(2600, 2600, 1, 1);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshPhongMaterial({
    color: 0x1d4152, specular: 0x74b0c6, shininess: 70,
    transparent: true, opacity: 0.93
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.position.y = WATER_LEVEL - 0.35;
  scene.add(water);

  /* --- 道路 --- */
  buildRoad(scene, ROAD_A, 7, 0x4d493f);
  buildRoad(scene, ROAD_B, 5.6, 0x54503f);
  onProgress(0.45);

  /* --- 建筑群 --- */
  const buildingSpots = [];
  const village = { x: FLAT_SPOTS[0].x, z: FLAT_SPOTS[0].z };

  const houseSpecs = [
    [-14, -6, 0.05, 10, 8, 5.2, 'pitched'],
    [4, -20, -0.35, 11, 9, 5.6, 'pitched'],
    [22, -8, 1.2, 9, 8, 5.0, 'pitched'],
    [-8, 14, 0.6, 10, 7.5, 5.4, 'pitched'],
    [16, 16, -0.15, 12, 8, 5.4, 'pitched'],
    [30, 4, 0.9, 9, 7, 4.8, 'flat'],
    [-30, 6, 2.1, 10, 8, 5.2, 'pitched'],
    [-26, -22, 0.4, 8, 7, 4.6, 'pitched'],
    [-2, 32, 1.7, 9, 7, 4.8, 'pitched'],
    [40, -18, 0.2, 13, 8, 5.2, 'flat'],
    [-40, 22, -0.5, 11, 8, 5.0, 'pitched'],
    [52, 24, 1.0, 9, 7, 4.6, 'pitched']
  ];
  const walls = [0xd3c6a4, 0xc0b79f, 0xa9b1b4, 0xcfbfa0, 0xb5ae9d];
  const roofs = [0x7b4636, 0x5a5150, 0x6e4433, 0x4d5654];

  houseSpecs.forEach((s, i) => {
    const x = village.x + s[0], z = village.z + s[1];
    const info = makeHouse(scene, colliders, rng, x, z, s[2], {
      w: s[3], d: s[4], h: s[5], pitched: s[6] === 'pitched',
      wall: walls[i % walls.length], roof: roofs[i % roofs.length]
    });
    buildingSpots.push(info);
  });

  // 仓库（大跨度平顶）
  for (const [wx, wz, wrt, ww, wd, wh] of [
    [-82, 52, 0.35, 22, 13, 7.5],
    [-102, 38, 1.25, 16, 10, 6.5],
    [96, 66, -0.6, 14, 10, 6.0]
  ]) {
    const info = makeHouse(scene, colliders, rng, wx, wz, wrt, {
      w: ww, d: wd, h: wh, pitched: false, wall: 0x93968f, roof: 0x6c706c, doorW: 5.2
    });
    buildingSpots.push(info);
  }
  onProgress(0.62);

  /* --- 围栏 / 载具 / 物资点 --- */
  for (const b of buildingSpots.slice(0, 7)) {
    if (rng() > 0.45) {
      makeFence(scene, colliders, b.x + (rng() - 0.5) * 8, b.z + b.D / 2 + 3.5,
        Math.min(b.W + 3, 9), b.rot + (rng() - 0.5) * 0.2);
    }
  }
  const vehicles = [];
  for (const [vx, vz, vr, vc] of [
    [-4, 2, 0.4, 0x5a6b4a], [26, -22, 1.9, 0x7a6b4c], [-70, 44, 0.9, 0x4d5a63],
    [88, 60, -0.4, 0x6b5a45], [12, -46, 2.4, 0x55603f]
  ]) {
    vehicles.push(makeVehicle(scene, colliders, vx, vz, vr, vc));
  }

  for (const b of buildingSpots) {
    for (let k = 0; k < 3; k++) {
      const ang = rng() * Math.PI * 2;
      const rad = Math.max(b.W, b.D) * 0.7 + 2.5;
      const px = b.x + Math.cos(ang) * rad, pz = b.z + Math.sin(ang) * rad;
      if (isLand(px, pz)) makeCrates(scene, rng, colliders, px, pz);
    }
    makeBarrels(scene, rng, colliders, b.x + 3, b.z + 3);
  }
  onProgress(0.72);

  /* --- 植被 --- */
  scatterTrees(scene, rng, colliders, FLAT_SPOTS);
  scatterRocks(scene, rng, colliders);
  scatterBushes(scene, rng, buildingSpots);
  onProgress(0.86);

  // 电线杆沿主路
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const idx = Math.floor(t * (ROAD_A.length - 1));
    const [ax, az] = ROAD_A[idx];
    const [bx, bz] = ROAD_A[idx + 1] || ROAD_A[idx];
    const x = lerp(ax, bx, t * (ROAD_A.length - 1) - idx) + 7;
    const z = lerp(az, bz, t * (ROAD_A.length - 1) - idx) + 4;
    makePole(scene, x, z);
  }

  buildClouds(scene, rng);
  onProgress(1.0);

  /* --- 刷怪点 / 物资点 --- */
  const lootSpots = [];
  for (const b of buildingSpots) {
    lootSpots.push({ x: b.x + (rng() - 0.5) * 3, z: b.z + (rng() - 0.5) * 3, y: b.groundY + 0.35 });
    for (const v of vehicles) {
      if (Math.hypot(v.x - b.x, v.z - b.z) < 30) {
        lootSpots.push({ x: v.x + 2.2, z: v.z + 1.2, y: terrainHeight(v.x + 2.2, v.z + 1.2) + 0.35 });
      }
    }
  }

  const spawnPoints = [];
  let guard = 0;
  while (spawnPoints.length < 120 && guard < 3000) {
    guard++;
    const a = rng() * Math.PI * 2;
    const r = 18 + rng() * 135;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!isLand(x, z)) continue;
    const y = terrainHeight(x, z);
    if (y < 1.2) continue;
    if (terrainNormal(x, z).y < 0.8) continue;
    spawnPoints.push({ x, y, z });
  }

  const sunTarget = new THREE.Vector3();

  return {
    colliders, buildingSpots, lootSpots, spawnPoints, sun, hemi, terrain, water,
    village, sunTarget,
    update(playerPos) {
      sun.position.set(playerPos.x + sunDir.x * 120, playerPos.y + sunDir.y * 120, playerPos.z + sunDir.z * 120);
      sun.target.position.set(playerPos.x, playerPos.y, playerPos.z);
      sun.target.updateMatrixWorld();
    }
  };
}
