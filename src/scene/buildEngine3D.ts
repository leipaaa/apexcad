import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CylinderGeom, EnginePreset, InductionConfig, SimState, StarterKind, ViewOptions } from '../types/engine';
import {
  DEG, chamberHeat, cyclePhase, pinDistance, pistonAlpha, strokeOf, wrap,
} from '../sim/kinematics';
import { headDims, kinematics, pocketAt, toBore } from '../sim/valvetrain';
import { part } from './parts';
import { beltAround, buildCastings, buildFan, type Dims } from './castings';
import { buildPiping } from './buildPiping3D';
import { buildWiring } from './buildWiring3D';
import { hoseMaterials } from './hoses';
import { buildDecals } from './buildDecals3D';
import { buildSmall, isSmall } from './buildSmall3D';
import { bendixStarter, BUMP_DEPTH, bumpBox, cloudOf, recoilStarter, starterView, type StarterRig } from './buildStarter3D';
import { RING_TEETH, isCord, startersOf } from '../sim/starter';
import { buildFluids, FLUID_COLORS, type FluidPath } from './fluids';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CREASE, castOpacity, createMaterials, dress, gasMaterial, STROKE_COLOR, type Materials } from './materials';
import { flashCalm } from './hdr';
import { buildTestStand, isTransverse, type TestStand } from './testStand';
import { tagClip, tagClipCore } from './clipPlane';
import { tagExplode } from './explodedView';
import { createFlowOverlay, hasPressureOil, planPiston } from './flowOverlay';
import type { InspectOptions } from '../types/inspect';
import { armShape, boxUV, crankCheek, freeTree, slab, toothedShape } from './shapes';
import { buildTimingDrive, type CamWheel, type DriveLoop } from './timingDrive';
import { buildValvetrain, type CylFrame } from './valvetrain3D';

/** Everything is modelled in millimetres; the root group is scaled to world units (1 unit = 100 mm). */
export const MM = 0.01;

interface CylRig {
  geom: CylinderGeom;
  frame: THREE.Group; piston: THREE.Group; rod: THREE.Group;
  gas: THREE.Mesh; gasMat: THREE.MeshBasicMaterial;
  intakePort: THREE.Mesh; exhaustPort: THREE.Mesh; inMat: THREE.MeshBasicMaterial; exMat: THREE.MeshBasicMaterial;
  spark: THREE.Object3D; linerEdges: THREE.LineSegments;
}

export interface EngineRig {
  root: THREE.Group;
  pickables: THREE.Object3D[];
  size: THREE.Vector3; centre: THREE.Vector3;
  cylinderWorld(i: number, out: THREE.Vector3): THREE.Vector3;
  /** Close-up looking down the camshafts from the timing end, on this cylinder's bank. */
  camView?(i: number): { pos: THREE.Vector3; target: THREE.Vector3 };
  /** Close-up of the starter where it meets the flywheel. */
  starterView?(): { pos: THREE.Vector3; target: THREE.Vector3 };
  update(s: SimState, dt: number): void;
  /** Per frame, after update(): flow overlays, and hiding what makes no sense while the engine is apart. */
  inspect(s: SimState, o: InspectOptions, dt: number): void;
  setView(v: ViewOptions): void;
  setActive(i: number): void;
  dispose(): void;
  /** Exhaust metal that glows with heat, charge piping that tints with intake temperature, exhaust outlets for flames. */
  /** The test stand; the viewport puts it in the scene, off the rocking engine. */
  stand: TestStand;
  thermal?: { hot: THREE.MeshStandardMaterial[]; charge: THREE.MeshStandardMaterial[]; tips: THREE.Object3D[] };
}

/** An empty marker at a pipe outlet, so the viewport can find it in world space. */
export function tipAt(parent: THREE.Object3D, p: THREE.Vector3, list: THREE.Object3D[]) {
  const o = new THREE.Object3D(); o.position.copy(p); parent.add(o); list.push(o);
}

const tmpColor = new THREE.Color();

