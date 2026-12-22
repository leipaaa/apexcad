import type { CamLab, EnginePreset, SimState } from '../types/engine.ts';
import { fuelSystemOf } from './fuelEcu.ts';
import { coldness } from './thermals.ts';
import { idleLope } from './valvetrain.ts';

const lopes = new WeakMap<CamLab, { e: EnginePreset; v: number }>();
/** idleLope, remembered per lab setting: the physics asks for it every step. */
export function lopeOf(e: EnginePreset, lab: CamLab) {
  let c = lopes.get(lab); if (!c || c.e !== e) lopes.set(lab, (c = { e, v: idleLope(e, lab) }));
  return c.v;
}
/** 0..1: how much rougher than stock the Valve Timing Lab's cam idles. */
export const camRough = (e: EnginePreset, lab: CamLab) => Math.max(0, Math.min(1, (lopeOf(e, lab) - e.sound.lope) / 0.45));

/** Speed the idle control aims for: fast idle on a cold EFI engine, a flare for a moment after it catches, and the hunting of a big cam. */
export function idleTarget(s: SimState, e: EnginePreset, rough: number) {
  const fast = fuelSystemOf(e) === 'carb' ? e.idle * 1.1 : e.diesel ? e.idle * 1.35 : Math.max(e.idle * 1.15, Math.min(1600, Math.max(1200, e.idle * 1.6)));
  const cold = coldness(s.coolantC), taper = Math.min(1, cold * 1.6);      // full fast idle up to ~45 °C, gone by 88 °C
  return (e.idle + (fast - e.idle) * taper) * (1 + 0.55 * Math.exp(-s.runT / 0.55)) * (1 + 0.05 * rough * Math.sin(s.runT * 5.2));
}

/** Air the open throttle lets in, 0..1 of what the engine breathes wide open: a faster engine needs a wider throttle for the same filling. */
export const chargeAt = (e: EnginePreset, plate: number, rpm: number) => 1 - (1 - Math.min(1, plate / (0.12 + 0.8 * (rpm / e.redline)))) ** 1.4;

/** Manifold pressure, bar gauge: vacuum behind a shut throttle, 0 at full charge, boost above. Overlap lets exhaust back in, so a race cam pulls less. */
export function manifold(s: SimState, e: EnginePreset, lab: CamLab, charge: number) {
  const depth = e.diesel ? 0.03 : e.twoStroke ? 0.25 : 0.74 - 0.36 * Math.min(1, lopeOf(e, lab) / 0.5);
  const spin = s.rpm / e.idle;
  return -(depth + 0.12 * Math.min(1, Math.max(0, spin - 1.6) / 2) * (depth > 0.3 ? 1 : 0)) * Math.min(1, spin) ** 1.5 * (1 - Math.min(1, charge));
}
