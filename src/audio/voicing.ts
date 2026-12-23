import type { EnginePreset } from '../types/engine.ts';
import { STOCK_LAB, camSet, events } from '../sim/valvetrain.ts';
import { isTurbo } from '../sim/dyno.ts';

/**
 * Per-engine acoustics on top of the preset's SoundProfile (which keeps the pipe lengths, muffler cut-off and formants).
 * Defaults follow from the engine's own dimensions; VOICES holds what makes a particular engine recognisable.
 */
export interface Voicing {
  primaryMs: number;          // one-way travel time of an exhaust primary
  helmHz: number;             // muffler chamber (Helmholtz) resonance
  pipeDia: number;            // tailpipe bore, mm: sets the radiation corner and the pitch of the jet noise
  noise: number;              // turbulent jet-noise share of what the tailpipe radiates
  steep: number;              // how far a pressure pulse steepens in the primary: 0 round, 0.2 a crack
  tick: number;               // valve-seating tick
  inj: number;                // direct-injection tick at idle
  boom: number;               // how much a tall gear fills out the body and airbox under load
  shiftBang: number;          // bang of an upshift out of a pull: 1 = loud, 0 = none
  gearTeeth: number; gearWhine: number;   // gear-driven cams: teeth on the crank gear, level
  metal: number; metalHz: number;         // ring of thin primaries and housings
  vgt: number;                // variable-geometry turbo: whistle that is already there off boost
  lopeGain: number;           // scales the cam's idle lope
  orders: [number, number][]; // body bank: [multiple of crank speed, level]
  // starting: solenoid thud (Hz), ring-gear teeth, share of low growl and of high zing, racing gear whine, bark of the first firing, uneven rotary chug
  stClunk: number; stTeeth: number; stLow: number; stZing: number; stRace: number; stCatch: number; stRotary: number;
  trim: number;               // output trim so all engines sit at one loudness
}

const VOICES: Record<string, Partial<Voicing>> = {
  gcv160: { primaryMs: 0.35, helmHz: 210, pipeDia: 28, noise: 0.45, tick: 0.9, lopeGain: 1.6 },
  m8114: { noise: 0.38, tick: 0.8, lopeGain: 1.5 },
  ls3: { tick: 0.6, lopeGain: 1.6 },
  hellcat: { noise: 0.42, tick: 0.5, lopeGain: 1.2 },
  cummins67: { noise: 0.36, tick: 0.7, gearTeeth: 24, gearWhine: 0.15, vgt: 1 },
  // the five's 2.5× firing order against a 1.5× body order beats at crank speed: the warble
  ea855: { orders: [[0.5, 0.25], [1.5, 0.8], [2.5, 1], [5, 0.4]] },
  dfv: { noise: 0.42, gearTeeth: 21, gearWhine: 1, metal: 0.5, metalHz: 3400 },
  p912: { noise: 0.4, gearTeeth: 32, gearWhine: 0.9, metal: 0.4, metalHz: 2900 },
  r26b: { noise: 0.45, metal: 1, metalHz: 3100 },
  '13brew': { noise: 0.43, metal: 0.6, metalHz: 2600 },
  // a quiet luxury six: twin silencers, light roller followers, injectors you can just hear at idle, and an automatic that does not bang its shifts
  '4grfse': { noise: 0.34, tick: 0.16, inj: 0.5, boom: 0.4, shiftBang: 0.2, metal: 0.04, helmHz: 105 },
  // a 22 mm box silencer right at the port, and an 80 mm header into a cone the size of a thumb: both far shorter than anything on a car
  ms500i: { primaryMs: 0.3, noise: 0.42, pipeDia: 22, helmHz: 290, metal: 0.35, metalHz: 2900, stCatch: 0.35 },
  b2104: { primaryMs: 0.22, noise: 0.3, pipeDia: 12, helmHz: 900, metal: 0.6, metalHz: 5200 },
  yz250: { noise: 0.43, pipeDia: 30, metal: 0.7, metalHz: 3300 },
};

