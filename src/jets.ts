// The hangar: four aircraft, each built from a few cross-sections and plates.
import * as THREE from 'three';
import { Builder } from './builder';

export interface Jet {
  name: string; role: string; cost: number;
  cruise: number; top: number; turn: number; burner: number; // m/s, m/s, rad/s, seconds of afterburner
  span: number; engines: number[]; nozzle: number; tailZ: number;
  build: (b: Builder, c: Paint) => void;
}
interface Paint { body: THREE.Color; trim: THREE.Color; dark: THREE.Color; glass: THREE.Color; belly: THREE.Color }

const col = (h: string) => new THREE.Color(h);
export const LIVERIES = [
  { name: 'Bare metal', body: '#c9ced0', trim: '#e2472b' },
  { name: 'Signal', body: '#f3c614', trim: '#1d2a33' },
  { name: 'Arctic', body: '#f4f5f2', trim: '#1b7f8c' },
  { name: 'Ember', body: '#33383c', trim: '#ff6a2b' },
];

type P2 = [number, number];
/** Mirrored wing. pts are [x, z]; rise is the height gained per metre of span. */
function wing(b: Builder, pts: P2[], y: number, rise: number, t: number, k: THREE.Color, edge: THREE.Color) {
  for (const m of [1, -1]) {
    const inner = pts[0][0];
    const skin = (o: number) => pts.map(([x, z]) =>
      [x * m, y + (x - inner) * rise + o * (x === inner ? 1 : 0.35), z] as [number, number, number]);
    b.plate(skin(t), skin(-t), k, edge);
  }
}
/** Upright fin. pts are [z, y]; lean tips it outwards. */
function fin(b: Builder, pts: P2[], x: number, lean: number, t: number, k: THREE.Color, edge: THREE.Color) {
  const y0 = pts[0][1];
  const skin = (o: number) => pts.map(([z, y]) =>
    [x + (y - y0) * lean + o, y, z] as [number, number, number]);
  b.plate(skin(t), skin(-t), k, edge);
}
const hull = (c: Paint, trimAt: number[] = []) => (i: number, side: number) =>
  trimAt.includes(i) ? c.trim : side >= 4 ? c.belly : c.body;

