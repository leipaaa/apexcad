import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CylinderGeom, EnginePreset, InductionConfig, SimState, ViewOptions } from '../types/engine';
import {
  DEG, PHASE_COLORS, chamberHeat, cyclePhase, pinDistance, pistonAlpha, strokeOf,
} from '../sim/kinematics';
import { headDims, kinematics, pocketAt, toBore } from '../sim/valvetrain';
import { isTurbo } from '../sim/dyno';
import { part, turboAssembly } from './parts';
import { buildFluids, FLUID_COLORS, type FluidPath } from './fluids';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createMaterials, gasMaterial, type Materials } from './materials';
import { convexHull } from './shapes';
import { buildTimingDrive, type CamWheel, type DriveLoop } from './timingDrive';
import { buildValvetrain, type CylFrame } from './valvetrain3D';

/** Everything is modelled in millimetres; the root group is scaled to world units (1 unit = 100 mm). */
export const MM = 0.01;

interface CylRig {
  geom: CylinderGeom;
  frame: THREE.Group; piston: THREE.Group; rod: THREE.Group;
  gas: THREE.Mesh; gasMat: THREE.MeshBasicMaterial;
  intakePort: THREE.Mesh; exhaustPort: THREE.Mesh; inMat: THREE.MeshBasicMaterial; exMat: THREE.MeshBasicMaterial;
  spark: THREE.Mesh; linerEdges: THREE.LineSegments;
}

export interface EngineRig {
  root: THREE.Group;
  pickables: THREE.Object3D[];
  size: THREE.Vector3; centre: THREE.Vector3;
  cylinderWorld(i: number, out: THREE.Vector3): THREE.Vector3;
  /** Close-up looking down the camshafts from the timing end, on this cylinder's bank. */
  camView?(i: number): { pos: THREE.Vector3; target: THREE.Vector3 };
  update(s: SimState, dt: number): void;
  setView(v: ViewOptions): void;
  setActive(i: number): void;
  dispose(): void;
  /** Exhaust metal that glows with heat, charge piping that tints with intake temperature, exhaust outlets for flames. */
  thermal?: { hot: THREE.MeshStandardMaterial[]; charge: THREE.MeshStandardMaterial[]; tips: THREE.Object3D[] };
}

/** An empty marker at a pipe outlet, so the viewport can find it in world space. */
export function tipAt(parent: THREE.Object3D, p: THREE.Vector3, list: THREE.Object3D[]) {
  const o = new THREE.Object3D(); o.position.copy(p); parent.add(o); list.push(o);
}

const tmpColor = new THREE.Color();

