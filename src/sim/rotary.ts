import type { RotarySpec } from '../types/engine';
import type { Stroke } from './kinematics.ts';

/**
 * Wankel kinematics in the housing frame (mm, +y = spark-plug side, ports on −y).
 * The eccentric shaft turns at θ; each rotor turns the same way at θ/3 about an eccentric of throw e, so its three
 * apexes trace the epitrochoid x = e·cos3α + R·cos α, y = e·sin3α + R·sin α. Each face goes intake → compression →
 * power → exhaust once per rotor turn = 1080° of shaft, so each rotor fires once per shaft revolution.
 */
const D = Math.PI / 180;

/** Shaft angle at which rotor k fires, 0..360. */
export const firePhase = (g: RotarySpec, k: number) => g.phases?.[k] ?? k * 180;
/** Eccentric angle of rotor k; it reaches compression TDC (eccentric straight up, 90°) at its firing phase. */
export const rotorShaft = (g: RotarySpec, theta: number, k: number) => theta + 90 - firePhase(g, k);
/** Degrees of shaft since rotor k last fired. */
export const sinceFire = (g: RotarySpec, theta: number, k: number) => (((theta - firePhase(g, k)) % 360) + 360) % 360;
/** Spark-plug positions along the housing's minor-axis side, as fractions of R: leading, trailing and (race) late trailing. */
export const plugXs = (g: RotarySpec) => (g.plugs === 3 ? [-0.2, 0.06, 0.3] : [-0.16, 0.16]);
/** Telescopic trumpets: 1 = fully extended (torque) .. 0 = fully retracted (top end). */
export const trumpetExt = (rpm: number) => 1 - Math.min(1, Math.max(0, (rpm - 4000) / 4500));

export const housingPoint = (g: RotarySpec, a: number): [number, number] =>
  [g.eccMm * Math.cos(3 * a) + g.genRadiusMm * Math.cos(a), g.eccMm * Math.sin(3 * a) + g.genRadiusMm * Math.sin(a)];

export function rotorPose(g: RotarySpec, shaftDeg: number) {
  const t = shaftDeg * D, a = t / 3;
  const cx = g.eccMm * Math.cos(t), cy = g.eccMm * Math.sin(t);
  const apex = [0, 1, 2].map(k => housingPoint(g, a + (k * 2 * Math.PI) / 3));
  return { cx, cy, a, apex };
}

/** Flank bulge (mm): the rotor face is a shallow arc; this keeps it clear of the housing at TDC (selfcheck verifies). */
export const flankBulge = (g: RotarySpec) => g.genRadiusMm * 0.13;

/** Point on the flank between apex i and i+1, s ∈ [0,1] (quadratic arc bulging away from the rotor centre). */
export function flankPoint(g: RotarySpec, pose: ReturnType<typeof rotorPose>, i: number, s: number): [number, number] {
  const p = pose.apex[i], q = pose.apex[(i + 1) % 3];
  const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
  const ox = mx - pose.cx, oy = my - pose.cy, ol = Math.hypot(ox, oy);
  const bx = mx + (ox / ol) * 2 * flankBulge(g), by = my + (oy / ol) * 2 * flankBulge(g);
  const u = 1 - s;
  return [u * u * p[0] + 2 * u * s * bx + s * s * q[0], u * u * p[1] + 2 * u * s * by + s * s * q[1]];
}

/**
 * Which stroke the chamber on face i is in. The face's direction from the housing centre sweeps the housing once per
 * rotor turn: bottom → right is intake, right → top compression, top → left power, left → bottom exhaust.
 */
export function faceStroke(pose: ReturnType<typeof rotorPose>, i: number): { stroke: Stroke; phase: number } {
  const dir = pose.a + (i * 2 + 1) * (Math.PI / 3);              // face mid-direction
  const deg = (((dir / D + 90) % 360) + 360) % 360;              // 0 at the bottom (overlap TDC), CCW
  const stroke: Stroke = deg < 90 ? 'intake' : deg < 180 ? 'compression' : deg < 270 ? 'power' : 'exhaust';
  return { stroke, phase: deg };
}

/** Apex-seal sliding speed upper bound (m/s): rotor spin plus the eccentric's orbit. */
export const apexSpeed = (g: RotarySpec, rpm: number) => ((rpm * 2 * Math.PI) / 60) * (g.genRadiusMm / 3 + g.eccMm) / 1000;
