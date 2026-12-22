import type { EnginePreset, Tune } from '../types/engine.ts';
import { buildCylinders } from './kinematics.ts';
import { defaultTune } from './drivetrain.ts';
import { newSimState, stepPhysics } from './physics.ts';

/** Factory figures for the head-to-head panel; null = the figure has no meaning for this engine ("n/a"). */
export interface CompareFigures {
  hp: number | null; nm: number | null; redline: number;
  thrustKn: number | null;
  hpPerL: number | null;
  pistonMs: number | null;   // mean piston speed at redline
  t100: number | null;       // simulated 0-100 km/h, s
}

const DT = 0.004;            // the step App.tsx runs the physics at

/** Factory car, full throttle, auto-shift; piston and rotary cars leave from the 2-step. Null without a car of its own, or if it never gets to 100. */
function sprint100(e: EnginePreset): number | null {
  if (e.jet || (!e.electric && !e.gearbox)) return null;
  const tune: Tune = { ...defaultTune(e), mode: 'road', autoShift: true, launchOn: true };
  const ind = { kind: e.stockInduction, boostBar: e.stockBoostBar }, cyls = buildCylinders(e), s = newSimState(e);
  s.throttle = 1;
  if (!e.electric) {
    s.brake = true;
    for (let t = 0; t < 2; t += DT) stepPhysics(s, e, ind, cyls, DT, tune);
    s.brake = false;
  }
  for (let t = 0; t < 60 && !s.t100; t += DT) stepPhysics(s, e, ind, cyls, DT, tune);
  return s.t100 || null;
}

const cache = new WeakMap<EnginePreset, CompareFigures>();

export function compareFigures(e: EnginePreset): CompareFigures {
  let f = cache.get(e);
  if (!f) {
    f = {
      hp: e.jet ? null : e.peakHp, nm: e.jet ? null : e.peakNm, redline: e.redline, thrustKn: e.jet?.thrustKn ?? null,
      hpPerL: e.electric || e.jet ? null : e.peakHp / (e.displacementCc / 1000),
      pistonMs: e.electric || e.rotary || e.jet ? null : (2 * e.strokeMm * e.redline) / 60000,
      t100: sprint100(e),
    };
    cache.set(e, f);
  }
  return f;
}
