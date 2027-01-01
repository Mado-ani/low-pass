import * as THREE from 'three';
import './style.css';
import { Sound } from './audio';
import { addLights, Course, FIRST, GAP, LABEL } from './course';
import { Duel, FIGHT, RACE } from './duel';
import { MachCone, Particles, Trail } from './fx';
import { ChartMap, Mirror } from './instruments';
import { Input } from './input';
import { JetModel, JETS, LIVERIES } from './jets';
import { ARENA } from './land';
import { linkKind, raceCode, raceLink, setRaceCode } from './link';
import { connectPortal, type Portal } from './portal';
import { clamp, groundAt, hitsBuilding, lerp, pathX, pathYaw, smooth, surfaceAt, World } from './world';

// ---- Tuning: change these to change how the game feels ----
const TUNE = {
  low: 30,            // metres: below this the multiplier builds
  reset: 75,          // metres: above this it is lost
  steps: [0, 1.2, 4, 8], // seconds spent low to reach x1, x2, x4, x8
  startTime: 20, maxTime: 30,
  gateTime: [5.4, 3.3], // seconds per gate, from the first gate to the 40th
  mach1: 340,
  bank: 1.25, climb: 0.72,
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');

// ---- Save data ----
interface Save { bank: number; best: number; owned: number[]; jet: number; paint: number[]; invert: boolean; mute: boolean }
const save: Save = { bank: 0, best: 0, owned: [0], jet: 0, paint: [0, 1, 2, 3], invert: false, mute: false };
try { Object.assign(save, JSON.parse(localStorage.getItem('low-pass') || '{}')); } catch { /* storage may be blocked */ }
const store = () => { try { localStorage.setItem('low-pass', JSON.stringify(save)); } catch { /* play on */ } };

// ---- Scene ----
const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: true, powerPreference: 'high-performance' });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.5, 4000);
addLights(scene);
const world = new World(scene);
const course = new Course(scene);
const jet = new JetModel();
scene.add(jet);
const sparks = new Particles(scene);
const trails = [new Trail(scene), new Trail(scene)];
const cone = new MachCone(jet);
const mirror = new Mirror($('mirror'));
const chart = new ChartMap($<HTMLCanvasElement>('map'));
const sound = new Sound();
sound.muted = save.mute;
let portal: Portal;

let ratio = Math.min(devicePixelRatio, 1.75);
function resize() {
  renderer.setPixelRatio(ratio);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  sparks.scale(innerHeight * ratio);
  mirror.measure(ratio);
}
addEventListener('resize', resize);
resize();

// ---- Game state ----
type Mode = 'menu' | 'lobby' | 'play' | 'pause' | 'dead' | 'over';
let mode: Mode = 'menu';
let clock = 0;
const pos = new THREE.Vector3(), vel = new THREE.Vector3(), fwd = new THREE.Vector3(), right = new THREE.Vector3();
const f = { yaw: 0, pitch: 0, roll: 0, v: 165, ix: 0, iy: 0, fuel: 1, heat: 0, kick: 0, g: 1, agl: 40, sonic: false };
const run = { score: 0, mult: 1, low: 0, time: 0, gates: 0, streak: 0, safe: 0, revived: false, doubled: false, start: 0, deadFor: 0, lastTick: 0, top: 0, how: '' };
const view = { yaw: 0, pitch: 0, fov: 62, shake: 0 };
/** Set while in the two-player lobby or a race. */
let duel: Duel | null = null;
let away = false; // the leave-race card is open, so the autopilot flies
const racing = () => !!duel?.state.racing;
const fighting = () => !!duel?.fight;
const FINISH = FIRST + RACE.gates * GAP;
// Races are even: every jet flies with the Kestrel's numbers.
const stats = () => (racing() ? JETS[1] : JETS[save.jet]);

function place(s: number, h: number) {
  pos.set(pathX(s), surfaceAt(pathX(s), -s) + h, -s);
  Object.assign(f, { yaw: pathYaw(s), pitch: 0, roll: 0, ix: 0, iy: 0, v: stats().cruise, heat: 0, kick: 0, sonic: false });
  view.yaw = f.yaw; view.pitch = 0;
  trails.forEach((t) => t.clear());
  jet.visible = true;
}

/** Steers towards a point, by the shortest turn. */
function steer(tx: number, ty: number, tz: number, climb: number) {
  let want = Math.atan2(-(tx - pos.x), -(tz - pos.z)) - f.yaw;
  want = Math.atan2(Math.sin(want), Math.cos(want));
  return { x: clamp(-want * 4, -1, 1), y: clamp((Math.atan2(ty - pos.y, Math.max(60, Math.hypot(tx - pos.x, tz - pos.z))) * 1.6) / climb, -1, 1) };
}
/** The autopilot in a dogfight: chase the rival, stay clear of the ground and the city. */
function hunter() {
  const r = duel!.flying ? duel!.model.position : null, x = pos.x + fwd.x * 400, z = pos.z + fwd.z * 400;
  const floor = Math.max(surfaceAt(x, z) + 60, Math.hypot(x, z) < 900 ? 260 : 0);
  const a = steer(r?.x ?? 0, Math.max(floor, r?.y ?? 240), r?.z ?? 0, FIGHT_CLIMB);
  return pos.y < floor ? { x: a.x, y: 1 } : a;
}
const FIGHT_CLIMB = 1;

