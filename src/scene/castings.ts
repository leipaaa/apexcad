import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CylinderGeom, EnginePreset } from '../types/engine';
import { DEG } from '../sim/kinematics';
import { surface } from './materials';
import { boxUV, convexHull, slab } from './shapes';

/** Everything the exterior builders need to know about the engine's main dimensions, in millimetres. */
export interface Dims {
  e: EnginePreset; cyls: CylinderGeom[]; B: number; r: number; deck: number; headH: number; headX: number; headW: number; coverH: number; camX: number;
  zMin: number; zMax: number; flyZ: number; rowGap: number; zOf(row: number): number; rearDrive: boolean;
  /** Half-width of the square crankcase, and how deep the oil pan hangs below it. */
  cc: number; panH: number; pulleyZ: number; pulleyR: number;
  sideGroups: SideGroup[];
  /** Exploded view: how far each head, with everything bolted to it, rises along its bank. */
  headLift: number;
}
export interface SideGroup { sd: number; cs: CylinderGeom[]; bBar: number; z0: number; z1: number; w: number }
export type ExtMat = (color: string, base: number, rough?: number, metal?: number) => THREE.MeshStandardMaterial;

/** Collects geometry per material and merges it, so a casting full of ribs and bolts is still one draw call. */
export class Bin {
  private geos = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(m: THREE.Material, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, frame?: THREE.Matrix4) {
    if (g instanceof THREE.BoxGeometry) boxUV(g);
    const q = g.index ? g.toNonIndexed() : g; if (q !== g) g.dispose();
    for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(k)) q.deleteAttribute(k);
    q.translate(x, y, z); if (frame) q.applyMatrix4(frame);
    let l = this.geos.get(m); if (!l) this.geos.set(m, (l = [])); l.push(q);
  }
  /** One mesh per material, added to `parent`. */
  flush(parent: THREE.Object3D) {
    const out = new Map<THREE.Material, THREE.Mesh>();
    for (const [m, l] of this.geos) { const o = new THREE.Mesh(mergeGeometries(l)!, m); parent.add(o); out.set(m, o); l.forEach(g => g.dispose()); }
    return out;
  }
}
const cylZ = (r: number, len: number, seg = 20) => new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2);
const cylX = (r: number, len: number, seg = 20) => new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2);
const box = (w: number, h: number, d: number, rad: number) => new RoundedBoxGeometry(w, h, d, 2, Math.min(rad, w / 2.01, h / 2.01, d / 2.01));

