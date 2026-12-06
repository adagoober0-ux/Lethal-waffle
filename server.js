// Lethal Ape server: static files + hand-rolled WebSocket + room simulation.
// Uses only Node built-ins (no npm install needed).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeMap, ARENA, stepScrap, makeNav, stepMonster } from './public/shared.js';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(__dir, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
};
const MAX_PLAYERS = 8;
const TICK_MS = 50;
const r2 = v => Math.round(v * 100) / 100;
const fin = v => typeof v === 'number' && Number.isFinite(v);

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (p === '/health') { res.end('ok'); return; }
  if (p === '/') p = '/index.html';
  const f = path.normalize(path.join(PUB, p));
  if (!f.startsWith(PUB)) { res.writeHead(403).end(); return; }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(d);
  });
});

// ---------- WebSocket (RFC 6455, text frames only) ----------
function frame(str) {
  const p = Buffer.from(str);
  const n = p.length;
  let h;
  if (n < 126) h = Buffer.from([0x81, n]);
  else { h = Buffer.alloc(4); h[0] = 0x81; h[1] = 126; h.writeUInt16BE(n, 2); }
  return Buffer.concat([h, p]);
}
function send(c, obj) {
  if (c.socket.destroyed) return;
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
  if (s.length < 65000) c.socket.write(frame(s));
}
function parse(c) {
  for (;;) {
    const b = c.buf;
    if (b.length < 2) return;
    const op = b[0] & 0x0f, masked = b[1] & 0x80;
    let len = b[1] & 0x7f, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { c.socket.destroy(); return; }
    if (len > 16384) { c.socket.destroy(); return; }
    const total = off + (masked ? 4 : 0) + len;
    if (b.length < total) return;
    let payload = Buffer.from(b.subarray(off + (masked ? 4 : 0), total));
    if (masked) { const m = b.subarray(off, off + 4); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3]; }
    c.buf = b.subarray(total);
    if (op === 8) { c.socket.end(); return; }
    if (op === 9) { c.socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
    if (op === 1) {
      if (++c.msgs > 150) { c.socket.destroy(); return; }
      let m; try { m = JSON.parse(payload.toString()); } catch { continue; }
      onMessage(c, m);
    }
  }
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!req.url.startsWith('/ws') || !key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const c = { socket, buf: Buffer.alloc(0), player: null, room: null, msgs: 0 };
  socket.on('data', d => { c.buf = Buffer.concat([c.buf, d]); if (c.buf.length > 100000) socket.destroy(); else parse(c); });
  conns.add(c);
  socket.on('close', () => { conns.delete(c); leave(c); });
  socket.on('error', () => socket.destroy());
});

// ---------- Rooms ----------
const rooms = new Map();
const conns = new Set();
let nextId = 1;
const codeChars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => { let s; do { s = Array.from({ length: 4 }, () => codeChars[Math.floor(Math.random() * codeChars.length)]).join(''); } while (rooms.has(s)); return s; };

