// Collects coloured triangles into one geometry, so each object is one draw call.
import * as THREE from 'three';

type V3 = [number, number, number];

export class Builder {
  private p: number[] = [];
  private c: number[] = [];

  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, k: THREE.Color) {
    this.p.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.c.push(k.r, k.g, k.b, k.r, k.g, k.b, k.r, k.g, k.b);
  }
  face(a: V3, b: V3, c: V3, k: THREE.Color) { this.tri(...a, ...b, ...c, k); }
  quad(a: V3, b: V3, c: V3, d: V3, k: THREE.Color) { this.face(a, b, c, k); this.face(a, c, d, k); }

  box(x: number, y: number, z: number, w: number, h: number, d: number, k: THREE.Color) {
    const X = w / 2, Y = h / 2, Z = d / 2;
    const v = (i: number): V3 => [x + (i & 1 ? X : -X), y + (i & 2 ? Y : -Y), z + (i & 4 ? Z : -Z)];
    for (const [a, b, c, e] of [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]])
      this.quad(v(a), v(b), v(c), v(e), k);
  }

  /** A beam between two points. */
  beam(a: V3, b: V3, t: number, k: THREE.Color) {
    const o: V3[] = [[0, t, 0], [0, 0, t], [0, -t, 0], [0, 0, -t]];
    if (Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0])) for (const q of o) { q[0] = q[1]; q[1] = 0; }
    const add = (p: V3, q: V3): V3 => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(add(a, o[i]), add(a, o[j]), add(b, o[j]), add(b, o[i]), k);
    }
  }

  /** Skin over cross-sections [z, y, width, height], each an octagon at x. */
  loft(x: number, secs: number[][], k: (i: number, side: number) => THREE.Color) {
    const ring = ([z, y, w, h]: number[]): V3[] =>
      Array.from({ length: 8 }, (_, i) => {
        const a = ((i + 0.5) / 8) * Math.PI * 2;
        return [x + (Math.cos(a) * w) / 1.85, y + (Math.sin(a) * h) / 1.85, z];
      });
    for (let s = 0; s + 1 < secs.length; s++) {
      const A = ring(secs[s]), B = ring(secs[s + 1]);
      for (let i = 0; i < 8; i++) this.quad(A[i], A[(i + 1) % 8], B[(i + 1) % 8], B[i], k(s, i));
    }
  }

  /** Flat plate from an outline, given two skins (top and bottom points). */
  plate(top: V3[], bottom: V3[], k: THREE.Color, edge: THREE.Color) {
    const n = top.length;
    for (let i = 1; i + 1 < n; i++) {
      this.face(top[0], top[i], top[i + 1], k);
      this.face(bottom[0], bottom[i], bottom[i + 1], k);
    }
    for (let i = 0; i < n; i++) this.quad(top[i], top[(i + 1) % n], bottom[(i + 1) % n], bottom[i], edge);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}