export function buildEngine3D(e: EnginePreset, cyls: CylinderGeom[], ind: InductionConfig): EngineRig {
  const mats: Materials = createMaterials();
  const exhaustTips: THREE.Object3D[] = [];
  const ownMats: THREE.Material[] = [];
  // finish matched to photos of the production engine (src/data/engines.ts → look)
  const look = e.look;
  const finishRough = look.finish === 'crinkle' ? 0.78 : look.finish === 'satin' ? 0.5 : 0.25;
  const extMat = (color: string, rough = finishRough, metal = 0.35, crinkle = false) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, transparent: true });
    if (crinkle) { m.bumpMap = crinkleTexture(); m.bumpScale = 3; }
    ownMats.push(m); extMats.push(m); return m;
  };
  const extMats: THREE.MeshStandardMaterial[] = [];
  // the studio environment lifts every surface; cast alloy reads right at ~half its paint-chip value
  const cast = new THREE.Color(look.block).multiplyScalar(0.5);
  mats.shell.color.copy(cast); mats.head.color.copy(cast);
  mats.pipeCold.color.set(look.plenum); mats.pipeCold.roughness = finishRough; mats.pipeCold.metalness = 0.45;
  if (look.finish === 'crinkle' && look.plenum === look.cover) { mats.pipeCold.bumpMap = crinkleTexture(); mats.pipeCold.bumpScale = 3; }
  const root = new THREE.Group();
  const engine = new THREE.Group();       // mm space
  engine.scale.setScalar(MM);
  root.add(engine);

  const B = e.boreMm, R = B / 2, r = e.strokeMm / 2, L = e.rodMm;
  const ch = 0.3 * B;                          // compression height (pin → crown)
  const deck = r + L + ch + 1.2;               // crown-to-head clearance at TDC ≈ 1.2 mm
  const pistonH = 0.62 * B;
  const headH = e.cam ? headDims(e).headH : 0.95 * B;
  const rowGap = B * 1.2;
  const t = 0.2 * B;                           // rod / pin width
  // camshaft position of a twin-cam head, in the bore frame (mean of both sides); it sets the head and cover width
  const heads = e.cam && e.valvetrain === 'DOHC' ? (['in', 'ex'] as const).map(sd => { const k = kinematics(e, sd); return { at: toBore(k, ...k.cam), top: toBore(k, ...k.cam)[1] + k.rb + e.cam!.inLift + 0.04 * B }; }) : null;
  const camX = heads ? (heads[0].at[0] + heads[1].at[0]) / 2 : 0, camY = heads ? heads[0].at[1] : deck + headH * 0.95;
  const headX = Math.max(1.5 * B, 2 * camX + 0.5 * B);
  const coverH = heads ? Math.max(0.34 * B, Math.max(heads[0].top, heads[1].top) - deck - headH + 0.06 * B) : 0.3 * B;
  const rearDrive = e.timingDrive === 'chain-rear', flyZ = zGap(rearDrive) * B;
  const rows = Math.max(...e.rowOf) + 1;
  const zOf = (row: number) => (row - (rows - 1) / 2) * rowGap;
  const shellGroup = new THREE.Group(), edgeGroup = new THREE.Group(), valveGroup = new THREE.Group();
  const gasGroup = new THREE.Group(), pipingGroup = new THREE.Group(), standGroup = new THREE.Group(), exteriorGroup = new THREE.Group();
  engine.add(shellGroup, edgeGroup, gasGroup, pipingGroup, exteriorGroup);
  const allMats = () => [...Object.values(mats), ...ownMats];

  // ---------- crankshaft (one rotating group; throws placed at each cylinder's derived pin angle) ----------
  const crank = new THREE.Group();
  engine.add(crank);
  const zs = cyls.map(c => zOf(c.row));
  const zMin = Math.min(...zs) - rowGap * 0.6, zMax = Math.max(...zs) + rowGap * 0.6;
  const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * B, 0.11 * B, 0.3 * B, 24).rotateX(Math.PI / 2), mats.steel);
  snout.position.z = zMin - 0.15 * B; crank.add(snout);
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * B, 0.14 * B, flyZ, 24).rotateX(Math.PI / 2), mats.steel);
  tail.position.z = zMax + flyZ / 2; crank.add(tail);
  const mainJ = new THREE.Mesh(new THREE.CylinderGeometry(0.27 * B, 0.27 * B, zMax - zMin, 32).rotateX(Math.PI / 2), mats.steel);
  mainJ.position.z = (zMin + zMax) / 2;
  crank.add(mainJ);
  const fly = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.55 * B, r + 0.55 * B, 0.1 * B, 64).rotateX(Math.PI / 2), mats.steel);
  fly.position.z = zMax + flyZ;
  const tdcMark = new THREE.Mesh(new THREE.BoxGeometry(0.06 * B, 0.3 * B, 0.13 * B), mats.spark);
  tdcMark.position.set(0, r + 0.42 * B, zMax + flyZ);
  crank.add(fly, tdcMark);
  const pinGeo = new THREE.CylinderGeometry(0.25 * B, 0.25 * B, t * 1.08, 28).rotateX(Math.PI / 2);
  const webT = 0.12 * B, webH = r + 0.36 * B;
  const webGeo = new THREE.BoxGeometry(0.62 * B, webH, webT).translate(0, webH / 2, 0);
  const cwGeo = new THREE.CylinderGeometry(r + 0.25 * B, r + 0.25 * B, webT, 32, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2);
  const seenPins = new Set<string>();
  for (const c of cyls) {
    const throwG = new THREE.Group();
    throwG.rotation.z = -c.pinDeg * DEG;
    const z = zOf(c.row);
    throwG.position.z = z;
    const pin = new THREE.Mesh(pinGeo, mats.steel);
    pin.position.y = r;
    throwG.add(pin);
    const key = `${Math.round(z)}`;
    if (!seenPins.has(key)) {
      seenPins.add(key);
      for (const side of [-1, 1]) {
        const web = new THREE.Mesh(webGeo, mats.steel); web.position.z = side * (t * 0.54 + webT / 2);
        const cw = new THREE.Mesh(cwGeo, mats.rod); cw.position.z = side * (t * 0.54 + webT / 2);
        throwG.add(web, cw);
      }
    }
    crank.add(throwG);
  }

  // ---------- per-cylinder assemblies in each bore's local frame (+Y along the bore) ----------
  // crown with valve reliefs cut parallel to the valve faces; intake side is at −es, so each hand needs its own
  const crownGeos = new Map<number, THREE.BufferGeometry>();
  const crownGeo = (es: number) => {
    let g = crownGeos.get(es);
    if (!g) { g = pistonGeometry(e, es, R * 0.985, pistonH, ch); crownGeos.set(es, g); }
    return g;
  };
  const ringGeo = new THREE.CylinderGeometry(R * 0.995, R * 0.995, 0.022 * B, 40);
  const wristGeo = new THREE.CylinderGeometry(0.11 * B, 0.11 * B, 0.8 * B, 16).rotateX(Math.PI / 2);
  const beamGeo = new THREE.BoxGeometry(t * 0.5, L, t * 0.75).translate(0, L / 2, 0);
  const bigEyeGeo = new THREE.CylinderGeometry(0.33 * B, 0.33 * B, t, 28).rotateX(Math.PI / 2);
  const smallEyeGeo = new THREE.CylinderGeometry(0.17 * B, 0.17 * B, t * 0.9, 20).rotateX(Math.PI / 2);
  const linerBottom = L - r + ch - pistonH - 4;
  const linerLen = deck - linerBottom;
  const linerGeo = new THREE.CylinderGeometry(R * 1.08, R * 1.08, linerLen, 40, 1, true).translate(0, linerBottom + linerLen / 2, 0);
  const linerEdgeGeo = new THREE.EdgesGeometry(new THREE.CylinderGeometry(R * 1.08, R * 1.08, linerLen, 12, 1, false).translate(0, linerBottom + linerLen / 2, 0));
  const headGeo = new THREE.BoxGeometry(headX, headH, Math.min(rowGap, B * 1.25) * 0.98).translate(0, deck + headH / 2, 0);
  const headEdgeGeo = new THREE.EdgesGeometry(headGeo);
  const gasGeo = new THREE.CylinderGeometry(R * 0.97, R * 0.97, 1, 32).translate(0, 0.5, 0);
  // pent-roof chamber: ridge along the crank, falling to the deck at the valves' outer edges
  const roofE = e.cam ? 0.205 * B + (e.cam.valveIn / 2) * Math.cos(e.cam.angleIn * DEG) : 0, roofH = e.cam && e.valvetrain === 'DOHC' ? roofE * Math.tan(e.cam.angleIn * DEG) : 0;
  const roofGeo = new THREE.CylinderGeometry(R * 0.97, R * 0.97, 1, 48);
  for (let i = 0, q = roofGeo.attributes.position; i < q.count; i++) q.setY(i, deck + (q.getY(i) > 0 ? Math.max(0, roofH * (1 - Math.abs(q.getX(i)) / (roofE || 1))) + 0.2 : 0));
  const portGeo = new THREE.CylinderGeometry(0.13 * B, 0.13 * B, 0.7 * B, 16).translate(0, 0.35 * B, 0);
  const sparkGeo = new THREE.SphereGeometry(0.07 * B, 12, 8);
  const plugGeo = new THREE.CylinderGeometry(0.06 * B, 0.06 * B, headH * 0.75, 10).translate(0, deck + headH * 0.42 + roofH * 0.6, 0);
  const rigs: CylRig[] = [], cylFrames: CylFrame[] = [];
  const pickables: THREE.Object3D[] = [];

  for (const c of cyls) {
    const frame = new THREE.Group();
    frame.rotation.z = -c.bankDeg * DEG;
    frame.position.z = zOf(c.row);
    engine.add(frame);
    const es = c.bankDeg < 0 ? -1 : 1;                 // exhaust side sign in local X (keeps exhausts outboard / underneath)

    const piston = new THREE.Group();
    const crown = new THREE.Mesh(crownGeo(es), mats.piston);
    crown.userData.cyl = c.index;
    piston.add(crown, new THREE.Mesh(wristGeo, mats.steel));
    for (const [y, m] of [[ch - 0.07 * B, mats.ring], [ch - 0.13 * B, mats.ring], [ch - 0.2 * B, mats.groove]] as const) {
      const ring = new THREE.Mesh(ringGeo, m); ring.position.y = y; piston.add(ring);
    }
    const rod = new THREE.Group();
    const small = new THREE.Mesh(smallEyeGeo, mats.rod); small.position.y = L;
    rod.add(new THREE.Mesh(beamGeo, mats.rod), new THREE.Mesh(bigEyeGeo, mats.rod), small);
    frame.add(piston, rod);
    pickables.push(crown);

    const liner = new THREE.Mesh(linerGeo, mats.shell);
    liner.userData.cyl = c.index;
    pickables.push(liner);
    const head = new THREE.Mesh(headGeo, mats.head);
    const sFrame = new THREE.Group(); sFrame.rotation.copy(frame.rotation); sFrame.position.copy(frame.position);
    sFrame.add(liner, head);
    shellGroup.add(sFrame);
    const linerEdges = new THREE.LineSegments(linerEdgeGeo, mats.edge);
    const eFrame = sFrame.clone(false);
    eFrame.add(linerEdges, new THREE.LineSegments(headEdgeGeo, mats.edge));
    edgeGroup.add(eFrame);

    const gasMat = gasMaterial(), inMat = gasMaterial(), exMat = gasMaterial();
    ownMats.push(gasMat, inMat, exMat);
    const gas = new THREE.Mesh(gasGeo, gasMat);
    const intakePort = new THREE.Mesh(portGeo, inMat), exhaustPort = new THREE.Mesh(portGeo, exMat);
    intakePort.position.set(-es * 0.42 * B, deck + 0.18 * B, 0); intakePort.rotation.z = es * 1.0;
    exhaustPort.position.set(es * 0.42 * B, deck + 0.18 * B, 0); exhaustPort.rotation.z = -es * 1.0;
    const gFrame = sFrame.clone(false); gFrame.add(gas, intakePort, exhaustPort);
    if (roofH) gFrame.add(new THREE.Mesh(roofGeo, gasMat)); gasGroup.add(gFrame);
    const spark = new THREE.Mesh(sparkGeo, mats.spark); spark.position.y = deck + 0.03 * B + roofH * 0.6;
    frame.add(spark, new THREE.Mesh(plugGeo, mats.rocker));

    const vFrame = sFrame.clone(false); valveGroup.add(vFrame);
    cylFrames.push({ geom: c, frame, vFrame, es });
    rigs.push({ geom: c, frame, piston, rod, gas, gasMat, intakePort, exhaustPort, inMat, exMat, spark, linerEdges });
  }
  engine.add(valveGroup);
  const hw = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.75, roughness: 0.32, side: THREE.DoubleSide });
  ownMats.push(hw);
  const vt = e.cam ? buildValvetrain(e, cylFrames, mats, hw, Math.min(rowGap, B * 1.25)) : null;

  // ---------- crankcase shell ----------
  const ccW = 2 * (r + 0.55 * B);
  const ccGeo = new THREE.BoxGeometry(ccW, ccW, zMax - zMin).translate(0, 0, (zMin + zMax) / 2);
  shellGroup.add(new THREE.Mesh(ccGeo, mats.shell));
  edgeGroup.add(new THREE.LineSegments(new THREE.EdgesGeometry(ccGeo), mats.edge));

  // ---------- exterior: block casting, cam covers, coil packs, timing cover, oil pan, front accessory drive ----------
  const blockMat = extMat('#' + cast.getHexString(), 0.6, 0.5);
  const coverMat = extMat(look.cover, finishRough, look.finish === 'gloss' ? 0.2 : 0.4, look.finish === 'crinkle');
  const stripMat = extMat(look.strip ?? look.cover, 0.45, 0.4);
  const darkMat = extMat('#1c1c1c', 0.55, 0.3);
  const tcMat = extMat('#1c1c1c', 0.55, 0.3);
  const coilMat = extMat('#121212', 0.4, 0.2);
  const alloyMat = extMat('#b9bab6', 0.3, 0.85);
  const headW = Math.min(rowGap, B * 1.25) * 0.98;
  const sideGroups = [...new Set(cyls.map(c => (c.bankDeg < 0 ? -1 : 1)))].map(sd => {
    const cs = cyls.filter(c => (c.bankDeg < 0 ? -1 : 1) === sd).sort((p, q) => zOf(p.row) - zOf(q.row));
    const angs = cs.map(c => c.bankDeg);
    const spread = (Math.max(...angs) - Math.min(...angs)) * DEG;
    return { sd, cs, bBar: angs.reduce((a, b) => a + b, 0) / angs.length, z0: zOf(cs[0].row), z1: zOf(cs[cs.length - 1].row),
      w: headX + 2 * (deck + headH) * Math.sin(spread / 2) };
  });
  const rbox = (w: number, h: number, d: number, rad: number, m: THREE.Material) =>
    new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(rad, w / 2.01, h / 2.01, d / 2.01)), m);
  for (const g of sideGroups) {
    const bank = new THREE.Group(); bank.rotation.z = -g.bBar * DEG; exteriorGroup.add(bank);
    const zc = (g.z0 + g.z1) / 2, len = g.z1 - g.z0 + headW, es = g.sd;
    const base = deck + headH - 0.02 * B;
    // block casting around the bores (water jacket wall), from the crankcase up to the deck
    const blockBot = r + 0.45 * B, blk = rbox(g.w * 0.94, deck - blockBot, len + 0.06 * B, 0.04 * B, blockMat);
    blk.position.set(0, (deck + blockBot) / 2, zc); bank.add(blk);
    // cam / valve cover
    if (e.valvetrain === 'DOHC') {
      for (const x of [-1, 1]) { const hump = rbox(0.62 * B, coverH, len, 0.12 * B, coverMat); hump.position.set(x * (camX + (g.w - headX) / 2), base + coverH / 2, zc); bank.add(hump); }
      const strip = rbox(Math.max(0.12 * B, 2 * camX - 0.62 * B), coverH * 0.76, len * 0.97, 0.05 * B, stripMat); strip.position.set(0, base + coverH * 0.42, zc); bank.add(strip);
    } else {
      const vc = rbox(g.w * 0.84, 0.3 * B, len, 0.1 * B, coverMat); vc.position.set(0, base + 0.15 * B, zc); bank.add(vc);
    }
    if (look.coils !== 'none') for (const c of g.cs) {
      const coil = look.coils === 'side' ? rbox(0.24 * B, 0.3 * B, 0.3 * B, 0.03 * B, coilMat) : rbox(0.15 * B, 0.2 * B, 0.28 * B, 0.03 * B, coilMat);
      if (look.coils === 'side') coil.position.set(es * g.w * 0.36, base + coverH + 0.02 * B, zOf(c.row));
      else coil.position.set(0, base + coverH + 0.02 * B, zOf(c.row));
      bank.add(coil);
    }
    // timing cover over the cam drive at the front of the head and block
    const tc = rbox(g.w * 0.96, deck + headH + coverH - blockBot, 0.18 * B, 0.05 * B, tcMat);
    tc.position.set(0, (deck + headH + coverH + blockBot) / 2, rearDrive ? Math.max(g.z1 + headW / 2, zMax) + 0.09 * B : Math.min(g.z0 - headW / 2, zMin) - 0.09 * B); bank.add(tc);
  }
  const ccW0 = 2 * (r + 0.55 * B);
  const lowerTc = rbox(ccW0 * 0.96, ccW0 * 0.96, 0.18 * B, 0.05 * B, tcMat); lowerTc.position.set(0, 0, rearDrive ? zMax + 0.09 * B : zMin - 0.09 * B); exteriorGroup.add(lowerTc);
  if (!e.verticalShaft) {
    const pan = rbox(ccW0 * 0.86, 0.6 * B, (zMax - zMin) * 0.92, 0.08 * B, blockMat);
    pan.position.set(0, -ccW0 / 2 - 0.28 * B, (zMin + zMax) / 2); exteriorGroup.add(pan);
  }
  // front accessory drive: crank pulley (turns with the crank), alternator, serpentine belt
  const pulleyZ = zMin - 0.16 * B - 0.13 * B, pulleyR = 0.5 * B;
  const damper = part('damper', B, { Steel: darkMat }) ?? new THREE.Mesh(new THREE.CylinderGeometry(pulleyR, pulleyR, 0.26 * B, 40).rotateX(Math.PI / 2), darkMat);
  damper.position.z = pulleyZ;
  const notch = new THREE.Mesh(new THREE.BoxGeometry(0.06 * B, 0.16 * B, 0.27 * B), alloyMat); notch.position.set(0, pulleyR - 0.08 * B, pulleyZ);
  crank.add(damper, notch);
  const flat = cyls.every(c => Math.abs(c.bankDeg) >= 80);
  const altC = flat ? new THREE.Vector2(0, ccW0 / 2 + 0.55 * B) : new THREE.Vector2(-(ccW0 / 2 + 0.55 * B), sideGroups.length > 1 ? 0 : 0.6 * B);
  const altR = 0.14 * B;
  const altModel = part('alternator', B, { Alloy: alloyMat, Steel: darkMat });
  const alt = altModel ?? new THREE.Mesh(new THREE.CylinderGeometry(0.4 * B, 0.4 * B, 0.7 * B, 28).rotateX(Math.PI / 2), alloyMat);
  alt.position.set(altC.x, altC.y, altModel ? pulleyZ : pulleyZ + 0.4 * B);
  const altP = new THREE.Mesh(new THREE.CylinderGeometry(altR, altR, 0.2 * B, 6).rotateX(Math.PI / 2), darkMat);
  altP.position.set(altC.x, altC.y, pulleyZ); exteriorGroup.add(alt, altP);
  const hull: THREE.Vector2[] = [];
  for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2; hull.push(new THREE.Vector2(Math.cos(a) * (pulleyR + 0.02 * B), Math.sin(a) * (pulleyR + 0.02 * B)), new THREE.Vector2(altC.x + Math.cos(a) * (altR + 0.02 * B), altC.y + Math.sin(a) * (altR + 0.02 * B))); }
  const beltPts = convexHull(hull).map(p => new THREE.Vector3(p.x, p.y, pulleyZ));
  exteriorGroup.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(beltPts, true), 120, 0.035 * B, 6, true), coilMat));
  const altDrive = { obj: altP, ratio: pulleyR / altR };

  // ---------- manifolds, turbos, supercharger: every pipe starts and ends on a part ----------
  const toWorld = (bank: number, lx: number, ly: number, z: number) => {
    const b = bank * DEG;
    return new THREE.Vector3(lx * Math.cos(b) + ly * Math.sin(b), -lx * Math.sin(b) + ly * Math.cos(b), z);
  };
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const tube = (pts: THREE.Vector3[], rad: number, m: THREE.Material, seg = 40) =>
    new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), seg, rad, 12), m);
  const cylAlongZ = (rad: number, len: number, m: THREE.Material, at: THREE.Vector3, rTop = rad) => {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rad, len, 24).rotateX(Math.PI / 2), m);
    c.position.copy(at); return c;
  };
  const turboWheels: THREE.Object3D[] = [];
  const crankDriven: { obj: THREE.Object3D; ratio: number }[] = [altDrive];
  const sideOf = (c: CylinderGeom) => (c.bankDeg < 0 ? -1 : 1);
  const sides = [...new Set(cyls.map(sideOf))].sort();
  const portY = deck + 0.35 * B, faceX = headX / 2;
  const topY = deck + headH + coverH + 0.05 * B;
  const front = zMax + 0.35 * B;                       // +Z end, where throttle bodies and filters sit
  const turbo = isTurbo(ind.kind);
  const nTurbo = ind.kind === 'turbo' ? 1 : ind.kind === 'twin-turbo' ? 2 : ind.kind === 'quad-turbo' ? 4 : 0;
  const throttleBodies: THREE.Vector3[] = [];
  // Subaru STI: the charge air goes through a top-mount intercooler before the throttle body
  let tmic: { inlet: THREE.Vector3; outlet: THREE.Vector3 } | null = null;
  if (look.tmic && turbo) {
    const top = Math.max(...cyls.map(c => toWorld(c.bankDeg, -(c.bankDeg < 0 ? -1 : 1) * 1.3 * B, deck + 0.6 * B, 0).y));
    const zc = (zMin + zMax) / 2, len = (zMax - zMin) * 0.8, y = top + 0.75 * B;
    const core = rbox(2.4 * B, 0.36 * B, len, 0.04 * B, alloyMat); core.position.set(0, y, zc); pipingGroup.add(core);
    for (let i = 0; i < 9; i++) { const fin = new THREE.Mesh(new THREE.BoxGeometry(2.3 * B, 0.02 * B, 0.02 * B), darkMat); fin.position.set(0, y + 0.19 * B, zc - len / 2 + ((i + 0.5) * len) / 9); pipingGroup.add(fin); }
    tmic = { inlet: V(-1.1 * B, y, zc + len / 2), outlet: V(1.1 * B, y, zc + len / 2) };
  }

  const airFilter = (at: THREE.Vector3, dir: THREE.Vector3) => {
    const model = part('filter', B, { Filter: mats.filter, Rubber: darkMat });
    if (model) {
      model.position.copy(at); model.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().normalize());
      pipingGroup.add(model); return;
    }
    const f = new THREE.Mesh(new THREE.CylinderGeometry(0.34 * B, 0.2 * B, 0.55 * B, 24, 1), mats.filter);
    f.position.copy(at).addScaledVector(dir, 0.27 * B);
    f.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().normalize());
    pipingGroup.add(f);
  };

  for (const side of sides) {
    const cs = cyls.filter(c => sideOf(c) === side).sort((p, q) => zOf(p.row) - zOf(q.row));
    const bBar = cs.reduce((a, c) => a + c.bankDeg, 0) / cs.length;
    const es = side;                                   // exhaust on +es local side, intake on −es
    const z0 = zOf(cs[0].row), z1 = zOf(cs[cs.length - 1].row);

    // exhaust: one runner per port into a log along the bank
    const logAt = (z: number) => toWorld(bBar, es * 1.35 * B, deck - 0.05 * B, z);
    for (const c of cs) {
      const z = zOf(c.row);
      pipingGroup.add(tube([toWorld(c.bankDeg, es * (faceX - 0.05 * B), portY, z), toWorld(c.bankDeg, es * (faceX + 0.3 * B), portY - 0.05 * B, z), logAt(z)], 0.1 * B, mats.pipeHot, 16));
    }
    pipingGroup.add(tube([logAt(z0 - 0.15 * B), logAt((z0 + z1) / 2), logAt(z1 + 0.15 * B)], 0.17 * B, mats.pipeHot, 24));
    for (const zEnd of [z0 - 0.15 * B, z1 + 0.15 * B]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.17 * B, 16, 10), mats.pipeHot); cap.position.copy(logAt(zEnd)); pipingGroup.add(cap);
    }
    const out = toWorld(bBar, es * 1, 0, 0).sub(toWorld(bBar, 0, 0, 0)).normalize(); // outboard direction (world)
    const down = new THREE.Vector3(0, -1, 0);

    // intake: plenum along the bank with a runner to every intake port, throttle body at the front
    const plAt = (z: number) => toWorld(bBar, -es * 1.3 * B, deck + 0.6 * B, z);
    pipingGroup.add(cylAlongZ(0.27 * B, z1 - z0 + 0.7 * B, mats.pipeCold, plAt((z0 + z1) / 2)));
    for (const c of cs) {
      const z = zOf(c.row);
      pipingGroup.add(tube([toWorld(c.bankDeg, -es * (faceX - 0.05 * B), portY, z), toWorld(c.bankDeg, -es * (faceX + 0.27 * B), portY + 0.12 * B, z), plAt(z)], 0.1 * B, mats.pipeCold, 16));
    }
    const tb = plAt(z1 + 0.35 * B + 0.12 * B);
    pipingGroup.add(cylAlongZ(0.2 * B, 0.24 * B, mats.steel, tb));
    throttleBodies.push(tb.clone().setZ(tb.z + 0.12 * B));

    // turbos on this side (sequential/parallel sets share the side's log)
    const sideTurbos = !turbo ? 0 : sides.length === 1 ? nTurbo : Math.max(nTurbo === 1 ? (side === sides[sides.length - 1] ? 1 : 0) : nTurbo / 2, 0);
    for (let k = 0; k < sideTurbos; k++) {
      const zt = sideTurbos === 1 ? (z0 + z1) / 2 : z0 + ((z1 - z0) * (k + 0.5)) / sideTurbos;
      const centre = logAt(zt).addScaledVector(out, 0.75 * B).addScaledVector(down, 0.45 * B);
      const { group: tg, wheel } = turboAssembly(B, mats);
      tg.position.copy(centre); turboWheels.push(wheel);
      pipingGroup.add(tg);
      // log → turbine inlet (enters the scroll on the engine side)
      const inlet = centre.clone().addScaledVector(out, -0.34 * B);
      pipingGroup.add(tube([logAt(zt), logAt(zt).lerp(inlet, 0.5).addScaledVector(down, 0.08 * B), inlet], 0.15 * B, mats.pipeHot, 16));
      // turbine outlet → downpipe
      const dp0 = centre.clone().setZ(centre.z - 0.2 * B);
      pipingGroup.add(tube([dp0, dp0.clone().add(V(0, -0.15 * B, -0.35 * B)), dp0.clone().add(V(0, -0.9 * B, -0.7 * B)), dp0.clone().add(V(0, -1.7 * B, -1.4 * B))], 0.15 * B, mats.pipeHot, 24));
      tipAt(pipingGroup, dp0.clone().add(V(0, -1.7 * B, -1.4 * B)), exhaustTips);
      // compressor inlet faces forward with a filter; outlet goes up and over to this side's throttle body
      const cIn = centre.clone().setZ(centre.z + 0.68 * B);
      airFilter(cIn.clone().add(V(0, 0, -0.1 * B)), V(0, 0, 1));
      const cOut = centre.clone().add(V(0, 0.36 * B, 0.36 * B));
      const tgt = tmic ? tmic.inlet : throttleBodies[throttleBodies.length - 1];
      pipingGroup.add(tube([cOut, cOut.clone().add(V(0, 0.5 * B, 0.1 * B)), V((cOut.x + tgt.x) / 2, Math.max(topY, tgt.y + 0.5 * B), Math.max(cOut.z, tgt.z) + 0.7 * B), tgt.clone().add(V(0, 0, 0.4 * B)), tgt], 0.13 * B, mats.pipeCharge, 48));
    }
    if (!turbo) {
      // exhaust leaves the rear of the log as a downpipe
      const end = logAt(z0 - 0.15 * B);
      pipingGroup.add(tube([end, end.clone().add(V(0, 0, -0.5 * B)), end.clone().addScaledVector(down, 0.9 * B).add(V(0, 0, -0.9 * B)), end.clone().addScaledVector(down, 1.7 * B).add(V(0, 0, -1.4 * B))], 0.15 * B, mats.pipeHot, 24));
      tipAt(pipingGroup, end.clone().addScaledVector(down, 1.7 * B).add(V(0, 0, -1.4 * B)), exhaustTips);
      if (sideTurbos === 0 && ind.kind === 'NA') {
        const t = throttleBodies[throttleBodies.length - 1];
        pipingGroup.add(tube([t, t.clone().add(V(0, 0, 0.45 * B))], 0.17 * B, mats.pipeCold, 6));
        airFilter(t.clone().add(V(0, 0, 0.45 * B)), V(0, 0, 1));
      }
    }
    if (sides.length > 1 && turbo && nTurbo === 1 && side !== sides[sides.length - 1]) {
      // single turbo on a two-bank engine: cross-over from this log to the far side's log
      const other = cyls.filter(c => sideOf(c) !== side);
      const ob = other.reduce((a, c) => a + c.bankDeg, 0) / other.length;
      const zc = z0 - 0.35 * B;
      pipingGroup.add(tube([logAt(z0 - 0.15 * B), logAt(zc).add(V(0, -0.6 * B, 0)), toWorld(ob, -es * 1.35 * B, deck - 0.05 * B, zc).add(V(0, -0.6 * B, 0)), toWorld(ob, -es * 1.35 * B, deck - 0.05 * B, z0 - 0.15 * B)], 0.14 * B, mats.pipeHot, 40));
      void front;
    }
  }

  if (tmic) for (const t of throttleBodies) {
    const o = tmic.outlet;
    pipingGroup.add(tube([o, o.clone().add(V(0, 0, 0.5 * B)), V((o.x + t.x) / 2, (o.y + t.y) / 2, Math.max(o.z, t.z) + 0.6 * B), t.clone().add(V(0, 0, 0.4 * B)), t], 0.13 * B, mats.pipeCharge, 40));
  }
  if (ind.kind === 'roots-sc' || ind.kind === 'centrifugal-sc') {
    // blower on top, fed through a throttle body + filter at the front, discharging into each plenum
    const zc = (zMin + zMax) / 2, len = (zMax - zMin) * 0.75;
    const scY = Math.max(...throttleBodies.map(t => t.y)) + 0.95 * B;
    const scX = throttleBodies.reduce((a, t) => a + t.x, 0) / throttleBodies.length;
    const sc = new THREE.Group(); sc.position.set(scX, scY, zc);
    if (ind.kind === 'roots-sc') {
      sc.add(new THREE.Mesh(new THREE.BoxGeometry(1.2 * B, 0.65 * B, len), mats.compressor));
      for (const x of [-0.27 * B, 0.27 * B]) {
        const rotor = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * B, 0.24 * B, len * 1.02, 3).rotateX(Math.PI / 2), mats.steel);
        rotor.position.set(x, 0.36 * B, 0); sc.add(rotor); crankDriven.push({ obj: rotor, ratio: x > 0 ? 2.2 : -2.2 });
      }
      const pulley = cylAlongZ(0.22 * B, 0.12 * B, mats.steel, V(0, 0, len / 2 + 0.1 * B)); sc.add(pulley); crankDriven.push({ obj: pulley, ratio: 2.2 });
      airFilter(V(scX, scY, zc + len / 2 + 0.2 * B).add(V(0, 0.15 * B, 0)), V(0, 0, 1));
    } else {
      const snail = new THREE.Mesh(new THREE.TorusGeometry(0.36 * B, 0.2 * B, 14, 32), mats.compressor); sc.add(snail);
      const wheel = cylAlongZ(0.28 * B, 0.12 * B, mats.steel, V(0, 0, 0.05 * B), 0.12 * B); sc.add(wheel); crankDriven.push({ obj: wheel, ratio: 12 });
      sc.position.z = zMax + 0.4 * B;
      airFilter(V(scX, scY, zMax + 0.7 * B), V(0, 0, 1));
    }
    pipingGroup.add(sc);
    for (const t of throttleBodies) {
      const o = sc.position.clone().add(V(0, -0.3 * B, 0));
      pipingGroup.add(tube([o, V((o.x + t.x) / 2, o.y - 0.2 * B, (o.z + t.z) / 2 + 0.3 * B), t.clone().add(V(0, 0, 0.4 * B)), t], 0.13 * B, mats.pipeCharge, 32));
    }
  }

  // ---------- timing drive at the end of the engine where the factory put it ----------
  let drive: ReturnType<typeof buildTimingDrive> | null = null;
  if (vt) {
    const world = (i: number) => vt.lines[i].map((l): CamWheel => { const w = toWorld(cyls[i].bankDeg, l.x, l.y, 0); return { x: w.x, y: w.y, side: l.side }; });
    const loops: DriveLoop[] = [];
    if (e.valvetrain === 'OHV') {
      const w = world(0)[0];
      loops.push({ wheels: [w], z: zMin - 0.07 * B, shaftTo: zMin });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * B, 0.1 * B, zMax - zMin, 20).rotateX(Math.PI / 2), mats.cam);
      shaft.position.set(w.x, w.y, (zMin + zMax) / 2); valveGroup.add(shaft);
    } else sideGroups.forEach((g, i) => {
      // shortcut: the W16's staggered bores have four cam lines per bank; only the outer pair gets a sprocket
      const all = g.cs.flatMap(c => world(c.index)).sort((p, q) => (p.x - q.x) * Math.cos(g.bBar * DEG) - (p.y - q.y) * Math.sin(g.bBar * DEG));
      const wheels = all.length > 1 && Math.hypot(all[0].x - all[all.length - 1].x, all[0].y - all[all.length - 1].y) > 1 ? [all[0], all[all.length - 1]] : [all[0]];
      const end = rearDrive ? Math.max(g.z1 + headW / 2, zMax) : Math.min(g.z0 - headW / 2, zMin);
      loops.push({ wheels, z: end + (rearDrive ? 1 : -1) * (0.05 + 0.08 * i) * B, shaftTo: rearDrive ? g.z1 : g.z0 });
    });
    drive = buildTimingDrive(e, loops, mats, hw);
    valveGroup.add(drive.group);
  }

  // ---------- fluids: oil and coolant circuits (pumped streams follow rpm, drains run on gravity) ----------
  const fluidPaths: FluidPath[] = [];
  const fluidGroup = new THREE.Group(); engine.add(fluidGroup);
  let sump: THREE.Mesh | null = null;
  if (!e.verticalShaft) {
    const oil = (pts: THREE.Vector3[], gravity = false) => fluidPaths.push({ pts, fluid: 'oil', gravity });
    const panBot = -ccW0 / 2 - 0.58 * B, oilY = panBot + 0.24 * B;
    const zc = (zMin + zMax) / 2, gx = -(r + 0.42 * B), gy = -0.15 * B;
    // pickup in the sump → crank-driven pump at the front → main oil gallery along the block
    oil([V(0, oilY - 0.1 * B, zc), V(0, oilY - 0.08 * B, zMin + 0.35 * B), V(0, -r - 0.25 * B, zMin + 0.05 * B), V(gx * 0.7, gy - 0.25 * B, zMin + 0.12 * B), V(gx, gy, zMin + 0.25 * B), V(gx, gy, zMax - 0.2 * B)]);
    // main-bearing feeds; oil flung off the crank rains back into the sump
    for (let i = 0; i <= rows; i++) {
      const z = zOf(i) - rowGap / 2;
      oil([V(gx, gy, z), V(gx * 0.5, gy * 0.6, z), V(0, 0, z)]);
      oil([V(0.1 * B, -0.1 * B, z), V(0.3 * B, -r * 0.7, z + 0.05 * B), V(0.15 * B, oilY, z)], true);
    }
    // piston-cooling squirters: a jet up the bore at the underside of the crown, dripping back down
    for (const c of cyls) {
      const z = zOf(c.row), nozzle = toWorld(c.bankDeg, 0.45 * B, L - r - 0.42 * B, z), crown = toWorld(c.bankDeg, -0.05 * B, L - r + 0.15 * B, z);
      oil([V(gx, gy, z), nozzle.clone().lerp(V(gx, gy, z), 0.5), nozzle]);
      oil([nozzle, nozzle.clone().lerp(crown, 0.5), crown]);
      oil([crown, toWorld(c.bankDeg, -0.3 * B, L - r - 0.5 * B, z), V(-0.2 * B, oilY, z)], true);
    }
    // each head: riser at the front, gallery under each camshaft, drain-back at the rear
    const camLevel = e.valvetrain === 'OHV' ? deck + headH * 0.95 : camY;
    for (const g of sideGroups) {
      const xs = e.valvetrain === 'DOHC' ? [-camX, camX] : [0];
      const riserTop = toWorld(g.bBar, -0.62 * B, camLevel - 0.15 * B, zMin + 0.25 * B);
      oil([V(gx, gy, zMin + 0.25 * B), toWorld(g.bBar, -0.62 * B, deck * 0.5, zMin + 0.25 * B), riserTop]);
      for (const x of xs) oil([riserTop, toWorld(g.bBar, x, camLevel - 0.1 * B, zMin + 0.4 * B), toWorld(g.bBar, x, camLevel - 0.1 * B, zMax - 0.3 * B)]);
      oil([toWorld(g.bBar, 0, camLevel - 0.2 * B, zMax - 0.25 * B), toWorld(g.bBar, 0.7 * B, deck - 0.1 * B, zMax - 0.15 * B), toWorld(g.bBar, 0.72 * B, deck * 0.45, zMax - 0.15 * B), V(0.3 * B * g.sd, oilY, zMax - 0.3 * B)], true);
    }
    // coolant: front water pump → jacket hugging every bore on both sides → up into the head → forward to the thermostat
    const pump = V(0, r * 0.7, zMin - 0.25 * B), jr = R + 0.17 * B, yj = deck - 0.4 * B;
    for (const g of sideGroups) for (const sg of [-1, 1]) {
      const pts = [pump, toWorld(g.bBar, sg * jr, yj - 0.2 * B, zMin + 0.05 * B)];
      for (const c of g.cs) {
        const zc2 = zOf(c.row);
        for (let k = -2; k <= 2; k++) {
          const dz = (k / 2) * rowGap * 0.5;
          pts.push(toWorld(g.bBar, sg * Math.max(0.3 * B, Math.sqrt(Math.max(0, jr * jr - dz * dz))), yj, zc2 + dz));
        }
      }
      const zr = zOf(g.cs[g.cs.length - 1].row) + rowGap * 0.45, zf = zOf(g.cs[0].row) - rowGap * 0.3;
      pts.push(toWorld(g.bBar, sg * 0.5 * B, deck + 0.25 * headH, zr), toWorld(g.bBar, sg * 0.45 * B, deck + 0.35 * headH, (zr + zf) / 2),
        toWorld(g.bBar, sg * 0.3 * B, deck + 0.45 * headH, zf), toWorld(g.bBar, 0, deck + headH * 0.9, zMin - 0.15 * B),
        toWorld(g.bBar, 0, deck + headH * 1.2, zMin - 0.75 * B));
      fluidPaths.push({ pts, fluid: 'coolant' });
    }
    // the sump's oil pool; its level drops a little as the pump lifts oil into the engine
    const poolMat = new THREE.MeshStandardMaterial({ color: FLUID_COLORS.oil, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.5, depthWrite: false });
    ownMats.push(poolMat);
    sump = new THREE.Mesh(new THREE.BoxGeometry(ccW0 * 0.8, oilY - panBot - 0.06 * B, (zMax - zMin) * 0.86).translate(0, (oilY - panBot - 0.06 * B) / 2, 0), poolMat);
    sump.position.set(0, panBot + 0.06 * B, zc); fluidGroup.add(sump);
  }
  const fluids = buildFluids(fluidPaths, B, e.idle, e.redline, MM);
  fluidGroup.add(fluids.group);

  // ---------- stand + grid ----------
  if (e.verticalShaft) engine.rotation.x = -Math.PI / 2;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(engine);
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  const floorY = box.min.y - size.y * 0.35;
  const standMat = mats.stand;
  const post = (x: number, z: number) => {
    const h = (centre.y - floorY) * 0.9;
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, h, 0.06), standMat);
    m.position.set(x, floorY + h / 2, z); return m;
  };
  const baseW = Math.max(size.x, 1) * 0.9, baseL = Math.max(size.z, 1) * 1.1;
  const base = new THREE.Mesh(new THREE.BoxGeometry(baseW, 0.05, baseL), standMat);
  base.position.set(centre.x, floorY + 0.025, centre.z);
  standGroup.add(base, post(centre.x, box.min.z - 0.05), post(centre.x, box.max.z + 0.05));
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), mats.floor);
  floor.position.set(centre.x, floorY + 0.001, centre.z);
  floor.receiveShadow = true;
  standGroup.add(floor);
  const grid = new THREE.GridHelper(Math.max(size.x, size.z) * 4, 40, 0x2a2a2a, 0x181818);
  grid.position.set(centre.x, floorY, centre.z);
  standGroup.add(grid);
  root.add(standGroup);
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.material instanceof THREE.MeshStandardMaterial && !m.material.transparent) { m.castShadow = !m.userData.small; m.receiveShadow = true; }
  });

  // ---------- per-frame update (allocation-free) ----------
  let turboOmega = 0;
  const update = (s: SimState, dt: number) => {
    const th = s.theta;
    crank.rotation.z = -th * DEG;
    // turbo shaft is driven by exhaust gas: follows boost and engine speed, spools down when the engine stops, freezes on pause
    const sim = s.paused ? 0 : s.timeScale;
    if (fluidGroup.visible) {
      fluids.update(s.rpm, dt * sim);
      if (sump) sump.scale.y = 1 - 0.3 * Math.min(1, s.rpm / e.redline);
    }
    const target = s.rpm < 50 ? 0 : 6 + 70 * s.boostBar + 30 * (s.rpm / e.redline);
    turboOmega += (target - turboOmega) * Math.min(1, dt * sim * (target > turboOmega ? 1.5 : 2.5));
    if (turboOmega < 0.05) turboOmega = 0;
    for (const w of turboWheels) w.rotation.z += turboOmega * dt * sim;
    // superchargers are belt-driven: locked to the crank
    for (const d of crankDriven) d.obj.rotation.z = -th * DEG * d.ratio;
    vt?.update(s);
    if (valveGroup.visible) drive?.update(s);
    for (const [ri, rig] of rigs.entries()) {
      const c = rig.geom;
      const a = pistonAlpha(th, c), phi = cyclePhase(th, c);
      const sDist = pinDistance(a, r, L);
      rig.piston.position.y = sDist;
      const sa = Math.sin(a * DEG), ca = Math.cos(a * DEG);
      rig.rod.position.set(r * sa, r * ca, 0);
      rig.rod.rotation.z = Math.atan2(r * sa, sDist - r * ca);

      // chamber gas
      const crown = sDist + ch;
      rig.gas.position.y = crown;
      rig.gas.scale.y = Math.max(0.5, deck - crown);
      const st = strokeOf(phi), heat = chamberHeat(phi);
      tmpColor.set(phi < 14 ? '#FFF4E0' : PHASE_COLORS[st]);
      if (st === 'power' && phi >= 14) tmpColor.lerp(_red, Math.min(1, phi / 180));
      if (st === 'compression') tmpColor.lerp(_amberHot, heat);
      rig.gasMat.color.copy(tmpColor);
      rig.gasMat.opacity = st === 'power' ? 0.25 + 0.6 * heat : st === 'intake' ? 0.28 : st === 'compression' ? 0.25 + 0.3 * heat : 0.22;
      rig.spark.visible = phi > 712 || phi < 8;

      // port flow brightens with the real valve lift
      const inLift = vt ? vt.lifts[ri].in / vt.travel : 0, exLift = vt ? vt.lifts[ri].ex / vt.travel : 0;
      rig.inMat.color.set(PHASE_COLORS.intake);
      rig.inMat.opacity = 0.08 + inLift * 0.7;
      rig.exMat.color.set(PHASE_COLORS.exhaust).lerp(_exHot, exLift);
      rig.exMat.opacity = 0.08 + exLift * 0.7;
    }
  };

  const setView = (v: ViewOptions) => {
    shellGroup.visible = v.mode === 'xray' || v.mode === 'solid' || v.mode === 'wire';
    edgeGroup.visible = v.mode !== 'open';
    const solid = v.mode === 'solid';
    for (const m of [mats.shell, mats.head]) {
      m.opacity = solid ? 1 : v.mode === 'wire' ? 0.04 : m === mats.head ? 0.12 : 0.14;
      m.depthWrite = solid;
      m.needsUpdate = true;
    }
    for (const m of allMats()) if ('wireframe' in m && !(m instanceof THREE.MeshBasicMaterial)) (m as THREE.MeshStandardMaterial).wireframe = v.mode === 'wire';
    exteriorGroup.visible = v.mode !== 'open';
    for (const m of extMats) {
      m.opacity = solid ? 1 : v.mode === 'wire' ? 0.04 : m === coverMat || m === stripMat ? 0.3 : m === blockMat ? 0.07 : m === tcMat ? 0.05 : 0.22;
      m.depthWrite = solid; m.needsUpdate = true;
    }
    gasGroup.visible = v.gas;
    fluidGroup.visible = v.fluids && v.mode !== 'solid'; // internal passages: shown when you can see inside
    valveGroup.visible = v.valvetrain;
    pipingGroup.visible = v.piping;
    standGroup.visible = v.stand;
  };

  const setActive = (i: number) => {
    rigs.forEach((rig, k) => { rig.linerEdges.material = k === i ? mats.edgeActive : mats.edge; });
  };

  const cylinderWorld = (i: number, out: THREE.Vector3) => {
    const c = cyls[i];
    const b = c.bankDeg * DEG, y = deck - 0.2 * B;
    out.set(y * Math.sin(b), y * Math.cos(b), zOf(c.row));
    return out.applyMatrix4(engine.matrixWorld);
  };

  const camView = (i: number) => {
    const c = cyls[i], g = sideGroups.find(q => q.sd === (c.bankDeg < 0 ? -1 : 1))!, out = rearDrive ? 1 : -1;
    const end = rearDrive ? zMax : zMin, y = e.valvetrain === 'OHV' ? deck * 0.62 : camY - 0.1 * B, d = e.valvetrain === 'OHV' ? 5.2 * B : 4.3 * B;
    const at = (x: number, h: number, z: number) => toWorld(g.bBar, x, h, z).applyMatrix4(engine.matrixWorld);
    return { target: at(0, y, end), pos: at(0.35 * B, y + 0.75 * B, end + out * d) };
  };

  const dispose = () => {
    root.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    for (const m of allMats()) m.dispose();
    fluids.dispose();
  };

  return { root, pickables, size, centre, cylinderWorld, camView, update, setView, setActive, dispose,
    thermal: { hot: [mats.pipeHot, mats.turbo], charge: [mats.pipeCharge], tips: exhaustTips } };
}

