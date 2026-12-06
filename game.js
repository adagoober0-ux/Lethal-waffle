import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { makeMap, ARENA, stepScrap, makeNav, stepMonster } from './shared.js';

const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isTouch = matchMedia('(pointer:coarse)').matches;
const UP = new THREE.Vector3(0, 1, 0);

// ---------------- renderer / scene ----------------
const renderer = new THREE.WebGLRenderer({ antialias: !isTouch });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdfe8ee);
scene.fog = new THREE.FogExp2(0xdfe8ee, 0.008);
scene.add(new THREE.HemisphereLight(0xffffff, 0xaab6c0, 2.2));

const rig = new THREE.Group();
scene.add(rig);
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 400);
camera.position.y = 1.6;
rig.add(camera);

const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(30, 60, 20);
scene.add(sun);

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------- world ----------------
const world = new THREE.Group();
scene.add(world);
let boxes = [];
let curSeed = null;
let nav = null; // wall-avoiding navigation grid (tutorial monster)
const scrapMeshes = new Map();
const scrapGeo = new THREE.OctahedronGeometry(0.25, 0);
const scrapMat = new THREE.MeshStandardMaterial({ color: 0xe9b44c, emissive: 0xaa7a10, emissiveIntensity: 1.2, flatShading: true });

const labMats = [0xf2f5f7, 0xc9d6e0, 0x9fc4dc, 0xe8923c, 0x7fc8b2].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }));
const wallMat = new THREE.MeshStandardMaterial({ color: 0xeef2f5, roughness: 0.5 });
function buildWorld(seed, opts = {}) {
  curSeed = seed;
  world.clear();
  scrapMeshes.clear();
  const map = makeMap(seed, opts);
  boxes = map.boxes;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ color: 0xd5dce2, roughness: 0.7 }));
  floor.rotation.x = -Math.PI / 2;
  world.add(floor);
  const grid = new THREE.GridHelper(ARENA * 2, ARENA, 0xa9b6c0, 0xbcc7cf);
  grid.position.y = 0.01;
  world.add(grid);
  boxes.forEach((b, i) => {
    const border = i < map.border;
    const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), border ? wallMat : labMats[i % labMats.length]);
    m.position.set(b.x, b.h / 2, b.z);
    world.add(m);
  });
  const pad = new THREE.Mesh(new THREE.CircleGeometry(4, 32), new THREE.MeshStandardMaterial({ color: 0x2fb36a, emissive: 0x1a8a4a, emissiveIntensity: 0.8 }));
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = 0.03;
  world.add(pad);
  const padLight = new THREE.PointLight(0x33ff88, 8, 14, 2);
  padLight.position.set(0, 2.5, 0);
  world.add(padLight);
  return map;
}

// ---------------- apes ----------------
const limbGeo = new THREE.CylinderGeometry(1, 1, 1, 6);
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
function setLimb(mesh, a, b, rad) {
  tmpA.subVectors(b, a);
  const len = Math.max(tmpA.length(), 0.001);
  mesh.position.copy(a).addScaledVector(tmpA, 0.5);
  mesh.scale.set(rad, len, rad);
  mesh.quaternion.setFromUnitVectors(UP, tmpA.divideScalar(len));
}
function makeApe(color, scale = 1, eyeColor = 0xffffff) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.8 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: eyeColor });
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17 * scale, 0), mat);
  for (const sx of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.028 * scale, 6, 6), eyeMat);
    e.position.set(sx * 0.06 * scale, 0.02 * scale, -0.15 * scale);
    head.add(e);
  }
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.45 * scale, 0.6 * scale, 0.28 * scale), mat);
  const la = new THREE.Mesh(limbGeo, mat), ra = new THREE.Mesh(limbGeo, mat);
  const lh = new THREE.Mesh(new THREE.SphereGeometry(0.075 * scale, 6, 6), mat);
  const rh = lh.clone();
  g.add(head, torso, la, ra, lh, rh);
  const ape = {
    g, scale,
    set(headPos, yaw, L, R) {
      head.position.copy(headPos);
      head.rotation.y = yaw;
      torso.position.set(headPos.x, headPos.y - 0.45 * scale, headPos.z);
      torso.rotation.y = yaw;
      const s = Math.sin(yaw), c = Math.cos(yaw);
      const sh = 0.3 * scale;
      const sL = tmpB.set(torso.position.x - c * sh, torso.position.y + 0.2 * scale, torso.position.z + s * sh).clone();
      const sR = tmpB.set(torso.position.x + c * sh, torso.position.y + 0.2 * scale, torso.position.z - s * sh).clone();
      lh.position.copy(L); rh.position.copy(R);
      setLimb(la, sL, L, 0.06 * scale);
      setLimb(ra, sR, R, 0.06 * scale);
    },
  };
  scene.add(g);
  return ape;
}
function labelSprite(text) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.font = 'bold 34px sans-serif';
  x.textAlign = 'center';
  x.fillStyle = '#fff';
  x.strokeStyle = '#000';
  x.lineWidth = 6;
  x.strokeText(text, 128, 44);
  x.fillText(text, 128, 44);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
  sp.scale.set(0.8, 0.2, 1);
  sp.renderOrder = 10;
  return sp;
}