/** Flies towards the next gate. Runs the title screen, and can test the course. */
function autopilot() {
  const t = course.target;
  if (fighting()) return hunter();
  const s = -pos.z, ahead = s + 190;
  let tx = pathX(ahead), tz = -ahead, ty = 26;
  if (t && t.s - s < 330) {
    const c = Math.cos(t.yaw), n = Math.sin(t.yaw), back = clamp((t.s - s) / 330) * 60;
    tx = t.cx + t.gx * c + back * n; tz = -t.s - t.gx * n + back * c; ty = t.gy;
  }
  // Steer round the first river stack that stands on the line to the target.
  let nearest = Math.min(330, -tz - s);
  const gx = tx, gz = -tz - s;
  for (const p of course.stops) for (const k of p.stacks) {
    const d = -k.z - s;
    if (d < -5 || d > nearest) continue;
    const line = pos.x + (gx - pos.x) * clamp(d / Math.max(1, gz)), room = k.r + 17;
    if (Math.abs(line - k.x) < room) { nearest = d; tx = k.x + (line >= k.x ? room : -room); tz = k.z - 10; }
  }
  let want = Math.atan2(-(tx - pos.x), -(tz - pos.z)) - f.yaw;
  want = Math.atan2(Math.sin(want), Math.cos(want));
  const dist = Math.max(60, Math.hypot(tx - pos.x, tz - pos.z));
  return { x: clamp(-want * 4, -1, 1), y: clamp(Math.atan2(ty - pos.y, dist) * 2.2 / TUNE.climb, -1, 1) };
}

// ---- Flight model ----
function fly(dt: number, x: number, y: number, burn: boolean, brake: boolean) {
  const J = stats();
  f.ix += (x - f.ix) * (1 - Math.exp(-dt * 8));
  f.iy += (y - f.iy) * (1 - Math.exp(-dt * 8));

  f.roll += (-f.ix * TUNE.bank - f.roll) * (1 - Math.exp(-dt * 6.5 * J.turn));
  const fast = clamp((f.v - 170) / 280);
  const turn = J.turn * (1 - 0.34 * fast) * (brake ? 1.35 : 1);
  const yawRate = (Math.sin(f.roll) / Math.sin(TUNE.bank)) * turn;
  f.yaw += yawRate * dt;

  // The stick sets a climb angle; letting go levels the jet.
  let want = f.iy * (fighting() ? FIGHT_CLIMB : TUNE.climb);
  if (pos.y > (fighting() ? 900 : 620)) want = Math.min(want, -0.15);
  // Ground effect: a soft cushion that makes very low flying possible, not free.
  if (f.agl < 13 && want < 0) want *= clamp((f.agl - 3) / 10);
  const before = f.pitch;
  f.pitch += (want - f.pitch) * (1 - Math.exp(-dt * 4.6 * J.turn));
  const pitchRate = (f.pitch - before) / dt;

  const burning = burn && f.fuel > 0 && !brake;
  f.heat += ((burning ? 1 : 0) - f.heat) * (1 - Math.exp(-dt * 7));
  f.fuel = clamp(f.fuel + (burning ? -dt / J.burner : dt * (0.05 + 0.03 * run.mult)));
  f.kick *= Math.exp(-dt * 0.8);
  const goal = (brake ? J.cruise * 0.66 : burning ? J.top : J.cruise) + f.kick;
  f.v += (goal - f.v) * (1 - Math.exp(-dt * (brake ? 1.5 : burning ? 0.62 : 0.5)));
  f.v += (-Math.sin(f.pitch) * 24 - Math.abs(yawRate) * 9) * dt;
  f.g = 1 + (Math.hypot(yawRate, pitchRate) * f.v) / 30;

  fwd.set(-Math.sin(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), -Math.cos(f.yaw) * Math.cos(f.pitch));
  vel.copy(fwd).multiplyScalar(f.v);
  pos.addScaledVector(vel, dt);
  f.agl = pos.y - surfaceAt(pos.x, pos.z);

  if (!f.sonic && f.v > TUNE.mach1) {
    f.sonic = true;
    if (mode === 'play') { cone.fire(); sound.boom(); view.shake = 1; run.score += 300 * run.mult; say('Mach 1', 300 * run.mult); }
  } else if (f.sonic && f.v < TUNE.mach1 - 15) f.sonic = false;
}

const tip = new THREE.Vector3();
function crashed(): boolean {
  if (run.safe > 0) return false;
  if (f.agl < 1.3) { run.how = groundAt(pos.x, pos.z) < 0 ? 'You hit the river' : 'You hit the ground'; return true; }
  right.set(Math.cos(f.yaw) * Math.cos(f.roll), Math.sin(f.roll), -Math.sin(f.yaw) * Math.cos(f.roll));
  for (const m of [-1, 1]) {
    tip.copy(pos).addScaledVector(right, m * stats().span * 0.8);
    if (tip.y < groundAt(tip.x, tip.z)) { run.how = 'You clipped the canyon wall'; return true; }
  }
  if (hitsBuilding(pos, 1.5)) { run.how = 'You hit a building'; return true; }
  if (course.hits(pos, 1.6)) { run.how = 'You hit an obstacle'; return true; }
  return false;
}

function gates(scoring: boolean) {
  const t = course.target;
  if (!t) return;
  const [x, z] = Course.local(t, pos);
  if (z > 0) return;
  course.next++;
  const hit = Math.hypot(x - t.gx, pos.y - t.gy) < t.r + 1.5;
  if (hit) t.done = true;
  if (!scoring) return;
  if (hit) {
    run.gates++; run.streak++;
    run.time = Math.min(TUNE.maxTime, run.time + lerp(TUNE.gateTime[0], TUNE.gateTime[1], clamp(run.gates / 40)));
    f.fuel = clamp(f.fuel + 0.16); f.kick = Math.min(70, f.kick + 42);
    const pts = 250 * run.mult;
    run.score += pts; sound.gate(run.streak); view.shake = Math.max(view.shake, 0.25);
    if (racing() && run.gates % RACE.gatesPerRocket === 0 && duel!.ammo < RACE.maxAmmo) { duel!.ammo++; say('Rocket loaded', 0); } else say(run.streak > 2 ? `${run.streak} gates in a row` : 'Gate', pts);
  } else { run.streak = 0; sound.miss(); if (racing()) f.kick = -60; say('Missed the gate', 0); }
  if (t.kind !== 'open' && pos.y < t.top) {
    const pts = 400 * run.mult;
    run.score += pts; sound.whoosh();
    if (!hit) say(LABEL[t.kind], pts); else setTimeout(() => mode === 'play' && say(LABEL[t.kind], pts), 550);
  }
}

