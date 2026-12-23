import type { CylinderGeom, EnginePreset, Gearbox, InductionConfig, SimState, Tune } from '../types/engine.ts';
import { boostAt, hpFrom, isTurbo, stockTorque, torqueWith } from './dyno.ts';
import { cyclePhase } from './kinematics.ts';
import { autoShift, defaultTune, gearboxOf, popStep, sprint, wheelRpm } from './drivetrain.ts';
import { ecuStep, fuelSystemOf } from './fuelEcu.ts';
import { stepStarter } from './starter.ts';
import { coldness, thermalStep } from './thermals.ts';
import { crankInertia, isLow, stepLow } from './cranking.ts';
import { camRough, chargeAt, idleTarget, manifold } from './idle.ts';
import { newJet, stepJet } from './turbofan.ts';
import { STOCK_LAB, camSet, stepCams } from './valvetrain.ts';

export { gearboxOf, shiftTo, wheelRpm } from './drivetrain.ts';

export const newSimState = (e: EnginePreset): SimState => ({
  theta: 0, rpm: e.idle, throttle: 0, running: true, timeScale: 1, paused: false, boostBar: 0, limiter: false,
  vtec: false, torqueNm: 0, powerHp: 0, activeCyl: 0, lastFired: 0, coolantC: e.electric ? 45 : 90, egtC: e.electric ? 40 : 450, bovEvent: 0, prevThrottle: 0,
  pedal: 0, air: 0.1, shutT: 9, overrun: false, puddle: 0, cutAt: 0, acc: 0, alpha: 0, revT: -1, freeRev: 0,
  starterT: 9, pinion: 0, cord: 0, tugs: 0, yanks: 0, startEvt: 0, jet: e.jet && newJet(e.jet),
  gear: e.electric?.gears ? 1 : 0, speedMs: 0, exc: 0, evLock: e.electric?.gears ? 0 : 1, shiftT: 0, shiftPop: 0, loadT: 0, popT: 0, clutchT: 0, brake: false, launch: false, sprintT: -1, t100: 0, t200: 0,
  lambda: 1, knock: 0, knockMargin: 1, fuelGs: 0, fuelLh: 0, duty: 0, sparkBtdc: 10, headerC: e.electric ? 40 : 300, chargeC: 30, flame: 0, soot: 0,
  oilC: 95, oilBar: e.jet ? 2.8 : 1.3, warming: false, vapor: 0, starter: false, crankT: 0, runT: 99, restart: false, w: 0, seal: 1, reactNm: 0, mapBar: e.electric || e.jet ? 0 : -0.6, burn: 1,
  cams: e.cam && camSet(e, STOCK_LAB), vvtIn: 0, vvtEx: 0, inAdv: 0, exAdv: 0, pins: [], clearIn: 9, clearEx: 9,
});

const tuneCache = new WeakMap<EnginePreset, Tune>();
const factory = (e: EnginePreset) => { let t = tuneCache.get(e); if (!t) { t = defaultTune(e); tuneCache.set(e, t); } return t; };

/** Fuel cut: the redline, or just past the power peak where an engine makes its rated power right at the redline. */
export const fuelCut = (e: EnginePreset) => Math.max(e.redline, e.peakHpRpm * 1.01);

/** Every engine is stepped at this rate, whatever the screen's refresh rate. */
export const TICK = 1 / 480;
/** Advance by one frame: the pedal moves the butterfly at the speed its shaft allows, and the remainder waits in s.acc for the next frame. */
export function tick(s: SimState, e: EnginePreset, ind: InductionConfig, cyls: CylinderGeom[], dt: number, tune?: Tune) {
  for (s.acc += dt; s.acc >= TICK - 1e-9; s.acc -= TICK) {
    const d = s.pedal - s.throttle, v = TICK * (e.jet ? 1.5 : 14);                     // a butterfly swings open in about 70 ms
    s.throttle += Math.max(-v, Math.min(v, d));
    stepPhysics(s, e, ind, cyls, TICK, tune);
  }
}

