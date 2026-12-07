/**
 * player.js — 第一人称角色控制（走/跑/蹲/跳 + 地形与建筑碰撞 + 镜头摇晃）
 */
import * as THREE from '../vendor/three.module.js';
import { terrainHeight } from './world.js';
import { resolvePlayerCollisions } from './physics.js';

const GRAVITY = 26;
const WALK = 5.0;
const SPRINT = 7.8;
const CROUCH_SPEED = 2.5;
const ADS_SPEED = 2.9;
const JUMP = 8.6;

export class Player {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    camera.rotation.order = 'YXZ';

    this.pos = new THREE.Vector3(12, 0, 34);
    this.vel = new THREE.Vector3();
    this.yaw = 0.04;
    this.pitch = -0.05;

    this.eyeBase = 1.68;
    this.crouch = 0;
    this.onGround = false;
    this.speed = 0;

    this.health = 100;
    this.maxHealth = 100;
    this.medkits = 1;
    this.alive = true;

    this.bobT = 0;
    this.bobAmt = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.shake = 0;
    this.landDip = 0;
    this.stepTimer = 0;
    this.onFootstep = null;

    this.spawn();
  }

  spawn() {
    const x = 12, z = 34;
    this.pos.set(x, terrainHeight(x, z) + 0.2, z);
    this.vel.set(0, 0, 0);
    this.health = this.maxHealth;
    this.alive = true;
    this.medkits = 1;
    this.crouch = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.updateCamera(0);
  }

  get eyeHeight() {
    return this.eyeBase - this.crouch * 0.62;
  }

  get eyePosition() {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z);
  }

  addRecoil(pitch, yaw) {
    this.recoilPitch += pitch;
    this.recoilYaw += yaw;
  }

  addShake(v) { this.shake = Math.min(1, this.shake + v); }

  applyDamage(amount) {
    if (!this.alive) return;
    this.health = Math.max(0, this.health - amount);
    this.addShake(0.35);
    if (this.health <= 0) this.alive = false;
  }

  heal(amount) {
    this.health = Math.min(this.maxHealth, this.health + amount);
  }

  update(dt, input, adsT = 0) {
    if (!this.alive) {
      this.vel.y -= GRAVITY * dt;
      this.pos.addScaledVector(this.vel, dt);
      this.landDip += (-1.2 - this.landDip) * Math.min(1, dt * 4);
      this.updateCamera(dt);
      return;
    }

    /* --- 期望方向 --- */
    const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const wish = new THREE.Vector3();
    if (input.forward) wish.add(fwd);
    if (input.back) wish.sub(fwd);
    if (input.right) wish.add(right);
    if (input.left) wish.sub(right);
    const moving = wish.lengthSq() > 0.001;
    if (moving) wish.normalize();

    /* --- 蹲 --- */
    const crouchTarget = input.crouch ? 1 : 0;
    this.crouch += (crouchTarget - this.crouch) * Math.min(1, dt * 12);

    /* --- 速度 --- */
    let maxSpeed = WALK;
    if (input.crouch) maxSpeed = CROUCH_SPEED;
    else if (adsT > 0.5) maxSpeed = ADS_SPEED;
    else if (input.sprint && input.forward) maxSpeed = SPRINT;
    if (!this.onGround) maxSpeed *= 0.92;

    // 下蹲/慢走时降低视角晃动
    const targetVel = wish.multiplyScalar(maxSpeed);
    const accel = this.onGround ? 14 : 2.4;
    const k = 1 - Math.exp(-accel * dt);
    this.vel.x += (targetVel.x - this.vel.x) * k;
    this.vel.z += (targetVel.z - this.vel.z) * k;

    /* --- 跳跃 / 重力 --- */
    if (input.jump && this.onGround) {
      this.vel.y = JUMP;
      this.onGround = false;
    }
    this.vel.y -= GRAVITY * dt;

    /* --- 积分 + 碰撞（子步长，避免高速穿墙） --- */
    const steps = Math.min(4, 1 + Math.floor(dt / 0.012));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.pos.x += this.vel.x * sdt;
      this.pos.z += this.vel.z * sdt;
      resolvePlayerCollisions(this.pos, 0.36, this.eyeHeight, this.world.colliders);
    }

    this.pos.y += this.vel.y * dt;
    const groundY = terrainHeight(this.pos.x, this.pos.z);
    if (this.pos.y <= groundY) {
      if (this.vel.y < -7 && !this.onGround) {
        this.landDip = Math.max(-0.55, this.vel.y * 0.035);
        if (this.onFootstep) this.onFootstep(1.6);
      }
      this.pos.y = groundY;
      this.vel.y = 0;
      this.onGround = true;
    } else if (this.pos.y > groundY + 0.02) {
      this.onGround = false;
    }

    /* --- 镜头摇晃 --- */
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    this.speed = hSpeed;
    if (this.onGround && hSpeed > 1.2) {
      this.bobT += dt * (3.0 + hSpeed * 0.85);
      this.bobAmt += (Math.min(1, hSpeed / WALK) - this.bobAmt) * Math.min(1, dt * 6);
      this.stepTimer -= dt;
      const interval = 0.62 / Math.max(0.6, hSpeed / WALK);
      if (this.stepTimer <= 0) {
        this.stepTimer = interval;
        if (this.onFootstep) this.onFootstep(hSpeed / SPRINT);
      }
    } else {
      this.bobAmt += (0 - this.bobAmt) * Math.min(1, dt * 6);
    }

    this.landDip += (0 - this.landDip) * Math.min(1, dt * 7);
    this.recoilPitch *= Math.exp(-7 * dt);
    this.recoilYaw *= Math.exp(-7 * dt);
    this.shake *= Math.exp(-6 * dt);

    this.updateCamera(dt);
  }

  updateCamera(dt) {
    const bob = this.bobAmt;
    const by = Math.sin(this.bobT * 2) * 0.032 * bob * (this.onGround ? 1 : 0);
    const bx = Math.cos(this.bobT) * 0.022 * bob * (this.onGround ? 1 : 0);
    const reduce = 1 - this.crouch * 0.55;
    const sh = this.shake;
    const sx = (Math.random() - 0.5) * 0.05 * sh;
    const sy = (Math.random() - 0.5) * 0.05 * sh;

    this.camera.position.set(
      this.pos.x + bx * reduce,
      this.pos.y + this.eyeHeight + by * reduce + this.landDip,
      this.pos.z
    );
    this.camera.rotation.set(
      this.pitch + this.recoilPitch + sy,
      this.yaw + this.recoilYaw + sx,
      Math.sin(this.bobT) * 0.006 * bob * reduce
    );
  }
}
