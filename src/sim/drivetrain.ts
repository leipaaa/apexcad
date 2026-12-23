import type { BoxId, EnginePreset, Gearbox, SimState, Tune } from '../types/engine.ts';
import { defaultEcu } from './fuelEcu.ts';
import { startersOf } from './starter.ts';
import { STOCK_LAB } from './valvetrain.ts';

/**
 * Transmission profiles for Road Load. A preset's own `gearbox` is its "Factory" box; without one it falls back
 * to the profile that fits it. Ratios of the generic profiles are representative, not one specific car.
 */
export const PROFILES: Record<Exclude<BoxId, 'factory' | 'custom' | 'ev' | 'mower'>, Gearbox> = {
  hothatch: { label: 'Hot Hatch 6MT', ratios: [3.5, 2.1, 1.45, 1.1, 0.9, 0.75], final: 3.9, tyreM: 0.32, kg: 1350, cd: 0.33, area: 2.2, crr: 0.015, eta: 0.9, shiftS: 0.26 },
  gt: { label: 'Sports GT 6MT', ratios: [3.36, 2.07, 1.43, 1.0, 0.84, 0.56], final: 3.42, tyreM: 0.34, kg: 1550, cd: 0.3, area: 2.05, crr: 0.012, eta: 0.9, shiftS: 0.26 },
  superbike: { label: 'Superbike 6-speed', ratios: [2.6, 2.0, 1.7, 1.5, 1.35, 1.25], final: 4.2, tyreM: 0.31, kg: 280, cd: 0.6, area: 0.6, crr: 0.015, eta: 0.92, shiftS: 0.08 },
  diesel: { label: 'Heavy Diesel 6AT', ratios: [3.75, 2.0, 1.34, 1.0, 0.77, 0.63], final: 3.73, tyreM: 0.41, kg: 3500, cd: 0.45, area: 3.7, crr: 0.011, eta: 0.85, shiftS: 0.3 },
};

export const BOX_LABEL: Record<BoxId, string> = {
  factory: 'Factory', hothatch: PROFILES.hothatch.label, gt: PROFILES.gt.label, superbike: PROFILES.superbike.label,
  diesel: PROFILES.diesel.label, ev: 'Direct EV single-speed', mower: 'Utility / mower direct', custom: 'Custom ratios',
};

/** The profile an engine gets when the user has not picked one. */
export function defaultBox(e: EnginePreset): BoxId {
  if (e.electric) return 'ev';
  if (e.verticalShaft || e.jet || e.displacementCc < 100) return 'mower';   // nothing to shift: a blade, a chain, one buggy gear, a fan
  if (e.gearbox) return 'factory';
  if (e.diesel) return 'diesel';
  return e.peakHp > 380 ? 'gt' : 'hothatch';
}

/** The gearbox an engine drives in Road Load, or null where shifting makes no sense (EV single-speed, mower blade). */
export function gearboxOf(e: EnginePreset, t?: Pick<Tune, 'box' | 'custom'>): Gearbox | null {
  if (e.electric) {
    // a multi-speed rear axle shifts like a gearbox; its ratios are already overall
    const m = e.electric;
    return m.gears ? { label: 'Rear 2-speed, front single-speed', ratios: m.gears, final: 1, tyreM: m.wheelRadiusM, kg: m.vehicleKg, cd: m.cd, area: m.frontalM2, shiftS: 0.35 } : null;
  }
  const box = !t || t.box === 'factory' ? defaultBox(e) : t.box;
  if (box === 'ev' || box === 'mower') return null;
  if (box === 'custom' && t) return t.custom;
  if (box === 'factory') return e.gearbox!;
  if (box === 'custom') return e.gearbox ?? PROFILES.hothatch;
  return PROFILES[box];
}

/** Engine rpm the wheels would force in a gear at a road speed. */
export const wheelRpm = (gb: Gearbox, gear: number, v: number) => (v / gb.tyreM) * gb.ratios[gear - 1] * gb.final * 60 / (2 * Math.PI);

// ---- exhaust pops, to taste: how open the throttle must have been and for how long (s), and how long afterwards a shift or an overrun may still pop (s)
const POP_THROTTLE = 0.4, POP_LOAD_S = 0.15, POP_SHIFT_S = 0.4, POP_OVERRUN_S = 2;
/** Below this speed there is too little fuel and heat in the pipe to light. */
export const popRpm = (e: EnginePreset) => Math.max(2500, e.idle * 2, e.redline * 0.4);
/** Remember the last real pull. Idling, blipping at low revs or changing gear off the throttle never arms a pop. */
export function popStep(s: SimState, e: EnginePreset, dt: number) {
  s.loadT = s.running && s.throttle > POP_THROTTLE && s.rpm > popRpm(e) ? s.loadT + dt : 0;
  s.popT = !s.running ? 0 : s.loadT >= POP_LOAD_S ? POP_OVERRUN_S : Math.max(0, s.popT - dt);
}
/** May the exhaust pop right now? `within` = seconds since the pull ended. */
export const canPop = (s: SimState, e: EnginePreset, within = POP_OVERRUN_S) => s.popT > POP_OVERRUN_S - within && s.rpm > popRpm(e);