function scoring(dt: number) {
  const was = run.mult;
  if (f.agl < TUNE.low) run.low += dt;
  else if (f.agl > TUNE.reset) run.low = 0;
  else run.low = Math.max(0, run.low - dt * 0.7);
  run.low = Math.min(run.low, TUNE.steps[3] + 1.5);
  run.mult = run.low >= TUNE.steps[3] ? 8 : run.low >= TUNE.steps[2] ? 4 : run.low >= TUNE.steps[1] ? 2 : 1;
  if (run.mult > was) { sound.level(run.mult); pop('mult'); }
  if (racing()) return;
  run.score += f.v * dt * 0.1 * run.mult;
  run.top = Math.max(run.top, f.v);
  run.time -= dt;
  const n = Math.ceil(run.time);
  if (n <= 5 && n !== run.lastTick) { run.lastTick = n; if (n > 0) sound.tick(); } else if (n > 5) run.lastTick = 0;
  if (run.time <= 0) { run.how = 'Out of time'; finish(); }
}

const ORANGE = new THREE.Color('#ff8a2a'), SMOKE = new THREE.Color('#4a3a33'), FOAM = new THREE.Color('#e9f6f2'), DUST = new THREE.Color('#d9b48a');
const tmp = new THREE.Vector3(), zero = new THREE.Vector3();
function explode() {
  sound.crash(); view.shake = 1.6;
  if (fighting()) { duel!.state.dead++; duel!.state.hp = 0; duel!.state.gun = false; }
  for (let i = 0; i < 70; i++) sparks.emit(pos, zero, 42, ORANGE, 5 + Math.random() * 7, 0.5 + Math.random() * 0.6, 5);
  for (let i = 0; i < 60; i++) sparks.emit(pos, tmp.set(0, 20, 0), 22, SMOKE, 7 + Math.random() * 8, 1.2 + Math.random() * 1.4, 9);
  jet.visible = false;
  mode = 'dead'; run.deadFor = 0;
  if (!racing()) portal.stop();
}

function wake(dt: number) {
  const g = groundAt(pos.x, pos.z), water = g < 0;
  if (jet.visible && f.agl < 17 && Math.random() < dt * 110) {
    const k = 1 - f.agl / 17;
    for (const m of [-1, 1]) {
      tmp.copy(pos).addScaledVector(fwd, -9); tmp.y = Math.max(0, g) + 0.4;
      tmp.x += Math.cos(f.yaw) * m * 2.5; tmp.z -= Math.sin(f.yaw) * m * 2.5;
      sparks.emit(tmp, tip.set(fwd.x * f.v * 0.25, 7 + k * 12, fwd.z * f.v * 0.25), 5, water ? FOAM : DUST, 1 + k * 2.2, 0.55 + k * 0.5, 7);
    }
  }
  right.set(Math.cos(f.yaw) * Math.cos(f.roll), Math.sin(f.roll), -Math.sin(f.yaw) * Math.cos(f.roll));
  const s = jet.visible ? smooth(3.2, 7.5, f.g) * 0.75 : 0;
  trails.forEach((t, i) => t.update(tmp.copy(pos).addScaledVector(right, (i ? 1 : -1) * stats().span).addScaledVector(fwd, -3), right, s, dt));
}

// ---- Camera ----
const eye = new THREE.Vector3(), look = new THREE.Vector3();
const idle = () => mode === 'menu' || mode === 'lobby';
function film(dt: number) {
  const tall = camera.aspect < 1;
  if (idle()) {
    const a = f.yaw + Math.PI + 0.62 + Math.sin(clock * 0.22) * 0.22, d = tall ? 28 : 25;
    eye.set(pos.x + Math.sin(a) * d, pos.y + 3.4, pos.z + Math.cos(a) * d);
    eye.y = Math.max(eye.y, surfaceAt(eye.x, eye.z) + 2);
    camera.position.copy(eye);
    camera.up.set(0, 1, 0);
    // Aim off-centre so the panel never covers the jet.
    look.copy(pos);
    camera.lookAt(look);
    if (tall) camera.rotateX(-0.2); else camera.rotateY(Math.atan(Math.tan(0.454) * camera.aspect * 0.36));
    view.fov = 52;
  } else {
    let dy = f.yaw - view.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    view.yaw += dy * (1 - Math.exp(-dt * 5.5));
    view.pitch += (f.pitch * 0.75 - view.pitch) * (1 - Math.exp(-dt * 5));
    const d = (tall ? 24 : 18) - f.heat * 1.5;
    eye.set(pos.x + Math.sin(view.yaw) * Math.cos(view.pitch) * d, pos.y + 4.6 - Math.sin(view.pitch) * d, pos.z + Math.cos(view.yaw) * Math.cos(view.pitch) * d);
    eye.y = Math.max(eye.y, surfaceAt(eye.x, eye.z) + 1.6);
    if (mode === 'dead') eye.y += run.deadFor * 5;
    camera.position.copy(eye);
    camera.up.set(0, 1, 0);
    camera.lookAt(look.set(pos.x - Math.sin(view.yaw) * 60, pos.y + Math.sin(view.pitch) * 60 + (tall ? 1 : -4), pos.z - Math.cos(view.yaw) * 60));
    camera.rotateZ(f.roll * 0.3);
    const near = smooth(20, 4, f.agl) * 0.05 + f.heat * 0.035 + smooth(300, 400, f.v) * 0.04;
    view.shake *= Math.exp(-dt * 3.2);
    if (!calm && mode !== 'over') {
      const k = near + view.shake;
      camera.position.x += Math.sin(clock * 61) * k * 0.9;
      camera.position.y += Math.sin(clock * 73 + 1) * k * 0.9;
      camera.rotateZ(Math.sin(clock * 47) * k * 0.012);
    }
    const wide = calm ? 62 : 60 + clamp((f.v - 150) / 260) * 20 + f.heat * 7;
    view.fov += (wide - view.fov) * (1 - Math.exp(-dt * 4));
  }
  const fov = view.fov + (tall ? 14 : 0);
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
}

