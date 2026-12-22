import type { CamCard, CamLab, CylinderGeom, EnginePreset, SimState, Tune } from '../types/engine.ts';
import { DEG, cyclePhase, pinDistance, wrap } from './kinematics.ts';

/**
 * Valvetrain solver shared by the 3D view, the 2D cutaway and the Valve Timing Lab, so they agree by construction.
 * Angles are cycle-phase crank degrees φ (0 = firing TDC, 360 = overlap TDC); the cams turn at half that.
 */

// ---------------------------------------------------------------- cam profile
/** Valve-lift event: acceleration is piecewise linear, so lift is a cubic spline with continuous velocity and acceleration (C²). */
export interface Lobe { cl: number; peak: number; u: number[]; y: number[]; v: number[]; a: number[] }

// Shape of one flank, u = 0 at the seat … 1 at the nose: [u, positive part, negative part] of the acceleration.
// A gentle ramp takes up the clearance, a short positive pulse opens the valve, the spring decelerates it over the nose.
const FLANK: [number, number, number][] = [
  [0, 0, 0], [0.06, 0.1, 0], [0.12, 0.1, 0], [0.21, 1, 0], [0.32, 1, 0], [0.37, 0, 0], [0.42, 0, 0.7], [0.965, 0, 1], [1, 0, 0],
];
const DWELL = 0.02;                                    // fraction of the event held at full lift
/** Unit-lift flank: solves the two pulse heights so velocity is zero and lift is 1 at the nose. */
const UNIT = (() => {
  const run = (k: 1 | 2) => {
    let v = 0, y = 0;
    for (let i = 1; i < FLANK.length; i++) {
      const h = FLANK[i][0] - FLANK[i - 1][0], a0 = FLANK[i - 1][k], a1 = FLANK[i][k];
      y += v * h + a0 * h * h / 2 + (a1 - a0) * h * h / 6; v += (a0 + a1) * h / 2;
    }
    return [v, y];
  };
  const [vp, yp] = run(1), [vn, yn] = run(2);
  const P = 1 / (yp - (vp / vn) * yn), N = (P * vp) / vn;
  const out = { u: [] as number[], y: [] as number[], v: [] as number[], a: [] as number[] };
  let v = 0, y = 0;
  FLANK.forEach(([u, p, n], i) => {
    const a = P * p - N * n;
    if (i) { const h = u - out.u[i - 1], a0 = out.a[i - 1]; y += v * h + a0 * h * h / 2 + (a - a0) * h * h / 6; v += (a0 + a) * h / 2; }
    out.u.push(u); out.y.push(y); out.v.push(v); out.a.push(a);
  });
  return out;
})();
const evalAt = (L: { u: number[]; y: number[]; v: number[]; a: number[] }, x: number, order: 0 | 1 | 2) => {
  const n = L.u.length;
  if (x <= L.u[0] || x >= L.u[n - 1]) return 0;
  let i = 1; while (x > L.u[i]) i++;
  const h = L.u[i] - L.u[i - 1], d = x - L.u[i - 1], a0 = L.a[i - 1], j = (L.a[i] - a0) / h;
  return order === 0 ? L.y[i - 1] + L.v[i - 1] * d + a0 * d * d / 2 + j * d * d * d / 6
    : order === 1 ? L.v[i - 1] + a0 * d + j * d * d / 2 : a0 + j * d;
};

