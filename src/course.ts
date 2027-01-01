// Gates, bridges, rock arches and river stacks, generated ahead of the player.
import * as THREE from 'three';
import { Builder } from './builder';
import { canyonWidth, clamp, hash, lerp, pathSlope, pathX, pathYaw, SUN } from './world';

export type Kind = 'open' | 'viaduct' | 'bridge' | 'arch';
interface Opening { x: number; hw: number; spring: number; flat?: boolean }

export interface Stop {
  s: number; kind: Kind; group: THREE.Group; ring: THREE.Mesh; ringMat: THREE.MeshBasicMaterial;
  yaw: number; cx: number; gx: number; gy: number; r: number;
  half: number; top: number; base: number; openings: Opening[]; // the solid slab, with holes
  done: boolean; stacks: { x: number; z: number; r: number; h: number }[];
}

export const LABEL: Record<Kind, string> = {
  open: '', viaduct: 'Under the viaduct', bridge: 'Under the bridge', arch: 'Through the arch',
};
export const GAP = 620;
export const FIRST = 950;

const C = (h: string) => new THREE.Color(h);
const STONE = [C('#d8c3a0'), C('#c7ad86')], ROCK = [C('#b9562f'), C('#cf7540'), C('#a8472b'), C('#dd9a5f')];
const STEEL = C('#c23b22'), ROAD = C('#4b4f52');
const solid = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });

export function addLights(scene: THREE.Scene) {
  const sun = new THREE.DirectionalLight('#ffe2b8', 3.1);
  sun.position.copy(SUN);
  scene.add(sun, new THREE.HemisphereLight('#a9cbe6', '#a5714e', 1.7));
}

/** A wall with arched holes, drawn as vertical strips front and back. */
function wall(b: Builder, half: number, t: number, top: (x: number) => number, ops: Opening[], colour: (x: number, y: number) => THREE.Color, step: number) {
  const roof = (x: number) => {
    for (const o of ops) {
      const d = Math.abs(x - o.x);
      if (d < o.hw) return o.spring + Math.sqrt(o.hw * o.hw - d * d);
    }
    return -12;
  };
  const xs = new Set<number>();
  for (let x = -half; x <= half; x += step) xs.add(x);
  for (const o of ops) for (let i = 0; i <= 12; i++) {
    const x = o.x - Math.cos((i / 12) * Math.PI) * o.hw;
    xs.add(x);
    if (i === 0) xs.add(x - 0.01);
    if (i === 12) xs.add(x + 0.01);
  }
  const X = [...xs].sort((p, q) => p - q);
  for (let i = 0; i + 1 < X.length; i++) {
    const a = X[i], c = X[i + 1], ya = roof(a), yc = roof(c), ta = top(a), tc = top(c);
    const rows = 4;
    for (const z of [t, -t])
      for (let k = 0; k < rows; k++) {
        const u = k / rows, v = (k + 1) / rows;
        b.quad([a, lerp(ya, ta, u), z], [c, lerp(yc, tc, u), z], [c, lerp(yc, tc, v), z], [a, lerp(ya, ta, v), z],
          colour(a, lerp(ya, ta, u)));
      }
    b.quad([a, ya, -t], [c, yc, -t], [c, yc, t], [a, ya, t], colour(a, ya));
    b.quad([a, ta, -t], [c, tc, -t], [c, tc, t], [a, ta, t], colour(a, ta + 9));
  }
}

export class Course {
  stops: Stop[] = [];
  next = 0; // index into stops of the gate to fly through
  private made = 0;
  private seed = 1;
  private last = Infinity; // number of the finish gate in a race
  constructor(private scene: THREE.Scene) {}

  reset(seed: number, last = Infinity) {
    this.last = last;
    this.stops.forEach((s) => this.drop(s));
    this.stops = [];
    this.made = 0;
    this.next = 0;
    this.seed = seed;
  }

  private drop(s: Stop) {
    this.scene.remove(s.group);
    s.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    s.ringMat.dispose();
  }

