import type { EnginePreset, JetSpec, JetState, SimState, Tune } from '../types/engine.ts';

/**
 * Three-shaft turbofan. Fuel turns the HP shaft; the IP and LP shafts follow it on steady-state lines, each with the lag of its own
 * inertia, so N3 leads and the fan comes last. Speeds are % of the certified 100 % rpm, thrust and temperatures are fitted to the certified limits.
 * shortcut: fitted curves instead of compressor maps, and a start about three times faster than the real one; use maps if off-design running matters.
 */
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
/** Lever detents: slider position, name, and where the fan speed ends up. */
export const DETENTS: [number, string][] = [[0, 'IDLE'], [0.72, 'CL'], [0.88, 'FLX/MCT'], [1, 'TOGA']];
export const detentOf = (lever: number) => DETENTS.reduce((a, b) => (Math.abs(b[0] - lever) < Math.abs(a[0] - lever) ? b : a));

/** Commanded N1, %, at a lever position. */
export function n1For(j: JetSpec, lever: number) {
  const pts: [number, number][] = [[0, j.idle[0]], [0.72, j.mct[0] - 9], [0.88, j.mct[0]], [1, j.toga[0]]];
  let i = 0; while (i < 2 && lever > pts[i + 1][0]) i++;
  return lerp(pts[i][1], pts[i + 1][1], clamp((lever - pts[i][0]) / (pts[i + 1][0] - pts[i][0])));
}
/** Steady running line: where the fan sits between idle (0) and take-off (1), and N2 / N3 that belong to it. */
const onLine = (j: JetSpec, n1: number) => clamp((n1 - j.idle[0]) / (j.toga[0] - j.idle[0]), 0, 1.05);
const n3Line = (j: JetSpec, n1: number) => j.idle[2] + (j.toga[2] - j.idle[2]) * onLine(j, n1) ** 0.62;
/** The same line read from the HP shaft: what N1 and N2 will settle at. Below idle everything runs down to a standstill together. */
const lineAt = (j: JetSpec, n3: number) => {
  const x = clamp((n3 - j.idle[2]) / (j.toga[2] - j.idle[2]), 0, 1.05), up = clamp((n3 - 28) / (j.idle[2] - 28)) ** 1.3;
  return n3 >= j.idle[2] ? { n1: j.idle[0] + (j.toga[0] - j.idle[0]) * x ** (1 / 0.62), n2: j.idle[1] + (j.toga[1] - j.idle[1]) * x ** 1.15 } : { n1: j.idle[0] * up, n2: j.idle[1] * up };
};
/** Net thrust at sea level, kN, from the fan speed. */
export const thrustAt = (j: JetSpec, n1: number) => { const x = Math.max(0, n1 / j.toga[0]); return j.thrustKn * (0.03 * x + 0.97 * x ** 2.7); };
export const LBF = 224.809;            // pounds-force per kN

export const newJet = (j: JetSpec): JetState => ({
  n1: j.idle[0], n2: j.idle[1], n3: j.idle[2], a1: 0, a2: 0, a3: 0, tgt: 480, ff: 0.26, thrustKn: thrustAt(j, j.idle[0]),
  phase: 'run', sav: false, ign: false, lit: 1, avail: true, duct: 0, ats: 0, peakTgt: 0,
});

export interface Station { id: string; label: string; c: number; bar: number }
/** Total temperature (°C) and pressure (bar abs) along the core. At take-off power the compressors reach the certified 50:1. */
export function stations(e: EnginePreset, q: JetState, out: Station[] = []): Station[] {
  const j = e.jet!, f = q.n1 / 100, i = q.n2 / 100, h = q.n3 / 100;
  const fan = 1 + 0.52 * f ** 2, ipc = 1 + 7.4 * i ** 3.2, hpc = 1 + ((j.opr / (1 + 0.52 * (j.toga[0] / 100) ** 2) / (1 + 7.4 * (j.toga[1] / 100) ** 3.2)) - 1) * (h / (j.toga[2] / 100)) ** 3.5;
  const T0 = 288, k = 0.2857 / 0.9, t2 = T0 * fan ** k, t25 = t2 * ipc ** k, t3 = t25 * hpc ** k, p3 = fan * ipc * hpc;
  // TGT is read at the first LP turbine nozzle; the turbines ahead of it have already taken the compressor work out of the gas
  const t45 = q.tgt + 273, t44 = t45 + (t25 - t2) * 0.88 * q.lit, t4 = t44 + (t3 - t25) * 0.88 * q.lit, t5 = Math.max(290, t45 - (fan - 1) * 288 * 0.35 * (1 + j.bpr) * 0.26);
  const drop = (hot: number, cold: number) => (cold / hot) ** (3.9 / 0.9), p4 = p3 * 0.95, p44 = p4 * drop(t4, t44), p45 = p44 * drop(t44, t45), p5 = Math.max(1, p45 * drop(t45, t5));
  const rows: [string, string, number, number][] = [
    ['P0', 'Intake', T0, 1.013], ['P2', 'Fan', t2, 1.013 * fan], ['P25', 'IPC', t25, 1.013 * fan * ipc], ['P3', 'HPC', t3, 1.013 * p3], ['P4', 'Combustor', t4, 1.013 * p4],
    ['P44', 'HPT', t44, Math.max(1.013, 1.013 * p44)], ['P45', 'IPT', t45, Math.max(1.013, 1.013 * p45)], ['P5', 'LPT', t5, 1.013 * p5],
  ];
  rows.forEach(([id, label, K, bar], n) => { const s = (out[n] ??= { id, label, c: 0, bar: 0 }); s.id = id; s.label = label; s.c = K - 273; s.bar = bar; });
  return out;
}

