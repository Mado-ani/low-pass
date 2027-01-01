// The dogfight country: a city, villages, farms, woods, roads and a river,
// ringed by mountains. Like the canyon, it is a pure function of position.
import * as THREE from 'three';
import type { Builder } from './builder';
import { clamp, hash, lerp, noise, smooth } from './math';

export const ARENA = 3300;   // metres from the centre to the edge of the fight
const CITY = 640, CITY_Y = 16, BLOCK = 80, CHUNK = 400;
const VILLAGES: [number, number, number][] = [
  [-1500, 900, 210], [1900, -1250, 220], [-1850, -1050, 190], [300, 2000, 230], [2050, 1150, 200], [-350, -2150, 210], [-2700, 200, 160],
];
const riverX = (z: number) => 1080 + 170 * Math.sin(z / 620) + 60 * Math.sin(z / 260 + 1);
const RIVER = 46;

const rolling = (x: number, z: number) => 14 + noise(x / 620 + 40, z / 620) * 52 + noise(x / 190, z / 190 + 7) * 12;
const villageY = VILLAGES.map(([x, z]) => rolling(x, z));

export function landHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  let h = rolling(x, z);
  h = lerp(CITY_Y, h, smooth(CITY + 20, CITY + 330, r));
  VILLAGES.forEach(([vx, vz, vr], i) => {
    const d = Math.hypot(x - vx, z - vz);
    if (d < vr + 190) h = lerp(villageY[i], h, smooth(vr, vr + 190, d));
  });
  if (r > 3000) {
    const ridge = 1 - Math.abs(noise(x / 430 + 9, z / 430) * 2 - 1);
    h += smooth(3000, 4500, r) * (130 + ridge * ridge * 420 + noise(x / 95, z / 95) * 60);
  }
  const d = Math.abs(x - riverX(z));
  h = lerp(-7, Math.min(h, lerp(10, 400, smooth(60, 900, d))), smooth(RIVER - 8, RIVER + 34, d));
  return h;
}

// ---- Colour of the ground ----
const C = (h: string) => new THREE.Color(h);
const CROPS = ['#d9b54a', '#8fae3e', '#5f8f3a', '#c9a24a', '#a7b84c', '#8a6543', '#e6cf3c', '#4f7f3c', '#b9c46a', '#9a7a4f'].map(C);
const GRASS = C('#7f9f45'), WOOD = C('#4b6f38'), SAND = C('#cdbb8c'), ROCK = C('#8b8579'), SNOW = C('#f6f7f5');
const ASPHALT = C('#5a5f63'), PAVING = C('#b9b4a8'), PARK = C('#6f9a44'), YARD = C('#a3ab62');

const block = (v: number) => Math.floor(v / BLOCK);
const isStreet = (v: number) => v - block(v) * BLOCK < 20;
const isPark = (x: number, z: number) => hash(block(x) * 7 + 3, block(z) * 5 + 1) < 0.13;
const inVillage = (x: number, z: number) => VILLAGES.find(([vx, vz, vr]) => Math.hypot(x - vx, z - vz) < vr);
const isWood = (x: number, z: number) => noise(x / 260 + 70, z / 260 + 20) > 0.69;

/** Fields are parcels of different sizes, so the country reads as a patchwork. */
function parcel(x: number, z: number): [number, boolean] {
  const big = hash(Math.floor(x / 800), Math.floor(z / 800) + 90) > 0.5;
  const w = big ? 200 : 120, d = big ? 120 : 160;
  const row = Math.floor(z / d), shift = Math.floor(hash(row, 5) * 6) * 20;
  const col = Math.floor((x + shift) / w);
  const edge = x + shift - col * w < 20 || z - row * d < 20;
  return [hash(col * 3 + 1, row * 7 + 2), edge];
}

