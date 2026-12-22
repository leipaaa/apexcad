import type { EnginePreset, FuelId, FuelSystem, SimState, Tune } from '../types/engine.ts';
import { isTurbo } from './dyno.ts';
import { coldness } from './thermals.ts';

/**
 * Fuel and ECU. Lambda λ is what the ECU targets at full load (closed loop λ = 1 at part throttle); true AFR = λ × stoich.
 * Knock is an index relative to the engine's own factory calibration on premium: 1 = detonation threshold.
 */
export const FUELS: Record<FuelId, { label: string; stoich: number; knock: number; power: number; density: number; egt: number }> = {
  regular: { label: 'Regular pump', stoich: 14.7, knock: 0.35, power: 0.97, density: 745, egt: 0 },
  premium: { label: 'Premium pump', stoich: 14.7, knock: 0, power: 1, density: 745, egt: 0 },
  e85: { label: 'E85 flex fuel', stoich: 9.8, knock: -0.45, power: 1.03, density: 781, egt: -60 },
  race: { label: 'Race fuel', stoich: 14.7, knock: -0.3, power: 1.02, density: 720, egt: 0 },
  diesel: { label: 'Ultra-low sulfur diesel', stoich: 14.5, knock: 0, power: 1, density: 832, egt: 0 },
  // nitromethane brings its own oxygen, so more of it goes in and more comes out; the rest is methanol and 10–12 % oil
  nitro20: { label: '20 % nitromethane', stoich: 5.4, knock: -0.12, power: 0.965, density: 865, egt: -20 },
  nitro25: { label: '25 % nitromethane', stoich: 5.1, knock: 0, power: 1, density: 882, egt: 0 },
  nitro30: { label: '30 % nitromethane', stoich: 4.8, knock: 0.18, power: 1.035, density: 899, egt: 20 },
};
/** The fuels an engine can burn, its own first choice on the default tune. */
export const fuelsFor = (e: EnginePreset): FuelId[] => e.diesel ? ['diesel'] : e.glow ? ['nitro20', 'nitro25', 'nitro30'] : ['regular', 'premium', 'e85', 'race'];

export const fuelSystemOf = (e: EnginePreset): FuelSystem => e.fuelSystem ?? 'port';

export const defaultEcu = (e: EnginePreset): Pick<Tune, 'fuel' | 'lambda' | 'timing'> =>
  ({ fuel: e.diesel ? 'diesel' : e.glow ? 'nitro25' : 'premium', lambda: e.diesel ? 1 : isTurbo(e.stockInduction) ? 0.8 : 0.88, timing: 0 });

/** Air mass flow, g/s. Two-strokes and rotaries fill their whole displacement every shaft turn. */
function airGs(e: EnginePreset, rpm: number, boost: number, thr: number) {
  const perRev = e.twoStroke || e.rotary ? 1 : 0.5;
  return (e.displacementCc / 1000) * (rpm / 60) * perRev * 1.18 * (1 + Math.max(-0.6, boost)) * (0.1 + 0.9 * thr) * 0.92;
}

/**
 * One ECU step. Writes λ, knock, fuel flow, injector duty and spark advance to the sim state; returns the torque
 * factor (mixture × timing × fuel × knock) and the EGT offset the mixture and timing cause.
 */
export function ecuStep(s: SimState, e: EnginePreset, t: Pick<Tune, 'fuel' | 'lambda' | 'timing'>, thr: number, stockBoost: number) {
  const fuel = FUELS[fuelsFor(e).includes(t.fuel) ? t.fuel : defaultEcu(e).fuel];
  const load = thr * Math.min(1, s.rpm / Math.max(1, e.idle * 1.2));
  const turbo = isTurbo(e.stockInduction) || s.boostBar > 0.1;
  const overrun = s.overrun;
  const wot = Math.min(1, Math.max(0, (thr - 0.6) / 0.3));
  let mult = 1, egt = 0;
  if (e.diesel) {
    s.lambda = overrun ? 9.99 : 1.15 + 2.4 * (1 - thr) ** 1.5;          // lean at light load, rich-ish at full fuel
    s.knock = 0; s.knockMargin = 1;
    s.sparkBtdc = 4 + 10 * (s.rpm / e.redline);                          // start of injection
    egt = 160 * thr;
  } else {
    // a cold engine runs rich until the closed loop takes over
    s.lambda = overrun ? 9.99 : Math.min(1 - 0.14 * coldness(s.coolantC), 1 + (t.lambda - 1) * wot);
    const lam = Math.min(1.3, s.lambda);
    const fLam = 1 - 1.8 * (lam - 0.87) ** 2;
    const adv = t.timing;
    const fTime = 1 - 0.0011 * Math.min(adv, 0) ** 2 - 0.0004 * Math.max(adv, 0) ** 2 + 0.004 * Math.max(adv, 0);
    const kIdx = load ** 1.5 * (1.15 - 0.3 * s.rpm / e.redline)
      * (0.45 + fuel.knock + 0.045 * adv + Math.max(0, lam - 0.82) * (turbo ? 2.3 : 1.6)
        + 0.55 * Math.max(0, s.boostBar - stockBoost) + (s.chargeC - 45) / 150);
    s.knockMargin = 1 - kIdx;
    s.knock = Math.min(1, Math.max(0, (kIdx - 1) * 2.5));
    mult = fLam * fTime * (1 + (fuel.power - 1) * (turbo ? 1.8 : 1)) * (1 - 0.08 * s.knock);
    s.sparkBtdc = Math.max(-8, 8 + 26 * (s.rpm / e.redline) - 14 * load - 7 * Math.max(0, s.boostBar) + adv);
    egt = load * (Math.max(0, lam - 0.86) * 900 - Math.max(0, 0.86 - lam) * 250 + Math.max(0, -adv) * 14) + fuel.egt * load + 120 * s.knock;
  }
  // fuel flow and injector duty (injectors sized for 80 % duty at stock peak power on the stock fuel)
  const stoich = fuel.stoich;
  const lamF = Math.min(1.6, s.lambda);
  s.fuelGs = overrun || !s.running ? 0 : airGs(e, s.rpm, s.boostBar, thr) / (lamF * stoich);
  s.fuelLh = (s.fuelGs * 3600) / fuel.density;
  const stockLam = defaultEcu(e).lambda, stockStoich = FUELS[defaultEcu(e).fuel].stoich;
  const peakFuel = airGs(e, e.peakHpRpm, stockBoost, 1) / ((e.diesel ? 1.25 : stockLam) * stockStoich);
  s.duty = fuelSystemOf(e) === 'carb' ? 0 : Math.min(130, (100 * 0.8 * s.fuelGs) / Math.max(1e-6, peakFuel));
  return { mult, egt };
}