const monsterApe = makeApe(0x0b0b0e, 1.7, 0xff2222);
monsterApe.g.visible = false;

// ---------------- state ----------------
const P = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, ground: true, alive: true };
const S = { players: [], scrap: [], monster: { x: 30, z: 30, h: 0, yaw: 0 }, delivered: 0, quota: 0, phase: 'play', round: 0 };
let mode = null; // null | 'tutorial' | 'online'
let myId = 0;
let ws = null;
let roomCode = '';
let netMsg = '';
const remotes = new Map();
const inp = { fwd: 0, right: 0, jump: false, sprint: false };

function resetPlayer() {
  const a = (myId * 0.9) % (Math.PI * 2);
  P.x = Math.cos(a) * 2; P.z = Math.sin(a) * 2; P.y = 0;
  P.vx = P.vy = P.vz = 0; P.ground = true;
}

// ---------------- collision ----------------
function collideHoriz(r = 0.3) {
  for (const b of boxes) {
    if (P.y + 0.35 >= b.h) continue;
    const hx = b.w / 2, hz = b.d / 2;
    const cx = clamp(P.x, b.x - hx, b.x + hx), cz = clamp(P.z, b.z - hz, b.z + hz);
    const dx = P.x - cx, dz = P.z - cz, d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (d2 > 1e-6) { const d = Math.sqrt(d2); P.x = cx + dx / d * r; P.z = cz + dz / d * r; }
      else {
        const ox = hx + r - Math.abs(P.x - b.x), oz = hz + r - Math.abs(P.z - b.z);
        if (ox < oz) P.x += (Math.sign(P.x - b.x) || 1) * ox; else P.z += (Math.sign(P.z - b.z) || 1) * oz;
      }
    }
  }
}
function floorAt(x, z, y) {
  let f = 0;
  for (const b of boxes) {
    if (b.h <= y + 0.4 && b.h > f && Math.abs(x - b.x) < b.w / 2 + 0.2 && Math.abs(z - b.z) < b.d / 2 + 0.2) f = b.h;
  }
  return f;
}
const HAND_R = 0.1;            // hand sphere radius (m)
const VR_STICK_MOVE = false;   // Gorilla-style: no thumbstick walking, hands only
const VR_GRAVITY = 9.8, RELEASE_MULT = 1.1, MAX_RELEASE = 8.5, MAX_CONTACT = 12;
const velHist = [];
let wasTouching = false;
function touchingSurface(w) {
  if (w.y < HAND_R) return true;
  for (const b of boxes) {
    if (w.y < b.h + HAND_R && Math.abs(w.x - b.x) < b.w / 2 + HAND_R && Math.abs(w.z - b.z) < b.d / 2 + HAND_R) return true;
  }
  return false;
}
function buzz(ct) { try { ct.userData.gp?.hapticActuators?.[0]?.pulse?.(0.4, 25); } catch {} }

// ---------------- input ----------------
const keys = {};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'KeyE' && playing()) interact();
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
renderer.domElement.addEventListener('click', () => {
  if (!isTouch && playing() && !renderer.xr.isPresenting) renderer.domElement.requestPointerLock?.();
});
addEventListener('mousemove', e => {
  if (document.pointerLockElement === renderer.domElement && P.alive) {
    P.yaw -= e.movementX * 0.0025;
    P.pitch = clamp(P.pitch - e.movementY * 0.0025, -1.4, 1.4);
  }
});

