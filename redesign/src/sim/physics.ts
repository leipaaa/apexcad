import type { CylinderGeom, EnginePreset, Gearbox, InductionConfig, SimState, Tune } from '../types/engine.ts';
import { boostAt, hpFrom, isTurbo, stockTorque, torqueWith } from './dyno.ts';
import { cyclePhase } from './kinematics.ts';
import { autoShift, defaultTune, gearboxOf, sprint, wheelRpm } from './drivetrain.ts';
import { ecuStep } from './fuelEcu.ts';
import { thermalStep } from './thermals.ts';
import { STOCK_LAB, camSet, stepCams } from './valvetrain.ts';

export { gearboxOf, shiftTo, wheelRpm } from './drivetrain.ts';

export const newSimState = (e: EnginePreset): SimState => ({
  theta: 0, rpm: e.idle, throttle: 0, running: true, timeScale: 1, paused: false, boostBar: 0, limiter: false,
  vtec: false, torqueNm: 0, powerHp: 0, activeCyl: 0, lastFired: 0, coolantC: e.electric ? 45 : 82, egtC: e.electric ? 40 : 450, bovEvent: 0, prevThrottle: 0,
  gear: 0, speedMs: 0, shiftT: 0, shiftPop: 0, clutchT: 0, brake: false, launch: false, sprintT: -1, t100: 0, t200: 0,
  lambda: 1, knock: 0, knockMargin: 1, fuelGs: 0, fuelLh: 0, duty: 0, sparkBtdc: 10, headerC: 300, chargeC: 30, flame: 0, soot: 0,
  cams: e.cam && camSet(e, STOCK_LAB), vvtIn: 0, vvtEx: 0, inAdv: 0, exAdv: 0, pins: [], clearIn: 9, clearEx: 9,
});

const tuneCache = new WeakMap<EnginePreset, Tune>();
const factory = (e: EnginePreset) => { let t = tuneCache.get(e); if (!t) { t = defaultTune(e); tuneCache.set(e, t); } return t; };

/**
 * One physics step, three test modes:
 *  free – engine on the stand: friction + pumping (∝ rpm²) and the crank inertia are the only load;
 *  dyno – an absorber brake holds the set rpm, so the throttle maps straight to brake torque;
 *  road – a level road through the gearbox: the car's mass, rolling resistance and drag reflected onto the crank.
 * Throttle opens the torque curve, an idle governor holds idle, fuel cut at redline makes the limiter bounce.
 */
