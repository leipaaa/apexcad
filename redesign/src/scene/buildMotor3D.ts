import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { EnginePreset, SimState, ViewOptions } from '../types/engine';
import { DEG } from '../sim/kinematics';
import { PHASE_UVW, phaseCurrents, rotorDeg, slotPhase } from '../sim/motor';
import type { EngineRig } from './buildEngine3D';
import { MM } from './buildEngine3D';

/** Toothed disc for the reduction gears. */
function gear(r: number, teeth: number, width: number, mat: THREE.Material) {
  const s = new THREE.Shape(), d = r * 0.12, N = teeth * 4;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2, rr = Math.floor(i / 2) % 2 ? r - d : r + d * 0.4;
    if (i === 0) s.moveTo(rr * Math.cos(a), rr * Math.sin(a)); else s.lineTo(rr * Math.cos(a), rr * Math.sin(a));
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false, curveSegments: 2 });
  g.translate(0, 0, -width / 2);
  return new THREE.Mesh(g, mat);
}

/**
 * Electric drive unit, modelled in millimetres like the piston engines: stator lamination stack with its slots,
 * a distributed 3-phase winding (each slot's conductors glow with their phase current), the rotor with V-shaped
 * buried magnets, the two-stage reduction gearbox and the inverter with its orange high-voltage busbars.
 */
