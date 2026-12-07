/**
 * main.js — 启动、输入、游戏循环与规则
 */
import * as THREE from '../vendor/three.module.js';
import { buildWorld, terrainHeight, terrainNormal, clamp } from './world.js';
import { Player } from './player.js';
import { Weapon } from './weapon.js';
import { EnemyManager } from './enemies.js';
import { Zone } from './zone.js';
import { HUD } from './hud.js';
import { GameAudio } from './audio.js';
import { rayOBB } from './physics.js';

const $ = id => document.getElementById(id);
const canvas = $('scene');

/* ---------------- 渲染器 ---------------- */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  $('loadingFail').classList.remove('hidden');
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(78, window.innerWidth / window.innerHeight, 0.08, 2600);
scene.add(camera);

/* ---------------- 游戏对象 ---------------- */
let world, player, weapon, enemies, zone, hud;
const audio = new GameAudio();
let state = 'menu';
let started = false;
let kills = 0;
let matchTime = 0;
let deathTimer = -1;
let wasOutside = false;
const loots = [];
const input = {
  forward: false, back: false, left: false, right: false,
  jump: false, sprint: false, crouch: false,
  fire: false, ads: false
};
const keys = Object.create(null);
let mouseFire = false;

/* ---------------- 存档性状态 ---------------- */
function setLoad(p, text) {
  $('loadBar').style.width = p + '%';
  $('loadText').textContent = text;
}

/* ---------------- 射线求交 ---------------- */
function rayTerrain(o, d, maxDist) {
  const step = 1.4;
  let t = 0;
  const p = new THREE.Vector3();
  while (t < maxDist) {
    t += step;
    p.copy(o).addScaledVector(d, t);
    if (p.y < terrainHeight(p.x, p.z)) {
      let lo = Math.max(0, t - step), hi = t;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        p.copy(o).addScaledVector(d, mid);
        if (p.y < terrainHeight(p.x, p.z)) hi = mid; else lo = mid;
      }
      p.copy(o).addScaledVector(d, hi);
      return {
        t: hi,
        point: { x: p.x, y: p.y, z: p.z },
        normal: terrainNormal(p.x, p.z)
      };
    }
  }
  return null;
}

function traceShot(origin, dir, maxDist) {
  let best = enemies ? enemies.traceShot(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, maxDist) : null;

  for (let i = 0; i < world.colliders.length; i++) {
    const h = rayOBB(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z,
      best ? best.t : maxDist, world.colliders[i]);
    if (h && (!best || h.t < best.t)) best = { t: h.t, point: h.point, normal: h.normal, enemy: null };
  }

  const th = rayTerrain(origin, dir, best ? best.t : maxDist);
  if (th && (!best || th.t < best.t)) best = { t: th.t, point: th.point, normal: th.normal, enemy: null };
  return best;
}

/* ---------------- 物资 ---------------- */
function makeLootMesh(type) {
  const color = type === 'med' ? 0x5fbf46 : 0xd8a33a;
  const mat = new THREE.MeshStandardMaterial({
    color: 0xdad6c6, roughness: 0.7,
    emissive: color, emissiveIntensity: 0.55
  });
  const g = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.3, 0.34), mat);
  box.castShadow = true;
  g.add(box);
  // 顶部标识
  const marker = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.34),
    new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending
    })
  );
  marker.position.y = 0.95;
  marker.rotation.x = -Math.PI / 2;
  g.add(marker);
  return g;
}

function spawnLoot() {
  for (const l of loots) scene.remove(l.obj);
  loots.length = 0;
  const spots = world.lootSpots.slice();
  let i = 0;
  for (const s of spots) {
    if (i >= 26) break;
    const type = i % 3 === 0 ? 'med' : 'ammo';
    const obj = makeLootMesh(type);
    const y = terrainHeight(s.x, s.z) + 0.35;
    obj.position.set(s.x, y, s.z);
    scene.add(obj);
    loots.push({ x: s.x, y, z: s.z, type, obj, active: true, phase: Math.random() * 6.28 });
    i++;
  }
}

