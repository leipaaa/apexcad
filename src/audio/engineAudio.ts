/**
 * Engine audio, two sources behind one set of controls:
 *  synth – the AudioWorklet (public/engineWorkletV3.js) solves each cylinder's exhaust blowdown per sample, from valve and
 *          volume tables sampled here off the same camshafts and firing schedule the 3D view uses;
 *  clip  – the user's own recordings (sampleEngine.ts), played granularly by that worklet, with the live events on top.
 * The main thread only posts parameters once a frame; the worklet smooths them. Saturation is in the worklet, the rest of
 * the master chain is here: dyno-bay convolution → 25 Hz DC blocker → compressor → on/off fade.
 */
// The worklet ships as its own file in public/: sandboxed hosts may refuse blob: worklet modules.

import type { CamLab, CylinderGeom, EnginePreset, SoundProfile, StarterKind } from '../types/engine.ts';
import { STOCK_LAB, camSet, curtain, liftAt, stockSet, type Lobe, type Side } from '../sim/valvetrain.ts';
import { pinDistance } from '../sim/kinematics.ts';
import { firePhase } from '../sim/rotary.ts';
import { ClipBank, type ClipInfo } from './sampleEngine.ts';
import { voicing, type Voicing } from './voicing.ts';

export type { ClipInfo } from './sampleEngine.ts';
export type AudioSource = 'synth' | 'clip';

export type EngineVoice = Omit<SoundProfile, 'headerMs' | 'lump' | 'sharp' | 'level'> & Partial<Omit<Voicing, 'primaryMs'>> & {
  id: string; electric: number; n: number;
  /** One entry per firing in the 720° schedule: crank angle, bank, strength, primary travel time (ms), on the long side of a UEL header. */
  firing: number[]; sides: number[]; gains: number[]; delays: number[]; long: number[]; twoBanks: number;
  /** Per degree of cycle phase (721 entries): exhaust and intake flow area in mm² (cams at park), cylinder volume in cc. */
  ex?: Float32Array; exHi?: Float32Array; in?: Float32Array; vol?: Float32Array; aRef?: number; volRef?: number;
  /** Lift-area under the (low / high) exhaust lobe against the stock one, squared: a cam that flows more opens the sound up. */
  flow?: number; flowHi?: number;
  /** Cam advance to use when the host sends no live value. */
  exAdv?: number; inAdv?: number;
  cylCc?: number; redline?: number; idle?: number; dual?: number; diesel?: number; twoStroke?: number; pipeRpm?: number; pingHz?: number;
  polePairs?: number; slots?: number; finalRatio?: number; lowRatio?: number; maxRpm?: number; soundModes?: number;
  /** Turbofan: fan blades, and turns per second of each shaft at 100 %. */
  jet?: number; blades?: number; n1Hz?: number; n2Hz?: number; n3Hz?: number;
};

const table = (f: (deg: number) => number) => Float32Array.from({ length: 721 }, (_, i) => f(i));
/** Opens over `ramp` degrees, stays open, closes over `ramp`. */
const port = (open: number, close: number, area: number, ramp: number) => table(p => area * Math.max(0, Math.min(1, (p - open) / ramp, (close - p) / ramp)));
const smooth = (x: number) => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2;

/** Flow area against cycle phase: the valve curtain at small lift, choking on the port throat at high lift. */
function valveArea(e: EnginePreset, side: Side, lobe: Lobe) {
  const d = 0.85 * (side === 'in' ? e.cam!.valveIn : e.cam!.valveEx), throat = (Math.PI / 4) * d * d * (e.valvesPerCyl / 2);
  return table(p => { const c = curtain(e, side, liftAt(lobe, p)); return c / Math.sqrt(1 + (c / throat) ** 2); });
}