const T_ = { stickId: null, sx: 0, sy: 0, ax: 0, ay: 0, lookId: null, lx: 0, ly: 0, run: false, jump: false };
const knob = $('#knob');
function playing() { return $('#menu').style.display === 'none'; }
addEventListener('touchstart', e => {
  if (!playing()) return;
  for (const t of e.changedTouches) {
    if (t.target.closest && t.target.closest('.btn')) continue;
    if (t.clientX < innerWidth / 2 && T_.stickId === null) {
      T_.stickId = t.identifier; T_.sx = t.clientX; T_.sy = t.clientY; T_.ax = T_.ay = 0;
      knob.style.display = 'block'; knob.style.left = t.clientX - 45 + 'px'; knob.style.top = t.clientY - 45 + 'px';
    } else if (t.clientX >= innerWidth / 2 && T_.lookId === null) {
      T_.lookId = t.identifier; T_.lx = t.clientX; T_.ly = t.clientY;
    }
  }
}, { passive: false });
addEventListener('touchmove', e => {
  for (const t of e.changedTouches) {
    if (t.identifier === T_.stickId) {
      T_.ax = clamp((t.clientX - T_.sx) / 50, -1, 1);
      T_.ay = clamp((t.clientY - T_.sy) / 50, -1, 1);
    } else if (t.identifier === T_.lookId && P.alive) {
      P.yaw -= (t.clientX - T_.lx) * 0.006;
      P.pitch = clamp(P.pitch - (t.clientY - T_.ly) * 0.006, -1.4, 1.4);
      T_.lx = t.clientX; T_.ly = t.clientY;
    }
  }
  if (playing()) e.preventDefault();
}, { passive: false });
const endTouch = e => {
  for (const t of e.changedTouches) {
    if (t.identifier === T_.stickId) { T_.stickId = null; T_.ax = T_.ay = 0; knob.style.display = 'none'; }
    if (t.identifier === T_.lookId) T_.lookId = null;
  }
};
addEventListener('touchend', endTouch);
addEventListener('touchcancel', endTouch);
$('#bJump').addEventListener('pointerdown', e => { e.preventDefault(); T_.jump = true; });
$('#bJump').addEventListener('pointerup', () => { T_.jump = false; });
$('#bGrab').addEventListener('pointerdown', e => { e.preventDefault(); if (playing()) interact(); });
$('#bRun').addEventListener('pointerdown', e => { e.preventDefault(); T_.run = !T_.run; $('#bRun').style.background = T_.run ? '#d94b3a88' : '#ffffff22'; });

// VR controllers
const ctls = [];
for (let i = 0; i < 2; i++) {
  const c = renderer.xr.getController(i);
  c.userData = { on: false, prev: new THREE.Vector3(), has: false, touching: false, gp: null, hand: '' };
  c.add(new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), new THREE.MeshStandardMaterial({ color: 0x8a6a4a, flatShading: true })));
  c.addEventListener('connected', e => { c.userData.on = true; c.userData.gp = e.data.gamepad; c.userData.hand = e.data.handedness; });
  c.addEventListener('disconnected', () => { c.userData.on = false; c.userData.has = false; });
  c.addEventListener('selectstart', () => { if (playing()) interact(); });
  c.addEventListener('squeezestart', () => startHold(i));
  c.addEventListener('squeezeend', () => endHold(i));
  rig.add(c);
  ctls.push(c);
}
let held = null; // scrap held in a hand: {id, hand, since, confirmed, hist}
const tmpT = new THREE.Vector3(), tmpH = new THREE.Vector3();
function startHold(i) {
  if (!playing() || !mode || !P.alive || held || !renderer.xr.isPresenting) return;
  const hp = ctls[i].getWorldPosition(new THREE.Vector3());
  let best = null, bd = 0.5;
  for (const s of S.scrap) {
    if (s.st !== 'f') continue;
    const d = Math.hypot(hp.x - s.x, hp.y - s.y, hp.z - s.z);
    if (d < bd) { bd = d; best = s; }
  }
  if (!best) return;
  held = { id: best.id, hand: i, since: performance.now(), confirmed: mode !== 'online', hist: [] };
  if (mode === 'online') sendNet({ t: 'hold', id: best.id, hand: i });
  else { best.st = 'g'; best.by = myId; best.hand = i; }
  buzz(ctls[i]);
}
function handVelocity(h) {
  const a = h.hist;
  if (a.length < 2) return new THREE.Vector3();
  const f = a[0], l = a[a.length - 1], dt = (l.t - f.t) / 1000;
  if (dt < 0.01) return new THREE.Vector3();
  return new THREE.Vector3((l.x - f.x) / dt, (l.y - f.y) / dt, (l.z - f.z) / dt);
}
function endHold(i) {
  if (!held || held.hand !== i) return;
  const h = held; held = null;
  const v = handVelocity(h).multiplyScalar(1.25);
  if (v.length() > 15) v.setLength(15);
  if (mode === 'online') sendNet({ t: 'throw', id: h.id, v: [v.x, v.y, v.z] });
  else {
    const s = S.scrap.find(s => s.id === h.id);
    if (s && s.st === 'g') {
      const hp = ctls[i].getWorldPosition(new THREE.Vector3());
      s.st = 'f'; s.by = -1; s.x = hp.x; s.y = hp.y; s.z = hp.z; s.vx = v.x; s.vy = v.y; s.vz = v.z; s.mv = true;
    }
  }
}
let snapReady = true;
const tmpV = new THREE.Vector3(), tmpW = new THREE.Vector3(), tmpP = new THREE.Vector3();
function headYaw() {
  camera.getWorldDirection(tmpV);
  return Math.atan2(-tmpV.x, -tmpV.z);
}
function headPos(out = new THREE.Vector3()) { return camera.getWorldPosition(out); }

