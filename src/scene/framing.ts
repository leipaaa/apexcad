import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
/**
 * Aim a perspective camera looking along −`dir` so that `pts` (flat x,y,z world coordinates) just fill `fill` of the view,
 * centred in it. Writes the look-at point (at the depth of `centre`) and the camera position.
 */
export function frame(pts: ArrayLike<number>, centre: THREE.Vector3, dir: THREE.Vector3, fovDeg: number, aspect: number, fill: number, pos: THREE.Vector3, target: THREE.Vector3) {
  const right = new THREE.Vector3().crossVectors(UP, dir);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0); right.normalize();
  const up = new THREE.Vector3().crossVectors(dir, right), tv = Math.tan((fovDeg * Math.PI) / 360) * fill, th = tv * Math.max(0.1, aspect), p = new THREE.Vector3();
  // every point p needs |x − cx| ≤ th · (d − z): the tightest pair on each axis gives the centre and the distance
  let l = -Infinity, r = -Infinity, b = -Infinity, t = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    p.set(pts[i], pts[i + 1], pts[i + 2]).sub(centre); const x = p.dot(right), y = p.dot(up), z = p.dot(dir);
    l = Math.max(l, th * z - x); r = Math.max(r, th * z + x); b = Math.max(b, tv * z - y); t = Math.max(t, tv * z + y);
  }
  target.copy(centre).addScaledVector(right, (r - l) / 2).addScaledVector(up, (t - b) / 2);
  pos.copy(target).addScaledVector(dir, Math.max((l + r) / (2 * th), (b + t) / (2 * tv)));
}

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** Eased camera move that swings round the engine instead of cutting through it. step() returns true when it has arrived. */
export class CameraMove {
  private t = 0;
  private a = new THREE.Spherical(); private b = new THREE.Spherical(); private s = new THREE.Spherical(); private v = new THREE.Vector3();
  private t0: THREE.Vector3; private p1: THREE.Vector3; private t1: THREE.Vector3; private seconds: number;
  constructor(p0: THREE.Vector3, t0: THREE.Vector3, p1: THREE.Vector3, t1: THREE.Vector3, seconds = 0.9) {
    this.t0 = t0; this.p1 = p1; this.t1 = t1; this.seconds = seconds;
    this.a.setFromVector3(this.v.subVectors(p0, t0)); this.b.setFromVector3(this.v.subVectors(p1, t1));
    const d = this.b.theta - this.a.theta; this.b.theta -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;   // the short way round
  }
  step(dt: number, pos: THREE.Vector3, target: THREE.Vector3) {
    this.t = Math.min(1, this.t + Math.max(0, dt) / this.seconds);
    if (this.t >= 1) { pos.copy(this.p1); target.copy(this.t1); return true; }
    const k = easeInOutCubic(this.t), { a, b } = this;
    target.lerpVectors(this.t0, this.t1, k);
    pos.setFromSpherical(this.s.set(a.radius + (b.radius - a.radius) * k, a.phi + (b.phi - a.phi) * k, a.theta + (b.theta - a.theta) * k)).add(target);
    return false;
  }
}