function dropLoot(x, z) {
  const type = Math.random() > 0.55 ? 'med' : 'ammo';
  const obj = makeLootMesh(type);
  const y = terrainHeight(x, z) + 0.35;
  obj.position.set(x, y, z);
  scene.add(obj);
  loots.push({ x, y, z, type, obj, active: true, phase: 0 });
}

/* ---------------- HUD 消息 ---------------- */
function aliveCount() {
  return (enemies ? enemies.aliveCount : 0) + (player.alive ? 1 : 0);
}

/* ---------------- 战斗逻辑 ---------------- */
function onWeaponHit(hit) {
  const dmg = hit.part === 'head' ? 100 : 34;
  const killed = hit.enemy.damage(dmg, hit.part);
  hud.hitmark(killed);
  audio.hit(hit.part === 'head');
  if (killed) {
    kills++;
    hud.addKillFeed('你', hit.enemy.name, hit.part === 'head');
    audio.death();
    dropLoot(hit.enemy.pos.x, hit.enemy.pos.z);
    hud.setStats(kills, aliveCount());
    if (hit.part === 'head') hud.broadcast('爆头击杀 · HEADSHOT', 1500);
  }
}

function onPlayerDamaged(dmg) {
  if (!player.alive) return;
  player.applyDamage(dmg);
  hud.damageFlash();
  audio.hurt();
  if (player.health <= 0) triggerDeath();
}

function triggerDeath() {
  if (state === 'dead' || state === 'victory') return;
  state = 'dead';
  deathTimer = 1.4;
  audio.defeat();
  if (document.pointerLockElement === canvas) document.exitPointerLock();
}

function triggerVictory() {
  if (state === 'victory') return;
  state = 'victory';
  audio.victory();
  setTimeout(() => {
    showResult('WINNER WINNER CHICKEN DINNER!', true);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }, 900);
}

function fmtTime(s) {
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60);
  return `${m}:${String(ss).padStart(2, '0')}`;
}

/* ---------------- 覆盖层 ---------------- */
const overlay = $('overlay');
const startBody = $('startBody');
const pauseBody = $('pauseBody');
const resultBody = document.createElement('div');
resultBody.className = 'pause-body hidden';
resultBody.innerHTML = `
  <h2 id="resultTitle">WINNER</h2>
  <p class="tagline" id="resultSub"></p>
  <button id="againBtn" class="btn-primary">再来一局</button>
  <button id="menuBtn" class="btn-ghost">返回主菜单</button>`;
document.querySelector('.overlay-inner').appendChild(resultBody);
$('againBtn').addEventListener('click', e => { e.stopPropagation(); restart(); });
$('menuBtn').addEventListener('click', e => {
  e.stopPropagation();
  resultBody.classList.add('hidden');
  startBody.classList.remove('hidden');
  $('startBtn').textContent = '点击进入战场';
  hud.show(false);
  state = 'menu';
});

function hideOverlay() {
  overlay.classList.add('fade');
}

function showPause() {
  startBody.classList.add('hidden');
  resultBody.classList.add('hidden');
  pauseBody.classList.remove('hidden');
  $('pauseTitle').textContent = '已暂停';
  $('pauseSub').textContent = '战斗仍在继续 · 安全区不会等人';
  overlay.classList.remove('fade');
}

function showResult(title, win) {
  startBody.classList.add('hidden');
  pauseBody.classList.add('hidden');
  resultBody.classList.remove('hidden');
  $('resultTitle').textContent = title;
  $('resultTitle').style.color = win ? '#ffd76b' : '#e8e6dc';
  const rank = win ? 1 : aliveCount() + 1;
  $('resultSub').innerHTML =
    `排名 <b>#${rank}</b> / 12 &nbsp;·&nbsp; 淘汰 <b>${kills}</b> 人 &nbsp;·&nbsp; 存活 <b>${fmtTime(matchTime)}</b>`;
  overlay.classList.remove('fade');
  hud.show(false);
}

