// Shared by client and server: deterministic map generation.
export const ARENA = 70; // half-size of the arena in metres (140m x 140m lab)

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Boxes are ground-based: {x, z, w, d, h} = centre x/z, width (x), depth (z), height.
export function makeMap(seed, opts = {}) {
  const r = rng(seed);
  const H = ARENA, T = 1;
  const boxes = [
    { x: 0, z: -H, w: 2 * H + 2, d: T, h: 7 },
    { x: 0, z: H, w: 2 * H + 2, d: T, h: 7 },
    { x: -H, z: 0, w: T, d: 2 * H + 2, h: 7 },
    { x: H, z: 0, w: T, d: 2 * H + 2, h: 7 },
  ];
  const border = boxes.length;
  const scrap = [];

  if (opts.tutorial) {
    boxes.push(
      { x: 12, z: -8, w: 4, d: 4, h: 1 },
      { x: 16, z: -8, w: 4, d: 4, h: 2 },
      { x: 20, z: -8, w: 4, d: 4, h: 3 },
    );
    scrap.push({ x: -8, y: 0.5, z: -10, v: 20 });
    return { boxes, scrap, border };
  }

  const heights = [1, 1.5, 2.5, 4, 6];
  const farFromSpawn = (x, z, half) => Math.hypot(x, z) - half > 9;

  for (let i = 0; i < 110; i++) {
    const w = 2 + r() * 4, d = 2 + r() * 4;
    const x = (r() * 2 - 1) * (H - 5), z = (r() * 2 - 1) * (H - 5);
    const h = heights[Math.floor(r() * heights.length)];
    if (farFromSpawn(x, z, Math.max(w, d))) boxes.push({ x, z, w, d, h });
  }
  // Stair clusters so non-VR players can reach higher ground (1m steps).
  for (let i = 0; i < 8; i++) {
    const x = (r() * 2 - 1) * (H - 14), z = (r() * 2 - 1) * (H - 8);
    if (!farFromSpawn(x, z, 8)) continue;
    for (let s = 0; s < 3; s++) boxes.push({ x: x + s * 3.5, z, w: 3.5, d: 4, h: s + 1 });
  }

  // Long lab walls split the arena into rooms and corridors.
  for (let i = 0; i < 16; i++) {
    const len = 10 + r() * 14, horiz = r() < 0.5;
    const x = (r() * 2 - 1) * (H - 16), z = (r() * 2 - 1) * (H - 16);
    if (farFromSpawn(x, z, len / 2)) boxes.push({ x, z, w: horiz ? len : 1, d: horiz ? 1 : len, h: 4 });
  }

  const insideAny = (x, z, m) => boxes.some(b => Math.abs(x - b.x) < b.w / 2 + m && Math.abs(z - b.z) < b.d / 2 + m);
  let guard = 0;
  while (scrap.length < 44 && guard++ < 4000) {
    const x = (r() * 2 - 1) * (H - 3), z = (r() * 2 - 1) * (H - 3);
    if (Math.hypot(x, z) > 10 && !insideAny(x, z, 1) && !scrap.some(s => Math.hypot(s.x - x, s.z - z) < 3)) {
      scrap.push({ x, y: 0.5, z, v: 10 + Math.floor(r() * 31) });
    }
  }
  const tall = boxes.slice(border).filter(b => b.h >= 2.5);
  for (let i = 0; i < 10 && tall.length; i++) {
    const b = tall[Math.floor(r() * tall.length)];
    scrap.push({ x: b.x, y: b.h + 0.5, z: b.z, v: 10 + Math.floor(r() * 31) });
  }
  return { boxes, scrap, border };
}

// Scrap physics (used by the server for thrown scrap and by the tutorial locally).
export const SCRAP_R = 0.5;
export function stepScrap(s, dt, boxes) {
  s.vy -= 9.8 * dt;
  s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
  for (const b of boxes) {
    const hx = b.w / 2 + 0.25, hz = b.d / 2 + 0.25;
    if (s.y - SCRAP_R < b.h && Math.abs(s.x - b.x) < hx && Math.abs(s.z - b.z) < hz) {
      if (s.y - SCRAP_R > b.h - 0.35 && s.vy <= 0) continue; // lands on top instead
      const ox = hx - Math.abs(s.x - b.x), oz = hz - Math.abs(s.z - b.z);
      if (ox < oz) { s.x += (Math.sign(s.x - b.x) || 1) * ox; s.vx *= -0.4; }
      else { s.z += (Math.sign(s.z - b.z) || 1) * oz; s.vz *= -0.4; }
    }
  }
  let top = 0;
  for (const b of boxes) {
    if (b.h > top && b.h <= s.y - SCRAP_R + 0.35 && Math.abs(s.x - b.x) < b.w / 2 + 0.1 && Math.abs(s.z - b.z) < b.d / 2 + 0.1) top = b.h;
  }
  if (s.y - SCRAP_R <= top) {
    s.y = top + SCRAP_R;
    if (s.vy < -1) s.vy *= -0.35; else s.vy = 0;
    const f = Math.pow(0.02, dt);
    s.vx *= f; s.vz *= f;
    if (Math.hypot(s.vx, s.vz) < 0.15 && s.vy === 0) { s.vx = s.vz = 0; s.mv = false; }
  }
  const L = ARENA - 1;
  s.x = Math.max(-L, Math.min(L, s.x)); s.z = Math.max(-L, Math.min(L, s.z));
}