// ---------------- audio ----------------
let actx = null, hum = null;
function initAudio() {
  if (actx) { actx.resume?.(); return; }
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 48;
    const f = actx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 160;
    hum = actx.createGain(); hum.gain.value = 0;
    o.connect(f); f.connect(hum); hum.connect(actx.destination); o.start();
  } catch { actx = null; }
}

// ---------------- actions ----------------
function interact() {
  if (!P.alive || !mode || held) return;
  const hp = headPos(new THREE.Vector3());
  const carrying = S.scrap.find(s => s.st === 'c' && s.by === myId);
  if (carrying) {
    if (Math.hypot(P.x, P.z) < 4.5) {
      if (mode === 'online') sendNet({ t: 'deliver' });
      else { carrying.st = 'd'; carrying.by = -1; S.delivered += carrying.v; }
    } else if (mode === 'online') sendNet({ t: 'drop' });
    else { carrying.st = 'f'; carrying.by = -1; carrying.x = P.x; carrying.z = P.z; carrying.y = floorAt(P.x, P.z, P.y) + 0.5; }
    return;
  }
  let best = null, bd = 3.4;
  for (const s of S.scrap) {
    if (s.st !== 'f') continue;
    const d = Math.hypot(hp.x - s.x, hp.y - s.y, hp.z - s.z);
    if (d < bd) { bd = d; best = s; }
  }
  if (!best) return;
  if (mode === 'online') sendNet({ t: 'grab', id: best.id });
  else { best.st = 'c'; best.by = myId; }
}

// ---------------- physics step ----------------
let sprintNoise = false;
function stepPlayer(dt) {
  const pres = renderer.xr.isPresenting;
  // gather input
  let fwd = 0, right = 0, jump = false, sprint = false;
  if (!pres) {
    fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - T_.ay;
    right = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + T_.ax;
    jump = !!keys.Space || T_.jump;
    sprint = !!(keys.ShiftLeft || keys.ShiftRight) || T_.run;
  } else {
    for (const c of ctls) {
      const gp = c.userData.gp;
      if (!gp || !gp.axes) continue;
      const ax = gp.axes[2] ?? 0, ay = gp.axes[3] ?? 0;
      if (c.userData.hand === 'left') { if (VR_STICK_MOVE) { right += Math.abs(ax) > 0.15 ? ax : 0; fwd -= Math.abs(ay) > 0.15 ? ay : 0; } }
      else if (c.userData.hand === 'right') {
        if (Math.abs(ax) > 0.7 && !c.userData.snapped) { P.yaw -= Math.sign(ax) * Math.PI / 6; c.userData.snapped = true; }
        if (Math.abs(ax) < 0.4) c.userData.snapped = false;
      }
    }
  }
  const mag = Math.hypot(fwd, right);
  if (mag > 1) { fwd /= mag; right /= mag; }
  const yaw = pres ? headYaw() : P.yaw;
  const sp = sprint ? 6.2 : 3.8;
  const s = Math.sin(yaw), c = Math.cos(yaw);
  const wx = (-s * fwd + c * right) * sp, wz = (-c * fwd - s * right) * sp;
  const acc = P.ground ? 16 : (pres ? 0.5 : 4);
  const k = 1 - Math.exp(-acc * dt);
  if (pres && !P.ground && mag < 0.1) { /* keep flight momentum in VR */ }
  else { P.vx += (wx - P.vx) * k; P.vz += (wz - P.vz) * k; }
  P.vy -= (pres ? VR_GRAVITY : 18) * dt;
  if (jump && P.ground && !pres) { P.vy = 7; P.ground = false; }

  // Gorilla-style arm locomotion: a hand touching a surface stays put in the world,
  // so the body moves by the opposite of the hand's movement. Letting go keeps the
  // recent push speed (that is the "jump"). Otherwise gravity applies.
  let pushed = false;
  if (pres) {
    const push = new THREE.Vector3();
    let touching = false, n = 0;
    for (const ct of ctls) {
      const u = ct.userData;
      if (!u.on) continue;
      ct.getWorldPosition(tmpW);
      const t = touchingSurface(tmpW);
      if (t) {
        touching = true;
        if (!u.touching) buzz(ct);
        if (u.has && u.touching) {
          tmpP.copy(u.prev).sub(ct.position);
          if (tmpP.length() < 0.8) { push.add(tmpP); n++; }
        }
      }
      u.touching = t;
      u.prev.copy(ct.position);
      u.has = true;
    }
    if (touching) {
      if (n > 1) push.multiplyScalar(1 / n);
      push.applyAxisAngle(UP, rig.rotation.y);
      const v = push.multiplyScalar(1 / Math.max(dt, 0.001));
      if (v.length() > MAX_CONTACT) v.setLength(MAX_CONTACT);
      velHist.push(v.clone());
      if (velHist.length > 5) velHist.shift();
      if (n > 0 && v.lengthSq() > 1e-4) { P.vx = v.x; P.vy = v.y; P.vz = v.z; pushed = true; }
    } else {
      if (wasTouching && velHist.length) {
        const avg = new THREE.Vector3();
        for (const h of velHist) avg.add(h);
        avg.multiplyScalar(RELEASE_MULT / velHist.length);
        if (avg.length() > MAX_RELEASE) avg.setLength(MAX_RELEASE);
        P.vx = avg.x; P.vy = avg.y; P.vz = avg.z;
        if (avg.y > 0.5) P.ground = false;
      }
      velHist.length = 0;
    }
    wasTouching = touching;
  }

  P.x += P.vx * dt; P.z += P.vz * dt;
  P.y += P.vy * dt;
  collideHoriz();
  const f = floorAt(P.x, P.z, P.y);
  if (P.y <= f && P.vy <= 0) { P.y = f; P.vy = 0; P.ground = true; }
  else if (P.y > f + 0.05) P.ground = false;
  if (P.ground && pres && !pushed) { P.vx *= 0.8; P.vz *= 0.8; }
  P.x = clamp(P.x, -ARENA + 1, ARENA - 1); P.z = clamp(P.z, -ARENA + 1, ARENA - 1);
  if (P.y < -5) resetPlayer();
  sprintNoise = (sprint && mag > 0.2 && P.ground) || Math.hypot(P.vx, P.vz) > 6.5;
}