  update(s: number, t: number) {
    while (this.made <= this.last && FIRST + this.made * GAP < s + 2400) this.stops.push(this.make(this.made++));
    while (this.stops.length && this.stops[0].s < s - 300) {
      this.drop(this.stops.shift()!);
      this.next = Math.max(0, this.next - 1);
    }
    this.stops.forEach((p, i) => {
      const live = i === this.next;
      p.ringMat.opacity = p.done ? 0 : live ? 0.85 + 0.15 * Math.sin(t * 9) : 0.4;
      p.ring.rotation.z = t * 0.6;
    });
  }
  get target(): Stop | undefined { return this.stops[this.next]; }

  private make(i: number): Stop {
    const rnd = (k: number) => hash(i * 17 + k, this.seed);
    const s = FIRST + i * GAP, hard = clamp(i / 36), yaw = pathYaw(s), cx = pathX(s), w = canyonWidth(s);
    const pick = rnd(1);
    const end = i === this.last;
    const kind: Kind = end || i === 0 ? 'open' : i === 1 ? 'bridge' : i === 3 ? 'viaduct' : i === 5 ? 'arch'
      : pick < 0.34 ? 'open' : pick < 0.56 ? 'bridge' : pick < 0.8 ? 'viaduct' : 'arch';
    const group = new THREE.Group();
    group.position.set(cx, 0, -s);
    group.rotation.y = yaw;
    const b = new Builder();
    let gx = (rnd(2) - 0.5) * w * 0.9, gy = 16 + rnd(3) * 46, r = lerp(17, 11.5, hard);
    if (end) { gx = 0; gy = 42; r = 36; }
    let half = 0, top = 0, base = 0, openings: Opening[] = [];

    if (kind === 'viaduct') {
      half = 6; top = 84;
      for (let k = -4; k <= 4; k++) openings.push({ x: k * 48, hw: 20, spring: 42 });
      wall(b, 236, half, () => 78, openings, (x, y) => STONE[(Math.floor(y / 6) + Math.floor(x / 9)) & 1], 12);
      b.box(0, 80, 0, 472, 4, 16, STONE[0]);
      b.box(0, 83.5, 7.4, 472, 3, 1, STONE[1]);
      b.box(0, 83.5, -7.4, 472, 3, 1, STONE[1]);
      gx = (Math.floor(rnd(4) * 3) - 1) * 48; gy = 18 + rnd(3) * 20; r = Math.min(r, 14);
    } else if (kind === 'bridge') {
      const deck = lerp(50, 38, hard);
      half = 7; base = deck; top = deck + 5;
      openings = [{ x: 0, hw: 400, spring: deck, flat: true }];
      b.box(0, deck + 2.5, 0, 420, 4, 13, ROAD);
      for (const z of [-6.5, 6.5]) {
        b.box(0, deck + 3, z, 420, 5, 1.2, STEEL);
        const y = (x: number) => deck + 9 + 46 * Math.pow(Math.abs(x) / 88, 2);
        for (let x = -88; x < 88; x += 11) {
          b.beam([x, y(x), z], [x + 11, y(x + 11), z], 0.7, STEEL);
          b.beam([x, deck + 4, z], [x, y(x), z], 0.25, STEEL);
        }
        for (const m of [-1, 1]) {
          b.box(m * 88, deck / 2 + 24, z, 4, deck + 64, 3, STEEL);
          b.beam([m * 88, y(88), z], [m * 190, deck + 6, z], 0.7, STEEL);
        }
      }
      for (const m of [-1, 1]) for (const h of [20, 50]) b.box(m * 88, deck + h, 0, 3, 3, 13, STEEL);
      gx = (rnd(4) - 0.5) * 70; gy = lerp(15, deck - 17, rnd(3)); r = Math.min(r, 14);
    } else if (kind === 'arch') {
      const hw = lerp(44, 34, hard), ox = (rnd(4) - 0.5) * 36;
      half = 15; top = 100;
      openings = [{ x: ox, hw, spring: 14 }];
      const crown = (x: number) => 104 + Math.sin(x * 0.07 + i) * 9 + hash(Math.round(x), i) * 9 + Math.abs(x) * 0.16;
      wall(b, 210, half, crown, openings, (x, y) => ROCK[Math.abs(Math.floor((y + Math.sin(x * 0.05) * 6) / 11)) % 4], 14);
      gx = ox; gy = 22 + rnd(3) * 14; r = Math.min(r, 15);
    }

    // River stacks between this gate and the one after.
    const stacks: Stop['stacks'] = [];
    const count = i < 2 || end ? 0 : rnd(6) < 0.35 + hard * 0.4 ? 1 + (rnd(7) < hard ? 1 : 0) : 0;
    for (let k = 0; k < count; k++) {
      const ss = s + 230 + k * 150 + rnd(8 + k) * 40;
      const side = rnd(10 + k) < 0.5 ? -1 : 1;
      const x = pathX(ss) + side * (12 + rnd(12 + k) * 30), h = 48 + rnd(14 + k) * 40, rad = 7 + rnd(16 + k) * 5;
      stacks.push({ x, z: -ss, r: rad * 1.15, h });
      const sb = new Builder();
      const ring = (j: number) => Array.from({ length: 7 }, (_, q) => {
        const a = (q / 7) * 6.283 + j * 0.2, f = rad * (j === 0 ? 1.2 : j === 5 ? 0.5 : 0.8 + hash(q + j * 9, i + k) * 0.35);
        return [Math.cos(a) * f, j === 0 ? -9 : (j / 5) * h + hash(q, j + i) * 4 * (j === 5 ? 1 : 0), Math.sin(a) * f] as [number, number, number];
      });
      for (let j = 0; j < 5; j++) {
        const A = ring(j), B = ring(j + 1);
        for (let q = 0; q < 7; q++) sb.quad(A[q], A[(q + 1) % 7], B[(q + 1) % 7], B[q], ROCK[(j + (q & 1)) % 4]);
      }
      const lid = ring(5);
      for (let q = 1; q < 6; q++) sb.face(lid[0], lid[q], lid[q + 1], C('#8a9a3f'));
      const m = new THREE.Mesh(sb.geometry(), solid);
      m.position.set(x, 0, -ss);
      m.position.sub(group.position).applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
      m.rotation.y = -yaw;
      group.add(m);
    }

    if (kind !== 'open') group.add(new THREE.Mesh(b.geometry(), solid));
    const ringMat = new THREE.MeshBasicMaterial({ color: end ? '#ffffff' : '#eaff2e', transparent: true, fog: false });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.85, 6, 28), ringMat);
    ring.position.set(gx, gy, 0);
    group.add(ring);
    this.scene.add(group);
    return { s, kind, group, ring, ringMat, yaw, cx, gx, gy, r, half, top, base, openings, done: false, stacks };
  }

  /** World position into a stop's own frame: x across, z along (positive = before it). */
  static local(p: Stop, pos: THREE.Vector3): [number, number] {
    const dx = pos.x - p.cx, dz = pos.z + p.s, c = Math.cos(p.yaw), n = Math.sin(p.yaw);
    return [dx * c - dz * n, dx * n + dz * c];
  }

  hits(pos: THREE.Vector3, margin: number): boolean {
    for (const p of this.stops) {
      for (const k of p.stacks) if (pos.y < k.h + margin && Math.hypot(pos.x - k.x, pos.z - k.z) < k.r + margin) return true;
      if (p.kind === 'open') continue;
      const [x, z] = Course.local(p, pos);
      if (Math.abs(z) > p.half + margin || pos.y > p.top + margin) continue;
      const free = p.openings.some((o) => {
        const d = Math.abs(x - o.x) + (o.flat ? 0 : margin);
        if (d >= o.hw) return false;
        return pos.y + margin < (o.flat ? o.spring : o.spring + Math.sqrt(o.hw * o.hw - d * d));
      });
      if (!free) return true;
    }
    return false;
  }
}
export { pathSlope };