const LIFT_050 = 1.27, LIFT_ADV = 0.15;                // mm: 0.050" duration reference, 0.006" valve events
/** Build an event from its card: centreline, duration at 0.050" and peak valve lift. The closing flank is gentler than the opening one. */
export function makeLobe(cl: number, dur050: number, peak: number): Lobe {
  let lo = 0, hi = 0.99;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (evalAt(UNIT, m, 0) * peak < LIFT_050) lo = m; else hi = m; }
  const total = dur050 / ((1 - DWELL) * (1 - lo) + DWELL), dw = (DWELL * total) / 2;
  const Ho = 0.485 * (1 - DWELL) * total, Hc = 0.515 * (1 - DWELL) * total, n = UNIT.u.length;
  const L: Lobe = { cl, peak, u: [], y: [], v: [], a: [] };
  for (let i = 0; i < n; i++) { L.u.push(cl - dw - Ho * (1 - UNIT.u[i])); L.y.push(peak * UNIT.y[i]); L.v.push(peak * UNIT.v[i] / Ho); L.a.push(peak * UNIT.a[i] / Ho ** 2); }
  for (let i = n - 1; i >= 0; i--) { L.u.push(cl + dw + Hc * (1 - UNIT.u[i])); L.y.push(peak * UNIT.y[i]); L.v.push(-peak * UNIT.v[i] / Hc); L.a.push(peak * UNIT.a[i] / Hc ** 2); }
  return L;
}
const rel = (L: Lobe, phi: number) => L.cl + wrap(phi - L.cl + 360, 720) - 360;
/** Valve lift (mm), velocity (mm/°) and acceleration (mm/°²) at phase φ; advance is added to φ by the caller. */
export const liftAt = (L: Lobe, phi: number) => Math.max(0, evalAt(L, rel(L, phi), 0));
export const velAt = (L: Lobe, phi: number) => evalAt(L, rel(L, phi), 1);
export const accAt = (L: Lobe, phi: number) => evalAt(L, rel(L, phi), 2);

/** Opening and closing φ at a reference lift (default 0.006", the usual "valve timing" convention). */
export function events(L: Lobe, adv: number, ref = LIFT_ADV) {
  const find = (a: number, b: number) => { for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (evalAt(L, m, 0) < ref) a = m; else b = m; } return (a + b) / 2; };
  return { open: find(L.u[0], L.cl) - adv, close: find(L.u[L.u.length - 1], L.cl) - adv };
}
export const dur050 = (L: Lobe) => { const v = events(L, 0, LIFT_050); return v.close - v.open; };

// ---------------------------------------------------------------- camshafts of one engine, with the lab's overrides
export const STOCK_LAB: CamLab = { inPhase: 0, exPhase: 0, inDur: 0, exDur: 0, lift: 1 };
export const isStockCam = (l: CamLab) => !l.inPhase && !l.exPhase && !l.inDur && !l.exDur && l.lift === 1;
export interface CamSet { in: Lobe; ex: Lobe; exHi?: Lobe; /** lift held back because a flat-bucket lobe would come to a point */ capped?: boolean }
const sets = new WeakMap<EnginePreset, { key: string; set: CamSet }>();
/** Lobes for the current lab setting; the same object is returned until duration or lift changes. */
export function camSet(e: EnginePreset, lab: CamLab): CamSet {
  const key = `${lab.inDur}|${lab.exDur}|${lab.lift}`, hit = sets.get(e);
  if (hit?.key === key) return hit.set;
  const c = e.cam!;
  let capped = false;
  const grind = (cl: number, dur: number, lift: number) => {
    let L = makeLobe(cl, dur, lift);
    if (e.valvetrainType !== 'dohc-bucket') return L;
    const rb = kinematics(e, 'in').rb, fits = (l: Lobe) => flatNeed(l) <= rb && Math.max(...l.v) * (2 / DEG) < BUCKET_R * e.boreMm;
    while (!fits(L)) { capped = true; lift -= 0.1; L = makeLobe(cl, dur, lift); }
    return L;
  };
  const set: CamSet = {
    in: grind(360 + c.icl, c.inDur + lab.inDur, c.inLift * lab.lift),
    ex: grind(360 - c.ecl, c.exDur + lab.exDur, c.exLift * lab.lift),
  };
  set.capped = capped;
  if (c.vtec) set.exHi = makeLobe(360 - c.ecl, c.vtec.dur + lab.exDur, c.vtec.lift * lab.lift);
  sets.set(e, { key, set });
  return set;
}
const stockSets = new WeakMap<EnginePreset, CamSet>();
export const stockSet = (e: EnginePreset) => {
  let s = stockSets.get(e);
  if (!s) { const c = e.cam!; s = { in: makeLobe(360 + c.icl, c.inDur, c.inLift), ex: makeLobe(360 - c.ecl, c.exDur, c.exLift), exHi: c.vtec && makeLobe(360 - c.ecl, c.vtec.dur, c.vtec.lift) }; stockSets.set(e, s); }
  return s;
};