/** Gas side of one engine: areas, volume, and the reference values the worklet normalises with (always the stock cam's). */
function breathing(e: EnginePreset, cam: CamLab) {
  const cc = e.displacementCc / e.cylinders, vc = cc / (e.compression - 1);
  if (e.rotary) {
    // peripheral exhaust port: opens ~75° before BDC (270° of shaft), shuts ~60° after exhaust TDC (540°).
    // shortcut: a face really needs 1080° of shaft; intake and compression are squeezed into the last 115° of this 720° cycle, matters only if rotary intake noise does
    const ex = port(195, 605, e.rotary.peripheral ? 1700 : 1150, 40);
    return { ex, in: port(610, 662, 0.25, 12), aRef: ex[400], volRef: vc + cc / 2,
      vol: table(p => vc + cc * (p < 540 ? (1 - Math.cos((p * Math.PI) / 270)) / 2 : p < 605 ? 0 : p < 662 ? smooth((p - 605) / 57) : smooth((720 - p) / 58))) };
  }
  const r = e.strokeMm / 2, area = (Math.PI / 4) * e.boreMm ** 2, drop = (p: number) => r + e.rodMm - pinDistance(p, r, e.rodMm);
  const vol = table(p => vc + (area * drop(p)) / 1000);
  if (e.twoStroke || !e.cam) {
    // piston-controlled exhaust port 0.68 bores wide, open from 88° after TDC; the reeds breathe while the piston rises.
    // This entry covers the first revolution, its twin in the schedule the second. shortcut: the YPVS power valve is not modelled
    const ex = table(p => (p < 360 ? 0.68 * e.boreMm * Math.max(0, drop(p) - drop(88)) : 0));
    return { ex, in: table(p => (p > 180 && p < 360 ? 1 : 0)), vol, aRef: ex[180], volRef: vol[95] };
  }
  const sum = (t: Float32Array) => t.reduce((a, b) => a + b, 0);
  const set = camSet(e, cam), ex = valveArea(e, 'ex', set.ex), exHi = set.exHi && valveArea(e, 'ex', set.exHi), stockEx = valveArea(e, 'ex', stockSet(e).ex), stock = stockSet(e), aRef = Math.max(...stockEx), inRef = Math.max(...valveArea(e, 'in', stock.in));
  const flow = (t: Float32Array) => (sum(t) / sum(stockEx)) ** 2;
  return { ex, exHi, flow: flow(ex), flowHi: flow(exHi ?? ex), in: valveArea(e, 'in', set.in).map(a => Math.min(1, (3 * a) / inRef)), vol, aRef, volRef: vol[130] };
}

/** Everything the worklet needs to voice one engine. Pass the Valve Timing Lab's cam to hear it. */
export function engineVoice(e: EnginePreset, cyls: CylinderGeom[], cam: CamLab = STOCK_LAB): EngineVoice {
  const { headerMs, lump, sharp: _s, level: _l, ...sound } = e.sound, { primaryMs, ...voice } = voicing(e);
  const id = `${e.id}|${e.eraLabel ?? ''}`;
  if (e.electric) {
    // electric: no firing pulses; the worklet voices the inverter, magnetic orders, gear mesh and cabin sound instead
    const m = e.electric;
    return { ...sound, id, trim: voice.trim, electric: 1, n: 0, firing: [], sides: [], gains: [], delays: [], long: [], twoBanks: 0, polePairs: m.poles / 2, slots: m.slots,
      finalRatio: m.gearRatio, lowRatio: m.gears ? m.gears[0] / m.gearRatio : 1, maxRpm: m.maxRpm, soundModes: m.soundModes ? 1 : 0 };
  }
  if (e.jet) return { ...sound, id, trim: voice.trim, stClunk: 95, electric: 0, jet: 1, n: 0, firing: [], sides: [], gains: [], delays: [], long: [], twoBanks: 0, blades: e.jet.blades, n1Hz: e.jet.n100[0] / 60, n2Hz: e.jet.n100[1] / 60, n3Hz: e.jet.n100[2] / 60 };
  // one entry per firing in 720°: a rotor and a two-stroke cylinder fire every revolution, so they appear twice
  const one = e.rotary ? Array.from({ length: e.cylinders }, (_, k) => ({ index: k, bankDeg: 0, firingDeg: firePhase(e.rotary!, k) })) : cyls;
  const ordered = [...one, ...(e.rotary || e.twoStroke ? one.map(c => ({ ...c, firingDeg: c.firingDeg + 360 })) : [])].sort((a, b) => a.firingDeg - b.firingDeg);
  const cylCc = e.displacementCc / e.cylinders, twoBanks = new Set(one.map(c => Math.sign(c.bankDeg))).size > 1 ? 1 : 0;
  return {
    ...sound, ...voice, id, electric: 0, n: ordered.length, twoBanks,
    firing: ordered.map(c => c.firingDeg),
    sides: ordered.map(c => (c.bankDeg < 0 ? 0 : 1)),
    // fixed per-cylinder pulse strength: real cylinders never breathe identically
    gains: ordered.map(c => 1 + lump * Math.sin(c.index * 12.9898 + e.cylinders * 4.1414)),
    delays: ordered.map(c => primaryMs + (headerMs?.[c.index] ?? 0)),
    long: ordered.map((c, i) => (twoBanks ? (c.bankDeg < 0 ? 0 : 1) : i % 2)),
    ...breathing(e, cam), exAdv: cam.exPhase, inAdv: cam.inPhase,
    cylCc, redline: e.redline, idle: e.idle, dual: e.layout === 'V' || e.layout === 'W' ? 1 : 0, diesel: e.diesel ? 1 : 0,
    twoStroke: e.twoStroke ? 1 : 0, pipeRpm: e.pipeRpm ?? 0,
    // first radial chamber mode (Draper): f ≈ 1.84·c / (π·B), c ≈ 900 m/s in hot end gas; a rotary's flat chamber rings high
    pingHz: e.boreMm ? Math.min(11000, (1.84 * 900) / ((Math.PI * e.boreMm) / 1000)) : 7000,
  };
}