const ITB = new Set(['itb', 'itb-box']);
/** Filling time of whatever sits between the throttle and the valves, s: next to nothing behind individual throttles, longest through an intercooler. */
export function plenumTau(e: EnginePreset, ind: InductionConfig) {
  if (isTurbo(ind.kind)) return ind.kind === 'turbo' ? 0.065 : 0.08;
  if (ind.kind !== 'NA') return 0.05;
  if (e.glow) return 0.012;
  return ITB.has(e.look.intake ?? '') || e.twoStroke || e.rotary?.trumpets ? 0.018 : e.displacementCc > 5500 ? 0.045 : 0.034;
}
/** Friction as a mean pressure, bar: a rubbing part, one ∝ speed and one ∝ speed² (piston speed is what the oil film feels). */
export function frictionNm(e: EnginePreset, rpm: number) {
  if (rpm <= 1) return 0;
  const v = (2 * (e.rotary ? e.rotary.eccMm * 2 : e.strokeMm) * rpm) / 60000;
  return ((0.5 + 0.05 * v + 0.0042 * v * v) * (e.twoStroke ? 0.6 : 1)) * sweptNm(e);
}
/** Nm per bar of mean effective pressure. */
const sweptNm = (e: EnginePreset) => (1e5 * e.displacementCc * 1e-6) / (e.twoStroke || e.rotary ? 2 * Math.PI : 4 * Math.PI);
/** Work spent dragging air past a shut throttle: ∝ (atmosphere − manifold), and nothing wide open. */
const pumpingNm = (e: EnginePreset, mapBar: number) => Math.max(0, -mapBar) * sweptNm(e) * (e.twoStroke ? 0.5 : 1);

/**
 * One physics step, three test modes:
 *  free – engine on the stand: friction + pumping and the crank inertia are the only load;
 *  dyno – an absorber brake holds the set rpm, so the throttle maps straight to brake torque;
 *  road – a level road through the gearbox: the car's mass, rolling resistance and drag reflected onto the crank.
 * Throttle opens the torque curve, an idle governor holds idle, fuel cut at redline makes the limiter bounce.
 */