const _red = new THREE.Color('#EF4444');
const _amberHot = new THREE.Color('#FFB020');
const _exHot = new THREE.Color('#FF8A3D');

let crinkle: THREE.DataTexture | null = null;
/** Wrinkle-paint bump map (crinkle-finish cam covers), shared by every build. */
function crinkleTexture() {
  if (crinkle) return crinkle;
  const n = 128, d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) { const v = 90 + Math.random() * 120; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  crinkle = new THREE.DataTexture(d, n, n);
  crinkle.wrapS = crinkle.wrapT = THREE.RepeatWrapping; crinkle.repeat.set(3, 3); crinkle.needsUpdate = true;
  return crinkle;
}

/** Flywheel offset from the block, in bores: a rear timing drive sits in between. */
const zGap = (rear: boolean) => (rear ? 0.28 : 0.1);

/** Piston body whose crown carries the valve pockets the clearance solver uses. */
function pistonGeometry(e: EnginePreset, es: number, R: number, h: number, ch: number) {
  if (!e.cam) return new THREE.CylinderGeometry(R, R, h, 40).translate(0, ch - h / 2, 0);
  const rings = 56, seg = 128, pos: number[] = [], idx: number[] = [];
  const ohv = e.valvetrain === 'OHV', B = e.boreMm;
  const sides = (['in', 'ex'] as const).map(sd => ({ sd, k: kinematics(e, sd, ohv ? { cam: [0, 0], x: 0 } : undefined), m: ohv ? -es : sd === 'in' ? -es : es,
    zv: ohv ? (e.valvesPerCyl === 4 ? [(sd === 'in' ? -1 : 1) * 0.215 * B] : [sd === 'in' ? -0.215 * B : 0.265 * B]) : e.valvesPerCyl === 4 ? [-0.212 * B, 0.212 * B] : [(sd === 'in' ? -1 : 1) * 0.05 * B] }));
  const top = (x: number, z: number) => {
    let y = 0;
    for (const { sd, k, m, zv } of sides) for (const zz of zv) for (const off of ohv && e.valvesPerCyl === 4 ? [-0.2 * B, 0.2 * B] : [0]) y = Math.min(y, pocketAt(e, sd, k, m * x - off, z, zz));
    return y;
  };
  for (let i = 0; i <= rings; i++) for (let j = 0; j < seg; j++) {
    const rr = (R * i) / rings, a = (j / seg) * Math.PI * 2, x = rr * Math.cos(a), z = rr * Math.sin(a);
    pos.push(x, ch + top(x, z), z);
  }
  for (const y of [ch, ch - h]) for (let j = 0; j < seg; j++) { const a = (j / seg) * Math.PI * 2; pos.push(R * Math.cos(a), y === ch ? pos[(rings * seg + j) * 3 + 1] : y, R * Math.sin(a)); }
  const at = (i: number, j: number) => i * seg + (j % seg);
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) idx.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
  for (let j = 0; j < seg; j++) idx.push(at(rings + 1, j), at(rings + 1, j + 1), at(rings + 2, j), at(rings + 1, j + 1), at(rings + 2, j + 1), at(rings + 2, j));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return toCreasedNormals(g, 0.45); // crisp pocket edges, smooth skirt
}
