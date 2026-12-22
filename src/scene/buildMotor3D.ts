import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { AxleUnit, EnginePreset, SimState, ViewOptions } from '../types/engine';
import { DEG, wrap } from '../sim/kinematics';
import { PHASE_UVW, phaseCurrents, slotPhase } from '../sim/motor';
import type { EngineRig } from './buildEngine3D';
import { tagClip, tagClipCore } from './clipPlane';
import { tagExplode } from './explodedView';
import { createFlowOverlay, planMotor } from './flowOverlay';
import { MM } from './buildEngine3D';
import { glow as glowing } from './hdr';
import { castOpacity, dress } from './materials';
import { hoseMaterials, Runs } from './hoses';
import { buildTestStand } from './testStand';
import { meshPhase, ringGearShape, slab, toothedShape, twoStage, freeTree } from './shapes';

const Ro = 110, Rb = 72, Rr = 71;                                       // stator outside / bore, rotor radius, mm
const SUN = 40, RING = 80, PLANET = 14;                                 // double-pinion set: ring = 2 × sun
const rot = (g: THREE.BufferGeometry, z: number) => g.rotateZ(z);

/** Stator lamination outline with open slots. */
function statorShape(S: number) {
  const st = new THREE.Shape(); st.absarc(0, 0, Ro, 0, Math.PI * 2, false);
  const hole = new THREE.Path(), o = (Math.PI / S) * 0.22, w = (Math.PI / S) * 0.55;
  for (let i = 0; i < S; i++) {
    const c = (i / S) * Math.PI * 2, n = ((i + 1) / S) * Math.PI * 2;
    const pts: [number, number][] = [[Rb, c - o], [Rb + 4, c - o], [Rb + 6, c - w], [Rb + 30, c - w * 1.15], [Rb + 30, c + w * 1.15], [Rb + 6, c + w], [Rb + 4, c + o], [Rb, c + o]];
    for (let k = 0; k <= 4; k++) { const a = c + o + ((n - o - (c + o)) * k) / 4; pts.push([Rb, a]); }
    pts.forEach(([r, a], j) => { const x = r * Math.cos(a), y = r * Math.sin(a); if (!i && !j) hole.moveTo(x, y); else hole.lineTo(x, y); });
  }
  st.holes.push(hole);
  return st;
}

/** Salient-pole rotor core of a separately excited machine: a hub, one tooth per pole, each with a wide shoe at the air gap. */
function salientShape(P: number) {
  const s = new THREE.Shape(), hw = 12, sh = (Math.PI / P) * 0.74;
  for (let p = 0; p < P; p++) {
    const c = (p / P) * Math.PI * 2;
    const at = (x: number, y: number, first = false) => { const X = x * Math.cos(c) - y * Math.sin(c), Y = x * Math.sin(c) + y * Math.cos(c); if (first) s.moveTo(X, Y); else s.lineTo(X, Y); };
    at(30, -hw, p === 0); at(56, -hw); at(60 * Math.cos(sh), -60 * Math.sin(sh));
    for (let k = 0; k <= 8; k++) { const a = -sh + (2 * sh * k) / 8; at((Rr - 1) * Math.cos(a), (Rr - 1) * Math.sin(a)); }
    at(60 * Math.cos(sh), 60 * Math.sin(sh)); at(56, hw); at(30, hw);
  }
  return s;
}
/** One pole's copper coil: a trapezoid of turns down each side of the tooth, joined over both ends. */
function fieldCoil(Ls: number, P: number) {
  const side = (y: number) => {
    const inW = 33 * Math.tan(Math.PI / P) - 0.6, outW = 55 * Math.tan(Math.PI / P) - 3;
    const s = new THREE.Shape(); s.moveTo(33, y * 12.6); s.lineTo(55, y * 12.6); s.lineTo(55, y * Math.max(16, outW)); s.lineTo(33, y * Math.max(13.6, inW)); s.closePath();
    return slab(s, Ls + 8);
  };
  const end = (z: number) => new THREE.BoxGeometry(21, 40, 11).translate(44.5, 0, z * (Ls / 2 + 8)).toNonIndexed();
  return mergeGeometries([side(1), side(-1), end(1), end(-1)])!;
}

interface Unit { group: THREE.Group; shell: THREE.Group; gears: THREE.Group; piping: THREE.Group; inverter: THREE.Vector3; planetary?: THREE.Vector3; update(d: { rotor: number; carrier: number; ring: number }, s: SimState): void }

