/**
 * Physical-waveguide engine audio. The AudioWorklet (public/engine-worklet.js) integrates its own crank angle every
 * sample (phase-locked to the sim θ) and opens each cylinder's exhaust valve on that cylinder's firing schedule, so
 * firing order and odd-fire / cross-plane rhythms come from the same schedule the 3D view uses. The main thread only
 * posts smoothed parameters once a frame. Master chain: 28 Hz DC-blocker → Helmholtz body peak → dyno-room
 * convolution (~15 % wet) → compressor.
 */
// The worklet ships as its own file (public/engine-worklet.js): sandboxed hosts may refuse blob: worklet modules.

import type { CylinderGeom, EnginePreset, SoundProfile } from '../types/engine';

export type EngineVoice = Omit<SoundProfile, 'headerMs'> & {
  firing: number[]; sides: number[]; gains: number[]; delays: number[]; twoBanks: number; n: number; cylCc: number;
  pulseMs: number; idle: number; evo?: number; dual?: number; diesel?: number; twoStroke?: number; pipeRpm?: number; pingHz?: number;
  electric?: number; polePairs?: number; gearRatio?: number; maxRpm?: number;
};

/** Everything the worklet needs to voice one engine: its firing schedule in crank order plus its exhaust acoustics. */
export function engineVoice(e: EnginePreset, cyls: CylinderGeom[]): EngineVoice {
  if (e.electric) {
    // electric: no firing pulses; the worklet voices the inverter, magnetic orders and gear mesh instead
    return { ...e.sound, electric: 1, polePairs: e.electric.poles / 2, gearRatio: e.electric.gearRatio, maxRpm: e.electric.maxRpm,
      firing: [], sides: [], gains: [], delays: [], twoBanks: 0, n: 0, cylCc: 0, pulseMs: 1, idle: 0 };
  }
  if (e.rotary) {
    // rotary: each rotor fires once per shaft turn (two per 720°), through a long, abrupt peripheral exhaust port
    const { headerMs: _h, ...v } = e.sound, firing = [0, 180, 360, 540];
    return { ...v, firing, sides: firing.map(() => 0), gains: firing.map((_, i) => 1 + v.lump * Math.sin(i * 12.9898 + 9.1)),
      delays: firing.map(() => 0), twoBanks: 0, n: 4, cylCc: e.displacementCc / e.cylinders, idle: e.idle, electric: 0, pulseMs: 2.8 };
  }
  // two-strokes fire every revolution: each cylinder appears twice in the 720° schedule
  const ordered = [...cyls, ...(e.twoStroke ? cyls.map(c => ({ ...c, firingDeg: c.firingDeg + 360 })) : [])].sort((a, b) => a.firingDeg - b.firingDeg);
  const { headerMs, ...v } = e.sound;
  const cylCc = e.displacementCc / e.cylinders;
  // fixed per-cylinder pulse strength: real cylinders never breathe identically
  const gain = (i: number) => 1 + v.lump * Math.sin(i * 12.9898 + e.cylinders * 4.1414);
  return {
    ...v,
    firing: ordered.map(c => c.firingDeg),
    sides: ordered.map(c => (c.bankDeg < 0 ? 0 : 1)),
    gains: ordered.map(c => gain(c.index)),
    delays: ordered.map(c => headerMs?.[c.index] ?? 0),
    twoBanks: new Set(cyls.map(c => Math.sign(c.bankDeg))).size > 1 ? 1 : 0,
    n: ordered.length, cylCc, idle: e.idle, electric: 0,
    pulseMs: 0.8 + (cylCc / 1000) * 1.6,
    evo: e.twoStroke ? 95 : 128, dual: e.layout === 'V' || e.layout === 'W' ? 1 : 0, diesel: e.diesel ? 1 : 0,
    twoStroke: e.twoStroke ? 1 : 0, pipeRpm: e.pipeRpm ?? 0,
    // first radial chamber mode (Draper): f ≈ 1.84·c / (π·B), c ≈ 900 m/s in hot end gas
    pingHz: Math.min(11000, (1.84 * 900) / (Math.PI * e.boreMm / 1000)),
  };
}

/** Per-frame controls. Everything rhythmic is generated inside the worklet from these. */
export interface AudioParams {
  targetRpm: number; theta: number; throttle: number; load: number; boostBar: number; turboSpeed: number; turbo: number;
  revLimiterCut: number; exhaustMode: number; uelEnabled: number; scType: number; scLevel: number; vtec: number;
  vol: number; bov: number; bovMode: number; regen?: number; torque?: number; knock: number;
  shiftCut: number; shiftPop: number; crackleHeat: number; lambda: number;
  lope: number;
}

/** 220 ms damped dyno-room impulse response: a few early reflections then a noisy exponential tail. */
function roomIR(ctx: AudioContext) {
  const len = Math.round(ctx.sampleRate * 0.22), ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.055)) * 0.5;
    for (const [ms, a] of [[7, 0.6], [13, 0.4], [19 + ch * 3, 0.35], [31, 0.25]]) d[Math.round((ms / 1000) * ctx.sampleRate)] += a * (ch ? -1 : 1);
  }
  return ir;
}

export class EngineAudio {
  ctx?: AudioContext;
  node?: AudioWorkletNode;
  private master?: GainNode;
  private body?: BiquadFilterNode;
  private ready?: Promise<void>;
  private swapT = 0;

  start() {
    if (this.ready) { this.ctx?.resume(); return this.ready; }
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ready = this.ctx.audioWorklet.addModule(new URL('engine-worklet.js', document.baseURI).href).then(() => {
      const ctx = this.ctx!;
      this.node = new AudioWorkletNode(ctx, 'engine-proc', { outputChannelCount: [2] });
      this.master = ctx.createGain();
      const dcBlock = ctx.createBiquadFilter(); dcBlock.type = 'highpass'; dcBlock.frequency.value = 28; dcBlock.Q.value = 0.7;
      this.body = ctx.createBiquadFilter(); this.body.type = 'peaking'; this.body.Q.value = 1.2; this.body.gain.value = 4;
      const room = ctx.createConvolver(); room.buffer = roomIR(ctx);
      const wet = ctx.createGain(); wet.gain.value = 0.15;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.12;
      this.node.connect(this.master).connect(dcBlock).connect(this.body);
      this.body.connect(comp);
      this.body.connect(room).connect(wet).connect(comp);
      comp.connect(ctx.destination);
    });
    return this.ready;
  }

  /** Static per-engine voice. Swapped under a 20 ms fade so the change never clicks. */
  setEngine(v: EngineVoice, displacementCc: number) {
    const ctx = this.ctx, g = this.master?.gain;
    if (!ctx || !g || !this.node) return;
    const now = ctx.currentTime;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 0.02);
    clearTimeout(this.swapT);
    this.swapT = window.setTimeout(() => {
      this.node?.port.postMessage(v);
      // muffler-body Helmholtz resonance falls with engine size
      this.body?.frequency.setValueAtTime(Math.min(400, Math.max(60, 6000 / Math.sqrt(Math.max(100, displacementCc)))), ctx.currentTime);
      g.setValueAtTime(0, ctx.currentTime); g.linearRampToValueAtTime(1, ctx.currentTime + 0.02);
    }, 22);
  }

  set(p: AudioParams) { this.node?.port.postMessage(p); }

  suspend() { this.ctx?.suspend(); }
}
