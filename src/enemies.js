/**
 * enemies.js — AI 士兵：巡逻 / 警戒 / 追击 / 射击 / 倒地
 */
import * as THREE from '../vendor/three.module.js';
import { terrainHeight, isLand, clamp } from './world.js';
import { raySphere, segmentBlocked } from './physics.js';

const BOT_NAMES = [
  'Ghost_77', '老六本人', 'PandaQ', 'Rush_B', 'Shroud_CN', 'Alone_404',
  '零点归零', 'VSS_Main', '沙漠之鹰', 'Leeroy', '三级头少年', 'Kar98k_Boy',
  '饮料不够', '跳P城', '8倍镜买家', '最后一只鸡'
];

const BODY_PARTS = [
  { y: 1.52, r: 0.24, part: 'chest' },
  { y: 1.16, r: 0.30, part: 'torso' },
  { y: 0.78, r: 0.28, part: 'legs' }
];

class Enemy {
  constructor(scene, x, z, name) {
    this.name = name;
    this.spawnX = x; this.spawnZ = z;
    this.pos = new THREE.Vector3(x, terrainHeight(x, z), z);
    this.health = 100;
    this.alive = true;
    this.dead = false;
    this.state = 'patrol';
    this.waypoint = new THREE.Vector3(x, 0, z);
    this.walkPhase = Math.random() * 6.28;
    this.fireTimer = 1.5 + Math.random() * 2;
    this.seeTimer = Math.random() * 0.3;
    this.canSee = false;
    this.lastSeen = new THREE.Vector3(x, 0, z);
    this.strafeDir = Math.random() > 0.5 ? 1 : -1;
    this.strafeTimer = 1 + Math.random() * 2;
    this.deathT = 0;
    this.idleT = 0;
    this.hitFlash = 0;
    this.facing = Math.random() * 6.28;

    this.build(scene);
  }

