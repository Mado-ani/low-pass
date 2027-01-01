// Terrain, river and sky. Everything is a pure function of position, so the
// world is endless, needs no assets, and collision always matches the mesh.
import * as THREE from 'three';
import { Builder } from './builder';

export { clamp, lerp, smooth, hash } from './math';
import { hash, noise, smooth } from './math';
import { drawStructures, landColour, landHeight, landTrees, structures } from './land';

export type Theme = 'canyon' | 'land';
let theme: Theme = 'canyon';

// ---- The canyon. s is distance flown, and the course runs towards -z. ----
export function pathX(s: number): number {
  return smooth(500, 2400, s) * (230 * Math.sin(s / 640) + 115 * Math.sin(s / 365 + 1.3));
}
export const pathSlope = (s: number) => (pathX(s + 4) - pathX(s - 4)) / 8;
export const pathYaw = (s: number) => -Math.atan(pathSlope(s));
export const canyonWidth = (s: number) =>
  80 + 14 * Math.sin(s / 900) - 18 * smooth(2000, 30000, s);

function height(x: number, z: number): number {
  return theme === 'land' ? landHeight(x, z) : canyonHeight(x, z);
}

function canyonHeight(x: number, z: number): number {
  const s = -z;
  const m = pathSlope(s);
  const d = Math.abs(x - pathX(s)) / Math.sqrt(1 + m * m);
  const w = canyonWidth(s);
  const t = smooth(w, w + 125, d);
  const river = w * 0.58;
  const bed = -7 + 13 * smooth(river - 8, river + 14, d) + noise(x / 38, z / 38) * 5;
  if (t === 0) return bed;
  const ridge = 1 - Math.abs(noise(x / 420 + 9, z / 420) * 2 - 1);
  const far = smooth(w + 90, w + 750, d);
  const top = 145 + noise(x / 170, z / 170) * 60 + far * (ridge * ridge * 330 + noise(x / 90, z / 90) * 50);
  const rough = (noise(x / 48 + 3, z / 48) - 0.5) * 70 * t * (1 - t) * 4 * 0.5;
  return bed + (top - bed) * t + rough;
}

export const CELL = 20;
const N = 20;
const SIZE = CELL * N;

/** Height of the drawn triangle under a point (not the smooth function). */
export function groundAt(x: number, z: number): number {
  const gx = x / CELL, gz = z / CELL;
  const ix = Math.floor(gx), iz = Math.floor(gz);
  const fx = gx - ix, fz = gz - iz;
  const b = height((ix + 1) * CELL, iz * CELL);
  const c = height(ix * CELL, (iz + 1) * CELL);
  if (fx + fz < 1) {
    const a = height(ix * CELL, iz * CELL);
    return a + (b - a) * fx + (c - a) * fz;
  }
  const d = height((ix + 1) * CELL, (iz + 1) * CELL);
  return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
}
export const surfaceAt = (x: number, z: number) => Math.max(0, groundAt(x, z));

// ---- Light and colour ----
export const SUN = new THREE.Vector3(0.6, 0.6, -0.53).normalize();
export const HAZE = new THREE.Color('#f2cda6');
const C = (h: string) => new THREE.Color(h);
const PAL = {
  sand: C('#d9b27c'), grass: C('#8a9a3f'), grass2: C('#6d8638'), pine: C('#2f5a3c'), pine2: C('#3f6f42'),
  snow: C('#f6f4ef'), strata: [C('#b9562f'), C('#cf7540'), C('#a8472b'), C('#dd9a5f'), C('#bd6238')],
};
const tmp = new THREE.Color();

function shade(c: THREE.Color, nx: number, ny: number, nz: number, lit: number) {
  const k = Math.max(0, nx * SUN.x + ny * SUN.y + nz * SUN.z) * lit;
  const sky = 0.62 + 0.38 * ny;
  tmp.setRGB(
    c.r * (0.4 * sky + 1.35 * k),
    c.g * (0.47 * sky + 1.12 * k),
    c.b * (0.66 * sky + 0.84 * k),
  );
  return tmp;
}

const MARCH = [26, 60, 110, 180, 280];
function sunlight(x: number, y: number, z: number): number {
  for (const t of MARCH) if (height(x + SUN.x * t, z + SUN.z * t) > y + SUN.y * t) return 0;
  return 1;
}

const terrainMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });

function buildChunk(cx: number, cz: number): THREE.Mesh {
  const ox = cx * SIZE, oz = cz * SIZE;
  const H = new Float32Array((N + 1) * (N + 1));
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) H[j * (N + 1) + i] = height(ox + i * CELL, oz + j * CELL);

  const b = new Builder();
  const base = new THREE.Color();
  const face = (
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    dx: number, dy: number, dz: number, lit: number, r: number,
  ) => {
    let nx = (by - ay) * (dz - az) - (bz - az) * (dy - ay);
    let ny = (bz - az) * (dx - ax) - (bx - ax) * (dz - az);
    let nz = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    const l = Math.hypot(nx, ny, nz) * (ny < 0 ? -1 : 1);
    nx /= l; ny /= l; nz /= l;
    const y = (ay + by + dy) / 3;
    if (theme === 'land') base.copy(landColour((ax + bx + dx) / 3, (az + bz + dz) / 3, y, ny, r));
    else if (ny < 0.74) base.copy(PAL.strata[Math.abs(Math.floor((y + r * 9) / 17)) % 5]);
    else if (y < 3) base.copy(PAL.sand);
    else if (y > 285 + r * 50) base.copy(PAL.snow);
    else if (y > 120) base.copy(r > 0.5 ? PAL.pine2 : PAL.grass2);
    else base.copy(r > 0.5 ? PAL.grass : PAL.grass2);
    base.multiplyScalar(theme === 'land' ? 0.96 + r * 0.08 : 0.92 + r * 0.16);
    b.tri(ax, ay, az, bx, by, bz, dx, dy, dz, shade(base, nx, ny, nz, lit));
  };

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = ox + i * CELL, z = oz + j * CELL;
      const h00 = H[j * (N + 1) + i], h10 = H[j * (N + 1) + i + 1];
      const h01 = H[(j + 1) * (N + 1) + i], h11 = H[(j + 1) * (N + 1) + i + 1];
      const mid = (h10 + h01) / 2;
      const lit = sunlight(x + 10, mid + 1, z + 10);
      const r = hash(cx * N + i, cz * N + j);
      face(x, h00, z, x, h01, z + CELL, x + CELL, h10, z, lit, r);
      face(x + CELL, h10, z, x, h01, z + CELL, x + CELL, h11, z + CELL, lit, (r * 7.3) % 1);

      // Pines: baked into the chunk so they cost no extra draw calls.
      const steep = Math.max(Math.abs(h00 - h11), Math.abs(h10 - h01));
      const wood = theme === 'land' ? landTrees(x + 10, z + 10, r) : r < 0.14 ? 2 : r < 0.42 ? 1 : 0;
      if (wood && steep < 15 && mid > 4 && mid < 290) {
        const count = wood;
        for (let k = 0; k < count; k++) {
          const u = (r * 91.7 + k * 0.47) % 1, v = (r * 53.1 + k * 0.31) % 1;
          const tx = x + u * CELL, tz = z + v * CELL;
          const y0 = h00 + (h10 - h00) * u + (h01 - h00) * v - 1;
          const th = 8 + ((r * 31) % 1) * 9, tw = th * 0.27;
          base.copy(k ? PAL.pine2 : PAL.pine);
          for (let q = 0; q < 4; q++) {
            const a0 = q * 1.5708 + r * 6, a1 = a0 + 1.5708, am = a0 + 0.7854;
            b.tri(tx + Math.cos(a0) * tw, y0, tz + Math.sin(a0) * tw,
              tx + Math.cos(a1) * tw, y0, tz + Math.sin(a1) * tw, tx, y0 + th, tz,
              shade(base, Math.cos(am) * 0.92, 0.38, Math.sin(am) * 0.92, lit));
          }
        }
      }
    }
  }
  if (theme === 'land') drawStructures(b, cx, cz, groundAt, shade);
  const mesh = new THREE.Mesh(b.geometry(), terrainMat);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Solid buildings and bridges near a point (open country only). */
export function hitsBuilding(p: THREE.Vector3, margin: number): boolean {
  if (theme !== 'land') return false;
  const cx = Math.floor(p.x / SIZE), cz = Math.floor(p.z / SIZE);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
    for (const s of structures(cx + i, cz + j))
      if (p.y < s.y + s.h + margin && Math.abs(p.x - s.x) < s.w / 2 + margin && Math.abs(p.z - s.z) < s.d / 2 + margin) return true;
  return false;
}

export const VIEW = 2300;

export class World {
  private chunks = new Map<string, THREE.Mesh>();
  private water: THREE.Mesh;
  private sky: THREE.Mesh;
  private time = { value: 0 };
  private fogNear = { value: 420 };
  private fogFar = { value: VIEW - 60 };

  private glow = new THREE.Color();
  setTheme(next: Theme) {
    if (next === theme) return;
    theme = next;
    for (const m of this.chunks.values()) { this.scene.remove(m); m.geometry.dispose(); }
    this.chunks.clear();
    this.light();
  }
  private light() {
    HAZE.set(theme === 'land' ? '#cfe0e6' : '#f2cda6');
    this.glow.setRGB(...(theme === 'land' ? [0.5, 0.66, 0.7] : [0.75, 0.42, 0.22]) as [number, number, number]);
    (this.scene.fog as THREE.Fog).color.copy(HAZE);
  }