export function landColour(x: number, z: number, y: number, ny: number, r: number): THREE.Color {
  const far = Math.hypot(x, z);
  if (y > 270 + r * 40) return SNOW;
  if (ny < 0.8) return ROCK;
  if (Math.abs(x - riverX(z)) < RIVER + 22 || y < 3) return SAND;
  if (far < CITY) return isStreet(x) || isStreet(z) ? ASPHALT : isPark(x, z) ? PARK : PAVING;
  if (inVillage(x, z)) return YARD;
  if (far > 3250 || isWood(x, z)) return WOOD;
  const [id, edge] = parcel(x, z);
  return edge && id > 0.5 ? GRASS : CROPS[Math.floor(id * CROPS.length)];
}

/** Trees on a 20 m cell: woods, hedges, parks and gardens. */
export function landTrees(x: number, z: number, r: number): number {
  const far = Math.hypot(x, z);
  if (Math.abs(x - riverX(z)) < RIVER + 30 || onRoad(x, z)) return 0;
  if (far < CITY) return !isStreet(x) && !isStreet(z) && isPark(x, z) && r < 0.7 ? 1 : 0;
  if (inVillage(x, z)) return r < 0.1 ? 1 : 0;
  if (far > 3250) return r < 0.3 ? 1 : 0;
  if (isWood(x, z)) return r < 0.5 ? 2 : 1;
  const [id, edge] = parcel(x, z);
  return edge && id > 0.5 && r < 0.4 ? 1 : 0;
}

// ---- Roads: one from the city to each village, and a ring between villages ----
type Road = [number, number, number, number];
const ROADS: Road[] = [
  ...VILLAGES.map(([x, z]): Road => { const k = (CITY - 30) / Math.hypot(x, z); return [x * k, z * k, x, z]; }),
  ...[[0, 6], [6, 2], [2, 5], [5, 1], [1, 4], [4, 3], [3, 0]].map(([a, b]): Road => [VILLAGES[a][0], VILLAGES[a][1], VILLAGES[b][0], VILLAGES[b][1]]),
];
function onRoad(x: number, z: number): boolean {
  return ROADS.some(([ax, az, bx, bz]) => {
    const dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
    return Math.hypot(x - ax - dx * t, z - az - dz * t) < 17;
  });
}

// ---- Buildings ----
export interface Structure { x: number; z: number; w: number; d: number; y: number; h: number; kind: 'tower' | 'house' | 'barn' | 'silo' | 'church' | 'bridge'; r: number }
const cache = new Map<string, Structure[]>();