// ---------------------------------------------------------------- head geometry (mm, bore frame: x toward that side's port, y up)
export type Side = 'in' | 'ex';
export type Pt = [number, number];
export function headDims(e: EnginePreset) {
  const B = e.boreMm, c = e.cam!, r = e.strokeMm / 2;
  const deck = r + e.rodMm + 0.3 * B + 1.2, Lv = 0.92 * B;
  return { B, deck, Lv, headH: 1.0 * B, springSeat: 0.38 * Lv, springR: 0.115 * B, wire: 0.017 * B, retainer: Lv - 0.07 * B, ohv: e.valvetrainType === 'ohv-pushrod', c };
}
/** 1 = the camshaft turns with the crank (chain, belt, odd idler tower), −1 = a gear meshing straight on the crank gear. */
export const camDirection = (e: EnginePreset) => (e.timingDrive === 'gear-drive' && e.valvetrainType === 'ohv-pushrod' ? -1 : 1);

export interface Pose {
  tip: number;                                         // valve-tip height along the valve axis
  angle: number;                                       // rocker / finger angle (rad), arm frame +x points at the valve pad
  lifter: number; cup: Pt;                             // OHV: lifter rise and pushrod cup (bore frame)
}
export interface Kin {
  side: Side; type: NonNullable<EnginePreset['valvetrainType']>;
  beta: number; seat: Pt; vR: number; Lv: number;
  rb: number;                                          // base-circle radius
  rr: number;                                          // follower pad / roller radius (0 = flat bucket)
  cam: Pt;                                             // cam centre: valve frame, or bore frame for cam-in-block
  pivot: Pt; pad: number; padR: number; roller: Pt;    // rocker geometry in its own arm frame (valve pad at +x)
  bucketTop: number; lifterH: number; rodLen: number;
  pose(lift: number): Pose;
}
/** Valve frame → bore frame. */
export const toBore = (k: Pick<Kin, 'seat' | 'beta'>, p: number, q: number): Pt =>
  [k.seat[0] + p * Math.cos(k.beta) + q * Math.sin(k.beta), k.seat[1] - p * Math.sin(k.beta) + q * Math.cos(k.beta)];

/** Bucket radius in bores: the lobe's contact line must stay on it. */
export const BUCKET_R = 0.21;
/** Smallest base circle that keeps a flat bucket's lobe convex, with 2 mm of nose radius to spare (mm). `k` scales the lift. */
function flatNeed(L: Lobe, k = 1) {
  let need = 0;
  for (let p = L.u[0]; p <= L.u[L.u.length - 1]; p += 1) need = Math.max(need, 2 - k * (evalAt(L, p, 0) + evalAt(L, p, 2) * (2 / DEG) ** 2));
  return need;
}

/**
 * Follower mechanism of one valve. `ohv` places a cam-in-block: the cam centre in the bore frame, and where the
 * valve sits across the bore (3D: in line with the crank; 2D: unfolded to its own side).
 */