// ---- HUD ----
const seen: Record<string, string> = {};
const put = (id: string, v: string) => { if (seen[id] !== v) { seen[id] = v; $(id).textContent = v; } };
const bar = (id: string, v: number) => { const k = v.toFixed(3); if (seen[id] !== k) { seen[id] = k; $(id).style.transform = `scale${id === 'altbar' ? 'Y' : 'X'}(${k})`; } };
function pop(id: string) { const e = $(id); e.classList.remove('pop'); void e.offsetWidth; e.classList.add('pop'); }
function say(text: string, pts: number) { put('saytext', text); put('saypts', pts && !racing() ? '+' + fmt(pts) : ''); pop('say'); }

/** The gun sight: where the nose points, half a kilometre out. */
function sightHud(d: Duel) {
  spot.copy(pos).addScaledVector(fwd, 500).project(camera);
  const e = $('sight');
  e.style.transform = `translate(${((spot.x + 1) / 2) * innerWidth}px, ${((1 - spot.y) / 2) * innerHeight}px)`;
  e.classList.toggle('hot', d.onTarget);
  bar('rhp', d.rival!.s.racing ? d.rival!.s.hp / 100 : 1);
}

const spot = new THREE.Vector3();
function rivalHud(d: Duel | null) {
  const e = $('rival'), b = $('fire');
  e.hidden = !d?.flying; b.hidden = !d; $('tail').hidden = true;
  if (!d) return;
  const lock = d.ammo > 0 && d.lined(pos, fwd, f.v);
  const aimAt = $('lead');
  aimAt.hidden = !d.ammo || !d.lead(pos, f.v, spot) || (spot.project(camera), spot.z > 1 || Math.abs(spot.x) > 0.96 || Math.abs(spot.y) > 0.9);
  if (!aimAt.hidden) { aimAt.style.transform = `translate(${((spot.x + 1) / 2) * innerWidth}px, ${((1 - spot.y) / 2) * innerHeight}px)`; aimAt.classList.toggle('on', lock); }
  sightHud(d);
  b.classList.toggle('lock', lock);
  put('fire', d.ammo ? `Rocket ×${d.ammo}` : 'No rockets');
  $('warn').hidden = !d.threat(pos, vel);
  if (!d.flying) return;
  spot.copy(d.model.position); spot.y += 7; spot.project(camera);
  const behind = spot.z > 1;
  const tail = behind ? mirror.find(d.model.position) : null;
  if (tail) {
    $('tail').hidden = false;
    $('tail').style.left = tail[0] * 100 + '%';
    $('tail').style.top = clamp(tail[1], 0.3, 1) * 100 + '%';
  }
  const edge = Math.max(0.3, 1 - 190 / innerWidth);
  const x = behind ? (spot.x > 0 ? -edge : edge) : clamp(spot.x, -edge, edge), y = behind ? -0.3 : clamp(spot.y, -0.45, 0.65);
  e.classList.toggle('tailing', !!tail);
  e.style.transform = tail ? `translate(${$('mirror').offsetLeft}px, ${$('mirror').offsetTop + $('mirror').offsetHeight}px)`
    : `translate(${((x + 1) / 2) * innerWidth}px, ${((1 - y) / 2) * innerHeight}px)`;
  const gap = Math.round(d.rivalAt + pos.z);
  if (d.fight) put('rivaldist', `Rival ${fmt(d.model.position.distanceTo(pos))} m`);
  else put('rivaldist', `Rival ${fmt(Math.abs(gap))} m ${gap > 0 ? 'ahead' : 'behind'}`);
}

