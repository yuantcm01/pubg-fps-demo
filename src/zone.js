/**
 * zone.js — 安全区 / 毒圈
 */
import * as THREE from '../vendor/three.module.js';

const PHASES = [
  { r: 152, wait: 26, shrink: 30, dps: 2 },
  { r: 100, wait: 26, shrink: 26, dps: 4 },
  { r: 62, wait: 22, shrink: 22, dps: 6 },
  { r: 34, wait: 20, shrink: 20, dps: 9 },
  { r: 13, wait: 18, shrink: 18, dps: 13 }
];

export class Zone {
  constructor(scene, startRadius = 202) {
    this.scene = scene;
    this.center = new THREE.Vector2(0, 0);
    this.radius = startRadius;
    this.startRadius = startRadius;

    this.phase = -1;
    this.stage = 'wait';      // wait | shrink | done
    this.timer = PHASES[0].wait;   // 首圈准备时间
    this.targetRadius = startRadius;
    this.targetCenter = new THREE.Vector2(0, 0);
    this.fromRadius = startRadius;
    this.fromCenter = new THREE.Vector2(0, 0);
    this.shrinkT = 0;
    this.dps = 0;
    this.damageAcc = 0;
    this.callbacks = {};

    const geo = new THREE.CylinderGeometry(1, 1, 320, 72, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x4aa8ff, transparent: true, opacity: 0.16,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.y = 100;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);

    // 地面上的圈线
    const ringGeo = new THREE.RingGeometry(0.985, 1, 96, 1);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xa8dcff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false
    });
    this.ring = new THREE.Mesh(ringGeo, ringMat);
    this.ring.position.y = 0.6;
    this.ring.frustumCulled = false;
    scene.add(this.ring);

    this.updateVisual();
  }

  updateVisual() {
    this.mesh.scale.set(this.radius, 1, this.radius);
    this.mesh.position.x = this.center.x;
    this.mesh.position.z = this.center.y;
    this.ring.scale.set(this.radius, 1, this.radius);
    this.ring.position.x = this.center.x;
    this.ring.position.z = this.center.y;
  }

  reset() {
    this.center.set(0, 0);
    this.radius = this.startRadius;
    this.phase = -1;
    this.stage = 'wait';
    this.timer = PHASES[0].wait;
    this.targetRadius = this.startRadius;
    this.fromRadius = this.startRadius;
    this.fromCenter.set(0, 0);
    this.targetCenter.set(0, 0);
    this.shrinkT = 0;
    this.dps = 0;
    this.damageAcc = 0;
    this.updateVisual();
  }

  /** 下一个圈：在当前圈内随机偏移 */
  planNext(phaseIdx) {
    const cfg = PHASES[phaseIdx];
    const maxOffset = Math.max(0, this.radius - cfg.r);
    const a = Math.random() * Math.PI * 2;
    const d = Math.random() * maxOffset * 0.75;
    this.fromCenter.copy(this.center);
    this.targetCenter.set(this.center.x + Math.cos(a) * d, this.center.y + Math.sin(a) * d);
    this.targetRadius = cfg.r;
    this.fromRadius = this.radius;
    this.dps = cfg.dps;
    this.shrinkDur = cfg.shrink;
    this.shrinkT = 0;
    this.stage = 'shrink';
    if (this.callbacks.onShrinkStart) this.callbacks.onShrinkStart(phaseIdx, cfg);
  }

  update(dt, playerPos) {
    if (this.stage === 'done') {
      this.applyDamage(dt, playerPos);
      return;
    }

    this.timer -= dt;

    if (this.stage === 'wait') {
      if (this.timer <= 0) {
        this.phase++;
        if (this.phase >= PHASES.length) {
          this.stage = 'done';
        } else {
          this.planNext(this.phase);
        }
      }
    } else if (this.stage === 'shrink') {
      this.shrinkT += dt;
      const t = Math.min(1, this.shrinkT / this.shrinkDur);
      const e = t;
      this.radius = this.fromRadius + (this.targetRadius - this.fromRadius) * e;
      this.center.lerpVectors(this.fromCenter, this.targetCenter, e);
      this.updateVisual();
      if (t >= 1) {
        this.stage = 'wait';
        const nextCfg = PHASES[this.phase + 1];
        this.timer = nextCfg ? nextCfg.wait : 999;
        this.radius = this.targetRadius;
        this.center.copy(this.targetCenter);
        if (this.callbacks.onShrinkEnd) this.callbacks.onShrinkEnd(this.phase);
      }
    }

    this.applyDamage(dt, playerPos);
  }

  applyDamage(dt, playerPos) {
    if (!playerPos) return;
    const d = Math.hypot(playerPos.x - this.center.x, playerPos.z - this.center.y);
    if (d > this.radius - 0.5) {
      const dps = this.stage === 'done' ? 13 : this.dps;
      if (dps <= 0) return;
      this.damageAcc += dps * dt;
      if (this.damageAcc >= 1) {
        const whole = Math.floor(this.damageAcc);
        this.damageAcc -= whole;
        if (this.callbacks.onZoneDamage) this.callbacks.onZoneDamage(whole);
      }
    }
  }

  isOutside(x, z) {
    return Math.hypot(x - this.center.x, z - this.center.y) > this.radius - 0.5;
  }

  get timeLeft() {
    if (this.stage === 'shrink') return Math.max(0, this.shrinkDur - this.shrinkT);
    return Math.max(0, this.timer);
  }

  get statusText() {
    if (this.stage === 'shrink') return '缩圈中';
    if (this.stage === 'done') return '决胜圈';
    return '安全区';
  }

  setQuality(q) {
    this.mesh.material.opacity = q ? 0.16 : 0.12;
  }
}