export function buildMotor3D(e: EnginePreset): EngineRig {
  const m = e.electric!;
  const root = new THREE.Group(), unit = new THREE.Group();
  unit.scale.setScalar(MM); root.add(unit);
  const own: THREE.Material[] = [];
  const std = (color: string, rough: number, metal: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const mt = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }); own.push(mt); return mt;
  };
  const housingMat = std('#9fa09c', 0.45, 0.75, { transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
  const laminMat = std('#3a3b3d', 0.5, 0.8);
  const rotorMat = std('#4a4b4e', 0.4, 0.85);
  const steel = std('#c8c8c8', 0.25, 0.9);
  const copper = std('#b87333', 0.32, 0.9);
  const magN = std('#c0262d', 0.35, 0.4), magS = std('#6b6d70', 0.35, 0.6);
  const hv = std('#ff7a1a', 0.45, 0.2);
  const gearMat = std('#b5b6b2', 0.3, 0.9);
  const phaseMats = PHASE_UVW.map(c => std('#b87333', 0.3, 0.85, { emissive: new THREE.Color(c), emissiveIntensity: 0 }));

  const Ro = 110, Rb = 72, Rr = 71, Ls = 140, S = m.slots, P = m.poles;
  // ---- stator: lamination stack with open slots ----
  const st = new THREE.Shape(); st.absarc(0, 0, Ro, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  const o = (Math.PI / S) * 0.22, w = (Math.PI / S) * 0.55;
  for (let i = 0; i < S; i++) {
    const c = (i / S) * Math.PI * 2, n = ((i + 1) / S) * Math.PI * 2;
    const pts: [number, number][] = [[Rb, c - o], [Rb + 4, c - o], [Rb + 6, c - w], [Rb + 30, c - w * 1.15], [Rb + 30, c + w * 1.15], [Rb + 6, c + w], [Rb + 4, c + o], [Rb, c + o]];
    for (let k = 0; k <= 4; k++) { const a = c + o + ((n - o - (c + o)) * k) / 4; pts.push([Rb, a]); }
    for (const [r, a] of pts) { const x = r * Math.cos(a), y = r * Math.sin(a); if (i === 0 && r === Rb && a === c - o) hole.moveTo(x, y); else hole.lineTo(x, y); }
  }
  st.holes.push(hole);
  const statorGeo = new THREE.ExtrudeGeometry(st, { depth: Ls, bevelEnabled: false, curveSegments: 48 }).translate(0, 0, -Ls / 2);
  const stator = new THREE.Mesh(statorGeo, laminMat);
  unit.add(stator);
  // ---- winding: one conductor bundle per slot, coloured by its phase, plus copper end turns ----
  const conductors: { mesh: THREE.Mesh; phase: number; sign: number }[] = [];
  const condGeo = new THREE.BoxGeometry(14, 20, Ls + 36);
  for (let i = 0; i < S; i++) {
    const { phase, sign } = slotPhase(i, S, P);
    const a = (i / S) * Math.PI * 2;
    const c = new THREE.Mesh(condGeo, phaseMats[phase]);
    c.position.set(Math.cos(a) * (Rb + 19), Math.sin(a) * (Rb + 19), 0); c.rotation.z = a - Math.PI / 2;
    unit.add(c); conductors.push({ mesh: c, phase, sign });
  }
  for (const z of [-1, 1]) {
    const et = new THREE.Mesh(new THREE.TorusGeometry(Rb + 19, 13, 12, 72), copper); et.position.z = z * (Ls / 2 + 22); unit.add(et);
  }
  // ---- rotor: lamination drum, V-pair magnets per pole, shaft ----
  const rotor = new THREE.Group(); unit.add(rotor);
  rotor.add(new THREE.Mesh(new THREE.CylinderGeometry(Rr - 1, Rr - 1, Ls, 64).rotateX(Math.PI / 2), rotorMat));
  const magGeo = new THREE.BoxGeometry(5.5, 24, Ls * 1.002);
  for (let p = 0; p < P; p++) {
    const c = (p / P) * Math.PI * 2;
    for (const sd of [-1, 1]) {
      const a = c + sd * 0.2, mg = new THREE.Mesh(magGeo, p % 2 ? magS : magN);
      mg.position.set(Math.cos(a) * 52, Math.sin(a) * 52, 0); mg.rotation.z = a + sd * 0.55;
      rotor.add(mg);
    }
  }
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 360, 32).rotateX(Math.PI / 2), steel); shaft.position.z = 50;
  const key = new THREE.Mesh(new THREE.BoxGeometry(6, 10, 360), steel); key.position.set(0, 18, 50);
  rotor.add(shaft, key);
  // ---- housing (water jacket) and end bell ----
  const shell = new THREE.Group(); unit.add(shell);
  shell.add(new THREE.Mesh(new THREE.CylinderGeometry(128, 128, Ls + 90, 64, 1, true).rotateX(Math.PI / 2), housingMat));
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(128, 128, 12, 64).rotateX(Math.PI / 2), housingMat); cap.position.z = -(Ls + 90) / 2; shell.add(cap);
  for (let k = -3; k <= 3; k++) { const rib = new THREE.Mesh(new THREE.TorusGeometry(129, 3, 6, 64), housingMat); rib.position.z = k * 30; shell.add(rib); }
  // ---- two-stage reduction: pinion 20T → 60T, 20T → 60T = 9:1 ----
  const gz = Ls / 2 + 75;
  const pinion = gear(22, 20, 30, gearMat); pinion.position.z = gz;
  const inter = new THREE.Group(); inter.position.set(88, 0, 0);
  const g2 = gear(66, 60, 26, gearMat); g2.position.z = gz;
  const g3 = gear(24, 20, 34, gearMat); g3.position.z = gz + 40;
  inter.add(g2, g3, new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 90, 16).rotateX(Math.PI / 2).translate(0, 0, gz + 20), steel));
  const out = new THREE.Group(); out.position.set(88, -96, 0);
  const g4 = gear(72, 60, 30, gearMat); g4.position.z = gz + 40;
  const halfShaft = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 620, 20).rotateX(Math.PI / 2).translate(0, 0, gz - 90), steel);
  const diff = new THREE.Mesh(new THREE.SphereGeometry(34, 20, 14), gearMat); diff.position.z = gz + 40;
  out.add(g4, halfShaft, diff);
  unit.add(pinion, inter, out);
  const gbox = new THREE.Mesh(new RoundedBoxGeometry(270, 300, 120, 4, 20), housingMat); gbox.position.set(70, -40, gz + 22); shell.add(gbox);
  // ---- inverter on top with three orange phase busbars into the stator and the DC feed from the pack ----
  const piping = new THREE.Group(); unit.add(piping);
  const inv = new THREE.Mesh(new RoundedBoxGeometry(240, 70, 260, 4, 10), std('#b9bab6', 0.35, 0.8)); inv.position.set(0, Ro + 75, 20); piping.add(inv);
  for (let k = 0; k < 3; k++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(14, 60, 10), hv); bar.position.set(-40 + k * 40, Ro + 20, Ls / 2 + 8); piping.add(bar);
    const dot = new THREE.Mesh(new THREE.BoxGeometry(18, 10, 18), std(PHASE_UVW[k], 0.4, 0.2)); dot.position.set(-40 + k * 40, Ro + 44, Ls / 2 + 8); piping.add(dot);
  }
  for (const x of [-60, 60]) {
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(x, Ro + 80, -110), new THREE.Vector3(x, Ro + 90, -190), new THREE.Vector3(x * 1.4, Ro + 40, -300)]);
    piping.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 11, 10), hv));
  }

  // ---- floor + grid ----
  const standGroup = new THREE.Group();
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(unit);
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  const floorY = box.min.y - size.y * 0.25;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.5 }));
  own.push(floor.material as THREE.Material);
  floor.position.set(centre.x, floorY, centre.z); floor.receiveShadow = true;
  const grid = new THREE.GridHelper(Math.max(size.x, size.z) * 4, 40, 0x2a2a2a, 0x181818); grid.position.set(centre.x, floorY, centre.z);
  const base = new THREE.Mesh(new THREE.BoxGeometry(size.x * 0.8, 0.05, size.z * 0.7), std('#19191b', 0.85, 0.25));
  base.position.set(centre.x, floorY + 0.025, centre.z);
  standGroup.add(floor, grid, base);
  root.add(standGroup);
  root.traverse(o2 => { const mesh = o2 as THREE.Mesh; if (mesh.isMesh && mesh.material !== housingMat && mesh !== floor) { mesh.castShadow = true; mesh.receiveShadow = true; } });

  const update = (s: SimState) => {
    const a = rotorDeg(s.theta) * DEG;
    rotor.rotation.z = -a;
    pinion.rotation.z = -a;
    inter.rotation.z = a / 3;
    out.rotation.z = -a / 9;
    const I = phaseCurrents(e, s);
    for (let k = 0; k < 3; k++) phaseMats[k].emissiveIntensity = 0.15 + 2.2 * Math.abs(I[k]);
    for (const c of conductors) c.mesh.scale.x = 0.75 + 0.35 * Math.max(0, c.sign * I[c.phase]);
  };
  const setView = (v: ViewOptions) => {
    shell.visible = v.mode !== 'open';
    const solid = v.mode === 'solid';
    housingMat.opacity = solid ? 1 : v.mode === 'wire' ? 0.05 : 0.16;
    housingMat.depthWrite = solid; housingMat.needsUpdate = true;
    for (const mt of own) if ('wireframe' in mt) (mt as THREE.MeshStandardMaterial).wireframe = v.mode === 'wire';
    for (const pm of phaseMats) pm.emissive.setScalar(v.gas ? 1 : 0).multiply(new THREE.Color(PHASE_UVW[phaseMats.indexOf(pm)]));
    gearMat.visible = v.valvetrain;
    piping.visible = v.piping;
    standGroup.visible = v.stand;
  };
  return {
    root, pickables: [], size, centre,
    cylinderWorld: (_i, outV) => outV.set(0, 0, 0).applyMatrix4(unit.matrixWorld),
    update, setView, setActive: () => {},
    dispose: () => {
      root.traverse(o2 => { const mesh = o2 as THREE.Mesh; if (mesh.geometry) mesh.geometry.dispose(); });
      for (const mt of own) mt.dispose();
    },
  };
}