  build(scene) {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0xc79b74, roughness: 0.9 });
    const shirt = new THREE.MeshStandardMaterial({ color: 0x6f7355, roughness: 0.95 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x4a4e40, roughness: 0.95 });
    const vest = new THREE.MeshStandardMaterial({ color: 0x333630, roughness: 0.85 });
    const helmet = new THREE.MeshStandardMaterial({ color: 0x3c4238, roughness: 0.7, metalness: 0.25 });

    this.mats = [skin, shirt, pants, vest, helmet];

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.62, 0.28), shirt);
    torso.position.y = 1.18; g.add(torso);
    const vestM = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.33), vest);
    vestM.position.y = 1.26; g.add(vestM);
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.18), vest);
    pack.position.set(0, 1.2, -0.22); g.add(pack);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 10, 8), skin);
    head.position.y = 1.66; g.add(head);
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.185, 10, 6, 0, 6.283, 0, 1.5), helmet);
    helm.position.y = 1.69; g.add(helm);

    // 手臂（关节在肩）
    const mkLimb = (w, h, d, mat, x, y, z) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.y = -h / 2;
      pivot.add(m);
      g.add(pivot);
      return pivot;
    };
    this.armL = mkLimb(0.15, 0.55, 0.15, shirt, -0.34, 1.42, 0);
    this.armR = mkLimb(0.15, 0.55, 0.15, shirt, 0.34, 1.42, 0);
    this.legL = mkLimb(0.18, 0.85, 0.19, pants, -0.15, 0.88, 0);
    this.legR = mkLimb(0.18, 0.85, 0.19, pants, 0.15, 0.88, 0);

    // 手持枪（简化）
    const gun = new THREE.Group();
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x23261f, roughness: 0.6, metalness: 0.6 });
    const gm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.62), gunMat);
    gm.position.set(0.05, -0.42, 0.28);
    gun.add(gm);
    this.armR.add(gun);
    this.gunTipLocal = new THREE.Vector3(0.05, -0.42, 0.62);

    this.muzzle = new THREE.Object3D();
    gun.add(this.muzzle);
    this.muzzle.position.set(0.05, -0.36, 0.6);

    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.position.copy(this.pos);
    scene.add(g);
    this.mesh = g;
    this.scene = scene;
  }

  damage(amount, part) {
    if (!this.alive) return false;
    this.health -= amount;
    this.hitFlash = 1;
    this.state = 'combat';
    this.canSee = true;
    if (this.health <= 0) {
      this.alive = false;
      this.dead = true;
      this.deathT = 0;
      return true;
    }
    return false;
  }

  update(dt, player, playerPos, manager) {
    if (this.dead) {
      this.deathT += dt;
      const t = clamp(this.deathT / 0.7, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      // 向前扑倒
      this.mesh.rotation.x = -e * Math.PI * 0.46;
      this.mesh.position.y = this.pos.y - Math.max(0, this.deathT - 4) * 0.4;
      if (this.deathT > 7) {
        this.scene.remove(this.mesh);
        this.removed = true;
      }
      return;
    }

    const dx = playerPos.x - this.pos.x;
    const dz = playerPos.z - this.pos.z;
    const dist = Math.hypot(dx, dz);

    /* --- 感知 --- */
    this.seeTimer -= dt;
    if (this.seeTimer <= 0) {
      this.seeTimer = 0.22 + Math.random() * 0.15;
      if (player.alive && dist < 105) {
        const blocked = segmentBlocked(
          this.pos.x, this.pos.y + 1.5, this.pos.z,
          playerPos.x, playerPos.y + 1.55, playerPos.z,
          manager.colliders
        );
        this.canSee = !blocked;
        if (this.canSee) { this.state = 'combat'; this.lastSeen.copy(playerPos); }
      } else {
        this.canSee = false;
      }
    }

    /* --- 意图 --- */
    let moveX = 0, moveZ = 0;
    let speed = 0;

    if (this.state === 'combat') {
      const targetFacing = Math.atan2(dx, dz);
      this.facing = lerpAngle(this.facing, targetFacing, Math.min(1, dt * 8));

      const desired = dist > 32 ? 1 : (dist < 13 ? -0.6 : 0);
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafeTimer = 1.2 + Math.random() * 1.8;
        this.strafeDir *= -1;
      }
      // 朝/背离玩家 + 侧移
      const nx = dx / (dist || 1), nz = dz / (dist || 1);
      const px = -nz, pz = nx;
      moveX = nx * desired + px * this.strafeDir * 0.75;
      moveZ = nz * desired + pz * this.strafeDir * 0.75;
      speed = 2.6;

      if (this.canSee && player.alive) this.tryShoot(dt, player, playerPos, dist, manager);
      if (!this.canSee && dist > 8) {
        // 听枪声/失去视野后靠近最后位置
        const lx = this.lastSeen.x - this.pos.x, lz = this.lastSeen.z - this.pos.z;
        const ll = Math.hypot(lx, lz) || 1;
        if (ll > 4) { moveX = lx / ll; moveZ = lz / ll; speed = 3.2; }
      }
    } else {
      // 巡逻
      const wdx = this.waypoint.x - this.pos.x, wdz = this.waypoint.z - this.pos.z;
      const wl = Math.hypot(wdx, wdz);
      if (wl < 2.5 || this.idleT > 0) {
        this.idleT -= dt;
        if (this.idleT <= 0) {
          this.idleT = 2 + Math.random() * 5;
          this.pickWaypoint();
        }
      } else {
        moveX = wdx / wl; moveZ = wdz / wl;
        speed = 1.9;
        this.facing = lerpAngle(this.facing, Math.atan2(moveX, moveZ), Math.min(1, dt * 4));
      }
    }

    /* --- 位移 --- */
    const ml = Math.hypot(moveX, moveZ);
    if (ml > 0.01 && speed > 0) {
      moveX /= ml; moveZ /= ml;
      const nx = this.pos.x + moveX * speed * dt;
      const nz = this.pos.z + moveZ * speed * dt;
      if (isLand(nx, nz)) {
        this.pos.x = nx;
        this.pos.z = nz;
      }
      this.pos.y = terrainHeight(this.pos.x, this.pos.z);
      this.walkPhase += dt * speed * 2.6;
    }

    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = this.facing;

    /* --- 走路动画 --- */
    const swing = Math.sin(this.walkPhase) * (ml > 0.01 ? 0.55 : 0.08);
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    if (this.state === 'combat') {
      this.armL.rotation.x = -1.35;
      this.armR.rotation.x = -1.45;
    } else {
      this.armL.rotation.x = -swing * 0.7;
      this.armR.rotation.x = swing * 0.7;
    }
    this.mesh.position.y = this.pos.y + Math.abs(Math.sin(this.walkPhase)) * 0.03;

    // 受击闪烁
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 4);
      const f = this.hitFlash;
      for (const m of this.mats) m.emissive?.setRGB(f * 0.5, 0, 0);
    }
  }

  pickWaypoint() {
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 6 + Math.random() * 26;
      const x = this.spawnX + Math.cos(a) * r;
      const z = this.spawnZ + Math.sin(a) * r;
      if (isLand(x, z)) {
        this.waypoint.set(x, 0, z);
        return;
      }
    }
    this.waypoint.set(this.spawnX, 0, this.spawnZ);
  }

  tryShoot(dt, player, playerPos, dist, manager) {
    this.fireTimer -= dt;
    if (this.fireTimer > 0) return;
    this.fireTimer = 1.25 + Math.random() * 1.5;
    if (dist > 110) return;

    // 命中判定：距离越远越容易打偏，玩家高速移动时也更难命中
    let acc = clamp(0.58 - dist / 165 - player.speed / 55, 0.06, 0.58);
    if (dist > 65) acc *= 0.65;
    const hit = Math.random() < acc;

    const muzzleWorld = new THREE.Vector3();
    this.muzzle.getWorldPosition(muzzleWorld);
    const aimPoint = new THREE.Vector3(
      playerPos.x + (Math.random() - 0.5) * (hit ? 0.4 : 3.2),
      playerPos.y + 1.35 + (Math.random() - 0.5) * (hit ? 0.5 : 2.6),
      playerPos.z + (Math.random() - 0.5) * (hit ? 0.4 : 3.2)
    );

    manager.onEnemyShot(muzzleWorld, aimPoint, this);

    if (hit) {
      const dmg = 6 + Math.random() * 7;
      manager.onPlayerHit(dmg, this);
    }
  }
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class EnemyManager {
  constructor(scene, world, fx, callbacks = {}) {
    this.scene = scene;
    this.world = world;
    this.colliders = world.colliders;
    this.fx = fx;
    this.callbacks = callbacks;
    this.enemies = [];
  }

  spawn(count, spawnPoints, playerPos, minDist = 34) {
    const pool = spawnPoints.filter(p => Math.hypot(p.x - playerPos.x, p.z - playerPos.z) > minDist);
    const used = new Set();
    let n = 0;
    while (n < count && pool.length > 0) {
      const i = Math.floor(Math.random() * pool.length);
      if (used.has(i)) {
        pool.splice(i, 1);
        continue;
      }
      used.add(i);
      const p = pool[i];
      const name = BOT_NAMES[n % BOT_NAMES.length];
      const e = new Enemy(this.scene, p.x, p.z, name);
      e.mesh.rotation.y = e.facing;
      this.enemies.push(e);
      n++;
    }
  }

  get aliveCount() {
    return this.enemies.filter(e => e.alive).length;
  }

  alert(x, z, radius = 70) {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (Math.hypot(e.pos.x - x, e.pos.z - z) < radius) {
        e.state = 'combat';
        e.lastSeen.set(x, terrainHeight(x, z), z);
        e.seeTimer = 0;
      }
    }
  }

  update(dt, player, playerPos) {
    for (const e of this.enemies) {
      if (!e.removed) e.update(dt, player, playerPos, this);
    }
    // 清理已移除的
    if (this.enemies.some(e => e.removed)) this.enemies = this.enemies.filter(e => !e.removed);
  }

  /** 玩家射击的命中检测 */
  traceShot(ox, oy, oz, dx, dy, dz, maxDist) {
    let best = null;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      // 粗筛：点到射线距离
      const ex = e.pos.x - ox, ey = e.pos.y + 1.1 - oy, ez = e.pos.z - oz;
      const proj = ex * dx + ey * dy + ez * dz;
      if (proj < 0 || proj > maxDist + 2) continue;
      if (ex * ex + ey * ey + ez * ez - proj * proj > 4) continue;

      const head = raySphere(ox, oy, oz, dx, dy, dz, maxDist,
        e.pos.x, e.pos.y + 1.66, e.pos.z, 0.2);
      if (head && (!best || head.t < best.t)) {
        best = { t: head.t, point: head.point, normal: head.normal, enemy: e, part: 'head' };
      }
      for (const bp of BODY_PARTS) {
        const h = raySphere(ox, oy, oz, dx, dy, dz, maxDist, e.pos.x, e.pos.y + bp.y, e.pos.z, bp.r);
        if (h && (!best || h.t < best.t)) {
          best = { t: h.t, point: h.point, normal: h.normal, enemy: e, part: bp.part };
        }
      }
    }
    return best;
  }

  onEnemyShot(muzzle, aimPoint, enemy) {
    if (this.fx) {
      this.fx.addTracer(muzzle, aimPoint);
      this.fx.addImpactFlash(aimPoint, 0.45);
    }
    if (this.callbacks.onEnemyGunshot) this.callbacks.onEnemyGunshot(enemy, muzzle);
  }

  onPlayerHit(dmg, enemy) {
    if (this.callbacks.onPlayerHit) this.callbacks.onPlayerHit(dmg, enemy);
  }
}