export function kinematics(e: EnginePreset, side: Side, ohv?: { cam: Pt; x: number }): Kin {
  const d = headDims(e), { B, deck, Lv, c } = d, type = e.valvetrainType!;
  const st = stockSet(e), lobe = side === 'in' ? st.in : st.exHi ?? st.ex;
  const vR = (side === 'in' ? c.valveIn : c.valveEx) / 2, beta = (side === 'in' ? c.angleIn : c.angleEx) * DEG;
  const x = ohv ? ohv.x : e.valvesPerCyl === 4 ? 0.205 * B : 0.265 * B;
  // pent roof: the valve's low edge just clears the deck
  const seat: Pt = [x, deck + 0.5 + vR * Math.sin(beta)];
  const half = lobe.peak / 2, padR = 0.04 * B;
  const k: Kin = { side, type, beta, seat, vR, Lv, rb: 0.17 * B, rr: 0, cam: [0, 0], pivot: [0, 0], pad: 0, padR, roller: [0, 0], bucketTop: 0.035 * B, lifterH: 0.24 * B, rodLen: 0, pose: null! };
  const out: Pose = { tip: Lv, angle: 0, lifter: 0, cup: [0, 0] };
  if (type === 'dohc-bucket') {
    // one base circle for both cams, so the two journals match
    k.rb = Math.max(0.17 * B, flatNeed(st.in, 1.12), flatNeed(st.ex, 1.12));
    k.cam = [0, Lv + k.bucketTop + k.rb];
    k.pose = l => { out.tip = Lv - l; return out; };
    return k;
  }
  // rocker / finger: the pad rides on the stem tip, the arm is level at half lift so the pad scrubs least
  const dirX = type === 'ohv-pushrod' ? -1 : 1;
  const tipX = seat[0] + Lv * Math.sin(beta);
  k.pad = type === 'ohv-pushrod' ? 0.34 * B : type === 'sohc-rocker' ? 0.15 * B : Math.min(0.42 * B, (tipX - 0.06 * B) / Math.cos(beta));
  const py = Lv + padR - half;
  k.pivot = [-dirX * Math.sqrt(k.pad ** 2 - half ** 2), py];
  const angleOf = (l: number) => { const s = (Lv - l + padR - py) / k.pad; return Math.atan2(s, dirX * Math.sqrt(1 - s * s)); };
  const at = (ang: number, q: Pt): Pt => [k.pivot[0] + q[0] * Math.cos(ang) - q[1] * Math.sin(ang), k.pivot[1] + q[0] * Math.sin(ang) + q[1] * Math.cos(ang)];
  if (type === 'ohv-pushrod') {
    k.rr = 0.085 * B; k.rb = 0.17 * B; k.cam = ohv!.cam;
    k.roller = [-k.pad / 1.7, 0];                      // pushrod cup; 1.7:1 rocker ratio
    const cupAt = (l: number) => { const [p, q] = at(angleOf(l), k.roller); return toBore(k, p, q); };
    const c0 = cupAt(0), y0 = k.cam[1] + k.rb + k.rr + k.lifterH;
    k.rodLen = Math.hypot(c0[0] - k.cam[0], c0[1] - y0);
    k.pose = l => {
      const q = cupAt(l);
      out.tip = Lv - l; out.angle = angleOf(l); out.cup = q;
      out.lifter = q[1] - Math.sqrt(k.rodLen ** 2 - (q[0] - k.cam[0]) ** 2) - y0;
      return out;
    };
    return k;
  }
  if (type === 'sohc-rocker') {
    k.rr = 0.05 * B; k.rb = 0.085 * B; k.roller = [-0.115 * B, 0];
    const R0 = at(angleOf(0), k.roller);
    k.cam = [R0[0], R0[1] - k.rb - k.rr];              // cam sits under the rocker's tail and pushes it up
  } else {
    k.rr = 0.085 * B; k.rb = 0.165 * B; k.roller = [0.53 * k.pad, 0.025 * B];
    const R0 = at(angleOf(0), k.roller);
    k.cam = [R0[0], R0[1] + k.rb + k.rr];
  }
  k.pose = l => { out.tip = Lv - l; out.angle = angleOf(l); return out; };
  return k;
}