/* ---------------- 交互 ---------------- */
function nearestLoot() {
  let best = null, bd = 2.8;
  for (const l of loots) {
    if (!l.active) continue;
    const d = Math.hypot(l.x - player.pos.x, l.z - player.pos.z);
    if (d < bd) { bd = d; best = l; }
  }
  return best;
}

function interact() {
  if (state !== 'playing' || !player.alive) return;
  const l = nearestLoot();
  if (l) {
    l.active = false;
    l.obj.visible = false;
    if (l.type === 'med') {
      if (player.medkits < 3) { player.medkits++; hud.broadcast('拾取 医疗包', 1100); }
      else { player.heal(40); hud.broadcast('医疗包已满 · 直接使用', 1300); }
    } else {
      weapon.addAmmo(30);
      hud.broadcast('拾取 5.56mm × 30', 1100);
    }
    audio.pickup();
    return;
  }
  if (player.medkits > 0 && player.health < 100) {
    player.medkits--;
    const before = player.health;
    player.heal(35);
    hud.broadcast(`使用医疗包 +${Math.round(player.health - before)}`, 1200);
    audio.heal();
  }
}

/* ---------------- 指针锁定 ---------------- */
let fallbackLook = false;   // 指针锁定被拒时的降级方案

function requestLock() {
  if (document.pointerLockElement === canvas) return;
  canvas.requestPointerLock?.();
}

function enterGame() {
  state = 'playing';
  hideOverlay();
  hud.show(true);
  audio.init();
  audio.resume();
  if (!started) startMatch();
}

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (locked) {
    if (!fallbackLook) enterGame();
  } else if (state === 'playing') {
    state = 'paused';
    showPause();
  }
});

document.addEventListener('pointerlockerror', () => {
  // 某些环境（iframe / 窗口未聚焦 / 权限策略）无法锁定鼠标：
  // 仍然进入游戏，用「鼠标移动 + 方向键」控制视角
  fallbackLook = true;
  $('loadText').textContent = '鼠标锁定不可用，已启用备用视角控制';
  enterGame();
  hud.broadcast('指针锁定被拒绝 · 移动鼠标或方向键可转视角', 4200);
});

$('startBtn').addEventListener('click', e => {
  e.stopPropagation();
  audio.init();
  audio.resume();
  if (fallbackLook) { enterGame(); return; }
  requestLock();
});
$('resumeBtn').addEventListener('click', e => {
  e.stopPropagation();
  audio.resume();
  if (fallbackLook) { enterGame(); return; }
  requestLock();
});
$('restartBtn').addEventListener('click', e => { e.stopPropagation(); restart(); });

canvas.addEventListener('click', () => {
  if (fallbackLook) return;
  if (state === 'playing' || state === 'paused' || state === 'menu') requestLock();
});

document.addEventListener('mousemove', e => {
  if (state !== 'playing') return;
  if (document.pointerLockElement !== canvas && !fallbackLook) return;
  const sens = 0.00215 * (1 - weapon.ads * 0.5);
  player.yaw -= (e.movementX || 0) * sens;
  player.pitch -= (e.movementY || 0) * sens;
  player.pitch = clamp(player.pitch, -1.45, 1.45);
});

document.addEventListener('mousedown', e => {
  if (state !== 'playing') return;
  if (e.button === 0) mouseFire = true;
  if (e.button === 2) input.ads = true;
});
document.addEventListener('mouseup', e => {
  if (e.button === 0) mouseFire = false;
  if (e.button === 2) input.ads = false;
});
document.addEventListener('contextmenu', e => e.preventDefault());

document.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();

  if (state === 'playing') {
    if (e.code === 'KeyR') weapon.tryReload();
    if (e.code === 'KeyF') interact();
    if (e.code === 'KeyM') { hud.bigOpen = !hud.bigOpen; hud.toggleBigMap(hud.bigOpen); }
  }
  if (e.code === 'Escape' && fallbackLook && state === 'playing') {
    state = 'paused';
    showPause();
  }
  if (e.code === 'Escape' && hud && hud.bigOpen) {
    hud.bigOpen = false;
    hud.toggleBigMap(false);
  }
});