export function stepPhysics(s: SimState, e: EnginePreset, ind: InductionConfig, cyls: CylinderGeom[], dt: number, tune?: Tune) {
  const t = tune ?? factory(e);
  if (e.electric) { stepMotor(s, e, dt); sprint(s, e, dt); return; }
  const inertia = 0.02 + e.displacementCc * 0.00006;                      // kg·m²
  const turbo = isTurbo(ind.kind);
  if (t.mode !== 'road' && s.gear) { s.gear = 0; s.shiftT = 0; }
  const gbAny = t.mode === 'road' ? gearboxOf(e, t) : null;
  if (t.mode === 'road' && t.autoShift) autoShift(s, e, t);
  // 2-step: launch armed, braked at standstill in 1st → clutch held out, rpm pinned by cyclic ignition cut
  s.launch = !!gbAny && t.launchOn && s.brake && s.gear === 1 && s.speedMs < 0.5 && s.throttle > 0.3;
  const effThrottle = s.shiftT > 0 ? 0 : Math.max(s.throttle, s.running ? idleGovernor(s, e) : 0);

  // live boost: turbos lag (spool), superchargers follow rpm instantly
  const target = boostAt(e, ind, s.rpm) * effThrottle ** 1.5 * (s.launch ? 0.85 : 1);
  const spoolRate = turbo ? (target > s.boostBar ? (s.launch ? 3 : 1.6) : 5) : 25;
  s.boostBar += (target - s.boostBar) * Math.min(1, spoolRate * dt);
  // blow-off valve vents when the throttle snaps shut on boost
  if (turbo && s.prevThrottle > 0.4 && s.throttle < 0.15 && s.boostBar > 0.3) s.bovEvent++;
  s.prevThrottle = s.throttle;

  const limit = s.launch ? t.launchRpm : e.redline;
  s.limiter = s.rpm >= limit || (s.limiter && s.rpm > limit - 120);
  const fuel = s.running && !s.limiter ? 1 : 0;
  const ecu = ecuStep(s, e, t, effThrottle, ind.boostBar);
  const full = torqueWith(e, ind, s.rpm, s.boostBar, t.cam) * ecu.mult;
  const nm = fuel * full * (0.04 + 0.96 * effThrottle);
  const r = s.rpm / e.redline;
  // mechanical friction ∝ rpm², pumping loss grows as the throttle closes (so pedal position maps to an rpm)
  const fric = e.peakNm * (0.03 + 0.11 * r * r + 0.5 * (1 - effThrottle) * r) * (s.rpm > 1 ? 1 : 0);
  const omega = (s.rpm * 2 * Math.PI) / 60;
  const gb = s.gear > 0 ? gbAny : null;
  const road = (g: Gearbox, v: number) => v > 0.05 ? g.kg * 9.81 * (g.crr ?? 0.012) + 0.5 * 1.225 * g.cd * g.area * v * v : 0;
  const free = (load: number) => { s.rpm = (Math.max(0, omega + ((nm - fric - load) / inertia) * dt) * 60) / (2 * Math.PI); };
  const coast = (g: Gearbox | null) => {
    if (!g) return;
    const brake = s.brake ? 8 : 0;                                         // m/s² of service brake
    s.speedMs = Math.max(0, s.speedMs - (road(g, s.speedMs) / g.kg + brake) * dt);
  };
  let brakeNm = 0;
  if (t.mode === 'dyno') {
    // eddy-current absorber: stiff proportional hold on the set rpm (shortcut: ~150 rpm droop at full torque, no PID)
    brakeNm = Math.max(0, (s.rpm - t.dynoRpm) * e.peakNm / 120);
    free(brakeNm);
  } else if (!gb || s.clutchT > 0 || s.launch) {
    // neutral / clutch kick / 2-step: engine free, the car (if moving) coasts
    if (s.clutchT > 0) s.clutchT -= dt;
    free(0);
    coast(gbAny);
  } else {
    const eta = gb.eta ?? 0.9, G = gb.ratios[s.gear - 1] * gb.final, rw = gb.tyreM;
    const rpmW = wheelRpm(gb, s.gear, s.speedMs);
    const brakeF = s.brake ? gb.kg * 8 : 0;
    const carDv = (wheelNm: number) => ((wheelNm / rw - road(gb, s.speedMs) - brakeF * Math.sign(s.speedMs)) / gb.kg) * dt;
    const lockRpm = Math.max(e.idle * 0.95, Math.min(1100, e.idle * 1.4));
    if (s.shiftT > 0) {
      // clutch out: no spark, the synchro (and a rev-matching blip on downshifts) swings the engine to the new gear's rpm
      s.shiftT -= dt;
      s.rpm += (Math.max(rpmW, e.idle) - s.rpm) * Math.min(1, dt * 14);
      s.speedMs = Math.max(0, s.speedMs + carDv(0));
    } else if (rpmW >= lockRpm && Math.abs(s.rpm - rpmW) < 400 && !s.brake) {
      // clutch locked: engine and car are one inertia; the road load reaches the crank through the gear and driveline losses
      const J = inertia + (gb.kg * rw * rw) / (G * G * eta);
      const w = Math.max(0, omega + ((nm - fric - (road(gb, s.speedMs) * rw) / (G * eta)) / J) * dt);
      s.rpm = (w * 60) / (2 * Math.PI);
      s.speedMs = (w / G) * rw;
    } else {
      // clutch slipping (launch, below ~1,100 rpm in gear, or braking): torque ∝ slip, capped at the clutch's capacity,
      // so the engine never stalls at 0 km/h
      const slip = s.rpm - rpmW;
      const bite = (0.18 + 1.1 * Math.min(1, rpmW / lockRpm) ** 2) * (s.brake ? 0.15 : 1);
      const tc = Math.sign(slip) * Math.min(e.peakNm * 1.3, Math.abs(slip) * bite);
      free(tc);
      s.speedMs = Math.max(0, s.speedMs + carDv(tc * G * eta));
    }
  }
  if (!s.running && s.rpm < 60) s.rpm = 0;
  s.torqueNm = t.mode === 'dyno' ? Math.min(nm, brakeNm + nm * 0.02) : nm;
  s.powerHp = hpFrom(s.torqueNm, s.rpm);
  if (t.mode === 'road') sprint(s, e, dt);

  s.vtec = !!e.vtec && s.rpm > 4800 && s.throttle > 0.55;
  s.coolantC += ((82 + 14 * s.throttle * (s.rpm / e.redline)) - s.coolantC) * dt * 0.05;
  const egtBase = e.diesel ? 200 + 450 * effThrottle * (0.5 + 0.5 * s.rpm / e.redline) : 380 + 520 * effThrottle * (s.rpm / e.redline);
  s.egtC += ((egtBase + 120 * s.boostBar + ecu.egt + (s.launch ? 220 : 0)) - s.egtC) * dt * 0.8;
  thermalStep(s, e, dt, t.fuel === 'e85');

  // advance the master crank angle and find the most recent cylinder to fire
  const dTheta = s.paused ? 0 : s.rpm * 6 * dt * s.timeScale;
  if (dTheta) advance(s, cyls, dTheta);
  stepCams(s, e, t, cyls, dt, dTheta);
}