// Grid navigation so the monster walks around walls and crates instead of through them.
export function makeNav(boxes, margin = 0.9) {
  const N = ARENA * 2, off = ARENA;
  const blocked = new Uint8Array(N * N);
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x - b.w / 2 - margin + off)), x1 = Math.min(N - 1, Math.floor(b.x + b.w / 2 + margin + off));
    const z0 = Math.max(0, Math.floor(b.z - b.d / 2 - margin + off)), z1 = Math.min(N - 1, Math.floor(b.z + b.d / 2 + margin + off));
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) blocked[cz * N + cx] = 1;
  }
  const parent = new Int32Array(N * N), seen = new Int32Array(N * N), queue = new Int32Array(N * N);
  let gen = 0;
  const cellOf = v => Math.max(0, Math.min(N - 1, Math.floor(v + off)));
  const w = c => c - off + 0.5;
  const D = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function nearestFree(cx, cz) {
    if (!blocked[cz * N + cx]) return cz * N + cx;
    for (let r = 1; r < 30; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = cx + dx, z = cz + dz;
        if (x >= 0 && z >= 0 && x < N && z < N && !blocked[z * N + x]) return z * N + x;
      }
    }
    return -1;
  }
  return {
    freePoint(x, z) {
      const c = nearestFree(cellOf(x), cellOf(z));
      return c < 0 ? [x, z] : [w(c % N), w(Math.floor(c / N))];
    },
    // Waypoints from (sx,sz) toward (tx,tz). If the target is unreachable (for example on top
    // of a tall crate) the path ends at the reachable cell closest to it.
    path(sx, sz, tx, tz) {
      const s = nearestFree(cellOf(sx), cellOf(sz));
      if (s < 0) return [];
      gen++;
      let head = 0, tail = 0, best = s, bestD = Infinity;
      queue[tail++] = s; seen[s] = gen; parent[s] = -1;
      while (head < tail) {
        const c = queue[head++], cx = c % N, cz = (c - cx) / N;
        const dd = (w(cx) - tx) ** 2 + (w(cz) - tz) ** 2;
        if (dd < bestD) { bestD = dd; best = c; if (dd < 0.5) break; }
        for (const [dx, dz] of D) {
          const nx = cx + dx, nz = cz + dz;
          if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
          const n = nz * N + nx;
          if (seen[n] === gen || blocked[n]) continue;
          if (dx && dz && (blocked[cz * N + nx] || blocked[nz * N + cx])) continue;
          seen[n] = gen; parent[n] = c; queue[tail++] = n;
        }
      }
      const out = [];
      for (let c = best; c !== -1 && c !== s; c = parent[c]) out.push([w(c % N), w(Math.floor(c / N))]);
      out.reverse();
      if (out.length && bestD < 1) out[out.length - 1] = [tx, tz];
      return out;
    },
  };
}

// Move a monster `m` ({x,z,yaw,path,rt}) toward (tx,tz) along a wall-avoiding path.
export function stepMonster(m, dt, nav, tx, tz, speed) {
  m.rt = (m.rt ?? 0) - dt;
  if (m.rt <= 0 || !m.path || !m.path.length) { m.path = nav.path(m.x, m.z, tx, tz); m.rt = 0.4; }
  while (m.path.length && Math.hypot(m.path[0][0] - m.x, m.path[0][1] - m.z) < 0.5) m.path.shift();
  if (!m.path.length) return;
  const dx = m.path[0][0] - m.x, dz = m.path[0][1] - m.z, d = Math.hypot(dx, dz) || 1, st = Math.min(speed * dt, d);
  m.x += dx / d * st; m.z += dz / d * st; m.yaw = Math.atan2(-dx, -dz);
}
