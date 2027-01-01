// The rear-view mirror and the map.
import * as THREE from 'three';
import type { Stop } from './course';
import { ARENA, landPicture } from './land';
import { canyonWidth, clamp, pathX, World } from './world';

/** A second, backwards view drawn into the #mirror frame. */
export class Mirror {
  readonly camera = new THREE.PerspectiveCamera(24, 3.6, 1, 3500);
  private target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
  private scene = new THREE.Scene();
  private flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private box = { x: 0, y: 0, w: 0, h: 0 };
  private odd = false;

  constructor(private frame: HTMLElement) {
    const g = new THREE.PlaneGeometry(2, 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i)); // left and right swap, as in a real mirror
    this.scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: this.target.texture, depthTest: false })));
  }

  measure(ratio: number) {
    const r = this.frame.getBoundingClientRect(), b = 2;
    this.box = { x: r.left + b, y: innerHeight - r.bottom + b, w: r.width - b * 2, h: r.height - b * 2 };
    if (this.box.w <= 0) return;
    this.target.setSize(Math.round(this.box.w * ratio * 1.3), Math.round(this.box.h * ratio * 1.3));
    this.camera.aspect = this.box.w / this.box.h;
    this.camera.updateProjectionMatrix();
  }

  private open = false;
  aim(pos: THREE.Vector3, yaw: number, open: boolean) {
    if (open !== this.open) { // a taller, lower view when there is country below
      this.open = open;
      this.camera.fov = open ? 36 : 24;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.set(pos.x, pos.y + 3, pos.z);
    this.camera.rotation.set(open ? -0.13 : -0.03, yaw + Math.PI, 0, 'YXZ');
    this.camera.updateMatrixWorld();
  }

  /** Before the main view. Every other frame is enough for a mirror. */
  capture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, world: World) {
    this.odd = !this.odd;
    if (this.box.w <= 0 || this.odd) return;
    if (this.open) world.haze(300, 1340); else world.haze(120, 690); // the land further back has already been dropped
    renderer.setRenderTarget(this.target);
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(null);
    world.haze();
  }

  /** After the main view. */
  show(renderer: THREE.WebGLRenderer) {
    const { x, y, w, h } = this.box;
    if (w <= 0) return;
    renderer.autoClear = false;
    renderer.setViewport(x, y, w, h);
    renderer.render(this.scene, this.flat);
    renderer.setViewport(0, 0, innerWidth, innerHeight);
    renderer.autoClear = true;
  }

  private p = new THREE.Vector3();
  /** Where a point shows in the mirror, 0..1 each way, or null if it is not in it. */
  find(at: THREE.Vector3): [number, number] | null {
    this.p.copy(at).project(this.camera);
    if (this.p.z > 1 || Math.abs(this.p.x) > 0.95 || Math.abs(this.p.y) > 1) return null;
    return [(1 - this.p.x) / 2, (1 - this.p.y) / 2];
  }
}

export interface Blip { x: number; z: number; yaw: number }

/** Heading-up map. It zooms out by itself to keep the rival on it. */
export class ChartMap {
  private ctx: CanvasRenderingContext2D;
  private range = 1100;
  private anchor = 0.72;
  constructor(private el: HTMLCanvasElement) { this.ctx = el.getContext('2d')!; }