export function stepPhysics(s: SimState, e: EnginePreset, ind: InductionConfig, cyls: CylinderGeom[], dt: number, tune?: Tune) {
  const t = tune ?? factory(e);
  if (e.jet) { stepJet(s, e, dt, t); revTimer(s, e, dt, t); return; }
  if (e.electric) { stepMotor(s, e, dt, t); s.starterT += dt; sprint(s, e, dt); return; }
  const inertia = crankInertia(e, t.flywheel), rpm0 = s.rpm, rough = camRough(e, t.cam);
  if (s.running) s.runT += dt;
  popStep(s, e, dt);
  const turbo = isTurbo(ind.kind);
  const gbAny = t.mode === 'road' ? gearboxOf(e, t) : null;
  if (!gbAny) { s.gear = 0; s.shiftT = 0; s.clutchT = 0; s.speedMs = 0; s.sprintT = -1; }   // out of the car
  else if (s.gear > gbAny.ratios.length) s.gear = gbAny.ratios.length;                       // swapped to a box with fewer gears
  if (t.mode === 'road' && t.autoShift) autoShift(s, e, t);
  // 2-step: launch armed, braked at standstill in 1st → clutch held out, rpm pinned by cyclic ignition cut
  s.launch = !!gbAny && t.launchOn && s.brake && s.gear === 1 && s.speedMs < 0.5 && s.throttle > 0.3;
  // 1. how far the plates are open, and the charge that lets in; a diesel has no throttle, its pedal meters fuel
  const cold = coldness(s.oilC), fric0 = frictionNm(e, s.rpm), plate = s.shiftT > 0 ? 0 : s.throttle;
  let want = e.diesel ? plate : chargeAt(e, plate ** 1.6, s.rpm);
  if (s.running && s.shiftT <= 0) {
    const free = t.mode === 'free' && plate < 0.95, idle = idleTarget(s, e, rough);
    // on the stand the pedal asks for a speed, as a drive-by-wire throttle does: without a load even a sliver of throttle would reach the limiter
    // shortcut: engines with a cable throttle hold their speed the same way here; drop it if runaway on part throttle is wanted
    const aim = free ? Math.max(idle, idle + (fuelCut(e) * 1.02 - idle) * (plate / 0.95)) : idle;
    const hold = governor(s, e, ind, t, aim, inertia);
    want = free ? Math.max(plate > 0.02 ? Math.min(hold, Math.max(want, 0.5)) : hold, 0) : Math.max(want, hold);
  }
  // 2. the plenum fills and empties: first-order lag, longer when emptying through a shut plate
  const tau = plenumTau(e, ind), lag = Math.min(1, dt / tau);
  s.air += (want - s.air) * lag;
  s.shutT = s.throttle < 0.03 ? s.shutT + dt : 0;
  const effThrottle = s.air;

  // live boost: turbos lag (spool), superchargers follow rpm instantly
  const target = boostAt(e, ind, s.rpm) * Math.max(s.throttle, 0.6 * effThrottle) ** 1.5 * (s.launch ? 0.85 : 1);
  // the turbine needs exhaust gas to speed up: spool-up is slow at low rpm and quickens as the flow builds
  const spoolRate = turbo ? (target > s.boostBar ? (s.launch ? 3 : 0.9 + 2.2 * Math.min(1, s.rpm / e.redline)) : 5) : 25;
  s.boostBar += (target - s.boostBar) * Math.min(1, spoolRate * dt);
  // blow-off valve vents when the throttle snaps shut on boost
  if (turbo && s.prevThrottle > 0.4 && s.throttle < 0.15 && s.boostBar > 0.3) s.bovEvent++;
  s.prevThrottle = s.throttle;

  const limit = s.launch ? t.launchRpm : fuelCut(e);
  // the limiter drops sparks until the revs have fallen by an amount that differs every time, so it chatters instead of clamping
  if (s.rpm >= limit) { if (!s.limiter) s.cutAt = limit * (1 - 0.008 - 0.017 * Math.random()); s.limiter = true; } else if (s.rpm <= (s.cutAt || limit - 120)) s.limiter = false;
  // injection stops on the overrun, a moment later on modern engines (they hang to keep the catalyst clean)
  const hang = e.fuelSystem === 'direct' || e.fuelSystem === 'dual' ? 0.22 : 0.05, floor = idleTarget(s, e, rough) * (s.overrun ? 1.25 : 1.6);
  s.overrun = s.running && fuelSystemOf(e) !== 'carb' && !(e.twoStroke && e.rotary) && s.shutT > hang && s.runT > 1 && s.rpm > floor;
  const fuel = s.running && !s.limiter && !s.overrun ? 1 : 0;
  const ecu = ecuStep(s, e, t, effThrottle, ind.boostBar);
  // the published curve is measured at the flywheel, so what burns has to cover the friction as well
  const thick = 0.9 * cold * frictionNm(e, Math.min(s.rpm, e.idle * 2)), pump = pumpingNm(e, s.mapBar);
  const burnt = (torqueWith(e, ind, s.rpm, s.boostBar, t.cam) * ecu.mult + fric0);
  // it stumbles for the first turns after catching; a big cam burns every idle cycle differently
  const catching = Math.min(1, 0.3 + s.runT * 1.6), idling = Math.max(0, 1 - s.throttle * 3) * (s.rpm < e.idle * 1.8 ? 1 : 0);
  // a carburettor or a wet crankcase goes lean when the throttle snaps open, until the fuel film has caught up
  s.puddle += (s.throttle - s.puddle) * Math.min(1, dt / (e.glow ? 0.03 : 0.07));
  const lean = e.twoStroke || fuelSystemOf(e) === 'carb' ? 1 - 0.3 * Math.max(0, s.throttle - s.puddle) : 1;
  // the curve is measured at steady speed. Racing up without a load, the ports, pipes and charge temperature never settle and the ECU holds torque back:
  // shortcut: a flat half, fitted to filmed free revs; a gas-dynamics model would replace it
  const gb = s.gear > 0 ? gbAny : null, unloaded = t.mode === 'free' || (t.mode === 'road' && (!gb || s.clutchT > 0));
  const snap = unloaded ? 1 - 0.5 * Math.min(1, Math.max(0, s.alpha) / (e.redline * 0.03)) : 1;
  const nm = fuel * burnt * effThrottle * catching * lean * snap * (1 + (s.burn - 1) * idling);
  const fric = fric0 + thick + pump;
  const omega = (s.rpm * 2 * Math.PI) / 60;
  const road = (g: Gearbox, v: number) => v > 0.05 ? g.kg * 9.81 * (g.crr ?? 0.012) + 0.5 * 1.225 * g.cd * g.area * v * v : 0;
  const free = (load: number) => { s.rpm = (Math.max(0, omega + ((nm - fric - load) / inertia) * dt) * 60) / (2 * Math.PI); };
  const coast = (g: Gearbox | null) => {
    if (!g) return;
    const brake = s.brake ? 8 : 0;                                         // m/s² of service brake
    s.speedMs = Math.max(0, s.speedMs - (road(g, s.speedMs) / g.kg + brake) * dt);
  };
  let dTheta = 0;
  const low = isLow(s, e);
  if (low) {
    // clutch in; slow motion slows the crank itself here, so its rocking stays in step with the pistons
    dTheta = stepLow(s, e, cyls, s.paused ? 0 : dt * s.timeScale, t);
    s.shiftT = Math.max(0, s.shiftT - dt); s.clutchT = Math.max(0, s.clutchT - dt);
    coast(gbAny);
  } else if (t.mode === 'dyno') {
    // eddy-current absorber: takes exactly what the engine makes at the set rpm, stiffly correcting any drift
    free(Math.max(0, nm - fric + (s.rpm - t.dynoRpm) * Math.min(e.peakNm / 120, (0.05 * inertia) / dt)));
  } else if (!gb || s.clutchT > 0 || s.launch) {
    // neutral / clutch kick / 2-step: engine free, the car (if moving) coasts
    if (s.clutchT > 0) s.clutchT -= dt;
    free(0);
    coast(gbAny);
  } else {
    const eta = gb.eta ?? 0.9, G = gb.ratios[s.gear - 1] * gb.final, rw = gb.tyreM;
    const rpmW = wheelRpm(gb, s.gear, s.speedMs);
    const brakeF = s.brake ? gb.kg * 8 : 0;
    const grip = gb.kg * (gb.grip ?? 7.5);                                 // N the driven tyres can put down
    const carDv = (wheelNm: number) => ((Math.min(grip, wheelNm / rw) - road(gb, s.speedMs) - brakeF * Math.sign(s.speedMs)) / gb.kg) * dt;
    const lockRpm = Math.max(e.idle * 0.95, Math.min(1100, e.idle * 1.4));
    if (s.shiftT > 0) {
      // clutch out: no spark, the synchro (and a rev-matching blip on downshifts) swings the engine to the new gear's rpm
      s.shiftT -= dt;
      s.rpm += (Math.max(rpmW, e.idle) - s.rpm) * Math.min(1, dt * 14);
      s.speedMs = Math.max(0, s.speedMs + carDv(0));
    } else if (rpmW >= lockRpm && Math.abs(s.rpm - rpmW) < 400 && !s.brake) {
      // clutch locked: engine and car are one inertia; the road load reaches the crank through the gear and driveline losses
      const J = inertia + (gb.kg * rw * rw) / (G * G * eta);
      const w = Math.max(0, omega + Math.min((nm - fric - (road(gb, s.speedMs) * rw) / (G * eta)) / J, ((grip / gb.kg) * G) / rw) * dt);
      s.rpm = (w * 60) / (2 * Math.PI);
      s.speedMs = (w / G) * rw;
    } else {
      // clutch slipping (launch, below ~1,100 rpm in gear, or braking): torque ∝ slip, capped at the clutch's capacity,
      // so the engine never stalls at 0 km/h
      const slip = s.rpm - rpmW;
      // a clutch is sized for its engine: a small one must be let in softly or it stalls the motor
      const bite = Math.min(1, e.peakNm / (e.redline * 0.054)) * (0.18 + 1.1 * Math.min(1, rpmW / lockRpm) ** 2) * (s.brake ? 0.15 : 1);
      const tc = Math.sign(slip) * Math.min(e.peakNm * 1.3, Math.abs(slip) * bite);
      free(tc);
      s.speedMs = Math.max(0, s.speedMs + carDv(tc * G * eta));
    }
  }
  if (!low) s.w = s.reactNm = 0;
  s.torqueNm = fuel ? Math.max(0, nm - fric0 - thick) : 0;
  s.powerHp = hpFrom(s.torqueNm, s.rpm);
  if (t.mode === 'road') sprint(s, e, dt);

  s.vtec = !!e.vtec && s.rpm > 4800 && s.throttle > 0.55;
  s.mapBar += (manifold(s, e, t.cam, want) + Math.max(0, s.boostBar) * Math.min(1, want * 1.4) - s.mapBar) * lag;
  if (!low) stepStarter(s, e, t, dt);
  s.alpha += (((s.rpm - rpm0) * Math.PI) / 30 / dt - s.alpha) * Math.min(1, dt * 12);
  revTimer(s, e, dt, t);
  const egtBase = e.diesel ? 200 + 450 * effThrottle * (0.5 + 0.5 * s.rpm / e.redline) : 380 + 520 * effThrottle * (s.rpm / e.redline);
  s.egtC += s.running ? ((egtBase + 120 * s.boostBar + ecu.egt + (s.launch ? 220 : 0)) - s.egtC) * dt * 0.8 : (20 - s.egtC) * dt * 0.12;
  thermalStep(s, e, dt, t.fuel === 'e85');

  // advance the master crank angle and find the most recent cylinder to fire
  if (!low) dTheta = s.paused ? 0 : s.rpm * 6 * dt * s.timeScale;
  const was = s.theta;
  if (dTheta) advance(s, cyls, dTheta);
  if (s.theta < was) s.burn = 1 + rough * 1.5 * (Math.random() - 0.5);     // a new cycle
  stepCams(s, e, t, cyls, dt, Math.abs(dTheta));
}

