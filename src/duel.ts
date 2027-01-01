// Two-player race: pairing, start, the rival's jet, and rockets.
import * as THREE from 'three';
import { Tracers, type Particles } from './fx';
import { JetModel } from './jets';
import { connect, type Link, type Other, type PlayerState } from './link';

export const RACE = { gates: 16, countdown: 3, startAmmo: 2, maxAmmo: 3, gatesPerRocket: 2 };
/** Rockets are unguided: they fly straight from the nose and hit only what they reach. */
export const ROCKET = { boost: 400, life: 3.2, radius: 17, gap: 0.45 };

export const FIGHT = {
  kills: 3, limit: 240, countdown: 3, start: 1900,
  reach: 850, cone: 0.9925, perSecond: 30, // cannon: metres, cosine of the aiming cone, damage
  rocket: 55, maxAmmo: 4, reload: 6,
};

export interface Hooks {
  start(seed: number, host: boolean, mode: number): void;
  damaged(points: number): void;
  incoming(): void;
  struck(): void;
  dodged(): void;
  landed(hit: boolean): void; // my rocket hit, or only just missed
  solid(p: THREE.Vector3): boolean; // ground, bridge or building
  rivalGone(): void;
}

interface Rocket { mesh: THREE.Group; v: THREE.Vector3; t: number; mine: boolean; gap: THREE.Vector3; best: number }
const SMOKE = new THREE.Color('#f4efe6'), FIRE = new THREE.Color('#ff8a2a');
const still = new THREE.Vector3();

export class Duel {
  link: Link | null = null;
  state: PlayerState;
  rival: Other | null = null;
  host = false;
  crowded = false;
  clock = 0;          // seconds since "go"; negative in the countdown
  ammo = 1;
  wins = [0, 0];
  model = new JetModel();
  private lastGo = 0;
  private wait = 0;
  private aim = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private seenN = -1;
  private look = '';
  private counts = { shot: 0, hit: 0, dodge: 0 };
  private rockets: Rocket[] = [];
  private lastShot = 0;
  private closing = new THREE.Vector3();
  private tracers: Tracers;
  private gunWait = [0, 0];
  private reload = 0;
  playing = 0; // mode of the match under way
  onTarget = false;
  private wasUp = true;

  constructor(private scene: THREE.Scene, private sparks: Particles, private hooks: Hooks, look: [number, number]) {
    this.state = { n: 0, j: Date.now(), ready: false, mode: 0, go: null, rk: [0, 0, 0, 0, 0, 0, 0], gun: false, dmg: 0, hp: 100, dead: 0, racing: false, p: [0, 0, 0, 0, 0, 0, 0, 0], up: true, shot: 0, hit: 0, dodge: 0, fin: 0, look };
    this.model.visible = false;
    scene.add(this.model);
    this.tracers = new Tracers(scene);
  }

  async open() { this.link = await connect(); this.push(); }
  close() { this.link?.send(null); this.link = null; this.clear(); this.scene.remove(this.model); }
  ready() { this.state.ready = true; this.push(); }

  private push() { this.state.n++; this.link?.send({ ...this.state }); }

  get fight() { return this.state.racing && this.playing === 1; }
  /** What the lobby shows: the host chooses. */
  get choice() { return this.rival && !this.host ? this.rival.s.mode : this.state.mode; }
  choose(mode: number) { this.state.mode = mode; this.push(); }

  /** The cannon fires by itself while the rival is inside the sight. */
  cannon(dt: number, pos: THREE.Vector3, fwd: THREE.Vector3, speed: number, able: boolean): boolean {
    this.onTarget = false;
    if (able && this.flying && this.clock > 0) {
      this.aim.subVectors(this.model.position, pos);
      const d = this.aim.length();
      // Close in, a jet fills more of the sight, so the cone opens up.
      const cone = Math.min(FIGHT.cone, Math.cos(Math.atan(16 / Math.max(d, 20))));
      if (d < FIGHT.reach && this.aim.dot(fwd) / d > cone) {
        this.onTarget = true;
        this.state.dmg = Math.round((this.state.dmg + FIGHT.perSecond * dt * (d < 400 ? 1 : 0.6)) * 100) / 100;
        if (Math.random() < dt * 14) this.sparks.emit(this.model.position, still, 12, FIRE, 2.2, 0.3, 2);
        this.aim.normalize();
        if ((this.gunWait[0] -= dt) <= 0) { this.gunWait[0] = 0.075; this.tracers.fire(pos, this.aim, speed); this.state.gun = true; return true; }
      }
    }
    if (!this.onTarget) this.state.gun = false;
    return false;
  }