/** Per-frame controls. Everything rhythmic is generated inside the worklet from these. */
export interface AudioParams {
  targetRpm: number; theta: number; throttle: number; load: number; boostBar: number; turboSpeed: number; turbo: number;
  revLimiterCut: number; exhaustMode: number; uelEnabled: number; vtec: number;
  scType: number; scLevel: number;            // 0 none, 1 Roots, 2 centrifugal, 3 twin-screw
  vol: number; bov: number; bovMode: number; regen?: number; torque?: number; knock: number;
  shiftCut: number; shiftPop: number; crackleHeat: number; lambda: number;
  popOk?: number;                             // 1 while unburnt fuel may light (sim/drivetrain.ts canPop); left out = no pops
  drag?: number;                              // how hard the car leans on the engine: 0 out of gear .. 1 in top
  lope: number;
  starter?: number;                           // 1 while the starter motor turns the engine (SimState.starter)
  burn?: number;                              // strength of this cycle against nominal (SimState.burn)
  exAdv?: number; inAdv?: number;             // live cam advance incl. phasers, crank degrees (SimState.exAdv / inAdv)
  evMode?: 0 | 1 | 2;                         // Comfort / Sport / Eco Pro (Tune.evSound); only cars with the switch react
  stKind?: number; pinion?: number; cord?: number; startEvt?: number;   // STARTER_CODE, pinion or wheel travel, cord travel, start counter
  n1?: number; n2?: number; n3?: number; duct?: number; sav?: number; lit?: number;   // turbofan: shafts and duct pressure 0..1, start valve, flame
  evLock?: number;                            // 2-speed axle: 0 = 1st, 1 = 2nd (SimState.evLock)
}

/** Starter kinds as the worklet numbers them. */
export const STARTER_CODE: Record<StarterKind, number> = { 'electric-bendix': 1, 'recoil-pull': 2, 'pull-start': 2, 'bump-box': 3, 'air-turbine': 4, none: 5 };

/** 260 ms dyno-bay impulse response: a few early wall reflections, then a noisy tail whose top dies first, like painted concrete. */
function bayIR(ctx: AudioContext) {
  const fs = ctx.sampleRate, len = Math.round(fs * 0.26), ir = ctx.createBuffer(2, len, fs);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) { const t = i / fs; lp += (Math.random() * 2 - 1 - lp) * (0.12 + 0.6 * Math.exp(-t / 0.05)); d[i] = lp * Math.exp(-t / 0.055) * 0.5; }
    for (const [ms, a] of [[7, 0.6], [13, 0.4], [19 + ch * 3, 0.35], [31, 0.25]]) d[Math.round((ms / 1000) * fs)] += a * (ch ? -1 : 1);
  }
  return ir;
}