/** Measured by audiocheck.ts --trim: brings each engine's full-load loudness to the same level. */
const TRIM: Record<string, number> = {
  gcv160: 7.30, yz250: 0.57, m8114: 0.58, g16e: 0.76, r1cp4: 0.75, k20c1: 0.65, '3sge': 0.66, '13brew': 0.83, ej257: 0.66,
  ea855: 0.64, '2jz': 1.16, rb26: 1.21, cummins67: 0.69, '9a1': 1.21, vr38: 2.59, '4grfse': 1.06, ls3: 1.62, f136: 2.95, voodoo: 2.00,
  huracan: 0.90, f140ga: 2.60, w16: 3.41, tesla3d7: 0.76, i4m50: 1.12, taycan: 0.46, s58: 0.74, s85: 1.08, hellcat: 1.45,
  r26b: 0.90, dfv: 3.05, p912: 3.31, ms500i: 1.56, b2104: 0.73, trentxwb: 0.5,
};

export function voicing(e: EnginePreset): Voicing {
  const firing = e.rotary ? e.cylinders : e.twoStroke ? 1 : e.cylinders / 2, uneven = Math.min(1, e.sound.lump * 2 + e.sound.skew);
  // tuned primary length (m) from the exhaust-open duration and the redline; a turbo manifold is short, a rotary's port runner medium
  const evo = e.cam ? 180 - events(camSet(e, STOCK_LAB).ex, 0).open : 0;
  const m = e.rotary ? 0.5 : e.twoStroke || isTurbo(e.stockInduction) ? 0.35 : Math.max(0.3, Math.min(1, ((850 * (180 + evo)) / e.redline - 3) * 0.0254));
  // Wankel: the rotor turns at a third of shaft speed, so its 3rd order is 1× shaft
  const orders: [number, number][] = e.rotary ? [[1, 0.8], [firing, 0.7], [firing * 2, 0.35]]
    : e.twoStroke ? [[1, 1], [2, 0.6], [3, 0.25]]
    // odd-fire V10: 90/54° pairs put sidebands 2.5 orders either side of the 5th
    : e.cylinders === 10 && e.firingIntervals ? [[2.5, 0.8], [5, 1], [7.5, 0.6], [10, 0.25], [0.5, 0.15]]
    : [[firing, 0.8], [firing * 2, 0.3], ...[0.5, 1.5, 2.5].filter(o => o !== firing && o !== firing * 2).map((o): [number, number] => [o, 0.08 + 0.4 * uneven])];
  const race = e.id === 'dfv' || e.id === 'p912' || e.id === 'r26b' ? 1 : 0, big = e.cylinders >= 8 && !race ? 1 : 0;
  return {
    stClunk: e.diesel ? 82 : big ? 108 : race ? 178 : 150, stTeeth: e.cylinders === 1 ? 72 : 118, stLow: e.diesel ? 1 : big ? 0.75 : 0.25, stZing: e.diesel ? 0.15 : big ? 0.45 : 1, stRace: race, stCatch: race ? 0.8 : e.rotary ? 0.7 : 0, stRotary: e.rotary ? 1 : 0,
    primaryMs: m / 0.52, helmHz: Math.min(400, Math.max(60, 6000 / Math.sqrt(Math.max(100, e.displacementCc)))),
    pipeDia: Math.max(28, Math.min(110, 22 + 2.6 * Math.sqrt(e.peakHp))), noise: 0.4, steep: 0.05 + 0.12 * e.sound.sharp, tick: e.rotary || e.twoStroke ? 0 : e.valvetrain === 'OHV' ? 0.5 : 0.25,
    inj: 0, boom: 0, shiftBang: 1, gearTeeth: 0, gearWhine: 0, metal: 0.1, metalHz: 3000, vgt: 0, lopeGain: 1, orders, trim: TRIM[e.id] ?? 1, ...VOICES[e.id],
  };
}