export const JETS: Jet[] = [
  {
    name: 'Swift', role: 'All-rounder', cost: 0,
    cruise: 165, top: 352, turn: 1.0, burner: 5, span: 4.9, engines: [0], nozzle: 0.8, tailZ: 7.6,
    build(b, c) {
      b.loft(0, [[-8.4, -0.1, 0.05, 0.05], [-7, 0, 0.8, 0.75], [-4.6, 0.1, 1.35, 1.4], [-1.5, 0.1, 1.9, 1.7], [4, 0.1, 1.9, 1.6], [7, 0.1, 1.5, 1.4]], hull(c, [0]));
      b.loft(0, [[7, 0.1, 1.5, 1.4], [7.9, 0.1, 1.25, 1.2]], () => c.dark);
      b.loft(0, [[-5.4, 0.6, 0.1, 0.1], [-4.2, 0.95, 0.85, 0.9], [-2.6, 0.95, 0.8, 0.8], [-0.8, 0.7, 0.2, 0.3]], () => c.glass);
      b.loft(0, [[-2.6, -0.95, 1.3, 0.7], [1.5, -0.7, 1.3, 0.7], [3, -0.5, 0.4, 0.3]], () => c.belly);
      b.box(0, -0.95, -2.64, 0.95, 0.5, 0.1, c.dark);
      wing(b, [[0.8, -1.8], [4.9, 1.9], [4.9, 3.1], [0.8, 3.4]], 0.05, 0, 0.12, c.body, c.trim);
      wing(b, [[0.6, 5], [2.9, 6.6], [2.9, 7.5], [0.6, 7.2]], 0.1, -0.05, 0.08, c.body, c.trim);
      fin(b, [[3.6, 0.8], [6.3, 3.6], [7.5, 3.6], [7.1, 0.8]], 0, 0, 0.09, c.trim, c.body);
    },
  },
  {
    name: 'Kestrel', role: 'Agile delta', cost: 40000,
    cruise: 172, top: 360, turn: 1.3, burner: 4.6, span: 5.2, engines: [0], nozzle: 0.85, tailZ: 7.2,
    build(b, c) {
      b.loft(0, [[-8, -0.05, 0.05, 0.05], [-6.4, 0, 0.9, 0.8], [-4, 0.1, 1.4, 1.5], [0, 0.1, 2.1, 1.7], [6.4, 0.1, 1.7, 1.5]], hull(c));
      b.loft(0, [[6.4, 0.1, 1.6, 1.45], [7.5, 0.1, 1.3, 1.25]], () => c.dark);
      b.loft(0, [[-5.2, 0.65, 0.1, 0.1], [-3.9, 1.05, 0.85, 0.95], [-2.4, 1.05, 0.8, 0.8], [-0.4, 0.8, 0.2, 0.3]], () => c.glass);
      for (const x of [-1, 1]) {
        b.loft(x, [[-2.6, -0.1, 0.75, 1.1], [2, 0, 0.7, 1]], () => c.body);
        b.box(x, -0.1, -2.64, 0.55, 0.85, 0.08, c.dark);
      }
      wing(b, [[0.9, -2], [5.2, 5], [5.2, 5.8], [0.9, 6.1]], -0.1, 0, 0.13, c.body, c.trim);
      wing(b, [[1, -3.9], [2.9, -2.5], [2.9, -2], [1, -2.4]], 0.55, 0.06, 0.07, c.trim, c.trim);
      fin(b, [[2.4, 0.8], [5.9, 3.9], [6.9, 3.9], [6.5, 0.8]], 0, 0, 0.09, c.trim, c.body);
    },
  },
  {
    name: 'Lancer', role: 'Interceptor', cost: 120000,
    cruise: 190, top: 430, turn: 0.95, burner: 6.4, span: 4, engines: [0], nozzle: 1, tailZ: 9,
    build(b, c) {
      b.loft(0, [[-10.8, 0, 0.04, 0.04], [-9, 0, 0.5, 0.5], [-6, 0.1, 1.2, 1.25], [-2, 0.1, 1.5, 1.5], [3, 0.1, 1.9, 1.8], [8, 0.1, 1.9, 1.8]], hull(c, [0, 1]));
      b.loft(0, [[8, 0.1, 1.9, 1.8], [9.3, 0.1, 1.55, 1.5]], () => c.dark);
      b.loft(0, [[-7, 0.6, 0.1, 0.1], [-5.8, 0.9, 0.7, 0.75], [-4, 0.9, 0.65, 0.7], [-1, 0.75, 0.2, 0.3]], () => c.glass);
      for (const x of [-1.05, 1.05]) {
        b.loft(x, [[-1.8, 0.1, 0.1, 0.1], [-1, 0.1, 0.8, 1.2], [4, 0.1, 0.7, 1.2], [6, 0.1, 0.2, 0.5]], () => c.body);
      }
      wing(b, [[1.2, 0.4], [4, 3.6], [4, 4.8], [1.2, 5]], 0, -0.06, 0.1, c.body, c.trim);
      wing(b, [[0.8, 6], [2.7, 8], [2.7, 8.9], [0.8, 8.6]], -0.1, 0, 0.08, c.trim, c.trim);
      fin(b, [[3.4, 0.9], [7.4, 4.3], [9, 4.3], [8.4, 0.9]], 0, 0, 0.1, c.trim, c.body);
    },
  },
  {
    name: 'Atlas', role: 'Heavy twin', cost: 300000,
    cruise: 182, top: 400, turn: 1.15, burner: 8.5, span: 6.6, engines: [-1.15, 1.15], nozzle: 0.95, tailZ: 8.6,
    build(b, c) {
      b.loft(0, [[-9.8, -0.1, 0.05, 0.05], [-8, 0, 1, 0.95], [-5, 0.25, 1.6, 1.7], [-1, 0.3, 2, 1.6], [5, 0.2, 1.6, 0.9], [8, 0.1, 0.3, 0.3]], hull(c, [0]));
      for (const x of [-1.15, 1.15]) {
        b.loft(x * 1.15, [[-3.2, -0.15, 1.35, 1.5], [1, -0.1, 1.6, 1.6], [7.4, 0, 1.55, 1.5]], (_, s) => (s >= 4 ? c.belly : c.body));
        b.loft(x, [[7.4, 0, 1.5, 1.45], [8.8, 0, 1.25, 1.2]], () => c.dark);
        b.box(x * 1.15, -0.15, -3.24, 1, 1.1, 0.08, c.dark);
      }
      b.loft(0, [[-6.8, 0.85, 0.1, 0.1], [-5.4, 1.3, 0.95, 1], [-3, 1.35, 0.9, 0.9], [-0.6, 1, 0.2, 0.3]], () => c.glass);
      wing(b, [[1.4, -3], [6.6, 2], [6.6, 3.6], [1.4, 4.6]], 0.1, 0, 0.14, c.body, c.trim);
      wing(b, [[1.8, 6], [4.5, 8], [4.5, 9.2], [1.8, 8.9]], 0, 0, 0.09, c.body, c.trim);
      for (const s of [1, -1])
        fin(b, [[4, 0.6], [6.6, 3.8], [7.9, 3.8], [7.7, 0.6]], 1.8 * s, 0.22 * s, 0.09, c.trim, c.body);
    },
  },
];

