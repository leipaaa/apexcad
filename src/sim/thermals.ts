import type { EnginePreset, SimState } from '../types/engine.ts';

/**
 * Heat soak with inertia: the header / turbine metal follows EGT (fast warm-up under load, slow cool at idle),
 * the charge air heats with boost and soaks under sustained pulls. Flames: rich overrun, limiter and 2-step.
 */
export function thermalStep(s: SimState, e: EnginePreset, dt: number, e85: boolean) {
  const target = s.running || s.rpm > 50 ? s.egtC * 0.95 : 25;
  s.headerC += (target - s.headerC) * Math.min(1, dt * (target > s.headerC ? 0.35 : 0.05));
  const charge = 25 + Math.max(0, s.boostBar) * 38 + s.throttle * (s.rpm / e.redline) * 10 - (e85 ? 12 : 0);
  s.chargeC += (charge - s.chargeC) * Math.min(1, dt * (charge > s.chargeC ? 0.12 : 0.05));
  // unburnt fuel lighting in the hot exhaust
  const hot = Math.min(1, Math.max(0, (s.headerC - 350) / 400));
  const overrun = s.running && s.throttle < 0.08 && s.rpm > e.redline * 0.5 && !e.diesel;
  let lit = 0;
  if (overrun) lit = hot * (0.25 + e.sound.crackle * 0.75);
  if (s.limiter || s.launch) lit = Math.max(lit, 0.4 + 0.6 * hot);
  s.flame = Math.max(lit * (0.6 + 0.4 * Math.random()), s.flame - dt * 4);
  // diesel smoke on a hard tip-in (fuel arrives before the turbo does)
  if (e.diesel && s.throttle > 0.6 && s.boostBar < 1.2) s.soot = Math.min(1, s.soot + dt * 3 * s.throttle);
  else s.soot = Math.max(0, s.soot - dt * 0.8);
}
