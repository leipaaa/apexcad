import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { EnginePreset, InductionConfig, SimState, ViewOptions } from '../types/engine';
import { isTurbo } from '../sim/dyno';
import { firePhase, flankPoint, faceStroke, housingPoint, plugXs, rotorPose, rotorShaft, sinceFire, trumpetExt } from '../sim/rotary';
import type { EngineRig } from './buildEngine3D';
import type { InspectOptions } from '../types/inspect';
import { tagClip, tagClipCore } from './clipPlane';
import { tagExplode } from './explodedView';
import { createFlowOverlay, planRotary } from './flowOverlay';
import { MM, tipAt } from './buildEngine3D';
import { Bin } from './castings';
import { flashCalm, glow } from './hdr';
import { buildTestStand } from './testStand';
import { castOpacity, dress, STROKE_COLOR } from './materials';
import { couplerOn, hoseMaterials, Runs, vbandOn, type PipeInfo } from './hoses';
import { bendixStarter, cloudOf, starterView } from './buildStarter3D';
import { part, turboAssembly } from './parts';
import { slab, toothedShape, freeTree } from './shapes';

const D = Math.PI / 180;
const CH = 20;                                   // samples per chamber edge

/**
 * Wankel rotary in millimetres, housing frame +y = spark plugs, ports on −y; the whole unit is turned 90° so the
 * major axis stands vertical with the plugs on the left and the ports on the right, as it sits in the car.
 * Rotor housings + side plates (translucent in X-ray), rotors orbiting the eccentric shaft, chamber gas coloured by
 * stroke, leading/trailing plugs per rotor, exhaust into the turbos or a merge collector. The race engine breathes through
 * peripheral ports and telescopic trumpets that shorten as the revs rise. The pulley end is +z, rotor 1 next to it.
 */