export function advance(s: SimState, cyls: CylinderGeom[], dTheta: number) {
  s.theta = (((s.theta + dTheta) % 720) + 720) % 720;
  // stepping by hand turns the other two shafts of a turbofan in proportion
  if (s.jet) { const d = dTheta > 360 ? dTheta - 720 : dTheta; s.jet.a1 += d; s.jet.a2 += d * 3.04; s.jet.a3 += d * 4.67; }
  let best = 1e9;
  for (const c of cyls) {
    const phi = cyclePhase(s.theta, c);
    if (phi < best) { best = phi; s.lastFired = c.index; }
  }
}

/** Idle (or ground idle) to redline on a wide open throttle, on the stand: the figure the diagnostics panel shows. */
function revTimer(s: SimState, e: EnginePreset, dt: number, t: Tune) {
  const top = e.jet ? s.jet!.n1 >= e.jet.toga[0] * 0.97 : s.rpm >= fuelCut(e) * 0.985, low = s.rpm < e.idle * 1.35;
  if (t.mode !== 'free' || !s.running || Math.max(s.pedal, s.throttle) < 0.95) { s.revT = -1; return; }
  if (s.revT < 0) { if (low) s.revT = 0; return; }
  s.revT += dt;
  if (top) { s.freeRev = s.revT; s.revT = -1; }
}

