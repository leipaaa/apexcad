import * as THREE from 'three';
import type { SimState } from '../types/engine';
import { Bin, type ExtMat } from './castings';
import { tagExplode } from './explodedView';
import { glow } from './hdr';
import { vbandOn, type HoseMats, Runs } from './hoses';
import { dress } from './materials';
import { armShape, meshPhase, slab, toothedShape } from './shapes';
import { DEG } from '../sim/kinematics';
import { PINION_TEETH } from '../sim/starter';

type V3 = THREE.Vector3;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const aim = (at: V3, dir: V3) => new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize())).setPosition(at);

/** What every starter gives the engine it is bolted to. `mats` are the materials that light up; the caller disposes them. */
export interface StarterRig { mats: THREE.Material[]; softs: THREE.Group[]; at: THREE.Vector3; look: THREE.Vector3; reach: number; update(s: SimState, dt: number): void }
/** Camera spot for the starter: `at` and `look` are in the frame's own units, `reach` = how far to stand back. */
export function starterView(frame: THREE.Object3D, s: StarterRig) {
  const target = s.at.clone().applyMatrix4(frame.matrixWorld), pos = s.at.clone().addScaledVector(s.look.clone().normalize(), s.reach).applyMatrix4(frame.matrixWorld);
  return { target, pos };
}
/** Corner points of what already hangs on the engine between two stations, x,y,z in the frame's units. */
export function cloudOf(groups: THREE.Object3D[], frame: THREE.Object3D, z0: number, z1: number) {
  frame.updateWorldMatrix(true, true); const inv = frame.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = V(0, 0, 0), out: number[] = [];
  for (const g of groups) g.traverse(o => {
    const p = (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.attributes.position; if (!p) return; m.multiplyMatrices(inv, o.matrixWorld);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); if (v.z > z0 && v.z < z1) out.push(v.x, v.y, v.z); }
  });
  return out;
}