class Room {
  constructor(code, pub) {
    this.code = code; this.pub = pub; this.players = new Map(); this.round = 0; this.reset();
  }
  reset() {
    this.seed = Math.floor(Math.random() * 2 ** 31);
    const map = makeMap(this.seed);
    this.map = map;
    this.nav = makeNav(map.boxes);
    this.scrap = map.scrap.map((s, i) => ({ id: i, st: 'f', x: s.x, y: s.y, z: s.z, v: s.v, by: -1, vx: 0, vy: 0, vz: 0, mv: false, hand: 0 }));
    const total = this.scrap.reduce((a, s) => a + s.v, 0);
    this.quota = Math.round(total * 0.45 / 5) * 5;
    this.delivered = 0;
    const fp = this.nav.freePoint(ARENA - 10, ARENA - 10);
    this.monster = { x: fp[0], z: fp[1], yaw: 0, h: 0, w: null, path: [], rt: 0 };
    this.phase = 'play'; this.timer = 0; this.round++;
    for (const p of this.players.values()) { p.a = true; p.c = -1; p.n = false; }
  }
  dropCarried(p) {
    const s = this.scrap.find(s => (s.st === 'c' || s.st === 'g') && s.by === p.id);
    if (s) {
      if (s.st === 'c') { s.x = p.p[0]; s.z = p.p[2]; s.y = Math.max(0.5, p.p[1] - 1.1); }
      s.st = 'f'; s.by = -1; s.vx = s.vy = s.vz = 0; s.mv = true;
    }
  }
  tick(dt) {
    if (!this.players.size) return;
    const alive = [...this.players.values()].filter(p => p.a);
    const m = this.monster;
    if (this.phase === 'play') {
      let target = null, best = 1e9;
      for (const p of alive) {
        const d = Math.hypot(p.p[0] - m.x, p.p[2] - m.z);
        const hear = d < 13 || (p.n && d < 32); // sprinting / fast movement is loud
        if (hear && d < best) { best = d; target = p; }
      }
      let tx, tz;
      if (target) { tx = target.p[0]; tz = target.p[2]; m.h = 1; m.w = null; }
      else {
        m.h = 0;
        if (!m.w || Math.hypot(m.w[0] - m.x, m.w[1] - m.z) < 2 || (m.path && !m.path.length)) {
          m.w = [(Math.random() * 2 - 1) * (ARENA - 6), (Math.random() * 2 - 1) * (ARENA - 6)];
          m.path = [];
        }
        tx = m.w[0]; tz = m.w[1];
      }
      stepMonster(m, dt, this.nav, tx, tz, target ? 5.2 : 2.2); // paths around walls and crates
      for (const p of alive) {
        // Players standing high up (>3.4m head height) are out of reach.
        if (Math.hypot(p.p[0] - m.x, p.p[2] - m.z) < 1.3 && p.p[1] < 3.4) { p.a = false; this.dropCarried(p); }
      }
      for (const s of this.scrap) {
        if (s.st === 'c') {
          const o = this.players.get(s.by);
          if (o) { s.x = o.p[0]; s.y = o.p[1]; s.z = o.p[2]; }
        } else if (s.st === 'g') {
          const o = this.players.get(s.by);
          if (o) { const i = s.hand * 3; s.x = o.h[i]; s.y = o.h[i + 1]; s.z = o.h[i + 2]; }
        } else if (s.st === 'f') {
          if (s.mv) stepScrap(s, dt, this.map.boxes);
          // Anything free on the green pad (dropped or thrown in) counts as delivered.
          if (Math.hypot(s.x, s.z) < 3.5 && s.y < 1.6) { s.st = 'd'; s.by = -1; this.delivered += s.v; }
        }
      }
      if (this.delivered >= this.quota) { this.phase = 'win'; this.timer = 7; }
      else if (!this.players.size || ![...this.players.values()].some(p => p.a)) { this.phase = 'fail'; this.timer = 7; }
    } else {
      this.timer -= dt;
      if (this.timer <= 0) this.reset();
    }
    this.broadcast();
  }
  broadcast() {
    const m = this.monster;
    const msg = JSON.stringify({
      t: 'snap', seed: this.seed, round: this.round, phase: this.phase, delivered: this.delivered, quota: this.quota,
      pl: [...this.players.values()].map(p => ({ i: p.id, n: p.name, p: p.p.map(r2), r: r2(p.r), h: p.h.map(r2), a: p.a ? 1 : 0 })),
      sc: this.scrap.map(s => [s.id, s.st, r2(s.x), r2(s.y), r2(s.z), s.v, s.by]),
      m: [r2(m.x), r2(m.z), m.h, r2(m.yaw)],
    });
    for (const p of this.players.values()) send(p.conn, msg);
  }
}

