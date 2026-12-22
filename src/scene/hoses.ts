import * as THREE from 'three';
import { Bin, type ExtMat } from './castings';
import { dress } from './materials';
import { boxUV } from './shapes';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

type V3 = THREE.Vector3;
/** Every pipe, hose and wire records where it ends, so tools/pipecheck.js can prove that both ends sit on a part. */
export interface PipeInfo { a: V3; b: V3; rad: number; open?: 'a' | 'b'; curve?: THREE.Curve<V3> }

const UP = new THREE.Vector3(0, 1, 0);
const turn = (from: V3, dir: V3) => new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(from, dir.clone().normalize()));

/**
 * The hoses, wires, plugs and clamps of one assembly, merged into one mesh per material. Whatever crosses to another
 * assembly ends in a plug or a clamped neck of its own, so nothing hangs loose when the exploded view pulls the two apart.
 */
export class Runs {
  private bin = new Bin(); private info = new Map<THREE.Material, PipeInfo[]>();
  private B: number;
  constructor(B: number) { this.B = B; }
  run(m: THREE.Material, pts: V3[], rad: number, o: { seg?: number; around?: number; open?: 'a' | 'b' } = {}) {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), len = curve.getLength();
    const g = new THREE.TubeGeometry(curve, o.seg ?? Math.min(48, Math.max(8, pts.length * 7)), rad, o.around ?? 8), uv = g.attributes.uv;
    // weave and ribs at real scale: about one tile per 24 mm of hose
    for (let i = 0; i < uv.count; i++) uv.setX(i, (uv.getX(i) * len) / 24);
    this.bin.add(m, g);
    let l = this.info.get(m); if (!l) this.info.set(m, (l = [])); l.push({ a: pts[0].clone(), b: pts[pts.length - 1].clone(), rad, open: o.open, curve });
    return curve;
  }
  cyl(m: THREE.Material, at: V3, dir: V3, r: number, len: number, seg = 14, r2 = r) { this.bin.add(m, new THREE.CylinderGeometry(r2, r, len, seg), 0, 0, 0, turn(UP, dir).setPosition(at)); }
  /** Moulded box whose length lies along `dir`. */
  box(m: THREE.Material, at: V3, dir: V3, w: number, h: number, len: number, round = 0.02 * this.B) { this.bin.add(m, boxUV(new RoundedBoxGeometry(w, len, h, 2, Math.min(round, w / 2.1, h / 2.1, len / 2.1))), 0, 0, 0, turn(UP, dir).setPosition(at)); }
  /** Connector housing with its locking tab. */
  plug(m: THREE.Material, at: V3, dir: V3, s = 1) {
    const B = this.B; this.box(m, at, dir, 0.11 * B * s, 0.08 * B * s, 0.15 * B * s, 0.015 * B);
    this.bin.add(m, new THREE.BoxGeometry(0.05 * B * s, 0.08 * B * s, 0.02 * B * s), 0, 0, 0.045 * B * s, turn(UP, dir).setPosition(at));
  }
  /** Worm-drive clamp: a band with its screw housing. */
  clamp(m: THREE.Material, at: V3, dir: V3, rad: number) {
    const B = this.B, F = turn(UP, dir).setPosition(at);
    this.bin.add(m, new THREE.CylinderGeometry(rad * 1.12, rad * 1.12, 0.045 * B, 18), 0, 0, 0, F);
    this.bin.add(m, new THREE.BoxGeometry(0.05 * B, 0.055 * B, 0.09 * B), rad * 1.18, 0, 0, F);
  }
  /** Straight rod between two points. */
  rod(m: THREE.Material, a: V3, b: V3, r: number, seg = 12) { this.cyl(m, a.clone().lerp(b, 0.5), b.clone().sub(a), r, a.distanceTo(b), seg); }
  add(m: THREE.Material, g: THREE.BufferGeometry, at: V3) { this.bin.add(m, g, at.x, at.y, at.z); }
  flush(parent: THREE.Object3D) { for (const [m, mesh] of this.bin.flush(parent)) mesh.userData.pipes = this.info.get(m); }
}

/** Silicone coupler slid over a joint, with a T-bolt clamp at each end. */
export function couplerOn(bin: Bin, sleeve: THREE.Material, steel: THREE.Material, B: number, at: V3, dir: V3, rad: number) {
  const F = turn(UP, dir).setPosition(at);
  bin.add(sleeve, new THREE.CylinderGeometry(rad * 1.16, rad * 1.16, 0.28 * B, 24), 0, 0, 0, F);
  for (const s of [-1, 1]) {
    const y = s * 0.09 * B; bin.add(steel, new THREE.CylinderGeometry(rad * 1.22, rad * 1.22, 0.05 * B, 24), 0, y, 0, F);
    bin.add(steel, new THREE.CylinderGeometry(0.018 * B, 0.018 * B, 0.17 * B, 8).rotateX(Math.PI / 2), rad * 1.3, y, 0, F);
    for (const z of [-0.05, 0.05]) bin.add(steel, new THREE.BoxGeometry(0.07 * B, 0.045 * B, 0.03 * B), rad * 1.27, y, z * B, F);
  }
}
/** V-band joint: two flanges drawn together by one clamp with a T-bolt. */
export function vbandOn(bin: Bin, steel: THREE.Material, B: number, at: V3, dir: V3, rad: number) {
  const F = turn(UP, dir).setPosition(at);
  for (const y of [-0.035, 0.035]) bin.add(steel, new THREE.CylinderGeometry(rad * 1.2, rad * 1.2, 0.02 * B, 28), 0, y * B, 0, F);
  bin.add(steel, new THREE.LatheGeometry([[1.12, -0.05], [1.3, -0.035], [1.36, 0], [1.3, 0.035], [1.12, 0.05]].map(([x, y]) => new THREE.Vector2(x * rad, y * B)), 28), 0, 0, 0, F);
  bin.add(steel, new THREE.CylinderGeometry(0.02 * B, 0.02 * B, 0.2 * B, 8).rotateZ(Math.PI / 2), 0, 0, rad * 1.42, F);
  for (const x of [-0.05, 0.05]) bin.add(steel, new THREE.BoxGeometry(0.035 * B, 0.07 * B, 0.07 * B), x * B, 0, rad * 1.4, F);
}

/** Hose, wire and connector materials. They come from the castings' factory, so the Block slider fades them with the parts they are clipped to. */
export function hoseMaterials(ext: ExtMat) {
  const SEE = 0.55;
  return {
    rubber: ext('#17181a', SEE, 0.8, 0.05),
    braid: dress(ext('#a4a8ad', SEE, 0.5, 0.7), 'braid', 1.5),
    loom: dress(ext('#1b1c1e', SEE, 0.85, 0.05), 'belt', 1.5),
    wire: ext('#26272a', SEE, 0.6, 0.05),
    plug: ext('#0f1011', SEE, 0.55, 0.05),
    metal: ext('#b9bcc0', SEE, 0.3, 0.85),
    charge: ext('#8f2420', SEE, 0.6, 0.05),
  };
}
export type HoseMats = ReturnType<typeof hoseMaterials>;
