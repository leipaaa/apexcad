import type { CamLab, EnginePreset, InductionConfig, InductionKind } from '../types/engine';

const KW_PER_HP = 0.7457;
export const hpFrom = (nm: number, rpm: number) => (nm * rpm) / 9549 / KW_PER_HP;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export const isTurbo = (k: InductionKind) => k === 'turbo' || k === 'twin-turbo' || k === 'quad-turbo';

/**
 * Published torque-curve knots (rpm, Nm) for an engine: the preset's shape below the torque peak (fractions of
 * peak torque, read off manufacturer curves), its peak torque band, the published peak-power point, and a fall-off
 * past redline so power drops after its peak like a real dyno pull.
 */
function knots(e: EnginePreset): [number, number][] {
  const [lo, hi] = e.peakNmRpm;
  const tAtP = Math.min(e.peakNm, (e.peakHp * KW_PER_HP * 9549) / e.peakHpRpm);
  const turbo = isTurbo(e.stockInduction);
  const shape = (e.torqueShape ?? [[e.idle, turbo ? 0.5 : 0.72]]).filter(([r]) => r < lo);
  const pts: [number, number][] = [[Math.min(e.idle, shape[0]?.[0] ?? e.idle) * 0.6, (shape[0]?.[1] ?? 0.7) * 0.85 * e.peakNm]];
  for (const [r, f] of shape) pts.push([r, f * e.peakNm]);
  pts.push([lo, e.peakNm]);
  if (hi > lo) pts.push([hi, e.peakNm]);
  for (const [r, f] of e.torqueShape ?? []) if (r > hi && r < e.peakHpRpm) pts.push([r, f * e.peakNm]);
  if (e.peakHpRpm > hi) pts.push([e.peakHpRpm, tAtP]);
  const end = Math.max(e.redline, e.peakHpRpm) + 500;
  pts.push([end, tAtP * (e.peakHpRpm / end) * 0.9]);
  return pts;
}

/** Monotone cubic (Fritsch–Carlson) through the knots: smooth like a dyno trace, never overshoots a published value. */
function pchip(pts: [number, number][], x: number) {
  const n = pts.length;
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[n - 1][0]) return pts[n - 1][1];
  const d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  m.push(d[n - 2]);
  let i = 0; while (x > pts[i + 1][0]) i++;
  const h = pts[i + 1][0] - pts[i][0], t = (x - pts[i][0]) / h, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * pts[i + 1][1] + (t3 - t2) * h * m[i + 1];
}

/**
 * Electric motor: full torque from standstill to base speed (current limit), constant power above it (voltage limit,
 * field weakening), then power tapering toward top speed as field weakening runs out.
 */
function motorTorque(e: EnginePreset, rpm: number) {
  const base = e.peakHpRpm, max = e.electric!.maxRpm;
  if (rpm <= base) return e.peakNm;
  const t = (e.peakNm * base) / rpm;
  if (e.electric!.holdPower) return t;
  const knee = base * 2;
  return rpm <= knee ? t : t * (1 - 0.45 * ((rpm - knee) / (max - knee)) ** 1.5);
}

const knotCache = new WeakMap<EnginePreset, [number, number][]>();
/** Stock torque (Nm) at rpm along the engine's published curve. */
export function stockTorque(e: EnginePreset, rpm: number) {
  if (e.electric) return motorTorque(e, rpm);
  if (e.jet) return e.peakNm * Math.min(1.1, rpm / e.redline) ** 1.75;      // fan power ∝ speed^2.75
  let k = knotCache.get(e);
  if (!k) { k = knots(e); knotCache.set(e, k); }
  // between the torque band and the power peak the engine holds its rated power, never more
  const kw = Math.max(e.peakHp * KW_PER_HP, (e.peakNm * e.peakNmRpm[1]) / 9549);
  return Math.max(0, Math.min(pchip(k, rpm), (kw * 9549) / rpm));
}

export const isBlower = (k: InductionKind) => k === 'roots-sc' || k === 'twin-screw-sc';