/** Follower-roller centre relative to the cam centre (valve frame; bore frame for cam-in-block) at a valve lift. */
export function rollerAt(k: Kin, lift: number): Pt {
  const p = k.pose(lift);
  if (k.type === 'ohv-pushrod') return [0, k.rb + k.rr + p.lifter];
  const c = Math.cos(p.angle), s = Math.sin(p.angle);
  return [k.pivot[0] + k.roller[0] * c - k.roller[1] * s - k.cam[0], k.pivot[1] + k.roller[0] * s + k.roller[1] * c - k.cam[1]];
}

/**
 * Exact lobe outline in the cam's own frame (rotation 0 at φ = 0; the cam turns clockwise for dir = 1). It is the
 * envelope of the moving follower seen from the cam, so the nose touches the bucket or roller at every degree.
 * (A plain r = base + lift polar curve would dig into a flat bucket on the flanks.)
 */
export function lobeOutline(k: Kin, L: Lobe, dir: number, n = 240): Pt[] {
  const pts: Pt[] = [];
  const toCam = (x: number, y: number, g: number): Pt => { const c = Math.cos(dir * g), s = Math.sin(dir * g); return [x * c - y * s, x * s + y * c]; };
  for (let i = 0; i < n; i++) {
    const g = (i / n) * Math.PI * 2, phi = (g * 2) / DEG;
    if (!k.rr) {
      // flat follower below the cam: support distance h = base + lift, contact slides sideways by dh/dγ
      const h = k.rb + liftAt(L, phi), dh = velAt(L, phi) * (2 / DEG);
      pts.push(toCam(dir * dh, -h, g));
    } else {
      const dg = 0.002, C = rollerAt(k, liftAt(L, phi)), c0 = toCam(C[0], C[1], g);
      const A = rollerAt(k, liftAt(L, phi - (dg * 2) / DEG)), a = toCam(A[0], A[1], g - dg);
      const D = rollerAt(k, liftAt(L, phi + (dg * 2) / DEG)), b = toCam(D[0], D[1], g + dg);
      let nx = -(b[1] - a[1]), ny = b[0] - a[0]; const len = Math.hypot(nx, ny);
      if (nx * c0[0] + ny * c0[1] > 0) { nx = -nx; ny = -ny; }
      pts.push([c0[0] + (nx / len) * k.rr, c0[1] + (ny / len) * k.rr]);
    }
  }
  return pts;
}