export function structures(cx: number, cz: number): Structure[] {
  const key = cx + ',' + cz;
  let list = cache.get(key);
  if (list) return list;
  list = [];
  if (cache.size > 900) cache.clear();
  cache.set(key, list);
  const x0 = cx * CHUNK, z0 = cz * CHUNK;
  if (Math.hypot(x0 + 200, z0 + 200) > 3900) return list;

  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const bx = x0 + i * BLOCK, bz = z0 + j * BLOCK, mx = bx + 50, mz = bz + 50, far = Math.hypot(mx, mz);
    if (far > CITY - 45 || isPark(mx, mz)) continue;
    const r = hash(bx / BLOCK + 200, bz / BLOCK + 300), core = 1 - far / CITY;
    if (core > 0.45 && r < 0.62) { // one tower fills the block
      list.push({ x: mx, z: mz, w: 32 + r * 18, d: 32 + ((r * 7) % 1) * 18, y: CITY_Y, h: 55 + core * core * 150 * (0.55 + ((r * 13) % 1) * 0.75), kind: 'tower', r });
    } else for (let q = 0; q < 4; q++) {
      const k = hash(bx + q, bz + 11);
      if (k < 0.16) continue;
      list.push({ x: mx + (q & 1 ? 14.5 : -14.5), z: mz + (q & 2 ? 14.5 : -14.5), w: 20 + k * 6, d: 20 + ((k * 5) % 1) * 6, y: CITY_Y, h: 12 + k * 14 + core * 44 * ((k * 9) % 1), kind: 'tower', r: k });
    }
  }
  VILLAGES.forEach(([vx, vz, vr], n) => {
    if (vx + vr < x0 || vx - vr > x0 + CHUNK || vz + vr < z0 || vz - vr > z0 + CHUNK) return;
    for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
      const r = hash(i * 31 + n * 500, j * 17 + n), x = vx + i * 34 + (r - 0.5) * 9, z = vz + j * 38 + (((r * 11) % 1) - 0.5) * 9;
      if (Math.floor(x / CHUNK) !== cx || Math.floor(z / CHUNK) !== cz || Math.hypot(x - vx, z - vz) > vr - 14) continue;
      const church = i === 1 && j === 1;
      if (!church && (r < 0.3 || onRoad(x, z))) continue;
      const turn = r > 0.65;
      list!.push(church ? { x, z, w: 13, d: 26, y: villageY[n], h: 11, kind: 'church', r }
        : { x, z, w: turn ? 17 : 11, d: turn ? 11 : 17, y: villageY[n], h: 6.5, kind: 'house', r });
    }
  });
  for (let q = 0; q < 2; q++) { // farmsteads
    const r = hash(cx * 11 + q, cz * 13 + 77), x = x0 + 60 + r * 280, z = z0 + 60 + ((r * 17) % 1) * 280;
    if (r < 0.35 || Math.hypot(x, z) < CITY + 120 || Math.hypot(x, z) > 3100 || inVillage(x, z) || onRoad(x, z) || Math.abs(x - riverX(z)) < 150 || isWood(x, z)) continue;
    const y = landHeight(x, z) - 1;
    list.push({ x, z, w: 16, d: 30, y, h: 9, kind: 'barn', r }, { x: x + 26, z: z + 6, w: 11, d: 14, y: landHeight(x + 26, z + 6) - 1, h: 6.5, kind: 'house', r });
    if (r > 0.6) list.push({ x: x - 15, z: z + 10, w: 7, d: 7, y, h: 19, kind: 'silo', r });
  }
  for (const [ax, az, bx, bz] of ROADS) { // a solid deck where a road meets the river
    const len = Math.hypot(bx - ax, bz - az);
    for (let t = 0; t < len; t += 12) {
      const x = ax + ((bx - ax) * t) / len, z = az + ((bz - az) * t) / len;
      if (Math.floor(x / CHUNK) === cx && Math.floor(z / CHUNK) === cz && Math.abs(x - riverX(z)) < RIVER + 24) list.push({ x, z, w: 13, d: 13, y: 9, h: 3, kind: 'bridge', r: 0 });
    }
  }
  return list;
}

const WALLS = ['#d8d2c4', '#a9b7bd', '#c9a283', '#8f9ba2', '#e5e1d6', '#b98d74'].map(C), GLASS = ['#3f6b7d', '#2f4c5c', '#54808c'].map(C);
const PLASTER = ['#f1ead9', '#e7d3ae', '#f6f3ea', '#d9b79a'].map(C), TILES = ['#b4532f', '#9c4630', '#5d5a5c', '#c0663c'].map(C);
const BARN = C('#9c3226'), TIN = C('#c9cfd1'), STONE = C('#cfc6b2'), SLATE = C('#4d555c'), FLAT = C('#8d8b84');
const CARS = ['#e2472b', '#f4f5f2', '#2b5f9c', '#1d2a33', '#f3c614'].map(C);

