/**
 * weapon.js — AKM 第一人称武器：机瞄 / 后坐力 / 弹道 / 弹孔 / 曳光 / 枪口火焰
 */
import * as THREE from '../vendor/three.module.js';
import { clamp, lerp } from './world.js';

function flashTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,235,1)');
  g.addColorStop(0.25, 'rgba(255,215,120,0.95)');
  g.addColorStop(0.6, 'rgba(255,140,30,0.45)');
  g.addColorStop(1, 'rgba(255,90,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Weapon {
  constructor(scene, camera, world, player, opts = {}) {
    this.scene = scene;
    this.camera = camera;
    this.world = world;
    this.player = player;
    this.trace = opts.trace || (() => null);
    this.onShot = opts.onShot || (() => {});
    this.onHit = opts.onHit || (() => {});
    this.onReloadSound = opts.onReloadSound || (() => {});
    this.onEmpty = opts.onEmpty || (() => {});

    this.name = 'AKM';
    this.magSize = 30;
    this.mag = 30;
    this.reserve = 90;
    this.fireInterval = 0.1;     // 600 rpm
    this.cooldown = 0;
    this.reloading = false;
    this.reloadTime = 2.3;
    this.reloadT = 0;
    this.ads = 0;
    this.adsTarget = 0;
    this.bloom = 0;
    this.kick = 0;
    this.swayT = 0;
    this.sprintT = 0;

    this.hipPos = new THREE.Vector3(0.3, -0.3, -0.56);
    this.adsPos = new THREE.Vector3(0.0, -0.078, -0.62);

    this.buildViewModel();
    this.initEffects();
  }

  /* ---------- 枪械模型（纯几何体搭建） ---------- */
  buildViewModel() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x3a3f3a, roughness: 0.55, metalness: 0.2 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x2b2f2b, roughness: 0.5, metalness: 0.35 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 0.7, metalness: 0.04 });
    const magMat = new THREE.MeshStandardMaterial({ color: 0x3d443c, roughness: 0.65, metalness: 0.15 });
    const glove = new THREE.MeshStandardMaterial({ color: 0x3b362a, roughness: 0.95 });

    const box = (sx, sy, sz, x, y, z, mat, rx = 0, ry = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, 0);
      g.add(m);
      return m;
    };

    // 机匣 / 护木 / 枪管
    box(0.072, 0.098, 0.44, 0, 0, -0.06, metal);
    box(0.062, 0.072, 0.26, 0, -0.004, -0.4, wood);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.42, 10), darkMetal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.014, -0.63);
    g.add(barrel);
    box(0.05, 0.05, 0.09, 0, 0.012, -0.5, darkMetal);
    // 准星 / 照门
    box(0.012, 0.045, 0.014, 0, 0.062, -0.795, darkMetal);
    box(0.036, 0.012, 0.014, 0, 0.052, -0.795, darkMetal);
    box(0.028, 0.03, 0.02, 0, 0.058, -0.12, darkMetal);
    box(0.006, 0.016, 0.008, 0, 0.073, -0.12, darkMetal);
    // 弹匣（弯弹匣用两段拼）
    box(0.058, 0.15, 0.08, 0, -0.1, -0.02, magMat, 0.22);
    box(0.054, 0.1, 0.075, 0, -0.185, 0.0, magMat, 0.5);
    // 握把 / 枪托（枪托在开镜时隐藏，避免遮挡准心）
    box(0.048, 0.13, 0.062, 0, -0.105, 0.135, metal, -0.38);
    const stockBody = box(0.05, 0.082, 0.2, 0, -0.012, 0.245, wood);
    const buttPlate = box(0.056, 0.105, 0.05, 0, 0.004, 0.355, wood);
    this.stockParts = [stockBody, buttPlate];
    // 拉机柄
    box(0.03, 0.02, 0.05, 0.055, 0.045, 0.03, darkMetal);
    // 手套
    box(0.085, 0.1, 0.13, 0.012, -0.098, 0.135, glove, -0.3);
    box(0.09, 0.08, 0.16, -0.005, -0.07, -0.37, glove, 0.12);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.014, -0.85);
    g.add(muzzle);
    this.muzzleAnchor = muzzle;

    // 枪口火焰
    const flashMat = new THREE.MeshBasicMaterial({
      map: flashTexture(), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
    });
    this.muzzleFlash = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), flashMat);
    this.muzzleFlash.position.set(0, 0.014, -0.86);
    this.muzzleFlash.visible = false;
    g.add(this.muzzleFlash);

    this.flashLight = new THREE.PointLight(0xffb659, 0, 6, 2);
    this.flashLight.position.copy(muzzle.position);
    g.add(this.flashLight);

    g.scale.setScalar(0.62);
    g.position.copy(this.hipPos);
    g.renderOrder = 10;
    g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; } });

    // 视角枪专属补光：保证枪械在逆光/阴影里也清晰
    const vmLight = new THREE.DirectionalLight(0xfff6e2, 2.2);
    vmLight.position.set(0.6, 0.9, 0.7);
    vmLight.target.position.set(0, 0, -1);
    this.camera.add(vmLight, vmLight.target);
    const vmFill = new THREE.AmbientLight(0xb9c6d2, 0.5);
    this.camera.add(vmFill);

    this.camera.add(g);
    this.view = g;
  }

  /* ---------- 特效池 ---------- */
  initEffects() {
    this.impactTex = flashTexture();
    this.decals = [];
    this.flashes = [];
    this.tracers = [];
    this.decalGeo = new THREE.CircleGeometry(0.07, 8);
    this.decalMat = new THREE.MeshBasicMaterial({
      color: 0x2a251c, transparent: true, opacity: 0.7,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4
    });
  }

  addDecal(point, normal) {
    const m = new THREE.Mesh(this.decalGeo, this.decalMat);
    m.position.set(point.x + normal.x * 0.02, point.y + normal.y * 0.02, point.z + normal.z * 0.02);
    m.lookAt(point.x + normal.x, point.y + normal.y, point.z + normal.z);
    m.visible = true;
    this.scene.add(m);
    this.decals.push(m);
    if (this.decals.length > 70) {
      const old = this.decals.shift();
      this.scene.remove(old);
    }
  }

  addImpactFlash(point, scale = 0.35) {
    const mat = new THREE.SpriteMaterial({
      map: this.impactTex, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    const s = new THREE.Sprite(mat);
    s.position.set(point.x, point.y, point.z);
    s.scale.setScalar(scale);
    this.scene.add(s);
    this.flashes.push({ s, life: 0.13, max: 0.13 });
  }

  addTracer(from, to) {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(from.x, from.y, from.z),
      new THREE.Vector3(to.x, to.y, to.z)
    ]);
    const mat = new THREE.LineBasicMaterial({
      color: 0xffd27a, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.tracers.push({ line, life: 0.07, max: 0.07 });
  }

  /* ---------- 开火 ---------- */
  tryReload() {
    if (this.reloading || this.mag === this.magSize || this.reserve <= 0) return;
    this.reloading = true;
    this.reloadT = 0;
    this.onReloadSound('start');
  }

  finishReload() {
    const need = this.magSize - this.mag;
    const take = Math.min(need, this.reserve);
    this.mag += take;
    this.reserve -= take;
    this.reloading = false;
    this.onReloadSound('end');
  }

  addAmmo(n) { this.reserve = Math.min(240, this.reserve + n); }

  fire() {
    if (this.reloading) return;
    if (this.mag <= 0) {
      this.onEmpty();
      this.cooldown = 0.35;
      return;
    }
    this.mag--;
    this.cooldown = this.fireInterval;
    this.bloom = Math.min(0.05, this.bloom + 0.0075);
    this.kick = 1;

    const adsF = this.ads;
    const moveFactor = clamp(this.player.speed / 7.8, 0, 1);
    const spread = lerp(0.0135, 0.0022, adsF) * (1 + moveFactor * 1.6 + this.bloom * 4) * (this.player.onGround ? 1 : 1.9);

    const origin = new THREE.Vector3();
    this.camera.getWorldPosition(origin);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);

    // 圆形随机扩散
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * spread;
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();

    // 后坐力
    const kickPitch = lerp(0.021, 0.0125, adsF) * (0.85 + Math.random() * 0.3);
    const kickYaw = (Math.random() - 0.5) * lerp(0.012, 0.006, adsF);
    this.player.addRecoil(kickPitch, kickYaw);
    this.player.addShake(0.12);

    // 弹道求交
    const hit = this.trace(origin, dir, 300);
    const muzzleWorld = new THREE.Vector3();
    this.muzzleAnchor.getWorldPosition(muzzleWorld);

    const endPoint = hit ? hit.point : origin.clone().addScaledVector(dir, 180);

    this.addTracer(muzzleWorld, endPoint);
    if (hit) {
      this.addDecal(hit.point, hit.normal || { x: 0, y: 1, z: 0 });
      this.addImpactFlash(hit.point, hit.enemy ? 0.55 : 0.3);
      if (hit.enemy) this.onHit(hit);
    }

    // 枪口火焰
    this.muzzleFlash.visible = true;
    this.muzzleFlash.rotation.z = Math.random() * Math.PI;
    this.muzzleFlash.material.opacity = 1;
    this.muzzleFlash.scale.setScalar(0.8 + Math.random() * 0.5);
    this.flashLight.intensity = 6;

    this.onShot('player');
  }

  update(dt, input) {
    this.cooldown -= dt;
    this.adsTarget = input.ads && !this.reloading ? 1 : 0;
    this.ads += (this.adsTarget - this.ads) * Math.min(1, dt * 13);
    this.bloom = Math.max(0, this.bloom - dt * 0.06);

    if (this.reloading) {
      this.reloadT += dt;
      if (this.reloadT >= this.reloadTime) this.finishReload();
    }

    if (input.fire && !this.reloading && this.cooldown <= 0) this.fire();

    this.updateView(dt);
    this.updateEffects(dt);
  }

  updateView(dt) {
    const p = this.player;
    const ads = this.ads;
    const target = ads > 0.6 ? this.adsPos : this.hipPos;

    // 冲刺时压枪
    const sprinting = p.speed > 6.4 ? 1 : 0;

    const bob = p.bobAmt;
    const swayX = Math.cos(p.bobT) * 0.006 * bob * (1 - ads * 0.8);
    const swayY = Math.sin(p.bobT * 2) * 0.005 * bob * (1 - ads * 0.8);

    this.view.position.x += (target.x + swayX - this.view.position.x) * Math.min(1, dt * 16);
    this.view.position.y += (target.y + swayY - sprinting * 0.03 - this.view.position.y) * Math.min(1, dt * 16);
    this.view.position.z += (target.z + sprinting * 0.05 - this.view.position.z) * Math.min(1, dt * 16);

    // 后坐力视觉冲击
    this.kick *= Math.exp(-13 * dt);
    this.view.position.z += this.kick * 0.045;
    this.view.rotation.x = -this.kick * 0.07 + (this.reloading ? -0.55 : 0) + ads * 0.085;
    this.view.rotation.z = this.reloading ? 0.35 : Math.sin(p.bobT) * 0.01 * bob;
    this.view.rotation.y = (1 - ads) * 0.02;

    // 换弹姿态
    if (this.reloading) {
      const t = clamp(this.reloadT / this.reloadTime, 0, 1);
      const anim = Math.sin(t * Math.PI);
      this.view.position.y -= anim * 0.13;
      this.view.position.x += anim * 0.03;
      this.view.rotation.z += anim * 0.25;
    }

    // 枪托开镜隐藏
    const hideStock = ads > 0.55;
    for (const m of this.stockParts) m.visible = !hideStock;

    // 枪口火焰衰减
    if (this.muzzleFlash.visible) {
      this.muzzleFlash.material.opacity -= dt * 18;
      if (this.muzzleFlash.material.opacity <= 0) this.muzzleFlash.visible = false;
    }
    this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 90);
  }

  updateEffects(dt) {
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      f.s.material.opacity = Math.max(0, f.life / f.max) * 0.85;
      f.s.scale.multiplyScalar(1 + dt * 3);
      if (f.life <= 0) {
        this.scene.remove(f.s);
        f.s.material.dispose();
        f.s.geometry.dispose?.();
        this.flashes.splice(i, 1);
      }
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      t.line.material.opacity = Math.max(0, t.life / t.max);
      if (t.life <= 0) {
        this.scene.remove(t.line);
        t.line.geometry.dispose();
        t.line.material.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  get isFull() { return this.mag === this.magSize; }
}