/** Signed gap (mm) between a lobe outline and its follower at phase φ: > 0 floats, < 0 digs in. */
export function contactGap(k: Kin, L: Lobe, pts: Pt[], dir: number, phi: number) {
  const g = (-dir * phi * DEG) / 2, c = Math.cos(g), s = Math.sin(g), lift = liftAt(L, phi);
  const R = k.rr ? rollerAt(k, lift) : null;
  let best = 1e9;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const ax = p[0] * c - p[1] * s, ay = p[0] * s + p[1] * c;
    if (!R) { best = Math.min(best, ay + k.rb + lift); continue; }
    const bx = q[0] * c - q[1] * s, by = q[0] * s + q[1] * c;
    const t = Math.max(0, Math.min(1, ((R[0] - ax) * (bx - ax) + (R[1] - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
    best = Math.min(best, Math.hypot(ax + (bx - ax) * t - R[0], ay + (by - ay) * t - R[1]) - k.rr);
  }
  return best;
}
export const COILS = 6;
/** Wire-centre heights of the progressive spring at N + 1 even steps of its winding, for a given length: closed ends, and gaps that all shrink by the same ratio, so no coil binds before the others. */
export function coilHeights(len: number, wireD: number, N = 96) {
  const bind = wireD * 1.04, y = [wireD / 2];
  const gap = (i: number) => { const u = ((i + 0.5) / N) * COILS; return u < 0.8 || u > COILS - 0.8 ? 0 : 1 + 0.55 * (u / COILS); };
  let sum = 0; for (let i = 0; i < N; i++) sum += (gap(i) * COILS) / N;
  const k = (len - wireD - bind * COILS) / sum;
  for (let i = 0; i < N; i++) y.push(y[i] + ((bind + gap(i) * k) * COILS) / N);
  return y;
}

// ---------------------------------------------------------------- valve flow and piston-to-valve clearance
/** Curtain area π·d·lift of all valves on one side of a cylinder, mm². */
export const curtain = (e: EnginePreset, side: Side, lift: number) =>
  Math.PI * (side === 'in' ? e.cam!.valveIn : e.cam!.valveEx) * lift * (e.valvesPerCyl / 2);

const reliefs = new WeakMap<EnginePreset, { in: number; ex: number }>();
/** Depth of the valve pockets in the crown, sized like a piston designer would: 2 mm clear at the worst factory cam position. */
export function reliefDepth(e: EnginePreset) {
  let r = reliefs.get(e);
  if (!r) {
    const s = stockSet(e), c = e.cam!;
    const size = (side: Side, L: Lobe, adv: number) => Math.max(0.8, (2 - minClearance(e, side, L, adv, 0).mm) / Math.cos((side === 'in' ? c.angleIn : c.angleEx) * DEG));
    r = { in: size('in', s.in, c.vvtIn ?? 0), ex: size('ex', s.exHi ?? s.ex, -(c.vvtEx ?? 0)) };
    reliefs.set(e, r);
  }
  return r;
}
/** Pocket floor relative to the flat crown (mm, ≤ 0) at x outward / z along the crank from the bore axis, for a valve centred at zv. */
export function pocketAt(e: EnginePreset, side: Side, k: Pick<Kin, 'seat' | 'beta' | 'vR'>, x: number, z: number, zv: number) {
  const rp = k.vR + 1.5, cb = Math.cos(k.beta), dx = (x - k.seat[0]) / (rp * cb), dz = (z - zv) / rp;
  if (dx * dx + dz * dz > 1) return 0;
  return Math.min(0, (k.seat[0] + k.vR * cb - x) * Math.tan(k.beta) - reliefDepth(e)[side]);
}
/** Clearance between a valve head and the pocket floor, measured along the valve axis (mm); ≤ 0 is contact. */
export function clearanceAt(e: EnginePreset, side: Side, L: Lobe, adv: number, phi: number, relief = reliefDepth(e)[side]) {
  const r = e.strokeMm / 2, drop = r + e.rodMm - pinDistance(phi, r, e.rodMm);
  const b = (side === 'in' ? e.cam!.angleIn : e.cam!.angleEx) * DEG;
  return (1.7 + relief + drop) * Math.cos(b) - liftAt(L, phi + adv);   // 1.7 = 1.2 mm squish + 0.5 mm seat above the deck
}
/** Tightest point through the overlap window. */
export function minClearance(e: EnginePreset, side: Side, L: Lobe, adv: number, relief?: number) {
  let mm = 1e9, at = 360;
  for (let p = 290; p <= 430; p += 2) { const c = clearanceAt(e, side, L, adv, p, relief); if (c < mm) { mm = c; at = p; } }
  return { mm, at };
}

// ---------------------------------------------------------------- live state: phasers, VTEC pins
const bump = (x: number) => (x < 0.15 ? 0 : x < 0.4 ? (x - 0.15) / 0.25 : 1 - 0.75 * Math.min(1, (x - 0.4) / 0.55));
/** ECU phaser map: parked at idle, most overlap at mid rpm, easing back toward the redline. Degrees of crank. */
export function phaserTarget(c: CamCard, rpm: number, idle: number, redline: number, throttle: number) {
  const b = rpm < idle * 1.25 ? 0 : bump(rpm / redline);
  return { in: (c.vvtIn ?? 0) * b * (0.35 + 0.65 * throttle), ex: -(c.vvtEx ?? 0) * b * (0.9 - 0.45 * throttle) };
}

/** Exhaust lobe a cylinder's valves follow right now: the high-lift one once its VTEC pin is home. */
export const exLobe = (s: SimState, i: number): Lobe => (s.cams!.exHi && (s.pins[i] ?? 0) >= 1 ? s.cams!.exHi : s.cams!.ex);

export function stepCams(s: SimState, e: EnginePreset, t: Tune, cyls: CylinderGeom[], dt: number, dTheta: number) {
  const c = e.cam;
  if (!c) return;
  s.cams = camSet(e, t.cam);
  // hydraulic phasers move at up to ~120° of crank per second and drift home without oil pressure
  const T = phaserTarget(c, s.rpm, e.idle, e.redline, s.throttle), step = 120 * dt;
  s.vvtIn += Math.max(-step, Math.min(step, T.in - s.vvtIn));
  s.vvtEx += Math.max(-step, Math.min(step, T.ex - s.vvtEx));
  s.inAdv = s.vvtIn + t.cam.inPhase; s.exAdv = s.vvtEx + t.cam.exPhase;
  // VTEC: each cylinder's pin can only slide while its rockers are lined up on the base circle
  if (s.cams.exHi) for (const cy of cyls) {
    const want = s.vtec ? 1 : 0, p = s.pins[cy.index] ?? 0;
    if (p === want) continue;
    const toOpen = wrap(s.cams.exHi.u[0] - s.exAdv - cyclePhase(s.theta, cy), 720);
    const closed = toOpen < 720 - (s.cams.exHi.u[s.cams.exHi.u.length - 1] - s.cams.exHi.u[0]);
    const moving = p > 0 && p < 1;
    if (moving || dTheta > 200 || (closed && toOpen > 100)) s.pins[cy.index] = Math.max(0, Math.min(1, p + (want ? 1 : -1) * dTheta / 80));
  }
  const key = Math.round(s.inAdv * 4) * 1e4 + Math.round(s.exAdv * 4);
  if (key !== s.clearKey || s.cams !== s.clearSet || s.vtec !== s.clearVtec) {
    s.clearKey = key; s.clearSet = s.cams; s.clearVtec = s.vtec;
    s.clearIn = minClearance(e, 'in', s.cams.in, s.inAdv).mm;
    s.clearEx = minClearance(e, 'ex', s.vtec && s.cams.exHi ? s.cams.exHi : s.cams.ex, s.exAdv).mm;
  }
}

/** Numbers for the cam card, at the given live phases. */
export function camReport(e: EnginePreset, set: CamSet, exh: Lobe, inAdv: number, exAdv: number) {
  const i = events(set.in, inAdv), x = events(exh, exAdv);
  return {
    ivo: 360 - i.open, ivc: i.close - 540, evo: 180 - x.open, evc: x.close - 360,   // ° BTDC, ABDC, BBDC, ATDC
    inOpen: i.open, inClose: i.close, exOpen: x.open, exClose: x.close,
    inDur: dur050(set.in), exDur: dur050(exh), overlap: x.close - i.open,
    lsa: ((set.in.cl - inAdv - 360) + (360 - exh.cl + exAdv)) / 2,                  // cam degrees
  };
}

const overlapOf = (set: CamSet, lab: CamLab) => events(set.ex, lab.exPhase).close - events(set.in, lab.inPhase).open;
/** Idle lope for the audio: the engine's own, plus what the lab's extra overlap adds. */
export function idleLope(e: EnginePreset, lab: CamLab) {
  if (!e.cam || isStockCam(lab)) return e.sound.lope;
  return Math.max(0, Math.min(0.9, e.sound.lope + (overlapOf(camSet(e, lab), lab) - overlapOf(stockSet(e), STOCK_LAB)) / 70));
}