document.addEventListener('keyup', e => { keys[e.code] = false; });

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'playing') {
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }
});

function readInput(dt = 0.016) {
  input.forward = !!(keys['KeyW']);
  input.back = !!(keys['KeyS']);
  input.left = !!(keys['KeyA']);
  input.right = !!(keys['KeyD']);
  input.sprint = !!(keys['ShiftLeft'] || keys['ShiftRight']);
  input.crouch = !!(keys['ControlLeft'] || keys['ControlRight'] || keys['KeyC']);
  input.jump = !!keys['Space'];
  input.fire = mouseFire;

  // 方向键备用视角
  const rot = 2.4 * dt;
  if (keys['ArrowLeft']) player.yaw += rot;
  if (keys['ArrowRight']) player.yaw -= rot;
  if (keys['ArrowUp']) player.pitch = clamp(player.pitch + rot * 0.65, -1.45, 1.45);
  if (keys['ArrowDown']) player.pitch = clamp(player.pitch - rot * 0.65, -1.45, 1.45);
}

/* ---------------- 开局与重开 ---------------- */
function startMatch() {
  started = true;
  state = 'playing';
  kills = 0;
  matchTime = 0;
  deathTimer = -1;
  player.spawn();
  player.updateCamera(0);
  weapon.mag = weapon.magSize;
  weapon.reserve = 90;
  weapon.reloading = false;
  weapon.reloadT = 0;
  zone.reset();
  for (const e of enemies.enemies) scene.remove(e.mesh);
  enemies.enemies.length = 0;
  enemies.spawn(11, world.spawnPoints, player.pos, 55);
  spawnLoot();
  hud.setStats(0, aliveCount());
  hud.broadcast('战斗开始 · 11 名对手 · 淘汰所有人即可吃鸡', 3800);
  hud.prompt(null);
  overlay.classList.add('fade');
  hud.show(true);
}

function restart() {
  resultBody.classList.add('hidden');
  pauseBody.classList.add('hidden');
  startBody.classList.add('hidden');
  startMatch();
  audio.resume();
  if (!fallbackLook) requestLock();
}

/* ---------------- 主循环 ---------------- */
const devQs = new URLSearchParams(location.search);
const devMaxFrames = devQs.has('frames') ? parseInt(devQs.get('frames'), 10) : 0;
let frameCount = 0;
const clock = new THREE.Clock();
let fpsAcc = 0, fpsFrames = 0, fpsVal = 60;

function animate() {
  if (!devMaxFrames || frameCount < devMaxFrames) requestAnimationFrame(animate);
  frameCount++;
  const dt = Math.min(0.05, clock.getDelta());

  if (state === 'playing') {
    matchTime += dt;
    readInput(dt);
    player.update(dt, input, weapon.ads);
    weapon.update(dt, input);
    enemies.update(dt, player, player.pos);
    zone.update(dt, player.pos);

    if (input.fire) enemies.alert(player.pos.x, player.pos.z, 85);

    // 拾取提示
    const l = nearestLoot();
    if (l) hud.prompt(`[F] 拾取 ${l.type === 'med' ? '医疗包' : '5.56mm 弹药'}`);
    else if (player.medkits > 0 && player.health < 100) hud.prompt(`[F] 使用医疗包（剩 ${player.medkits}）`);
    else hud.prompt(null);

    const outside = zone.isOutside(player.pos.x, player.pos.z) && player.alive;
    hud.setOutside(outside);
    if (outside && !wasOutside) { hud.broadcast('安全区外 · 持续掉血', 2200); audio.zoneWarn(); }
    wasOutside = outside;

    if (player.alive && enemies.aliveCount === 0 && started) triggerVictory();
  } else if (state === 'dead') {
    readInput(dt);
    player.update(dt, {}, 0);
    enemies.update(dt, player, player.pos);
    if (deathTimer > 0) {
      deathTimer -= dt;
      if (deathTimer <= 0) showResult('你被淘汰了', false);
    }
  } else if (state === 'victory') {
    player.update(dt, {}, 0);
  } else {
    // 菜单/暂停：轻微镜头呼吸
    player.updateCamera(dt);
  }

  // 物资动画
  for (const l of loots) {
    if (!l.active) continue;
    l.phase += dt * 2;
    l.obj.rotation.y += dt * 1.2;
    l.obj.position.y = l.y + Math.sin(l.phase) * 0.06;
  }

  // FOV / 视野
  const targetFov = 78 - weapon.ads * 24;
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 10);
  camera.updateProjectionMatrix();

  if (world) world.update(player.pos);

  if (hud) {
    hud.update(dt, {
      player, zone, enemies: enemies.enemies, loots,
      mag: weapon.mag, reserve: weapon.reserve,
      reloading: weapon.reloading, ads: weapon.ads,
      kills, alive: aliveCount()
    });
  }

  // FPS
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc > 0.5) {
    fpsVal = fpsFrames / fpsAcc;
    fpsAcc = 0; fpsFrames = 0;
    hud && hud.setFps(fpsVal);
  }

  renderer.render(scene, camera);
}