  constructor(private scene: THREE.Scene) {
    scene.fog = new THREE.Fog(HAZE, 420, VIEW - 60);
    this.light();
    const common = { uGlow: { value: this.glow }, uNear: this.fogNear, uFar: this.fogFar, uTime: this.time, uSun: { value: SUN }, uHaze: { value: HAZE } };

    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(3000, 32, 20),
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide, depthWrite: false, uniforms: common,
        vertexShader: `varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
        fragmentShader: `varying vec3 d; uniform vec3 uSun, uHaze; uniform float uTime;
          float h(vec2 p){ return fract(sin(dot(p, vec2(12.9,78.2)))*43758.5); }
          float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
            return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
          void main(){
            vec3 v = normalize(d); float y = max(v.y, 0.);
            vec3 c = mix(uHaze, vec3(.33,.6,.66), smoothstep(.0,.3,y));
            c = mix(c, vec3(.045,.19,.42), smoothstep(.2,.85,y));
            vec2 p = v.xz/(y+.12)*vec2(1.1,2.6) + uTime*.004;
            float cl = n(p)*.55 + n(p*2.3)*.3 + n(p*5.1)*.15;
            c = mix(c, vec3(1.,.9,.78), smoothstep(.52,.8,cl)*.75*smoothstep(.04,.2,y));
            float s = max(dot(v, uSun), 0.);
            c += vec3(1.,.72,.4)*(pow(s,12.)*.22 + pow(s,160.)*.6) + vec3(1.)*smoothstep(.9992,.9996,s);
            gl_FragColor = vec4(c,1.);
            #include <colorspace_fragment>
          }`,
      }));
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;

    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(VIEW * 2, VIEW * 2).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: common,
        vertexShader: `varying vec3 w; void main(){ vec4 p = modelMatrix*vec4(position,1.); w = p.xyz; gl_Position = projectionMatrix*viewMatrix*p; }`,
        fragmentShader: `varying vec3 w; uniform vec3 uSun, uHaze, uGlow; uniform float uTime, uNear, uFar;
          void main(){
            vec3 v = w - cameraPosition; float dist = length(v); v /= dist;
            vec2 p = w.xz*.11; float t = uTime*1.4, k = 1./(1.+dist*.004);
            vec3 n = normalize(vec3(
              (sin(p.x*1.3+p.y*.7+t)+sin(p.x*3.1-p.y*1.9+t*1.7)*.6+sin(p.y*6.3+p.x*4.7-t*2.)*.4)*.09*k, 1.,
              (cos(p.y*1.1-p.x*.6+t*.9)+sin(p.y*2.7+p.x*2.3-t*1.3)*.6+cos(p.x*5.9-p.y*5.2+t*2.)*.4)*.09*k));
            vec3 r = reflect(v, n); r.y = abs(r.y);
            float f = .08 + .8*pow(1.-max(dot(-v,n),0.), 4.);
            vec3 sky = mix(uGlow, vec3(.16,.42,.5), smoothstep(.0,.55,r.y));
            vec3 c = mix(vec3(.01,.16,.17), sky, f);
            c += vec3(1.,.8,.5)*pow(max(dot(r,uSun),0.), 90.)*1.3;
            c = mix(c, uHaze, smoothstep(uNear, uFar, dist));
            gl_FragColor = vec4(c,1.);
            #include <colorspace_fragment>
          }`,
      }));
    this.water.frustumCulled = false;
    scene.add(this.sky, this.water);
  }

  /** Where the haze starts and closes in. No arguments: the normal view. */
  haze(near = 420, far = VIEW - 60) {
    const f = this.scene.fog as THREE.Fog;
    f.near = this.fogNear.value = near;
    f.far = this.fogFar.value = far;
  }

  /** Stream chunks around a point. budget = how many to build in this call. */
  update(pos: THREE.Vector3, yaw: number, dt: number, budget: number) {
    this.time.value += dt;
    this.sky.position.copy(pos);
    this.water.position.set(Math.round(pos.x), 0, Math.round(pos.z));
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const wanted = (cx: number, cz: number, slack: number) => {
      const dx = (cx + 0.5) * SIZE - pos.x, dz = (cz + 0.5) * SIZE - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > VIEW + slack) return -1;
      const ahead = dx * fx + dz * fz;
      return d < (theme === 'land' ? 1350 : 700) + slack || ahead > d * 0.25 - slack ? d : -1;
    };
    for (const [key, m] of this.chunks) {
      const [cx, cz] = key.split(',').map(Number);
      if (wanted(cx, cz, 420) < 0) {
        this.scene.remove(m);
        m.geometry.dispose();
        this.chunks.delete(key);
      }
    }
    const px = Math.floor(pos.x / SIZE), pz = Math.floor(pos.z / SIZE);
    const R = Math.ceil(VIEW / SIZE);
    const queue: [number, number, number][] = [];
    for (let z = pz - R; z <= pz + R; z++)
      for (let x = px - R; x <= px + R; x++) {
        const d = wanted(x, z, 0);
        if (d >= 0 && !this.chunks.has(x + ',' + z)) queue.push([d, x, z]);
      }
    queue.sort((a, b) => a[0] - b[0]);
    for (const [, x, z] of queue.slice(0, budget)) {
      const m = buildChunk(x, z);
      this.chunks.set(x + ',' + z, m);
      this.scene.add(m);
    }
    return queue.length;
  }
}