  draw(me: Blip, rival: Blip | null, stops: Stop[], next: number, finish: number) {
    const c = this.ctx, d = Math.min(2, devicePixelRatio || 1);
    const W = this.el.clientWidth, H = this.el.clientHeight;
    if (!W) return;
    if (this.el.width !== Math.round(W * d)) { this.el.width = Math.round(W * d); this.el.height = Math.round(H * d); }
    c.setTransform(d, 0, 0, d, 0, 0);
    const cos = Math.cos(me.yaw), sin = Math.sin(me.yaw);
    const ahead = rival ? -(rival.x - me.x) * sin - (rival.z - me.z) * cos : 0;
    const gap = rival ? Math.hypot(rival.x - me.x, rival.z - me.z) : 0;
    this.range += (clamp(gap * 1.7, 1100, 9000) - this.range) * 0.06;
    this.anchor += ((ahead < -60 ? 0.36 : 0.72) - this.anchor) * 0.06;
    const k = H / this.range, cx = W / 2, cy = H * this.anchor;
    const at = (x: number, z: number): [number, number] => {
      const dx = x - me.x, dz = z - me.z;
      return [cx + (dx * cos - dz * sin) * k, cy + (dx * sin + dz * cos) * k];
    };

    // See-through ground; the arrows and gates stay solid.
    c.clearRect(0, 0, W, H);
    c.globalAlpha = 0.45;
    c.fillStyle = '#7a3a24';
    c.fillRect(0, 0, W, H);
    c.globalAlpha = 0.6;
    const s = -me.z, step = this.range / 26;
    c.lineJoin = 'round';
    for (const [wide, colour] of [[2.3, '#8a9a3f'], [1.16, '#2f8f97']] as const) {
      c.beginPath();
      for (let q = s - this.range; q <= s + this.range; q += step) c.lineTo(...at(pathX(q), -q));
      c.strokeStyle = colour;
      c.lineWidth = Math.max(wide > 2 ? 7 : 3.5, canyonWidth(s) * wide * k);
      c.stroke();
    }
    c.globalAlpha = 1;
    if (finish && Math.abs(finish - s) < this.range) {
      const [x, y] = at(pathX(finish), -finish);
      c.fillStyle = '#fff'; c.fillRect(x - 11, y - 2, 22, 4);
    }
    stops.forEach((p, i) => {
      if (i < next) return;
      const [x, y] = at(p.cx, -p.s);
      c.fillStyle = '#eaff2e';
      c.beginPath(); c.arc(x, y, i === next ? 3.6 : 2, 0, 7); c.fill();
    });
    if (rival) {
      let [x, y] = at(rival.x, rival.z);
      x = clamp(x, 9, W - 9); y = clamp(y, 9, H - 9);
      this.arrow(x, y, me.yaw - rival.yaw, '#ff5a36');
    }
    this.arrow(cx, cy, 0, '#fff');
  }

  private land: HTMLCanvasElement | null = null;
  /** The dogfight map: the country from above, centred on you. */
  field(me: Blip, rival: Blip | null) {
    const c = this.ctx, d = Math.min(2, devicePixelRatio || 1), span = 4400;
    const W = this.el.clientWidth, H = this.el.clientHeight;
    if (!W) return;
    this.land ??= landPicture(span);
    if (this.el.width !== Math.round(W * d)) { this.el.width = Math.round(W * d); this.el.height = Math.round(H * d); }
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, W, H);
    const gap = rival ? Math.hypot(rival.x - me.x, rival.z - me.z) : 0;
    this.range += (clamp(gap * 2.5, 2600, 9000) - this.range) * 0.06;
    const k = H / this.range, cx = W / 2, cy = H * 0.55, cos = Math.cos(me.yaw), sin = Math.sin(me.yaw);
    c.save();
    c.translate(cx, cy); c.rotate(me.yaw); c.scale(k, k); c.translate(-me.x, -me.z);
    c.globalAlpha = 0.66;
    c.fillStyle = '#4b6f38';
    c.fillRect(-20000, -20000, 40000, 20000 - span); c.fillRect(-20000, span, 40000, 20000);
    c.fillRect(-20000, -span, 20000 - span, span * 2); c.fillRect(span, -span, 20000, span * 2);
    c.drawImage(this.land, -span, -span, span * 2, span * 2);
    c.globalAlpha = 0.9;
    c.strokeStyle = '#fff7ea'; c.lineWidth = 1.5 / k; c.setLineDash([6 / k, 5 / k]);
    c.beginPath(); c.arc(0, 0, ARENA, 0, 7); c.stroke();
    c.restore();
    if (rival) {
      const dx = rival.x - me.x, dz = rival.z - me.z;
      this.arrow(clamp(cx + (dx * cos - dz * sin) * k, 9, W - 9), clamp(cy + (dx * sin + dz * cos) * k, 9, H - 9), me.yaw - rival.yaw, '#ff5a36');
    }
    this.arrow(cx, cy, 0, '#fff');
  }

  private arrow(x: number, y: number, turn: number, colour: string) {
    const c = this.ctx;
    c.save(); c.translate(x, y); c.rotate(turn);
    c.beginPath(); c.moveTo(0, -9); c.lineTo(6.5, 7); c.lineTo(0, 3.5); c.lineTo(-6.5, 7); c.closePath();
    c.lineWidth = 3; c.strokeStyle = '#10292e'; c.stroke();
    c.fillStyle = colour; c.fill();
    c.restore();
  }
}