const mark = new THREE.Vector3();
function hud() {
  const d = racing() ? duel! : null, war = fighting();
  if (d && war) {
    const left = Math.max(0, Math.ceil(FIGHT.limit - Math.max(0, d.clock)));
    put('score', `${d.rival!.s.racing ? d.rival!.s.dead : 0} – ${d.state.dead}`);
    put('time', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
    put('timeunit', `first to ${FIGHT.kills}`);
    bar('hp', d.state.hp / 100);
    $('hp').classList.toggle('hot', d.state.hp < 35);
  } else {
  put('score', d ? (-pos.z >= d.rivalAt ? '1st' : '2nd') : fmt(run.score));
  put('time', d ? (Math.max(0, FINISH + pos.z) / 1000).toFixed(1) : Math.max(0, run.time).toFixed(1));
  put('timeunit', d ? 'km to go' : 'seconds');
  }
  rivalHud(d);
  put('mult', '×' + run.mult);
  const i = [1, 2, 4, 8].indexOf(run.mult), a = TUNE.steps[i], b = TUNE.steps[i + 1] ?? TUNE.steps[3];
  bar('multbar', i === 3 ? 1 : clamp((run.low - a) / (b - a)));
  $('time').classList.toggle('hot', !d && run.time < 5);
  put('speed', fmt(f.v * 3.6));
  put('mach', 'Mach ' + (f.v / TUNE.mach1).toFixed(2));
  put('alt', fmt(Math.max(0, f.agl)));
  bar('altbar', clamp(f.agl / (war ? 400 : 90)));
  $('altitude').classList.toggle('low', f.agl < TUNE.low);
  bar('fuel', f.fuel);

  const t = course.target;
  const e = $('mark');
  if (!t) { e.hidden = true; return; }
  e.hidden = false;
  t.ring.getWorldPosition(mark);
  const dist = mark.distanceTo(pos);
  mark.project(camera);
  const behind = mark.z > 1;
  let x = behind ? -mark.x : mark.x, y = behind ? -1 : mark.y;
  if (behind) x = Math.sign(x || 1);
  const off = behind || Math.abs(x) > 0.86 || Math.abs(y) > 0.7;
  x = clamp(x, -0.86, 0.86); y = clamp(y, -0.5, 0.7);
  e.classList.toggle('off', off);
  e.style.transform = `translate(${((x + 1) / 2) * innerWidth}px, ${((1 - y) / 2) * innerHeight}px)`;
  put('markdist', fmt(dist) + ' m');
}

// ---- Screens ----
function show(m: Mode) {
  mode = m;
  document.body.dataset.mode = m;
  input.clear();
}

function hangar() {
  const J = stats(), own = save.owned.includes(save.jet);
  put('jetname', J.name); put('jetrole', J.role);
  put('bank', fmt(save.bank)); put('best', fmt(save.best));
  const rows: [string, number, number][] = [['sSpeed', J.top, 440], ['sTurn', J.turn, 1.35], ['sBurn', J.burner, 9]];
  rows.forEach(([id, v, m]) => bar(id, v / m));
  const go = $<HTMLButtonElement>('fly');
  go.disabled = !own && save.bank < J.cost;
  put('fly', own ? 'Fly' : save.bank >= J.cost ? `Unlock for ${fmt(J.cost)}` : `Needs ${fmt(J.cost)} points`);
  $('paints').innerHTML = LIVERIES.map((l, i) =>
    `<button type="button" data-i="${i}" aria-label="${l.name}" aria-pressed="${save.paint[save.jet] === i}" style="--a:${l.body};--b:${l.trim}"></button>`).join('');
  jet.fit(save.jet, save.paint[save.jet]);
}

function menu() {
  leave();
  course.reset(7);
  place(500, 30);
  run.mult = 1; run.safe = 0; f.fuel = 1;
  show('menu');
  hangar();
}

async function begin() {
  sound.start();
  if (!save.owned.includes(save.jet)) {
    if (save.bank < stats().cost) return;
    save.bank -= stats().cost; save.owned.push(save.jet); store(); sound.gate(7); hangar();
    return;
  }
  store();
  course.reset(1 + Math.floor(Math.random() * 1e6));
  Object.assign(run, { score: 0, mult: 1, low: 0, time: TUNE.startTime, gates: 0, streak: 0, safe: 2, revived: false, doubled: false, start: 0, lastTick: 0, top: 0 });
  f.fuel = 1;
  place(0, 34);
  run.start = 0;
  fill();
  show('play');
  say('Stay under 30 m to build your multiplier', 0);
  portal.start();
}

function cashIn() {
  save.best = Math.max(save.best, Math.floor(run.score));
  save.bank += Math.floor(run.score);
  store();
}

function finish() {
  if (mode === 'play') portal.stop();
  const record = run.score > save.best && run.score > 0;
  cashIn();
  put('how', run.how);
  put('final', fmt(run.score));
  put('record', record ? 'New best score' : `Best ${fmt(save.best)}`);
  put('ogates', String(run.gates));
  put('odist', ((-pos.z - run.start) / 1000).toFixed(1) + ' km');
  put('otop', 'Mach ' + (run.top / TUNE.mach1).toFixed(2));
  const next = JETS.find((_, i) => !save.owned.includes(i));
  $('goal').hidden = !next;
  if (next) { bar('goalbar', clamp(save.bank / next.cost)); put('goaltext', save.bank >= next.cost ? `${next.name} is ready to unlock` : `${fmt(next.cost - save.bank)} points to unlock the ${next.name}`); }
  $('revive').hidden = run.revived;
  put('revive', portal.hasAds ? 'Watch an ad to keep flying' : 'Keep flying (once per run)');
  $('double').hidden = !portal.hasAds || run.doubled;
  show('over');
}

async function revive() {
  sound.flight(false, 0, 0, 0);
  if (!(await portal.rewarded())) return;
  save.bank -= Math.floor(run.score); // it is banked again when the run really ends
  run.revived = true; run.safe = 3; run.time = Math.max(run.time, 12); run.low = 0;
  respawn();
  show('play');
  portal.start();
}

/** Back in the air, level, in the clear water just after the last gate. */
function respawn() {
  const passed = Math.max(0, Math.floor((-pos.z - FIRST) / GAP));
  place(-pos.z < FIRST ? Math.max(0, -pos.z - 250) : FIRST + passed * GAP + 110, 36);
  while (course.target && course.target.s < -pos.z) course.next++;
}

/** Back into a dogfight on the far side from the rival, with fresh armour. */
function rejoin() {
  const r = duel!.model.position;
  face(Math.atan2(-r.x, -r.z) + (Math.random() - 0.5));
  duel!.state.hp = 100; f.fuel = 1; f.agl = 160;
  jet.visible = true;
}

// ---- Two players ----
function lobby(title: string) {
  world.setTheme('canyon');
  course.reset(7); place(500, 30); run.mult = 1; run.safe = 0; f.fuel = 1;
  fill();
  away = false;
  document.body.classList.remove('duel', 'war');
  put('ltitle', title);
  show('lobby');
  waiting();
}
function waiting() {
  const d = duel;
  if (!d) return;
  const on = !!d.link?.up(), r = on ? d.rival : null;
  put('lyou', !on ? 'Connecting…' : d.state.ready ? 'Ready' : 'Here');
  put('lrival', r ? (r.s.ready ? 'Ready' : r.s.racing ? 'Still playing' : 'Here') : 'Not here yet');
  const war = d.choice === 1;
  $('mrace').setAttribute('aria-pressed', String(!war)); $('mwar').setAttribute('aria-pressed', String(war));
  $<HTMLButtonElement>('mrace').disabled = $<HTMLButtonElement>('mwar').disabled = !!r && !d.host;
  put('mwho', r && !d.host ? 'Your rival chooses the mode' : '');
  put('ltally', d.wins[0] + d.wins[1] ? `You ${d.wins[0]}, rival ${d.wins[1]}` : '');
  $<HTMLButtonElement>('ready').disabled = !r || d.state.ready;
  put('ready', d.state.ready ? 'Waiting for your rival' : r ? 'Ready' : 'Waiting for a second player');
  const alone = linkKind === 'online' && !r;
  $('invite').hidden = $('joinrow').hidden = !alone; $('codeline').hidden = linkKind !== 'online';
  put('code', raceCode());
  put('lhelp', d.crowded ? 'Two players are already here. You are next if one leaves.'
    : r && war ? `First to ${FIGHT.kills} kills over open country. Put your rival in the sight and the cannon fires by itself. Rockets fly straight: put the circle on the yellow cross, then fire. Turn hard to dodge one. Crashing gives your rival a point.`
    : r ? `First through the white ring wins. Hit gates for speed. Rockets fly straight: put the circle on the yellow cross, then fire. Turn hard to dodge one.`
    : linkKind === 'online' ? 'Send your friend the link, or have them open this site and enter your race code.'
    : linkKind === 'lan' ? 'On the other phone, join the same Wi-Fi, open this same address and tap Play a friend.'
    : 'Invite your friend from the Share menu of this page. They open it signed in to Claude and tap Play a friend.');
}
async function duelStart() {
  sound.start();
  const own = save.owned.includes(save.jet) ? save.jet : 0;
  save.jet = own; hangar();
  if (linkKind === 'online') raceLink();
  const d = duel = new Duel(scene, sparks, {
    start(seed, host, kind) {
      sound.start();
      world.setTheme(kind ? 'land' : 'canyon');
      course.reset(seed, kind ? -1 : RACE.gates);
      Object.assign(run, { score: 0, mult: 1, low: 0, time: 1e6, gates: 0, streak: 0, safe: 0, revived: false, start: 0, top: 0 });
      // A rolling start: both cross zero at cruise speed as the count ends.
      place(-JETS[1].cruise * RACE.countdown, 34);
      pos.x += host ? -15 : 15;
      if (kind) face(host ? 0 : Math.PI);
      f.fuel = 1; lastCount = 9; rivalFin = 0; kills = 0;
      fill();
      document.body.classList.add('duel');
      document.body.classList.toggle('war', !!kind);
      show('play');
      mirror.measure(ratio);
    },
    incoming() { alarm = 0; },
    damaged(points) { if (wound(points)) return; if (clock - lastPing > 0.12) { lastPing = clock; sound.thud(); } view.shake = Math.max(view.shake, 0.3); },
    struck() {
      if (fighting()) { if (!wound(FIGHT.rocket)) { sound.crash(); view.shake = 1.3; say('You were hit', 0); } return; }
      sound.crash(); view.shake = 1.3; f.v *= 0.45; f.kick = -90; f.fuel = 0; run.low = 0; say('You were hit', 0); },
    dodged() { sound.whoosh(); f.kick = 30; say('Rocket dodged', 0); },
    landed(hit) { if (hit) sound.boom(); say(hit ? 'Direct hit' : 'Just missed', 0); },
    solid: (p) => p.y < surfaceAt(p.x, p.z) || hitsBuilding(p, 0) || course.hits(p, 0),
    rivalGone() { d.end(); lobby('Your rival left'); },
  }, [own, save.paint[own]]);
  lobby('Play a friend');
  try { await d.open(); if (duel !== d) d.close(); else waiting(); }
  catch (e) {
    if (duel !== d) return;
    $('joinrow').hidden = linkKind !== 'online';
    put('lyou', 'Not connected');
    $('invite').hidden = true;
    put('lhelp', (e as Error).message === 'full' ? 'That race is full. Enter another code.' : linkKind === 'online' ? 'The race server is not answering. Wait a minute, then go back to the hangar and try again.'
      : linkKind === 'lan' ? 'The game on the computer is not answering. Check that it is still running.'
      : 'This view cannot connect players. Open the page in Claude while signed in, as its owner or an invited guest.');
  }
}
function leave() { duel?.close(); duel = null; away = false; document.body.classList.remove('duel', 'war'); }

/** Put the jet on the edge of the fight, flying inwards. angle 0 is the south side. */
function face(angle: number) {
  const x = Math.sin(angle) * FIGHT.start, z = Math.cos(angle) * FIGHT.start;
  pos.set(x, Math.max(240, surfaceAt(x, z) + 160), z);
  Object.assign(f, { yaw: angle, pitch: 0, roll: 0, ix: 0, iy: 0, v: stats().cruise, heat: 0, kick: 0, sonic: false });
  view.yaw = angle; view.pitch = 0;
  trails.forEach((t) => t.clear());
}
/** Take damage. True if that was the end of this jet. */
function wound(points: number): boolean {
  const s = duel!.state;
  if (mode !== 'play' || run.safe > 0 || s.fin) return false;
  s.hp = Math.max(0, s.hp - points); lastHurt = clock;
  const e = $('hurt'); e.style.opacity = '1'; requestAnimationFrame(() => { e.style.opacity = '0'; });
  if (s.hp > 0) return false;
  explode(); say('Shot down', 0);
  return true;
}
function war(dt: number) {
  const d = duel!, s = d.state, r = d.rival!.s, live = r.racing;
  if (d.cannon(dt, pos, fwd, f.v, mode === 'play' && run.safe <= 0 && !s.fin)) sound.gun();
  if (d.onTarget && clock - lastPing > 0.16) { lastPing = clock; sound.ping(); }
  if (live && r.dead > kills) { kills = r.dead; if (!s.fin) { say('Rival down', 0); sound.level(4); } }
  const over = Math.max(s.dead, live ? r.dead : 0) >= FIGHT.kills || d.clock > FIGHT.limit || (live && r.fin > 0);
  if (!s.fin && over) { s.fin = Math.max(0.01, d.clock); rivalFin = d.clock; }
  // Wait a moment, so that both sides count the same last shot.
  if (s.fin && d.clock - rivalFin > 2) {
    const mine = kills, theirs = s.dead;
    if (mine !== theirs) d.wins[mine > theirs ? 0 : 1]++;
    d.end(); lobby(`${mine > theirs ? 'You win' : mine < theirs ? 'Your rival wins' : 'A draw'}, ${mine} – ${theirs}`);
  }
}
let kills = 0, lastPing = 0, lastHurt = 0, edgeSaid = 0;
let lastCount = 9, alarm = 0, rivalFin = 0;
function race(dt: number) {
  const d = duel!;
  const n = Math.ceil(-d.clock);
  if (n !== lastCount && n >= 0 && n <= 3) { lastCount = n; if (n) { say(String(n), 0); sound.tick(); } else { say('Go!', 0); sound.gate(7); } }
  if (d.threat(pos, vel) && (alarm -= dt) <= 0) { alarm = 0.28; sound.alarm(); }
  if (d.fight) { war(dt); return; }
  const s = d.state, r = d.rival!.s;
  if (!s.fin && mode === 'play' && -pos.z >= FINISH) { s.fin = Math.max(0.01, d.clock); sound.gate(12); say(r.fin ? 'Finished' : 'First across the line', 0); rivalFin = d.clock; }
  if (!s.fin && r.fin && r.racing && !rivalFin) { rivalFin = d.clock; say('Your rival finished', 0); }
  // A moment's grace, so that two finishes crossing on the wire are compared.
  if (rivalFin && d.clock - rivalFin > (s.fin ? 1.5 : 5)) {
    const won = s.fin > 0 && (!r.fin || s.fin <= r.fin);
    const tie = s.fin > 0 && r.fin > 0 && Math.abs(s.fin - r.fin) < 0.005;
    if (!tie) d.wins[won ? 0 : 1]++;
    const gap = s.fin && r.fin ? ` by ${Math.abs(s.fin - r.fin).toFixed(2)} s` : '';
    d.end(); lobby(tie ? 'Dead heat' : (won ? 'You win' : 'Your rival wins') + gap);
  }
}
function shoot() {
  if (!racing() || mode !== 'play' || !duel!.ammo) return;
  if (run.safe <= 0 && duel!.fire(pos, fwd, f.v)) sound.launch();
}

function pause() {
  if (racing()) { away = true; document.body.dataset.mode = 'pause'; input.clear(); return; }
  if (mode === 'play') { show('pause'); portal.stop(); } }
function resume() {
  if (away) { away = false; if (mode === 'play') document.body.dataset.mode = 'play'; return; }
  if (mode === 'pause') { show('play'); portal.start(); } }

const input = new Input($('view'), $('stick'), $('burn'), $('brake'), (code) => {
  if (code === 'KeyP' || code === 'Escape') { if (mode === 'play' && !away) pause(); else resume(); }
  if (code === 'KeyF' || code === 'Enter') shoot();
  if (code === 'KeyM') mute();
  if (code === 'KeyR' && (mode === 'over' || mode === 'pause')) { if (mode === 'pause') cashIn(); void again(); }
  if (mode === 'menu' && code === 'ArrowLeft') swap(-1);
  if (mode === 'menu' && code === 'ArrowRight') swap(1);
});
if (input.touch) document.body.classList.add('touch');
addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') document.body.classList.add('touch'); });

function swap(d: number) { save.jet = (save.jet + d + JETS.length) % JETS.length; hangar(); }
function mute() { save.mute = !save.mute; sound.setMuted(save.mute); store(); options(); }
function options() {
  for (const e of document.querySelectorAll('.mute')) { e.textContent = save.mute ? 'Sound off' : 'Sound on'; e.setAttribute('aria-pressed', String(!save.mute)); }
  for (const e of document.querySelectorAll('.invert')) { e.textContent = save.invert ? 'Up dives' : 'Up climbs'; e.setAttribute('aria-pressed', String(save.invert)); }
}
async function again() { const over = mode === 'over'; if (over) await portal.midgame(); await begin(); }

const on = (id: string, fn: () => void) => $(id).addEventListener('click', () => { ($(id) as HTMLElement).blur(); fn(); });
on('prev', () => swap(-1)); on('next', () => swap(1));
on('fly', () => void begin()); on('again', () => void again()); on('restart', () => { cashIn(); void begin(); });
on('revive', () => void revive()); on('pause', pause); on('resume', resume);
on('hangar', menu); on('quit', () => { if (!racing()) cashIn(); menu(); });
on('friend', () => void duelStart()); on('lleave', menu);
/** Move to another race, from a typed code or a link opened in this same tab. */
function switchRace() { if (racing()) return; leave(); void duelStart(); }
$('joinrow').addEventListener('submit', (e) => {
  e.preventDefault();
  const box = $<HTMLInputElement>('joincode'), code = box.value.trim().toLowerCase();
  if (!/^[a-z0-9]{5,12}$/.test(code)) { box.focus(); return; }
  box.value = ''; box.blur();
  setRaceCode(code); switchRace();
});
if (linkKind === 'online') addEventListener('hashchange', () => { if (raceCode()) switchRace(); });
on('mrace', () => { duel?.choose(0); waiting(); }); on('mwar', () => { duel?.choose(1); waiting(); });
on('invite', async () => {
  const url = raceLink();
  if (navigator.share) { try { await navigator.share({ title: 'Low Pass', text: 'Race me in Low Pass', url }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); $('invite').textContent = 'Link copied'; setTimeout(() => { $('invite').textContent = 'Send race link'; }, 1800); }
  catch { $('invite').textContent = url; }
});
on('ready', () => { sound.start(); duel?.ready(); waiting(); });
$('fire').addEventListener('pointerdown', (e) => { e.preventDefault(); shoot(); });
$('friend').hidden = !linkKind;
on('double', async () => { if (run.doubled) return; if (await portal.rewarded()) { run.doubled = true; $('revive').hidden = true; save.bank += Math.floor(run.score); store(); $('double').hidden = true; put('record', 'Points doubled'); } });
$('paints').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b) { save.paint[save.jet] = Number(b.dataset.i); store(); hangar(); } });
document.querySelectorAll('.mute').forEach((e) => e.addEventListener('click', mute));
document.querySelectorAll('.invert').forEach((e) => e.addEventListener('click', () => { save.invert = !save.invert; store(); options(); }));
addEventListener('blur', () => { if (!racing()) pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (!racing()) pause(); sound.flight(false, 0, 0, 0); } });