/** Request a gear. Refuses a downshift that would over-rev the engine. Returns whether it was accepted. */
export function shiftTo(s: SimState, e: EnginePreset, gear: number, t?: Pick<Tune, 'box' | 'custom'>) {
  const gb = gearboxOf(e, t);
  if (!gb || gear < (e.electric ? 1 : 0) || gear > gb.ratios.length || gear === s.gear) return false;
  if (gear > 0 && wheelRpm(gb, gear, s.speedMs) > e.redline * 1.04) return false;
  if (gear > s.gear && s.gear > 0 && !e.electric) {
    if (canPop(s, e, POP_SHIFT_S)) s.shiftPop++;    // spark cut in the middle of a pull lights fuel in the header
    if (s.boostBar > 0.3) s.bovEvent++;
  }
  s.gear = gear; s.shiftT = e.electric ? 0 : gear === 0 || s.speedMs < 0.3 ? 0 : gb.shiftS ?? 0.22;
  return true;
}

/** Auto-shift: up near the limiter, down when a pull drops below the torque band. */
export function autoShift(s: SimState, e: EnginePreset, t: Tune) {
  const gb = gearboxOf(e, t);
  if (!gb || s.shiftT > 0 || s.clutchT > 0) return;
  if (e.electric) {
    // 1st for launches and hard pulls at town speed, 2nd for everything else
    if (s.gear === 1 && s.rpm > e.redline * 0.9) shiftTo(s, e, 2, t);
    else if (s.gear === 2 && (s.speedMs < 1 || (s.throttle > 0.8 && wheelRpm(gb, 1, s.speedMs) < e.redline * 0.6))) shiftTo(s, e, 1, t);
    return;
  }
  if (s.gear === 0 && s.throttle > 0.3 && s.speedMs < 1) { shiftTo(s, e, 1, t); return; }
  if (s.gear > 0 && s.gear < gb.ratios.length && s.rpm > e.redline * 0.96 && s.throttle > 0.2) shiftTo(s, e, s.gear + 1, t);
  else if (s.gear > 1 && s.throttle > 0.6 && s.rpm < e.redline * 0.42 && wheelRpm(gb, s.gear - 1, s.speedMs) < e.redline * 0.9) shiftTo(s, e, s.gear - 1, t);
}

/** 0–100 / 0–200 km/h timer: arms at standstill in 1st (or an EV) once the throttle passes 50 %. */
export function sprint(s: SimState, e: EnginePreset, dt: number) {
  const kmh = s.speedMs * 3.6;
  if (s.sprintT < 0) {
    if (kmh < 1 && s.throttle > 0.5 && (s.gear === 1 || e.electric) && !s.brake) { s.sprintT = 0; s.t100 = 0; s.t200 = 0; }
    return;
  }
  s.sprintT += dt;
  if (!s.t100 && kmh >= 100) s.t100 = s.sprintT;
  if (!s.t200 && kmh >= 200) s.t200 = s.sprintT;
  if (kmh < 0.5 && s.sprintT > 0.5 || s.t200 || s.sprintT > 60) s.sprintT = -1;
}

/** Factory settings for an engine: its own gearbox, stock ECU map, stock exhaust. */
export function defaultTune(e: EnginePreset): Tune {
  const box = defaultBox(e);
  const gb = gearboxOf(e, { box, custom: PROFILES.hothatch }) ?? PROFILES.hothatch;
  return {
    mode: e.electric?.gears ? 'road' : 'free', box, custom: { ...gb, label: 'Custom', ratios: [...gb.ratios] },
    autoShift: !!e.electric?.gears, launchOn: !!e.electric?.normalKw, evSound: 0, launchRpm: Math.round(e.peakNmRpm[0] * 0.85 / 100) * 100, dynoRpm: e.peakNmRpm[0],
    ...defaultEcu(e), exhaustMode: 0, uel: e.layout === 'F' && e.cylinders === 4, flutter: false,
    cam: STOCK_LAB, starter: startersOf(e)[0], flywheel: 1,
  };
}