/** Time constants of the sound switching on and off, seconds. */
const FADE_IN = 0.08, FADE_OUT = 0.025;

export class EngineAudio {
  ctx?: AudioContext;
  node?: AudioWorkletNode;
  private ready?: Promise<void>;
  private fade?: GainNode;
  private wanted = false;
  private sleep?: ReturnType<typeof setTimeout>;
  private voice?: EngineVoice;
  private source: AudioSource = 'synth';
  private clips = new ClipBank();

  /** Turn the sound on. Call it from a click, tap or key press: browsers keep a context silent until then. */
  start() {
    this.wanted = true;
    if (this.ready) { this.wake(); return this.ready; }
    const ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ready = ctx.audioWorklet.addModule(new URL('engineWorkletV3.js', document.baseURI).href).then(() => {
      const node = new AudioWorkletNode(ctx, 'engine-v3', { outputChannelCount: [2] });
      const bay = ctx.createConvolver(); bay.buffer = bayIR(ctx);
      const wet = ctx.createGain(); wet.gain.value = 0.13;
      const dcBlock = ctx.createBiquadFilter(); dcBlock.type = 'highpass'; dcBlock.frequency.value = 25; dcBlock.Q.value = 0.7;
      const comp = ctx.createDynamicsCompressor();     // catches peaks only
      comp.threshold.value = -10; comp.knee.value = 10; comp.ratio.value = 2.5; comp.attack.value = 0.005; comp.release.value = 0.15;
      node.connect(dcBlock); node.connect(bay).connect(wet).connect(dcBlock);
      const fade = this.fade = ctx.createGain(); fade.gain.value = 0;
      dcBlock.connect(comp).connect(fade).connect(ctx.destination);
      this.node = node;
      // whatever was chosen before the sound came on
      if (this.voice) node.port.postMessage({ voice: this.voice });
      this.postClips(); this.setSource(this.source);
      // a hidden page runs no frames, so the engine would drone on at its last rpm
      document.addEventListener('visibilitychange', () => { if (document.hidden) this.rest(); else if (this.wanted) this.wake(); });
      if (this.wanted) this.wake(); else this.rest();
    }).catch(err => { this.ready = undefined; this.wanted = false; ctx.close(); throw err; });      // the next press tries again
    return this.ready;
  }

  /** Per-engine voice. A new engine swaps in under a 20 ms fade out and in; the same engine with another cam changes without a gap. */
  setEngine(v: EngineVoice, _displacementCc?: number) { this.voice = v; this.node?.port.postMessage({ voice: v }); }

  set(p: AudioParams) { this.node?.port.postMessage(p); }

  /** Synth or the user's clips. With no clips loaded the synth keeps playing. */
  setSource(s: AudioSource) { this.source = s; this.node?.port.postMessage({ src: s === 'clip' ? 1 : 0 }); }

  async addClip(file: File, baseRpm: number): Promise<ClipInfo[]> { await this.clips.add(file, baseRpm); return this.postClips(); }
  removeClip(i: number): ClipInfo[] { this.clips.remove(i); return this.postClips(); }
  setClipRpm(i: number, rpm: number): ClipInfo[] { this.clips.setRpm(i, rpm); return this.postClips(); }
  private postClips() { this.node?.port.postMessage({ clips: this.clips.forWorklet }); return this.clips.infos; }

  /** Turn the sound off. */
  suspend() { this.wanted = false; this.rest(); }

  // setTargetAtTime starts from wherever the gain is by then, so a quick off and on never jumps
  private wake() { clearTimeout(this.sleep); this.ctx?.resume(); this.fade?.gain.setTargetAtTime(1, this.ctx!.currentTime, FADE_IN); }
  private rest() {
    clearTimeout(this.sleep); this.fade?.gain.setTargetAtTime(0, this.ctx!.currentTime, FADE_OUT);
    this.sleep = setTimeout(() => this.ctx?.suspend(), FADE_OUT * 8000);                           // −70 dB by then
  }
}