/** Flat poly-V belt round a set of pulleys; `travel` is how far its surface has moved, mm. */
export function beltAround(circles: { x: number; y: number; r: number }[], z: number, w: number, thick: number) {
  const hull: THREE.Vector2[] = [];
  for (const c of circles) for (let i = 0; i < 64; i++) { const a = (i / 64) * Math.PI * 2; hull.push(new THREE.Vector2(c.x + Math.cos(a) * c.r, c.y + Math.sin(a) * c.r)); }
  const p = convexHull(hull), n = p.length, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let s = 0; const at = [0]; for (let i = 0; i < n; i++) at.push(s += p[i].distanceTo(p[(i + 1) % n]));
  for (let i = 0; i <= n; i++) {
    const q = p[i % n], a = p[(i + n - 1) % n], b = p[(i + 1) % n], t = b.clone().sub(a).normalize(), o = new THREE.Vector2(t.y, -t.x);
    if (o.dot(q.clone().sub(p.reduce((m, v) => m.add(v), new THREE.Vector2()).divideScalar(n))) < 0) o.negate();
    for (const [off, zz] of [[0, -1], [thick, -1], [thick, 1], [0, 1]]) { pos.push(q.x + o.x * off, q.y + o.y * off, z + (zz * w) / 2); uv.push(at[i] / s, zz * 0.5 + 0.5); }
    if (i) for (let k = 0; k < 4; k++) { const A = (i - 1) * 4 + k, C = (i - 1) * 4 + ((k + 1) % 4), D = i * 4 + k, E = i * 4 + ((k + 1) % 4); idx.push(A, D, C, C, D, E); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const tex = surface('belt').clone(); tex.repeat.set(Math.max(1, Math.round(s / (w * 3))), 1); tex.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({ color: '#4a4a4a', map: tex, roughness: 0.8, metalness: 0.05, side: THREE.DoubleSide });
  // the crank turns clockwise and the outline runs counter-clockwise, so the marks run back along it
  return { mesh: new THREE.Mesh(g, mat), mat, tex, move: (travel: number) => { tex.offset.x = ((travel / s) * tex.repeat.x) % 1; } };
}

/**
 * The parts of the castings you can point at: bulkheads between the crank throws, bolt bosses, water-jacket ribs and
 * core plugs (or cooling fins on an air-cooled engine), finned sump and the bellhousing flange. `inner` is a group that is
 * drawn in every X-ray setting, `outer` the skin.
 */
export function buildCastings(d: Dims, ext: ExtMat, blockMat: THREE.MeshStandardMaterial, outer: THREE.Group, panGroup: THREE.Group, headGroups: THREE.Group[]) {
  const { e, B, r, deck, headH, zMin, zMax, rowGap, cc } = d, bin = new Bin(), pan = new Bin();
  const web = ext(e.look.block, 0.13, 0.65, 0.5), bolt = ext('#8a8c8e', 0.35, 0.35, 0.85), zc = (zMin + zMax) / 2, len = zMax - zMin;
  // ---- main-bearing bulkheads: one between each pair of throws, with its cap and bolts ----
  const throwZ: number[] = [];
  for (const z of d.cyls.map(c => d.zOf(c.row)).sort((a, b) => a - b)) if (!throwZ.length || z - throwZ[throwZ.length - 1] > 0.55 * rowGap) throwZ.push(z);
  const planes = [zMin + 0.06 * B, ...throwZ.slice(1).map((z, i) => (z + throwZ[i]) / 2 + 0.14 * rowGap * (d.sideGroups.length - 1)), zMax - 0.06 * B];
  for (const z of planes) {
    const s = new THREE.Shape(); const h = cc * 0.97, k = 0.2 * B;
    s.moveTo(-h + k, -h); s.lineTo(h - k, -h); s.lineTo(h, -h + k); s.lineTo(h, h - k); s.lineTo(h - k, h); s.lineTo(-h + k, h); s.lineTo(-h, h - k); s.lineTo(-h, -h + k);
    const hole = new THREE.Path(); hole.absarc(0, 0, 0.29 * B, 0, Math.PI * 2, true); s.holes.push(hole);
    // breather windows lighten the web
    for (const [x, y] of [[-1, 1], [1, 1]]) { const w = new THREE.Path(); w.absarc(x * h * 0.62, y * h * 0.62, 0.13 * B, 0, Math.PI * 2, true); s.holes.push(w); }
    bin.add(web, slab(s, 0.09 * B), 0, 0, z);
    bin.add(web, box(0.86 * B, 0.3 * B, 0.17 * B, 0.03 * B), 0, -0.4 * B, z);
    for (const x of [-0.36, 0.36]) bin.add(bolt, new THREE.CylinderGeometry(0.05 * B, 0.05 * B, 0.1 * B, 6), x * B, -0.58 * B, z);
  }
  // ---- cylinder banks ----
  for (const [gi, g] of d.sideGroups.entries()) {
    const headBin = new Bin();
    const F = new THREE.Matrix4().makeRotationZ(-g.bBar * DEG), bot = r + 0.45 * B, hw = g.w * 0.47;
    if (!e.look.finned) for (const sx of [-1, 1]) {
      // jacket ribs between the bores, a stiffening rail, core plugs over every bore
      const z0 = g.z0 - d.headW / 2, zl = g.z1 - g.z0 + d.headW;
      for (const f of [0.3, 0.92]) bin.add(blockMat, box(0.08 * B, 0.07 * B, zl, 0.02 * B), sx * hw, bot + (deck - bot) * f, z0 + zl / 2, F);
      g.cs.forEach((c, i) => {
        const z = d.zOf(c.row);
        bin.add(bolt, cylX(0.2 * B, 0.04 * B, 24), sx * (hw + 0.01 * B), bot + (deck - bot) * 0.62, z, F);
        for (const zz of i ? [z + 0.5 * rowGap * 0.98] : [z - 0.5 * rowGap * 0.98, z + 0.5 * rowGap * 0.98]) {
          bin.add(blockMat, box(0.1 * B, (deck - bot) * 0.96, 0.07 * B, 0.02 * B), sx * hw, (deck + bot) / 2, zz, F);
          // head-bolt boss and bolt at the deck
          bin.add(blockMat, new THREE.CylinderGeometry(0.085 * B, 0.085 * B, 0.34 * B, 14), sx * (hw + 0.03 * B), deck - 0.16 * B, zz, F);
          bin.add(bolt, new THREE.CylinderGeometry(0.05 * B, 0.05 * B, 0.07 * B, 6), sx * (hw + 0.03 * B), deck + 0.04 * B, zz, F);
        }
      });
    } else {
      // air-cooled: separate finned barrels and finned heads
      const fin = ext(e.look.finned ? e.look.block : '#888', 0.34, 0.55, 0.6);
      for (const c of g.cs) {
        const near = Math.min(Infinity, ...g.cs.filter(q => q !== c).map(q => Math.abs(d.zOf(q.row) - d.zOf(c.row)))), Rz = Math.min(0.82 * B, near * 0.485), Rx = 0.82 * B;
        const plate = (hole: number, kx: number) => {
          const s = new THREE.Shape(), k = Math.min(0.24 * B, Rz * 0.5), X = Rx * kx;
          s.moveTo(-X + k, -Rz); s.lineTo(X - k, -Rz); s.quadraticCurveTo(X, -Rz, X, -Rz + k); s.lineTo(X, Rz - k); s.quadraticCurveTo(X, Rz, X - k, Rz);
          s.lineTo(-X + k, Rz); s.quadraticCurveTo(-X, Rz, -X, Rz - k); s.lineTo(-X, -Rz + k); s.quadraticCurveTo(-X, -Rz, -X + k, -Rz);
          if (hole) { const h = new THREE.Path(); h.absarc(0, 0, hole, 0, Math.PI * 2, true); s.holes.push(h); }
          return slab(s, 0.028 * B).rotateX(Math.PI / 2);
        };
        const n = Math.floor((deck - bot) / (0.105 * B));
        for (let i = 0; i < n; i++) bin.add(fin, plate(0.55 * B, 0.94 + 0.06 * Math.min(1, i / 4)), 0, bot + ((i + 0.5) * (deck - bot)) / n, d.zOf(c.row), F);
        for (let i = 0; i < 5; i++) headBin.add(fin, plate(0, d.headX / 2 / Rx + 0.12), 0, deck + ((i + 0.5) * headH * 0.62) / 5, d.zOf(c.row), F);
      }
    }
    headBin.flush(headGroups[gi]);
  }
  // ---- oil pan (its own group: it comes off): flange, cooling fins and drain plug ----
  if (!e.verticalShaft) {
    const top = -cc, w = cc * 1.72, bottom = top - d.panH;
    pan.add(blockMat, box(cc * 2.02, 0.07 * B, len * 0.98, 0.02 * B), 0, top, zc);
    for (let i = 0; i < 9; i++) pan.add(blockMat, box(0.028 * B, 0.12 * B, len * 0.84, 0.01 * B), (i / 8 - 0.5) * w * 0.86, bottom - 0.02 * B, zc);
    const nb = Math.max(4, Math.round(len / (0.55 * B)));
    for (let i = 0; i < nb; i++) for (const s of [-1, 1]) pan.add(bolt, new THREE.CylinderGeometry(0.04 * B, 0.04 * B, 0.06 * B, 6), s * cc * 0.96, top - 0.06 * B, zMin + ((i + 0.5) * len) / nb);
    pan.add(bolt, cylZ(0.07 * B, 0.08 * B, 6), 0, bottom + 0.14 * B, zMax - len * 0.04);
  }
  // ---- bellhousing flange round the flywheel ----
  {
    const Ri = r + 0.66 * B, Ro = Ri + 0.14 * B, z = zMax + d.flyZ + 0.1 * B, s = new THREE.Shape(), n = 8;
    for (let i = 0; i <= 160; i++) { const a = (i / 160) * Math.PI * 2, q = Ro + 0.08 * B * Math.max(0, Math.cos(a * n)) ** 6; if (i) s.lineTo(q * Math.cos(a), q * Math.sin(a)); else s.moveTo(q, 0); }
    const h = new THREE.Path(); h.absarc(0, 0, Ri, 0, Math.PI * 2, true); s.holes.push(h);
    bin.add(web, slab(s, 0.08 * B), 0, 0, z);
    bin.add(web, new THREE.CylinderGeometry(Ri + 0.03 * B, cc, z - zMax, 48, 1, true).rotateX(Math.PI / 2), 0, 0, (z + zMax) / 2);
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; bin.add(bolt, cylZ(0.05 * B, 0.14 * B, 6), Math.cos(a) * (Ro + 0.0 * B), Math.sin(a) * (Ro + 0.0 * B), z); }
  }
  bin.flush(outer); pan.flush(panGroup);
}

/** The 917's horizontal fan in its shroud, driven by a vertical shaft off the gear in the middle of the crank. */
export function buildFan(d: Dims, ext: ExtMat, steel: THREE.Material, parent: THREE.Group) {
  const { B, cc, deck } = d, Rf = 1.72 * B, y = cc + 1.05 * B, bin = new Bin();
  const shroud = ext('#d9d4b8', 0.3, 0.55, 0.05), dark = ext('#2a2a28', 0.75, 0.5, 0.4);
  // shroud ring and the tray that spreads the air over both banks
  bin.add(shroud, new THREE.CylinderGeometry(Rf * 1.04, Rf * 1.1, 0.5 * B, 64, 1, true), 0, y, 0);
  bin.add(shroud, new THREE.TorusGeometry(Rf * 1.05, 0.045 * B, 10, 64).rotateX(Math.PI / 2), 0, y + 0.25 * B, 0);
  const s = new THREE.Shape(), X = deck - 0.1 * B, Z = (d.zMax - d.zMin) / 2 - 0.1 * B;
  s.moveTo(-X, -Z); s.lineTo(X, -Z); s.lineTo(X, Z); s.lineTo(-X, Z);
  const h = new THREE.Path(); h.absarc(0, 0, Rf * 1.08, 0, Math.PI * 2, true); s.holes.push(h);
  bin.add(shroud, slab(s, 0.04 * B).rotateX(Math.PI / 2), 0, y - 0.25 * B, 0);
  for (const x of [-X, X]) bin.add(shroud, new THREE.BoxGeometry(0.04 * B, 0.36 * B, 2 * Z), x, y - 0.43 * B, 0);
  bin.flush(parent);
  const fan = new THREE.Group(); fan.position.y = y; const f = new Bin();
  f.add(dark, new THREE.CylinderGeometry(0.42 * B, 0.5 * B, 0.36 * B, 40));
  f.add(dark, new THREE.SphereGeometry(0.42 * B, 32, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 1), 0, 0.18 * B, 0);
  for (let i = 0; i < 12; i++) {
    // twisted blade: steep at the hub, flat at the tip
    const g = new THREE.BoxGeometry(Rf * 0.97 - 0.4 * B, 0.03 * B, 0.44 * B, 8, 1, 4), p = g.attributes.position, L = Rf * 0.97 - 0.4 * B;
    for (let k = 0; k < p.count; k++) { const u = p.getX(k) / L + 0.5, a = 1.0 - 0.5 * u, yy = p.getY(k), zz = p.getZ(k); p.setXYZ(k, p.getX(k), yy * Math.cos(a) - zz * Math.sin(a), yy * Math.sin(a) + zz * Math.cos(a)); }
    g.computeVertexNormals();
    f.add(dark, g.translate(0.4 * B + L / 2, 0, 0).rotateY((i / 12) * Math.PI * 2));
  }
  f.flush(fan);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.09 * B, 0.09 * B, y - 0.35 * B, 16), steel); shaft.position.y = -(y - 0.35 * B) / 2; fan.add(shaft);
  const bevel = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * B, 0.3 * B, 0.14 * B, 24), steel); bevel.position.y = 0.42 * B - y; fan.add(bevel);
  parent.add(fan);
  return fan;
}