// ---------------- networking ----------------
function sendNet(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function disconnect() { if (ws) { ws.onclose = null; try { ws.close(); } catch {} ws = null; } }
function connect(room) {
  if (!location.host) { showMenu('Open the game through the server (http://localhost:3000), not as a file.'); return; }
  netMsg = 'Connecting…';
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => sendNet({ t: 'join', room, name: $('#name').value.trim() || 'Ape' });
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } onNet(m); };
  ws.onerror = () => { netMsg = 'Connection error'; };
  ws.onclose = () => { if (mode === 'online') showMenu('Disconnected from the server.'); };
}
function onNet(m) {
  if (m.t === 'init') { myId = m.id; roomCode = m.room; netMsg = ''; }
  else if (m.t === 'err') { showMenu(m.msg); disconnect(); mode = null; }
  else if (m.t === 'snap') {
    if (m.seed !== curSeed) buildWorld(m.seed);
    if (m.round !== S.round) { S.round = m.round; resetPlayer(); P.alive = true; held = null; }
    S.phase = m.phase; S.delivered = m.delivered; S.quota = m.quota;
    S.scrap = m.sc.map(a => ({ id: a[0], st: a[1], x: a[2], y: a[3], z: a[4], v: a[5], by: a[6] }));
    S.monster = { x: m.m[0], z: m.m[1], h: m.m[2], yaw: m.m[3] };
    S.players = m.pl;
    const seen = new Set();
    for (const p of m.pl) {
      seen.add(p.i);
      if (p.i === myId) { P.alive = !!p.a; continue; }
      let r = remotes.get(p.i);
      if (!r) {
        r = { ape: makeApe(new THREE.Color().setHSL((p.i * 0.137) % 1, 0.5, 0.45), 1), label: labelSprite(p.n), pos: new THREE.Vector3(...p.p), L: new THREE.Vector3(), R: new THREE.Vector3(), yaw: p.r, t: p };
        scene.add(r.label);
        r.L.set(p.h[0], p.h[1], p.h[2]); r.R.set(p.h[3], p.h[4], p.h[5]);
        remotes.set(p.i, r);
      }
      r.t = p;
    }
    for (const [id, r] of remotes) if (!seen.has(id)) { scene.remove(r.ape.g); scene.remove(r.label); remotes.delete(id); }
  }
}
let lastSend = 0;
function netSend(now) {
  if (mode !== 'online' || now - lastSend < 66) return;
  lastSend = now;
  const h = headPos(new THREE.Vector3());
  const pres = renderer.xr.isPresenting;
  let L, R;
  if (pres) {
    const a = ctls.map(c => c.getWorldPosition(new THREE.Vector3()));
    L = a[0]; R = a[1];
  } else {
    const y = headYaw(), s = Math.sin(y), c = Math.cos(y);
    L = new THREE.Vector3(h.x - c * 0.35 - s * 0.2, h.y - 0.7, h.z + s * 0.35 - c * 0.2);
    R = new THREE.Vector3(h.x + c * 0.35 - s * 0.2, h.y - 0.7, h.z - s * 0.35 - c * 0.2);
  }
  sendNet({ t: 's', p: [h.x, h.y, h.z], r: headYaw(), h: [L.x, L.y, L.z, R.x, R.y, R.z], n: sprintNoise });
}

