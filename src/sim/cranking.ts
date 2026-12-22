import type { CylinderGeom, EnginePreset, SimState } from '../types/engine.ts';
import { pinDistance } from './kinematics.ts';
import { firePhase } from './rotary.ts';
import { coldness } from './thermals.ts';

/**
 * The crank below idle with no fuel: starter motor, spin-down and the rock back off the last compression.
 * Running engines use the mean torque of physics.ts; here the gas in each cylinder is a spring resolved over crank angle.
 */
interface Gas { squeeze: Float64Array; push: Float64Array; atm: Float64Array; peak: number }
const P0 = 1e5, DEG = Math.PI / 180, LOSS = 0.8;            // share of the compression work an unfired cylinder gives back (heat, blow-by)

const cache = new WeakMap<EnginePreset, Gas>();
/** Crank torque of the trapped gas over 720°, Nm: before TDC, after TDC (per bar absolute trapped), and the atmosphere under the pistons. */
export function gasTable(e: EnginePreset, cyls: CylinderGeom[]): Gas {
  let g = cache.get(e); if (g) return g;
  g = { squeeze: new Float64Array(720), push: new Float64Array(720), atm: new Float64Array(720), peak: 0 };
  const cc = e.displacementCc / e.cylinders, vc = cc / (e.compression - 1), r = e.strokeMm / 2, area = (Math.PI / 4) * e.boreMm ** 2;
  const vol = e.rotary ? (a: number) => vc + (cc * (1 - Math.cos((a * Math.PI) / 270))) / 2 : (a: number) => vc + (area * (r + e.rodMm - pinDistance(a, r, e.rodMm))) / 1000;   // cc
  // degrees before TDC the chamber shuts and after TDC it opens
  const [shut, open] = e.rotary ? [200, 195] : e.twoStroke ? [92, 92] : [140, 130];
  // a rotor has three faces, one compressing every 360° of shaft
  const tdcs = e.rotary ? Array.from({ length: e.cylinders }, (_, k) => firePhase(e.rotary!, k)) : cyls.map(c => c.firingDeg), every = e.rotary || e.twoStroke ? 360 : 720;
  for (const f of tdcs) for (let tdc = f; tdc < f + 720; tdc += every) for (let a = -shut; a < open; a++) {
    const m = a + 0.5, dV = ((vol(m + 0.5) - vol(m - 0.5)) * 1e-6) / DEG, i = ((Math.floor(tdc + a) % 720) + 720) % 720;
    (a < 0 ? g.squeeze : g.push)[i] += P0 * (vol(a < 0 ? shut : open) / vol(m)) ** 1.3 * dV; g.atm[i] += P0 * dV;
  }
  for (let i = 0; i < 720; i++) g.peak = Math.max(g.peak, g.atm[i] - g.squeeze[i] - LOSS * g.push[i]);
  cache.set(e, g); return g;
}

/** Rubbing friction near standstill, Nm: ~0.45 bar of mean pressure warm, more as speed rises and with thick oil. */
const drag = (e: EnginePreset, rpm: number, cold: number) =>
  0.2 + ((0.45 + 0.3 * rpm / 1000) * (1 + 0.8 * cold) * P0 * e.displacementCc * 1e-6) / (e.twoStroke || e.rotary ? 2 * Math.PI : 4 * Math.PI);

export const crankInertia = (e: EnginePreset) => 0.02 + e.displacementCc * 0.00006;   // kg·m²

/** Turn the key. An engine still spinning fast enough relights by itself. */
export function startEngine(s: SimState, e: EnginePreset) {
  if (s.running) return;
  s.starter = false;
  if (e.electric || s.rpm > e.idle * 0.6) { s.running = true; s.runT = 1; return; }
  s.starter = true; s.crankT = 0.75 + 0.75 * coldness(s.coolantC);
}
export function stopEngine(s: SimState) { s.running = s.starter = s.restart = false; }

/** Fuel off and slower than a fast idle: the angle-resolved model takes over. */
export const isLow = (s: SimState, e: EnginePreset) => !s.running && !e.electric && (s.starter || s.rpm < e.idle * 1.2);

/** Advance speed and angle by `dt` of engine time; returns the crank degrees turned (negative while it rocks back). */
export function stepLow(s: SimState, e: EnginePreset, cyls: CylinderGeom[], dt: number) {
  const g = gasTable(e, cyls), J = crankInertia(e), cold = coldness(s.oilC);
  let w = s.rpm < 1 && !s.w ? 0 : Math.sign(s.w || 1) * (s.rpm * 2 * Math.PI) / 60, turned = 0, left = dt;
  s.reactNm = 0;
  while (left > 1e-9) {
    const h = Math.min(left, 0.002, (1.5 * DEG) / Math.max(0.5, Math.abs(w))); left -= h;
    const rpm = (Math.abs(w) * 60) / (2 * Math.PI), i = ((Math.floor(s.theta + turned) % 720) + 720) % 720;
    // the charge leaks past the rings once the crank hardly moves; the manifold is back at atmospheric pressure by then
    s.seal = s.starter || rpm > 90 ? Math.min(1, s.seal + h * 8) : s.seal * Math.exp(-h / 0.3);
    const trap = 1 + Math.min(0, s.mapBar), [a, b] = w < 0 ? [LOSS, 1] : [1, LOSS];
    const gas = s.seal * (trap * (a * g.squeeze[i] + b * g.push[i]) - g.atm[i]);
    // series-wound starter behind a one-way clutch: strongest when it is slowed down, no push once the crank outruns it
    const motor = s.starter ? Math.max(0, (g.peak * 1.1 + 3.2 * drag(e, 250, cold)) * (1 - rpm / 300)) : 0;
    const f = drag(e, rpm, cold), push = gas + motor;
    s.reactNm = push;
    if (Math.abs(w) < 0.4 && Math.abs(push) <= f) { w = 0; if (!s.starter && s.seal > 0.02) continue; break; }
    const next = w + (push / J) * h, slow = (f / J) * h;
    w = Math.abs(next) <= slow ? 0 : next - Math.sign(next) * slow;
    turned += (w * h) / DEG;
  }
  s.w = w; s.rpm = (Math.abs(w) * 60) / (2 * Math.PI);
  if (s.starter) {
    s.crankT -= dt;
    if (s.crankT <= 0) { s.starter = false; s.running = true; s.runT = 0; s.w = 0; s.reactNm = 0; }
  } else if (s.restart && s.rpm === 0 && dt > 0) { s.restart = false; startEngine(s, e); }
  return turned;
}
