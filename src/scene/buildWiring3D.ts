import * as THREE from 'three';
import { DEG } from '../sim/kinematics';
import type { Sites } from './buildPiping3D';
import type { Dims, ExtMat } from './castings';
import { Runs, type HoseMats } from './hoses';

type V3 = THREE.Vector3;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

interface Places { covers: THREE.Group[]; heads: THREE.Group[]; accessories: THREE.Group; block: THREE.Group; fan: THREE.Group; alternator?: V3; pump?: V3 }

/**
 * Harnesses, plug leads, sensor wires, battery cables and radiator hoses of a piston engine. Every harness belongs to one
 * assembly (a cam cover, the intake, the exhaust, the front drive, the block) and ends there in a connector, so the exploded
 * view separates them at the plugs. What kind of ignition an engine gets follows from photos (docs/ENGINE_VERIFICATION.md).
 * Returns the groups the "Show Wiring & Hoses" switch controls.
 */
export function buildWiring(d: Dims, ext: ExtMat, H: HoseMats, sites: Sites, at: Places): THREE.Group[] {
  const { e, B, deck, headH, headX, headW, coverH, camX, cc, zMin, zMax, sideGroups } = d, look = e.look;
  const out: THREE.Group[] = [], jobs: [Runs, THREE.Group][] = [];
  const bundle = (parent: THREE.Object3D) => { const r = new Runs(B), g = new THREE.Group(); parent.add(g); out.push(g); jobs.push([r, g]); return r; };
  const L = (bank: number, lx: number, ly: number, z: number) => { const b = bank * DEG; return V(lx * Math.cos(b) + ly * Math.sin(b), -lx * Math.sin(b) + ly * Math.cos(b), z); };
  const local = (bank: number, p: V3) => { const b = bank * DEG; return V(p.x * Math.cos(b) - p.y * Math.sin(b), p.x * Math.sin(b) + p.y * Math.cos(b), p.z); };
  const flat = e.cylinders > 1 && d.cyls.every(c => Math.abs(c.bankDeg) >= 80), dohc = e.valvetrain === 'DOHC', base = deck + headH - 0.02 * B;
  /** Engines with an ECU have sensors; carburettors and the racers' mechanical injection do not. */
  const ecu = e.fuelSystem !== 'carb' && look.intake !== 'itb', W = 0.016 * B, FE = d.rearDrive ? -1 : 1;
  /** Connector on the end of a branch, joining `trunk` with a soft bend. */
  const branch = (r: Runs, plugAt: V3, dir: V3, trunk: V3, s = 1) => {
    r.plug(H.plug, plugAt, dir, s); const tail = plugAt.clone().addScaledVector(dir, 0.06 * B * s);
    r.run(H.wire, [tail, tail.clone().addScaledVector(dir, 0.09 * B), trunk.clone().lerp(tail, 0.25).addScaledVector(dir, 0.03 * B), trunk], W, { around: 6, seg: 12 });
  };

  // ================= on each cam cover: coil harness or plug leads =================
  const lead = ext(look.leads ?? '#1a1a1b', 0.6, 0.45, 0.05);
  const remote = !!look.spark, src: V3[] = [];
  if (look.spark === 'distributor') {
    const twin = e.plugsPerCyl === 2, r = bundle(at.fan.children.length ? at.fan : at.block), cap = ext(look.cap ?? '#a8321f', 0.75, 0.4, 0.1), body = ext('#9a9c9e', 0.6, 0.35, 0.8);
    for (const x of twin ? [-0.42, 0.42] : [0]) {
      // the cap stands over its drive housing: beside the fan on the 917, behind the valley on the DFV
      const y0 = twin ? cc : 0.55 * cc, c = V(x * B, cc + (twin ? 1.35 : 0.85) * B, twin ? -2 * d.rowGap : zMax + 0.2 * B);
      r.rod(body, V(c.x, y0, c.z), c.clone().add(V(0, -0.1 * B, 0)), 0.13 * B, 20); r.rod(body, c.clone().add(V(0, -0.2 * B, 0)), c.clone().add(V(0, -0.02 * B, 0)), 0.25 * B, 24);
      r.rod(cap, c.clone().add(V(0, -0.02 * B, 0)), c.clone().add(V(0, 0.16 * B, 0)), 0.27 * B, 28); src.push(c.clone().add(V(0, 0.16 * B, 0)));
    }
    const n = e.cylinders; for (const c of src) for (let i = 0; i < n; i++) { const a = ((i + 0.5) / n) * Math.PI * 2; r.rod(cap, c.clone().add(V(Math.cos(a) * 0.19 * B, -0.02 * B, Math.sin(a) * 0.19 * B)), c.clone().add(V(Math.cos(a) * 0.19 * B, 0.09 * B, Math.sin(a) * 0.19 * B)), 0.032 * B, 8); }
  } else if (look.spark === 'coil') {
    // one coil box for all plugs: over the V of a twin, on the end of a single's barrel
    const two = sideGroups.length > 1, c = two ? V(0, deck + 0.55 * headH, zMax + 0.12 * B) : L(sideGroups[0].bBar, -sideGroups[0].sd * 0.34 * B, deck - 0.45 * B, zMax - (e.verticalShaft ? 0.05 : 0.02) * B), r = bundle(at.block);
    const w = (two ? 0.8 : 0.36) * B, h = (two ? 0.5 : 0.42) * B, k = (two ? 0.26 : 0.24) * B; c.z += k / 2;
    r.box(H.plug, c, Y, w, k, h, 0.05 * B); for (let i = 0; i < 5; i++) r.box(H.plug, c.clone().add(V(((i + 0.5) / 5 - 0.5) * w * 0.9, 0, k * 0.5)), Y, 0.03 * B, 0.08 * B, h * 0.9, 0.01 * B);
    for (const s of two ? [-1, 1] : [0]) r.rod(H.metal, c.clone().add(V(s * w * 0.3, -h * 0.3, -k * 0.4)), two ? L(Math.sign(s) * Math.abs(sideGroups[0].bBar), -Math.sign(s) * 0.55 * B, deck + 0.3 * headH, zMax - 0.4 * B) : c.clone().add(V(0, 0, -0.3 * B)), 0.035 * B, 8);
    src.push(c.clone().add(V(0, h / 2, 0)));
  }
  let used = 0;
  for (const [gi, g] of sideGroups.entries()) {
    const es = g.sd, is = -es, r = bundle(at.covers[gi]), wide = g.w > headX, top = base + (dohc ? coverH * (wide ? 1.12 : 0.76) : 0.3 * B), lid = base + (dohc ? coverH : 0.3 * B);
    const zc = (g.z0 + g.z1) / 2, len = g.z1 - g.z0 + headW, zEnd = zc + (FE * len) / 2;
    if (remote) {
      // ----- leads: a boot in every plug well, then side by side through dividers along the cover to the coil or distributor -----
      const zp = e.plugsPerCyl === 2 ? [-0.27 * B, 0.27 * B] : [0], from = src.map(s => local(g.bBar, s)), n = g.cs.length * zp.length, pitch = Math.min(0.055 * B, (Math.max(0.3, (2 * camX) / B - 0.62) * B) / Math.max(4, n / 2)), rows = n > 6 ? 2 : 1, per = Math.ceil(n / rows);
      g.cs.forEach((c, i) => zp.forEach((dz, j) => {
        const k = i * zp.length + j, z = d.zOf(c.row) + dz, S = from[Math.min(j, from.length - 1)], lane = V(((k % per) - (per - 1) / 2) * pitch, lid + 0.16 * B + Math.floor(k / per) * pitch, 0);
        r.rod(H.plug, V(0, top - 0.1 * B, z), V(0, lid + 0.08 * B, z), 0.055 * B, 12);
        // where on the source this lead plugs in
        const total = look.spark === 'coil' ? e.cylinders * zp.length : e.cylinders, slot = look.spark === 'coil' ? used + k : gi * g.cs.length + i;
        const a = ((slot + 0.5) / total) * Math.PI * 2, off = look.spark === 'coil' ? V(((slot + 0.5) / total - 0.5) * 0.5 * B * (total > 1 ? 1 : 0), 0.03 * B, 0) : V(Math.cos(a) * 0.19 * B, 0.09 * B, Math.sin(a) * 0.19 * B);
        const T = S.clone().add(local(g.bBar, off)), up = local(g.bBar, Y), ze = from.length ? S.z : zEnd, far = Math.sign(ze - z) || 1;
        const inside = ze > zc - len / 2 && ze < zc + len / 2, edge = inside ? [V(lane.x, lane.y, ze - far * 0.25 * B), V(is * (g.w / 2 + 0.05 * B), lid + 0.02 * B + lane.y - lid - 0.1 * B, ze)] : [V(lane.x, lane.y, zc + (far * len) / 2), V(lane.x * 0.8 + 0.3 * T.x, lid * 0.7 + 0.3 * T.y + 0.1 * B, ze)];
        const mid = Math.abs(ze - z) > 0.6 * B ? [V(lane.x, lane.y, z + far * 0.22 * B)] : [];
        r.run(lead, [V(0, lid + 0.06 * B, z), V(lane.x * 0.3, lane.y - 0.02 * B, z + far * 0.03 * B), ...mid, ...(Math.abs(ze - z) > 0.6 * B ? edge : edge.slice(1)), T.clone().addScaledVector(up, 0.28 * B), T], 0.0215 * B, { around: 6 });
        r.cyl(H.plug, T.clone().addScaledVector(up, 0.05 * B), up, 0.034 * B, 0.12 * B, 8);
      }));
      used += n;
      if (n > 2) for (let i = 1; i < g.cs.length; i++) { const z = (d.zOf(g.cs[i].row) + d.zOf(g.cs[i - 1].row)) / 2; r.box(H.plug, V(0, lid + 0.16 * B + ((rows - 1) * pitch) / 2, z), Z, per * pitch + 0.03 * B, rows * pitch + 0.02 * B, 0.05 * B, 0.01 * B); r.rod(H.plug, V(0, top - 0.02 * B, z), V(0, lid + 0.15 * B, z), 0.02 * B, 8); }
    } else {
      // ----- one loom along the cover, a branch to every coil (or glow plug) and to the cam sensors -----
      const side = look.coils === 'side', coils = look.coils !== 'none', xc = side ? es * g.w * 0.36 : 0, tx = side ? es * (g.w * 0.36 - 0.24 * B) : is * 0.15 * B, ty = (side ? lid : Math.max(top, lid - 0.05 * B)) + 0.045 * B;
      const T = (z: number) => V(tx, ty, z), z0 = zc - (FE * len) / 2 + FE * 0.06 * B, plugZ = zEnd + FE * 0.09 * B;
      r.run(H.loom, [T(z0), T(zc), T(zEnd - FE * 0.12 * B), V(tx, ty - 0.03 * B, zEnd + FE * 0.03 * B), V(tx, base - 0.08 * B, plugZ)], 0.034 * B, { seg: 40 });
      r.box(H.plug, T(z0).add(V(0, -0.02 * B, 0)), Z, 0.1 * B, 0.1 * B, 0.06 * B, 0.01 * B); r.plug(H.plug, V(tx, base - 0.12 * B, plugZ), Y, 1.5); r.box(H.plug, V(tx, base - 0.1 * B, zEnd + FE * 0.02 * B), Y, 0.1 * B, 0.06 * B, 0.1 * B, 0.01 * B);
      for (const [i, c] of g.cs.entries()) {
        const z = d.zOf(c.row), yc = base + coverH + 0.05 * B;
        if (coils) branch(r, V(xc, yc, z - FE * ((side ? 0.15 : 0.14) * B + 0.05 * B)), V(0, 0, -FE), T(z - FE * 0.34 * B));
        else if (e.diesel) branch(r, V(is * g.w * 0.36, lid + 0.03 * B, z), V(-is, 0.2, 0).normalize(), T(z - FE * 0.2 * B));
        if (i) r.box(H.plug, T((z + d.zOf(g.cs[i - 1].row)) / 2 + FE * 0.12 * B).add(V(0, -0.02 * B, 0)), Z, 0.1 * B, 0.09 * B, 0.05 * B, 0.01 * B);
        if (side && look.leads) {
          // LS: each coil sits on the cover and reaches its plug, low on the exhaust side, through a short lead
          const p = V(es * (headX / 2 + 0.02 * B), deck + 0.6 * B, z + 0.3 * B), q = V(es * (headX / 2 + 0.2 * B), deck + 0.68 * B, z + 0.3 * B), o = V(xc + es * 0.12 * B, base + coverH - 0.04 * B, z + 0.06 * B);
          r.rod(H.plug, p, q, 0.05 * B, 12); r.run(lead, [o, o.clone().add(V(es * 0.16 * B, 0.01 * B, 0)), V(es * Math.max(headX / 2 + 0.34 * B, Math.abs(o.x) + 0.2 * B), (o.y + q.y) / 2, z + 0.2 * B), q.clone().add(V(es * 0.1 * B, 0.06 * B, 0)), q], 0.036 * B);
        }
      }
      if (ecu && !e.diesel) for (const s of dohc ? [-1, 1] : [0]) {
        const p = V(dohc ? s * (camX + (g.w - headX) / 2) : -es * g.w * 0.2, lid, z0 + FE * 0.16 * B); r.rod(H.plug, p.clone().add(V(0, -0.02 * B, 0)), p.clone().add(V(0, 0.07 * B, 0)), 0.05 * B, 12);
        branch(r, p.clone().add(V(0, 0.1 * B, 0)), V(Math.sign(tx - p.x) || 1, 0.15, 0).normalize(), T(z0 + FE * 0.3 * B), 0.8);
      }
    }
  }

  // ================= intake: injector loom, throttle motor; fuel pump valve =================
  const sensed = new Set<object>();
  for (const q of sites.rails) {
    const r = q.soft, u = q.b.clone().sub(q.a).normalize(), o = q.out, back = FE > 0 ? q.b : q.a, front = FE > 0 ? q.a : q.b, lift = 0.13 * B, on = (p: V3) => q.a.clone().addScaledVector(u, p.clone().sub(q.a).dot(u)).addScaledVector(o, 0.1 * B).add(V(0, lift * 0.55, 0));
    if (!ecu) continue;
    const end = on(back).addScaledVector(u, FE * 0.12 * B), ends = [on(front), on(front.clone().lerp(back, 0.5)), on(back), end];
    r.run(H.loom, ends, 0.03 * B, { seg: 30 }); r.plug(H.plug, end, u, 1.3);
    for (const p of [front, back]) r.box(H.plug, on(p).addScaledVector(o, -0.05 * B), u, 0.16 * B, 0.08 * B, 0.05 * B, 0.01 * B);
    for (const p of q.injectors) { const h = p.clone().addScaledVector(o, 0.075 * B); branch(r, h, o.clone().add(V(0, 0.25, 0)).normalize(), on(p).addScaledVector(u, -FE * 0.22 * B), 0.75); }
    if (q.pump) branch(r, q.pump.clone().add(V(0, 0, FE * 0.05 * B)), V(0, 0, FE), end, 0.9);
    const t = sites.throttles.filter(s => s.soft === r).sort((p, w) => p.p.distanceTo(front) - w.p.distanceTo(front))[0];
    if (t) { const m = t.motor.clone().addScaledVector(t.out, 0.06 * B), f = on(front); r.plug(H.plug, m, t.out); r.run(H.loom, [m.clone().addScaledVector(t.out, 0.07 * B), m.clone().addScaledVector(t.out, 0.16 * B), m.clone().lerp(f, 0.5).addScaledVector(o, 0.18 * B).add(V(0, 0.1 * B, 0)), f], 0.024 * B);
      // manifold pressure sensor on the plenum, at the end nearest the loom's plug
      const pl = [...sites.plenums].sort((a, b) => a.c.distanceTo(f) - b.c.distanceTo(f))[0], side = pl && (pl.up.dot(o) > 0 ? 1 : -1);
      if (pl && !sensed.has(t)) { sensed.add(t); const k = pl.c.clone().add(V(0, 0, Math.sign(f.z - pl.c.z) * 0.43 * pl.len)), h = k.clone().addScaledVector(pl.n, 0.07 * B); r.box(H.plug, k.clone().addScaledVector(pl.n, 0.015 * B), pl.n, 0.16 * B, 0.12 * B, 0.09 * B, 0.015 * B); r.plug(H.plug, h, pl.n, 0.8); r.run(H.wire, [h.clone().addScaledVector(pl.n, 0.05 * B), h.clone().addScaledVector(pl.n, 0.12 * B).addScaledVector(pl.up, side * 0.08 * B), h.clone().lerp(f, 0.6).addScaledVector(pl.n, 0.16 * B), f], 0.018 * B, { around: 6 }); }
    }
  }
  // ================= exhaust: oxygen sensors, boost control =================
  if (ecu) for (const s of sites.o2) {
    const r = s.soft, tip = s.p.clone().addScaledVector(s.out, 0.16 * B), end = tip.clone().addScaledVector(s.out, 0.17 * B);
    r.rod(H.metal, tip, end, 0.05 * B, 6); r.rod(H.metal, end, end.clone().addScaledVector(s.out, 0.1 * B), 0.034 * B, 10);
    const a = end.clone().addScaledVector(s.out, 0.1 * B); r.run(H.wire, [a, a.clone().addScaledVector(s.out, 0.14 * B), a.clone().lerp(s.clip, 0.5).addScaledVector(s.out, 0.26 * B), s.clip.clone().add(V(0, 0.04 * B, 0.14 * B)), s.clip], 0.022 * B); r.plug(H.plug, s.clip, Z, 1.2);
    r.box(H.metal, s.clip.clone().add(V(0, -0.06 * B, 0)), Z, 0.05 * B, 0.1 * B, 0.03 * B, 0.005 * B);
  }

  // electric wastegate or vane actuator: its lead goes round the compressor to the oxygen sensor's clip
  if (ecu) for (const s of sites.actuators) {
    const o2 = sites.o2.filter(q => q.soft === s.soft).sort((a, b) => a.clip.distanceTo(s.p) - b.clip.distanceTo(s.p))[0]; if (!o2) continue;
    const w = Math.sign(s.p.x - o2.clip.x) || 1, a = s.p.clone().addScaledVector(s.dir, 0.05 * B); s.soft.plug(H.plug, a, s.dir, 0.9);
    s.soft.run(H.wire, [a.clone().addScaledVector(s.dir, 0.06 * B), a.clone().add(V(w * 0.16 * B, 0, -0.12 * B)), V(o2.clip.x + w * 0.66 * B, (a.y + o2.clip.y) / 2, a.z + 0.02 * B), V(o2.clip.x + w * 0.3 * B, o2.clip.y - 0.02 * B, o2.clip.z), o2.clip], 0.02 * B, { around: 6 });
  }

  // ================= block: sensor loom, battery cables =================
  if (ecu && e.cylinders > 1) {
    // sensor loom along the crankcase: crank position at the front, knock sensors, oil pressure, one plug at the gearbox
    const r = bundle(at.block), s = 1, two = sideGroups.length > 1, p = (z: number, o = 0) => (flat ? V(0.55 * cc, cc + (0.05 + o) * B, z) : V(s * (cc + (0.05 + o) * B), two ? -0.35 * cc : 0.42 * cc, z)), nrm = flat ? Y : X;
    const zs = [zMin + 0.2 * B, (zMin + zMax) / 2, zMax - 0.25 * B]; r.run(H.loom, zs.map(z => p(z)), 0.036 * B, { seg: 24 }); r.plug(H.plug, p(zs[2] + 0.05 * B), Z, 1.7);
    for (const z of [zs[0], zs[0] + 0.5 * B, zs[1], zs[2] - 0.3 * B]) r.box(H.plug, p(z, -0.02), Z, 0.1 * B, 0.1 * B, 0.05 * B, 0.01 * B);
    const ck = flat ? V(0.7 * cc, 0.96 * cc, zMin - 0.02 * B) : V(s * 0.98 * cc, -0.62 * cc, zMin + 0.05 * B); r.rod(H.metal, ck, ck.clone().addScaledVector(nrm, 0.08 * B), 0.06 * B, 12); branch(r, ck.clone().addScaledVector(nrm, 0.12 * B), nrm, p(zs[0] + 0.12 * B));
    for (const z of [zs[0] + 0.6 * B, zs[2] - 0.5 * B]) { const k = p(z).addScaledVector(nrm, -0.05 * B).add(flat ? V(-0.28 * B, 0, 0) : V(0, -0.24 * B, 0)); r.rod(H.metal, k, k.clone().addScaledVector(nrm, 0.09 * B), 0.085 * B, 18); r.rod(H.metal, k, k.clone().addScaledVector(nrm, 0.13 * B), 0.035 * B, 6); branch(r, k.clone().addScaledVector(nrm, 0.07 * B).add(V(0, 0, -0.13 * B)), V(0, 0, -1), p(z - 0.35 * B), 0.7); }
  }
  if (at.alternator) {
    // starter on the ring gear, battery stud on the crankcase; alternator and starter cables meet there, a braided strap earths the block
    const r = bundle(at.block), two = sideGroups.length > 1, ang = flat ? 118 * DEG : (two ? 183 : 166) * DEG, R0 = cc + 0.24 * B, c = V(R0 * Math.cos(ang), R0 * Math.sin(ang), zMax - 0.42 * B), n = V(Math.cos(ang), Math.sin(ang), 0), t = V(-n.y, n.x, 0).multiplyScalar(Math.sign(-n.y) >= 0 ? 1 : -1);
    const up = t.y > 0.2 || flat ? t : t.clone().negate(), alloy = ext('#a9abad', 0.55, 0.4, 0.8), black = ext('#1b1b1c', 0.55, 0.5, 0.3);
    r.rod(black, c.clone().add(V(0, 0, -0.42 * B)), c.clone().add(V(0, 0, 0.24 * B)), 0.19 * B, 28); r.rod(alloy, c.clone().add(V(0, 0, 0.24 * B)), c.clone().add(V(0, 0, 0.44 * B)), 0.205 * B, 28); r.rod(alloy, c.clone().add(V(0, 0, -0.47 * B)), c.clone().add(V(0, 0, -0.42 * B)), 0.17 * B, 28);
    const sol = c.clone().addScaledVector(up, 0.25 * B).addScaledVector(n, 0.05 * B); r.rod(black, sol.clone().add(V(0, 0, -0.18 * B)), sol.clone().add(V(0, 0, 0.26 * B)), 0.095 * B, 20); r.rod(alloy, c.clone().add(V(0, 0, 0.3 * B)), sol.clone().add(V(0, 0, 0.3 * B)), 0.11 * B, 14);
    const stud = flat ? V(-0.55 * cc, cc, (zMin + zMax) / 2 - 0.3 * B) : V(-cc, two ? -0.12 * B : 0.28 * B, Math.min((zMin + zMax) / 2 - 0.3 * B, zMax - 1.6 * B)), nn = flat ? Y : V(-1, 0, 0);
    r.box(H.plug, stud.clone().addScaledVector(nn, 0.05 * B), nn, 0.2 * B, 0.3 * B, 0.1 * B); for (const q of [-1, 1]) r.rod(H.metal, stud.clone().add(V(0, 0, q * 0.07 * B)), stud.clone().addScaledVector(nn, 0.16 * B).add(V(0, 0, q * 0.07 * B)), 0.026 * B, 6);
    const a = sol.clone().add(V(0, 0, -0.2 * B)), b = stud.clone().addScaledVector(nn, 0.125 * B).add(V(0, 0, 0.07 * B));
    r.run(H.braid, [a, a.clone().add(V(0, 0, -0.16 * B)).addScaledVector(n, 0.04 * B), b.clone().add(V(0, 0, 0.2 * B)).addScaledVector(nn, 0.05 * B), b], 0.042 * B); r.cyl(H.charge, a.clone().add(V(0, 0, -0.03 * B)), Z, 0.06 * B, 0.1 * B); r.cyl(H.charge, b.clone().add(V(0, 0, 0.05 * B)), Z, 0.056 * B, 0.1 * B);
    // charge lead: hangs from the alternator, its ring terminal on the stud
    const q = bundle(at.accessories), A = at.alternator.clone().add(flat ? V(-0.28 * B, 0.2 * B, 0.66 * B) : V(-0.12 * B, 0.3 * B, 0.66 * B)), E = stud.clone().addScaledVector(nn, 0.14 * B).add(V(0, 0, -0.07 * B));
    q.rod(H.metal, A.clone().add(V(0, 0, -0.08 * B)), A.clone().add(V(0, 0, 0.05 * B)), 0.03 * B, 6); q.cyl(H.charge, A.clone().add(V(0, 0, 0.02 * B)), Z, 0.055 * B, 0.09 * B);
    q.run(H.wire, [A, A.clone().add(V(0, 0, 0.18 * B)), A.clone().lerp(E, 0.55).addScaledVector(nn, 0.12 * B), E.clone().add(V(0, 0, -0.18 * B)).addScaledVector(nn, 0.03 * B), E], 0.036 * B); q.cyl(H.metal, E, nn, 0.05 * B, 0.02 * B); q.plug(H.plug, A.clone().add(V(0.2 * B, 0.02 * B, 0.02 * B)), Z);
    // earth strap from the block to the bellhousing flange
    const g0 = V(flat ? 0.75 * cc : cc * 0.97, flat ? cc * 0.97 : -0.72 * cc, zMax - 0.35 * B), rf = d.r + 0.74 * B, ga = Math.atan2(g0.y, g0.x), g1 = V(rf * Math.cos(ga), rf * Math.sin(ga), zMax + d.flyZ + 0.04 * B), gn = flat ? Y : X;
    r.run(H.braid, [g0.clone().addScaledVector(gn, 0.05 * B), g0.clone().addScaledVector(gn, 0.14 * B).add(V(0, 0, 0.12 * B)), g1.clone().addScaledVector(gn, 0.1 * B).add(V(0, 0, -0.16 * B)), g1], 0.034 * B); for (const [p, v] of [[g0, gn], [g1, Z]] as const) r.cyl(H.metal, p, v, 0.055 * B, 0.12 * B, 6);
  }

  // ================= radiator hoses: the car's radiator is not on the stand, so each ends in a clamped blanking plug =================
  if (!look.finned) {
    const rh = 0.115 * B, cap = (r: Runs, p: V3) => { r.cyl(H.plug, p.clone().add(V(0, 0, -0.02 * B)), Z, rh * 0.98, 0.1 * B, 20); r.clamp(H.metal, p.clone().add(V(0, 0, 0.09 * B)), Z, rh); };
    if (at.pump) {
      const r = bundle(at.accessories), p = at.pump.clone().add(V(0.3 * B, -0.04 * B, 0.02 * B)), end = V(p.x + 0.5 * B, p.y - 0.42 * B, d.pulleyZ - 0.5 * B);
      r.rod(H.metal, p.clone().add(V(-0.1 * B, 0, 0)), p.clone().add(V(0.2 * B, 0, 0)), rh * 0.95, 20); const c = r.run(H.rubber, [p.clone().add(V(0.08 * B, 0, 0)), p.clone().add(V(0.3 * B, -0.02 * B, 0)), V(end.x, end.y + 0.06 * B, p.z - 0.24 * B), end], rh, { around: 14 }); r.clamp(H.metal, c.getPointAt(0.05), X, rh); cap(r, end);
    }
    if (!e.verticalShaft) {
      const g = sideGroups[sideGroups.length - 1], es = g.sd, r = bundle(at.heads[sideGroups.length - 1]), z = g.z0 - 0.42 * B, o = L(g.bBar, es, 0, 0), p = L(g.bBar, es * headX * 0.5, deck + 0.78 * headH, z), end = p.clone().addScaledVector(o, 0.42 * B).setZ(d.pulleyZ - 0.55 * B);
      r.rod(H.metal, p.clone().addScaledVector(o, -0.06 * B), p.clone().addScaledVector(o, 0.18 * B), rh * 0.95, 20); r.rod(H.metal, p.clone().addScaledVector(o, -0.02 * B), p.clone().addScaledVector(o, 0.03 * B), rh * 1.5, 6);
      const c = r.run(H.rubber, [p.clone().addScaledVector(o, 0.05 * B), p.clone().addScaledVector(o, 0.26 * B), p.clone().addScaledVector(o, 0.42 * B).add(V(0, 0, -0.3 * B)), end], rh, { around: 14 }); r.clamp(H.metal, c.getPointAt(0.04), o, rh); cap(r, end);
    }
  }
  for (const [r, g] of jobs) r.flush(g);
  return out;
}
