import type { CylinderGeom, EnginePreset } from '../types/engine';

/** Angle between the crankpins of cylinders that face each other in the same row, 0..180° (0 = one shared pin). */
export function pinSplits(e: EnginePreset, cyls: CylinderGeom[]) {
  const l = cyls.filter(c => c.bankDeg < 0).sort((a, b) => a.row - b.row), r = cyls.filter(c => c.bankDeg > 0).sort((a, b) => a.row - b.row);
  return e.layout === 'V' || e.layout === 'F' ? l.map((c, i) => { const d = wrap(c.pinDeg - r[i].pinDeg, 360); return Math.min(d, 360 - d); }) : [];
}

export const DEG = Math.PI / 180;
export const wrap = (a: number, m: number) => ((a % m) + m) % m;

/**
 * Per-cylinder geometry from the firing schedule.
 * Cylinder i reaches compression TDC at crank angle F_i. Its piston is at TDC when the crankpin points
 * up its bank axis, i.e. θ + pin − bank ≡ 0 (mod 360). Solving gives pin = bank − F_i, so the crank throws
 * are derived from (and always consistent with) the firing order — no hand-entered throw table to drift.
 */
export function buildCylinders(e: EnginePreset): CylinderGeom[] {
  const n = e.cylinders;
  const iv = e.firingIntervals ?? Array(n).fill(720 / n);
  const firing = new Array<number>(n);
  let acc = 0;
  e.firingOrder.forEach((cyl, k) => { firing[cyl - 1] = acc; acc += iv[k]; });
  return Array.from({ length: n }, (_, i) => ({
    index: i, number: i + 1, bankDeg: e.bankOf[i], row: e.rowOf[i],
    firingDeg: firing[i], pinDeg: wrap(e.bankOf[i] - firing[i], 360), twoStroke: e.twoStroke,
  }));
}

/** 4-stroke phase φ ∈ [0,720): 0 = compression TDC (spark), 180 BDC power, 360 exhaust TDC/overlap, 540 BDC intake. */
export const cyclePhase = (theta: number, c: CylinderGeom) => c.twoStroke ? twoStrokePhase(wrap(theta - c.firingDeg, 360)) : wrap(theta - c.firingDeg, 720);

/**
 * Two-stroke: one 360° revolution maps onto the four phase bands so colours and labels still read —
 * power to exhaust port opening (~110° ATDC), blowdown, transfer / scavenge around BDC, then compression.
 */
const TS: [number, number][] = [[0, 0], [110, 180], [180, 360], [250, 540], [360, 720]];
function twoStrokePhase(a: number) {
  for (let i = 1; i < TS.length; i++) if (a <= TS[i][0]) {
    const [a0, p0] = TS[i - 1], [a1, p1] = TS[i];
    return p0 + ((a - a0) / (a1 - a0)) * (p1 - p0);
  }
  return 0;
}

/** Piston crank angle from its own TDC (deg); identical to φ mod 360. */
export const pistonAlpha = (theta: number, c: CylinderGeom) => wrap(theta + c.pinDeg - c.bankDeg, 360);

/** Wrist-pin distance from crank centreline along the bore axis. */
export function pinDistance(alphaDeg: number, r: number, L: number) {
  const a = alphaDeg * DEG, s = Math.sin(a);
  return r * Math.cos(a) + Math.sqrt(L * L - r * r * s * s);
}

/** Conrod tilt β (rad) — sin β = r sin α / L. */
export const rodAngle = (alphaDeg: number, r: number, L: number) => Math.asin((r * Math.sin(alphaDeg * DEG)) / L);

/** Instantaneous piston speed (m/s, + = toward crank) for ω in rad/s, r & L in metres. */
export function pistonVelocity(alphaDeg: number, omega: number, r: number, L: number) {
  const a = alphaDeg * DEG, s = Math.sin(a), c = Math.cos(a);
  return omega * r * (s + (r * s * c) / Math.sqrt(L * L - r * r * s * s));
}

export type Stroke = 'power' | 'exhaust' | 'intake' | 'compression';
export const strokeOf = (phi: number): Stroke =>
  phi < 180 ? 'power' : phi < 360 ? 'exhaust' : phi < 540 ? 'intake' : 'compression';

export const PHASE_COLORS: Record<Stroke, string> = {
  intake: '#34D399', compression: '#F59E0B', power: '#FF6B1A', exhaust: '#A8A29E',
};

/** Chamber gas "heat" 0..1 used for colour intensity (rises toward TDC on compression, peaks after spark). */
export function chamberHeat(phi: number) {
  if (phi < 180) return Math.max(0, 1 - phi / 200);
  if (phi >= 540) return ((phi - 540) / 180) * 0.6;
  return 0;
}
