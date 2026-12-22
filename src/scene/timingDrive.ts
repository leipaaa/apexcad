import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { EnginePreset, SimState } from '../types/engine';
import { DEG, wrap } from '../sim/kinematics';
import type { Side } from '../sim/valvetrain';
import type { Materials } from './materials';
import { armShape, meshPhase, paint, slab, toothedShape } from './shapes';

export interface CamWheel { x: number; y: number; side: Side | 'both' }
/** One loop: the crank sprocket at the origin driving these cams, in the plane z. `shaftTo` is where the camshafts begin. */
export interface DriveLoop { wheels: CamWheel[]; z: number; shaftTo: number }

type P2 = [number, number];
interface Span { a: P2; b: P2; n: P2; len: number; bow: number }

/** Taut loop around the wheels (counter-clockwise), with the free runs bowed inward by the guides. */
function wrapPath(ws: { x: number; y: number; r: number }[]) {
  const n = ws.length, spans: Span[] = [];
  for (let i = 0; i < n; i++) {
    const p = ws[i], q = ws[(i + 1) % n], dx = q.x - p.x, dy = q.y - p.y, D = Math.hypot(dx, dy), ex = dx / D, ey = dy / D;
    const c = (p.r - q.r) / D, s = Math.sqrt(1 - c * c), nx = ex * c + ey * s, ny = ey * c - ex * s;    // outward normal of the common tangent
    const len = D * s;
    // crank → first cam is the tight run, last cam → crank the slack one (the crank turns clockwise and pulls the right side)
    const bow = i === 0 ? 0.012 * len : i === n - 1 ? 0.035 * len : 0;
    spans.push({ a: [p.x + nx * p.r, p.y + ny * p.r], b: [q.x + nx * q.r, q.y + ny * q.r], n: [nx, ny], len, bow });
  }
  const pts: P2[] = [], arcs: { angle: number; at: number }[] = [];
  let total = 0;
  const push = (x: number, y: number) => { const l = pts[pts.length - 1]; if (l) total += Math.hypot(x - l[0], y - l[1]); pts.push([x, y]); };
  for (let i = 0; i < n; i++) {
    const sp = spans[i], next = spans[(i + 1) % n], w = ws[(i + 1) % n];
    for (let k = 0; k <= 60; k++) { const [x, y] = spanAt(sp, k / 60, 0); push(x, y); }
    const a0 = Math.atan2(sp.n[1], sp.n[0]), sweep = wrap(Math.atan2(next.n[1], next.n[0]) - a0, Math.PI * 2);
    arcs[(i + 1) % n] = { angle: a0, at: total };
    for (let k = 1; k <= 90; k++) push(w.x + w.r * Math.cos(a0 + (sweep * k) / 90), w.y + w.r * Math.sin(a0 + (sweep * k) / 90));
  }
  return { spans, pts, arcs, total };
}
/** Point on a run at t, offset outward by `off`; sin² bow meets both sprockets tangentially. */
function spanAt(s: Span, t: number, off: number): P2 {
  const b = off - s.bow * Math.sin(Math.PI * t) ** 2;
  return [s.a[0] + (s.b[0] - s.a[0]) * t + s.n[0] * b, s.a[1] + (s.b[1] - s.a[1]) * t + s.n[1] * b];
}

/**
 * Crank-to-cam drive with real ratios: crank wheel at θ, cams at θ/2. Chain and belt links ride the wrapped path at the
 * crank wheel's pitch-line speed; gears turn against each other tooth for tooth. Each cam's inner hub turns with its
 * phase relative to the sprocket.
 */
