import type { CylinderGeom, EnginePreset, SimState } from '../types/engine.ts';
import { cyclePhase, pinDistance, pistonAlpha } from './kinematics.ts';

/**
 * Forces on one piston, N. `gas` pushes the crown down (negative = suction), `inertia` pulls it up, away from the crank,
 * and stretches the rod when nothing pushes back: at TDC on the exhaust stroke it equals `pull`, which grows with rpm².
 */
export interface PistonLoad { gas: number; inertia: number; pull: number; bar: number }

/** Reciprocating mass, kg: piston, pin, rings and the small end. Shortcut: scaled from the bore, no maker publishes it for every engine here; add a preset field if one is ever sourced. */
export const recipKg = (e: EnginePreset) => 860 * (e.boreMm / 1000) ** 3 * (e.diesel ? 1.9 : e.redline > 8500 ? 0.75 : 1);

const burnt = (phi: number) => { const x = (phi + 8) / 55; return x <= 0 ? 0 : 1 - Math.exp(-5 * x * x * x); };       // Wiebe burn, 8° before TDC to ~47° after
interface Cyl { vol(phi: number): number; vc: number; work: number }
const cache = new WeakMap<EnginePreset, Cyl>();
function cylinder(e: EnginePreset): Cyl {
  let c = cache.get(e); if (c) return c;
  const r = e.strokeMm / 2, area = (Math.PI / 4) * e.boreMm ** 2, vc = e.displacementCc / e.cylinders / (e.compression - 1);
  const vol = (phi: number) => vc + (area * (r + e.rodMm - pinDistance(phi, r, e.rodMm))) / 1000;                       // cc
  let work = 0;                                                                                                        // of 1 bar of burn pressure over the power stroke, bar·cc
  for (let p = -8; p < 130; p++) work += burnt(p + 0.5) * (vc / vol(p + 0.5)) ** 1.3 * (vol(p + 1) - vol(p));
  cache.set(e, (c = { vol, vc, work })); return c;
}

export function pistonLoad(s: SimState, e: EnginePreset, cyl: CylinderGeom): PistonLoad {
  const c = cylinder(e), a = pistonAlpha(s.theta, cyl), phi = cyclePhase(s.theta, cyl), fromTdc = phi > 360 && !cyl.twoStroke || cyl.twoStroke && a > 180 ? a - 360 : a;
  const map = Math.max(0.15, 1 + s.mapBar), vd = e.displacementCc / e.cylinders;
  // mean pressure behind the torque the engine makes now, plus what its own friction takes, turned back into a burn pressure
  const turns = e.twoStroke ? 2 : 4, mean = s.running && s.torqueNm > 0 ? (s.torqueNm * turns * Math.PI) / (e.displacementCc * 1e-6) / 1e5 + 1.2 : 0;
  let bar = 1;
  if (cyl.twoStroke ? Math.abs(fromTdc) < 95 : phi < 130 || phi > 580) {
    bar = map * (c.vol(cyl.twoStroke ? 95 : 140) / c.vol(fromTdc)) ** 1.32;
    if (fromTdc > -8 && fromTdc < 130) bar += ((mean * vd) / c.work) * burnt(fromTdc) * (c.vc / c.vol(fromTdc)) ** 1.3;
  } else if (!cyl.twoStroke) bar = phi < 370 ? 1.15 : map;
  const area = (Math.PI / 4) * (e.boreMm / 1000) ** 2, w = (s.rpm * 2 * Math.PI) / 60, r = e.strokeMm / 2000, lam = e.strokeMm / 2 / e.rodMm, F = recipKg(e) * r * w * w, t = (a * Math.PI) / 180;
  return { bar, gas: (bar - 1) * 1e5 * area, inertia: F * (Math.cos(t) + lam * Math.cos(2 * t)), pull: F * (1 + lam) };
}
