import type { EnginePreset, SimState } from '../types/engine.ts';
import { canPop } from './drivetrain.ts';

const AMBIENT = 20, WARM_COOLANT = 90, WARM_OIL = 95;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
/** 1 = stone cold (20 °C) .. 0 = at operating temperature (88 °C and up). */
export const coldness = (c: number) => clamp01((88 - c) / 68);

/** How the bearings are fed: only a pumped system has a pressure to show. */
export const oilFeed = (e: EnginePreset): 'pump' | 'splash' | 'premix' => e.twoStroke ? 'premix' : e.verticalShaft ? 'splash' : 'pump';

/** Oil pressure, bar: the pump pushes a flow ∝ rpm through bearings that resist with the oil's viscosity, up to the relief valve. */
export function oilPressure(e: EnginePreset, rpm: number, oilC: number) {
  if (e.electric || oilFeed(e) !== 'pump') return 0;
  const relief = e.redline > 8000 ? 6.2 : 5.2, thick = Math.exp(-(oilC - WARM_OIL) / 28) ** 0.4;
  return relief * Math.tanh((1.35 * (rpm / e.idle) * thick) / relief);
}

/** Highest rpm the variable tach allows with oil at this temperature: opens up to the redline by 90 °C. */
export const warnRpm = (e: EnginePreset, oilC: number) => e.redline * (0.55 + 0.45 * clamp01((oilC - AMBIENT) / 70));

/** Overnight in a 20 °C garage. */
export function coldSoak(s: SimState) { s.coolantC = s.oilC = s.headerC = s.chargeC = s.egtC = AMBIENT; s.warming = false; }

/** Coolant and the slower oil. Shortcut: warm-up runs about ten times faster than in a real car, use real rates if a drive cycle is ever simulated. */
function fluids(s: SimState, e: EnginePreset, dt: number) {
  if (s.warming) {                                                         // the Warm up button: both at temperature in about four seconds
    s.coolantC += Math.min(WARM_COOLANT + 1 - s.coolantC, 24 * dt); s.oilC += Math.min(WARM_OIL + 1 - s.oilC, 19 * dt);
    if (s.coolantC >= WARM_COOLANT && s.oilC >= WARM_OIL) s.warming = false;
    return;
  }
  const work = s.throttle * (s.rpm / e.redline);
  if (s.running) {
    s.coolantC += (WARM_COOLANT + 6 * work - s.coolantC) * Math.min(1, dt * (0.03 + 0.05 * work));
    s.oilC += (WARM_OIL + 25 * work - s.oilC) * Math.min(1, dt * (0.012 + 0.03 * work));
  } else { s.coolantC += (AMBIENT - s.coolantC) * dt * 0.0025; s.oilC += (AMBIENT - s.oilC) * dt * 0.0015; }
}

/**
 * Heat soak with inertia: the header / turbine metal follows EGT (fast warm-up under load, slow cool at idle),
 * the charge air heats with boost and soaks under sustained pulls. Flames: rich overrun, limiter and 2-step.
 */
export function thermalStep(s: SimState, e: EnginePreset, dt: number, e85: boolean) {
  fluids(s, e, dt);
  s.oilBar += (oilPressure(e, s.rpm, s.oilC) - s.oilBar) * Math.min(1, dt * 5);
  // water vapour condenses in a cold exhaust; heat and a strong gas flow clear it
  const mist = s.running ? clamp01((50 - s.coolantC) / 15) * clamp01(1.15 - 1.6 * s.throttle) : 0;
  s.vapor += (mist - s.vapor) * Math.min(1, dt * 1.5);

  const target = s.running || s.rpm > 50 ? s.egtC * 0.95 : 25;
  s.headerC += (target - s.headerC) * Math.min(1, dt * (target > s.headerC ? 0.35 : 0.05));
  const charge = 25 + Math.max(0, s.boostBar) * 38 + s.throttle * (s.rpm / e.redline) * 10 - (e85 ? 12 : 0);
  s.chargeC += (charge - s.chargeC) * Math.min(1, dt * (charge > s.chargeC ? 0.12 : 0.05));
  // unburnt fuel lighting in the hot exhaust
  const hot = Math.min(1, Math.max(0, (s.headerC - 350) / 400));
  const overrun = s.running && s.throttle < 0.08 && s.rpm > e.redline * 0.5 && !e.diesel && canPop(s, e);
  let lit = 0;
  if (overrun) lit = hot * (0.25 + e.sound.crackle * 0.75);
  if (s.running && (s.limiter || s.launch)) lit = Math.max(lit, 0.4 + 0.6 * hot);
  s.flame = Math.max(lit * (0.6 + 0.4 * Math.random()), s.flame - dt * 4);
  // diesel smoke on a hard tip-in (fuel arrives before the turbo does)
  if (e.diesel && s.running && s.throttle > 0.6 && s.boostBar < 1.2) s.soot = Math.min(1, s.soot + dt * 3 * s.throttle);
  else s.soot = Math.max(0, s.soot - dt * 0.8);
}
