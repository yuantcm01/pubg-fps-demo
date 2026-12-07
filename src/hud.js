/**
 * hud.js — HUD 渲染：血量 / 弹药 / 小地图 / 大地图 / 击杀播报
 */
import { terrainHeight, MAP_SIZE, ROAD_A, ROAD_B } from './world.js';

const $ = id => document.getElementById(id);

export class HUD {
  constructor(world) {
    this.world = world;
    this.el = {
      hud: $('hud'), hpFill: $('hpFill'), hpText: $('hpText'),
      mag: $('magAmmo'), reserve: $('reserveAmmo'), weaponName: $('weaponName'),
      kills: $('killCount'), alive: $('aliveCount'), feed: $('killFeed'),
      zonePhase: $('zonePhase'), zoneTimer: $('zoneTimer'),
      crosshair: $('crosshair'), hitmarker: $('hitmarker'),
      damageFlash: $('damageFlash'), lowHealth: $('lowHealth'),
      broadcast: $('broadcast'), prompt: $('prompt'), med: $('medCount'),
      scope: $('scopeVignette'), fps: $('fpsCounter'), damageVignette: $('damageVignette')
    };
    this.map = $('minimap');
    this.mapCtx = this.map.getContext('2d');
    this.big = $('bigMap');
    this.bigCtx = this.big.getContext('2d');
    this.bigWrap = $('bigMapWrap');
    this.lastText = 0;
    this.feedItems = [];
    this.promptText = '';
    this.buildBaseMap();
  }

  /* ---------------- 静态底图 ---------------- */
  buildBaseMap() {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');

    if (!HUD._baseMap) {
      // 地形（低分辨率采样后放大，柔化）
      const low = 160;
      const tmp = document.createElement('canvas');
      tmp.width = tmp.height = low;
      const tctx = tmp.getContext('2d');
      const img = tctx.createImageData(low, low);
      const step = MAP_SIZE / low;
      for (let y = 0; y < low; y++) {
        for (let x = 0; x < low; x++) {
          const wx = -MAP_SIZE / 2 + (x + 0.5) * step;
          const wz = -MAP_SIZE / 2 + (y + 0.5) * step;
          const h = terrainHeight(wx, wz);
          let r, g, b;
          if (h < 0.2) { r = 32; g = 60; b = 72; }
          else if (h < 1.4) { r = 186; g = 174; b = 136; }
          else if (h < 10) { r = 92; g = 112; b = 62; }
          else { r = 108; g = 116; b = 68; }
          const shade = 0.88 + ((h * 0.13) % 1) * 0.18;
          const i = (y * low + x) * 4;
          img.data[i] = r * shade;
          img.data[i + 1] = g * shade;
          img.data[i + 2] = b * shade;
          img.data[i + 3] = 255;
        }
      }
      tctx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tmp, 0, 0, size, size);

      // 道路
      const toPx = v => (v + MAP_SIZE / 2) / MAP_SIZE * size;
      for (const [path, w] of [[ROAD_A, 7], [ROAD_B, 6]]) {
        ctx.beginPath();
        path.forEach(([x, z], i) => {
          const px = toPx(x), pz = toPx(z);
          i === 0 ? ctx.moveTo(px, pz) : ctx.lineTo(px, pz);
        });
        ctx.strokeStyle = 'rgba(150,143,126,0.95)';
        ctx.lineWidth = w;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      // 建筑
      for (const b of this.world.buildingSpots) {
        const px = toPx(b.x), pz = toPx(b.z);
        ctx.save();
        ctx.translate(px, pz);
        ctx.rotate(-b.rot);
        const w = b.W / MAP_SIZE * size, d = b.D / MAP_SIZE * size;
        ctx.fillStyle = '#c9c3b0';
        ctx.fillRect(-w / 2, -d / 2, w, d);
        ctx.strokeStyle = 'rgba(40,44,38,0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(-w / 2, -d / 2, w, d);
        ctx.restore();
      }

      HUD._baseMap = c;
    }

    this.base = HUD._baseMap;
  }