const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, fog: false });
const makeFlame = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  uniforms: { uHeat: { value: 0 }, uTime: { value: 0 } },
  vertexShader: `varying float v; void main(){ v = position.z; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `varying float v; uniform float uHeat, uTime;
    void main(){ float d = .75 + .25*sin(v*38. - uTime*60.);
      vec3 c = mix(vec3(1.,.95,.8), mix(vec3(1.,.42,.1), vec3(.45,.5,1.), uHeat*.35), smoothstep(0.,.55,v));
      gl_FragColor = vec4(c*d, (1.-v)*(.3+.25*uHeat)); }`,
});

export class JetModel extends THREE.Group {
  private body = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  private flames: THREE.Mesh[] = [];
  private flameMat = makeFlame();
  jet!: Jet;

  constructor() {
    super();
    this.rotation.order = 'YXZ';
    this.add(this.body);
  }

  fit(index: number, livery: number) {
    const jet = (this.jet = JETS[index]);
    const l = LIVERIES[livery];
    const b = new Builder();
    const body = col(l.body);
    jet.build(b, { body, trim: col(l.trim), dark: col('#24282b'), glass: col('#123c4a'), belly: body.clone().multiplyScalar(0.72) });
    this.body.geometry.dispose();
    this.body.geometry = b.geometry();
    this.flames.forEach((f) => { f.geometry.dispose(); this.remove(f); });
    this.flames = jet.engines.map((x) => {
      const f = new THREE.Mesh(new THREE.ConeGeometry(jet.nozzle * 0.62, 1, 10, 6, true).rotateX(Math.PI / 2).translate(0, 0, 0.5), this.flameMat);
      f.position.set(x, 0.05, jet.tailZ);
      this.add(f);
      return f;
    });
  }

  burn(heat: number, t: number) {
    this.flameMat.uniforms.uHeat.value = heat;
    this.flameMat.uniforms.uTime.value = t;
    for (const f of this.flames) f.scale.set(1, 1, 1.6 + heat * 8 + Math.sin(t * 71) * (0.15 + heat * 0.5));
  }
}