// ---------------- tutorial ----------------
const hint = (d, t, v) => (renderer.xr.isPresenting ? v : isTouch ? t : d);
const T = { i: 0, moved: 0, turned: 0, lastPos: null, lastYaw: 0, air: 0, survive: 0, active: false };
const steps = [
  { text: () => hint('Move with WASD.', 'Drag on the LEFT side of the screen to move.', 'Reach down and push against the ground or walls with your hands to move. There is no thumbstick walking.') },
  { text: () => hint('Look around with the mouse (click the game first).', 'Drag on the RIGHT side of the screen to look.', 'Turn your head. Flick the right stick to snap-turn.') },
  { text: () => hint('Press SPACE to jump. Hold SHIFT to sprint (sprinting is loud!).', 'Tap JUMP. RUN toggles sprinting (sprinting is loud!).', 'Swing your arms down and back against the ground, then let go to launch yourself.') },
  { text: () => 'Climb the stairs to the top step. The monster cannot reach you up high.' },
  { text: () => hint('Walk to the glowing scrap and press E to pick it up.', 'Walk to the glowing scrap and tap GRAB.', 'Reach the glowing scrap and pull the trigger to carry it, or squeeze the grip to hold it in your hand.') },
  { text: () => renderer.xr.isPresenting ? 'Take it to the green pad: press the trigger there, or throw it onto the pad by releasing the grip mid-swing.' : 'Carry it to the green pad in the middle and grab again to deliver it.' },
  { text: () => `A trainer ape is hunting by sound. Stay away from it for 20 seconds (${Math.max(0, 20 - Math.floor(T.survive))}s left). Sprinting makes noise.` },
];
function startTutorial() {
  disconnect(); clearRemotes();
  mode = 'tutorial'; myId = 0; held = null;
  const map = buildWorld(1234, { tutorial: true });
  nav = makeNav(map.boxes);
  S.scrap = map.scrap.map((s, i) => ({ id: i, st: 'f', x: s.x, y: s.y, z: s.z, v: s.v, by: -1, vx: 0, vy: 0, vz: 0, mv: false }));
  S.delivered = 0; S.quota = 20; S.phase = 'play'; S.players = [];
  S.monster = { x: 30, z: 30, h: 0, yaw: 0 };
  P.alive = true; P.yaw = 0; P.pitch = 0; resetPlayer();
  T.i = 0; T.moved = 0; T.turned = 0; T.lastPos = null; T.lastYaw = headYaw(); T.air = 0; T.survive = 0;
  hideMenu();
}
function stepTutorial(dt) {
  if (T.i >= steps.length) return;
  const hy = headYaw();
  let dy = hy - T.lastYaw; if (dy > Math.PI) dy -= 2 * Math.PI; if (dy < -Math.PI) dy += 2 * Math.PI;
  T.turned += Math.abs(dy); T.lastYaw = hy;
  if (T.lastPos) T.moved += Math.hypot(P.x - T.lastPos[0], P.z - T.lastPos[1]);
  T.lastPos = [P.x, P.z];
  const sc = S.scrap[0];
  if (T.i === 0 && T.moved > 6) T.i++;
  else if (T.i === 1 && T.turned > 1.5) T.i++;
  else if (T.i === 2) { if (!P.ground) T.air += dt; if (T.air > 0.25) T.i++; }
  else if (T.i === 3 && P.ground && P.y >= 2.8) T.i++;
  else if (T.i === 4 && (sc.st === 'c' || sc.st === 'g')) T.i++;
  else if (T.i === 5 && sc.st === 'd') { T.i++; S.monster = { x: 25, z: 25, h: 0, yaw: 0 }; }
  else if (T.i === 6) {
    // local trainer ape (slower than the real one)
    const m = S.monster;
    const d = Math.hypot(P.x - m.x, P.z - m.z);
    const hear = d < 12 || (sprintNoise && d < 26);
    const tx = hear ? P.x : -m.x, tz = hear ? P.z : -m.z;
    m.h = hear ? 1 : 0;
    stepMonster(m, dt, nav, tx, tz, hear ? 3.2 : 1.2); // walks around the stairs, not through them
    if (d < 1.3 && P.y < 2) { T.survive = 0; resetPlayer(); S.monster = { x: 25, z: 25, h: 0, yaw: 0 }; flash('Caught! Back to the start. No penalty in training.'); }
    else T.survive += dt;
    if (T.survive >= 20) T.i++;
  }
  if (T.i >= steps.length) {
    try { localStorage.setItem('la_tut', '1'); } catch {}
    S.monster.h = 0;
    flash('Tutorial complete! Returning to the menu…', 3500);
    setTimeout(() => { if (mode === 'tutorial') { mode = null; showMenu('Tutorial complete. You are ready for the servers.'); } }, 3600);
  }
}
let flashUntil = 0, flashText = '';
function flash(t, ms = 3000) { flashText = t; flashUntil = performance.now() + ms; }