export function buildEngine3D(e: EnginePreset, cyls: CylinderGeom[], ind: InductionConfig, starter: StarterKind = startersOf(e)[0]): EngineRig {
  // a 16 mm bore would be a speck beside the rest: tiny engines are shown enlarged, with their true size on the badge
  const S = e.boreMm < 30 ? MM * 3.4 : MM, small = isSmall(e), glow = !!e.glow;
  const mats: Materials = createMaterials();
  const ownMats: THREE.Material[] = [];
  // finish matched to photos of the production engine (src/data/engines.ts → look)
  const look = e.look;
  const finishRough = look.finish === 'crinkle' ? 0.78 : look.finish === 'satin' ? 0.5 : 0.25;
  // `base` = how opaque the part is at the default X-ray setting; the Block opacity slider scales it
  const extMats: { m: THREE.MeshStandardMaterial; base: number }[] = [];
  const extMat = (color: string, base: number, rough = finishRough, metal = 0.35) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, transparent: true });
    ownMats.push(m); extMats.push({ m, base }); return m;
  };
  // the studio environment lifts every surface; cast alloy reads right at ~half its paint-chip value
  const cast = new THREE.Color(look.block).multiplyScalar(0.5);
  mats.shell.color.copy(cast); mats.head.color.copy(cast);
  mats.pipeCold.color.set(look.plenum); mats.pipeCold.roughness = finishRough; mats.pipeCold.metalness = 0.45;
  if (look.finish === 'crinkle' && look.plenum === look.cover) dress(mats.pipeCold, 'wrinkle', 2.5);
  else dress(mats.pipeCold, 'sand', 0.8);
  dress(mats.pipeCharge, 'brushed', 0.3); dress(mats.turbo, 'sand', 1.2)
  const root = new THREE.Group();
  const engine = new THREE.Group();       // mm space
  // the pulley end (−z here) faces the viewer, and the crank then turns clockwise seen from it, as real engines do
  engine.scale.set(S, S, -S);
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
  const rearDrive = e.timingDrive === 'chain-rear', centreDrive = e.driveAt === 'centre', flyZ = zGap(rearDrive) * B;
  const rows = Math.max(...e.rowOf) + 1;
  const zOf = (row: number) => (row - (rows - 1) / 2) * rowGap;
  const shellGroup = new THREE.Group(), edgeGroup = new THREE.Group(), valveGroup = new THREE.Group();
  const gasGroup = new THREE.Group(), pipingGroup = new THREE.Group(), exteriorGroup = new THREE.Group();
  engine.add(shellGroup, edgeGroup, gasGroup, pipingGroup, exteriorGroup);
  tagClipCore(shellGroup);
  for (const g of [exteriorGroup, pipingGroup]) tagClip(g, 'casting');
  tagClip(edgeGroup, 'casting', mats.edge, mats.edgeActive);

  // ---------- exploded view: the heads rise off the block with everything bolted to them, the crank and pan drop ----------
  const headLift = 2.6 * B, crankDrop = r + 1.4 * B, panDrop = r + 1.3 * B;
  /** Mean bank angle on this cylinder's side of the engine: a head and its camshafts move as one, whatever the bore stagger. */
  const bankOf = (c: CylinderGeom) => { const cs = cyls.filter(q => q.bankDeg < 0 === c.bankDeg < 0); return cs.reduce((a, q) => a + q.bankDeg, 0) / cs.length; };
  const up = (bank: number, mm: number) => new THREE.Vector3(Math.sin(bank * DEG) * mm, Math.cos(bank * DEG) * mm, 0);
  const withHead = (o: THREE.Object3D, bank: number, leader = false) => tagExplode(o, 'rotating', up(bank, headLift), { frame: engine, leader });
  const offHead = (o: THREE.Object3D, bank: number, bores: number, leader = false) => tagExplode(o, 'valvetrain', up(bank, bores * B), { frame: engine, leader });
  const CAM_RISE = 2.7;
  const allMats = () => [...Object.values(mats), ...ownMats];

  // ---------- crankshaft (one rotating group; throws placed at each cylinder's derived pin angle) ----------
  const crank = new THREE.Group();
  engine.add(crank); tagExplode(crank, 'rotating', new THREE.Vector3(0, -crankDrop, 0));
  const zs = cyls.map(c => zOf(c.row));
  const zMin = Math.min(...zs) - rowGap * 0.6, zMax = Math.max(...zs) + rowGap * 0.6;
  const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * B, 0.11 * B, 0.3 * B, 24).rotateX(Math.PI / 2), mats.steel);
  snout.position.z = zMin - 0.15 * B; if (!small) crank.add(snout);
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * B, 0.14 * B, flyZ, 24).rotateX(Math.PI / 2), mats.steel);
  tail.position.z = zMax + flyZ / 2; if (!small) crank.add(tail);
  const mainJ = new THREE.Mesh(new THREE.CylinderGeometry(0.27 * B, 0.27 * B, zMax - zMin, 32).rotateX(Math.PI / 2), mats.steel);
  mainJ.position.z = (zMin + zMax) / 2;
  if (!glow) crank.add(mainJ);
  // flywheel: starter ring gear on the rim, lightening holes, crank bolts
  const teeth = e.cylinders === 1 ? 72 : RING_TEETH, flyR = r + 0.55 * B, flyS = toothedShape(teeth, flyR, 0.02 * B, 0.022 * B, 0);
  for (let i = 0; i < 6; i++) { const a = ((i + 0.5) / 6) * Math.PI * 2, h = new THREE.Path(); h.absarc(Math.cos(a) * flyR * 0.62, Math.sin(a) * flyR * 0.62, flyR * 0.13, 0, Math.PI * 2, true); flyS.holes.push(h); }
  const fly = new THREE.Mesh(slab(flyS, 0.09 * B), mats.steel);
  fly.position.z = zMax + flyZ;
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.035 * B, 0.035 * B, 0.06 * B, 6).rotateX(Math.PI / 2), mats.rocker); bolt.position.set(Math.cos(a) * 0.2 * B, Math.sin(a) * 0.2 * B, 0.06 * B); fly.add(bolt); }
  const tdcMark = new THREE.Mesh(new THREE.BoxGeometry(0.06 * B, 0.3 * B, 0.13 * B), mats.mark);
  tdcMark.position.set(0, r + 0.42 * B, zMax + flyZ);
  if (!small) crank.add(fly, tdcMark);
  const pinGeo = new THREE.CylinderGeometry(0.25 * B, 0.25 * B, t * 1.08, 28).rotateX(Math.PI / 2);
  const webT = 0.12 * B, cheekGeo = crankCheek(r, B, webT);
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
    if (!glow && !seenPins.has(key)) {
      seenPins.add(key);
      for (const side of [-1, 1]) {
        const cheek = new THREE.Mesh(cheekGeo, mats.steel); cheek.position.z = side * (t * 0.54 + webT / 2); cheek.name = 'cheek';
        throwG.add(cheek);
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
  const linerEdgeGeo = new THREE.EdgesGeometry(new THREE.CylinderGeometry(R * 1.08, R * 1.08, linerLen, 48, 1, false).translate(0, linerBottom + linerLen / 2, 0), CREASE);
  const headGeo = new THREE.BoxGeometry(headX, headH, Math.min(rowGap, B * 1.25) * 0.98).translate(0, deck + headH / 2, 0);
  const headEdgeGeo = new THREE.EdgesGeometry(headGeo, CREASE);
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
    tagExplode(piston, 'rotating', new THREE.Vector3(0, 1.6 * B, 0)); tagExplode(rod, 'rotating', new THREE.Vector3(0, 0.8 * B, 0), { leader: false });
    pickables.push(crown);

    const liner = new THREE.Mesh(linerGeo, mats.shell);
    liner.userData.cyl = c.index;
    pickables.push(liner);
    const head = new THREE.Mesh(headGeo, mats.head);
    const sFrame = new THREE.Group(); sFrame.rotation.copy(frame.rotation); sFrame.position.copy(frame.position);
    sFrame.add(liner); if (!small) sFrame.add(head); withHead(head, bankOf(c), true);
    shellGroup.add(sFrame);
    const linerEdges = new THREE.LineSegments(linerEdgeGeo, mats.edge);
    const eFrame = sFrame.clone(false);
    const headEdges = new THREE.LineSegments(headEdgeGeo, mats.edge); withHead(headEdges, bankOf(c));
    eFrame.add(linerEdges); if (!small) eFrame.add(headEdges);
    edgeGroup.add(eFrame);

    const gasMat = gasMaterial(), inMat = gasMaterial(), exMat = gasMaterial();
    ownMats.push(gasMat, inMat, exMat);
    const gas = new THREE.Mesh(gasGeo, gasMat);
    const intakePort = new THREE.Mesh(portGeo, inMat), exhaustPort = new THREE.Mesh(portGeo, exMat);
    intakePort.position.set(-es * 0.42 * B, deck + 0.18 * B, 0); intakePort.rotation.z = es * 1.0;
    exhaustPort.position.set(es * 0.42 * B, deck + 0.18 * B, 0); exhaustPort.rotation.z = -es * 1.0;
    // ports in the cylinder wall, inside the slim barrel, instead of in a head
    if (small) for (const [o, q] of [[intakePort, -es], [exhaustPort, es]] as const) { o.position.set(q * 0.5 * B, deck - 0.5 * B, 0); o.rotation.z = (-q * Math.PI) / 2; o.scale.y = 0.3; }
    const gFrame = sFrame.clone(false); gFrame.add(gas, intakePort, exhaustPort);
    if (roofH) gFrame.add(new THREE.Mesh(roofGeo, gasMat)); gasGroup.add(gFrame);
    // twin ignition: the two plugs sit fore and aft of the valves
    const spark = new THREE.Group(); frame.add(spark); withHead(spark, bankOf(c));
    for (const z of e.plugsPerCyl === 2 ? [-0.27 * B, 0.27 * B] : [0]) {
      const sp = new THREE.Mesh(sparkGeo, mats.spark); sp.position.set(0, deck + 0.03 * B + roofH * 0.6, z);
      const pl = new THREE.Mesh(plugGeo, mats.rocker); pl.position.z = z; if (!glow) spark.add(sp); if (!small) frame.add(pl); withHead(pl, bankOf(c));
    }

    const vFrame = sFrame.clone(false); valveGroup.add(vFrame); withHead(vFrame, bankOf(c));
    cylFrames.push({ geom: c, frame, vFrame, es });
    rigs.push({ geom: c, frame, piston, rod, gas, gasMat, intakePort, exhaustPort, inMat, exMat, spark, linerEdges });
  }
  engine.add(valveGroup);
  const hw = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.75, roughness: 0.32, side: THREE.DoubleSide });
  ownMats.push(hw);
  const vt = e.cam ? buildValvetrain(e, cylFrames, mats, hw, Math.min(rowGap, B * 1.25)) : null;
  // a camshaft in the block leaves straight up, past the valley manifold; its lifters go with the pushrods
  const ohv = e.valvetrain === 'OHV', blockCam = vt && ohv ? (Math.cos(cyls[0].bankDeg * DEG) * (deck + headH + coverH) + 1.6 * B - vt.lines[0][0].y * Math.cos(cyls[0].bankDeg * DEG)) / B : 0;
  if (vt) {
    for (const u of vt.units) {
      const b = bankOf(cyls[u.cyl]), rise = (os: (THREE.Object3D | undefined)[], bores: number, leader = false) => { for (const o of os) if (o) offHead(o, b, bores, leader); };
      for (const v of u.valve) withHead(v, b);                                         // hangs from the bore frame, the rest from the cam frame
      rise(u.valve, 1.1, true); rise(u.spring, 1.5); rise(u.retainer, 1.85); rise([u.bridge, u.arm, u.bucket, u.pushrod, u.lifter], 2.2);
      if (ohv) { offHead(u.lobe, 0, blockCam); tagExplode(u.lobe, 'rotating', up(b, -headLift), { frame: engine, leader: false }); }   // stays in the block when the head goes
      else rise([u.lobe], CAM_RISE);
    }
    for (const s of vt.shafts) offHead(s.o, bankOf(cyls[s.cyl]), CAM_RISE);
  }

  // ---------- crankcase shell ----------
  const ccW = 2 * (r + 0.55 * B);
  const ccGeo = new THREE.BoxGeometry(ccW, ccW, zMax - zMin).translate(0, 0, (zMin + zMax) / 2);
  if (!small) { shellGroup.add(new THREE.Mesh(ccGeo, mats.shell)); edgeGroup.add(new THREE.LineSegments(new THREE.EdgesGeometry(ccGeo, CREASE), mats.edge)); }

  // ---------- exterior: block casting, cam covers, coil packs, timing cover, oil pan, front accessory drive ----------
  const blockMat = dress(extMat('#' + cast.getHexString(), 0.08, 0.75, 0.5), 'sand', 1.4);
  const coverMat = extMat(look.cover, 0.3, finishRough, look.finish === 'gloss' ? 0.2 : 0.4);
  if (look.finish === 'crinkle') dress(coverMat, 'wrinkle', 1.5); else if (look.finish === 'satin') dress(coverMat, 'sand', 0.6);
  const stripMat = dress(extMat(look.strip ?? look.cover, 0.3, 0.45, 0.4), 'brushed', 0.3);
  const darkMat = extMat('#1c1c1c', 0.4, 0.55, 0.3);
  const tcMat = dress(extMat('#' + cast.clone().multiplyScalar(0.8).getHexString(), 0.05, 0.6, 0.5), 'sand', 1);
  const coilMat = extMat('#121212', 0.3, 0.4, 0.2);
  const alloyMat = extMat('#b9bab6', 0.4, 0.3, 0.85);
  const headW = Math.min(rowGap, B * 1.25) * 0.98;
  const sideGroups = [...new Set(cyls.map(c => (c.bankDeg < 0 ? -1 : 1)))].map(sd => {
    const cs = cyls.filter(c => (c.bankDeg < 0 ? -1 : 1) === sd).sort((p, q) => zOf(p.row) - zOf(q.row));
    const angs = cs.map(c => c.bankDeg);
    const spread = (Math.max(...angs) - Math.min(...angs)) * DEG;
    return { sd, cs, bBar: angs.reduce((a, b) => a + b, 0) / angs.length, z0: zOf(cs[0].row), z1: zOf(cs[cs.length - 1].row),
      w: headX + 2 * (deck + headH) * Math.sin(spread / 2) };
  });
  const rbox = (w: number, h: number, d: number, rad: number, m: THREE.Material) =>
    new THREE.Mesh(boxUV(new RoundedBoxGeometry(w, h, d, 3, Math.min(rad, w / 2.01, h / 2.01, d / 2.01))), m);
  const headGroups: THREE.Group[] = [], covers: THREE.Group[] = [];
  if (!small) for (const g of sideGroups) {
    const bank = new THREE.Group(); bank.rotation.z = -g.bBar * DEG; exteriorGroup.add(bank);
    const cover = new THREE.Group(); bank.add(cover); withHead(cover, g.bBar); offHead(cover, g.bBar, 3.9, true); covers.push(cover);
    const fins = new THREE.Group(); exteriorGroup.add(fins); withHead(fins, g.bBar); headGroups.push(fins);
    const zc = (g.z0 + g.z1) / 2, len = g.z1 - g.z0 + headW, es = g.sd;
    const base = deck + headH - 0.02 * B;
    // block casting around the bores (water jacket wall), from the crankcase up to the deck
    const blockBot = r + 0.45 * B, blk = rbox(g.w * 0.94, deck - blockBot, len + 0.06 * B, 0.04 * B, blockMat);
    blk.position.set(0, (deck + blockBot) / 2, zc); if (!look.finned) bank.add(blk);
    // cam / valve cover
    if (e.valvetrain === 'DOHC') {
      for (const x of [-1, 1]) { const hump = rbox(0.62 * B, coverH, len, 0.12 * B, coverMat); hump.position.set(x * (camX + (g.w - headX) / 2), base + coverH / 2, zc); cover.add(hump); }
      const strip = rbox(Math.max(0.12 * B, 2 * camX + g.w - headX - 0.6 * B), coverH * (g.w > headX ? 1.12 : 0.76), len * 0.97, 0.05 * B, stripMat); strip.position.set(0, base + coverH * (g.w > headX ? 0.56 : 0.42), zc); cover.add(strip);
    } else {
      const vc = rbox(g.w * 0.84, 0.3 * B, len, 0.1 * B, coverMat); vc.position.set(0, base + 0.15 * B, zc); cover.add(vc);
    }
    if (look.coils !== 'none') for (const c of g.cs) {
      const coil = look.coils === 'side' ? rbox(0.24 * B, 0.3 * B, 0.3 * B, 0.03 * B, coilMat) : rbox(0.15 * B, 0.2 * B, 0.28 * B, 0.03 * B, coilMat);
      if (look.coils === 'side') coil.position.set(es * g.w * 0.36, base + coverH + 0.02 * B, zOf(c.row));
      else coil.position.set(0, base + coverH + 0.02 * B, zOf(c.row));
      cover.add(coil);
    }
    // plate over the coils of a twin cam: it carries the engine's name
    if (look.lid) { const lid = rbox(0.46 * B, 0.18 * B, len * 0.9, 0.03 * B, look.lid === 'cover' ? coverMat : extMat(look.lid, 0.3)); lid.position.set(0, base + coverH + 0.07 * B, zc); cover.add(lid); }
  }
  const ccW0 = 2 * (r + 0.55 * B), panH = (e.drySump ? 0.26 : 0.6) * B;
  if (!centreDrive && !small) { const lowerTc = rbox(ccW0 * 0.96, ccW0 * 0.96, 0.18 * B, 0.05 * B, tcMat); lowerTc.position.set(0, 0, rearDrive ? zMax + 0.09 * B : zMin - 0.09 * B); exteriorGroup.add(lowerTc); }
  const panGroup = new THREE.Group(); exteriorGroup.add(panGroup); tagExplode(panGroup, 'rotating', new THREE.Vector3(0, -panDrop, 0));
  if (!e.verticalShaft && !small) {
    const pan = rbox(ccW0 * 0.86, panH, (zMax - zMin) * 0.92, 0.08 * B, blockMat);
    pan.position.set(0, -ccW0 / 2 - panH / 2 + 0.02 * B, (zMin + zMax) / 2); panGroup.add(pan);
  }
  const pulleyZ = zMin - 0.29 * B, pulleyR = 0.5 * B;
  const dims: Dims = { e, cyls, B, r, deck, headH, headX, headW, coverH, camX, zMin, zMax, flyZ, rowGap, zOf, rearDrive, cc: ccW0 / 2, panH, pulleyZ, pulleyR, sideGroups, headLift };
  if (!small) buildCastings(dims, extMat, blockMat, exteriorGroup, panGroup, headGroups);

  // ---------- front accessory drive: harmonic balancer on the crank, alternator, water pump, poly-V belt ----------
  const crankDriven: { obj: THREE.Object3D; ratio: number }[] = [];
  const belts: ReturnType<typeof beltAround>[] = [];
  let altAt: THREE.Vector3 | undefined, pumpAt: THREE.Vector3 | undefined;
  // the belt drive steps forward, clear of the crank on its way down
  const accessories = new THREE.Group(); exteriorGroup.add(accessories); tagExplode(accessories, 'rotating', new THREE.Vector3(0, 0, -1.6 * B));
  const damper = part('damper', B, { Steel: darkMat }) ?? new THREE.Mesh(new THREE.CylinderGeometry(pulleyR, pulleyR, 0.26 * B, 40).rotateX(Math.PI / 2), darkMat);
  damper.position.z = pulleyZ;
  const notch = new THREE.Mesh(new THREE.BoxGeometry(0.06 * B, 0.16 * B, 0.27 * B), alloyMat); notch.position.set(0, pulleyR - 0.08 * B, pulleyZ);
  let timer: THREE.Object3D | undefined;
  if (small) { /* no belt drive: the clutch sits there */ }
  else if (look.timer) { timer = new THREE.Mesh(new THREE.CylinderGeometry(0.47 * B, 0.52 * B, 0.14 * B, 48).rotateX(-Math.PI / 2), extMat('#26282a', 0.4, 0.4, 0.4)); timer.position.set(0, 0, zMin - 0.25 * B); exteriorGroup.add(timer); }
  else if (look.race) crank.add(damper, notch);
  else {
    // the crank pulley steps forward with the belt that runs on it, turning at crank speed
    const nose = new THREE.Group(); nose.add(damper, notch); engine.add(nose); crankDriven.push({ obj: nose, ratio: 1 });
    tagExplode(nose, 'rotating', new THREE.Vector3(0, 0, -1.6 * B), { leader: false });
    const flat = cyls.every(c => Math.abs(c.bankDeg) >= 80), cc = ccW0 / 2;
    const altC = flat ? new THREE.Vector2(0, cc + 0.55 * B) : new THREE.Vector2(-(cc + 0.55 * B), sideGroups.length > 1 ? 0 : 0.6 * B), altR = 0.14 * B;
    const altModel = part('alternator', B, { Alloy: alloyMat, Steel: darkMat });
    const alt = altModel ?? new THREE.Mesh(new THREE.CylinderGeometry(0.4 * B, 0.4 * B, 0.7 * B, 28).rotateX(Math.PI / 2), alloyMat);
    alt.position.set(altC.x, altC.y, altModel ? pulleyZ : pulleyZ + 0.4 * B); accessories.add(alt); altAt = new THREE.Vector3(altC.x, altC.y, pulleyZ);
    const pulley = (x: number, y: number, rad: number, spokes: boolean) => {
      const g = new THREE.Group(); g.position.set(x, y, pulleyZ); accessories.add(g);
      g.add(new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, 0.2 * B, 40, 1, spokes).rotateX(Math.PI / 2), alloyMat));
      if (spokes) for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(2 * rad * 0.98, 0.09 * B, 0.05 * B), alloyMat); b.rotation.z = (i / 3) * Math.PI; g.add(b); }
      crankDriven.push({ obj: g, ratio: pulleyR / rad });
      return { x, y, r: rad + 0.004 * B };
    };
    // water pump: above the crank, or beside it under a flat engine's alternator
    const wp = flat ? new THREE.Vector2(cc + 0.35 * B, 0.1 * B) : new THREE.Vector2(sideGroups.length > 1 ? 0 : 0.42 * B, cc + 0.42 * B);
    const pump = new THREE.Mesh(new THREE.CylinderGeometry(0.3 * B, 0.36 * B, 0.22 * B, 28).rotateX(-Math.PI / 2), alloyMat); pump.position.set(wp.x, wp.y, pulleyZ + 0.2 * B); accessories.add(pump); pumpAt = pump.position.clone();
    belts.push(beltAround([{ x: 0, y: 0, r: pulleyR }, pulley(altC.x, altC.y, altR, false), pulley(wp.x, wp.y, 0.3 * B, true)], pulleyZ, 0.17 * B, 0.022 * B));
  }
  const fanGroup = new THREE.Group(); exteriorGroup.add(fanGroup);
  const fan = look.fan ? buildFan(dims, extMat, mats.steel, fanGroup) : null;
  if (fan) { tagExplode(fanGroup, 'induction', new THREE.Vector3(0, 3.6 * B, 0)); tagExplode(fanGroup, 'rotating', new THREE.Vector3(0, 1.2 * B, 0)); }

  // ---------- manifolds, turbos, superchargers ----------
  const toWorld = (bank: number, lx: number, ly: number, z: number) => {
    const b = bank * DEG;
    return new THREE.Vector3(lx * Math.cos(b) + ly * Math.sin(b), -lx * Math.sin(b) + ly * Math.cos(b), z);
  };
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const hoseMats = hoseMaterials(extMat), stock = ind.kind === 'NA', badges: THREE.Texture[] = [];
  const body = small ? buildSmall({ e, B, r, deck, engine, crank, exterior: exteriorGroup, piping: pipingGroup, mats, ext: extMat, H: hoseMats, texs: badges, stock, pull: starter === 'pull-start', lift: (o, leader) => withHead(o, 0, leader) }) : null;
  const pipes = body && stock ? null : buildPiping(dims, ind, mats, extMat, pipingGroup, ownMats, hoseMats);
  const places: Parameters<typeof buildWiring>[4] = { covers, heads: headGroups, accessories, block: exteriorGroup, fan: fanGroup, alternator: altAt, pump: pumpAt };
  const softGroups = pipes && !body ? buildWiring(dims, extMat, hoseMats, pipes.sites, places) : [];
  pipes?.flush(); softGroups.push(...(pipes?.softGroups ?? []), ...(body?.softs ?? []));
  if (body) for (const m of body.own) { ownMats.push(m); if (m.userData.fade) extMats.push({ m: m as THREE.MeshStandardMaterial, base: m.userData.fade as number }); }
  if (pipes) crankDriven.push(...pipes.driven); for (const b of belts) accessories.add(b.mesh); if (pipes) belts.push(...pipes.belts);
  for (const b of belts) ownMats.push(b.mat);

  // ---------- timing drive at the end of the engine where the factory put it ----------
  let drive: ReturnType<typeof buildTimingDrive> | null = null;
  const timing: THREE.Object3D[] = [];
  // the part of each bank's oil and coolant circuits that runs in the head, and lifts off with it
  const headFlow = sideGroups.map(g => { const o = new THREE.Group(); engine.add(o); withHead(o, g.bBar); return o; });
  const phasers: { at: THREE.Vector3; parent: THREE.Object3D }[] = [];
  if (vt) {
    const world = (i: number) => vt.lines[i].map((l): CamWheel => { const w = toWorld(cyls[i].bankDeg, l.x, l.y, 0); return { x: w.x, y: w.y, side: l.side }; });
    const loops: DriveLoop[] = [];
    if (e.valvetrain === 'OHV') {
      const w = world(0)[0];
      loops.push({ wheels: [w], z: zMin - 0.07 * B, shaftTo: zMin });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * B, 0.1 * B, zMax - zMin, 20).rotateX(Math.PI / 2), mats.cam);
      shaft.position.set(w.x, w.y, (zMin + zMax) / 2); valveGroup.add(shaft); offHead(shaft, 0, blockCam);
    } else sideGroups.forEach((g, i) => {
      // shortcut: the W16's staggered bores have four cam lines per bank; only the outer pair gets a sprocket
      const all = g.cs.flatMap(c => world(c.index)).sort((p, q) => (p.x - q.x) * Math.cos(g.bBar * DEG) - (p.y - q.y) * Math.sin(g.bBar * DEG));
      const wheels = all.length > 1 && Math.hypot(all[0].x - all[all.length - 1].x, all[0].y - all[all.length - 1].y) > 1 ? [all[0], all[all.length - 1]] : [all[0]];
      const end = rearDrive ? Math.max(g.z1 + headW / 2, zMax) : Math.min(g.z0 - headW / 2, zMin);
      if (centreDrive) loops.push({ wheels, z: (i - 0.5) * 0.1 * B, shaftTo: (i - 0.5) * 0.1 * B });
      else loops.push({ wheels, z: end + (rearDrive ? 1 : -1) * (0.05 + 0.08 * i) * B, shaftTo: rearDrive ? g.z1 : g.z0 });
    });
    // timing covers: a web from the crank out to the cam wheels; a drive in the middle of the engine runs inside the block
    if (!centreDrive) for (const [i, { wheels }] of loops.entries()) {
      const gap = wheels.length > 1 ? Math.hypot(wheels[0].x - wheels[1].x, wheels[0].y - wheels[1].y) : Infinity;
      const rad = Math.min(0.52 * B, 0.47 * gap, Math.hypot(wheels[0].x, wheels[0].y) / 1.5) + 0.13 * B, g = sideGroups[Math.min(i, sideGroups.length - 1)];
      const cover = new THREE.Mesh(boxUV(slab(armShape([[0, 0, 0.42 * ccW0], ...wheels.map(w => [w.x, w.y, rad] as [number, number, number])]), 0.18 * B)), tcMat);
      cover.position.z = rearDrive ? Math.max(g.z1 + headW / 2, zMax) + 0.09 * B : Math.min(ohv ? zMin : g.z0 - headW / 2, zMin) - 0.09 * B; exteriorGroup.add(cover); timing.push(cover);
      tagExplode(cover, 'valvetrain', new THREE.Vector3(0, 0, (rearDrive ? 1.4 : -1.4) * B)); if (!ohv) withHead(cover, g.bBar);
    }
    drive = buildTimingDrive(e, loops, mats, hw);
    valveGroup.add(drive.group);
    drive.loopGroups.forEach((lg, i) => { const b = ohv ? 0 : sideGroups[i].bBar; offHead(lg, b, ohv ? blockCam : CAM_RISE, true); if (!ohv) withHead(lg, b); });
    if (!ohv) for (const [i, l] of loops.entries()) for (const w of l.wheels) if (w.side !== 'both' && (w.side === 'in' ? e.cam!.vvtIn : e.cam!.vvtEx)) phasers.push({ at: V(w.x, w.y, l.z), parent: headFlow[i] });
  }

  if (pipes && !body) badges.push(...buildDecals(dims, extMat, pipes.sites, { covers, timing, timer, block: exteriorGroup }));

  // ---------- starter: hangs on the castings beside the flywheel, wherever the plumbing leaves room ----------
  const starters = new THREE.Group(); engine.add(starters); tagClip(starters, 'casting');
  let start: StarterRig | null = null;
  if (isCord(starter)) {
    // the handle leaves to the back of a saw, sideways from a mower deck, and up from the back plate of a model engine
    const z = body ? glow ? 0.86 * B + 3 : body.fly.z : zMax + flyZ + 0.16 * B, exit = body ? glow ? Math.PI / 2 : 2.3 : -Math.PI / 2, dir = body && !glow ? new THREE.Vector3(-0.55, 1, 0.12) : new THREE.Vector3(Math.cos(exit), Math.sin(exit), 0);
    const holder = new THREE.Group(); starters.add(holder); tagExplode(holder, 'rotating', new THREE.Vector3(0, 0, (glow ? 2.4 : 1.9) * B));
    start = recoilStarter({ parent: holder, crank, z, R: body ? glow ? 1.05 * B : 58 : flyR + 0.2 * B, exit, dir, stroke: (glow ? 4 : 2.6) * B, color: glow ? '#1d1f22' : body ? '#c9cac7' : '#b3231d', style: glow ? 'ez' : body ? 'elasto' : 'mower', ext: extMat, legs: body ? 0 : 0.1 * B });
  } else if (starter === 'electric-bendix' && !body) {
    const cc = ccW0 / 2, flat = cyls.every(c => Math.abs(c.bankDeg) >= 80), z = zMax + flyZ;
    start = bendixStarter({ parent: starters, soft: starters, B, flyR, teeth, z, to: -1, feed: places.stud, walls: { frame: engine, of: [exteriorGroup] }, faces: flat ? [{ x: 0, y: cc }, { x: cc, y: 0 }, { x: -cc, y: 0 }, { x: 0, y: -cc }] : [{ x: -cc, y: 0 }, { x: cc, y: 0 }], cloud: cloudOf([exteriorGroup, pipingGroup], engine, z - 1.7 * B, z), ext: extMat, H: hoseMats });
  }

  // ---------- fluids: oil and coolant circuits (pumped streams follow rpm, drains run on gravity) ----------
  const fluidPaths: FluidPath[] = [];
  const fluidGroup = new THREE.Group(); engine.add(fluidGroup);
  let sump: THREE.Mesh | null = null;
  if (!e.verticalShaft) {
    const oil = (pts: THREE.Vector3[], gravity = false, parent?: THREE.Object3D) => { if (hasPressureOil(e)) fluidPaths.push({ pts, fluid: 'oil', gravity, parent }); };
    const panBot = -ccW0 / 2 - panH + 0.02 * B, oilY = panBot + 0.4 * panH;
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
    for (const [i, g] of sideGroups.entries()) {
      const xs = e.valvetrain === 'DOHC' ? [-camX, camX] : [0];
      const riserTop = toWorld(g.bBar, -0.62 * B, camLevel - 0.15 * B, zMin + 0.25 * B);
      const gasket = toWorld(g.bBar, -0.62 * B, deck, zMin + 0.25 * B);
      oil([V(gx, gy, zMin + 0.25 * B), toWorld(g.bBar, -0.62 * B, deck * 0.5, zMin + 0.25 * B), gasket]);
      oil([gasket, riserTop], false, headFlow[i]);
      for (const x of xs) oil([riserTop, toWorld(g.bBar, x, camLevel - 0.1 * B, zMin + 0.4 * B), toWorld(g.bBar, x, camLevel - 0.1 * B, zMax - 0.3 * B)], false, headFlow[i]);
      oil([toWorld(g.bBar, 0, camLevel - 0.2 * B, zMax - 0.25 * B), toWorld(g.bBar, 0.7 * B, deck - 0.1 * B, zMax - 0.15 * B), toWorld(g.bBar, 0.72 * B, deck * 0.45, zMax - 0.15 * B), V(0.3 * B * g.sd, oilY, zMax - 0.3 * B)], true);
    }
    // coolant: front water pump → jacket hugging every bore on both sides → up into the head → forward to the thermostat
    const pump = V(0, r * 0.7, zMin - 0.25 * B), jr = R + 0.17 * B, yj = deck - 0.4 * B;
    if (!look.finned) for (const [i, g] of sideGroups.entries()) for (const sg of [-1, 1]) {
      const pts = [pump, toWorld(g.bBar, sg * jr, yj - 0.2 * B, zMin + 0.05 * B)];
      for (const c of g.cs) {
        const zc2 = zOf(c.row);
        for (let k = -2; k <= 2; k++) {
          const dz = (k / 2) * rowGap * 0.5;
          pts.push(toWorld(g.bBar, sg * Math.max(0.3 * B, Math.sqrt(Math.max(0, jr * jr - dz * dz))), yj, zc2 + dz));
        }
      }
      const zr = zOf(g.cs[g.cs.length - 1].row) + rowGap * 0.45, zf = zOf(g.cs[0].row) - rowGap * 0.3;
      fluidPaths.push({ pts, fluid: 'coolant' });
      fluidPaths.push({ fluid: 'coolant', parent: headFlow[i], pts: [pts[pts.length - 1], toWorld(g.bBar, sg * 0.5 * B, deck + 0.25 * headH, zr), toWorld(g.bBar, sg * 0.45 * B, deck + 0.35 * headH, (zr + zf) / 2),
        toWorld(g.bBar, sg * 0.3 * B, deck + 0.45 * headH, zf), toWorld(g.bBar, 0, deck + headH * 0.9, zMin - 0.15 * B),
        toWorld(g.bBar, 0, deck + headH * 1.2, zMin - 0.75 * B)] });
    }
    if (hasPressureOil(e)) {
    // the sump's oil pool; its level drops a little as the pump lifts oil into the engine
    const poolMat = new THREE.MeshStandardMaterial({ color: FLUID_COLORS.oil, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.5, depthWrite: false });
    ownMats.push(poolMat);
    sump = new THREE.Mesh(new THREE.BoxGeometry(ccW0 * 0.8, oilY - panBot - 0.06 * B, (zMax - zMin) * 0.86).translate(0, (oilY - panBot - 0.06 * B) / 2, 0), poolMat);
    sump.position.set(0, panBot + 0.06 * B, zc); fluidGroup.add(sump); tagExplode(sump, 'rotating', new THREE.Vector3(0, -panDrop, 0), { leader: false });
    }
  }
  const fluids = buildFluids(fluidPaths, B, e.idle, e.redline, S);

  // ---------- stand + grid ----------
  if (e.verticalShaft) engine.rotation.x = Math.PI / 2;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(engine);
  fluidGroup.add(fluids.group);                        // after measuring: its scattered dots would make every build a slightly different size
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  const cc = ccW0 / 2, flat = cyls.every(c => Math.abs(c.bankDeg) >= 80), wp = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(engine.matrixWorld);
  // bolted to the sides of the crankcase, or under it where a flat engine's cylinders are in the way
  const zAt = [zMin + 0.12 * (zMax - zMin), zMax - 0.12 * (zMax - zMin)];
  const points = body ? body.points.map(p => wp(p.x, p.y, p.z)) : [-1, 1].flatMap(sd => (e.verticalShaft ? [-0.55 * cc, 0.55 * cc].map(y => wp(sd * cc * 0.9, y, zMin)) : zAt.map(z => wp(sd * cc * (flat ? 0.8 : 0.96), flat ? -cc : -0.35 * cc, z))));
  const boxed = starter === 'bump-box' && body; if (boxed) box.min.y = Math.min(box.min.y, -body.fly.r * BUMP_DEPTH * S);     // the starter box goes under the engine, so the stand is as tall as it needs
  const stand = buildTestStand({ engine, box, u: Math.max(0.55, B * S), points, hoop: small || isTransverse(e.id) || e.verticalShaft ? undefined : { z: -(zMax + flyZ) * MM, r: flyR * 1.03 * MM } });
  root.add(stand.brackets);
  // the floor makes room for what comes out underneath
  const lowest = small ? stand.floorY - (crankDrop + 0.3 * B) * S : -(cc + panH + panDrop + 0.7 * B) * MM;
  if (!e.verticalShaft) tagExplode(stand.group, 'rotating', new THREE.Vector3(0, Math.min(0, lowest - stand.floorY), 0), { leader: false });
  // the starter box stands on the floor, not on the engine, but it belongs to the drawing
  if (boxed) {
    const holder = new THREE.Group(); starters.add(holder); tagExplode(holder, 'rotating', new THREE.Vector3(0, -crankDrop - 0.3 * B, 0));
    start = bumpBox({ parent: holder, at: V(0, 0, body.fly.z), flyR: body.fly.r, floor: stand.floorY / S, ext: extMat, H: hoseMats });
  }
  if (start) { ownMats.push(...start.mats); softGroups.push(...start.softs); }
  if (flat) tagExplode(stand.group, 'induction', new THREE.Vector3(0, -1.4 * B * MM, 0), { leader: false });
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.material instanceof THREE.MeshStandardMaterial && !m.material.transparent) { m.castShadow = !m.userData.small; m.receiveShadow = true; }
  });

  // ---------- inspection tools ----------
  const overlay = createFlowOverlay(engine, planPiston({ e, cyls, paths: fluidPaths, crank, rowGap, zOf, phasers, chargeCoolers: (pipes?.chargeCoolers ?? []).map((pts, i) => ({ pts, parent: headFlow[i] })) }), e, B);
  const oldOil = fluids.group.getObjectByName('oil'), oldCoolant = fluids.group.getObjectByName('coolant');
  let gasOn = true;
  const inspect = (s: SimState, o: InspectOptions, dt: number) => {
    overlay.update(s, o, dt);
    // the plain streams do not follow the parts, and the overlay replaces them; without a head there is no chamber to fill
    if (oldOil) oldOil.visible = !o.oilFlow && !(o.explode > 0);
    if (oldCoolant) oldCoolant.visible = !o.coolantFlow && !(o.explode > 0);
    gasGroup.visible = gasOn && !(o.explode > 0 && (o.focus === 'full' || o.focus === 'rotating'));
  };

  // ---------- per-frame update (allocation-free) ----------
  let turboOmega = 0, turned = 0, last = 0;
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
    if (pipes) for (const w of pipes.wheels) w.rotation.z += turboOmega * dt * sim;
    // accessories and superchargers are belt-driven: locked to the crank, whose travel is kept unwrapped so ratios stay exact
    turned += wrap(th - last + 360, 720) - 360; last = th;
    for (const d of crankDriven) d.obj.rotation.z = -turned * DEG * d.ratio;
    for (const b of belts) b.move(-turned * DEG * pulleyR);
    if (fan) fan.rotation.y = turned * DEG * 0.9;
    vt?.update(s); body?.update(s, dt); start?.update(s, dt);
    if (valveGroup.visible) drive?.update(s);
    const flash = (0.35 + 0.65 * s.throttle) * (s.paused ? 1 : flashCalm(s.rpm, dt, s.timeScale));
    for (let ri = 0; ri < rigs.length; ri++) {
      const rig = rigs[ri], c = rig.geom;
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
      tmpColor.copy(phi < 14 ? _flash : STROKE_COLOR[st]);
      if (st === 'power' && phi >= 14) tmpColor.lerp(_red, Math.min(1, phi / 180));
      // the burn is brighter than white at its peak: it blooms through the translucent castings, and a knocking cylinder flares blue-white
      if (st === 'power') tmpColor.multiplyScalar(1 + 6 * heat * heat * flash);
      if (s.knock > 0.05 && phi < 60 && !e.diesel) tmpColor.lerp(_knock, Math.min(1, s.knock * 1.5) * (1 - phi / 60) * flash);
      if (st === 'compression') tmpColor.lerp(_amberHot, heat);
      rig.gasMat.color.copy(tmpColor);
      rig.gasMat.opacity = st === 'power' ? 0.25 + 0.6 * heat : st === 'intake' ? 0.28 : st === 'compression' ? 0.25 + 0.3 * heat : 0.22;
      // same rule as the 2D cutaway: 8° from the ECU's spark advance
      rig.spark.visible = !e.diesel && s.running && wrap(phi - 720 + s.sparkBtdc, 720) < 8;

      // port flow brightens with the real valve lift
      const inLift = vt ? vt.lifts[ri].in / vt.travel : 0, exLift = vt ? vt.lifts[ri].ex / vt.travel : 0;
      rig.inMat.color.copy(STROKE_COLOR.intake);
      rig.inMat.opacity = 0.08 + inLift * 0.7;
      rig.exMat.color.copy(STROKE_COLOR.exhaust).lerp(_exHot, exLift);
      rig.exMat.opacity = 0.08 + exLift * 0.7;
    }
  };

  const setView = (v: ViewOptions) => {
    shellGroup.visible = v.mode === 'xray' || v.mode === 'solid' || v.mode === 'wire';
    edgeGroup.visible = v.mode !== 'open';
    const see = (m: THREE.MeshStandardMaterial, base: number) => {
      m.opacity = v.mode === 'solid' ? 1 : v.mode === 'wire' ? 0.05 : castOpacity(base, v.block);
      m.visible = m.opacity > 0.002; m.depthWrite = m.opacity > 0.97; m.needsUpdate = true;
    };
    see(mats.shell, 0.14); see(mats.head, 0.12);
    for (const m of allMats()) if ('wireframe' in m && !(m instanceof THREE.MeshBasicMaterial)) (m as THREE.MeshStandardMaterial).wireframe = v.mode === 'wire';
    exteriorGroup.visible = v.mode !== 'open';
    for (const x of extMats) see(x.m, x.base);
    gasOn = v.gas;
    fluidGroup.visible = v.fluids && v.mode !== 'solid' && (v.mode !== 'xray' || v.block < 0.9); // internal passages: shown when you can see inside
    valveGroup.visible = v.valvetrain;
    pipingGroup.visible = v.piping;
    for (const g of softGroups) g.visible = v.wiring;
    stand.setVisible(v.stand);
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
    freeTree(root); stand.dispose();
    for (const m of allMats()) m.dispose();
    fluids.dispose(); overlay.dispose(); for (const t of [...badges, ...belts.map(b => b.tex)]) t.dispose();
  };

  return { root, stand, pickables, size, centre, cylinderWorld, camView, starterView: start ? () => starterView(engine, start) : undefined, update, inspect, setView, setActive, dispose,
    thermal: { hot: [mats.pipeHot, mats.turbo, ...(pipes?.hot ?? []), ...(body?.hot ?? [])], charge: [mats.pipeCharge], tips: [...(pipes?.tips ?? []), ...(body?.tips ?? [])] } };
}

const _knock = new THREE.Color(5, 7, 12);
const _flash = new THREE.Color('#FFF4E0');
const _red = new THREE.Color('#EF4444');
const _amberHot = new THREE.Color('#FFB020');
const _exHot = new THREE.Color('#FF8A3D');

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