/**
 * Electric drive units, modelled in millimetres like the piston engines: stator lamination stack with its slots, a
 * distributed 3-phase winding (each slot's conductors glow with their phase current), the rotor (buried V magnets, or
 * copper-wound poles fed with DC through slip rings), the reduction gears and the inverter with its orange HV cables.
 * Two-motor cars show the rear unit at the origin and the front one ahead of it.
 */
export function buildMotor3D(e: EnginePreset): EngineRig {
  const m = e.electric!, S = m.slots, P = m.poles, eesm = m.rotor === 'eesm';
  const root = new THREE.Group(), unit = new THREE.Group();
  unit.scale.setScalar(MM); root.add(unit);
  const own: THREE.Material[] = [];
  const std = (color: string, rough: number, metal: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const mt = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }); own.push(mt); return mt;
  };
  const housingMat = std(e.look.block, 0.45, 0.75, { transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
  const accentMat = std(e.look.cover, 0.4, 0.3, { transparent: true, opacity: 0.5, depthWrite: false });
  const laminMat = std('#3a3b3d', 0.5, 0.8), rotorMat = std('#4a4b4e', 0.4, 0.85), steel = std('#c8c8c8', 0.25, 0.9), copper = std('#b87333', 0.32, 0.9);
  const magN = std('#c0262d', 0.35, 0.4), magS = std('#6b6d70', 0.35, 0.6), hv = std('#ff7a1a', 0.45, 0.2), carbon = std('#17181a', 0.85, 0.05);
  // shielded high-voltage cable, and the low-voltage looms and coolant hoses that fade with the housing
  const shielded = dress(std('#ff7a1a', 0.6, 0.15), 'braid', 1), faded: { m: THREE.MeshStandardMaterial; base: number }[] = [], softs: THREE.Group[] = [];
  const H = hoseMaterials((color, base, rough = 0.5, metal = 0.3) => { const mt = std(color, rough, metal, { transparent: true }); faded.push({ m: mt, base }); return mt; }), V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** Bolted gland where a high-voltage cable enters a housing. */
  const gland = (r: Runs, at: THREE.Vector3, dir: THREE.Vector3) => { r.box(hv, at.clone().addScaledVector(dir, 5), dir, 38, 38, 10, 3); r.cyl(hv, at.clone().addScaledVector(dir, 20), dir, 14.5, 26, 20); r.cyl(carbon, at.clone().addScaledVector(dir, 35), dir, 13, 6, 20); const s = Math.abs(dir.x) > 0.7 ? V(0, 0, 1) : V(1, 0, 0), u = s.clone().cross(dir); for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) r.cyl(steel, at.clone().addScaledVector(dir, 11).addScaledVector(s, a * 14).addScaledVector(u, b * 14), dir, 3.4, 5, 6); };
  const gearMat = std('#b5b6b2', 0.3, 0.9), alloy = std('#b9bab6', 0.35, 0.8);
  // DC excitation: the rotor copper and its supply light up with the field current
  const fieldMat = glowing(std('#b87333', 0.3, 0.85, { emissive: new THREE.Color('#FF9A2E'), emissiveIntensity: 0 }));
  const brakeMat = std('#6b2320', 0.5, 0.3, { emissive: new THREE.Color('#E5322D'), emissiveIntensity: 0 }), clutchMat = std('#1f5a43', 0.5, 0.3, { emissive: new THREE.Color('#34D399'), emissiveIntensity: 0 });
  const phaseSets: THREE.MeshStandardMaterial[][] = [];

  const buildUnit = (u: AxleUnit, twoSpeed: boolean, battery: boolean): Unit => {
    const Ls = u.stackMm, group = new THREE.Group(), rotor = new THREE.Group(), shell = new THREE.Group(), gears = new THREE.Group(), piping = new THREE.Group();
    group.add(rotor, shell, gears, piping);
    const add = (g: THREE.Object3D, geo: THREE.BufferGeometry, mt: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, mt); o.position.set(x, y, z); g.add(o); return o; };
    const cyl = (r: number, len: number, seg = 32, r2 = r) => new THREE.CylinderGeometry(r, r2, len, seg).rotateX(Math.PI / 2);
    const box = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 4, r);
    // ---- stator and its winding: one conductor bundle per slot, coloured by its phase, plus copper end turns ----
    add(group, slab(statorShape(S), Ls), laminMat);
    const phaseMats = PHASE_UVW.map(c => std('#b87333', 0.3, 0.85, { emissive: new THREE.Color(c), emissiveIntensity: 0 })); phaseSets.push(phaseMats);
    const condGeo = new THREE.BoxGeometry(Math.min(14, 500 / S), 20, Ls + 36);
    const conductors = Array.from({ length: S }, (_, i) => {
      const { phase, sign } = slotPhase(i, S, P), a = (i / S) * Math.PI * 2;
      const c = add(group, condGeo, phaseMats[phase], Math.cos(a) * (Rb + 19), Math.sin(a) * (Rb + 19)); c.rotation.z = a - Math.PI / 2;
      return { mesh: c, phase, sign };
    });
    for (const z of [-1, 1]) add(group, new THREE.TorusGeometry(Rb + 19, 13, 12, 72), copper, 0, 0, z * (Ls / 2 + 22));
    // ---- rotor ----
    const backEnd = -(Ls / 2 + (eesm ? 132 : 60)), gz = Ls / 2 + 75;
    const shaftLen = gz + 20 - backEnd;
    add(rotor, cyl(18, shaftLen), steel, 0, 0, (gz + 20 + backEnd) / 2);
    if (eesm) {
      add(rotor, slab(salientShape(P), Ls), rotorMat);
      const coils = Array.from({ length: P }, (_, p) => rot(fieldCoil(Ls, P), (p / P) * Math.PI * 2));
      add(rotor, mergeGeometries(coils)!, fieldMat); coils.forEach(c => c.dispose());
      add(rotor, cyl(29, Ls), rotorMat);
      // slip rings on an insulated sleeve; the carbon brushes stand still and press on them
      add(rotor, cyl(23, 66), carbon, 0, 0, -(Ls / 2 + 88));
      const brushBox = add(piping, box(46, 40, 72, 6), alloy, 0, 74, -(Ls / 2 + 88)); brushBox.userData.brush = true;
      for (const k of [0, 1]) {
        const z = -(Ls / 2 + 72 + k * 32);
        add(rotor, cyl(27, 15, 40), copper, 0, 0, z);
        add(rotor, new THREE.BoxGeometry(5, 5, Ls / 2 + 20 - 52 + k * 32), fieldMat, k ? 16 : -16, 10, (z - Ls / 2 - 6) / 2 - 10);  // lead from the ring to the coils
        for (const o of [add(group, new THREE.BoxGeometry(15, 26, 11), carbon, 0, 27 + 13, z), add(group, new THREE.CylinderGeometry(6, 6, 16, 12, 4, true), steel, 0, 27 + 33, z)]) tagExplode(o, 'induction', new THREE.Vector3(0, 240, 0), { leader: false });
        const lead = new THREE.CatmullRomCurve3([new THREE.Vector3(k ? 14 : -14, 92, z), new THREE.Vector3(k ? 20 : -20, Ro + 30, z), new THREE.Vector3(k ? 24 : -24, Ro + 62, -Ls / 2 - 34)]);
        add(piping, new THREE.TubeGeometry(lead, 20, 5, 10), fieldMat);
      }
      const cover = add(shell, new THREE.CylinderGeometry(58, 58, 84, 48, 1, true).rotateX(Math.PI / 2), housingMat, 0, 0, -(Ls / 2 + 88)); cover.renderOrder = 1;
    } else {
      add(rotor, cyl(Rr - 1, Ls, 64), rotorMat);
      const n: THREE.BufferGeometry[][] = [[], []], w = (0.2 * 6) / P;
      for (let p = 0; p < P; p++) for (const sd of [-1, 1]) {
        const a = (p / P) * Math.PI * 2 + sd * w;
        n[p % 2].push(new THREE.BoxGeometry(5.5, 24 * Math.min(1, 6.8 / P), Ls * 1.002).rotateZ(a + sd * 0.55).translate(Math.cos(a) * 54, Math.sin(a) * 54, 0));
      }
      n.forEach((g, i) => { add(rotor, mergeGeometries(g)!, i ? magS : magN); g.forEach(x => x.dispose()); });
    }
    add(rotor, new THREE.BoxGeometry(6, 10, shaftLen), steel, 0, 18, (gz + 20 + backEnd) / 2);
    // ---- housing (water jacket) with cooling ribs and an end bell ----
    add(shell, new THREE.CylinderGeometry(128, 128, Ls + 90, 64, 1, true).rotateX(Math.PI / 2), housingMat);
    add(shell, cyl(128, 12, 64), housingMat, 0, 0, -(Ls + 90) / 2);
    for (let k = -3; k <= 3; k++) add(shell, new THREE.TorusGeometry(129, 3, 6, 64), k % 3 ? housingMat : accentMat, 0, 0, k * (Ls / 4.7));
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 + 0.2; add(shell, cyl(9, 26, 12), housingMat, Math.cos(a) * 134, Math.sin(a) * 134, -(Ls + 74) / 2); }

    // ---- reduction gears with whole teeth that mesh ----
    const [a, b, c, d] = twoStage(u.ratio), m1 = 176 / (a + b), m2 = 192 / (c + d), oz = twoSpeed ? 48 : 0;
    const gearAt = (g: THREE.Object3D, N: number, mod: number, ph: number, w: number, z: number, hole = 0.25) => add(g, slab(toothedShape(N, (mod * N) / 2, 0.85 * mod, 0.95 * mod, ph, (mod * N * hole) / 2), w), gearMat, 0, 0, z);
    const first = new THREE.Group(), inter = new THREE.Group(), out = new THREE.Group();
    inter.position.set(88, 0, 0); out.position.set(88, -96, 0);
    gears.add(first, inter, out);
    gearAt(first, a, m1, 0, 30, gz + oz, 0.5);
    gearAt(inter, b, m1, meshPhase(0, a, 0, b), 26, gz + oz); gearAt(inter, c, m2, 0, 34, gz + oz + 40);
    add(inter, cyl(12, 90, 16), steel, 0, 0, gz + oz + 20);
    gearAt(out, d, m2, meshPhase(0, c, -Math.PI / 2, d), 30, gz + oz + 40);
    add(out, cyl(14, 640, 20), steel, 0, 0, gz + oz - 80); add(out, new THREE.SphereGeometry(34, 20, 14), gearMat, 0, 0, gz + oz + 40);
    for (const z of [gz + oz + 200, gz + oz - 370]) add(out, cyl(30, 40, 24), carbon, 0, 0, z);                          // CV joints
    const gearbox = add(shell, box(270, 300, 120 + oz, 20), housingMat, 70, -40, gz + 22 + oz / 2);

    // ---- 2-speed planetary: the rotor drives the sun, the ring drives the first spur gear ----
    let planet: { carrier: THREE.Group; ring: THREE.Group; p1: THREE.Object3D[]; p2: THREE.Object3D[] } | null = null;
    if (twoSpeed) {
      const mod = 2, rs = (mod * SUN) / 2, rr = (mod * RING) / 2, rp = (mod * PLANET) / 2, zP = gz - 6, W = 22;
      const carrier = new THREE.Group(), ring = new THREE.Group(); gears.add(carrier, ring);
      const sun = add(rotor, slab(toothedShape(SUN, rs, 0.85 * mod, 0.95 * mod, 0, 18), W), gearMat, 0, 0, zP); sun.userData.sun = true;
      const R1 = rs + rp, R2 = rr - rp, dA = Math.acos((R1 * R1 + R2 * R2 - (2 * rp) ** 2) / (2 * R1 * R2)), p1: THREE.Object3D[] = [], p2: THREE.Object3D[] = [];
      let ringPh = 0;
      for (let k = 0; k < 4; k++) {
        const q = (k / 4) * Math.PI * 2, x1 = R1 * Math.cos(q), y1 = R1 * Math.sin(q), x2 = R2 * Math.cos(q + dA), y2 = R2 * Math.sin(q + dA);
        const f1 = meshPhase(0, SUN, q, PLANET), f2 = meshPhase(f1, PLANET, Math.atan2(y2 - y1, x2 - x1), PLANET), t = q + dA;
        if (!k) ringPh = t - (PLANET * (t - f2)) / RING;
        for (const [x, y, f, list] of [[x1, y1, f1, p1], [x2, y2, f2, p2]] as const) {
          list.push(add(carrier, slab(toothedShape(PLANET, rp, 0.85 * mod, 0.95 * mod, f, 4), W * 0.94), steel, x, y, zP));
          add(carrier, cyl(4, W + 12, 12), copper, x, y, zP);
        }
      }
      // carrier plate and drum, held by the brake in 1st
      add(carrier, slab(new THREE.Shape().absarc(0, 0, 74, 0, Math.PI * 2, false) as THREE.Shape, 5), std('#8a8c8e', 0.35, 0.85, { transparent: true, opacity: 0.45 }), 0, 0, zP - W / 2 - 6);
      add(ring, slab(ringGearShape(RING, rr, 0.95 * mod, 0.85 * mod, ringPh, 90), W), gearMat, 0, 0, zP);
      add(ring, new THREE.CylinderGeometry(86, 26, 18, 40, 1, true).rotateX(-Math.PI / 2), std('#9b9d9f', 0.35, 0.85, { transparent: true, opacity: 0.4, side: THREE.DoubleSide }), 0, 0, zP + W / 2 + 10);
      add(ring, cyl(24, 22, 28), gearMat, 0, 0, zP + W / 2 + 24);
      add(gears, new THREE.TorusGeometry(80, 5, 10, 64), brakeMat, 0, 0, zP - W / 2 - 8);
      add(gears, new THREE.TorusGeometry(50, 5, 10, 64), clutchMat, 0, 0, zP - W / 2 - 14);
      planet = { carrier, ring, p1, p2 };
    }

    // ---- inverter on top, three orange phase busbars down into the stator ----
    const iy = Ro + 75, inv = add(piping, box(240, 70, Math.min(260, Ls + 90), 10), alloy, 0, iy, 0); void inv;
    add(piping, box(200, 6, Math.min(220, Ls + 50), 3), accentMat, 0, iy + 36, 0);
    const bz = Ls / 2 + 8;
    for (let k = 0; k < 3; k++) {
      add(piping, new THREE.BoxGeometry(14, 60, 10), hv, -40 + k * 40, Ro + 20, bz);
      add(piping, new THREE.BoxGeometry(18, 10, 18), std(PHASE_UVW[k], 0.4, 0.2), -40 + k * 40, Ro + 44, bz);
    }
    const zi = Math.min(260, Ls + 90) / 2, hot = new Runs(92), soft = new Runs(92), wires = new THREE.Group(); piping.add(wires); softs.push(wires);
    if (battery) {
      // pack cables: a gland each on the inverter, together in the battery's connector
      for (const x of [-60, 60]) { const from = V(x, iy, -zi); gland(hot, from, V(0, 0, -1)); hot.run(shielded, [from.clone().add(V(0, 0, -30)), from.clone().add(V(0, 2, -80)), V(x * 0.55, iy - 12, -zi - 130), V(x * 0.4, iy - 18, -zi - 172)], 11, { around: 16 }); }
      hot.box(hv, V(0, iy - 19, -zi - 196), V(0, 0, 1), 104, 52, 60, 8); hot.box(carbon, V(0, iy - 19, -zi - 230), V(0, 0, 1), 86, 38, 12, 4); hot.box(hv, V(0, iy + 11, -zi - 196), V(0, 0, 1), 26, 12, 34, 3);
    }
    hot.flush(piping);
    // coolant: through the power electronics, then into the stator jacket
    const h0 = V(-120, iy - 8, zi - 40), h1 = V(-124, 46, zi - 62), hc = soft.run(H.rubber, [h0.clone().add(V(-10, 0, 0)), h0.clone().add(V(-38, -4, 0)), h1.clone().add(V(-40, 24, 0)), h1.clone().add(V(-10, 0, 0))], 9.5, { around: 14 });
    for (const [q, u] of [[h0, 0.06], [h1, 0.94]] as const) { soft.cyl(H.metal, q.clone().add(V(-8, 0, 0)), V(1, 0, 0), 9, 26, 18); soft.clamp(H.metal, hc.getPointAt(u), hc.getTangentAt(u), 9.5); }
    const i0 = V(-120, iy - 8, -zi + 50), i1 = i0.clone().add(V(-70, -30, -90)); soft.cyl(H.metal, i0.clone().add(V(-8, 0, 0)), V(1, 0, 0), 9, 26, 18); const ic = soft.run(H.rubber, [i0.clone().add(V(-10, 0, 0)), i0.clone().add(V(-44, -4, -6)), i1.clone().add(V(4, 10, 44)), i1], 9.5, { around: 14 }); soft.clamp(H.metal, ic.getPointAt(0.08), V(1, 0, 0), 9.5); soft.cyl(H.plug, i1, ic.getTangentAt(1), 9.3, 10, 18); soft.clamp(H.metal, ic.getPointAt(0.93), ic.getTangentAt(0.93), 9.5);
    // shielded signal loom: rotor position and winding temperature from the end bell to the control connector
    const c0 = V(121, iy + 6, -zi + 60), rz = -(Ls + 90) / 2, r0 = V(96, 66, rz - 10); soft.box(H.plug, c0, V(1, 0, 0), 44, 26, 20, 4);
    soft.run(H.loom, [c0.clone().add(V(8, 0, 0)), c0.clone().add(V(34, -8, -4)), V(146, 96, rz + 6), V(120, 74, rz - 30), r0.clone().add(V(4, 2, -16)), r0.clone().add(V(0, 0, -4))], 4.6); soft.plug(H.plug, r0, V(0, 0, -1), 1.3);
    for (const [k, y] of [[0, 34], [1, 4]] as const) { const p = V(112 + k * 6, y, rz - 8); soft.plug(H.plug, p, V(0, 0, -1), 0.9); soft.run(H.wire, [p.clone().add(V(0, 0, -6)), p.clone().add(V(4, 14, -20)), V(122, 66, rz - 30), V(125, 77, rz - 24)], 1.8, { around: 6 }); }
    soft.flush(wires);
    // exploded view: the rotor slides out of the stator along its shaft, the gears and their case further; power electronics lift off
    const slide = (o: THREE.Object3D, z: number) => tagExplode(o, 'rotating', new THREE.Vector3(0, 0, z));
    slide(rotor, Ls + 260); slide(gears, Ls + 520); slide(gearbox, Ls + 900); tagExplode(piping, 'induction', new THREE.Vector3(0, 240, 0));
    tagClipCore(shell); tagClip(piping, 'casting');
    let field = 0;
    return {
      group, shell, gears, piping, inverter: new THREE.Vector3(0, iy, 0), planetary: twoSpeed ? new THREE.Vector3(0, 0, gz) : undefined,
      update: (t, s) => {
        rotor.rotation.z = -t.rotor;
        first.rotation.z = -t.ring; inter.rotation.z = (t.ring * a) / b; out.rotation.z = -(t.ring * a * c) / (b * d);
        if (planet) {
          planet.carrier.rotation.z = -t.carrier; planet.ring.rotation.z = -t.ring;
          const spin = ((t.rotor - t.carrier) * SUN) / PLANET;
          for (const p of planet.p1) p.rotation.z = spin;
          for (const p of planet.p2) p.rotation.z = -spin;
        }
        const I = phaseCurrents(e, { theta: t.rotor / DEG, torqueNm: s.torqueNm });
        for (let k = 0; k < 3; k++) phaseMats[k].emissiveIntensity = 0.15 + 2.2 * Math.abs(I[k]);
        for (const q of conductors) q.mesh.scale.x = 0.75 + 0.35 * Math.max(0, q.sign * I[q.phase]);
        field = s.exc; fieldMat.emissiveIntensity = glow ? field * (1.6 + 4 * Math.min(1, Math.abs(s.torqueNm) / e.peakNm)) : 0;
      },
    };
  };
  let glow = true;
  const rear = buildUnit(m.rear ?? { kw: 0, nm: 0, ratio: m.gearRatio, stackMm: 140 }, !!m.gears, true);
  const units = [rear];
  if (m.front) {
    const front = buildUnit(m.front, false, false); front.group.position.x = 640; units.push(front);
    for (const z of [-50, 50]) { // HV link: inverter to inverter
      const A = rear.inverter.clone().add(V(120, -8, z)), B = front.inverter.clone().add(V(640 - 120, -8, z)), r = new Runs(92);
      gland(r, A, V(1, 0, 0)); gland(r, B, V(-1, 0, 0)); r.run(shielded, [A.clone().add(V(30, 0, 0)), A.clone().add(V(80, -4, 0)), A.clone().lerp(B, 0.5).add(V(0, -46, 0)), B.clone().add(V(-80, -4, 0)), B.clone().add(V(-30, 0, 0))], 11, { seg: 40, around: 16 }); r.flush(rear.piping);
    }
  }
  unit.add(...units.map(u => u.group));

  // ---- test stand ----
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(unit);
  const size = bounds.getSize(new THREE.Vector3()), centre = bounds.getCenter(new THREE.Vector3());
  // cradled by the stator housing: outer flank of the first and last unit
  const halfZ = Math.min(...units.map((_, i) => ((i ? m.front! : m.rear)?.stackMm ?? 140) / 2 + 20)), farX = units[units.length - 1].group.position.x;
  const points = [-1, 1].flatMap(sd => [-halfZ, halfZ].map(z => new THREE.Vector3((sd > 0 ? farX : 0) + sd * 116, -55, z).applyMatrix4(unit.matrixWorld)));
  const stand = buildTestStand({ engine: unit, box: bounds, u: 0.85, points });
  root.add(stand.brackets);
  const overlay = createFlowOverlay(unit, planMotor(units.map((u, i) => ({ x: u.group.position.x, stackMm: (i ? m.front! : m.rear)?.stackMm ?? 140, jacketR: 119, inverterY: u.inverter.y }))), e, 90);
  root.traverse(o2 => { const mesh = o2 as THREE.Mesh; if (mesh.isMesh && !(mesh.material as THREE.Material).transparent) { mesh.castShadow = true; mesh.receiveShadow = true; } });

  // rotor, carrier and ring angles are integrated: during a shift their ratios slide
  const turn = { rotor: 0, carrier: 0, ring: 0 }, front = { rotor: 0, carrier: 0, ring: 0 };
  let last = 0;
  const update = (s: SimState) => {
    const d = (wrap(s.theta - last + 360, 720) - 360) * DEG; last = s.theta;
    const L = m.gears ? s.evLock : 1, G = m.gears ? (2 * m.gears[1]) / (1 + L) : m.gearRatio;
    turn.rotor += d; turn.carrier += d * L; turn.ring += (d * (1 + L)) / 2;
    rear.update(turn, s);
    if (units[1]) { front.rotor += (d / G) * m.front!.ratio; front.ring = front.rotor; units[1].update(front, s); }
    brakeMat.emissiveIntensity = 1.6 * (1 - L); clutchMat.emissiveIntensity = 1.6 * L;
  };
  const setView = (v: ViewOptions) => {
    const op = v.mode === 'solid' ? 1 : v.mode === 'wire' ? 0.05 : castOpacity(0.16, v.block);
    housingMat.opacity = op; accentMat.opacity = v.mode === 'solid' ? 1 : v.mode === 'wire' ? 0.05 : castOpacity(0.5, v.block);
    for (const mt of [housingMat, accentMat]) { mt.depthWrite = mt.opacity > 0.97; mt.needsUpdate = true; }
    for (const { m: mt, base } of faded) { mt.opacity = v.mode === 'solid' ? 1 : v.mode === 'wire' ? 0.05 : castOpacity(base, v.block); mt.visible = mt.opacity > 0.002; mt.depthWrite = mt.opacity > 0.97; mt.needsUpdate = true; }
    for (const w of softs) w.visible = v.wiring;
    for (const mt of own) if ('wireframe' in mt) (mt as THREE.MeshStandardMaterial).wireframe = v.mode === 'wire';
    glow = v.gas;
    for (const set of phaseSets) set.forEach((pm, k) => pm.emissive.set(v.gas ? PHASE_UVW[k] : '#000000'));
    for (const u of units) { u.shell.visible = v.mode !== 'open'; u.gears.visible = v.valvetrain; u.piping.visible = v.piping; }
    stand.setVisible(v.stand);
  };
  const at = (p: THREE.Vector3) => p.clone().applyMatrix4(unit.matrixWorld);
  return {
    root, stand, pickables: [], size, centre,
    cylinderWorld: (_i, outV) => outV.set(0, 0, 0).applyMatrix4(unit.matrixWorld),
    // close-up of the planetary set, or of the slip rings
    camView: rear.planetary ? () => ({ target: at(rear.planetary!), pos: at(new THREE.Vector3(-150, 130, rear.planetary!.z + 330)) })
      : eesm ? () => { const z = -(m.rear!.stackMm / 2 + 60); return { target: at(new THREE.Vector3(0, 20, z)), pos: at(new THREE.Vector3(-260, 170, z - 330)) }; } : undefined,
    update, inspect: overlay.update, setView, setActive: () => {},
    dispose: () => {
      overlay.dispose();
      freeTree(root); stand.dispose();
      for (const mt of own) mt.dispose();
    },
  };
}