// ---------------- HUD ----------------
const vrC = document.createElement('canvas'); vrC.width = 512; vrC.height = 160;
const vrT = new THREE.CanvasTexture(vrC);
const vrHud = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.25), new THREE.MeshBasicMaterial({ map: vrT, transparent: true, depthTest: false }));
vrHud.position.set(0, -0.32, -1.1); vrHud.renderOrder = 999; vrHud.visible = false;
camera.add(vrHud);
let lastHud = '', hudAt = 0;
function updateHud(now) {
  if (now - hudAt < 200) return;
  hudAt = now;
  let top = '', msg = '';
  if (mode === 'tutorial') {
    top = T.i < steps.length ? `Tutorial ${T.i + 1}/${steps.length}` : 'Tutorial complete';
    msg = T.i < steps.length ? steps[T.i].text() : '';
  } else if (mode === 'online') {
    const al = S.players.filter(p => p.a).length;
    top = `Room ${roomCode} · Scrap ${S.delivered}/${S.quota} · Alive ${al}/${S.players.length}`;
    if (netMsg) msg = netMsg;
    else if (S.phase === 'win') msg = 'Quota met! New round starting…';
    else if (S.phase === 'fail') msg = 'Everyone was caught. New round starting…';
    else if (S.scrap.some(s => s.st === 'c' && s.by === myId)) msg = 'Carrying scrap — bring it to the green pad.';
  }
  if (now < flashUntil) msg = flashText;
  $('#hudTop').textContent = top;
  $('#hudMsg').textContent = msg;
  $('#dead').style.display = mode === 'online' && !P.alive ? 'flex' : 'none';
  if (renderer.xr.isPresenting) {
    const key = top + '|' + msg + '|' + P.alive;
    if (key !== lastHud) {
      lastHud = key;
      const x = vrC.getContext('2d');
      x.clearRect(0, 0, 512, 160);
      x.fillStyle = 'rgba(0,0,0,.55)'; x.fillRect(0, 0, 512, 160);
      x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = 'bold 24px sans-serif';
      x.fillText(top, 256, 34);
      x.font = '22px sans-serif';
      const words = (P.alive ? msg : 'You were caught. Wait for the next round.').split(' ');
      let line = '', y = 72;
      for (const w of words) {
        if (x.measureText(line + w).width > 480) { x.fillText(line, 256, y); y += 28; line = ''; }
        line += w + ' ';
      }
      x.fillText(line, 256, y);
      vrT.needsUpdate = true;
    }
  }
}

