import type { CylinderGeom, EnginePreset, SimState } from '../types/engine.ts';
import { cyclePhase } from './kinematics.ts';

/** Default unbalanced-inertia shake by architecture (0 = silky, 1 = single cylinder). */
export function shakeOf(e: EnginePreset) {
  if (e.shake !== undefined) return e.shake;
  if (e.electric || e.jet) return 0;
  if (e.rotary) return 0.02;
  const n = e.cylinders;
  if (n === 1) return 1;
  if (n === 2) return 0.7;
  if (n === 3) return 0.3;
  if (n === 4) return e.layout === 'F' ? 0.08 : 0.18;
  if (n === 5) return 0.15;
  if (n === 6) return e.layout === 'I' ? 0 : 0.1;
  if (n === 8) return 0.12;
  if (n === 10) return 0.08;
  return 0;
}

export interface Mount { roll: number; rv: number; pitch: number; lift: number }
export const newMount = (): Mount => ({ roll: 0, rv: 0, pitch: 0, lift: 0 });

/**
 * Elastic engine mounts. Reaction torque twists the block about the crank (spring-damper, ~5 Hz, light damping so
 * blips and launches kick and settle); firing pulses add torque ripple (summing every cylinder's power stroke, so
 * many cylinders cancel by themselves) and unbalanced inertia adds pitch / bounce at crank frequency.
 * Angles in radians, lift as a fraction of the engine height.
 */
export function stepMount(m: Mount, s: SimState, e: EnginePreset, cyls: CylinderGeom[], dt: number) {
  const w0 = 2 * Math.PI * 5, zeta = 0.18;
  const target = Math.max(-1.2, Math.min(1.2, (s.torqueNm + s.reactNm) / Math.max(1, e.peakNm))) * 0.035;
  const n = 4, h = dt / n;
  for (let i = 0; i < n; i++) {
    const a = -w0 * w0 * (m.roll - target) - 2 * zeta * w0 * m.rv;
    m.rv += a * h; m.roll += m.rv * h;
  }
  const on = s.rpm > 30 ? 1 : 0;
  let ripple = 0;
  if (cyls.length && on) {
    for (const c of cyls) { const phi = cyclePhase(s.theta, c); if (phi < 180) ripple += Math.sin(phi * Math.PI / 180); }
    ripple = (ripple - cyls.length * 0.159 * (c0(cyls) ? 2 : 1)) / cyls.length;
  }
  const shake = shakeOf(e) * on, calm = 1 / (1 + s.rpm / 4000);
  const th = (s.theta % 360) * Math.PI / 180;
  const fire = (0.3 + 0.7 * s.throttle) * (s.running ? 1 : 0.3);
  return {
    roll: m.roll + ripple * 0.012 * fire * calm,
    pitch: shake * Math.sin(th) * 0.008 * calm,
    lift: shake * Math.cos(th) * 0.006 * calm,
  };
}
const c0 = (cyls: CylinderGeom[]) => !!cyls[0]?.twoStroke;