// ---- Loop ----
/** Build everything close by at once; the rest streams in over the next frames. */
function fill() { world.update(pos, f.yaw, 0, 45); course.update(-pos.z, clock); }

function step(dt: number) {
  if (idle()) {
    const a = autopilot();
    fly(dt, a.x, a.y, false, false);
    pos.y = Math.max(pos.y, surfaceAt(pos.x, pos.z) + 9);
    gates(false);
    f.fuel = 1;
  } else if (mode === 'play') {
    input.read(save.invert);
    const count = racing() && duel!.clock < 0, done = racing() && duel!.state.fin > 0;
    let bot: { x: number; y: number } = count ? { x: 0, y: 0 } : debug.auto || away || done ? autopilot() : input;
    const burn = !count && !away && !done && (debug.auto ? debug.burn : input.burn);
    if (done) run.safe = 1;
    const h = fighting() ? duel!.state : null, out = Math.hypot(pos.x, pos.z);
    if (h && h.hp < 100 && clock - lastHurt > 7) h.hp = Math.min(100, h.hp + dt * 4);
    if (h && out > ARENA && pos.x * fwd.x + pos.z * fwd.z > -0.5 * out) { // turned back at the edge of the fight
      const back = steer(0, 0, 0, 1);
      bot = { x: back.x, y: bot.y };
      if (clock - edgeSaid > 4) { edgeSaid = clock; say('Turning back to the fight', 0); }
    }
    run.safe = Math.max(0, run.safe - dt);
    // Small steps, so that a fast jet can never skip through a thin bridge.
    const n = Math.ceil((f.v * dt) / 2.5);
    for (let i = 0; i < n && mode === 'play'; i++) {
      fly(dt / n, bot.x, bot.y, burn, !count && input.brake);
      if (run.safe > 0) { pos.y = Math.max(pos.y, surfaceAt(pos.x, pos.z) + 4); }
      if (crashed()) { explode(); return; }
      gates(true);
    }
    if (!fighting()) scoring(dt);
  } else if (mode === 'dead') {
    run.deadFor += dt;
    if (run.deadFor > 1.5) {
      if (racing()) { if (fighting()) rejoin(); else respawn(); run.safe = 2.5; run.low = 0; mode = 'play'; } else finish();
    }
  }
}