/** Bright streaks that run along a path: bleed air in a duct. Positions are sampled once, so a frame allocates nothing. */
function streaks(parent: THREE.Object3D, mat: THREE.Material, path: THREE.Curve<V3>, n: number, r: number, size: number) {
  const N = 80, at = Array.from({ length: N + 1 }, (_, i) => path.getPointAt(i / N)), dir = Array.from({ length: N + 1 }, (_, i) => new THREE.Quaternion().setFromUnitVectors(UP, path.getTangentAt(i / N)));
  const mesh = new THREE.InstancedMesh(new THREE.CapsuleGeometry(size * 0.16, size, 2, 6), mat, n), m = new THREE.Matrix4(), one = V(1, 1, 1), p = V(0, 0, 0), side = V(0, 0, 0);
  mesh.frustumCulled = false; mesh.userData.small = true; parent.add(mesh);
  return (t: number) => {
    for (let i = 0; i < n; i++) {
      const u = ((t + i / n) % 1) * N, k = Math.min(N - 1, Math.floor(u)), a = i * 2.4;
      side.set(Math.cos(a) * r * (0.35 + 0.6 * ((i * 0.618) % 1)), 0, Math.sin(a) * r * (0.35 + 0.6 * ((i * 0.618) % 1))).applyQuaternion(dir[k]);
      mesh.setMatrixAt(i, m.compose(p.copy(at[k]).lerp(at[k + 1], u - k).add(side), dir[k], one));
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
}

/**
 * Air turbine starter of a big turbofan: bleed air comes down a lagged duct, through the start valve, spins a small turbine and
 * leaves through the grille at the back. `at` = the pad on the gearbox, `dir` = away from it, `S` = body radius in mm.
 */
export function airTurbineStarter(o: { parent: THREE.Object3D; at: V3; dir: V3; duct: V3[]; S: number; ext: ExtMat; H: HoseMats }): StarterRig {
  const { parent, at, dir, S, ext, H } = o, bin = new Bin(), g = new THREE.Group(); parent.add(g);
  const alloy = ext('#a9adb1', 0.55, 0.4, 0.75), dark = ext('#3c4045', 0.55, 0.5, 0.6), steel = ext('#c6cacd', 0.6, 0.28, 0.9), lag = ext('#c9c4b4', 0.4, 0.55, 0.35), yellow = ext('#d8a92a', 0.6, 0.5, 0.2);
  const F = aim(at, dir), cyl = (m: THREE.Material, r: number, h: number, y: number, r2 = r, seg = 40) => bin.add(m, new THREE.CylinderGeometry(r2, r, h, seg), 0, y, 0, F);
  // gearbox pad and quick-release clamp, planetary gear housing, turbine housing, exhaust shroud
  cyl(steel, S * 0.86, S * 0.16, S * 0.08); vbandOn(bin, steel, S * 2.2, at.clone().addScaledVector(dir, S * 0.24), dir, S * 0.62);
  cyl(alloy, S * 0.66, S * 0.8, S * 0.68, S * 0.8); cyl(dark, S * 0.84, S * 0.06, S * 1.08); cyl(alloy, S, S * 0.6, S * 1.42); cyl(steel, S * 1.07, S * 0.07, S * 1.12); cyl(steel, S * 1.07, S * 0.07, S * 1.72);
  bin.add(alloy, new THREE.TorusGeometry(S * 0.92, S * 0.33, 16, 40).rotateX(Math.PI / 2), 0, S * 1.42, 0, F);           // scroll that feeds the nozzle ring
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; bin.add(steel, new THREE.CylinderGeometry(S * 0.045, S * 0.045, S * 0.1, 6), Math.cos(a) * S * 1.02, S * 1.79, Math.sin(a) * S * 1.02, F); }
  for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; bin.add(dark, new THREE.BoxGeometry(S * 0.2, S * 0.5, S * 0.05).translate(S * 0.86, S * 2, 0).rotateY(a), 0, 0, 0, F); }
  bin.add(steel, new THREE.TorusGeometry(S * 0.86, S * 0.07, 10, 40).rotateX(Math.PI / 2), 0, S * 2.26, 0, F);
  for (const [a, m] of [[0.5, yellow], [2.4, steel]] as const) bin.add(m, new THREE.CylinderGeometry(S * 0.1, S * 0.1, S * 0.16, 6).rotateZ(Math.PI / 2), 0, 0, 0, F.clone().multiply(new THREE.Matrix4().makeRotationY(a)).multiply(new THREE.Matrix4().makeTranslation(S * 0.8, S * 0.6, 0)));  // oil filler and drain plug
  // the turbine wheel itself, seen through the grille
  const wheel = new THREE.Group(); wheel.applyMatrix4(aim(at.clone().addScaledVector(dir, S * 1.86), dir)); g.add(wheel);
  { const wb = new Bin(); wb.add(steel, new THREE.CylinderGeometry(S * 0.36, S * 0.46, S * 0.22, 28)); for (let i = 0; i < 22; i++) { const a = (i / 22) * Math.PI * 2; wb.add(steel, new THREE.BoxGeometry(S * 0.34, S * 0.2, S * 0.03).rotateX(0.7).translate(S * 0.6, 0, 0).rotateY(a)); } wb.flush(wheel); }
  // duct: supply end → start valve → scroll
  const inlet = at.clone().addScaledVector(dir, S * 1.42), pts = [...o.duct, inlet], path = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), rD = S * 0.42;
  const runs = new Runs(S * 2.2); runs.run(lag, pts, rD, { seg: 90, around: 22 });
  for (const u of [0.01, 0.2, 0.4, 0.6]) { const p = path.getPointAt(u); vbandOn(bin, steel, S * 1.6, p, path.getTangentAt(u), rD * 0.92); }
  const vu = 0.8, vp = path.getPointAt(vu), vt = path.getTangentAt(vu), VF = aim(vp, vt);
  const sav = glow(ext('#1c2a30', 0.75, 0.35, 0.5)); sav.emissive.set('#22d3ee'); sav.emissiveIntensity = 0;
  bin.add(alloy, new THREE.CylinderGeometry(rD * 1.35, rD * 1.35, S * 0.62, 32), 0, 0, 0, VF);
  for (const y of [-0.36, 0.36]) bin.add(steel, new THREE.CylinderGeometry(rD * 1.6, rD * 1.6, S * 0.09, 32), 0, y * S, 0, VF);
  for (const y of [-0.16, 0.16]) bin.add(sav, new THREE.TorusGeometry(rD * 1.4, S * 0.06, 10, 36).rotateX(Math.PI / 2), 0, y * S, 0, VF);
  bin.add(dark, new THREE.BoxGeometry(S * 0.62, S * 0.6, S * 0.5), rD * 2.35, 0, 0, VF); bin.add(sav, new THREE.CylinderGeometry(S * 0.1, S * 0.1, S * 0.06, 16).rotateZ(Math.PI / 2), rD * 2.35 + S * 0.34, S * 0.16, 0, VF);
  const lever = new THREE.Group(); lever.applyMatrix4(VF.clone().multiply(new THREE.Matrix4().makeTranslation(rD * 2.35, 0, S * 0.29))); g.add(lever);
  lever.add(new THREE.Mesh(slab(leverShape(S), S * 0.05), yellow));
  const lead = new THREE.Group(); g.add(lead); const lr = new Runs(S * 2.2), box = V(rD * 2.35, -S * 0.3, 0).applyMatrix4(VF), end = at.clone().addScaledVector(dir, S * 0.7).add(at.clone().setZ(0).normalize().multiplyScalar(-S * 0.75));
  lr.plug(H.plug, box, vt.clone().negate(), 0.9); lr.run(H.braid, [box, box.clone().addScaledVector(vt, -S * 0.4), end.clone().lerp(box, 0.4), end], S * 0.055); lr.flush(lead);
  runs.flush(g); bin.flush(g);
  const airMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 2.6, 3.2), toneMapped: false, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const flow = streaks(g, airMat, path, 34, rD * 0.75, S * 0.8);
  let t = 0;
  return {
    mats: [airMat], softs: [lead], at: at.clone(), look: dir.clone(), reach: S * 9,
    update(s, dt) {
      const q = s.jet!, open = q.sav ? 1 : 0, press = q.duct / 38, d = s.paused ? 0 : dt * s.timeScale;
      sav.emissiveIntensity += (open * (1.6 + 0.5 * Math.sin(t * 40)) - sav.emissiveIntensity) * Math.min(1, dt * 10);
      lever.rotation.z += (open * 1.35 - lever.rotation.z) * Math.min(1, dt * 7);
      airMat.opacity = 0.75 * press; t += d * 1.5 * press; wheel.rotation.y += 60 * q.ats * d;
      airMat.visible = press > 0.02; if (airMat.visible) flow(t);
    },
  };
}
const leverShape = (S: number) => { const s = new THREE.Shape(); s.absarc(0, 0, S * 0.12, Math.PI / 2, Math.PI * 1.5, false); s.lineTo(S * 0.5, -S * 0.05); s.absarc(S * 0.5, 0, S * 0.05, -Math.PI / 2, Math.PI / 2, false); s.closePath(); return s; };