/** Charge that balances friction and pumping at a speed, corrected for how far off it the engine is; the gain is scaled so light and heavy engines settle alike. */
function governor(s: SimState, e: EnginePreset, ind: InductionConfig, t: Tune, aim: number, inertia: number) {
  const f = frictionNm(e, aim), full = (torqueWith(e, ind, aim, s.boostBar, t.cam) + f) * (e.diesel ? 1 : 0.97);   // λ = 1 burns a little weaker than the rich full-load mixture
  const thick = 0.9 * coldness(s.oilC) * frictionNm(e, Math.min(aim, e.idle * 2));
  const gain = ((aim - s.rpm) * Math.PI / 30) * inertia * 7 / full;
  return Math.max(0, Math.min(1, (f + thick + pumpingNm(e, s.mapBar)) / full + gain));
}

/**
 * Electric drive unit(s), in the car: each motor turns its axle through a fixed (or 2-speed) reduction, so the car's
 * mass and drag are reflected onto the rotor. Pedal = torque request. A permanent-magnet machine regenerates on
 * lift-off; a wound-rotor one switches its excitation off and coasts with no magnetic drag, and regenerates on the brake.
 */
function stepMotor(s: SimState, e: EnginePreset, dt: number, t: Tune) {
  const m = e.electric!, rw = m.wheelRadiusM, eesm = m.rotor === 'eesm';
  if (m.gears && t.autoShift) autoShift(s, e, t);
  // planetary (ring = 2 × sun, so 1st is exactly twice 2nd): the brake lets go of the carrier while the clutch takes over, 0.35 s; the overall ratio slides between the two
  const want = m.gears && s.gear === 1 ? 0 : 1;
  s.evLock += Math.max(-dt / 0.35, Math.min(dt / 0.35, want - s.evLock));
  s.shiftT = m.gears && s.evLock !== want ? 0.35 * Math.abs(want - s.evLock) : 0;
  const G = m.gears ? (2 * m.gears[1]) / (1 + s.evLock) : m.gearRatio;
  const w = (s.speedMs / rw) * G;
  const rpm = (w * 60) / (2 * Math.PI);
  const cap = (m.normalKw && !t.launchOn ? m.normalKw : e.peakHp * 0.7457) * 1000;
  const loadReq = !s.running ? 0 : s.brake && s.speedMs > 0.3 ? -0.6 : s.throttle > 0.02 ? s.throttle : eesm ? 0 : -0.35;
  s.exc += ((loadReq ? 0.45 + 0.55 * Math.abs(loadReq) : 0) - s.exc) * Math.min(1, dt * 12);
  const J = 0.06 + (m.vehicleKg * rw * rw) / (G * G);                  // rotor + reflected vehicle inertia, kg·m²
  // shaft torque available now; two axles with their own ratios are referred to the rear rotor
  let avail = stockTorque(e, rpm), wheel = avail * G;
  if (m.front && m.rear) {
    const wf = (s.speedMs / rw) * m.front.ratio, share = e.peakNm / (m.front.nm + m.rear.nm);
    const tr = Math.min(m.rear.nm * share, (m.rear.kw * 1000) / Math.max(1, w)), tf = Math.min(m.front.nm * share, (m.front.kw * 1000) / Math.max(1, wf));
    const k = Math.min(1, cap / Math.max(1, tr * w + tf * wf));
    avail = Math.min(avail, cap / Math.max(1, w)); wheel = (tr * G + tf * m.front.ratio) * k;
  }
  s.limiter = rpm >= m.maxRpm - 30;
  const fade = loadReq < 0 ? Math.min(1, rpm / 1500) : 1;              // regen fades near standstill
  let k = loadReq * fade * (eesm ? Math.min(1, s.exc / Math.max(0.01, 0.45 + 0.55 * Math.abs(loadReq))) : 1);
  if (s.limiter && k > 0) k = 0;
  const pedal = k;                                                     // the motors' own torque; the tyres only limit what it does to the car
  // the tyres cap what reaches the road (μ ≈ 1.25 on a warm launch)
  const grip = m.vehicleKg * 9.81 * 1.25 * rw, wheelNm = Math.min(grip, wheel * k);
  if (wheel * k > grip) k = grip / wheel;
  const v = s.speedMs;
  const road = (m.vehicleKg * 9.81 * 0.011 + 0.5 * 1.225 * m.cd * m.frontalM2 * v * v + (s.brake ? m.vehicleKg * 5 : s.running ? 0 : m.vehicleKg * 2)) * (v > 0.05 ? 1 : 0);   // switched off, the car brings itself gently to a stop
  s.speedMs = Math.max(0, v + ((wheelNm - road * rw) / G / J) * (rw / G) * dt);
  if (s.speedMs < 0.06 && k <= 0) s.speedMs = 0;
  s.rpm = ((s.speedMs / rw) * G * 60) / (2 * Math.PI);
  s.torqueNm = avail * pedal;
  s.powerHp = m.front && m.rear ? (wheelNm * (s.speedMs / rw)) / 745.7 : hpFrom(s.torqueNm, s.rpm);
  s.boostBar = 0; s.vtec = false;
  // coolant ≈ stator temperature, egtC reused as inverter temperature
  s.coolantC += ((45 + 55 * Math.abs(s.torqueNm) / e.peakNm) - s.coolantC) * dt * 0.08;
  s.egtC += ((40 + 35 * Math.abs(s.powerHp) / e.peakHp) - s.egtC) * dt * 0.1;
  if (!s.paused) s.theta = (s.theta + s.rpm * 6 * dt * s.timeScale) % 720;
}