  show(v) {
    this.el.hud.classList.toggle('hidden', !v);
  }

  /* ---------------- 文本类 HUD ---------------- */
  setHealth(hp) {
    const pct = Math.max(0, Math.min(100, hp / 100)) * 100;
    this.el.hpFill.style.width = pct + '%';
    this.el.hpText.textContent = Math.ceil(hp);
    this.el.hpFill.classList.toggle('low', hp < 32);
    this.el.lowHealth.style.opacity = hp < 32 ? '1' : '0';
  }

  setAmmo(mag, reserve, reloading) {
    this.el.mag.textContent = reloading ? '--' : mag;
    this.el.reserve.textContent = reserve;
    this.el.mag.classList.toggle('empty', !reloading && mag === 0);
  }

  setStats(kills, alive) {
    this.el.kills.textContent = kills;
    this.el.alive.textContent = alive;
  }

  setMedkits(n) {
    this.el.med.textContent = '× ' + n;
  }

  setZone(zone) {
    this.el.zonePhase.textContent = zone.statusText;
    const t = Math.ceil(zone.timeLeft);
    const mm = String(Math.floor(t / 60)).padStart(2, '0');
    const ss = String(t % 60).padStart(2, '0');
    this.el.zoneTimer.textContent = `${mm}:${ss}`;
    this.el.zoneTimer.classList.toggle('urgent', t < 11);
  }

  setFps(fps) {
    this.el.fps.textContent = Math.round(fps) + ' FPS';
  }

  prompt(text) {
    if (text === this.promptText) return;
    this.promptText = text || '';
    if (!text) {
      this.el.prompt.classList.add('hidden');
    } else {
      this.el.prompt.textContent = text;
      this.el.prompt.classList.remove('hidden');
    }
  }

  broadcast(text, duration = 2600) {
    this.el.broadcast.textContent = text;
    this.el.broadcast.classList.add('on');
    clearTimeout(this._bcT);
    this._bcT = setTimeout(() => this.el.broadcast.classList.remove('on'), duration);
  }

  hitmark(kill = false) {
    const el = this.el.hitmarker;
    el.classList.remove('kill');
    if (kill) el.classList.add('kill');
    el.classList.add('on');
    clearTimeout(this._hmT);
    this._hmT = setTimeout(() => el.classList.remove('on'), kill ? 220 : 110);
  }

  damageFlash() {
    const el = this.el.damageFlash;
    el.style.opacity = '1';
    clearTimeout(this._dfT);
    this._dfT = setTimeout(() => { el.style.opacity = '0'; }, 130);
  }

  addKillFeed(killer, victim, headshot) {
    const div = document.createElement('div');
    div.className = 'kf-item' + (headshot ? ' hs' : '');
    div.innerHTML = `<b>${killer}</b> ${headshot ? '爆头' : '淘汰'} ${victim}`;
    this.el.feed.appendChild(div);
    setTimeout(() => {
      div.style.transition = 'opacity .4s';
      div.style.opacity = '0';
      setTimeout(() => div.remove(), 420);
    }, 4200);
    while (this.el.feed.children.length > 5) this.el.feed.firstChild.remove();
  }

  setOutside(v) {
    this.el.damageVignette.classList.toggle('on', !!v);
  }

  setAiming(ads) {
    this.el.crosshair.classList.toggle('ads', ads > 0.55);
    this.el.scope.classList.toggle('on', ads > 0.75);
  }

  toggleBigMap(on) {
    this.bigWrap.classList.toggle('hidden', !on);
    this.bigOpen = on;
  }

  /* ---------------- 地图绘制 ---------------- */
  drawMinimap(player, zone, enemies, loots) {
    const ctx = this.mapCtx, S = this.map.width;
    const viewR = 74;
    const scale = S / (viewR * 2);
    const cx = player.pos.x, cz = player.pos.z;
    const bs = this.base.width;
    const toPx = v => (v + MAP_SIZE / 2) / MAP_SIZE * bs;

    ctx.save();
    ctx.clearRect(0, 0, S, S);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      this.base,
      toPx(cx - viewR), toPx(cz - viewR),
      (viewR * 2) / MAP_SIZE * bs, (viewR * 2) / MAP_SIZE * bs,
      0, 0, S, S
    );