/* ---------------- 初始化 ---------------- */
function nextFrame() {
  return new Promise(r => requestAnimationFrame(() => r()));
}

async function boot() {
  setLoad(8, '正在生成海岛地形…');
  await nextFrame();
  await nextFrame();

  try {
    world = buildWorld(scene, p => setLoad(8 + p * 82, p < 0.4 ? '铺设地形与道路…' : p < 0.75 ? '搭建建筑与植被…' : '摆放物资与刷怪点…'));
  } catch (err) {
    console.error(err);
    $('loadingFail').classList.remove('hidden');
    $('loadingFail').textContent = '场景生成失败：' + err.message;
    return;
  }

  setLoad(92, '装配武器与敌人生成…');
  await nextFrame();

  try {
  player = new Player(camera, world);
  player.onFootstep = (intensity) => audio.footstep(intensity);

  hud = new HUD(world);
  zone = new Zone(scene, 202);
  zone.callbacks.onZoneDamage = (dmg) => onPlayerDamaged(dmg);
  zone.callbacks.onShrinkStart = () => {
    hud.broadcast('安全区正在缩小', 2200);
    audio.zoneWarn();
  };

  weapon = new Weapon(scene, camera, world, player, {
    trace: traceShot,
    onShot: () => {
      audio.shoot();
      enemies.alert(player.pos.x, player.pos.z, 85);
    },
    onHit: onWeaponHit,
    onReloadSound: (s) => audio.reload(s),
    onEmpty: () => audio.empty()
  });

  enemies = new EnemyManager(scene, world, weapon, {
    onPlayerHit: (dmg) => onPlayerDamaged(dmg),
    onEnemyGunshot: (enemy, muzzle) => {
      const d = muzzle.distanceTo(camera.position);
      audio.enemyShoot(d);
    }
  });

  const qs = new URLSearchParams(location.search);
  if (qs.has('hidegun')) weapon.view.visible = false;
  if (qs.has('hidehud')) hud.el.hud.style.display = 'none';

  spawnLoot();
  hud.setStats(0, 1);
  hud.setHealth(100);
  hud.setAmmo(weapon.mag, weapon.reserve, false);

  } catch (err) {
    console.error(err);
    $('loadText').textContent = '初始化失败: ' + err.message;
    $('loadingFail').classList.remove('hidden');
    $('loadingFail').textContent = err.stack || err.message;
    return;
  }

  setLoad(100, '准备就绪');
  $('startBtn').disabled = false;
  clock.start();
  animate();

  // 调试预览：?autostart=1 直接进入战场（无需指针锁定），方便截图/检查画面
  if (new URLSearchParams(location.search).has('autostart')) {
    startMatch();
    hideOverlay();
    window.__dbg = { THREE, scene, camera, player, weapon, enemies, zone, world, hud, debugDeath: triggerDeath, debugVictory: triggerVictory, restart };
  }
}

$('startBtn').disabled = true;
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

boot();