  /** Distance along the course, for the 1st / 2nd readout. */
  get rivalAt() { return -this.model.position.z; }
  get flying() { return this.state.racing && !!this.rival && this.model.visible; }
  /** Where to point the nose so that a rocket fired now meets the rival, or null if out of reach. */
  lead(pos: THREE.Vector3, speed: number, out: THREE.Vector3): boolean {
    if (!this.flying || this.clock < 1) return false;
    const v = speed + ROCKET.boost;
    out.copy(this.model.position);
    for (let i = 0; i < 5; i++) {
      const t = Math.max(0, out.distanceTo(pos) - 10) / v; // measured before out moves
      out.copy(this.model.position).addScaledVector(this.vel, t);
    }
    return out.distanceTo(pos) < v * ROCKET.life * 0.9;
  }
  /** True when the nose is on that point. */
  lined(pos: THREE.Vector3, fwd: THREE.Vector3, speed: number): boolean {
    if (!this.lead(pos, speed, this.aim)) return false;
    const d = this.aim.sub(pos).length(), along = this.aim.dot(fwd);
    return along > 0 && Math.sqrt(Math.max(0, d * d - along * along)) < ROCKET.radius;
  }
  fire(pos: THREE.Vector3, fwd: THREE.Vector3, speed: number): boolean {
    if (this.ammo < 1 || this.clock < 1 || this.clock - this.lastShot < ROCKET.gap) return false;
    this.ammo--; this.reload = 0; this.lastShot = this.clock;
    const v = speed + ROCKET.boost;
    this.state.shot++;
    this.state.rk = [pos.x, pos.y - 1.5, pos.z, fwd.x, fwd.y, fwd.z, v].map((n) => Math.round(n * 1e4) / 1e4);
    this.launch(this.state.rk, true);
    this.push();
    return true;
  }

