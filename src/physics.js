/**
 * physics.js — 轻量碰撞 / 射线检测
 * 所有静态障碍用「带 yaw 旋转的 OBB」表示，玩家用圆柱（半径 r）近似。
 */

const EPS = 1e-6;

/** 世界坐标 -> OBB 局部坐标 */
function toLocal(box, x, y, z, out) {
  const c = Math.cos(box.rot), s = Math.sin(box.rot);
  const dx = x - box.cx, dz = z - box.cz;
  out.x = c * dx - s * dz;
  out.y = y - box.cy;
  out.z = s * dx + c * dz;
  return out;
}

/** 局部方向 -> 世界方向 */
function dirToWorld(box, x, z, out) {
  const c = Math.cos(box.rot), s = Math.sin(box.rot);
  out.x = c * x + s * z;
  out.z = -s * x + c * z;
  return out;
}

const _p = { x: 0, y: 0, z: 0 };
const _n = { x: 0, y: 0, z: 0 };
const _tmp = { x: 0, y: 0, z: 0 };

/**
 * 射线 vs OBB
 * @returns {{t:number, point:{x,y,z}, normal:{x,y,z}}|null}
 */
export function rayOBB(ox, oy, oz, dx, dy, dz, maxDist, box) {
  toLocal(box, ox, oy, oz, _p);
  toLocal(box, ox + dx, oy + dy, oz + dz, _tmp);
  const ldx = _tmp.x - _p.x, ldy = _tmp.y - _p.y, ldz = _tmp.z - _p.z;

  const h = [box.hx, box.hy, box.hz];
  const o = [_p.x, _p.y, _p.z];
  const d = [ldx, ldy, ldz];

  let tmin = 0, tmax = maxDist;
  let axis = -1, sign = 0;

  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < EPS) {
      if (o[i] < -h[i] || o[i] > h[i]) return null;
      continue;
    }
    let t1 = (-h[i] - o[i]) / d[i];
    let t2 = (h[i] - o[i]) / d[i];
    let s = -1;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = i; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (axis < 0) return null;

  // 交点（局部）
  const lp = { x: _p.x + ldx * tmin, y: _p.y + ldy * tmin, z: _p.z + ldz * tmin };
  const ln = { x: 0, y: 0, z: 0 };
  if (axis === 0) ln.x = sign; else if (axis === 1) ln.y = sign; else ln.z = sign;

  // 回到世界
  const c = Math.cos(box.rot), s = Math.sin(box.rot);
  const wnx = c * ln.x + s * ln.z;
  const wnz = -s * ln.x + c * ln.z;

  return {
    t: tmin,
    point: { x: box.cx + c * lp.x + s * lp.z, y: box.cy + lp.y, z: box.cz - s * lp.x + c * lp.z },
    normal: { x: wnx, y: ln.y, z: wnz }
  };
}

/** 射线 vs 球体 */
export function raySphere(ox, oy, oz, dx, dy, dz, maxDist, cx, cy, cz, r) {
  const ex = cx - ox, ey = cy - oy, ez = cz - oz;
  const b = ex * dx + ey * dy + ez * dz;
  const c = ex * ex + ey * ey + ez * ez - r * r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  let t = b - sq;
  if (t < 0) t = b + sq;
  if (t < 0 || t > maxDist) return null;
  return {
    t,
    point: { x: ox + dx * t, y: oy + dy * t, z: oz + dz * t },
    normal: { x: (ox + dx * t - cx) / r, y: (oy + dy * t - cy) / r, z: (oz + dz * t - cz) / r }
  };
}

/**
 * 玩家（圆柱）与所有 OBB 的水平推出
 * @param pos {x,y,z} 脚底位置，会被直接修改
 */
export function resolvePlayerCollisions(pos, radius, headHeight, colliders) {
  const feet = pos.y, head = pos.y + headHeight;

  for (let bi = 0; bi < colliders.length; bi++) {
    const box = colliders[bi];
    if (box.noCollide) continue;
    const top = box.cy + box.hy, bottom = box.cy - box.hy;
    // 垂直不重叠直接跳过（留一点台阶容差）
    if (top < feet + 0.35 || bottom > head) continue;

    toLocal(box, pos.x, pos.y, pos.z, _p);
    const px = _p.x, pz = _p.z;

    const dx = px - Math.max(-box.hx, Math.min(px, box.hx));
    const dz = pz - Math.max(-box.hz, Math.min(pz, box.hz));
    const distSq = dx * dx + dz * dz;

    let pushX = 0, pushZ = 0;
    if (distSq > radius * radius) continue;

    if (distSq > 1e-8) {
      // 在外部但重叠：沿最近点方向推出
      const dist = Math.sqrt(distSq);
      const k = (radius - dist) / dist;
      pushX = dx * k; pushZ = dz * k;
    } else {
      // 圆心已在盒内：沿最小穿透轴推出
      const ox = box.hx - Math.abs(px);
      const oz = box.hz - Math.abs(pz);
      if (ox < oz) pushX = (px >= 0 ? 1 : -1) * (ox + radius);
      else pushZ = (pz >= 0 ? 1 : -1) * (oz + radius);
    }

    dirToWorld(box, pushX, pushZ, _tmp);
    pos.x += _tmp.x;
    pos.z += _tmp.z;
  }
}

/** 判断某点是否被障碍物占据（用于刷怪/放物资） */
export function pointBlocked(x, y, z, colliders, pad = 0.6) {
  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    if (box.noCollide) continue;
    toLocal(box, x, y, z, _p);
    if (Math.abs(_p.x) < box.hx + pad && Math.abs(_p.z) < box.hz + pad &&
        _p.y > -box.hy - 1 && _p.y < box.hy + 12) return true;
  }
  return false;
}

/** 线段是否被遮挡（AI 视线判断） */
export function segmentBlocked(ax, ay, az, bx, by, bz, colliders) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.001) return false;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    if (box.noCollide) continue;
    const hit = rayOBB(ax, ay, az, ux, uy, uz, len, box);
    if (hit) return true;
  }
  return false;
}
