import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CylinderGeom, EnginePreset, SimState } from '../types/engine';
import { DEG, cyclePhase } from '../sim/kinematics';
import { BUCKET_R, COILS, camDirection, coilHeights, exLobe, headDims, kinematics, liftAt, lobeOutline, stockSet, toBore, type CamSet, type Kin, type Lobe, type Side } from '../sim/valvetrain';
import type { Materials } from './materials';
import { armShape, paint, slab } from './shapes';

/** Colours of the small hardware (vertex colours on one shared metal material). */
const SEAT = 0x8a8f94, BRONZE = 0xb5803a, STEEL = 0xb9bcc0, TI = 0x9aa3b5, KEEPER = 0xe0c37a, ARM = 0x85898d, DARK = 0x3c3f43;

export interface CylFrame { geom: CylinderGeom; /** always-visible bore frame */ frame: THREE.Object3D; /** cams-and-springs frame */ vFrame: THREE.Object3D; es: number }
export interface CamLine { x: number; y: number; side: Side | 'both' }   // cam centre in the bore frame, x already mirrored

interface Unit {
  cyl: number; side: Side; kin: Kin;
  valve: THREE.Object3D[]; retainer: THREE.Object3D[]; spring: THREE.Mesh[]; bucket?: THREE.Object3D; bridge?: THREE.Object3D;
  arm?: THREE.Object3D; pushrod?: THREE.Object3D; lifter?: THREE.Object3D;
  lobe: THREE.Mesh; lobeKey: string; dir: number;
  /** VTEC centre rocker: always follows the high-lift lobe, the pins lock the outer two to it. */
  vtec?: boolean; pins?: THREE.Object3D[];
}

/** Helix whose height follows a pitch table; sampled by raw parameter so both spring states share vertices one to one. */
class Coil extends THREE.Curve<THREE.Vector3> {
  constructor(private R: number, private y: number[]) { super(); }
  getPoint(t: number, o = new THREE.Vector3()) {
    const N = this.y.length - 1, a = t * COILS * Math.PI * 2, f = t * N, i = Math.min(N - 1, Math.floor(f));
    return o.set(Math.cos(a) * this.R, this.y[i] + (this.y[i + 1] - this.y[i]) * (f - i), Math.sin(a) * this.R);
  }
  getPointAt(t: number, o?: THREE.Vector3) { return this.getPoint(t, o); }
  getTangentAt(t: number, o?: THREE.Vector3) { return this.getTangent(t, o); }
}

/** Progressive valve spring, two states: installed (base) and fully compressed (morph target). Blending them keeps every coil gap open. */
function springGeometry(R: number, wire: number, len: number, travel: number) {
  const tube = (L: number) => {
    const curve = new Coil(R, coilHeights(L, wire * 2));
    return new THREE.TubeGeometry(curve, 110, wire, 6);
  };
  const g = tube(len), c = tube(len - travel);
  g.morphAttributes.position = [c.attributes.position as THREE.BufferAttribute];
  return g;
}

const lathe = (pts: [number, number][], seg = 28, from = 0, arc = Math.PI * 2) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg, from, arc);