export function drawStructures(b: Builder, cx: number, cz: number, ground: (x: number, z: number) => number,
  shade: (c: THREE.Color, nx: number, ny: number, nz: number, lit: number) => THREE.Color) {
  const tone = new THREE.Color();
  const lit = (c: THREE.Color, nx: number, ny: number, nz: number) => tone.copy(shade(c, nx, ny, nz, 1));
  const walls = (x: number, z: number, w: number, d: number, y0: number, y1: number, c: THREE.Color) => {
    const X = w / 2, Z = d / 2;
    b.quad([x - X, y0, z + Z], [x + X, y0, z + Z], [x + X, y1, z + Z], [x - X, y1, z + Z], lit(c, 0, 0, 1));
    b.quad([x - X, y0, z - Z], [x + X, y0, z - Z], [x + X, y1, z - Z], [x - X, y1, z - Z], lit(c, 0, 0, -1));
    b.quad([x + X, y0, z - Z], [x + X, y0, z + Z], [x + X, y1, z + Z], [x + X, y1, z - Z], lit(c, 1, 0, 0));
    b.quad([x - X, y0, z - Z], [x - X, y0, z + Z], [x - X, y1, z + Z], [x - X, y1, z - Z], lit(c, -1, 0, 0));
  };
  const lid = (x: number, z: number, w: number, d: number, y: number, c: THREE.Color) =>
    b.quad([x - w / 2, y, z - d / 2], [x + w / 2, y, z - d / 2], [x + w / 2, y, z + d / 2], [x - w / 2, y, z + d / 2], lit(c, 0, 1, 0));
  const gable = (x: number, z: number, w: number, d: number, y: number, rise: number, c: THREE.Color, wall: THREE.Color) => {
    const along = d >= w, X = w / 2 + 0.7, Z = d / 2 + 0.7;
    if (along) {
      for (const m of [-1, 1]) b.quad([x + m * X, y, z - Z], [x + m * X, y, z + Z], [x, y + rise, z + Z], [x, y + rise, z - Z], lit(c, m * 0.6, 0.8, 0));
      for (const m of [-1, 1]) b.face([x - X, y, z + m * (Z - 0.7)], [x + X, y, z + m * (Z - 0.7)], [x, y + rise, z + m * (Z - 0.7)], lit(wall, 0, 0, m));
    } else {
      for (const m of [-1, 1]) b.quad([x - X, y, z + m * Z], [x + X, y, z + m * Z], [x + X, y + rise, z], [x - X, y + rise, z], lit(c, 0, 0.8, m * 0.6));
      for (const m of [-1, 1]) b.face([x + m * (X - 0.7), y, z - Z], [x + m * (X - 0.7), y, z + Z], [x + m * (X - 0.7), y + rise, z], lit(wall, m, 0, 0));
    }
  };

  for (const s of structures(cx, cz)) {
    const { x, z, w, d, y, h, r } = s, top = y + h, pick = <T,>(a: T[], k = 1) => a[Math.floor(((r * 37 * k) % 1) * a.length)];
    if (s.kind === 'tower') {
      const wall = pick(WALLS), glass = pick(GLASS, 3);
      if (h > 34) { // storeys as alternating bands of wall and glass
        const n = Math.round(h / 11);
        for (let i = 0; i < n; i++) {
          const a = y + (h * i) / n, m = a + (h / n) * 0.38, e = y + (h * (i + 1)) / n;
          walls(x, z, w, d, a, m, wall); walls(x, z, w, d, m, e, glass);
        }
      } else { walls(x, z, w, d, y, y + 4, glass); walls(x, z, w, d, y + 4, top, wall); }
      lid(x, z, w, d, top, FLAT);
      if (h > 60) { walls(x, z, w * 0.45, d * 0.45, top, top + 5, wall); lid(x, z, w * 0.45, d * 0.45, top + 5, FLAT); }
    } else if (s.kind === 'house') {
      const wall = pick(PLASTER);
      walls(x, z, w, d, y - 2, y + h - 1.5, wall);
      gable(x, z, w, d, y + h - 1.5, 4, pick(TILES, 3), wall);
    } else if (s.kind === 'barn') {
      walls(x, z, w, d, y - 2, y + 6, BARN); gable(x, z, w, d, y + 6, 5, TIN, BARN);
    } else if (s.kind === 'silo') {
      walls(x, z, w * 0.8, d * 0.8, y - 2, top, TIN); lid(x, z, w * 0.8, d * 0.8, top, STONE);
    } else if (s.kind === 'church') {
      walls(x, z, w, d, y - 2, y + 9, STONE); gable(x, z, w, d, y + 9, 7, SLATE, STONE);
      const tz = z - d / 2 - 3;
      walls(x, tz, 7, 7, y - 2, y + 21, STONE);
      for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]])
        b.face([x + ax * 4, y + 21, tz + az * 4], [x + bx * 4, y + 21, tz + bz * 4], [x, y + 36, tz], lit(SLATE, (ax + bx) / 2, 0.4, (az + bz) / 2));
    }
  }

  // Roads lie just above the ground; over the river they become a deck.
  for (const [n, [ax, az, bx, bz]] of ROADS.entries()) {
    const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len, H = 4.6;
    const y = (x: number, z: number) => Math.max(ground(x, z), 11.2) + 0.9;
    for (let t = 0; t < len; t += 10) {
      const x = ax + ux * t, z = az + uz * t;
      if (Math.floor(x / CHUNK) !== cx || Math.floor(z / CHUNK) !== cz) continue;
      const q = Math.min(len, t + 10), x2 = ax + ux * q, z2 = az + uz * q;
      const side = (px: number, pz: number, m: number): [number, number, number] => { const X = px - uz * H * m, Z = pz + ux * H * m; return [X, y(X, Z), Z]; };
      b.quad(side(x, z, -1), side(x, z, 1), side(x2, z2, 1), side(x2, z2, -1), lit(ASPHALT, 0, 1, 0));
      if (Math.abs(x - riverX(z)) < RIVER + 14) {
        for (const m of [-1, 1]) { const p = side(x, z, m), e = side(x2, z2, m); b.quad(p, e, [e[0], 7, e[2]], [p[0], 7, p[2]], lit(STONE, 0, 0, m)); }
        if (Math.floor(t / 10) % 4 === 0) walls(x, z, 4, 4, -6, 11, STONE);
      }
      const car = hash(n * 900 + t, 41);
      if (car < 0.13) {
        const m = car < 0.065 ? 0.5 : -0.5, p = side(x, z, m), c = CARS[Math.floor(car * 1000) % CARS.length], east = Math.abs(ux) > Math.abs(uz);
        walls(p[0], p[2], east ? 5 : 2.4, east ? 2.4 : 5, p[1], p[1] + 1.8, c); lid(p[0], p[2], east ? 5 : 2.4, east ? 2.4 : 5, p[1] + 1.8, c);
      }
    }
  }
}