export function advance(s: SimState, cyls: CylinderGeom[], dTheta: number) {
  s.theta = (s.theta + dTheta) % 720;
  let best = 1e9;
  for (const c of cyls) {
    const phi = cyclePhase(s.theta, c);
    if (phi < best) { best = phi; s.lastFired = c.index; }
  }
}

function idleGovernor(s: SimState, e: EnginePreset) {
  const err = (e.idle - s.rpm) / e.idle;
  return Math.max(0, Math.min(0.35, 0.07 + err * 0.9));
}

/**
 * Electric drive unit, in the car: the motor turns the wheels through its fixed reduction, so the car's mass and
 * drag are reflected onto the rotor. Pedal = torque request; lifting off gives regenerative braking.
 */
function stepMotor(s: SimState, e: EnginePreset, dt: number) {
  const m = e.electric!;
  const G = m.gearRatio, rw = m.wheelRadiusM;
  const J = 0.06 + (m.vehicleKg * rw * rw) / (G * G);                  // rotor + reflected vehicle inertia, kg·m²
  const omega = (s.rpm * 2 * Math.PI) / 60;
  const v = (omega / G) * rw;                                            // road speed, m/s
  const avail = stockTorque(e, s.rpm);
  s.limiter = s.rpm >= m.maxRpm - 30;
  let nm = 0;
  if (s.running && s.throttle > 0.02) nm = avail * s.throttle;
  else if (s.running) nm = -Math.min(avail, e.peakNm) * 0.35 * Math.min(1, s.rpm / 1500); // regen fades near standstill
  if (s.limiter && nm > 0) nm = 0;
  const road = (m.vehicleKg * 9.81 * 0.011 + 0.5 * 1.225 * m.cd * m.frontalM2 * v * v) * (v > 0.05 ? 1 : 0);
  const load = (road * rw) / G;
  const newOmega = Math.max(0, omega + ((nm - load) / J) * dt);
  s.rpm = (newOmega * 60) / (2 * Math.PI);
  if (s.rpm < 1 && nm <= 0) s.rpm = 0;
  s.torqueNm = nm;
  s.powerHp = hpFrom(nm, s.rpm);
  s.boostBar = 0; s.vtec = false; s.speedMs = v;
  // coolant ≈ stator temperature, egtC reused as inverter temperature
  s.coolantC += ((45 + 55 * Math.abs(nm) / e.peakNm) - s.coolantC) * dt * 0.08;
  s.egtC += ((40 + 35 * Math.abs(s.powerHp) / e.peakHp) - s.egtC) * dt * 0.1;
  if (!s.paused) s.theta = (s.theta + s.rpm * 6 * dt * s.timeScale) % 720;
}

/** Road speed (km/h) of an electric drive unit's car at the given motor rpm. */
export const roadSpeedKmh = (e: EnginePreset, rpm: number) =>
  e.electric ? (((rpm * 2 * Math.PI) / 60) / e.electric.gearRatio) * e.electric.wheelRadiusM * 3.6 : 0;
