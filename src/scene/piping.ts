import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CylinderGeom, InductionConfig } from '../types/engine';
import { DEG } from '../sim/kinematics';
import { isBlower, isTurbo } from '../sim/dyno';
import { beltAround, Bin, type Dims, type ExtMat, type SideGroup } from './castings';
import { tagExplode } from './explodedView';
import { dress, type Materials } from './materials';
import { part, turboAssembly } from './parts';
import { boxUV } from './shapes';

type V3 = THREE.Vector3;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Every pipe records where it ends, so tools/pipecheck.ts can prove that both ends sit on a part. */
export interface PipeInfo { a: V3; b: V3; rad: number; open?: 'a' | 'b' }

/**
 * Exhaust, forced induction and intake. Each pipe is a Catmull-Rom tube whose first and last points are computed from the
 * parts it joins: port flange → header primaries → merge collector → turbine → downpipe, and filter → compressor →
 * intercooler → charge pipe with its blow-off valve → throttle body → plenum → intake ports.
 * Local frame: the timing end is −z, the flywheel end +z; intakes breathe at the front, exhausts leave at the back.
 */
export function buildPiping(d: Dims, ind: InductionConfig, mats: Materials, ext: ExtMat, group: THREE.Group, own: THREE.Material[]) {
  const { e, B, deck, headH, headX, coverH, zMin, zMax, cc, sideGroups } = d, look = e.look;
  const turbo = isTurbo(ind.kind), blower = isBlower(ind.kind), centrifugal = ind.kind === 'centrifugal-sc';
  const nTurbo = ind.kind === 'turbo' ? 1 : ind.kind === 'twin-turbo' ? 2 : ind.kind === 'quad-turbo' ? 4 : 0;
  const two = sideGroups.length > 1, flat = e.cylinders > 1 && d.cyls.every(c => Math.abs(c.bankDeg) >= 80);
  const wheels: THREE.Object3D[] = [], tips: THREE.Object3D[] = [], driven: { obj: THREE.Object3D; ratio: number }[] = [], belts: ReturnType<typeof beltAround>[] = [];
  const portY = deck + 0.35 * B, faceX = headX / 2;
  const down = dress(new THREE.MeshStandardMaterial({ color: 0x8a6a52, metalness: 0.8, roughness: 0.55 }), 'brushed', 0.4); down.userData.cooler = 130;
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1b1c, metalness: 0.2, roughness: 0.7 });
  const core = new THREE.MeshStandardMaterial({ color: 0x8f9294, metalness: 0.8, roughness: 0.45 });
  own.push(down, dark, core);

  const L = (bank: number, lx: number, ly: number, z: number) => { const b = bank * DEG; return V(lx * Math.cos(b) + ly * Math.sin(b), -lx * Math.sin(b) + ly * Math.cos(b), z); };
  // The exploded view pulls the plumbing apart in sections: each has its own group and bin, a way out for 'induction', and
  // the lift of the head it is bolted to for 'rotating'. Call section() before building a part; it reopens an earlier one.
  const sections = new Map<string, { group: THREE.Group; bin: Bin }>();
  let into!: THREE.Group, bin!: Bin;
  const section = (key: string, out: V3, lift: V3) => {
    let s = sections.get(key);
    if (!s) { s = { group: new THREE.Group(), bin: new Bin() }; sections.set(key, s); group.add(s.group); tagExplode(s.group, 'induction', out.multiplyScalar(B)); tagExplode(s.group, 'rotating', lift, { leader: false }); }
    into = s.group; bin = s.bin;
  };
  const riseOf = (g: SideGroup) => L(g.bBar, 0, d.headLift, 0), riseMid = () => sideGroups.reduce((a, g) => a.add(riseOf(g)), V(0, 0, 0)).divideScalar(sideGroups.length);
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, at: V3) => { if (g instanceof THREE.BoxGeometry) boxUV(g); const o = new THREE.Mesh(g, m); o.position.copy(at); into.add(o); return o; };
  const aim = (o: THREE.Object3D, from: V3, dir: V3) => o.quaternion.setFromUnitVectors(from, dir.clone().normalize());
  const UP = V(0, 1, 0);
  /** Tube through the points; `shape` swells or narrows it along its length. */
  const pipe = (pts: V3[], rad: number, m: THREE.Material, seg = 28, o: { shape?(u: number): number; open?: 'a' | 'b' } = {}) => {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), g = new THREE.TubeGeometry(curve, seg, rad, 14);
    if (o.shape) {
      const p = g.attributes.position, uv = g.attributes.uv, c = V(0, 0, 0), q = V(0, 0, 0);
      for (let i = 0; i < p.count; i++) { const u = uv.getX(i); curve.getPointAt(Math.min(1, u), c); q.fromBufferAttribute(p, i).sub(c).multiplyScalar(o.shape(u)).add(c); p.setXYZ(i, q.x, q.y, q.z); }
      g.computeVertexNormals();
    }
    const t = mesh(g, m, V(0, 0, 0));
    t.userData.pipe = { a: pts[0].clone(), b: pts[pts.length - 1].clone(), rad, open: o.open } satisfies PipeInfo;
    return curve;
  };
  const tip = (p: V3) => { const o = new THREE.Object3D(); o.position.copy(p); into.add(o); tips.push(o); };
  /** Silicone coupler with its two clamps, slid over a joint. */
  const coupler = (at: V3, dir: V3, rad: number) => {
    const o = mesh(new THREE.CylinderGeometry(rad * 1.16, rad * 1.16, 0.26 * B, 20), dark, at); aim(o, UP, dir);
    for (const s of [-1, 1]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(rad * 1.24, rad * 1.24, 0.035 * B, 20), mats.steel); c.position.y = s * 0.085 * B; o.add(c); }
  };
  const filter = (at: V3, dir: V3) => {
    const model = part('filter', B, { Filter: mats.filter, Rubber: dark });
    if (model) { model.position.copy(at); aim(model, V(0, 0, 1), dir); into.add(model); return; }
    aim(mesh(new THREE.CylinderGeometry(0.34 * B, 0.2 * B, 0.55 * B, 24, 1), mats.filter, at.clone().addScaledVector(dir.clone().normalize(), 0.27 * B)), UP, dir);
  };
  const flange = (at: V3, bank: number, m: THREE.Material, h = 0.36) => bin.add(m, new RoundedBoxGeometry(0.07 * B, h * B, 0.42 * B, 2, 0.03 * B).rotateZ(-bank * DEG), at.x, at.y, at.z);
  const throttle = (at: V3, dir: V3) => {
    const o = mesh(new THREE.CylinderGeometry(0.21 * B, 0.21 * B, 0.24 * B, 28), mats.steel, at); aim(o, UP, dir);
    const m = new THREE.Mesh(new RoundedBoxGeometry(0.16 * B, 0.2 * B, 0.18 * B, 2, 0.03 * B), dark); m.position.x = 0.27 * B; o.add(m);
  };

  // ================= exhaust =================
  /** Header primaries from the ports into a ring round C0, then a tapered merge collector to C1. */
  const header = (cs: CylinderGeom[], es: number, C0: V3, axis: V3, len: number, via: (c: CylinderGeom, end: V3) => V3[]) => {
    const n = cs.length, rp = Math.min(0.12, 0.3 / Math.sqrt(n) * 0.72) * B, ring = n === 1 ? 0 : (rp * 1.02) / Math.sin(Math.PI / n);
    const u = V(0, 0, 1).cross(axis).lengthSq() > 0.3 ? V(0, 0, 1) : L(cs[0].bankDeg, es, 0, 0).normalize(); u.addScaledVector(axis, -u.dot(axis)).normalize();
    const w = axis.clone().cross(u);
    const slots = Array.from({ length: n }, (_, j) => { const a = ((j + 0.5) / n) * Math.PI * 2; return { c: Math.cos(a), s: Math.sin(a) }; }).sort((p, q) => (Math.abs(u.z) > 0.5 ? p.c - q.c : q.c - p.c));
    cs.forEach((c, i) => {
      const z = d.zOf(c.row), end = C0.clone().addScaledVector(u, slots[i].c * ring).addScaledVector(w, slots[i].s * ring);
      flange(L(c.bankDeg, es * faceX, portY, z), c.bankDeg, mats.pipeHot);
      pipe([L(c.bankDeg, es * (faceX - 0.05 * B), portY, z), L(c.bankDeg, es * (faceX + 0.24 * B), portY - 0.03 * B, z), ...via(c, end), end.clone().addScaledVector(axis, -0.3 * B), end.clone().addScaledVector(axis, 0.05 * B)], rp, mats.pipeHot);
    });
    const C1 = C0.clone().addScaledVector(axis, len), wide = (ring + rp) / (0.155 * B);
    pipe([C0.clone(), C0.clone().lerp(C1, 0.5), C1], 0.155 * B, mats.pipeHot, 14, { shape: t => 1 + (wide - 1) * (1 - Math.min(1, t * 1.25)) ** 1.4 });
    const band = mesh(new THREE.TorusGeometry(ring + rp, 0.028 * B, 8, 28), mats.pipeHot, C0); aim(band, V(0, 0, 1), axis);
    return C1;
  };
  /** Collector behind and below the ports, as on a naturally aspirated car: runs rearwards. */
  const rearHeader = (g: SideGroup) => {
    const es = g.sd, axis = L(g.bBar, 0, -0.18, 1).normalize(), C0 = L(g.bBar, es * (faceX + 0.72 * B), deck - 0.72 * B, g.z1 + 0.75 * B);
    return { C1: header(g.cs, es, C0, axis, 0.55 * B, c => [L(c.bankDeg, es * (faceX + 0.6 * B), portY - 0.42 * B, d.zOf(c.row) + 0.22 * B)]), axis };
  };

  interface Turbo { sd: number; T: V3; out: V3 }
  const turbos: Turbo[] = [];
  const downpipe = (T: V3, sx: number) => {
    const p0 = T.clone().add(V(0, 0, 0.22 * B)), end = V(T.x + sx * 0.1 * B, T.y - 1.5 * B, Math.max(T.z + 1.7 * B, zMax + 0.9 * B));
    pipe([p0, p0.clone().add(V(0, 0, 0.3 * B)), p0.clone().add(V(0, -0.75 * B, 0.65 * B)), V(end.x, end.y, end.z - 0.7 * B), end], 0.19 * B, down, 36, { open: 'b' });
    const clamp = mesh(new THREE.TorusGeometry(0.21 * B, 0.035 * B, 10, 28), mats.steel, p0.clone().add(V(0, 0, 0.05 * B))); void clamp;
    tip(end);
  };
  const addTurbo = (sd: number, T: V3) => {
    const { group: tg, wheel } = turboAssembly(B, mats);
    tg.position.copy(T); tg.rotation.y = Math.PI; into.add(tg); wheels.push(wheel);      // turbine to the back, compressor to the front
    downpipe(T, sd);
    filter(T.clone().add(V(0, 0, -0.6 * B)), V(0, 0, -1));
    turbos.push({ sd, T, out: T.clone().add(V(0, 0.34 * B, -0.36 * B)) });
  };

  let crossFrom: V3 | null = null;
  for (const [gi, g] of sideGroups.entries()) {
    const es = g.sd, last = gi === sideGroups.length - 1;
    section(`exhaust${es}`, L(g.bBar, 1.7 * es, 0, 0), riseOf(g));
    const count = Math.min(g.cs.length, !turbo ? 0 : !two ? nTurbo : nTurbo === 1 ? (last ? 1 : 0) : nTurbo / 2);   // never a turbo without a cylinder
    if (e.twoStroke && !turbo) {
      // two-stroke expansion chamber: header, long diffuser, belly, steep baffle cone, thin stinger
      const c = g.cs[0], z = d.zOf(c.row), p0 = L(c.bankDeg, es * (faceX - 0.05 * B), portY - 0.3 * B, z);
      const end = L(c.bankDeg, es * (faceX + 1.5 * B), portY - 0.6 * B, zMax + 4.4 * B);
      pipe([p0, L(c.bankDeg, es * (faceX + 0.5 * B), portY - 0.35 * B, z), L(c.bankDeg, es * (faceX + 1.5 * B), portY - 1.5 * B, z + 0.7 * B), L(c.bankDeg, es * (faceX + 1.6 * B), portY - 1.4 * B, zMax + 1.4 * B), end], 0.2 * B, mats.pipeHot, 90,
        { open: 'b', shape: u => (u < 0.18 ? 1 + u : u < 0.55 ? 1.18 + ((u - 0.18) / 0.37) * 1.75 : u < 0.68 ? 2.93 : u < 0.86 ? 2.93 - ((u - 0.68) / 0.18) * 2.4 : 0.53) });
      flange(L(c.bankDeg, es * faceX, portY - 0.3 * B, z), c.bankDeg, mats.pipeHot); tip(end);
      continue;
    }
    if (g.cs.length === 1 && !turbo) {
      const c = g.cs[0], z = d.zOf(c.row), p0 = L(c.bankDeg, es * (faceX - 0.05 * B), portY, z);
      flange(L(c.bankDeg, es * faceX, portY, z), c.bankDeg, mats.pipeHot);
      if (e.verticalShaft) {
        // mower: a stub into a box silencer bolted to the head
        const m = L(c.bankDeg, es * (faceX + 0.75 * B), portY - 0.1 * B, z);
        pipe([p0, L(c.bankDeg, es * (faceX + 0.25 * B), portY, z), m], 0.13 * B, mats.pipeHot);
        bin.add(mats.pipeHot, new RoundedBoxGeometry(0.72 * B, 0.85 * B, 1.15 * B, 3, 0.12 * B), m.x, m.y, m.z);
        const o = m.clone().add(V(es * 0.3 * B, 0, 0.45 * B)); pipe([o, o.clone().add(V(es * 0.14 * B, 0, 0.1 * B)), o.clone().add(V(es * 0.3 * B, 0, 0.12 * B))], 0.07 * B, mats.pipeHot, 10, { open: 'b' }); tip(o.clone().add(V(es * 0.3 * B, 0, 0.12 * B)));
      } else {
        const end = V(p0.x + es * 1.2 * B, -0.4 * B, zMax + 3 * B);
        pipe([p0, L(c.bankDeg, es * (faceX + 0.4 * B), portY, z), V(p0.x + es * 1.1 * B, p0.y - 1.2 * B, z + 0.5 * B), V(end.x, end.y, zMax + 0.8 * B), end], 0.17 * B, mats.pipeHot, 60, { open: 'b' });
        tip(end);
      }
      continue;
    }
    if (count && !flat) {
      // log or tubular manifold straight into the turbine, one group of neighbouring cylinders per turbo
      const cut = (k: number) => Math.round((k * g.cs.length) / count), axis = L(g.bBar, es, -0.12, 0).normalize();
      for (let k = 0; k < count; k++) {
        const cs = g.cs.slice(cut(k), cut(k + 1)), zt = cs.reduce((a, c) => a + d.zOf(c.row), 0) / cs.length;
        const C0 = L(g.bBar, es * (faceX + 0.92 * B), portY - 0.42 * B, zt);
        const C1 = header(cs, es, C0, axis, 0.42 * B, (c, end) => {
          const off = (d.zOf(c.row) - zt) / d.rowGap; return Math.abs(off) < 0.3 ? [] : [L(c.bankDeg, es * (faceX + 0.42 * B), portY - 0.12 * B + 0.1 * B * (Math.abs(off) - 1), end.z + (d.zOf(c.row) - end.z) * 0.55)];
        });
        addTurbo(es, C1.clone().addScaledVector(axis, 0.3 * B));
      }
      if (crossFrom) crossover(crossFrom, L(g.bBar, es * (faceX + 0.92 * B), portY - 0.42 * B, (g.z0 + g.z1) / 2).addScaledVector(axis, 0.2 * B));
      continue;
    }
    const { C1, axis } = rearHeader(g);
    if (count) {
      // flat engine: collector runs out behind the bank and turns into the turbine
      for (let k = 0; k < count; k++) {
        const sx = Math.sign(C1.x) || 1, T = C1.clone().add(V(sx * (0.95 + 1.3 * k) * B, 0, 0.62 * B)), inlet = T.clone().add(V(-sx * 0.3 * B, 0, 0));
        pipe([C1.clone(), C1.clone().addScaledVector(axis, 0.3 * B), inlet.clone().add(V(-sx * 0.22 * B, 0, 0)), inlet], 0.155 * B, mats.pipeHot);
        addTurbo(es, T);
      }
      if (crossFrom) crossover(crossFrom, C1.clone().addScaledVector(axis, 0.12 * B));
    } else if (turbo) crossFrom = C1;
    else {
      const end = C1.clone().add(V(0, -0.55 * B, 2 * B));
      pipe([C1.clone(), C1.clone().addScaledVector(axis, 0.4 * B), V(end.x, end.y, end.z - 0.8 * B), end], 0.17 * B, down, 30, { open: 'b' }); tip(end);
    }
  }
  /** Single turbo on two banks: the far bank's gas passes behind the engine to the turbo side's collector. */
  function crossover(a: V3, b: V3) {
    section('crossover', V(0, 0, 1.7), riseMid());
    const y = Math.min(-cc - d.panH - 0.35 * B, a.y - 0.3 * B), z = Math.max(a.z, zMax + d.flyZ + 0.6 * B);
    pipe([a, a.clone().add(V(0, 0, 0.3 * B)), V(a.x * 0.6, y, z + 0.3 * B), V(b.x * 0.6, y, z + 0.3 * B), V(b.x, Math.min(b.y, y + 0.4 * B), (b.z + z) / 2), b], 0.15 * B, mats.pipeHot, 80);
  }

  // ================= intake =================
  const chargeCoolers: V3[][] = [];                                                          // coolant's way through each water-to-air cooler
  const addBelt = (b: ReturnType<typeof beltAround>) => { into.add(b.mesh); belts.push(b); };
  const kind = look.intake ?? 'plenum', bodies: { sd: number; p: V3 }[] = [];                 // charge pipes end on these throttle bodies
  const FWD = V(0, 0, -1);
  const plenumMat = look.carbon ? dress(ext('#6a6d70', 0.42, 0.4, 0.35), 'carbon', 1.2) : mats.pipeCold;
  const runnerR = 0.115 * B;
  const port = (c: CylinderGeom) => { const is = c.bankDeg < 0 ? 1 : -1, z = d.zOf(c.row); flange(L(c.bankDeg, is * faceX, portY, z), c.bankDeg, mats.pipeCold, 0.34); return [L(c.bankDeg, is * (faceX - 0.05 * B), portY, z), L(c.bankDeg, is * (faceX + 0.24 * B), portY + 0.08 * B, z)]; };
  /** An open trumpet: throttle body, then a bell mouth. */
  const trumpet = (at: V3, dir: V3, h: number) => {
    const t = mesh(new THREE.CylinderGeometry(0.19 * B, 0.17 * B, 0.2 * B, 24), mats.steel, at); aim(t, UP, dir);
    const prof = Array.from({ length: 17 }, (_, i) => { const u = i / 16; return new THREE.Vector2((0.165 + 0.13 * u ** 5) * B, u * h); }); prof.push(new THREE.Vector2(0.315 * B, h - 0.03 * B));
    const lathe = mesh(new THREE.LatheGeometry(prof, 32), bell, at.clone().addScaledVector(dir, 0.08 * B)); aim(lathe, UP, dir);
  };
  const bell = mats.pipeCharge.clone(); bell.side = THREE.DoubleSide; own.push(bell);

  if (blower) {
    // supercharger in the valley (or beside an inline head), feeding every port from the case underneath it
    section('intake', two ? V(0, 2.2, 0) : L(sideGroups[0].bBar, -1.9 * sideGroups[0].sd, 0.4, 0), riseMid());
    const g0 = sideGroups[0], x = two ? 0 : L(g0.bBar, -g0.sd * (faceX + 1.05 * B), 0, 0).x;
    const y = Math.max(...d.cyls.map(c => L(c.bankDeg, (c.bankDeg < 0 ? 1 : -1) * faceX, portY, 0).y)) + (two ? 0.75 : 0.55) * B + (flat ? 0.6 * B : 0);
    const zc = (zMin + zMax) / 2, len = Math.max((zMax - zMin) * 0.82, 1.6 * B), W = 1.5 * B, H = 0.86 * B, twin = ind.kind === 'twin-screw-sc';
    const caseMat = dress(ext(twin ? '#1d1d1e' : '#b4b5b1', 0.24, 0.55, twin ? 0.3 : 0.75), twin ? 'wrinkle' : 'sand', 1.5);
    bin.add(caseMat, new RoundedBoxGeometry(W, H, len, 4, 0.2 * B), x, y, zc);
    const ribs = Math.round(len / (0.2 * B));
    for (let i = 0; i < ribs; i++) bin.add(caseMat, new RoundedBoxGeometry(W * 0.92, 0.09 * B, 0.07 * B, 1, 0.02 * B), x, y + H / 2 + 0.02 * B, zc - len / 2 + ((i + 0.5) * len) / ribs);
    // charge cooler and lower manifold: the runners start here
    const low = V(x, y - H / 2 - 0.17 * B, zc); mesh(new RoundedBoxGeometry(W * 0.86, 0.36 * B, len * 1.02, 3, 0.06 * B), mats.pipeCold, low);
    for (const c of d.cyls) { const p = port(c), sx = two ? Math.sign(c.bankDeg) || 1 : -Math.sign(x) || 1; pipe([...p, V(low.x + sx * W * 0.4, low.y, Math.max(zc - len * 0.46, Math.min(zc + len * 0.46, p[0].z)))], runnerR, mats.pipeCold, 18); }
    // meshing rotors: 3-lobe male and 5-lobe female screws, or a pair of straight-cut 3-lobe Roots rotors
    const rot = (lobes: number, rad: number, twist: number, phase: number) => {
      const s = new THREE.Shape(), n = lobes * 24;
      for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, q = rad * (0.74 + 0.25 * Math.cos(lobes * a)); if (i) s.lineTo(q * Math.cos(a + phase), q * Math.sin(a + phase)); else s.moveTo(q * Math.cos(phase), q * Math.sin(phase)); }
      const g = new THREE.ExtrudeGeometry(s, { depth: len * 0.9, steps: 48, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -len * 0.45), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const a = (twist * p.getZ(i)) / len, px = p.getX(i), py = p.getY(i); p.setXY(i, px * Math.cos(a) - py * Math.sin(a), px * Math.sin(a) + py * Math.cos(a)); }
      g.computeVertexNormals(); return g;
    };
    const ratio = twin ? 2.36 : 2.2, [Na, Nb] = twin ? [3, 5] : [3, 3], Ra = 0.36 * B, Rb = twin ? 0.36 * B : 0.36 * B, tw = twin ? 5.2 : 1.05;
    const ra = mesh(rot(Na, Ra, tw, 0), mats.steel, V(x - 0.34 * B * 0.8, y, zc)), rb = mesh(rot(Nb, Rb, (-tw * Na) / Nb, Math.PI + Math.PI / Nb), core, V(x + 0.34 * B * 0.8, y, zc));
    driven.push({ obj: ra, ratio }, { obj: rb, ratio: (-ratio * Na) / Nb });
    // drive snout and pulley at the front, with its own belt off the crank
    const pr = d.pulleyR / ratio, pz = d.pulleyZ - 0.26 * B, sn0 = zc - len / 2;
    bin.add(caseMat, new THREE.CylinderGeometry(0.2 * B, 0.26 * B, sn0 - pz, 24).rotateX(-Math.PI / 2), x, y, (sn0 + pz) / 2);
    section('drive', V(0, 0, -2.2), V(0, 0, -1.6 * B));
    const pul = mesh(new THREE.CylinderGeometry(pr, pr, 0.2 * B, 32).rotateX(Math.PI / 2), mats.steel, V(x, y, pz)); driven.push({ obj: pul, ratio });
    const crankP = mesh(new THREE.CylinderGeometry(d.pulleyR, d.pulleyR, 0.2 * B, 40).rotateX(Math.PI / 2), dark, V(0, 0, pz)); driven.push({ obj: crankP, ratio: 1 });
    addBelt(beltAround([{ x: 0, y: 0, r: d.pulleyR }, { x, y, r: pr }], pz, 0.17 * B, 0.02 * B));
    section('intake', V(0, 0, 0), V(0, 0, 0));
    // inlet at the back: throttle body and filter
    const back = V(x, y, zc + len / 2 + 0.12 * B); throttle(back, V(0, 0, 1)); pipe([back, back.clone().add(V(0, 0, 0.5 * B))], 0.2 * B, dark, 8); filter(back.clone().add(V(0, 0, 0.48 * B)), V(0, 0, 1));
  } else if (two && !flat && kind === 'plenum' && !turbo && !centrifugal && e.cylinders > 2 && e.cylinders < 12) {
    section('intake', V(0, 2.2, 0), riseMid());
    // one manifold lying in the valley with a single throttle body at the front; the V12 keeps a plenum on each bank
    const top = Math.max(...d.cyls.map(c => port(c)[1].y)), P = V(0, top + 0.62 * B, (zMin + zMax) / 2), len = (zMax - zMin) * 0.86, W = 1.35 * B;
    mesh(new RoundedBoxGeometry(W, 0.66 * B, len, 5, 0.26 * B), plenumMat, P);
    for (let i = 0; i < 4; i++) mesh(new RoundedBoxGeometry(0.08 * B, 0.08 * B, len * 0.84, 2, 0.035 * B), plenumMat, P.clone().add(V((i - 1.5) * 0.24 * B, 0.33 * B, 0)));
    for (const c of d.cyls) { const [a, b] = [L(c.bankDeg, -Math.sign(c.bankDeg) * (faceX - 0.05 * B), portY, d.zOf(c.row)), L(c.bankDeg, -Math.sign(c.bankDeg) * (faceX + 0.24 * B), portY + 0.08 * B, d.zOf(c.row))], s = Math.sign(a.x); pipe([a, b, V(s * 0.42 * W, P.y - 0.1 * B, Math.max(P.z - len * 0.46, Math.min(P.z + len * 0.46, a.z)))], runnerR * 1.15, mats.pipeCold, 18); }
    const body = P.clone().setZ(P.z - len / 2 - 0.1 * B); throttle(body, FWD); pipe([body, body.clone().add(V(0, 0, -0.45 * B))], 0.2 * B, dark, 8); filter(body.clone().add(V(0, 0, -0.42 * B)), FWD);
  } else for (const g of sideGroups) {
    const is = -g.sd, z0 = g.z0, z1 = g.z1, zc = (z0 + z1) / 2;
    section(`intake${g.sd}`, two ? V(0, 2.2, 0) : L(g.bBar, 1.9 * is, 0.4, 0), riseOf(g));
    if ((kind === 'itb' || kind === 'itb-box') && !turbo && !centrifugal) {
      const dir = UP.clone().addScaledVector(L(g.bBar, 0, 1, 0), 0.45).normalize(), h = (kind === 'itb' ? 0.95 : 0.5) * B, tops: V3[] = [];
      for (const c of g.cs) {
        const p = port(c), base = p[1].clone().addScaledVector(L(c.bankDeg, is, 0, 0), 0.1 * B).addScaledVector(dir, 0.42 * B);
        pipe([p[0], p[1], base.clone().addScaledVector(dir, -0.14 * B), base], 0.15 * B, mats.pipeCold, 16);
        trumpet(base, dir, h); tops.push(base.clone().addScaledVector(dir, h));
      }
      if (kind === 'itb-box') {
        const mid = tops.reduce((a, t) => a.add(t), V(0, 0, 0)).divideScalar(tops.length), len = z1 - z0 + 1.15 * B, H = 0.95 * B;
        const boxM = look.carbon ? plenumMat : ext(look.plenum, 0.3, 0.45, 0.3), at = mid.clone().addScaledVector(dir, 0.08 * B).setZ(zc);
        aim(mesh(new RoundedBoxGeometry(1.0 * B, H, len, 5, 0.2 * B), boxM, at), UP, dir);
        const f = at.clone().setZ(zc - len / 2 + 0.05 * B); pipe([f, f.clone().add(V(0, 0, -0.45 * B))], 0.24 * B, dark, 8); filter(f.clone().add(V(0, 0, -0.42 * B)), FWD);
      }
      continue;
    }
    // plenum along the bank; the 'cac' version is a box with the water-to-air charge cooler inside
    const cac = kind === 'cac' && turbo, P = (z: number) => (cac ? L(g.bBar, is * (faceX + 0.5 * B), deck + headH + 0.18 * B, z) : L(g.bBar, is * Math.max(1.3 * B, faceX + 0.6 * B), deck + 0.6 * B, z));
    const len = z1 - z0 + (cac ? 0.95 : 0.74) * B;
    if (cac) {
      const o = mesh(new RoundedBoxGeometry(0.98 * B, 0.98 * B, len, 4, 0.12 * B), plenumMat, P(zc)); o.rotation.z = -g.bBar * DEG;
      const F = new THREE.Matrix4().makeRotationZ(-g.bBar * DEG), top = V(is * (faceX + 0.5 * B), deck + headH + 0.18 * B, 0);
      // cooler core seen through its lid, and the two coolant unions
      for (let i = 0; i < 14; i++) bin.add(core, new THREE.BoxGeometry(0.84 * B, 0.05 * B, 0.03 * B), top.x, top.y + 0.5 * B, zc - len * 0.42 + (i * len * 0.84) / 13, F);
      for (const s of [-0.25, 0.25]) bin.add(core, new THREE.CylinderGeometry(0.07 * B, 0.07 * B, 0.3 * B, 16).rotateX(Math.PI / 2), top.x + s * B, top.y + 0.2 * B, zc + len / 2 + 0.08 * B, F);
      const [q0, q1] = [-0.25, 0.25].map(s => [0.23 * B + len / 2, -0.4 * len].map(z => L(g.bBar, top.x + s * B, top.y + 0.2 * B, zc + z)));
      chargeCoolers.push([q0[0], q0[1], q1[1], q1[0]]);
    } else {
      mesh(new THREE.CapsuleGeometry(0.29 * B, len - 0.3 * B, 8, 28).rotateX(Math.PI / 2), plenumMat, P(zc));
    }
    for (const c of g.cs) { const p = port(c), q = P(p[0].z); if (cac) q.add(L(g.bBar, 0, -0.4 * B, 0).setZ(0)); pipe([...p, q], runnerR, mats.pipeCold, 18); }
    const body = P(zc - len / 2 - (cac ? 0.08 : 0.14) * B); throttle(body, FWD); bodies.push({ sd: g.sd, p: body.add(V(0, 0, -0.1 * B)) });
    if (!turbo && !centrifugal) { pipe([body, body.clone().add(V(0, 0, -0.4 * B))], 0.19 * B, dark, 8); filter(body.clone().add(V(0, 0, -0.38 * B)), FWD); }
  }

  // ================= charge air =================
  const charge = (sd: number) => section(`charge${sd}`, V(two ? 0.9 * sd : 0, 0, -2.2), riseOf(sideGroups.find(g => g.sd === sd) ?? sideGroups[0]));
  /** Charge pipe ending on a throttle body, with couplers and the blow-off valve just before it. */
  const chargeTo = (pts: V3[], body: V3, sd: number) => {
    charge(sd);
    const c = pipe([...pts, body.clone().add(V(0, 0, -0.5 * B)), body.clone()], 0.135 * B, mats.pipeCharge, 64);
    coupler(body.clone().add(V(0, 0, -0.1 * B)), FWD, 0.135 * B); coupler(c.getPointAt(0.02), c.getTangentAt(0.02), 0.135 * B);
    if (!e.diesel) {
      const at = c.getPointAt(0.8), t = c.getTangentAt(0.8), up = UP.clone().addScaledVector(t, -UP.dot(t)); if (up.lengthSq() < 0.05) up.set(0, 0, -1); up.normalize();
      const v = mesh(new THREE.CylinderGeometry(0.075 * B, 0.09 * B, 0.3 * B, 16), mats.pipeCharge, at.clone().addScaledVector(up, 0.17 * B)); aim(v, UP, up);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15 * B, 0.15 * B, 0.17 * B, 24), dark); cap.position.y = 0.2 * B; v.add(cap);
      const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.075 * B, 0.055 * B, 0.2 * B, 14).rotateZ(-Math.PI / 2), mats.pipeCharge); horn.position.set(0.14 * B, 0.05 * B, 0); v.add(horn);
    }
    return c;
  };
  const wide = flat ? deck + headH + coverH + 0.35 * B : 0;
  if (centrifugal) {
    section('drive', V(0, 0, -2.2), V(0, 0, -1.6 * B));
    // belt-driven compressor off the front of the block, on the side away from the alternator
    const at = V(cc + 0.95 * B, 0.55 * B, d.pulleyZ - 0.5 * B), snail = ext('#c3c4c1', 0.5, 0.3, 0.85);
    bin.add(snail, new THREE.TorusGeometry(0.4 * B, 0.17 * B, 16, 36), at.x, at.y, at.z); bin.add(snail, new THREE.CylinderGeometry(0.4 * B, 0.4 * B, 0.16 * B, 32).rotateX(Math.PI / 2), at.x, at.y, at.z);
    bin.add(snail, new THREE.CylinderGeometry(0.24 * B, 0.2 * B, 0.34 * B, 24).rotateX(-Math.PI / 2), at.x, at.y, at.z - 0.2 * B);
    const wheel = mesh(new THREE.ConeGeometry(0.22 * B, 0.2 * B, 9).rotateX(-Math.PI / 2), mats.steel, at.clone().add(V(0, 0, -0.3 * B))); driven.push({ obj: wheel, ratio: 12 });
    const pz = d.pulleyZ - 0.22 * B, pr = 0.24 * B, pul = mesh(new THREE.CylinderGeometry(pr, pr, 0.16 * B, 32).rotateX(Math.PI / 2), mats.steel, V(at.x, at.y, pz)); driven.push({ obj: pul, ratio: d.pulleyR / pr });
    const crankP = mesh(new THREE.CylinderGeometry(d.pulleyR, d.pulleyR, 0.16 * B, 40).rotateX(Math.PI / 2), dark, V(0, 0, pz)); driven.push({ obj: crankP, ratio: 1 });
    addBelt(beltAround([{ x: 0, y: 0, r: d.pulleyR }, { x: at.x, y: at.y, r: pr }], pz, 0.13 * B, 0.02 * B));
    filter(at.clone().add(V(0, 0, -0.3 * B)), FWD);
    const o = at.clone().add(V(0.4 * B, 0, 0));
    for (const b of bodies) chargeTo([o, o.clone().add(V(0.02 * B, 0.7 * B, 0)), V((o.x + b.p.x) / 2, Math.max(o.y + 0.9 * B, b.p.y + 0.1 * B), Math.min(b.p.z, o.z) - 0.6 * B)], b.p, b.sd);
  } else if (turbo) {
    const near = (sd: number) => bodies.find(b => b.sd === sd) ?? bodies[0];
    if (look.tmic) {
      // Subaru: air-to-air cooler lying on top of the engine under the bonnet scoop
      section('cooler', V(0, 3, 0), riseMid());
      const y = Math.max(...bodies.map(b => b.p.y)) + 0.7 * B, zc = (zMin + zMax) / 2, len = (zMax - zMin) * 0.7;
      mesh(new RoundedBoxGeometry(2.1 * B, 0.36 * B, len, 3, 0.03 * B), core, V(0, y, zc));
      for (let i = 0; i < 12; i++) bin.add(dark, new THREE.BoxGeometry(2 * B, 0.03 * B, 0.03 * B), 0, y + 0.18 * B, zc - len / 2 + ((i + 0.5) * len) / 12);
      for (const s of [-1, 1]) bin.add(mats.pipeCharge, new RoundedBoxGeometry(0.34 * B, 0.44 * B, len, 3, 0.12 * B), s * 1.15 * B, y, zc);
      const sx = turbos[0].sd; // tank nearest the turbo is the hot side
      for (const t of turbos) { charge(t.sd); const a = V(Math.sign(t.T.x) * 1.15 * B, y, zc + len / 2 - 0.05 * B); pipe([t.out, t.out.clone().add(V(0, 0.4 * B, 0)), V(t.out.x, y - 0.3 * B, t.out.z + 0.1 * B), a.clone().add(V(0, 0, 0.5 * B)), a], 0.135 * B, mats.pipeCharge, 48); coupler(t.out.clone().add(V(0, 0.08 * B, 0)), UP, 0.135 * B); }
      void sx;
      for (const b of bodies) { const o = V((Math.sign(b.p.x) || 1) * 1.15 * B, y, zc - len / 2 + 0.05 * B); chargeTo([o, o.clone().add(V(0, 0, -0.35 * B))], b.p, b.sd); }
    } else if (kind === 'cac') {
      // water-to-air: straight from the compressors to the cooler's throttle body; a second turbo joins the first one's pipe
      for (const b of bodies) {
        const mine = turbos.filter(t => near(t.sd) === b).sort((p, q) => p.T.z - q.T.z); let main: THREE.CatmullRomCurve3 | null = null;
        mine.forEach((t, k) => {
          const hi = b.p.y + 0.15 * B, x = t.out.x;
          if (!k) main = chargeTo([t.out, t.out.clone().add(V(0, 0.3 * B, 0)), V(x, t.out.y + 0.75 * B, Math.min(t.out.z, zMin) - 0.2 * B), V((x + b.p.x) / 2, hi, Math.min(b.p.z, zMin) - 0.75 * B)], b.p, b.sd);
          else { const j = main!.getPointAt(0.3); pipe([t.out, t.out.clone().add(V(0, 0.45 * B, 0)), V(x, t.out.y + 0.85 * B, t.out.z - 0.5 * B), j.clone().add(V(0, 0.1 * B, 0.5 * B)), j], 0.135 * B, mats.pipeCharge, 48); }
          coupler(t.out.clone().add(V(0, 0.08 * B, 0)), UP, 0.135 * B);
        });
      }
    } else {
      // front-mount air-to-air intercooler(s)
      const z = d.pulleyZ - 1.15 * B, split = two && turbos.some(t => t.sd < 0) && turbos.some(t => t.sd > 0), H = 1.15 * B, y = -0.25 * B, xs = split ? [-1, 1] : [Math.sign(turbos[0].T.x) || 1];
      for (const s of xs) {
        section(`cooler${split ? s : ''}`, V(split ? 0.9 * s : 0, 0, -2.2), split ? riseOf(sideGroups.find(g => g.sd === s)!) : riseMid());
        const cx = split ? s * 1.3 * B : 0, W = split ? 1.65 * B : 3 * B;
        bin.add(core, new THREE.BoxGeometry(W, H, 0.26 * B), cx, y, z);
        for (let i = 0; i < 10; i++) bin.add(mats.pipeCharge, new THREE.BoxGeometry(W * 1.01, 0.03 * B, 0.32 * B), cx, y - H / 2 + ((i + 0.5) * H) / 10, z);
        for (const q of [-1, 1]) bin.add(mats.pipeCharge, new RoundedBoxGeometry(0.34 * B, H * 1.04, 0.38 * B, 4, 0.15 * B), cx + q * (W / 2 + 0.12 * B), y, z);
        const hot = V(cx + s * (W / 2 + 0.12 * B), 0, z), cold = V(cx - s * (W / 2 + 0.12 * B), 0, z);
        turbos.filter(t => !split || t.sd === s).forEach((t, k, all) => {
          charge(t.sd);
          const end = hot.clone().setY(y + ((k + 0.5) / all.length - 0.5) * 0.7 * H), ox = Math.sign(t.T.x) * Math.max(Math.abs(t.T.x) + (0.62 + 0.3 * k) * B, wide);
          pipe([t.out, t.out.clone().add(V(0, 0.32 * B, 0)), V(ox, t.out.y + 0.25 * B, t.out.z - 0.55 * B), V(ox, (t.out.y + end.y) / 2, Math.min(t.out.z - 1.2 * B, zMin - 0.1 * B)), end.clone().add(V(s * 0.45 * B, 0, 0.1 * B)), end], 0.135 * B, mats.pipeCharge, 64);
          coupler(t.out.clone().add(V(0, 0.08 * B, 0)), UP, 0.135 * B); coupler(end.clone().add(V(s * 0.22 * B, 0, 0.03 * B)), V(1, 0, 0), 0.135 * B);
        });
        bodies.filter(b => !split || b.sd === s).forEach((b, k, all) => {
          const o = cold.clone().setY(y + H * 0.3 - (all.length > 1 ? k * 0.4 * B : 0)), sx = Math.sign(cold.x - cx) || 1;
          chargeTo([o, split ? o.clone().add(V(0, 0.55 * B, -0.12 * B)) : o.clone().add(V(sx * 0.45 * B, 0.1 * B, 0)), V(split ? o.x : Math.sign(o.x) * Math.max(Math.abs(o.x) * 0.95, Math.abs(b.p.x)), (o.y + b.p.y) / 2 + 0.2 * B, z - (split ? 0.1 : 0) * B)], b.p, b.sd);
        });
      }
    }
  }
  for (const s of sections.values()) s.bin.flush(s.group);
  return { wheels, tips, driven, belts, hot: [down], chargeCoolers };
}