/** The same country as a picture, for the map. Covers ±span metres. */
export function landPicture(span: number): HTMLCanvasElement {
  const n = 220, el = document.createElement('canvas');
  el.width = el.height = n;
  const c = el.getContext('2d')!, img = c.createImageData(n, n), t = new THREE.Color();
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n * 2 - 1) * span, z = ((j + 0.5) / n * 2 - 1) * span, y = landHeight(x, z);
    t.copy(landColour(x, z, y, 1, 0.5)).convertLinearToSRGB();
    if (Math.abs(x - riverX(z)) < RIVER + 24) t.setRGB(0.18, 0.5, 0.62);
    else if (Math.hypot(x, z) < CITY) t.setRGB(...(isPark(x, z) ? [0.45, 0.6, 0.3] : hash(i, j) < 0.5 ? [0.8, 0.79, 0.76] : [0.55, 0.57, 0.6]) as [number, number, number]);
    img.data.set([t.r * 255, t.g * 255, t.b * 255, 255], (j * n + i) * 4);
  }
  c.putImageData(img, 0, 0);
  const at = (v: number) => ((v / span + 1) / 2) * n;
  c.strokeStyle = '#4b4f52'; c.lineWidth = 1;
  for (const [ax, az, bx, bz] of ROADS) { c.beginPath(); c.moveTo(at(ax), at(az)); c.lineTo(at(bx), at(bz)); c.stroke(); }
  c.fillStyle = '#b4532f';
  for (const [x, z, r] of VILLAGES) for (let q = 0; q < 16; q++) c.fillRect(at(x + (hash(q, r) - 0.5) * r * 1.5), at(z + (hash(r, q) - 0.5) * r * 1.5), 1.6, 1.6);
  return el;
}
