import type { EnginePreset, SimState } from '../types/engine';
import { DEG } from './kinematics';

/** Phase colours for an electric motor's three windings (U, V, W). */
export const PHASE_UVW = ['#E5322D', '#F59E0B', '#34D399'] as const;

/** Rotor mechanical angle (deg) from the shared crank angle θ: an electric rotor turns once per 360°. */
export const rotorDeg = (theta: number) => theta % 360;

/** Electrical angle (rad): the rotor's magnetic field passes a winding pole-pairs times per revolution. */
export const elecAngle = (e: EnginePreset, theta: number) => rotorDeg(theta) * DEG * (e.electric!.poles / 2);

/**
 * Phase currents (normalised, ±1 at peak torque). Field-oriented control keeps the stator current on the q-axis,
 * 90° electrical ahead of the magnets, so torque ∝ current; regen flips the sign.
 */
export function phaseCurrents(e: EnginePreset, s: Pick<SimState, 'theta' | 'torqueNm'>): [number, number, number] {
  const I = s.torqueNm / e.peakNm, th = elecAngle(e, s.theta) + Math.PI / 2;
  return [0, 1, 2].map(k => I * Math.cos(th - (k * 2 * Math.PI) / 3)) as [number, number, number];
}

/**
 * Winding layout: q slots per pole per phase, laid in 60° phase belts A+ C− B+ A− C+ B− (the standard
 * integral-slot distributed winding).
 */
export function slotPhase(i: number, slots: number, poles: number) {
  const q = Math.max(1, Math.round(slots / (poles * 3)));
  const belt = Math.floor(i / q) % 6;
  return { phase: [0, 2, 1, 0, 2, 1][belt], sign: belt % 2 ? -1 : 1 };
}