  private launch(rk: number[], mine: boolean) {
    const mesh = new THREE.Group();
    const part = (g: THREE.BufferGeometry, color: string) => mesh.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, fog: false })));
    part(new THREE.CylinderGeometry(0.55, 0.55, 6, 8).rotateX(Math.PI / 2), '#f7f4ec');
    part(new THREE.ConeGeometry(0.55, 2, 8).rotateX(Math.PI / 2).translate(0, 0, 4), '#e2472b');
    part(new THREE.BoxGeometry(3, 0.15, 1.4).translate(0, 0, -2.4), '#e2472b');
    part(new THREE.BoxGeometry(0.15, 3, 1.4).translate(0, 0, -2.4), '#e2472b');
    part(new THREE.ConeGeometry(0.9, 6, 8).rotateX(-Math.PI / 2).translate(0, 0, -6), '#ffc14a');
    const v = new THREE.Vector3(rk[3], rk[4], rk[5]).normalize();
    mesh.position.set(rk[0], rk[1], rk[2]).addScaledVector(v, 10);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v);
    v.multiplyScalar(Math.min(1200, Math.max(200, rk[6])));
    if (!mine) mesh.scale.setScalar(1.8); // easier to spot, above all in the mirror
    this.scene.add(mesh);
    this.rockets.push({ mesh, v, t: 0, mine, gap: new THREE.Vector3(1e6, 0, 0), best: 1e6 });
  }
  private remove(q: Rocket) {
    this.scene.remove(q.mesh);
    for (const m of q.mesh.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.rockets = this.rockets.filter((e) => e !== q);
  }

  private fly(dt: number, pos: THREE.Vector3) {
    for (const q of [...this.rockets]) {
      const p = q.mesh.position, from = this.closing.copy(p);
      q.t += dt;
      p.addScaledVector(q.v, dt);
      const steps = Math.ceil((q.v.length() * dt) / 9);
      if (!q.mine || q.t > 0.1) for (let i = 0; i < steps; i++) this.sparks.emit(this.aim.lerpVectors(from, p, i / steps).addScaledVector(q.v, -0.014), still, 1, i % 4 ? SMOKE : FIRE, 2.4, 1.1, 2.6);
      if (!q.mine && this.state.up) {
        // Nearest the two came during this frame, both moving.
        const was = q.gap.clone(), now = q.gap.subVectors(p, pos);
        if (was.x < 1e5) {
          const step = this.aim.subVectors(now, was), l = step.lengthSq();
          const u = l > 0 ? Math.min(1, Math.max(0, -was.dot(step) / l)) : 0;
          q.best = Math.min(q.best, was.addScaledVector(step, u).length());
        }
        if (q.best < ROCKET.radius) { // this device flies the target, so it decides
          this.state.hit++; this.blast(pos, 30); this.remove(q); this.hooks.struck(); this.push();
          continue;
        }
        if (q.best < 70 && now.length() > q.best + 40) { q.best = 1e6; q.gap.set(1e6, 0, 0); q.t = Math.max(q.t, ROCKET.life - 0.6); this.state.dodge++; this.hooks.dodged(); }
      }
      if (q.t > ROCKET.life || this.hooks.solid(p)) { this.blast(p, q.t > ROCKET.life ? 8 : 26); this.remove(q); }
    }
  }
  private clear() {
    this.tracers.update(9);
    for (const q of this.rockets) this.remove(q);
  }

  private begin(go: [number, number, number]) {
    this.lastGo = go[0]; this.playing = go[2];
    const r = this.rival!.s;
    Object.assign(this.state, { ready: false, racing: true, up: true, fin: 0, shot: 0, hit: 0, dodge: 0, gun: false, dmg: 0, hp: 100, dead: 0 });
    this.hurt = 0;
    // The rival may still be showing last race's numbers, so count from there.
    this.counts = { shot: r.racing ? r.shot : 0, hit: 0, dodge: 0 };
    this.model.position.set(0, 0, 1000);
    this.clock = -RACE.countdown; this.ammo = this.playing ? FIGHT.maxAmmo : RACE.startAmmo; this.reload = 0; this.lastShot = -9; this.seenN = -1; this.wasUp = true;
    this.clear();
    this.hooks.start(go[1], this.host, go[2]);
    this.push();
  }
  end() {
    Object.assign(this.state, { racing: false, go: null, ready: false, gun: false });
    this.model.visible = false; this.clear(); this.push();
  }

  /** mine: my jet's numbers, or null outside a race. */
  tick(dt: number, mine: number[] | null, pos: THREE.Vector3) {
    if (!this.link) return;
    this.wait -= dt;
    if (mine) this.state.p = mine.map((v) => Math.round(v * 1000) / 1000);
    if (this.wait <= 0) { this.wait = this.state.racing ? 1 / 15 : 0.7; this.push(); }

    // Pair the two who have been here longest; the first of them hosts.
    const key = (j: number, id: string) => String(j).padStart(16, '0') + id;
    const others = this.link.others();
    if (this.state.racing) {
      const id: string | undefined = this.rival?.id;
      const now = others.find((o) => o.id === id);
      if (now) this.rival = now;
      const quit = now && this.clock > 4 && !now.s.racing && !now.s.fin;
      if (!this.link.alive() || !now || quit) { this.hooks.rivalGone(); return; }
      this.clock += dt;
      this.follow(dt, pos);
      return;
    }
    const meKey = key(this.state.j, this.link.me);
    const sorted = others.sort((a, b) => (key(a.s.j, a.id) < key(b.s.j, b.id) ? -1 : 1));
    const before = sorted.filter((o) => key(o.s.j, o.id) < meKey).length;
    this.crowded = before > 1;
    this.host = before === 0;
    this.rival = this.crowded ? null : sorted[0] ?? null;
    if (!this.rival || !this.state.ready) return;
    if (this.host && this.rival.s.ready) {
      this.state.go = [Math.floor(Math.random() * 1e9) + 1, 1 + Math.floor(Math.random() * 1e6), this.state.mode];
      this.begin(this.state.go);
    } else if (!this.host && this.rival.s.go && this.rival.s.go[0] !== this.lastGo) this.begin(this.rival.s.go);
  }

  private hurt = 0; // rival's damage counter already taken
  private follow(dt: number, pos: THREE.Vector3) {
    const { s, at } = this.rival!, m = this.model;
    this.tracers.update(dt);
    if (!s.racing) { m.visible = false; return; } // still loading the course
    if (this.playing) {
      if (this.ammo < FIGHT.maxAmmo && (this.reload += dt) > FIGHT.reload) { this.ammo++; this.reload = 0; }
      if (s.dmg > this.hurt) { const d = s.dmg - this.hurt; this.hurt = s.dmg; this.hooks.damaged(d); }
      if (s.gun && s.up && (this.gunWait[1] -= dt) <= 0) { this.gunWait[1] = 0.075; this.tracers.fire(m.position, this.aim.subVectors(pos, m.position).normalize(), s.p[6]); }
    }
    const look = s.look.join();
    if (look !== this.look) { this.look = look; m.fit(s.look[0], s.look[1] === this.state.look[1] ? (s.look[1] + 1) % 4 : s.look[1]); }
    const [x, y, z, yaw, pitch, roll, v, heat] = s.p;
    this.vel.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(v);
    const age = Math.min(0.5, (performance.now() - at) / 1000);
    this.aim.set(x, y, z).addScaledVector(this.vel, age);
    if (this.seenN < 0 || m.position.distanceTo(this.aim) > 250) m.position.copy(this.aim);
    else m.position.addScaledVector(this.vel, dt).lerp(this.aim, 1 - Math.exp(-dt * 7));
    this.seenN = s.n;
    const k = 1 - Math.exp(-dt * 10);
    m.rotation.x += (pitch - m.rotation.x) * k;
    m.rotation.y += (yaw - m.rotation.y) * k;
    m.rotation.z += (roll - m.rotation.z) * k;
    m.burn(Math.min(1, Math.max(0, heat)), this.clock);
    if (this.wasUp && !s.up) this.blast(m.position, 40);
    this.wasUp = s.up;
    m.visible = s.up;

    if (s.shot > this.counts.shot) { this.counts.shot = s.shot; this.launch(s.rk, false); this.hooks.incoming(); }
    if (s.hit > this.counts.hit) { this.counts.hit = s.hit; this.blast(m.position, 30); const q = this.rockets.filter((e) => e.mine).sort((e, g) => e.mesh.position.distanceTo(m.position) - g.mesh.position.distanceTo(m.position))[0]; if (q) this.remove(q); this.hooks.landed(true); }
    if (s.dodge > this.counts.dodge) { this.counts.dodge = s.dodge; this.hooks.landed(false); }

    this.fly(dt, pos);
  }
  /** A rocket is on its way and will pass close by if I hold this course. */
  threat(pos: THREE.Vector3, mine: THREE.Vector3): boolean {
    return this.rockets.some((q) => {
      if (q.mine) return false;
      const d = this.aim.subVectors(q.mesh.position, pos), v = this.closing.subVectors(q.v, mine), t = -d.dot(v) / v.lengthSq();
      return t > 0 && t < 3 && d.addScaledVector(v, t).length() < 60;
    });
  }

  private blast(at: THREE.Vector3, n: number) {
    for (let i = 0; i < n; i++) this.sparks.emit(at, still, 30, i % 3 ? FIRE : SMOKE, 3 + Math.random() * 5, 0.4 + Math.random() * 0.6, 5);
  }
}
