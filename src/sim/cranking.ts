import type { CylinderGeom, EnginePreset, SimState } from '../types/engine.ts';
import { pinDistance } from './kinematics.ts';
import { firePhase } from './rotary.ts';
import { coldness } from './thermals.ts';
import { crankTarget, isCord, pullTime, starterOf, stepStarter } from './starter.ts';
import { startJet, stopJet } from './turbofan.ts';
import type { Tune } from '../types/engine.ts';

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
  0.2 * Math.min(1, e.displacementCc / 160) + ((0.45 + 0.3 * rpm / 1000) * (1 + 0.8 * cold) * P0 * e.displacementCc * 1e-6) / (e.twoStroke || e.rotary ? 2 * Math.PI : 4 * Math.PI);

/**
 * Rotating inertia at the crank, kg·m²: the flywheel and clutch (calibrated per engine in data/engines.ts), the crank's own webs,
 * and half of the reciprocating mass at the crank radius. `weight` is the flywheel weight slider.
 */
export function crankInertia(e: EnginePreset, weight = 1) {
  const f = e.flywheel ?? { kg: 6 + e.displacementCc / 700, rMm: 130 }, cc = e.displacementCc, r = (e.rotary ? e.rotary.eccMm : e.strokeMm / 2) / 1000;
  const crank = 0.5 * 0.007 * cc * (0.9 * r) ** 2, recip = 0.5 * 0.0009 * cc * r * r;
  return 0.7 * f.kg * (f.rMm / 1000) ** 2 * weight + crank + recip;
}

const cranked = (e: EnginePreset) => 0.75 * Math.max(1, 200 / crankTarget(e));
/** Turn the key, or pull the cord. An engine still spinning fast enough relights by itself. `once` = a single pull by hand. */
export function startEngine(s: SimState, e: EnginePreset, t?: Tune, once = false) {
  if (e.jet) return startJet(s);
  if (s.running || s.starter) return;
  if (e.electric || s.rpm > e.idle * 0.6) { s.running = true; s.runT = 1; if (e.electric) { s.starterT = 0; s.startEvt++; } return; }
  const cold = coldness(s.coolantC);
  s.starter = true; s.starterT = 0; s.startEvt++;
  s.crankT = e.glow ? 0.9 + 0.5 * cold : cranked(e) + 0.75 * cold;
  // cold engines cough on the first pull and catch on the second
  if (isCord(starterOf(e, t))) s.tugs = once ? 1 : cold > 0.4 && !s.yanks ? 2 : 1;
}
export function stopEngine(s: SimState) {
  if (s.jet) return stopJet(s);
  s.running = s.starter = s.restart = false; s.tugs = s.yanks = 0;
}

/** Fuel off and slower than a fast idle: the angle-resolved model takes over. */
export const isLow = (s: SimState, e: EnginePreset) => !s.running && !e.electric && !e.jet && (s.starter || s.rpm < e.idle * 1.2);

/** Advance speed and angle by `dt` of engine time; returns the crank degrees turned (negative while it rocks back). */
export function stepLow(s: SimState, e: EnginePreset, cyls: CylinderGeom[], dt: number, tune: Tune) {
  const g = gasTable(e, cyls), J = crankInertia(e, tune.flywheel), cold = coldness(s.oilC), kind = starterOf(e, tune), cord = isCord(kind);
  const drive = stepStarter(s, e, tune, dt), top = crankTarget(e) * (cord ? 1.9 : e.glow ? 1.08 : e.diesel ? 1.12 : e.rotary ? 1.1 + 0.1 * e.cylinders : e.cylinders > 4 ? 1.3 : e.cylinders < 3 ? 0.9 : e.displacementCc < 1100 ? 0.95 : 1.18);
  const pull = drive * (g.peak * (cord ? 2.2 : 1.25) + (e.glow ? 9 : 4.2) * drag(e, crankTarget(e), cold));
  let w = s.rpm < 1 && !s.w ? 0 : Math.sign(s.w || 1) * (s.rpm * 2 * Math.PI) / 60, turned = 0, left = dt;
  s.reactNm = 0;
  while (left > 1e-9) {
    const h = Math.min(left, 0.002, (1.5 * DEG) / Math.max(0.5, Math.abs(w))); left -= h;
    const rpm = (Math.abs(w) * 60) / (2 * Math.PI), i = ((Math.floor(s.theta + turned) % 720) + 720) % 720;
    // the charge leaks past the rings once the crank hardly moves; the manifold is back at atmospheric pressure by then
    s.seal = drive || rpm > 90 ? Math.min(1, s.seal + h * 8) : s.seal * Math.exp(-h / 0.3);
    const trap = 1 + Math.min(0, s.mapBar), [a, b] = w < 0 ? [LOSS, 1] : [1, LOSS];
    const gas = s.seal * (trap * (a * g.squeeze[i] + b * g.push[i]) - g.atm[i]);
    // series-wound starter behind a one-way clutch: strongest when it is slowed down, no push once the crank outruns it
    const motor = pull ? Math.max(0, pull * (1 - rpm / top)) : 0;
    const f = drag(e, rpm, cold), push = gas + motor;
    s.reactNm = push;                                    // standing still, the oil film is gone and the parts grip twice as hard
    if (Math.abs(w) < 1.2 && Math.abs(push) <= 2 * f) { w = 0; if (!drive && s.seal > 0.02) continue; break; }
    const next = w + (push / J) * h, slow = (f / J) * h;
    w = Math.abs(next) <= slow ? 0 : next - Math.sign(next) * slow;
    turned += (w * h) / DEG;
  }
  s.w = w; s.rpm = (Math.abs(w) * 60) / (2 * Math.PI);
  const fire = () => { s.starter = false; s.running = true; s.runT = 0; s.w = 0; s.reactNm = 0; s.yanks = s.tugs = 0; };
  if (s.starter && cord) {
    const { out, back } = pullTime(e);
    // it lights near the end of the last pull, or not at all when a cold engine gets only one
    if (s.starterT >= out * 0.85 && s.tugs === 1 && (coldness(s.coolantC) < 0.4 || s.yanks > 0)) fire();
    else if (s.starterT >= out + back) {
      s.yanks++;
      if (--s.tugs > 0) { s.starterT = 0; s.startEvt++; } else s.starter = false;
    }
  } else if (s.starter) {
    if (drive) s.crankT -= dt;
    if (s.crankT <= 0) fire();
  } else if (s.restart && s.rpm === 0 && dt > 0) { s.restart = false; startEngine(s, e, tune); }
  return turned;
}