// ---------------- render loop ----------------
const clock = { last: performance.now() };
const eyeW = new THREE.Vector3();
function frame(now) {
  const dt = clamp((now - clock.last) / 1000, 0, 0.05);
  clock.last = now;
  const pres = renderer.xr.isPresenting;
  vrHud.visible = pres;

  if (mode && P.alive) {
    stepPlayer(dt);
    if (mode === 'tutorial') stepTutorial(dt);
  }
  rig.position.set(P.x, P.y, P.z);
  rig.rotation.y = P.yaw;
  if (!pres) { camera.position.set(0, 1.6, 0); camera.rotation.set(P.pitch, 0, 0); }

  // held scrap: track hand velocity so releasing the grip throws it
  if (held) {
    const hp = ctls[held.hand].getWorldPosition(tmpH);
    held.hist.push({ x: hp.x, y: hp.y, z: hp.z, t: now });
    while (held.hist.length > 2 && now - held.hist[0].t > 120) held.hist.shift();
    const hs = S.scrap.find(s => s.id === held.id);
    const mine = !!hs && hs.st === 'g' && hs.by === myId;
    if (mine) held.confirmed = true;
    if (!P.alive || !mode || !pres || (held.confirmed && !mine) || (!held.confirmed && now - held.since > 800)) held = null;
  }
  if (mode === 'tutorial') {
    for (const s of S.scrap) {
      if (s.st !== 'f') continue;
      if (s.mv) stepScrap(s, dt, boxes);
      if (Math.hypot(s.x, s.z) < 3.5 && s.y < 1.6) { s.st = 'd'; S.delivered += s.v; }
    }
  }
  // scrap meshes
  for (const s of S.scrap) {
    let m = scrapMeshes.get(s.id);
    if (!m) { m = new THREE.Mesh(scrapGeo, scrapMat); world.add(m); scrapMeshes.set(s.id, m); }
    m.visible = s.st === 'f' || s.st === 'g' || (s.st === 'c' && s.by !== myId);
    let tx = s.x, ty = s.y + (s.st === 'c' ? 1.4 : 0) + (s.st === 'f' ? Math.sin(now / 400 + s.id) * 0.06 : 0), tz = s.z;
    const mineHeld = held && s.id === held.id;
    if (mineHeld) { const hp = ctls[held.hand].getWorldPosition(tmpV); tx = hp.x; ty = hp.y; tz = hp.z; }
    tmpT.set(tx, ty, tz);
    if (!m.userData.init || mineHeld) { m.position.copy(tmpT); m.userData.init = true; }
    else m.position.lerp(tmpT, 1 - Math.exp(-dt * 18));
    m.rotation.y = now / 700;
  }
  // monster
  const mo = S.monster;
  monsterApe.g.visible = !!mode;
  if (mode) {
    const t = now / 1000 * (mo.h ? 9 : 4);
    const sy = Math.sin(mo.yaw), cy = Math.cos(mo.yaw);
    const fx = -sy, fz = -cy, rx = cy, rz = -sy;
    const hp = new THREE.Vector3(mo.x, 1.5, mo.z);
    const hand = (side, ph) => {
      const f = 0.6 + 0.5 * Math.sin(t + ph);
      return new THREE.Vector3(mo.x + fx * f + rx * side * 0.6, 0.12 + Math.max(0, Math.cos(t + ph)) * 0.3, mo.z + fz * f + rz * side * 0.6);
    };
    monsterApe.set(hp, mo.yaw, hand(-1, 0), hand(1, Math.PI));
  }
  // remotes
  const k = 1 - Math.exp(-dt * 12);
  for (const r of remotes.values()) {
    const p = r.t;
    r.pos.lerp(tmpV.set(p.p[0], p.p[1], p.p[2]), k);
    r.L.lerp(tmpV.set(p.h[0], p.h[1], p.h[2]), k);
    r.R.lerp(tmpV.set(p.h[3], p.h[4], p.h[5]), k);
    let dy = p.r - r.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
    r.yaw += dy * k;
    r.ape.set(r.pos, r.yaw, r.L, r.R);
    r.label.position.set(r.pos.x, r.pos.y + 0.45, r.pos.z);
    r.ape.g.visible = r.label.visible = !!p.a;
  }

  // proximity hum
  if (hum && mode) {
    const d = Math.hypot(P.x - mo.x, P.z - mo.z);
    const target = clamp(1 - d / 22, 0, 1) * (mo.h ? 0.3 : 0.12);
    hum.gain.value += (target - hum.gain.value) * 0.1;
  }

  netSend(now);
  updateHud(now);
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(frame);

// ---------------- menu ----------------
function clearRemotes() { for (const r of remotes.values()) { scene.remove(r.ape.g); scene.remove(r.label); } remotes.clear(); }
function hideMenu() {
  $('#menu').style.display = 'none';
  $('#menuBtn').style.display = 'block';
  if (isTouch) for (const id of ['#bJump', '#bGrab', '#bRun']) $(id).style.display = 'flex';
}
function showMenu(msg = '') {
  document.exitPointerLock?.();
  $('#menu').style.display = 'flex';
  $('#menuBtn').style.display = 'none';
  for (const id of ['#bJump', '#bGrab', '#bRun']) $(id).style.display = 'none';
  $('#msg').textContent = msg;
  let done = false; try { done = localStorage.getItem('la_tut') === '1'; } catch {}
  $('#firstRun').style.display = done ? 'none' : 'block';
  $('#mainMenu').style.display = done ? 'block' : 'none';
  if (mode === 'online') { disconnect(); clearRemotes(); }
  mode = null; held = null;
  monsterApe.g.visible = false;
}
function startOnline(room) {
  initAudio();
  disconnect(); clearRemotes();
  mode = 'online'; myId = 0; held = null; S.round = 0; S.scrap = []; S.players = []; curSeed = null;
  P.alive = true; P.yaw = 0; P.pitch = 0;
  hideMenu();
  connect(room);
}
try { $('#name').value = localStorage.getItem('la_name') || ''; } catch {}
$('#name').addEventListener('change', () => { try { localStorage.setItem('la_name', $('#name').value); } catch {} });
$('#bStart').onclick = () => { initAudio(); startTutorial(); };
$('#bTut').onclick = () => { initAudio(); startTutorial(); };
$('#bQuick').onclick = () => startOnline('auto');
$('#bNew').onclick = () => startOnline('new');
$('#bJoin').onclick = () => { const c = $('#code').value.trim(); if (c) startOnline(c); else $('#msg').textContent = 'Enter a room code first.'; };
$('#menuBtn').onclick = () => showMenu();

// VR: the DOM menu can't be used inside a headset, so entering VR auto-starts a game.
renderer.xr.addEventListener('sessionstart', () => {
  initAudio();
  document.exitPointerLock?.();
  if (!mode) {
    let done = false; try { done = localStorage.getItem('la_tut') === '1'; } catch {}
    if (done) startOnline('auto'); else startTutorial();
  }
});
renderer.xr.addEventListener('sessionend', () => {
  camera.position.set(0, 1.6, 0); camera.rotation.set(0, 0, 0);
  for (const c of ctls) c.userData.has = false;
});
if (navigator.xr) {
  navigator.xr.isSessionSupported('immersive-vr').then(ok => {
    if (ok) {
      const b = VRButton.createButton(renderer);
      document.body.appendChild(b);
    }
  }).catch(() => {});
}
showMenu();