const cylZ = (r: number, len: number, seg = 28, r2 = r) => new THREE.CylinderGeometry(r2, r, len, seg).rotateX(Math.PI / 2);
const HIT = (cloud: number[], x: number, y: number, z0: number, z1: number, r: number) => { let n = 0; for (let i = 0; i < cloud.length; i += 3) if (cloud[i + 2] > z0 && cloud[i + 2] < z1 && (cloud[i] - x) ** 2 + (cloud[i + 1] - y) ** 2 < r * r) n++; return n; };

/**
 * Pre-engaged electric starter: motor and piggyback solenoid beside the crankcase, a pivoted fork that throws the pinion into the
 * ring gear, and an offset nose, as on a geared-down starter. `faces` = walls it may hang on; it takes the one with the most room.
 * Local frame as the crank's: `z` is the ring gear, `to` the direction along z that leads back to the engine.
 */
export function bendixStarter(o: { parent: THREE.Object3D; soft: THREE.Object3D; B: number; flyR: number; teeth: number; z: number; to: 1 | -1; faces: { x: number; y: number }[]; feed?: V3; walls: { frame: THREE.Object3D; of: THREE.Object3D[] }; cloud: number[]; ext: ExtMat; H: HoseMats }): StarterRig {
  const { B, flyR, teeth, z, to, ext, H } = o, g = new THREE.Group(), bin = new Bin(), pr = (flyR * PINION_TEETH) / teeth, D = flyR + pr, rm = 0.27 * B, len = 1.02 * B;
  o.parent.add(g);
  const z0 = z + to * 0.2 * B, back = z0 + to * (0.3 * B + len);
  // the pinion must sit on the pitch circle; the motor hangs off it, clear of the wall
  // a wide casting may stand proud of the crankcase wall: feel for the real surface from outside, in front of motor and solenoid
  const ray = new THREE.Raycaster(), inv = o.walls.frame.matrixWorld.clone().invert(), hitAt = V(0, 0, 0);
  const proud = (f: V3, out: V3, up: V3) => {
    let most = 0; for (const [u, w] of [[0, 0.3], [0, 0.9], [rm * 1.8, 0.7], [-rm, 0.7]]) {
      const from = f.clone().addScaledVector(out, 5 * B).addScaledVector(up, u).setZ(z0 + to * (0.21 * B + len * w)).applyMatrix4(o.walls.frame.matrixWorld), dirW = out.clone().negate().transformDirection(o.walls.frame.matrixWorld);
      ray.set(from, dirW); const h = ray.intersectObjects(o.walls.of, true)[0]; if (h) most = Math.max(most, hitAt.copy(h.point).applyMatrix4(inv).sub(f).dot(out));
    }
    return most;
  };
  const spots = o.faces.flatMap((f, k) => [0, -0.35, 0.35, -0.7, 0.7].map((t, i) => {
    const side = Math.abs(f.x) > Math.abs(f.y), m = side ? V(f.x + Math.sign(f.x) * (rm + 0.05 * B), f.y + t * B, 0) : V(f.x + t * B, f.y + Math.sign(f.y) * (rm + 0.05 * B), 0);
    const out = side ? V(Math.sign(f.x), 0, 0) : V(0, Math.sign(f.y), 0), up = side ? V(0, 1, 0) : V(1, 0, 0), extra = proud(m.clone().addScaledVector(out, -rm - 0.05 * B), out, up); m.addScaledVector(out, extra);
    const n = m.clone().normalize();
    return { m, n, out, up, cost: HIT(o.cloud, m.x, m.y, Math.min(z0, back), Math.max(z0, back), rm * 1.15) + HIT(o.cloud, m.x + up.x * rm * 1.75, m.y + up.y * rm * 1.75, Math.min(z0, back), Math.max(z0, back), rm * 0.75) + k * 3 + i + (extra / B) * 60 };
  })).sort((a, b) => a.cost - b.cost);
  const { m, n, up } = spots[0], psi = Math.atan2(n.y, n.x), P = V(n.x * D, n.y * D, 0), sol = m.clone().addScaledVector(up, rm * 1.72), rs = rm * 0.62, at = (p: V3, zz: number) => V(p.x, p.y, zz);
  const can = ext('#3b3e42', 0.5, 0.42, 0.7), alloy = ext('#a5a9ad', 0.45, 0.42, 0.75), steel = ext('#c6cacd', 0.6, 0.28, 0.9), black = ext('#1c1e20', 0.6, 0.55, 0.2), copper = ext('#b87333', 0.65, 0.32, 0.9);
  const add = (mt: THREE.Material, p: V3, r: number, h: number, zz: number, seg = 32, r2 = r) => bin.add(mt, cylZ(r, h, seg, r2), p.x, p.y, zz);
  // nose casting: one arm round the pinion shaft, the motor and the solenoid, bolted to the bellhousing
  const nose = (circles: [V3, number][], d: number, zz: number) => bin.add(alloy, slab(armShape(circles.map(([p, r]) => [p.x, p.y, r])), d), 0, 0, zz);
  nose([[P, pr + 0.13 * B], [m, rm * 1.04], [sol, rs * 0.9]], 0.16 * B, z0 + to * 0.13 * B); nose([[P, pr + 0.1 * B], [m, rm * 0.7]], 0.1 * B, z0 + to * 0.02 * B);
  for (const q of [-1, 1]) { const e = m.clone().addScaledVector(up, -q * rm * 1.0).addScaledVector(n, rm * 0.55); bin.add(alloy, new THREE.CylinderGeometry(0.085 * B, 0.085 * B, 0.12 * B, 18).rotateX(Math.PI / 2), e.x, e.y, z0 + to * 0.06 * B); bin.add(steel, new THREE.CylinderGeometry(0.05 * B, 0.05 * B, 0.2 * B, 6).rotateX(Math.PI / 2), e.x, e.y, z0 + to * 0.08 * B); }
  // motor: reduction-gear drum, pole housing with its crimp bands, brush cap with two through bolts
  const zm = z0 + to * (0.21 * B + len / 2); add(can, m, rm, len * 0.78, zm); for (const u of [-0.36, 0.36]) add(steel, m, rm * 1.035, 0.03 * B, zm + u * len); add(alloy, m, rm * 0.98, 0.16 * B, zm + to * len * 0.45, 32); add(black, m, rm * 0.36, 0.05 * B, zm + to * (len * 0.45 + 0.1 * B), 20);
  for (const a of [0.6, 0.6 + Math.PI]) add(steel, m.clone().add(V(Math.cos(a) * rm * 0.8, Math.sin(a) * rm * 0.8, 0)), 0.035 * B, 0.03 * B, zm + to * (len * 0.45 + 0.095 * B), 6);
  // solenoid: can, bakelite cap, battery and motor studs, spade terminal
  const zs = z0 + to * (0.21 * B + len * 0.33), capZ = zs + to * len * 0.36; add(can, sol, rs, len * 0.6, zs); add(steel, sol, rs * 1.04, 0.03 * B, zs - to * len * 0.29); add(black, sol, rs * 0.92, 0.14 * B, capZ);
  const stud = [0.4, -0.4].map(q => sol.clone().addScaledVector(up, q * rs)); for (const p of stud) { add(copper, p, 0.028 * B, 0.13 * B, capZ + to * 0.12 * B, 10); add(steel, p, 0.05 * B, 0.035 * B, capZ + to * 0.1 * B, 6); }
  bin.add(steel, new THREE.BoxGeometry(0.05 * B, 0.012 * B, 0.09 * B), sol.x + n.x * rs * 0.5, sol.y + n.y * rs * 0.5, capZ + to * 0.11 * B);
  bin.flush(g);
  // braided strap from the solenoid's motor stud down to the brush cap; battery cable and trigger wire in the wiring layer
  const strap = new Runs(B), braid = dress(ext('#c08a52', 0.7, 0.5, 0.75), 'braid', 2), s1 = at(stud[1], capZ + to * 0.15 * B), s2 = m.clone().addScaledVector(up, rm * 0.62).setZ(zm + to * len * 0.42);
  strap.run(braid, [s1, s1.clone().add(V(0, 0, to * 0.06 * B)), s2.clone().addScaledVector(up, rm * 0.5).add(V(0, 0, to * 0.1 * B)), s2], 0.035 * B, { seg: 20 }); strap.flush(g);
  const lead = new THREE.Group(); o.soft.add(lead); const lr = new Runs(B), red = ext('#a3201b', 0.6, 0.6, 0.05), c0 = at(stud[0], capZ + to * 0.16 * B), outV = spots[0].out;
  lr.cyl(H.metal, c0, V(0, 0, 1), 0.06 * B, 0.03 * B, 12);
  const F = o.feed && o.feed.dot(outV) > 0 ? o.feed : null, F1 = F?.clone().add(V(0, 0, -to * 0.2 * B)).addScaledVector(outV, 0.05 * B);
  if (F && F1) { lr.run(red, [c0, c0.clone().add(V(0, 0, to * 0.14 * B)), c0.clone().lerp(F1, 0.55).addScaledVector(outV, 0.1 * B), F1, F], 0.042 * B, { seg: 34, around: 12 }); lr.cyl(H.charge, F.clone().add(V(0, 0, -to * 0.05 * B)), V(0, 0, 1), 0.056 * B, 0.1 * B); }
  else { lr.run(red, [c0, c0.clone().add(V(0, 0, to * 0.14 * B)), c0.clone().addScaledVector(outV, 0.3 * B).add(V(0, -0.25 * B, to * 0.24 * B)), c0.clone().addScaledVector(outV, 0.42 * B).add(V(0, -0.8 * B, to * 0.2 * B))], 0.042 * B, { seg: 30, around: 12, open: 'b' });
  lr.cyl(black, c0.clone().addScaledVector(outV, 0.42 * B).add(V(0, -0.84 * B, to * 0.2 * B)), V(0, 1, 0), 0.055 * B, 0.12 * B, 16); }
  const t0 = sol.clone().addScaledVector(n, rs * 0.5).setZ(capZ + to * 0.17 * B); lr.plug(H.plug, t0, V(0, 0, 1), 0.7); lr.run(H.wire, [t0, t0.clone().add(V(0, 0, to * 0.1 * B)), t0.clone().addScaledVector(outV, 0.12 * B).add(V(0, 0, to * 0.12 * B)), at(sol.clone().addScaledVector(outV, rs * 1.02), zs)], 0.016 * B); lr.flush(lead);
  // moving parts: pinion with its one-way clutch on a splined shaft, fork, plunger, armature
  const STROKE = 0.2 * B, solid = new THREE.MeshStandardMaterial({ color: '#d3d6d9', metalness: 0.92, roughness: 0.22 }), brass = new THREE.MeshStandardMaterial({ color: '#c6a04c', metalness: 0.85, roughness: 0.3 }), wound = new THREE.MeshStandardMaterial({ color: '#b87333', metalness: 0.85, roughness: 0.35 });
  const pinion = new THREE.Group(); pinion.position.copy(at(P, z + to * STROKE)); g.add(pinion);
  { const b = new Bin(), add2 = Math.min(0.02 * B, pr * 0.24); b.add(solid, slab(toothedShape(PINION_TEETH, pr, add2, add2 * 1.1, 0, pr * 0.4), 0.11 * B)); b.add(brass, cylZ(pr * 1.15, 0.07 * B, 28), 0, 0, to * 0.1 * B); for (const q of [0.15, 0.2]) b.add(solid, cylZ(pr * 1.25, 0.014 * B, 28), 0, 0, to * q * B); b.flush(pinion); }
  const shaft = new THREE.Mesh(slab(toothedShape(8, pr * 0.46, pr * 0.06, pr * 0.06, 0), 0.62 * B), solid); shaft.position.copy(at(P, z + to * 0.23 * B)); g.add(shaft);
  const pivot = P.clone().lerp(sol, 0.52), fork = new THREE.Group(); fork.position.copy(at(pivot, z + to * 0.36 * B)); g.add(fork);
  { // the fork lies in the plane of the pinion shaft and the solenoid axis
    const d = sol.clone().sub(P).setZ(0), L = d.length(), axis = d.clone().normalize(), b = new Bin(), R = new THREE.Matrix4().makeRotationZ(Math.atan2(axis.y, axis.x));
    b.add(brass, new THREE.BoxGeometry(L * 0.98, 0.05 * B, 0.045 * B).translate(L * 0.02, 0, 0), 0, 0, 0, R); b.add(solid, new THREE.CylinderGeometry(0.03 * B, 0.03 * B, 0.16 * B, 12), 0, 0, 0, R); fork.userData.axis = V(-axis.y, axis.x, 0); fork.userData.k = STROKE / (L * 0.52); b.flush(fork); }
  const plunger = new THREE.Mesh(cylZ(rs * 0.3, 0.34 * B, 20), solid); g.add(plunger);
  const arm = new THREE.Group(); arm.position.copy(at(m, zm)); g.add(arm);
  { const b = new Bin(); b.add(can, cylZ(rm * 0.52, len * 0.5, 24)); for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; b.add(wound, new THREE.BoxGeometry(rm * 0.16, rm * 0.13, len * 0.56), Math.cos(a) * rm * 0.55, Math.sin(a) * rm * 0.55, 0); } b.add(wound, cylZ(rm * 0.34, 0.12 * B, 24), 0, 0, to * len * 0.33); b.add(solid, cylZ(rm * 0.12, len * 0.95, 14)); b.flush(arm); }
  tagExplode(g, 'rotating', spots[0].out.clone().multiplyScalar(1.5 * B), {}); tagExplode(lead, 'rotating', spots[0].out.clone().multiplyScalar(1.5 * B), { leader: false });
  let turns = 0, free = 0, w = 0, last = 0; const q0 = new THREE.Quaternion();
  return {
    mats: [solid, brass, wound], softs: [lead], at: at(P.clone().lerp(m, 0.5), z + to * 0.3 * B), look: spots[0].out.clone().multiplyScalar(0.8).add(V(0, 0.45, -to * 0.75)), reach: 4.6 * B,
    update(s, dt) {
      const d = s.paused ? 0 : dt * s.timeScale, p = s.pinion, crank = -s.theta * DEG;
      pinion.position.z = z + to * STROKE * (1 - p); plunger.position.set(sol.x, sol.y, zs - to * (len * 0.3 + 0.08 * B) + to * 0.1 * B * p);
      fork.quaternion.copy(q0.setFromAxisAngle(fork.userData.axis as V3, to * (0.5 - p) * (fork.userData.k as number)));
      if (p > 0.98) {   // in mesh: tooth for tooth with the ring gear
        const a = meshPhase(crank, teeth, psi, PINION_TEETH); let step = a - last; step -= Math.round(step / (Math.PI * 2)) * Math.PI * 2; if (d > 0) w = Math.abs((s.rpm * 6 * DEG * teeth) / PINION_TEETH); turns = a; last = a; free = 0;
      } else { w *= Math.exp(-3 * d); free += w * d; turns = last + free; if (p < 0.02 && w < 0.5) { last = turns; free = 0; } }
      pinion.rotation.z = turns; shaft.rotation.z = turns; arm.rotation.z = -turns * 4.2;
    },
  };
}