let last = 0, slow = 0;
function draw(dt: number) {
  clock += dt;
  if (mode !== 'pause') {
    step(dt);
    if (idle() || mode === 'play') wake(dt);
    if (duel) {
      const on = racing();
      duel.state.up = mode !== 'dead';
      duel.tick(dt, on ? [pos.x, pos.y, pos.z, f.yaw, f.pitch, f.roll, f.v, f.heat] : null, pos);
      if (racing()) race(dt); else if (mode === 'lobby' && duel?.link) waiting();
    }
    sparks.update(dt);
    cone.update(dt);
    jet.position.copy(pos);
    jet.rotation.set(f.pitch + f.iy * 0.07, f.yaw - f.ix * 0.05, f.roll);
    if (run.safe > 0 && mode === 'play' && (run.revived || racing())) jet.visible = Math.sin(clock * 30) > -0.3;
    else if (mode === 'play') jet.visible = true;
    jet.burn(f.heat, clock);
    film(dt);
    // A rival on your tail must not fill the screen.
    if (duel) { const clear = duel.model.position.distanceTo(camera.position) > 17; duel.model.children.forEach((c) => { c.visible = clear; }); }
    if (!debug.blind) world.update(pos, f.yaw, dt, 2);
    course.update(-pos.z, clock);
    if (mode === 'play' || mode === 'dead') {
      if (racing()) mirror.aim(pos, view.yaw, fighting());
      const r = duel?.flying ? duel.model : null;
      if (fighting()) chart.field({ x: pos.x, z: pos.z, yaw: view.yaw }, r && { x: r.position.x, z: r.position.z, yaw: r.rotation.y });
      else chart.draw({ x: pos.x, z: pos.z, yaw: view.yaw }, r && { x: r.position.x, z: r.position.z, yaw: r.rotation.y }, course.stops, course.next, racing() ? FINISH : 0);
    }
    if (mode === 'play') hud();
  }
  if (debug.blind) return;
  const loud = mode === 'play' && !document.hidden;
  sound.flight(loud, f.v, f.heat, smooth(40, 5, f.agl));
  const back = racing() && (mode === 'play' || mode === 'dead');
  if (back) {
    // The mirror sees everything except the jet it is mounted on.
    const seen = jet.visible, parts = duel!.model.children, near = parts.map((c) => c.visible);
    jet.visible = false; parts.forEach((c) => { c.visible = true; });
    mirror.capture(renderer, scene, world);
    jet.visible = seen; parts.forEach((c, i) => { c.visible = near[i]; });
  }
  renderer.render(scene, camera);
  if (back) mirror.show(renderer);
}
function frame(now: number) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000;
  last = now;
  if (debug.manual) return;
  // Drop resolution when a device cannot keep up.
  slow = lerp(slow, raw > 1 / 42 && raw < 0.2 ? 1 : 0, 0.02);
  if (slow > 0.6 && ratio > 0.8) { ratio = Math.max(0.8, ratio * 0.8); slow = 0; resize(); }
  draw(Math.min(raw, 1 / 20));
}

/** From the console: lowpass.auto = true lets the autopilot fly a real run. */
const debug = { auto: false, burn: false, manual: false, blind: false, draw, run, f, pos, course, save, begin, shoot, get duel() { return duel; }, get mode() { return mode; }, get info() { return renderer.info.render; } };
Object.assign(window, { lowpass: debug });

void (async () => {
  portal = await connectPortal();
  options();
  menu();
  fill();
  portal.loaded();
  document.body.classList.add('ready');
  if (linkKind === 'online' && raceCode()) void duelStart(); // opened from a friend's link
  requestAnimationFrame((t) => { last = t; frame(t); });
})();
