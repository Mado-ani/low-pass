// Particles, wingtip vapour and the Mach cone.
import * as THREE from 'three';

const MAX = 1000;
export class Particles {
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private size = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private span = new Float32Array(MAX).fill(1);
  private grow = new Float32Array(MAX);
  private head = 0;
  private geo = new THREE.BufferGeometry();
  private uScale = { value: 600 };

  constructor(scene: THREE.Scene) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('tint', new THREE.BufferAttribute(this.col, 4));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    const pts = new THREE.Points(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uScale: this.uScale },
      vertexShader: `attribute vec4 tint; attribute float size; uniform float uScale; varying vec4 c;
        void main(){ c = tint; vec4 p = modelViewMatrix*vec4(position,1.); gl_Position = projectionMatrix*p; gl_PointSize = min(size*uScale/max(-p.z,1.), 260.); }`,
      fragmentShader: `varying vec4 c; void main(){ float d = length(gl_PointCoord-.5); if (d>.5||c.a<=0.) discard;
        gl_FragColor = vec4(c.rgb, c.a*smoothstep(.5,.18,d));
        #include <colorspace_fragment>
      }`,
    }));
    pts.frustumCulled = false;
    scene.add(pts);
  }
  scale(h: number) { this.uScale.value = h; }

  emit(p: THREE.Vector3, v: THREE.Vector3, spread: number, c: THREE.Color, size: number, life: number, grow = 0) {
    const i = this.head; this.head = (i + 1) % MAX;
    const r = () => (Math.random() - 0.5) * 2 * spread;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x + r(), v.y + r(), v.z + r()], i * 3);
    this.col.set([c.r, c.g, c.b, 1], i * 4);
    this.size[i] = size; this.life[i] = this.span[i] = life; this.grow[i] = grow;
  }

  update(dt: number) {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) { this.col[i * 4 + 3] = 0; continue; }
      this.life[i] -= dt;
      const k = Math.exp(-dt * 1.6);
      for (let a = 0; a < 3; a++) { this.pos[i * 3 + a] += this.vel[i * 3 + a] * dt; this.vel[i * 3 + a] *= k; }
      this.vel[i * 3 + 1] -= 9 * dt;
      this.size[i] += this.grow[i] * dt;
      this.col[i * 4 + 3] = Math.max(0, this.life[i] / this.span[i]) * 0.85;
    }
    for (const n of ['position', 'tint', 'size']) this.geo.attributes[n].needsUpdate = true;
  }
}

/** Cannon rounds: bright streaks that fly straight and fade out. */
export class Tracers {
  private shots: { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; t: number }[] = [];
  private mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private one = new THREE.Vector3(1, 1, 1);
  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.28, 0.28, 16), new THREE.MeshBasicMaterial({ color: '#ffe36b', fog: false }), 60);
    this.mesh.frustumCulled = false; this.mesh.count = 0;
    scene.add(this.mesh);
  }
  fire(from: THREE.Vector3, dir: THREE.Vector3, speed: number) {
    if (this.shots.length >= 60) this.shots.shift();
    this.shots.push({ p: from.clone().addScaledVector(dir, 14), v: dir.clone().multiplyScalar(speed + 750), q: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir), t: 0.9 });
  }
  update(dt: number) {
    for (const s of this.shots) { s.t -= dt; s.p.addScaledVector(s.v, dt); }
    this.shots = this.shots.filter((s) => s.t > 0);
    this.shots.forEach((s, i) => this.mesh.setMatrixAt(i, this.m.compose(s.p, s.q, this.one)));
    this.mesh.count = this.shots.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const LEN = 40;
export class Trail {
  private pts: { p: THREE.Vector3; side: THREE.Vector3; a: number }[] = [];
  private pos = new Float32Array(LEN * 6);
  private alpha = new Float32Array(LEN * 2);
  private geo = new THREE.BufferGeometry();
  constructor(scene: THREE.Scene) {
    const idx: number[] = [];
    for (let i = 0; i < LEN - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    this.geo.setIndex(idx);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('a', new THREE.BufferAttribute(this.alpha, 1));
    const m = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `attribute float a; varying float v; void main(){ v=a; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying float v; void main(){ gl_FragColor=vec4(1.,.98,.95,v); }`,
    }));
    m.frustumCulled = false;
    scene.add(m);
  }
  clear() { this.pts = []; }
  update(tip: THREE.Vector3, side: THREE.Vector3, strength: number, dt: number) {
    for (const q of this.pts) q.a *= Math.exp(-dt * 2.2);
    this.pts.unshift({ p: tip.clone(), side: side.clone(), a: strength });
    if (this.pts.length > LEN) this.pts.pop();
    for (let i = 0; i < LEN; i++) {
      const q = this.pts[Math.min(i, this.pts.length - 1)], w = 0.1 + i * 0.018;
      this.pos.set([q.p.x - q.side.x * w, q.p.y - q.side.y * w, q.p.z - q.side.z * w,
        q.p.x + q.side.x * w, q.p.y + q.side.y * w, q.p.z + q.side.z * w], i * 6);
      this.alpha[i * 2] = this.alpha[i * 2 + 1] = q.a * (1 - i / LEN);
    }
    this.geo.attributes.position.needsUpdate = this.geo.attributes.a.needsUpdate = true;
  }
}

/** The disc of condensation that flashes as the jet goes supersonic. */
export class MachCone {
  private t = 1;
  private mat = new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false });
  private mesh = new THREE.Mesh(new THREE.ConeGeometry(1, 0.5, 32, 1, true).rotateX(-Math.PI / 2), this.mat);
  constructor(parent: THREE.Object3D) { parent.add(this.mesh); this.mesh.visible = false; }
  fire() { this.t = 0; }
  update(dt: number) {
    this.t += dt * 1.9;
    this.mesh.visible = this.t < 1;
    this.mesh.scale.setScalar(3 + this.t * 9);
    this.mesh.position.z = this.t * 5;
    this.mat.opacity = 0.6 * (1 - this.t);
  }
}