export function buildValvetrain(e: EnginePreset, cyls: CylFrame[], mats: Materials, hw: THREE.Material, segLen: number) {
  const d = headDims(e), { B } = d, type = e.valvetrainType!, camDir = camDirection(e);
  const ohv = type === 'ohv-pushrod', bucket = type === 'dohc-bucket', vtec = !!e.cam!.vtec;
  const bridged = ohv && e.valvesPerCyl === 4;
  const finger = type === 'dohc-finger-follower' || type === 'dohc-vtec-exhaust';
  const travel = 1.25 * Math.max(e.cam!.inLift, e.cam!.exLift, e.cam!.vtec?.lift ?? 0);
  const Lvalve = d.Lv - (bridged ? 0.08 * B : 0), retQ = Lvalve - 0.07 * B, springLen = retQ - d.springSeat - 0.012 * B;
  const springGeo = springGeometry(d.springR, d.wire, springLen, travel);
  const stemR = 0.026 * B, lobeW = bucket ? 0.15 * B : finger ? 0.055 * B : 0.08 * B;
  const merge = (gs: THREE.BufferGeometry[]) => { const g = mergeGeometries(gs)!; gs.forEach(x => x.dispose()); return g; };

  // ---- shared geometry, one set per side ----
  const retainerGeo = merge([
    // titanium retainer: dished washer that locates the spring, with the tapered bore the keepers wedge into
    paint(lathe([[stemR * 1.7, 0.03 * B], [d.springR * 0.72, 0.022 * B], [d.springR * 1.12, 0.012 * B], [d.springR * 1.12, 0], [d.springR * 0.8, 0], [d.springR * 0.72, -0.02 * B], [stemR * 1.5, -0.02 * B]]), TI),
    ...[0, Math.PI].map(a => paint(lathe([[stemR, -0.022 * B], [stemR * 1.45, -0.022 * B], [stemR * 1.75, 0.04 * B], [stemR, 0.04 * B]], 12, a + 0.12, Math.PI - 0.24), KEEPER)),
  ]);
  const sideGeo = (side: Side) => {
    const vR = (side === 'in' ? e.cam!.valveIn : e.cam!.valveEx) / 2, m = 0.016 * B;
    const valve = lathe([[0, 0], [vR, 0], [vR, m], [vR * 0.86, m + 0.03 * B], [vR * 0.5, 0.075 * B], [stemR * 1.6, 0.13 * B], [stemR, 0.2 * B], [stemR, Lvalve - 0.012 * B], [stemR * 0.8, Lvalve], [0, Lvalve]], 36);
    const fixed = [
      // hardened seat insert with its 45° face, bronze guide, spring seat washer
      paint(lathe([[vR * 0.84, m + 0.035 * B], [vR * 1.0, m], [vR * 1.1, m], [vR * 1.1, m + 0.06 * B], [vR * 0.84, m + 0.06 * B], [vR * 0.84, m + 0.035 * B]], 36), SEAT),
      paint(new THREE.CylinderGeometry(stemR * 1.75, stemR * 1.75, d.springSeat * 0.72, 18).translate(0, d.springSeat * 0.72, 0), BRONZE),
      paint(lathe([[stemR * 1.8, 0], [d.springR * 1.25, 0], [d.springR * 1.25, 0.012 * B], [stemR * 1.8, 0.012 * B]]), STEEL),
    ];
    fixed[2].translate(0, d.springSeat - 0.012 * B, 0);
    return { valve, fixed: merge(fixed) };
  };
  const geo = { in: sideGeo('in'), ex: sideGeo('ex') };
  // inverted bucket tappet, sectioned so the spring and retainer stay visible
  const bR = BUCKET_R * B;
  const bucketGeo = bucket ? paint(lathe([[0, 0.035 * B], [bR * 0.97, 0.035 * B], [bR, 0.028 * B], [bR, -0.2 * B], [bR * 0.9, -0.2 * B], [bR * 0.9, 0], [0, 0]], 40, Math.PI * 0.25, Math.PI * 1.5), STEEL) : null;

  /** Rocker or finger in its arm frame: pivot at the origin, valve pad along +x. */
  const armGeo = (k: Kin, width: number) => {
    const [rx, ry] = k.roller, gs: THREE.BufferGeometry[] = [];
    const drum = (x: number, y: number, r: number, w: number, c: number) => paint(new THREE.CylinderGeometry(r, r, w, 28).rotateX(Math.PI / 2).translate(x, y, 0), c);
    if (finger) {
      // two stamped cheeks with the roller running between them, so the lobe never meets the arm
      const cheek = armShape([[0, 0, 0.045 * B], [rx, ry - 0.02 * B, 0.045 * B], [k.pad, 0, k.padR * 0.95]]);
      for (const z of [-1, 1]) gs.push(paint(slab(cheek, 0.014 * B).translate(0, 0, z * width / 2), ARM));
      gs.push(drum(rx, ry, k.rr, 0.06 * B, STEEL), drum(rx, ry, 0.022 * B, width * 1.12, DARK), drum(k.pad, 0, k.padR, width, ARM), paint(new THREE.SphereGeometry(0.045 * B, 18, 12), ARM));
    } else {
      gs.push(paint(slab(armShape([[0, 0, 0.065 * B], [k.pad, 0, k.padR], [rx, ry, ohv ? 0.035 * B : k.rr]]), width), ARM), drum(0, 0, 0.035 * B, width * 1.5, STEEL));
    }
    return merge(gs);
  };

  // ---- lobes: one outline per side, follower mirror and rotation sense; reground when the lab changes the profile ----
  const kinOf = new Map<string, Kin>(), lobeGeo = new Map<string, THREE.BufferGeometry>();
  const lobeFor = (key: string, set: CamSet): Lobe => key.startsWith('in') ? set.in : key.startsWith('hi') ? set.exHi! : set.ex;
  const grind = (key: string, set: CamSet) => {
    const s = new THREE.Shape(lobeOutline(kinOf.get(key)!, lobeFor(key, set), key.endsWith('+') ? 1 : -1).map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: lobeW, bevelEnabled: false }); g.translate(0, 0, -lobeW / 2);
    return g;
  };
  let set = stockSet(e);

  const units: Unit[] = [], shafts: { o: THREE.Object3D; cyl: number }[] = [];
  const lines: CamLine[][] = [];
  for (const [ci, c] of cyls.entries()) {
    const line: CamLine[] = []; lines.push(line);
    for (const side of ['in', 'ex'] as const) {
      const outward = side === 'in' ? -c.es : c.es;
      const m = ohv ? -c.es : outward;                           // OHV: +x is the pushrod (valley) side for both valves
      // cam-in-block: valley centre on a V, alongside the bores on an inline
      const b = Math.abs(c.geom.bankDeg) * DEG, r = e.strokeMm / 2;
      const clear = 0.54 * B + 0.17 * B + 0.16 * B;
      const yC = b > 0.1 ? Math.max(r + 0.6 * e.rodMm, clear / Math.sin(b)) : r + 0.35 * e.rodMm;
      const cam: [number, number] = b > 0.1 ? [yC * Math.sin(b), yC * Math.cos(b)] : [clear, yC];
      const k = kinematics(e, side, ohv ? { cam, x: 0 } : undefined);
      const dir = m * camDir, sign = dir > 0 ? '+' : '-';
      const mirror = (parent: THREE.Object3D) => { const g = new THREE.Group(); g.scale.x = m; parent.add(g); return g; };
      const inValve = (parent: THREE.Object3D, x: number, z: number) => { const g = new THREE.Group(); g.position.set(x, k.seat[1], z); g.rotation.z = -k.beta; parent.add(g); return g; };
      const still = mirror(c.frame), moving = mirror(c.vFrame);
      const small = (g: THREE.BufferGeometry, mat: THREE.Material) => { const o = new THREE.Mesh(g, mat); o.userData.small = true; return o; };

      // where this side's valves stand
      const spots: [number, number][] = bridged ? [-1, 1].map(s => [s * 0.2 * B, (side === 'in' ? -1 : 1) * 0.215 * B])
        : ohv ? [[k.seat[0], side === 'in' ? -0.215 * B : 0.265 * B]]
        : e.valvesPerCyl === 4 ? [-1, 1].map(s => [k.seat[0], s * 0.212 * B])
        : [[k.seat[0], (side === 'in' ? -1 : 1) * 0.05 * B]];
      const mkValve = (x: number, z: number, u: Unit) => {
        const vis = inValve(still, x, z), hid = inValve(moving, x, z);
        const v = new THREE.Mesh(geo[side].valve, side === 'in' ? mats.intakeValve : mats.exhaustValve); vis.add(v); u.valve.push(v);
        const ret = small(retainerGeo, hw), sp = new THREE.Mesh(springGeo, mats.spring); sp.position.y = d.springSeat; sp.userData.small = true;
        hid.add(small(geo[side].fixed, hw), ret, sp); u.retainer.push(ret); u.spring.push(sp);
        return hid;
      };
      const mkLobe = (parent: THREE.Object3D, key: string, x: number, y: number, z: number) => {
        if (!kinOf.has(key)) { kinOf.set(key, k); lobeGeo.set(key, grind(key, set)); }
        const o = new THREE.Mesh(lobeGeo.get(key)!, mats.cam); o.position.set(x, y, z); o.userData.small = true; parent.add(o); return o;
      };
      const blank = (): Unit => ({ cyl: ci, side, kin: k, valve: [], retainer: [], spring: [], lobe: null!, lobeKey: `${side}${sign}`, dir });

      if (ohv) {
        const u = blank(), z = spots[0][1];
        for (const [x, zz] of spots) mkValve(x, zz, u);
        const vf = inValve(moving, k.seat[0], z);
        u.arm = small(armGeo(k, 0.09 * B), hw); u.arm.position.set(k.pivot[0], k.pivot[1], 0); vf.add(u.arm);
        const post = small(new THREE.BoxGeometry(0.09 * B, 0.2 * B, 0.07 * B), mats.rocker); post.position.set(k.pivot[0], k.pivot[1] - 0.13 * B, 0); vf.add(post);
        if (bridged) { u.bridge = small(new THREE.BoxGeometry(0.5 * B, 0.075 * B, 0.09 * B).translate(0, d.Lv - 0.0375 * B, 0), mats.rocker); vf.add(u.bridge); }
        u.pushrod = small(new THREE.CylinderGeometry(0.024 * B, 0.024 * B, k.rodLen, 12).translate(0, k.rodLen / 2, 0), mats.steel); u.pushrod.position.z = z;
        // hydraulic roller lifter: body + roller on the lobe
        u.lifter = small(merge([paint(new THREE.CylinderGeometry(0.075 * B, 0.075 * B, k.lifterH - k.rr * 0.5, 20).translate(0, k.lifterH / 2 + k.rr * 0.25, 0), STEEL), paint(new THREE.CylinderGeometry(k.rr, k.rr, 0.07 * B, 24).rotateX(Math.PI / 2), DARK)]), hw);
        u.lifter.position.set(k.cam[0], 0, z);
        moving.add(u.pushrod, u.lifter);
        u.lobe = mkLobe(moving, u.lobeKey, k.cam[0], k.cam[1], z);
        units.push(u);
        if (side === 'in') line.push({ x: m * k.cam[0], y: k.cam[1], side: 'both' });
        continue;
      }
      for (const [x, z] of spots) {
        const u = blank(), hid = mkValve(x, z, u);
        if (bucketGeo) { u.bucket = small(bucketGeo, hw); hid.add(u.bucket); } else {
          u.arm = small(armGeo(k, 0.095 * B), hw); u.arm.position.set(k.pivot[0], k.pivot[1], 0); hid.add(u.arm);
          if (finger) { // hydraulic lash adjuster under the finger's socket
            const hla = small(merge([paint(new THREE.CylinderGeometry(0.05 * B, 0.05 * B, 0.2 * B, 18).translate(0, -0.15 * B, 0), STEEL), paint(new THREE.SphereGeometry(0.036 * B, 16, 10).translate(0, -0.03 * B, 0), DARK)]), hw);
            hla.position.set(k.pivot[0], k.pivot[1], 0); hid.add(hla);
          }
        }
        u.lobe = mkLobe(hid, u.lobeKey, k.cam[0], k.cam[1], 0);
        units.push(u);
      }
      if (vtec && side === 'ex') {
        const u = blank(), hid = inValve(moving, k.seat[0], 0);
        u.vtec = true; u.lobeKey = `hi${sign}`;
        u.arm = small(armGeo(k, 0.095 * B), hw); u.arm.position.set(k.pivot[0], k.pivot[1], 0); hid.add(u.arm);
        u.pins = [-1, 1].map(() => { const p = small(new THREE.CylinderGeometry(0.02 * B, 0.02 * B, 0.1 * B, 16).rotateX(Math.PI / 2), mats.vtecPin); p.position.set(k.pad * 0.8, 0, 0); u.arm!.add(p); return p; });
        u.lobe = mkLobe(hid, u.lobeKey, k.cam[0], k.cam[1], 0);
        units.push(u);
      }
      // camshaft core and bearing journal through this cylinder
      const [cx, cy] = toBore(k, k.cam[0], k.cam[1]), at = side === 'in' || type !== 'sohc-rocker';
      if (at) {
        const shaft = small(new THREE.CylinderGeometry(k.rb * 0.6, k.rb * 0.6, segLen, 20).rotateX(Math.PI / 2), mats.cam); shaft.position.set(m * cx, cy, 0);
        const journal = small(new THREE.CylinderGeometry(k.rb * 0.85, k.rb * 0.85, 0.1 * B, 28).rotateX(Math.PI / 2), mats.steel); journal.position.set(m * cx, cy, -segLen * 0.5);
        c.vFrame.add(shaft, journal); shafts.push({ o: shaft, cyl: ci }, { o: journal, cyl: ci });
        line.push({ x: m * cx, y: cy, side: type === 'sohc-rocker' ? 'both' : side });
      }
    }
  }

  const lifts = cyls.map(() => ({ in: 0, ex: 0 }));
  const update = (s: SimState) => {
    if (s.cams && s.cams !== set) {
      set = s.cams;
      for (const [key, old] of lobeGeo) {
        const g = grind(key, set); lobeGeo.set(key, g);
        for (const u of units) if (u.lobeKey === key) u.lobe.geometry = g;
        old.dispose();
      }
    }
    for (const u of units) {
      const c = cyls[u.cyl].geom, phi = cyclePhase(s.theta, c), k = u.kin;
      const adv = u.side === 'in' ? s.inAdv : s.exAdv;
      const own = u.side === 'in' ? set.in : u.vtec ? set.exHi! : exLobe(s, c.index);
      const lift = liftAt(own, phi + adv), p = k.pose(lift);
      if (!u.vtec) lifts[u.cyl][u.side] = lift;
      u.lobe.rotation.z = (-u.dir * (phi + adv) * DEG) / 2;
      for (const v of u.valve) v.position.y = -lift;
      for (const v of u.retainer) v.position.y = retQ - lift;
      for (const v of u.spring) v.morphTargetInfluences![0] = lift / travel;
      if (u.bucket) u.bucket.position.y = d.Lv - lift;
      if (u.bridge) u.bridge.position.y = -lift;
      if (u.arm) u.arm.rotation.z = p.angle;
      if (u.lifter) {
        u.lifter.position.y = k.cam[1] + k.rb + k.rr + p.lifter;
        const sy = u.lifter.position.y + k.lifterH;
        u.pushrod!.position.x = k.cam[0]; u.pushrod!.position.y = sy;
        u.pushrod!.rotation.z = -Math.atan2(p.cup[0] - k.cam[0], p.cup[1] - sy);
      }
      if (u.pins) { const t = s.pins[c.index] ?? 0; u.pins[0].position.z = -0.11 * B * t; u.pins[1].position.z = 0.11 * B * t; }
    }
    let locked = false; for (const x of s.pins) if (x >= 1) locked = true;
    mats.vtecPin.emissiveIntensity = locked ? 1 : 0.15;
  };
  return { update, lines, lifts, travel, units, shafts };
}