export function buildRotary3D(e: EnginePreset, ind: InductionConfig): EngineRig {
  const g = e.rotary!, R = g.genRadiusMm, E = g.eccMm, W = g.widthMm, n = e.cylinders;
  const root = new THREE.Group(), unit = new THREE.Group();
  unit.scale.setScalar(MM); unit.rotation.z = Math.PI / 2; root.add(unit);
  const own: THREE.Material[] = [];
  const std = (color: string, rough: number, metal: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }); own.push(m); return m;
  };
  const housingMat = std('#a7a8a4', 0.5, 0.7, { transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
  const plateMat = std('#4f514f', 0.6, 0.5, { transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide });
  const rotorMat = std('#6f7175', 0.35, 0.85);
  const steel = std('#c9c9c9', 0.25, 0.9);
  const dark = std('#1a1a1a', 0.5, 0.3);
  const hot = std('#8a5a3c', 0.45, 0.7);
  const plenumMat = std(e.look.plenum, 0.5, 0.45);
  const down = std('#8a6a52', 0.55, 0.8); down.userData.cooler = 130;
  dress(housingMat, 'sand', 1); dress(plateMat, 'sand', 1.2); dress(hot, 'sand', 0.6); dress(down, 'brushed', 0.4);
  const plugGlow = std('#2a2a2a', 0.4, 0.3, { emissive: new THREE.Color('#FFB020'), emissiveIntensity: 0 });

  // hoses and wires fade with the housings they are clipped to
  const faded: { m: THREE.MeshStandardMaterial; base: number }[] = [], ext = (color: string, base: number, rough = 0.5, metal = 0.3) => { const m = std(color, rough, metal, { transparent: true }); faded.push({ m, base }); return m; };
  const H = hoseMaterials(ext), softs: THREE.Group[] = [], jobs: [Runs, THREE.Group][] = [];
  const bundle = (parent: THREE.Object3D) => { const r = new Runs(92), s = new THREE.Group(); parent.add(s); softs.push(s); jobs.push([r, s]); return r; };

  const pitch = W + 22, zOf = (k: number) => ((n - 1) / 2 - k) * pitch;
  const outW = R + E + 34, outH = R - E + 48;
  const outline = () => {
    const s = new THREE.Shape(), rr = 26;
    s.moveTo(-outW + rr, -outH); s.lineTo(outW - rr, -outH); s.quadraticCurveTo(outW, -outH, outW, -outH + rr);
    s.lineTo(outW, outH - rr); s.quadraticCurveTo(outW, outH, outW - rr, outH); s.lineTo(-outW + rr, outH);
    s.quadraticCurveTo(-outW, outH, -outW, outH - rr); s.lineTo(-outW, -outH + rr); s.quadraticCurveTo(-outW, -outH, -outW + rr, -outH);
    return s;
  };
  // rotor housing: rounded block with the epitrochoid bore
  const hs = outline(), bore = new THREE.Path();
  for (let i = 0; i <= 180; i++) { const [x, y] = housingPoint(g, (i / 180) * Math.PI * 2); i ? bore.lineTo(x, y) : bore.moveTo(x, y); }
  hs.holes.push(bore);
  const housingGeo = new THREE.ExtrudeGeometry(hs, { depth: W, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -W / 2);
  const ps = outline(), shaftHole = new THREE.Path(); shaftHole.absarc(0, 0, 26, 0, Math.PI * 2, true); ps.holes.push(shaftHole);
  const plateGeo = new THREE.ExtrudeGeometry(ps, { depth: 20, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -10);
  const shell = new THREE.Group(); unit.add(shell);
  for (let k = 0; k < n; k++) { const h = new THREE.Mesh(housingGeo, housingMat); h.position.z = zOf(k); shell.add(h); }
  for (let k = 0; k <= n; k++) { const p = new THREE.Mesh(plateGeo, plateMat); p.position.z = zOf(k) + pitch / 2; shell.add(p); }

  // rotor (shape in its own frame: shaft angle 0 → centre (E,0), rotation 0)
  const p0 = rotorPose(g, 0), rs = new THREE.Shape();
  for (let i = 0; i < 3; i++) for (let j = 0; j < 16; j++) {
    const [x, y] = flankPoint(g, p0, i, j / 16); i || j ? rs.lineTo(x - p0.cx, y - p0.cy) : rs.moveTo(x - p0.cx, y - p0.cy);
  }
  const gearHole = new THREE.Path(); gearHole.absarc(0, 0, R * 0.36, 0, Math.PI * 2, true); rs.holes.push(gearHole);
  const rotorGeo = new THREE.ExtrudeGeometry(rs, { depth: W - 4, bevelEnabled: true, bevelSize: 1.5, bevelThickness: 1.5, bevelSegments: 2, curveSegments: 4 }).translate(0, 0, -(W - 4) / 2);
  const ringGeo = new THREE.TorusGeometry(R * 0.33, 5, 8, 48);
  const rotors: THREE.Group[] = [];
  for (let k = 0; k < n; k++) {
    const r = new THREE.Group(); r.position.z = zOf(k);
    r.add(new THREE.Mesh(rotorGeo, rotorMat), new THREE.Mesh(ringGeo, steel));
    unit.add(r); rotors.push(r);
  }
  // eccentric shaft with one lobe per rotor, front pulley, rear flywheel
  const shaft = new THREE.Group(); unit.add(shaft);
  const span = n * pitch + 240;
  shaft.add(new THREE.Mesh(new THREE.CylinderGeometry(21, 21, span, 24).rotateX(Math.PI / 2), steel));
  for (let k = 0; k < n; k++) {
    const lobe = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.3, R * 0.3, W - 10, 32).rotateX(Math.PI / 2), steel);
    const a = -firePhase(g, k) * D; lobe.position.set(E * Math.cos(a), E * Math.sin(a), zOf(k)); shaft.add(lobe);
  }
  const pulley = new THREE.Mesh(new THREE.CylinderGeometry(62, 62, 34, 40).rotateX(Math.PI / 2), dark); pulley.position.z = span / 2 - 40;
  const fly = new THREE.Mesh(slab(toothedShape(118, R * 0.97, 2, 2.4, 0, 26), 14), steel); fly.position.z = -span / 2 + 30;
  const notch = new THREE.Mesh(new THREE.BoxGeometry(8, 22, 36), steel); notch.position.set(0, 52, span / 2 - 40);
  shaft.add(pulley, fly, notch);

  // chamber gas: a strip between housing and rotor flank per face, front and back of each rotor, recoloured by stroke
  const gasGroup = new THREE.Group(); unit.add(gasGroup);
  const chambers: { geo: THREE.BufferGeometry; mat: THREE.MeshBasicMaterial; k: number; i: number }[] = [];
  const idx: number[] = [];
  for (let j = 0; j < CH - 1; j++) { const a = j * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, c, b, d, c); }
  for (let k = 0; k < n; k++) for (let i = 0; i < 3; i++) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(CH * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ color: '#888', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    own.push(mat);
    for (const zz of [-0.46, 0.46]) { const m = new THREE.Mesh(geo, mat); m.position.z = zOf(k) + zz * W; m.frustumCulled = false; gasGroup.add(m); }
    chambers.push({ geo, mat, k, i });
  }

  // castings: tension bolts through the whole stack, housing ribs, finned sump underneath (local −x)
  const bin = new Bin(), stack = n * pitch;
  for (const [x, y] of [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1], [-0.45, 1], [0.45, 1], [-0.5, -1], [0.35, -1]]) {
    const bx = x * (outW - 13), by = y * (outH - 11);
    bin.add(steel, new THREE.CylinderGeometry(4, 4, stack + 30, 10).rotateX(Math.PI / 2), bx, by, 0);
    for (const q of [-1, 1]) bin.add(steel, new THREE.CylinderGeometry(9, 9, 9, 6).rotateX(Math.PI / 2), bx, by, q * (stack / 2 + 14));
  }
  for (let k = 0; k < n; k++) for (const q of [-0.25, 0.25]) for (const y of [-1, 1]) bin.add(housingMat, new RoundedBoxGeometry(outW * 1.7, 9, 6, 1, 2), 0, y * (outH + 3), zOf(k) + q * W);
  const pan = new Bin(), panGroup = new THREE.Group(); shell.add(panGroup);
  const panX = -outW - 34; pan.add(plateMat, new RoundedBoxGeometry(68, outH * 1.55, stack * 0.96, 3, 12), panX, 0, 0);
  for (let i = 0; i < 9; i++) pan.add(plateMat, new THREE.BoxGeometry(14, 4, stack * 0.86), panX - 38, (i / 8 - 0.5) * outH * 1.3, 0);
  bin.flush(shell); pan.flush(panGroup);

  // spark plugs through the housing on the +y side
  const plugs: THREE.Mesh[][] = [];
  for (let k = 0; k < n; k++) {
    const set: THREE.Mesh[] = [];
    for (const f of plugXs(g)) {
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 70, 12), glow(plugGlow.clone())); own.push(pl.material as THREE.Material);
      pl.position.set(f * R, outH + 20, zOf(k)); shell.add(pl); set.push(pl);
      const boot = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 40, 12), dark); boot.position.set(f * R, outH + 66, zOf(k)); shell.add(boot);
    }
    plugs.push(set);
  }

  const piping = new THREE.Group(); unit.add(piping);
  // the plumbing in sections that the exploded view pulls apart; `sec` is the one being built
  const section = (x: number, y: number, z: number) => { const s = new THREE.Group(); piping.add(s); tagExplode(s, 'induction', new THREE.Vector3(x * R, y * R, z * R)); return s; };
  const intakeSide = section(0.9, -2.4, 0), exhaustSide = section(-1, -2.4, 0), chargeSide = section(0, 0, 2.4);
  let sec = intakeSide;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), FWD = V(0, 0, 1);   // local +x is up in the car
  const tube = (pts: THREE.Vector3[], rad: number, m: THREE.Material, open?: 'a' | 'b') => {
    const t = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 36, rad, 14), m);
    t.userData.pipe = { a: pts[0].clone(), b: pts[pts.length - 1].clone(), rad, open } satisfies PipeInfo; sec.add(t);
  };
  /** The bit of a runner inside the housing: it stays with the engine, and the pipe outside starts at the flange. */
  const liner = (p: THREE.Vector3, wall: THREE.Vector3, rad: number, m: THREE.Material) => { piping.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(p, wall), 2, rad, 14), m)); return wall; };
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, at: THREE.Vector3) => { const o = new THREE.Mesh(geo, m); o.position.copy(at); sec.add(o); return o; };
  const zs = Array.from({ length: n }, (_, k) => zOf(k)), zFront = stack / 2;
  const turbo = isTurbo(ind.kind), nT = !turbo ? 0 : ind.kind === 'turbo' ? 1 : 2;
  const TB = 92;                                                          // turbos and filters sized like a ~92 mm-bore engine's
  const comp = std('#b9bab6', 0.35, 0.75); dress(comp, 'brushed', 0.3);
  const filterMat = std('#2a2a2a', 0.9, 0.1);
  const filter = (at: THREE.Vector3, dir: THREE.Vector3) => {
    const f = part('filter', TB, { Filter: filterMat, Rubber: dark }) ?? new THREE.Mesh(new THREE.CylinderGeometry(0.34 * TB, 0.2 * TB, 0.55 * TB, 24).rotateX(Math.PI / 2).translate(0, 0, 0.27 * TB), filterMat);
    f.position.copy(at); f.quaternion.setFromUnitVectors(FWD, dir); sec.add(f);
  };

  // ---- intake ----
  const plenumX = outW + 110, plenumY = -0.35 * R, body = V(plenumX, plenumY, zFront + 98);
  const slide = new THREE.Group(), TRAVEL = 95; let reach = 1;
  const racing = g.trumpets && !turbo;
  if (racing) {
    // each rotor: peripheral port → fixed lower tube → telescopic trumpet sleeved over it; all four move on one rail
    const bell = std(e.look.plenum, 0.25, 0.85, { side: THREE.DoubleSide }), y0 = -outH - 62, x0 = outW * 0.42;
    for (const z of zs) {
      const [px, py] = housingPoint(g, -62 * D);
      tube([liner(V(px, py + 4, z), V(px + 3, -outH, z), 24, plenumMat), V(px + 6, -outH - 12, z), V(px + 34, y0 + 4, z), V(x0 + 40, y0, z), V(x0 + 150, y0, z)], 24, plenumMat, 'b');
      put(new THREE.CylinderGeometry(32, 32, 26, 28).rotateZ(-Math.PI / 2), steel, V(x0 + 30, y0, z));                 // slide throttle body
      const prof = Array.from({ length: 21 }, (_, i) => new THREE.Vector2(27 + 24 * (i / 20) ** 6, 135 * (i / 20)));
      const t = new THREE.Mesh(new THREE.LatheGeometry(prof, 36).rotateZ(-Math.PI / 2), bell); t.position.set(x0 + 52, y0, z); slide.add(t);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(29, 3.5, 8, 32).rotateY(Math.PI / 2), steel); ring.position.set(x0 + 58, y0, z); slide.add(ring);
    }
    const rail = new THREE.Mesh(new RoundedBoxGeometry(9, 12, stack, 2, 3), dark); rail.position.set(x0 + 60, y0 + 34, 0); slide.add(rail);
    slide.position.x = TRAVEL; sec.add(slide);       // out, as at idle: the camera frames it that way
    put(new RoundedBoxGeometry(70, 30, 34, 3, 6), dark, V(x0 + 18, y0 + 36, 0));                                        // actuator that drives the rail
    put(new THREE.CylinderGeometry(5, 5, 150, 12).rotateZ(-Math.PI / 2), steel, V(x0 + 80, y0 + 34, 0));
  } else {
    const len = stack + 120;
    put(new RoundedBoxGeometry(80, 90, len, 4, 18), plenumMat, V(plenumX, plenumY, 0));
    for (const z of zs) {
      if (g.peripheral) { const [px, py] = housingPoint(g, -62 * D); tube([liner(V(px, py + 4, z), V(px + 3, -outH, z), 20, plenumMat), V(px + 10, -outH - 20, z), V(outW + 20, -outH + 10, z), V(plenumX - 30, plenumY, z)], 20, plenumMat); }
      else for (const q of [-1, 1]) tube([liner(V(0.42 * R, -0.55 * R, z + q * (pitch / 2)), V(outW - 6, -0.5 * R, z + q * (pitch / 2 + 6)), 13, plenumMat), V(plenumX - 30, plenumY, z + q * pitch * 0.3)], 13, plenumMat);
    }
    put(new THREE.CylinderGeometry(34, 34, 50, 24).rotateX(Math.PI / 2), steel, body.clone().add(V(0, 0, -14)));
    if (!turbo) { tube([body, body.clone().add(V(0, 0, 50))], 24, dark); filter(body.clone().add(V(0, 0, 46)), FWD); }
  }

  // ---- exhaust and turbos ----
  sec = exhaustSide;
  const exits = zs.map(z => { const [x, y] = housingPoint(g, -112 * D); return V(x, y + 4, z); });
  const turboAt: THREE.Vector3[] = [], turbos: THREE.Object3D[] = [], tips: THREE.Object3D[] = [];
  if (nT) {
    const Ts = Array.from({ length: nT }, (_, t) => V(-0.3 * R, -outH - 125, nT === 1 ? 0 : (0.5 - t) * Math.max(pitch * 1.25, 1.9 * TB)));
    // front-mount intercooler: hot tank under the turbos, cold tank below the throttle body
    const zi = zFront + 215, ic = V(-30, -70, zi), Wi = 250;
    turboAt.push(...Ts); const coreMat = dress(std('#a9adb0', 0.6, 0.7), 'fins', 2);
    sec = chargeSide;
    put(new THREE.BoxGeometry(110, Wi, 26), coreMat, ic);
    for (let i = 0; i < 9; i++) put(new THREE.BoxGeometry(3, Wi, 32), comp, ic.clone().add(V((i / 8 - 0.5) * 100, 0, 0)));
    for (const q of [-1, 1]) put(new RoundedBoxGeometry(116, 34, 38, 4, 14), comp, ic.clone().add(V(0, q * (Wi / 2 + 12), 0)));
    const hotTank = ic.clone().add(V(0, -Wi / 2 - 12, 0)), coldTank = ic.clone().add(V(0, Wi / 2 + 12, 0));
    Ts.forEach((c, t) => {
      sec = exhaustSide;
      const asm = turboAssembly(TB, { turbo: hot, compressor: comp, steel });
      asm.group.position.copy(c); asm.group.rotation.z = -Math.PI / 2; sec.add(asm.group); turbos.push(asm.wheel);     // compressor outlet points up
      const dp = c.clone().add(V(0, 0, -0.22 * TB)), end = dp.clone().add(V(-1.5 * TB, -0.3 * TB, 0)).setZ(-stack / 2 - 2.2 * TB);
      tube([dp, dp.clone().add(V(0, 0, -0.3 * TB)), dp.clone().add(V(-0.8 * TB, -0.1 * TB, -0.7 * TB)), end.clone().add(V(0, 0, 0.6 * TB)), end], 0.18 * TB, down, 'b'); tipAt(sec, end, tips);
      filter(c.clone().add(V(0, 0, 0.6 * TB)), FWD);
      const o = c.clone().add(V(0.34 * TB, 0, 0.36 * TB)), into = hotTank.clone().add(V(24 - 48 * t, 0, 0)), side = c.y - (0.7 + 0.32 * t) * TB;
      sec = chargeSide;
      tube([o, o.clone().add(V(0.32 * TB, 0, 0)), V(o.x + 0.3 * TB, side, o.z + 0.4 * TB), V(into.x, side, Math.max(o.z + 0.9 * TB, zi - 70)), into.clone().add(V(0, -40, -12)), into], 0.13 * TB, comp);
      sec = exhaustSide;
      const at = exits.reduce((a, p, k) => (Math.min(nT - 1, Math.floor((k * nT) / n)) === t ? [...a, p] : a), [] as THREE.Vector3[]);
      for (const p of at) { const inlet = c.clone().add(V(0.05 * TB, 0.3 * TB, 0)); tube([liner(p, V(p.x - 4, -outH, p.z), 0.16 * TB, hot), V(p.x - 6, -outH - 14, p.z), inlet.clone().add(V(0, 0.22 * TB, (p.z - inlet.z) * 0.35)), inlet], 0.16 * TB, hot); }
    });
    sec = chargeSide;
    tube([coldTank, coldTank.clone().add(V(20, 36, 6)), V((coldTank.x + body.x) / 2, coldTank.y + 30, zi + 4), body.clone().add(V(0, 0, 55)), body], 0.14 * TB, comp);
  } else {
    // equal-length primaries into one collector behind the engine
    const C0 = V(-outW * 0.75, -outH - 120, -stack / 2 - 105), end = V(C0.x - 60, C0.y - 30, C0.z - 430), ring = n > 2 ? 34 : 25;
    exits.forEach((p, k) => {
      const a = ((k + 0.5) / n) * Math.PI * 2, e1 = C0.clone().add(V(Math.cos(a) * ring, Math.sin(a) * ring, 0));
      tube([liner(p, V(p.x - 4, -outH, p.z), 23, hot), V(p.x - 8, -outH - 16, p.z), V(e1.x + 26, -outH - 78 - 13 * (n - 1 - k), p.z - 46), e1.clone().add(V(0, 0, 60)), e1.clone().add(V(0, 0, -8))], 23, hot);
    });
    const cone = put(new THREE.CylinderGeometry(ring + 25, 33, 130, 36).rotateX(Math.PI / 2), hot, C0.clone().add(V(0, 0, -62))); void cone;
    tube([C0.clone().add(V(0, 0, -122)), C0.clone().add(V(-8, -4, -190)), end.clone().add(V(0, 0, 90)), end], 33, down, 'b'); tipAt(sec, end, tips);
  }

  // ---- joints: a flange or a clamped coupler wherever two sections meet, so each keeps its own end when they part ----
  const joints = new Map<THREE.Group, Bin>(), jb = (s: THREE.Group) => { let b = joints.get(s); if (!b) joints.set(s, (b = new Bin())); return b; }, UPX = V(1, 0, 0);
  for (const z of zs) {
    if (g.peripheral) { const [px] = housingPoint(g, -62 * D); jb(intakeSide).add(steel, new RoundedBoxGeometry(62, 9, 58, 2, 4), px + 3, -outH - 4, z); }
    else for (const q of [-1, 1]) jb(intakeSide).add(plenumMat, new RoundedBoxGeometry(12, 40, 34, 2, 4), outW - 2, -0.5 * R, z + q * (pitch / 2 + 6));
    jb(exhaustSide).add(hot, new RoundedBoxGeometry(60, 9, 56, 2, 4), housingPoint(g, -112 * D)[0] - 4, -outH - 4, z);
  }
  if (nT) {
    const s = 0.13 * TB; couplerOn(jb(chargeSide), dark, steel, TB, body.clone().add(V(0, 0, 16)), FWD, 0.14 * TB);
    turboAt.forEach((c, t) => {
      const o = c.clone().add(V(0.34 * TB, 0, 0.36 * TB)); couplerOn(jb(chargeSide), dark, steel, TB, o.clone().add(V(0.08 * TB, 0, 0)), UPX, s);
      vbandOn(jb(exhaustSide), steel, TB, c.clone().add(V(0, 0, -0.31 * TB)), FWD, 0.18 * TB);
      // braided oil feed over the top of the bearing housing, drain back to the sump
      const r = bundle(exhaustSide), m = c.clone().add(V(0, 0, 0.17 * TB)), wall = V(-outW * 0.55, -outH + 2, c.z + (t ? -0.5 : 0.62) * TB), feed = wall.clone().add(V(0.35 * TB, 0, 0.2 * TB));
      for (const q of [wall, feed]) r.cyl(H.metal, q.clone().add(V(0, -5, 0)), V(0, 1, 0), 8, 12, 6);
      r.run(H.braid, [feed, feed.clone().add(V(0, -26, 0)), m.clone().add(V(0.55 * TB, 0.35 * TB, 0.1 * TB)), m.clone().add(V(0.36 * TB, 0, 0)), m.clone().add(V(0.2 * TB, 0, 0))], 2.6); r.cyl(H.metal, m.clone().add(V(0.24 * TB, 0, 0)), UPX, 5, 9, 6);
      r.run(H.rubber, [m.clone().add(V(-0.2 * TB, 0, 0)), m.clone().add(V(-0.45 * TB, 0.05 * TB, 0)), wall.clone().add(V(-0.1 * TB, -0.4 * TB, 0)), wall], 5.5); r.clamp(H.metal, m.clone().add(V(-0.33 * TB, 0.01 * TB, 0)), UPX, 5.5);
    });
  }
  for (const [s, b] of joints) b.flush(s);

  // ---- ignition: a coil bracket above the plugs, one lead per plug; fuel rail and loom on the intake; radiator hose ----
  {
    const fs = plugXs(g), r = bundle(shell), cx = outW * 0.8, cy = outH + 46, z1 = stack / 2, blue = ext('#2b6fb0', 0.6, 0.5, 0.1), tower = racing ? blue : H.plug;
    r.box(H.metal, V(cx, outH + 14, 0), FWD, 60, 6, stack * 0.8, 2); for (const z of [-0.3, 0.3]) r.box(H.metal, V(cx, outH + 8, z * stack), V(0, 1, 0), 30, 10, 18, 2);
    zs.forEach(z => {
      r.box(H.plug, V(cx, cy - 6, z), FWD, 52, 44, fs.length * 24, 5);
      fs.forEach((f, i) => {
        const dz = (i - (fs.length - 1) / 2) * 22, T = V(cx, cy + 24, z + dz), boot = V(f * R, outH + 84, z);
        r.cyl(tower, T, V(0, 1, 0), 7.5, 22, 12); r.cyl(H.plug, boot.clone().add(V(0, 6, 0)), V(0, 1, 0), 7, 16, 12);
        r.run(H.wire, [boot, boot.clone().add(V(2, 26, dz * 0.2)), V((f * R + cx) / 2, outH + 122 + i * 4, z + dz * 0.7), T.clone().add(V(-4, 26, 0)), T], 3.6);
      });
      r.plug(H.plug, V(cx + 30, cy - 8, z), UPX); r.run(H.wire, [V(cx + 37, cy - 8, z), V(cx + 46, cy - 9, z - 4), V(cx + 50, cy - 14, z - 16)], 1.6, { around: 6, seg: 8 });
    });
    const lx = cx + 50, ly = cy - 14; r.run(H.loom, [V(lx, ly, z1 * 0.9), V(lx, ly, 0), V(lx, ly, -z1 * 0.95)], 3.4); r.plug(H.plug, V(lx, ly, -z1 * 0.95), FWD, 1.7); r.box(H.plug, V(lx, ly, z1 * 0.9), FWD, 10, 10, 6, 1);
    for (const z of [-0.28, 0.28]) r.box(H.plug, V(lx - 12, ly - 8, z * stack), UPX, 5, 26, 34, 1);
    // shaft position sensor at the front pulley, its lead up to the loom
    const sx = V(-20, 78, z1 + 14); r.cyl(H.metal, sx, FWD, 9, 20, 14); r.plug(H.plug, sx.clone().add(V(0, 8, 8)), V(0, 1, 0)); r.run(H.wire, [sx.clone().add(V(0, 15, 8)), sx.clone().add(V(10, 40, 8)), V(outW * 0.5, outH + 14, z1 + 14), V(lx, ly - 4, z1 + 6), V(lx, ly, z1 * 0.86)], 1.8);
    // thermostat neck on the front housing; the radiator is not on the stand, so its hose ends in a clamped plug
    const n0 = V(outW * 0.62, 34, z1 + 8), end = V(outW * 0.95, 60, z1 + 150), c = r.run(H.rubber, [n0.clone().add(V(0, 0, 14)), n0.clone().add(V(4, 2, 50)), end.clone().add(V(-6, 0, -44)), end], 10.5, { around: 14 });
    r.cyl(H.metal, n0.clone().add(V(0, 0, 12)), FWD, 10, 30, 20); r.clamp(H.metal, c.getPointAt(0.08), FWD, 10.5); r.cyl(H.plug, end, FWD, 10.2, 10, 20); r.clamp(H.metal, end.clone().add(V(0, 0, -10)), c.getTangentAt(0.95), 10.5);
    // injector rail
    const q = bundle(intakeSide), hard = jb(new THREE.Group()), y0 = -outH - 62, rail = racing ? V(outW * 0.42 - 26, -outH - 14, 0) : V((outW + plenumX) / 2 - 12, -0.43 * R + 46, 0), rl = stack * 0.92;
    hard.add(steel, new THREE.CylinderGeometry(5, 5, rl, 16).rotateX(Math.PI / 2), rail.x, rail.y, 0);
    for (const z of zs) for (const s of racing || g.peripheral ? [0] : [-1, 1]) {
      const a = V(rail.x, rail.y, z + s * pitch * 0.36), b = racing ? V(a.x - 2, y0 + 14, a.z) : V(a.x - 2, -0.43 * R + 6, a.z), m = a.clone().lerp(b, 0.5);
      hard.add(dark, new THREE.CylinderGeometry(4, 5, a.distanceTo(b), 12), 0, 0, 0, new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize())).setPosition(m));
      q.plug(H.plug, m.clone().add(V(8, 0, 0)), UPX, 0.75); q.run(H.wire, [m.clone().add(V(13, 0, 0)), m.clone().add(V(20, 2, -4)), V(rail.x + 14, rail.y + 8, a.z - 14)], 1.4, { around: 6, seg: 8 });
    }
    hard.flush(intakeSide);
    const re = V(rail.x, rail.y, -rl / 2); q.run(H.loom, [V(rail.x + 14, rail.y + 8, rl / 2), V(rail.x + 14, rail.y + 8, 0), V(rail.x + 14, rail.y + 8, -rl / 2 - 8)], 2.8); q.plug(H.plug, V(rail.x + 14, rail.y + 8, -rl / 2 - 8), FWD, 1.2); q.box(H.plug, V(rail.x + 9, rail.y + 5, rl / 2 - 3), FWD, 16, 12, 5, 1);
    q.run(H.braid, [re, re.clone().add(V(0, 0, -26)), re.clone().add(V(-30, 8, -44)), re.clone().add(V(-64, 4, -40))], 3.4); q.cyl(H.metal, re.clone().add(V(0, 0, -2)), FWD, 6, 9, 6); q.plug(H.plug, re.clone().add(V(-64, 4, -40)), UPX);
  }
  for (const [r, s] of jobs) r.flush(s);

  // starter on the gearbox end, turning the ring gear; +x is up here, so the walls to hang it on are the plug and port sides
  const starters = new THREE.Group(); unit.add(starters); tagClip(starters, 'casting');
  const zF = -span / 2 + 30, start = bendixStarter({ parent: starters, soft: starters, B: 92, flyR: R * 0.97, teeth: 118, z: zF, to: 1, walls: { frame: unit, of: [shell] }, faces: [{ x: 0, y: outH }, { x: 0, y: -outH }, { x: -outW, y: 0 }, { x: outW, y: 0 }], cloud: cloudOf([shell, piping], unit, zF, zF + 1.7 * 92), ext, H });
  softs.push(...start.softs); own.push(...start.mats);

  // test stand
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(unit);
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  // bolted to the lower flanks of the end housings (local −x is down, y runs across)
  const points = [-1, 1].flatMap(sd => [-0.36, 0.36].map(z => V(-outW * 0.55, sd * outH, z * stack).applyMatrix4(unit.matrixWorld)));
  const stand = buildTestStand({ engine: unit, box, u: 0.85, points, hoop: { z: (-span / 2 + 30) * MM, r: R * 0.99 * MM } });
  root.add(stand.brackets);

  // ---------- inspection tools: the shaft drops out below, the rotors rise clear of whatever sits on top (local +x is up) ----------
  const shaftDrop = outW + R + 30, panDrop = shaftDrop + R + 40 - outW, rise = (racing ? outW : plenumX + 50) + R + E + 20;
  tagExplode(shaft, 'rotating', V(-shaftDrop, 0, 0)); tagExplode(panGroup, 'rotating', V(-panDrop, 0, 0));
  for (const r of rotors) tagExplode(r, 'rotating', V(rise, 0, 0));
  tagExplode(stand.group, 'rotating', V(0, Math.min(0, -(outW + 90 + panDrop) * MM - 0.25 - stand.floorY), 0), { leader: false });
  tagClipCore(shell); tagClip(piping, 'casting');
  const overlay = createFlowOverlay(unit, planRotary({ g, rotors: n, pitch, zOf, shaft, outW, outH, frontZ: span / 2 - 23 }), e, 90);
  let gasOn = true;
  const inspect = (s: SimState, o: InspectOptions, dt: number) => {
    overlay.update(s, o, dt);
    gasGroup.visible = gasOn && !(o.explode > 0 && (o.focus === 'full' || o.focus === 'rotating'));        // no rotor, no chamber
  };
  root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.material !== housingMat && m.material !== plateMat) { m.castShadow = true; m.receiveShadow = true; } });

  let turboOmega = 0;
  // the rotor's faces in its own frame, as [x, y] per strip point: they only turn and shift with it
  const faces = [0, 1, 2].map(i => Array.from({ length: CH }, (_, j) => { const [x, y] = flankPoint(g, p0, i, j / (CH - 1)); return [x - p0.cx, y - p0.cy]; }));
  const poses = rotors.map((_, k) => rotorPose(g, rotorShaft(g, 0, k)));
  const update = (s: SimState, dt: number) => {
    const flash = s.paused ? 1 : flashCalm(s.rpm, dt, s.timeScale);
    for (let k = 0; k < n; k++) {
      const pose = poses[k] = rotorPose(g, rotorShaft(g, s.theta, k));
      rotors[k].position.x = pose.cx; rotors[k].position.y = pose.cy; rotors[k].rotation.z = pose.a;
      // plug flash for the 25° after this rotor's compression TDC
      const since = sinceFire(g, s.theta, k);
      for (const pl of plugs[k]) (pl.material as THREE.MeshStandardMaterial).emissiveIntensity = s.running && s.rpm > 50 && since < 25 ? 9 * (1 - since / 25) * flash : 0;
    }
    shaft.rotation.z = rotorShaft(g, s.theta, 0) * D; start.update(s, dt);
    if (racing) { reach += (trumpetExt(s.rpm) - reach) * Math.min(1, dt * (s.paused ? 0 : 7)); slide.position.x = TRAVEL * reach; }
    for (const c of chambers) {
      const pose = poses[c.k], ca = Math.cos(pose.a - p0.a), sa = Math.sin(pose.a - p0.a);
      const pos = c.geo.attributes.position.array as Float32Array;
      for (let j = 0; j < CH; j++) {
        const sj = j / (CH - 1);
        // shortcut: housingPoint returns a fresh pair per point, give it an out argument in sim/rotary.ts if rotaries ever stutter
        const h = housingPoint(g, pose.a + ((c.i + sj) * 2 * Math.PI) / 3), f = faces[c.i][j], o = j * 6;         // z stays 0
        pos[o] = h[0]; pos[o + 1] = h[1]; pos[o + 3] = pose.cx + f[0] * ca - f[1] * sa; pos[o + 4] = pose.cy + f[0] * sa + f[1] * ca;
      }
      c.geo.attributes.position.needsUpdate = true;
      const { stroke } = faceStroke(pose, c.i), burn = stroke === 'power' && s.running ? Math.max(0, 1 - sinceFire(g, s.theta, c.k) / 120) : 0;
      c.mat.color.copy(STROKE_COLOR[stroke]).multiplyScalar(1 + 8 * burn * burn * flash * (0.35 + 0.65 * s.throttle));
    }
    const sim = s.paused ? 0 : s.timeScale;
    const target = s.rpm < 50 ? 0 : 6 + 70 * s.boostBar + 30 * (s.rpm / e.redline);
    turboOmega += (target - turboOmega) * Math.min(1, dt * sim * (target > turboOmega ? 1.5 : 2.5));
    for (const w of turbos) w.rotation.z += turboOmega * dt * sim;
  };
  const setView = (v: ViewOptions) => {
    shell.visible = v.mode !== 'open';
    for (const [m, base] of [[housingMat, 0.14], [plateMat, 0.1]] as const) {
      m.opacity = v.mode === 'solid' ? 1 : v.mode === 'wire' ? 0.04 : castOpacity(base, v.block);
      m.visible = m.opacity > 0.002; m.depthWrite = m.opacity > 0.97; m.needsUpdate = true;
    }
    for (const m of own) if (m instanceof THREE.MeshStandardMaterial) m.wireframe = v.mode === 'wire';
    for (const { m, base } of faded) { m.opacity = v.mode === 'solid' ? 1 : v.mode === 'wire' ? 0.05 : castOpacity(base, v.block); m.visible = m.opacity > 0.002; m.depthWrite = m.opacity > 0.97; m.needsUpdate = true; }
    gasOn = v.gas;
    piping.visible = v.piping; for (const s of softs) s.visible = v.wiring;
    stand.setVisible(v.stand);
  };
  return {
    root, stand, pickables: [], size, centre,
    cylinderWorld: (i, out) => out.set(0, 0, zOf(Math.min(i, n - 1))).applyMatrix4(unit.matrixWorld),
    starterView: () => starterView(unit, start), update, inspect, setView, setActive: () => {},
    thermal: { hot: [hot, down], charge: [comp], tips },
    dispose: () => {
      overlay.dispose();
      freeTree(root); stand.dispose();
      for (const m of own) m.dispose();
    },
  };
}