    const w2m = (wx, wz) => [(wx - cx) * scale + S / 2, (wz - cz) * scale + S / 2];

    // 安全区
    const [zx, zy] = w2m(zone.center.x, zone.center.y);
    const zr = zone.radius * scale;
    ctx.beginPath();
    ctx.arc(zx, zy, zr, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // 圈外压暗（仅当圈完整落在视野内，避免大半径时错乱）
    if (zr < S * 4) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, S, S);
      ctx.arc(zx, zy, Math.max(1, zr), 0, Math.PI * 2, true);
      ctx.fillStyle = 'rgba(70,150,220,0.22)';
      ctx.fill('evenodd');
      ctx.restore();
    }

    // 物资
    for (const l of loots) {
      if (!l.active) continue;
      const d = Math.hypot(l.x - cx, l.z - cz);
      if (d > viewR) continue;
      const [px, py] = w2m(l.x, l.z);
      ctx.fillStyle = l.type === 'med' ? '#8ee06a' : '#f2c14a';
      ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
    }

    // 敌人
    for (const e of enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.pos.x - cx, e.pos.z - cz);
      if (d > viewR + 6) continue;
      const [px, py] = w2m(e.pos.x, e.pos.z);
      const alpha = d > viewR ? 0.35 : 1;
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(230,58,40,${alpha})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255,120,100,${alpha * 0.8})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 玩家
    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.rotate(-player.yaw);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 视野扇形
    ctx.beginPath();
    ctx.moveTo(S / 2, S / 2);
    ctx.arc(S / 2, S / 2, 34, -Math.PI / 2 - 0.55 - player.yaw * 0 , Math.PI / 2 + 0.55);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();

    // 指北
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = 'bold 10px Bahnschrift, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', S / 2, 12);
    ctx.restore();
  }

  drawBigMap(player, zone, enemies) {
    const ctx = this.bigCtx, S = this.big.width;
    const bs = this.base.width;
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(this.base, 0, 0, bs, bs, 0, 0, S, S);

    const toPx = v => (v + MAP_SIZE / 2) / MAP_SIZE * S;
    const scale = S / MAP_SIZE;

    const zx = toPx(zone.center.x), zy = toPx(zone.center.y);
    const zr = zone.radius * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, S, S);
    ctx.arc(zx, zy, zr, 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(70,150,220,0.25)';
    ctx.fill('evenodd');
    ctx.restore();
    ctx.beginPath();
    ctx.arc(zx, zy, zr, 0, Math.PI * 2);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();

    for (const e of enemies) {
      if (!e.alive) continue;
      if (Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) > 60) continue;
      ctx.beginPath();
      ctx.arc(toPx(e.pos.x), toPx(e.pos.z), 4, 0, Math.PI * 2);
      ctx.fillStyle = '#e63a28';
      ctx.fill();
    }

    ctx.save();
    ctx.translate(toPx(player.pos.x), toPx(player.pos.z));
    ctx.rotate(-player.yaw);
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 9);
    ctx.lineTo(0, 5);
    ctx.lineTo(-8, 9);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  update(dt, state) {
    const now = performance.now();
    this.drawMinimap(state.player, state.zone, state.enemies, state.loots);
    if (this.bigOpen) this.drawBigMap(state.player, state.zone, state.enemies);

    if (now - this.lastText < 110) return;
    this.lastText = now;
    this.setHealth(state.player.health);
    this.setAmmo(state.mag, state.reserve, state.reloading);
    this.setZone(state.zone);
    this.setStats(state.kills, state.alive);
    this.setMedkits(state.player.medkits);
    this.setAiming(state.ads);
  }
}