function join(c, codeIn, nameIn) {
  if (c.player) return;
  const name = String(nameIn || 'Ape').replace(/[^\w \-]/g, '').slice(0, 14) || 'Ape';
  let room;
  const want = String(codeIn || 'auto').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (want === 'AUTO' || !want) {
    room = [...rooms.values()].find(r => r.pub && r.players.size < MAX_PLAYERS);
    if (!room) { room = new Room(newCode(), true); rooms.set(room.code, room); }
  } else if (want === 'NEW') {
    room = new Room(newCode(), false); rooms.set(room.code, room);
  } else {
    room = rooms.get(want);
    if (!room) { room = new Room(want, false); rooms.set(want, room); }
  }
  if (room.players.size >= MAX_PLAYERS) { send(c, { t: 'err', msg: 'Room is full (8 players max).' }); return; }
  const p = { id: nextId++, name, p: [0, 1.6, 0], r: 0, h: [0, 1, 0, 0, 1, 0], a: true, n: false, conn: c };
  room.players.set(p.id, p);
  c.player = p; c.room = room;
  send(c, { t: 'init', id: p.id, room: room.code, pub: room.pub });
}
function leave(c) {
  const room = c.room; if (!room || !c.player) return;
  room.dropCarried(c.player);
  room.players.delete(c.player.id);
  if (!room.players.size) rooms.delete(room.code);
  c.room = null; c.player = null;
}
function onMessage(c, m) {
  if (m.t === 'join') { join(c, m.room, m.name); return; }
  const p = c.player, room = c.room;
  if (!p || !room) return;
  if (m.t === 's') {
    if (Array.isArray(m.p) && m.p.length === 3 && m.p.every(fin)) p.p = m.p.map(v => Math.max(-ARENA - 5, Math.min(ARENA + 5, v)));
    if (fin(m.r)) p.r = m.r;
    if (Array.isArray(m.h) && m.h.length === 6 && m.h.every(fin)) p.h = m.h;
    p.n = !!m.n;
  } else if (m.t === 'grab') {
    const s = room.scrap[m.id | 0];
    if (!s || s.st !== 'f' || !p.a || room.phase !== 'play') return;
    if (room.scrap.some(o => (o.st === 'c' || o.st === 'g') && o.by === p.id)) return;
    if (Math.hypot(p.p[0] - s.x, p.p[1] - s.y, p.p[2] - s.z) > 5) return;
    s.st = 'c'; s.by = p.id;
  } else if (m.t === 'hold') {
    const s = room.scrap[m.id | 0], hi = m.hand === 1 ? 1 : 0;
    if (!s || s.st !== 'f' || !p.a || room.phase !== 'play') return;
    if (room.scrap.some(o => (o.st === 'c' || o.st === 'g') && o.by === p.id)) return;
    if (Math.hypot(p.h[hi * 3] - s.x, p.h[hi * 3 + 1] - s.y, p.h[hi * 3 + 2] - s.z) > 1.6) return;
    s.st = 'g'; s.by = p.id; s.hand = hi; s.vx = s.vy = s.vz = 0; s.mv = false;
  } else if (m.t === 'throw') {
    const s = room.scrap[m.id | 0];
    if (!s || s.st !== 'g' || s.by !== p.id) return;
    let v = Array.isArray(m.v) && m.v.length === 3 && m.v.every(fin) ? m.v : [0, 0, 0];
    const len = Math.hypot(...v);
    if (len > 16) v = v.map(x => x * 16 / len);
    s.st = 'f'; s.by = -1; s.vx = v[0]; s.vy = v[1]; s.vz = v[2]; s.mv = true;
  } else if (m.t === 'drop') {
    room.dropCarried(p);
  } else if (m.t === 'deliver') {
    const s = room.scrap.find(o => o.st === 'c' && o.by === p.id);
    if (!s || Math.hypot(p.p[0], p.p[2]) > 5.5) return;
    s.st = 'd'; s.by = -1; room.delivered += s.v;
  }
}

setInterval(() => { for (const r of rooms.values()) r.tick(TICK_MS / 1000); }, TICK_MS);
setInterval(() => { for (const c of conns) c.msgs = 0; }, 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Lethal Ape listening on :' + PORT));