/** Steady-state boost (bar) an induction setup reaches at full throttle and given rpm. */
export function boostAt(e: EnginePreset, ind: InductionConfig, rpm: number) {
  const red = e.redline;
  switch (ind.kind) {
    case 'NA': return 0;
    case 'roots-sc': case 'twin-screw-sc': return ind.boostBar * (0.82 + 0.18 * Math.min(1, rpm / red));
    case 'centrifugal-sc': return ind.boostBar * Math.min(1, (rpm / red) ** 2);
    default: {
      // bigger engines spool sooner; twin/quad (sequential) spool earlier than a single
      const seq = ind.kind === 'turbo' ? 1 : 0.8;
      const start = red * 0.22 * seq, full = red * (0.36 + ind.boostBar * 0.06) * seq;
      return ind.boostBar * smooth((rpm - start) / (full - start));
    }
  }
}

/**
 * Torque effect of a cam change: longer events and more lift move the curve up the rev range (fuller top, softer
 * bottom); closing the intake earlier (advance) does the opposite.
 * shortcut: tuned rules of thumb, not gas dynamics; replace with a filling model if exact numbers are ever needed.
 */
function camEffect(e: EnginePreset, lab: CamLab, rpm: number) {
  const d = (lab.inDur + lab.exDur) / 60, l = lab.lift - 1, x = rpm / e.redline;
  return {
    rpm: rpm / (1 + 0.07 * d + 0.06 * l),
    mult: (1 + 0.2 * d * (x - 0.55)) * (1 + l * x * (l < 0 ? 0.5 : 0.22)) * (1 - (0.12 * lab.inPhase - 0.05 * lab.exPhase) / 25 * (x - 0.5)),
  };
}

/** Share of the torque a belt-driven supercharger takes to turn. */
const parasitic = (e: EnginePreset, k: InductionKind, rpm: number) => k === 'roots-sc' ? 0.06 : k === 'twin-screw-sc' ? 0.045 : k === 'centrifugal-sc' ? 0.035 * (rpm / e.redline) : 0;

/** Torque with an arbitrary induction setup: back out the stock boost to an NA baseline, then apply the new one. */
export function torqueWith(e: EnginePreset, ind: InductionConfig, rpm: number, boostBar?: number, lab?: CamLab) {
  const stockB = boostAt(e, { kind: e.stockInduction, boostBar: e.stockBoostBar }, rpm);
  const fx = lab && e.cam ? camEffect(e, lab, rpm) : null;
  const na = (fx ? stockTorque(e, fx.rpm) * fx.mult : stockTorque(e, rpm)) / (1 + stockB * 0.78);
  const b = boostBar ?? boostAt(e, ind, rpm);
  // the published curve already carries the stock blower's drive loss, so only a different one changes it
  return na * (1 + b * 0.78) * ((1 - parasitic(e, ind.kind, rpm)) / (1 - parasitic(e, e.stockInduction, rpm)));
}

export interface DynoCurve { rpm: Float32Array; nm: Float32Array; hp: Float32Array; boost: Float32Array; maxHp: number; maxNm: number }

export function sweep(e: EnginePreset, ind: InductionConfig | null, points = 120, lab?: CamLab): DynoCurve {
  const top = e.redline, lo = Math.min(e.idle, top * 0.3);
  const c: DynoCurve = { rpm: new Float32Array(points), nm: new Float32Array(points), hp: new Float32Array(points), boost: new Float32Array(points), maxHp: 0, maxNm: 0 };
  for (let i = 0; i < points; i++) {
    const r = lo + ((top - lo) * i) / (points - 1);
    const nm = ind ? torqueWith(e, ind, r, undefined, lab) : stockTorque(e, r);
    c.rpm[i] = r; c.nm[i] = nm; c.hp[i] = hpFrom(nm, r);
    c.boost[i] = boostAt(e, ind ?? { kind: e.stockInduction, boostBar: e.stockBoostBar }, r);
    c.maxHp = Math.max(c.maxHp, c.hp[i]); c.maxNm = Math.max(c.maxNm, nm);
  }
  return c;
}