/**
 * Recoil starter on the flywheel end (+z, outwards): slotted shroud, rope reel with its rewind spring, two pawls that swing out into a
 * notched cup on the flywheel, and a braided cord to a T-handle. shortcut: the cord comes out about a third of the real arm's length.
 */
export function recoilStarter(o: { parent: THREE.Object3D; crank: THREE.Object3D; z: number; R: number; exit: number; dir: V3; stroke: number; color: string; style: 'elasto' | 'mower' | 'ez'; ext: ExtMat; legs?: number }): StarterRig {
  const { R, z, ext } = o, g = new THREE.Group(), bin = new Bin(); g.position.z = z; o.parent.add(g);
  const cover = ext(o.color, 0.3, 0.45, 0.1), dark = ext('#17181a', 0.45, 0.7, 0.1), steel = ext('#c4c8cb', 0.6, 0.28, 0.9);
  const lathe = (p: [number, number][], seg = 56) => new THREE.LatheGeometry(p.map(([r, h]) => new THREE.Vector2(r * R, h * R)), seg).rotateX(Math.PI / 2);
  bin.add(cover, lathe([[1.0, -0.06], [1.02, 0], [1.02, 0.14], [0.97, 0.26], [0.86, 0.35], [0.52, 0.44], [0.34, 0.45], [0.31, 0.49], [0.14, 0.5], [0.001, 0.5]])); bin.add(cover, lathe([[1.0, -0.06], [1.12, -0.06], [1.12, 0], [1.02, 0]]));
  for (let i = 0; i < 26; i++) { const a = (i / 26) * Math.PI * 2; bin.add(dark, new THREE.BoxGeometry(0.34 * R, 0.05 * R, 0.03 * R).rotateY(0.26).translate(0.69 * R, 0, 0.4 * R).rotateZ(a)); }
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 + 0.1; bin.add(dark, new THREE.BoxGeometry(0.02 * R, 0.16 * R, 0.1 * R).translate(1.02 * R, 0, 0.08 * R).rotateZ(a)); }
  for (let i = 0; i < 4; i++) { const a = o.exit + Math.PI / 4 + (i * Math.PI) / 2, x = Math.cos(a) * 1.13 * R, y = Math.sin(a) * 1.13 * R, L = o.legs ?? 0; bin.add(cover, cylZ(0.1 * R, 0.1 * R + L, 18), x, y, -0.02 * R - L / 2); bin.add(steel, cylZ(0.055 * R, 0.06 * R, 6), x, y, 0.06 * R); }
  bin.add(steel, cylZ(0.05 * R, 0.5 * R, 16), 0, 0, 0.24 * R);
  // where the cord leaves: a lipped guide
  const E = V(Math.cos(o.exit) * 1.02 * R, Math.sin(o.exit) * 1.02 * R, 0.17 * R), dir = o.dir.clone().normalize(), Q = new THREE.Quaternion().setFromUnitVectors(UP, dir), eye = E.clone().addScaledVector(dir, 0.1 * R);
  bin.add(cover, new THREE.CylinderGeometry(0.13 * R, 0.17 * R, 0.24 * R, 20), 0, 0, 0, aim(E.clone().addScaledVector(dir, 0.02 * R), dir)); bin.add(steel, new THREE.TorusGeometry(0.07 * R, 0.028 * R, 8, 20).rotateX(Math.PI / 2), 0, 0, 0, aim(E.clone().addScaledVector(dir, 0.14 * R), dir)); bin.flush(g);
  const solid = new THREE.MeshStandardMaterial({ color: '#cfd2d5', metalness: 0.9, roughness: 0.25 }), reelM = new THREE.MeshStandardMaterial({ color: '#d7d3c4', metalness: 0.05, roughness: 0.5 }), rope = dress(new THREE.MeshStandardMaterial({ color: '#dcdfe1', metalness: 0, roughness: 0.85 }), 'braid', 2.5), grip = new THREE.MeshStandardMaterial({ color: '#1b1c1e', metalness: 0, roughness: 0.75 }), accent = new THREE.MeshStandardMaterial({ color: o.style === 'elasto' ? '#f37a1f' : '#8b8f93', metalness: 0.1, roughness: 0.5 });
  const reel = new THREE.Group(), turns = o.stroke / (2 * Math.PI * 0.5 * R) + 0.6; g.add(reel);
  { const b = new Bin(); b.add(reelM, lathe([[0.14, 0.12], [0.62, 0.12], [0.62, 0.15], [0.46, 0.16], [0.46, 0.24], [0.62, 0.25], [0.62, 0.28], [0.14, 0.28], [0.14, 0.12]], 48)); b.flush(reel); }
  const wound = [0.175, 0.2, 0.225].map((h, i) => { const t = new THREE.Mesh(new THREE.TorusGeometry((0.5 + 0.02 * i) * R, 0.03 * R, 8, 44), rope); t.position.z = h * R; reel.add(t); return t; });
  // flat rewind spring: tight coils that wind up as the cord comes out
  const coil = new THREE.CatmullRomCurve3(Array.from({ length: 97 }, (_, i) => { const u = i / 96, a = u * Math.PI * 12, r = (0.1 + 0.4 * u) * R; return V(Math.cos(a) * r, Math.sin(a) * r, 0); })), spring = new THREE.Mesh(new THREE.TubeGeometry(coil, 300, 0.012 * R, 4).scale(1, 1, 3.2), solid); spring.position.z = 0.36 * R; g.add(spring);
  const pawls = [0, Math.PI].map(a => { const p = new THREE.Group(); p.position.set(Math.cos(a) * 0.2 * R, Math.sin(a) * 0.2 * R, 0.08 * R); p.rotation.z = a; const m = new THREE.Mesh(slab(armShape([[0, 0, 0.055 * R], [0.02 * R, 0.17 * R, 0.022 * R]]), 0.05 * R), solid); p.add(m); reel.add(p); return p; });
  // the notched cup they catch, on the flywheel
  const cup = new THREE.Mesh(new THREE.ExtrudeGeometry(cupShape(R), { depth: 0.09 * R, bevelEnabled: false }), solid); cup.position.z = z + 0.03 * R; o.crank.add(cup); const stem = new THREE.Mesh(cylZ(0.3 * R, 0.1 * R + (o.legs ?? 0), 24), solid); stem.position.z = z - 0.02 * R - (o.legs ?? 0) / 2; o.crank.add(stem);
  const tang = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * R, 0.03 * R, 1, 8), rope); { const a = V(Math.cos(o.exit + 0.5) * 0.52 * R, Math.sin(o.exit + 0.5) * 0.52 * R, 0.2 * R), d = eye.clone().sub(a); tang.scale.y = d.length(); tang.position.copy(a).lerp(eye, 0.5); tang.quaternion.setFromUnitVectors(UP, d.normalize()); g.add(tang); }
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * R, 0.03 * R, 1, 10).translate(0, 0.5, 0), rope); cord.position.copy(eye); cord.quaternion.copy(Q); g.add(cord);
  const hand = new THREE.Group(); hand.quaternion.copy(Q); g.add(hand); const rest = (o.style === 'elasto' ? 0.42 : 0.28) * R;
  { const b = new Bin(); b.add(grip, new THREE.CapsuleGeometry(0.12 * R, 0.62 * R, 6, 18).rotateX(Math.PI / 2), 0, 0.12 * R, 0); b.add(grip, new THREE.CylinderGeometry(0.11 * R, 0.075 * R, 0.16 * R, 18), 0, 0, 0); for (const q of [-0.22, -0.11, 0, 0.11, 0.22]) b.add(accent, new THREE.TorusGeometry(0.121 * R, 0.012 * R, 6, 24), 0, 0.12 * R, q * R);
    if (o.style === 'elasto') { for (let i = 0; i < 5; i++) b.add(i % 2 ? accent : grip, new THREE.TorusGeometry(0.062 * R, 0.024 * R, 8, 20).rotateX(Math.PI / 2), 0, (-0.1 - i * 0.045) * R, 0); b.add(grip, new THREE.CylinderGeometry(0.055 * R, 0.055 * R, 0.24 * R, 14), 0, -0.18 * R, 0); }
    b.flush(hand); }
  let was = 0;
  return {
    mats: [solid, reelM, rope, grip, accent], softs: [], at: V(0, 0, z), look: V(-0.35, 0.3, 1), reach: 6.5 * R,
    update(s) {
      const c = s.cord, pull = c > was + 1e-5; was = c;
      // the first part of the pull stretches the handle's own spring
      const give = o.style === 'elasto' && pull ? 0.1 * R * Math.sin(Math.PI * Math.min(1, c * 1.4)) : 0, L = rest + c * o.stroke + give;
      hand.position.copy(eye).addScaledVector(dir, L); cord.scale.y = L; reel.rotation.z = -c * turns * Math.PI * 2;
      spring.rotation.z = -c * Math.PI * 1.6; spring.scale.set(1 - 0.34 * c, 1 - 0.34 * c, 1);
      for (const w of wound) w.scale.set(1 - 0.08 * c, 1 - 0.08 * c, 1);
      for (let i = 0; i < 2; i++) pawls[i].children[0].rotation.z += ((pull ? -0.95 : 0.35) - pawls[i].children[0].rotation.z) * 0.35;
    },
  };
}
const cupShape = (R: number) => { const s = new THREE.Shape(), n = 6; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, b = ((i + 0.86) / n) * Math.PI * 2; if (!i) s.moveTo(0.42 * R, 0); s.absarc(0, 0, 0.42 * R, a, b, false); s.absarc(0, 0, 0.36 * R, b, ((i + 1) / n) * Math.PI * 2, false); } s.closePath(); const h = new THREE.Path(); h.absarc(0, 0, 0.33 * R, 0, Math.PI * 2, true); s.holes.push(h); return s; };