export function buildTimingDrive(e: EnginePreset, loops: DriveLoop[], mats: Materials, hw: THREE.Material) {
  // one group per loop, so the exploded view can lift each bank's drive with its camshafts
  const all = new THREE.Group(), loopGroups = loops.map(() => { const g = new THREE.Group(); all.add(g); return g; });
  let group = all;
  const B = e.boreMm, kind = e.timingDrive!, belt = kind === 'belt-front', gears = kind === 'gear-drive';
  const W = 0.05 * B;
  const spin: { o: THREE.Object3D; k: number }[] = [];                                  // rotation = −θ·k
  const hubs: { o: THREE.Object3D; k: number; side: Side | 'both' }[] = [];
  const chains: { mesh: THREE.InstancedMesh; pts: Float32Array; n: number; links: number; pitch: number; rc: number; z: number }[] = [];
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, z: number, x = 0, y = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.userData.small = true; group.add(o); return o; };
  const at = (r: number, a: number) => new THREE.Vector2(r * Math.cos(a), r * Math.sin(a));

  /** Cam wheel: toothed rim + phaser stator, and the hub bolted to the camshaft inside it. */
  const camWheel = (w: CamWheel, teeth: number, r: number, add: number, ded: number, phase: number, k: number, z: number, shaftTo: number) => {
    const vvt = w.side === 'in' ? e.cam!.vvtIn : w.side === 'ex' ? e.cam!.vvtEx : 0;
    const rim = r * 0.74, parts = [paint(slab(toothedShape(teeth, r, add, ded, phase, rim * 0.97), W), belt ? 0x5a5d61 : 0x8d9094)];
    const pads = 3, pad = 0.22, vane = 0.17;                                              // half-angles, rad: ±38° of cam travel between the pads
    const stator = new THREE.Shape().absarc(0, 0, rim, 0, Math.PI * 2, false) as THREE.Shape;
    const inner = new THREE.Path();
    for (let i = 0; i <= 180; i++) { const a = (i / 180) * Math.PI * 2, near = Math.abs(wrap(a + Math.PI / pads, (2 * Math.PI) / pads) - Math.PI / pads), v = at(rim * (vvt && near < pad ? 0.52 : 0.86), a); if (i) inner.lineTo(v.x, v.y); else inner.moveTo(v.x, v.y); }
    stator.holes.push(inner);
    parts.push(paint(slab(stator, W * 1.25), 0x7c828a));
    const outer = mesh(mergeGeometries(parts)!, hw, z, w.x, w.y); parts.forEach(p => p.dispose());
    spin.push({ o: outer, k });
    // hub: vanes for a phaser, plain spokes for a fixed (vernier) wheel. Parked at one end of its chamber.
    const hub = new THREE.Shape(), rest = vvt ? Math.PI / pads + ((w.side === 'in' ? 1 : -1) * vvt * DEG) / 4 : 0;
    for (let i = 0; i <= 180; i++) { const a = (i / 180) * Math.PI * 2, near = Math.abs(wrap(a + Math.PI / pads, (2 * Math.PI) / pads) - Math.PI / pads), v = at(rim * (near < vane ? 0.84 : 0.48), a + rest); if (i) hub.lineTo(v.x, v.y); else hub.moveTo(v.x, v.y); }
    const hubMat = w.side === 'in' ? mats.hubIn : w.side === 'ex' ? mats.hubEx : mats.steel;
    const h = mesh(slab(hub, W * 1.35), hubMat, z, w.x, w.y);
    const mark = mesh(new THREE.BoxGeometry(rim * 0.42, rim * 0.07, W * 0.2).translate(rim * 0.24, 0, 0), mats.spark, 0); h.add(mark); mark.position.z = (Math.sign(z - shaftTo) || -1) * W * 0.72;
    const bolt = mesh(new THREE.CylinderGeometry(rim * 0.2, rim * 0.2, W * 0.5, 6).rotateX(Math.PI / 2), mats.steel, 0); h.add(bolt); bolt.position.z = (Math.sign(z - shaftTo) || -1) * W * 0.8;
    hubs.push({ o: h, k, side: w.side });
    const len = Math.abs(shaftTo - z);
    if (len) mesh(new THREE.CylinderGeometry(0.09 * B, 0.09 * B, len, 20).rotateX(Math.PI / 2), mats.cam, (z + shaftTo) / 2, w.x, w.y);
  };

  for (const [li, { wheels, z, shaftTo }] of loops.entries()) {
    group = loopGroups[li];
    if (gears) { gearTrain(wheels, z, shaftTo); continue; }
    // wheel sizes: cams exactly twice the crank wheel, small enough to clear each other and the crank wheel
    let rc = 0.26 * B;
    for (const w of wheels) { rc = Math.min(rc, Math.hypot(w.x, w.y) / 3.6); for (const v of wheels) if (v !== w) rc = Math.min(rc, Math.hypot(w.x - v.x, w.y - v.y) / 4.3); }
    const teeth = Math.max(14, Math.round((2 * Math.PI * rc) / (0.075 * B)));
    // cams in loop order, counter-clockwise starting from the crank
    const base = Math.atan2(wheels.reduce((a, w) => a + w.y, 0), wheels.reduce((a, w) => a + w.x, 0));
    const order = [...wheels].sort((a, b) => wrap(Math.atan2(a.y, a.x) - base + Math.PI, 2 * Math.PI) - wrap(Math.atan2(b.y, b.x) - base + Math.PI, 2 * Math.PI));
    const pathFor = (r: number) => wrapPath([{ x: 0, y: 0, r }, ...order.map(w => ({ x: w.x, y: w.y, r: 2 * r }))]);
    // nudge the pitch radius until a whole number of links closes the loop
    const count = (r: number) => pathFor(r).total / ((2 * Math.PI * r) / teeth);
    const links = 2 * Math.ceil(count(rc) / 2);                                        // even: inner and outer plates alternate
    let lo = rc * 0.8, hi = rc; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (count(m) > links) lo = m; else hi = m; }
    rc = (lo + hi) / 2;
    const path = pathFor(rc), pitch = (2 * Math.PI * rc) / teeth, h = 0.62 * pitch;

    // resample evenly: x, y, tangent angle
    const n = links * 8, pts = new Float32Array((n + 1) * 3);
    let seg = 0, acc = 0, sl = Math.hypot(path.pts[1][0] - path.pts[0][0], path.pts[1][1] - path.pts[0][1]);
    for (let i = 0; i <= n; i++) {
      const s = (path.total * i) / n;
      while (seg < path.pts.length - 2 && s > acc + sl) { acc += sl; seg++; sl = Math.hypot(path.pts[seg + 1][0] - path.pts[seg][0], path.pts[seg + 1][1] - path.pts[seg][1]); }
      const [x0, y0] = path.pts[seg], [x1, y1] = path.pts[seg + 1], t = sl ? Math.min(1, (s - acc) / sl) : 0;
      pts.set([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, Math.atan2(y1 - y0, x1 - x0)], i * 3);
    }
    // valley of a tooth gap under the rollers that sit on this wheel at θ = 0
    const phaseOf = (i: number, r: number, N: number) => path.arcs[i].angle - path.arcs[i].at / r + Math.PI / N;
    const add = belt ? 0.05 * pitch : 0.42 * h, ded = belt ? 0.3 * h : 0.3 * h;
    const crank = mesh(paint(slab(toothedShape(teeth, rc, add, ded, phaseOf(0, rc, teeth)), W), 0x9a9da1), hw, z);
    spin.push({ o: crank, k: 1 });
    order.forEach((w, i) => camWheel(w, teeth * 2, rc * 2, add, ded, phaseOf(i + 1, rc * 2, teeth * 2), 0.5, z, shaftTo));

    // links: roller chain (pin + side plates) or toothed belt segments
    const link = belt
      ? [paint(new THREE.BoxGeometry(pitch * 1.06, h * 0.3, W * 1.2).translate(0, -h * 0.2, 0), 0x202124), paint(new THREE.BoxGeometry(pitch * 0.42, h * 0.42, W * 1.15).translate(0, h * 0.12, 0), 0x2b2c30)]
      : [paint(new THREE.CylinderGeometry(h * 0.27, h * 0.27, W * 1.25, 10).rotateX(Math.PI / 2), 0xd8d9da),
        ...[-1, 1].map(s => paint(slab(armShape([[0, 0, h * 0.48], [pitch, 0, h * 0.48]]), W * 0.14).translate(0, 0, s * W * 0.5), 0xa7a9ac))];
    const inst = new THREE.InstancedMesh(mergeGeometries(link)!, hw, links); link.forEach(g => g.dispose());
    const plain = new THREE.Color(0xffffff), marked = new THREE.Color(belt ? 0xffd9a0 : 0xffa030);
    for (let i = 0; i < links; i++) inst.setColorAt(i, i % 12 ? plain : belt ? marked.clone().multiplyScalar(6) : marked);
    inst.frustumCulled = false; inst.userData.small = true;
    group.add(inst);
    chains.push({ mesh: inst, pts, n, links, pitch, rc, z });

    // tensioner on the slack run, fixed guide on the tight run
    const slack = path.spans[path.spans.length - 1], tight = path.spans[0];
    const side = (p: P2, x: number): P2 => [p[0] + slack.n[0] * x, p[1] + slack.n[1] * x];
    if (belt) {
      for (const sp of [slack, tight]) {
        const r = 0.12 * B, c = spanAt(sp, 0.5, r + h * 0.36);
        const idler = mesh(new THREE.CylinderGeometry(r, r, W * 1.4, 32).rotateX(Math.PI / 2), mats.steel, z, c[0], c[1]);
        idler.add(new THREE.Mesh(new THREE.BoxGeometry(r * 1.2, r * 0.18, W * 1.5), mats.rocker));
        spin.push({ o: idler, k: -rc / r });                                           // rides on the belt's back, so it turns the other way
      }
    } else {
      const shoe = (sp: Span, t0: number, t1: number, thick: number) => {
        const s = new THREE.Shape(), K = 40;
        for (let i = 0; i <= K; i++) { const p = spanAt(sp, t0 + ((t1 - t0) * i) / K, h * 0.5); if (i) s.lineTo(p[0], p[1]); else s.moveTo(p[0], p[1]); }
        for (let i = K; i >= 0; i--) { const u = i / K, p = spanAt(sp, t0 + (t1 - t0) * u, h * 0.5 + thick * (0.45 + 0.55 * Math.sin(Math.PI * u))); s.lineTo(p[0], p[1]); }
        return slab(s, W * 1.3);
      };
      mesh(shoe(slack, 0.08, 0.88, 0.09 * B), mats.guide, z); mesh(shoe(tight, 0.1, 0.92, 0.055 * B), mats.guide, z);
      for (const sp of path.spans.slice(1, -1)) mesh(shoe(sp, 0.1, 0.9, 0.03 * B), mats.guide, z);
      const pivot = spanAt(slack, 0.1, h * 0.5 + 0.03 * B);
      mesh(new THREE.CylinderGeometry(0.035 * B, 0.035 * B, W * 2, 16).rotateX(Math.PI / 2), mats.steel, z, pivot[0], pivot[1]);
      // hydraulic tensioner: plunger pushing the arm
      const p = spanAt(slack, 0.6, h * 0.5 + 0.08 * B), ang = Math.atan2(slack.n[1], slack.n[0]) - Math.PI / 2;
      const rod = mesh(new THREE.CylinderGeometry(0.022 * B, 0.022 * B, 0.16 * B, 12), mats.steel, z, ...side(p, 0.06 * B)); rod.rotation.z = ang;
      const body = mesh(new THREE.BoxGeometry(0.13 * B, 0.17 * B, W * 1.6), mats.rocker, z, ...side(p, 0.2 * B)); body.rotation.z = ang;
    }
  }

  /** Spur gears. One cam: it meshes straight on the crank gear (and turns backwards). Two cams: an idler tower between them. */
  function gearTrain(wheels: CamWheel[], z: number, shaftTo: number) {
    type G = { x: number; y: number; N: number; r: number; dir: number; phase: number };
    const Nc = 24;
    let m: number, up = 0; const idlers: { x: number; y: number; N: number }[] = [];
    if (wheels.length === 1) m = (2 * Math.hypot(wheels[0].x, wheels[0].y)) / (3 * Nc);
    else {
      const [p, q] = wheels, half = Math.hypot(p.x - q.x, p.y - q.y) / 2, mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
      m = Math.min(0.42 * B, half * 0.94) / Nc;                                         // cam gear radius = m·Nc
      // top idler: big enough to reach both cams, centred below them on the line at right angles to the pair
      const rc = (m * Nc) / 2, NT = Math.max(Nc, Math.ceil((2.3 * half - 4 * rc) / m)), rT = (m * NT) / 2;
      let nx = -(q.y - p.y) / (2 * half), ny = (q.x - p.x) / (2 * half); if (nx * mx + ny * my > 0) { nx = -nx; ny = -ny; }
      const h = Math.sqrt((rT + 2 * rc) ** 2 - half ** 2), tx = mx + nx * h, ty = my + ny * h, D = Math.hypot(tx, ty);
      up = Math.atan2(ty, tx);
      // four equal idlers stand off to one side, so whole-tooth gears close the remaining distance exactly
      const No = Math.ceil((D - rc - rT) / (4 * m)), ro = (m * No) / 2, S = D - 6 * ro;
      const v = (S * S + (rc + ro) ** 2 - (ro + rT) ** 2) / (2 * S), dx = Math.sqrt(Math.max(0, (rc + ro) ** 2 - v * v));
      for (let i = 0; i < 4; i++) idlers.push({ x: dx, y: v + 2 * ro * i, N: No });
      idlers.push({ x: 0, y: D, N: NT });
    }
    const c = Math.cos(up - Math.PI / 2), s = Math.sin(up - Math.PI / 2);
    const place = (from: G, x: number, y: number, N: number): G => {
      const psi = Math.atan2(y - from.y, x - from.x);
      return { x, y, N, r: (m * N) / 2, dir: -from.dir, phase: meshPhase(from.phase, from.N, psi, N) };
    };
    const show = (g: G, color: number) => spin.push({ o: mesh(paint(slab(toothedShape(g.N, g.r, 0.85 * m, 0.95 * m, g.phase, g.r * 0.3), W * 1.3), color), hw, z, g.x, g.y), k: (g.dir * Nc) / g.N });
    let g: G = { x: 0, y: 0, N: Nc, r: (m * Nc) / 2, dir: 1, phase: 0 };
    show(g, 0x9a9da1);
    for (const [i, d] of idlers.entries()) { g = place(g, d.x * c - d.y * s, d.x * s + d.y * c, d.N); show(g, i % 2 ? 0x8d9094 : 0xb08a4a); }
    for (const w of wheels) { const cg = place(g, w.x, w.y, 2 * Nc); camWheel(w, cg.N, cg.r, 0.85 * m, 0.95 * m, cg.phase, cg.dir / 2, z, shaftTo); }
  }

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), T = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), Z = new THREE.Vector3(0, 0, 1);
  let turned = 0, last = 0;
  const update = (s: SimState) => {
    // unwrapped crank travel, so marked links keep going round instead of jumping back every 720°
    turned += wrap(s.theta - last + 360, 720) - 360; last = s.theta;
    for (const x of spin) x.o.rotation.z = -s.theta * DEG * x.k;
    for (const x of hubs) x.o.rotation.z = -(s.theta + (x.side === 'ex' ? s.exAdv : s.inAdv)) * DEG * x.k;
    if (!all.visible) return;
    for (const c of chains) {
      const L = c.links * c.pitch, travel = c.rc * turned * DEG;
      for (let i = 0; i < c.links; i++) {
        const f = (wrap(i * c.pitch - travel, L) / L) * c.n, k = Math.min(c.n - 1, Math.floor(f)), u = f - k, o = k * 3;
        T.set(c.pts[o] + (c.pts[o + 3] - c.pts[o]) * u, c.pts[o + 1] + (c.pts[o + 4] - c.pts[o + 1]) * u, c.z);
        S.z = i % 2 && !belt ? 0.76 : 1;
        M.compose(T, Q.setFromAxisAngle(Z, c.pts[o + 2]), S); c.mesh.setMatrixAt(i, M);
      }
      c.mesh.instanceMatrix.needsUpdate = true;
    }
  };
  return { group: all, loopGroups, update };
}