export function startJet(s: SimState) {
  const q = s.jet!;
  if (q.phase !== 'off') return;
  q.phase = 'start'; q.peakTgt = 0; s.running = false; s.starter = true; s.starterT = 0; s.startEvt++;
}
export function stopJet(s: SimState) { const q = s.jet!; q.phase = 'off'; q.sav = q.ign = q.avail = false; s.running = s.starter = s.restart = false; }

export function stepJet(s: SimState, e: EnginePreset, dt: number, t: Tune) {
  const q = s.jet!, j = e.jet!, was = q.n1;
  if (s.restart && q.phase === 'off' && q.n3 < 8) { s.restart = false; startJet(s); }
  const lit = q.phase === 'run' || (q.phase === 'start' && q.n3 >= 25);
  q.lit += ((lit ? 1 : 0) - q.lit) * Math.min(1, dt * (lit ? 3 : 6));
  // a starter valve on bleed air: full duct pressure in half a second, shut and igniters off at 50 % N3
  q.sav = q.phase === 'start' && q.n3 < 50; q.ign = q.phase === 'start' && q.n3 >= 25 && q.n3 < 50;
  q.duct += ((q.sav ? 38 : 0) - q.duct) * Math.min(1, dt * 4);
  q.ats += ((q.sav ? Math.min(1, 0.35 + q.n3 / 60) : 0) - q.ats) * Math.min(1, dt * (q.sav ? 3 : 0.8));
  let push = 0, want = 0;                    // N3 acceleration, %/s
  if (q.phase === 'off') push = -(1.2 + q.n3 * 0.16);
  else if (q.phase === 'start') {
    push = (q.sav && q.duct > 30 ? 5.2 * (1 - 0.35 * q.n3 / 50) : 0) + q.lit * (1.2 + 0.09 * q.n3) - (q.duct > 30 || q.lit > 0.1 ? 0 : 0.4);
    if (q.n3 >= j.idle[2] - 0.4) { q.phase = 'run'; q.avail = true; s.running = true; s.starter = false; s.runT = 0; }
  } else {
    want = n3Line(j, n1For(j, s.throttle));
    // surge margin limits the acceleration at low speed, over-temperature at high speed
    const up = 3.4 + 9 * clamp((q.n3 - j.idle[2]) / 26) ** 1.4, down = 9;
    push = clamp((want - q.n3) * 3, -down, up / (0.6 + 0.4 * t.flywheel));
    s.runT += dt;
  }
  q.n3 = Math.max(0, q.n3 + push * dt);
  const line = lineAt(j, q.n3), spin = q.phase === 'off' ? 0.35 : 1;
  q.n2 += (line.n2 - q.n2) * Math.min(1, dt * spin * (1.6 + 0.04 * q.n2));
  q.n1 += (line.n1 - q.n1) * Math.min(1, dt * spin * (0.7 + 0.045 * q.n1) / (0.5 + 0.5 * t.flywheel));
  if (q.phase === 'off') { if (q.n3 < 0.3) q.n3 = 0; if (q.n2 < 0.3) q.n2 = 0; if (q.n1 < 0.15) q.n1 = 0; }
  q.thrustKn = q.lit * thrustAt(j, q.n1);

  // fuel: the steady need of this thrust, plus what is burnt to accelerate the shafts
  const load = q.thrustKn / j.thrustKn, extra = clamp(push / 12, -0.6, 1);
  const need = q.phase === 'start' ? 0.13 + 0.13 * clamp(q.n3 / j.idle[2]) : 0.24 + (j.fuelKgS - 0.24) * load ** 0.94;
  const flow = lit ? Math.max(0.12, need * (1 + (q.phase === 'run' ? 0.22 * extra : 0))) : 0;
  q.ff += (flow - q.ff) * Math.min(1, dt * 6);
  // little air passes a slow core, so a start runs hotter than idle: the light-off peak
  const hot = q.phase === 'start' ? 630 - 150 * clamp((q.n3 - 34) / (j.idle[2] - 34)) ** 1.5 : 480 + (j.tgt.toga - 38 - 480) * load ** 0.55 + 40 * Math.max(0, extra) * (1 - load);
  q.tgt += ((lit ? hot : s.oilC > 60 ? 60 : 25) - q.tgt) * Math.min(1, dt * (lit ? (q.phase === 'start' ? 1.1 : 1.8) : 0.12));
  if (q.phase === 'start') q.peakTgt = Math.max(q.peakTgt, q.tgt);

  s.rpm = (q.n1 / 100) * j.n100[0];
  s.alpha += (((q.n1 - was) / dt / 100) * j.n100[0] * Math.PI / 30 - s.alpha) * Math.min(1, dt * 8);
  s.torqueNm = e.peakNm * load; s.powerHp = e.peakHp * load ** 1.35;
  s.fuelGs = q.ff * 1000; s.fuelLh = (q.ff * 3600) / 0.8; s.egtC = q.tgt; s.headerC = q.tgt * 0.8; s.limiter = false; s.boostBar = s.mapBar = 0; s.air = load;
  const oil = q.n3 > 5 ? 95 : 20;
  s.oilC += (oil - s.oilC) * dt * 0.02; s.coolantC = s.oilC; s.oilBar += (2.8 * clamp(q.n3 / 60) ** 0.7 - s.oilBar) * Math.min(1, dt * 3); s.warming = false; s.starterT += dt;
  if (!s.paused) {
    const d = 6 * dt * s.timeScale, turn = (a: number, n: number, k: 0 | 1 | 2) => (a + (n / 100) * j.n100[k] * d) % 360;
    q.a1 = turn(q.a1, q.n1, 0); q.a2 = turn(q.a2, q.n2, 1); q.a3 = turn(q.a3, q.n3, 2);
    s.theta = (s.theta + (q.n1 / 100) * j.n100[0] * d) % 720;
  }
}