/** How far the starter box reaches below the crank, in flywheel radii. */
export const BUMP_DEPTH = 3.9;
/** Starter box of a nitro car: a 12 V motor turns a rubber wheel that comes up under the flywheel. `at` = centre of the flywheel, `floor` = height of the ground, both in the parent's frame. */
export function bumpBox(o: { parent: THREE.Object3D; at: V3; flyR: number; floor: number; ext: ExtMat; H: HoseMats }): StarterRig {
  const { at, flyR: F, floor, ext, H } = o, g = new THREE.Group(), bin = new Bin(), Rw = F, LIFT = 0.4 * F, top = at.y - F - 0.62 * Rw, h = top - floor, W = 3.9 * F, D = 3.1 * F; g.position.set(at.x, 0, at.z); o.parent.add(g);
  const shell = ext('#20242a', 0.45, 0.5, 0.35), plateM = dress(ext('#7f868d', 0.5, 0.4, 0.8), 'brushed', 0.6), steel = ext('#c4c8cb', 0.6, 0.28, 0.9), motorM = ext('#4a4e53', 0.6, 0.35, 0.8), red = ext('#b3261e', 0.6, 0.5, 0.1), black = ext('#141517', 0.6, 0.7, 0.05);
  const slabY = (w: number, d: number, t: number, m: THREE.Material, y: number, hole = false) => { const s = new THREE.Shape(); s.moveTo(-w / 2, -d / 2); s.lineTo(w / 2, -d / 2); s.lineTo(w / 2, d / 2); s.lineTo(-w / 2, d / 2); s.closePath(); if (hole) { const p = new THREE.Path(); p.moveTo(-Rw * 1.02, -0.36 * F); p.lineTo(-Rw * 1.02, 0.36 * F); p.lineTo(Rw * 1.02, 0.36 * F); p.lineTo(Rw * 1.02, -0.36 * F); s.holes.push(p); } bin.add(m, slab(s, t).rotateX(-Math.PI / 2), 0, y, 0); };
  slabY(W, D, 0.12 * F, plateM, top, true); slabY(W, D, 0.1 * F, shell, floor + 0.16 * F); const wall = h - 0.2 * F;
  for (const q of [-1, 1]) { bin.add(shell, new THREE.BoxGeometry(W, wall, 0.09 * F), 0, floor + 0.2 * F + wall / 2, q * (D / 2 - 0.05 * F)); bin.add(shell, new THREE.BoxGeometry(0.09 * F, wall, D), q * (W / 2 - 0.05 * F), floor + 0.2 * F + wall / 2, 0); for (const r of [-1, 1]) { bin.add(black, new THREE.CylinderGeometry(0.2 * F, 0.24 * F, 0.12 * F, 18), q * (W / 2 - 0.3 * F), floor + 0.06 * F, r * (D / 2 - 0.3 * F)); bin.add(steel, new THREE.CylinderGeometry(0.08 * F, 0.08 * F, 0.08 * F, 6), q * (W / 2 - 0.16 * F), top + 0.09 * F, r * (D / 2 - 0.16 * F)); } }
  bin.add(red, new THREE.CylinderGeometry(0.15 * F, 0.15 * F, 0.1 * F, 20), -W / 2 + 0.5 * F, top + 0.1 * F, -D / 2 + 0.42 * F); bin.flush(g);
  // carriage: wheel, axle, motor and belt rise together on two posts
  const lift = new THREE.Group(), rubber = new THREE.MeshStandardMaterial({ color: '#33363a', roughness: 0.95, metalness: 0 }), solid = new THREE.MeshStandardMaterial({ color: '#c9cdd0', metalness: 0.9, roughness: 0.25 }), wheel = new THREE.Group(), motor = new THREE.Group(); g.add(lift); lift.add(wheel, motor);
  { const b = new Bin(); b.add(rubber, new THREE.LatheGeometry([[0.62, -0.26], [0.95, -0.26], [1, -0.18], [1, 0.18], [0.95, 0.26], [0.62, 0.26], [0.62, -0.26]].map(([r, y]) => new THREE.Vector2(r * Rw, y * F)), 48).rotateX(Math.PI / 2)); b.add(solid, cylZ(0.64 * Rw, 0.4 * F, 40)); b.add(solid, cylZ(0.12 * Rw, 1.8 * F, 16)); for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; b.add(rubber, cylZ(0.13 * Rw, 0.43 * F, 14), Math.cos(a) * 0.4 * Rw, Math.sin(a) * 0.4 * Rw, 0); } for (let i = 0; i < 30; i++) { const a = (i / 30) * Math.PI * 2; b.add(rubber, new THREE.BoxGeometry(0.05 * F, 0.05 * F, 0.36 * F).translate(Rw * 1.0, 0, 0).rotateZ(a)); } b.flush(wheel); }
  const mb = new Bin(), mx = 1.15 * F, my = -0.75 * Rw; for (const q of [-1, 1]) { mb.add(solid, new THREE.BoxGeometry(0.4 * F, 0.5 * F, 0.12 * F), 0, 0, q * 0.8 * F); mb.add(solid, new THREE.CylinderGeometry(0.07 * F, 0.07 * F, LIFT + 0.7 * Rw, 12).translate(0, -(LIFT + 0.7 * Rw) / 2, 0), 0, -0.2 * F, q * 0.8 * F); }
  mb.add(motorM, cylZ(0.42 * F, 1.2 * F, 28), mx, my, 0.2 * F); mb.add(steel, cylZ(0.43 * F, 0.05 * F, 28), mx, my, 0.65 * F); mb.add(solid, cylZ(0.14 * F, 0.3 * F, 16), mx, my, -0.55 * F); for (const q of [-0.16, 0.16]) mb.add(red, cylZ(0.06 * F, 0.12 * F, 10), mx + q * F, my, 0.86 * F); mb.flush(lift);
  const belt = new THREE.Mesh(new THREE.ExtrudeGeometry((() => { const s = armShape([[0, 0, 0.32 * F], [mx, my, 0.2 * F]]), k = new THREE.Path(armShape([[0, 0, 0.27 * F], [mx, my, 0.15 * F]]).getPoints(1).reverse()); s.holes.push(k); return s; })(), { depth: 0.14 * F, bevelEnabled: false }), rubber); belt.position.z = -0.68 * F; lift.add(belt);
  // battery pack on the floor of the box and its leads to the carriage
  const lead = new THREE.Group(); g.add(lead); const lr = new Runs(F * 2.2), bx = V(-0.35 * F, floor + 0.62 * F, 1.12 * F); lr.box(red, bx, V(1, 0, 0), 0.8 * F, 0.6 * F, 1.7 * F, 0.08 * F); for (const q of [-1, 1]) { lr.cyl(H.metal, bx.clone().add(V(0.8 * F, 0.12 * F, q * 0.2 * F)), V(1, 0, 0), 0.07 * F, 0.12 * F, 10); lr.run(q < 0 ? H.wire : red, [bx.clone().add(V(0.8 * F, 0.12 * F, q * 0.2 * F)), bx.clone().add(V(1.05 * F, 0.14 * F, q * 0.2 * F)), V(mx - 0.4 * F, floor + 0.34 * F, q * 0.24 * F), V(mx + 0.1 * F, floor + 0.21 * F, q * 0.3 * F)], 0.05 * F, { seg: 18 }); } lr.flush(lead);
  return {
    mats: [rubber, solid], softs: [lead], at: V(at.x, at.y - F, at.z), look: V(0.55, 0.35, -1), reach: 11 * F,
    update(s) { const p = s.pinion; lift.position.y = at.y - F - Rw - LIFT * (1 - p) ** 1.2; wheel.rotation.z = (s.theta * DEG * F) / Rw * (s.starter || p > 0.98 ? 1 : p); },
  };
}
