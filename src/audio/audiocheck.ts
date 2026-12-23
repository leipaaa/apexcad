// Run: node --experimental-strip-types src/audio/audiocheck.ts — renders the real worklet offline and asserts what can be measured.
// It cannot tell whether an engine sounds right: that needs ears. Add --expose-gc to measure allocations. `--trim` prints the loudness table for voicing.ts instead.
// `--part=1/4` … `--part=4/4` split it for running side by side; without it everything runs.
import { ENGINES } from '../data/engines.ts';
import { buildCylinders } from '../sim/kinematics.ts';
import { boostAt, isTurbo } from '../sim/dyno.ts';
import { STOCK_LAB, idleLope } from '../sim/valvetrain.ts';
import { starterOf } from '../sim/starter.ts';
import type { CamLab, EnginePreset } from '../types/engine.ts';
import { EngineAudio, STARTER_CODE, engineVoice, type AudioParams } from './engineAudio.ts';
import type { ClipData } from './sampleEngine.ts';

const FS = 48000, BLOCK = 128, G = globalThis as any;
interface Proc { port: { onmessage(ev: { data: unknown }): void }; process(i: unknown[], o: Float32Array[][]): boolean; ang: number; popEnv: Float32Array; v: { id: string } }
let Engine!: new () => Proc;
G.sampleRate = FS;
G.AudioWorkletProcessor = class { port = { onmessage: null }; };
G.registerProcessor = (_name: string, c: new () => Proc) => { Engine = c; };
const worklet = '../../public/engineWorkletV3.js';
await import(worklet);

let fails = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fails++; console.error('FAIL', msg); } };
const get = (id: string) => ENGINES.find(e => e.id === id) ?? (() => { throw new Error(`no engine ${id}`); })();

// ---------------------------------------------------------------- rendering
/** The controls App.tsx would send for an engine held at one rpm. */
function params(e: EnginePreset, rpm: number, throttle: number, more: Partial<AudioParams> = {}): Partial<AudioParams> {
  const turbo = isTurbo(e.stockInduction), ind = { kind: e.stockInduction, boostBar: e.stockBoostBar };
  const boostBar = e.electric ? 0 : boostAt(e, ind, rpm) * throttle ** 1.5;
  // a jet held at a fan speed: the other shafts from its idle and take-off points
  const j = e.jet, x = j ? Math.max(0, (rpm / j.n100[0] * 100 - j.idle[0]) / (j.toga[0] - j.idle[0])) : 0, shaft = (k: 1 | 2) => (j!.idle[k] + (j!.toga[k] - j!.idle[k]) * Math.sqrt(x)) / 100;
  return {
    ...(j ? { n1: rpm / j.n100[0], n2: shaft(1), n3: shaft(2), lit: 1, duct: 0, sav: 0 } : null), stKind: STARTER_CODE[starterOf(e)], pinion: 0, cord: 0,
    targetRpm: rpm, throttle, load: Math.max(throttle, 0.1), boostBar, turbo: turbo ? 1 : 0, turboSpeed: turbo ? boostBar / Math.max(0.4, e.stockBoostBar) : 0,
    scType: ({ 'roots-sc': 1, 'centrifugal-sc': 2, 'twin-screw-sc': 3 } as Record<string, number>)[e.stockInduction] ?? 0, scLevel: e.stockBoostBar,
    exhaustMode: 0, uelEnabled: 0, vtec: 0, vol: 0.6, bov: 0, bovMode: 0, knock: 0, shiftCut: 0, shiftPop: 0, revLimiterCut: 0, crackleHeat: 0.5, lambda: 1,
    torque: e.electric ? throttle : 0, lope: idleLope(e, STOCK_LAB), ...more,
  };
}
const send = (p: Proc, d: unknown) => p.port.onmessage({ data: d });
function run(p: Proc, seconds: number) {
  const n = Math.round((seconds * FS) / BLOCK), L = new Float32Array(n * BLOCK), R = new Float32Array(n * BLOCK);
  for (let b = 0; b < n; b++) p.process([], [[L.subarray(b * BLOCK, (b + 1) * BLOCK), R.subarray(b * BLOCK, (b + 1) * BLOCK)]]);
  return { L, R };
}
const start = (e: EnginePreset, d: Partial<AudioParams>, cam?: CamLab) => {
  const p = new Engine(); send(p, d); send(p, { voice: engineVoice(e, buildCylinders(e), cam) }); return p;
};
/** Two seconds once everything has settled. */
const render = (e: EnginePreset, d: Partial<AudioParams>, cam?: CamLab) => { const p = start(e, d, cam); run(p, 0.7); return run(p, 2).L; };

// ---------------------------------------------------------------- measuring
const N = 65536, HZ = FS / N;
/** Hann-windowed power spectrum, bin width 0.73 Hz. */
function spectrum(x: Float32Array) {
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0, bits = 16; i < N; i++) { let j = 0; for (let b = 0; b < bits; b++) j |= ((i >> b) & 1) << (bits - 1 - b); re[j] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); }
  for (let len = 2; len <= N; len *= 2) for (let k = 0; k < len / 2; k++) {
    const c = Math.cos((2 * Math.PI * k) / len), s = -Math.sin((2 * Math.PI * k) / len);
    for (let i = k; i < N; i += len) { const j = i + len / 2, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; }
  }
  return Float64Array.from({ length: N / 2 }, (_, i) => re[i] ** 2 + im[i] ** 2);
}
const band = (S: Float64Array, lo: number, hi: number) => { let s = 0; for (let i = Math.max(1, Math.round(lo / HZ)); i <= hi / HZ && i < S.length; i++) s += S[i]; return s; };
/** dB of a line at f over the mean level of its neighbourhood, a few Hz to either side. */
const lineDb = (S: Float64Array, f: number, w = 2.5) => 10 * Math.log10(band(S, f - w, f + w) / ((band(S, f - 5 * w, f - 2 * w) + band(S, f + 2 * w, f + 5 * w)) / 6 * 5));
/** Spectral shape in third-octave-like bands, normalised, for comparing two renders regardless of loudness. */
const shapeOf = (S: Float64Array) => { const b = Array.from({ length: 24 }, (_, i) => band(S, 40 * 2 ** (i / 3), 40 * 2 ** ((i + 1) / 3))), t = b.reduce((a, c) => a + c, 0); return b.map(x => 10 * Math.log10(x / t + 1e-5)); };
const shapeDiff = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length);
const rms = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };
const peak = (x: Float32Array) => { let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return m; };
const centroid = (S: Float64Array) => { let a = 0, b = 0; for (let i = 1; i < S.length; i++) { a += S[i] * i * HZ; b += S[i]; } return a / b; };
/** Loudness-ish level: rms with the ear's insensitivity under ~200 Hz. */
const loud = (x: Float32Array) => { const S = spectrum(x); let s = 0; for (let i = 1; i < S.length; i++) { const f = i * HZ; s += S[i] * (f * f) / (f * f + 200 * 200); } return Math.sqrt(s) / N; };
/** Share of the amplitude that is not on a line of the 720° cycle (noise and cycle-to-cycle variation), 60 Hz – 5 kHz. */
const noiseShare = (S: Float64Array, rpm: number) => { let on = 0, off = 0; const f0 = rpm / 120; for (let i = Math.round(60 / HZ); i < 5000 / HZ; i++) { const o = (i * HZ) / f0; if (Math.abs(o - Math.round(o)) * f0 < 3) on += S[i]; else off += S[i]; } return Math.sqrt(off / (on + off)); };

const all = ENGINES.flatMap(x => x.eras ?? [x]);
const argv: string[] = G.process.argv;
const [part, parts] = (argv.find(a => a.startsWith('--part='))?.slice(7) ?? '0/1').split('/').map(Number), mine = part ? all.filter((_, i) => i % parts === part - 1) : all, once = part < 2;
if (argv.includes('--trim')) {
  for (const e of ENGINES.filter((_, i) => !part || i % parts === part - 1)) {
    const rpm = e.jet ? e.redline * 0.9 : e.electric ? e.electric.maxRpm / 2 : e.redline * 0.7, V = { ...engineVoice(e, buildCylinders(e)), trim: 1 };
    let t = 1;
    for (let i = 0; i < 6; i++) { const p = new Engine(); send(p, params(e, rpm, 1)); send(p, { voice: { ...V, trim: t } }); run(p, 0.7); t *= (0.045 / loud(run(p, 2).L)) ** 1.1; }
    console.log(`  ${/^\d/.test(e.id) ? `'${e.id}'` : e.id}: ${t.toFixed(2)},`);
  }
} else {
  // ---------------------------------------------------------------- schedules
  const firing = (id: string) => engineVoice(get(id), buildCylinders(get(id))).firing.join();
  check(firing('13brew') === '0,180,360,540', `13B fires ${firing('13brew')}`);
  check(firing('r26b') === '0,90,180,270,360,450,540,630', `R26B fires ${firing('r26b')}`);
  check(firing('yz250') === '0,360', `YZ250 fires ${firing('yz250')}`);
  check(firing('m8114') === '0,315', `Harley fires ${firing('m8114')}`);

  // ---------------------------------------------------------------- every engine at idle, mid and redline
  for (const e of mine) {
    const top = e.electric?.maxRpm ?? e.redline;
    for (const [what, rpm, thr] of [['idle', e.electric ? 1000 : e.idle, e.electric ? 0.3 : 0], ['mid', top * 0.6, 0.6], ['redline', top * 0.97, 1]] as const) for (const mode of [0, 2]) {
      const x = render(e, params(e, rpm, thr, { exhaustMode: mode, vtec: e.vtec && what === 'redline' ? 1 : 0 })), n = `${e.id} ${what} mode ${mode}`, S = spectrum(x), r = rms(x);
      check(x.every(Number.isFinite), `${n}: not finite`);
      check(r > 0.004, `${n}: silent (rms ${r.toFixed(4)})`);
      let hot = 0; for (const v of x) if (Math.abs(v) > 0.87) hot++;
      check(peak(x) < 0.91 && hot / x.length < 0.002, `${n}: clips (${((hot / x.length) * 100).toFixed(2)} % of samples)`);
      if (e.jet) {
        const f = (rpm / 60) * e.jet.blades; check(lineDb(S, f) > (what === 'idle' ? 6 : 3), `${n}: blade passing at ${f.toFixed(0)} Hz only ${lineDb(S, f).toFixed(1)} dB over the roar`);
      } else if (!e.electric) {
        // the strongest of the firing frequency's first harmonics stands clear of what surrounds it (odd-fire engines repeat every second firing)
        const nF = engineVoice(e, buildCylinders(e)).n, f = (rpm * nF) / 120, w = Math.min(2.5, rpm / 120 / 6), db = Math.max(...(e.firingIntervals ? [0.5, 1, 1.5, 2] : [1, 2, 3]).map(h => lineDb(S, f * h, w)));
        check(db > (what === 'idle' ? 3 : 8), `${n}: firing frequency ${f.toFixed(0)} Hz only ${db.toFixed(1)} dB over its surroundings`);
      }
      if (argv.includes('--table')) console.log(e.id.padEnd(10), what.padEnd(8), mode, 'rms', r.toFixed(3), 'peak', peak(x).toFixed(2), 'centroid', centroid(S).toFixed(0).padStart(5), 'noise', noiseShare(S, rpm).toFixed(2),
        'bands <150/600/2.4k/up %', [[20, 150], [150, 600], [600, 2400], [2400, 20000]].map(([a, b]) => ((100 * band(S, a, b)) / band(S, 20, 20000)).toFixed(0)).join('/'));
    }
  }

  if (once) {
  // ---------------------------------------------------------------- the cam is audible
  const k20 = get('k20c1'), dB = (r: number) => 20 * Math.log10(r), spec = (e: EnginePreset, d: Partial<AudioParams>, cam?: CamLab) => shapeOf(spectrum(render(e, d, cam)));
  /** Level (dB) of each engine order up to 4 kHz, averaged over 8 s; jet and turbo noise off, so the pulses themselves are compared. */
  const ordersOf = (e: EnginePreset, d: Partial<AudioParams>, cam?: CamLab) => {
    const p = new Engine(); send(p, d); send(p, { voice: { ...engineVoice(e, buildCylinders(e), cam), noise: 0, whistle: 0 } });
    const f = d.targetRpm! / 120 * (e.firingIntervals ? 1 : engineVoice(e, buildCylinders(e)).n), S = [0, 1, 2, 3, 4, 5].map(() => (run(p, 0.7), spectrum(run(p, 1.4).L)));
    return Array.from({ length: Math.floor(4000 / f) }, (_, h) => 10 * Math.log10(S.reduce((s, x) => s + band(x, f * (h + 1) - 3, f * (h + 1) + 3), 0)));
  };
  // the same render twice differs by its random cycles only; a real change has to beat that by a wide margin and be big enough to hear
  const differs = (e: EnginePreset, d: Partial<AudioParams>, more: Partial<AudioParams>, cam: CamLab | undefined, name: string, min = 1.5) => {
    const a = ordersOf(e, d), again = shapeDiff(a, ordersOf(e, d)), diff = shapeDiff(a, ordersOf(e, { ...d, ...more }, cam));
    if (argv.includes('--table')) console.log(`${e.id} ${name}: ${diff.toFixed(1)} dB per order (repeat ${again.toFixed(1)})`);
    check(diff > Math.max(min, 2 * again), `${e.id}: ${name} changes the orders by only ${diff.toFixed(2)} dB (repeat ${again.toFixed(2)})`);
  };
  differs(k20, params(k20, 5000, 1), { vtec: 1 }, undefined, 'VTEC', 3);
  differs(k20, params(k20, 5000, 1), {}, { ...STOCK_LAB, exDur: 24 }, 'exhaust duration');
  differs(k20, params(k20, 5000, 1), {}, { ...STOCK_LAB, lift: 1.15 }, 'lift');
  const s58 = get('s58');
  differs(s58, params(s58, 4000, 1), { exAdv: -60 }, undefined, 'VANOS');
  for (const id of ['ls3', 's85']) differs(get(id), params(get(id), 4000, 1), {}, { ...STOCK_LAB, exDur: 24 }, 'exhaust duration');

  // ---------------------------------------------------------------- signatures
  const dfv = get('dfv'), dv = engineVoice(dfv, buildCylinders(dfv));
  check(lineDb(spectrum(render(dfv, params(dfv, 9000, 0.6))), 150 * dv.gearTeeth!) > 10, 'DFV gear whine stands out');
  const hc = get('hellcat'), scream = (sc: number) => lineDb(spectrum(render(hc, params(hc, 5500, 1, { scType: sc }))), (5500 / 60) * 7.08 * 2, 1.5);
  check(scream(3) > scream(0) + 6, 'twin-screw scream stands out');
  check(lineDb(spectrum(render(get('s85'), params(get('s85'), 6000, 1))), 250) > 12, 'S85 carries its 2.5-order sideband');
  check(lineDb(spectrum(render(get('ea855'), params(get('ea855'), 4000, 1))), 100) > 12, 'Audi five carries its 1.5-order warble');

  // ---------------------------------------------------------------- electric
  const i4 = get('i4m50'), tay = get('taycan'), ev = (rpm: number, evMode: 0 | 1 | 2) => rms(render(i4, params(i4, rpm, 1, { evMode })));
  check(ev(2000, 2) < 0.002, `Eco Pro at town speed is silent (${ev(2000, 2).toFixed(4)})`);
  check(ev(9000, 2) < 0.35 * ev(9000, 0), 'Eco Pro at speed leaves road noise only');
  check(shapeDiff(spec(i4, params(i4, 6000, 1, { evMode: 0 })), spec(i4, params(i4, 6000, 1, { evMode: 1 }))) > 3, 'Sport differs from Comfort');
  // same road speed either side of the shift: the rotor tone halves, the final drive's stays
  const tone = (rpm: number, lock: number, f: number) => lineDb(spectrum(render(tay, params(tay, rpm, 1, { evLock: lock }))), f), fe = (rpm: number) => (rpm / 60) * (tay.electric!.poles / 2) * 3;
  check(tone(10000, 0, fe(10000)) > 15 && tone(5000, 1, fe(5000)) > 15 && tone(5000, 1, fe(10000) * 1.013) < 10, 'Taycan rotor whine drops an octave in the 1–2 shift');

  // ---------------------------------------------------------------- no clicks, no gaps
  /** Largest second difference: a step or a kink stands out, smooth sound does not. */
  const kink = (x: Float32Array) => { let m = 0; for (let i = 2; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2])); return m; };
  const join = (xs: Float32Array[]) => { const o = new Float32Array(xs.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of xs) { o.set(x, i); i += x.length; } return o; };
  const ls3 = get('ls3'), voice = (e: EnginePreset, cam?: CamLab) => ({ voice: engineVoice(e, buildCylinders(e), cam) });
  {
    const p = start(ls3, params(ls3, 2500, 0.5)); run(p, 1); const before = kink(run(p, 1).L), xs: Float32Array[] = [];
    // eight presets in 0.2 s, faster than a fade: only the last one may remain
    for (const id of ['w16', 'ls3', 'm8114', 'vr38', 'ls3', 'w16', 'm8114', 'ls3']) { const e = get(id); send(p, params(e, 2500, 0.5)); send(p, voice(e)); xs.push(run(p, 0.025).L); }
    xs.push(run(p, 0.5).L);
    check(kink(join(xs)) < 1.8 * before, `switching presets clicks (${kink(join(xs)).toFixed(4)} against ${before.toFixed(4)})`);
    check(p.v.id.startsWith('ls3'), 'the last preset chosen wins');
    send(p, voice(get('w16'))); const swap = run(p, 0.05).L;
    let quiet = 1; for (let i = 0; i + 48 < swap.length; i += 48) quiet = Math.min(quiet, peak(swap.subarray(i, i + 48)));
    check(quiet < 0.02, 'an engine change passes through silence');
  }
  {
    const p = start(ls3, params(ls3, 3000, 0.7)); run(p, 1); const ref = run(p, 1).L; let low = 1; const xs: Float32Array[] = [];
    for (let i = 0; i < 10; i++) { send(p, voice(ls3, { ...STOCK_LAB, exDur: i * 2 })); const x = run(p, 0.08).L; low = Math.min(low, rms(x)); xs.push(x); }
    check(low > 0.4 * rms(ref) && kink(join(xs)) < 1.8 * kink(ref), 'dragging a cam slider neither mutes nor clicks');
  }

  // ---------------------------------------------------------------- frame timing, limiter
  {
    // the page reports the crank angle at 60 Hz with ±4 ms of jitter; the audio's own speed must stay steady and its phase must stay near
    for (const rpm of [800, 7000]) {
      const p = start(k20, params(k20, rpm, 0.5)); run(p, 0.5); let t = 0, worst = 0, off = 0; const th0 = p.ang;
      for (let i = 0; i < 240; i++) {
        send(p, { theta: (((th0 + (t + (Math.random() - 0.5) * 0.008) * rpm * 6) % 720) + 720) % 720 });
        const a = p.ang; run(p, 0.016); const got = (((p.ang - a) % 720) + 720) % 720, dt = 6 * BLOCK / FS, want = (rpm * 6 * dt) % 720;
        worst = Math.max(worst, Math.abs(((got - want + 1080) % 720) - 360) / (rpm * 6 * dt)); t += dt;
        off = ((p.ang - (th0 + t * rpm * 6)) % 720 + 1080) % 720 - 360;
      }
      check(worst < 0.03, `frame jitter bends the pitch by ${(worst * 100).toFixed(1)} % at ${rpm} rpm`);
      check(Math.abs(off) < 40, `audio crank drifts ${off.toFixed(0)}° from the page's at ${rpm} rpm`);
    }
    const p = start(k20, params(k20, 6900, 1)); run(p, 1); const full = rms(run(p, 1).L); send(p, { revLimiterCut: 1 }); run(p, 0.2);
    check(dB(rms(run(p, 1).L) / full) < -3, 'the limiter cuts'); send(p, { shiftCut: 1 }); run(p, 0.15); const cut = dB(rms(run(p, 0.1).L) / full); check(cut < -6, `a shift cuts by only ${-cut.toFixed(1)} dB`);
  }

  // ---------------------------------------------------------------- volume, induction, load and engine braking
  {
    const p = start(ls3, params(ls3, 3000, 0.7)); run(p, 1); const ref = kink(run(p, 1).L), xs: Float32Array[] = [];
    for (const d of [{ vol: 0 }, { vol: 1 }, { vol: 0.1 }, { vol: 0.6 }, { scType: 1, scLevel: 0.6 }, { scType: 3 }, { scType: 0 }, { turbo: 1, turboSpeed: 1, boostBar: 0.6 }, { turbo: 0, turboSpeed: 0, boostBar: 0 }]) { send(p, d); xs.push(run(p, 0.12).L); }
    check(kink(join(xs)) < 2 * ref, `volume and induction changes click (${kink(join(xs)).toFixed(4)} against ${ref.toFixed(4)})`);
    send(p, { vol: 0 }); run(p, 0.3); check(peak(run(p, 0.2).L) < 1e-4, 'volume 0 is silent');
  }
  { const e = get('2jz'), p = start(e, { targetRpm: 2720, throttle: 1, load: 1, vol: 0.6, lope: 0 }); check(run(p, 0.5).L.every(Number.isFinite), 'a crank angle that rounds to 720° silences the sound'); }
  {
    // shifting off the throttle never bangs; out of a pull it does. The loudest crackler in the catalogue, thirty shifts each way
    const loudShift = (e: EnginePreset, rpm: number, thr: number, popOk: number) => { const p = start(e, params(e, rpm, thr, { popOk, crackleHeat: 1 })); let env = 0; run(p, 1); for (let i = 0; i < 30; i++) { send(p, { shiftCut: 1 }); for (let j = 0; j < 10; j++) { run(p, 0.026); env = Math.max(env, p.popEnv[0]); } send(p, { shiftCut: 0 }); for (let j = 0; j < 10; j++) { run(p, 0.02); env = Math.max(env, p.popEnv[0]); } } return env; };
    const e = [...ENGINES].sort((a, b) => b.sound.crackle - a.sound.crackle)[0];
    check(loudShift(e, e.idle, 0, 0) === 0 && loudShift(e, e.redline * 0.6, 0, 0) === 0, `${e.id}: a shift off the throttle pops`); check(loudShift(e, e.redline * 0.8, 1, 1) > 0, `${e.id}: a shift out of a pull never pops`);
    // 4GR-FSE: injectors heard at idle only, a tall gear fills out the bottom end, and changing gear state does not click
    const gr = get('4grfse'), v = engineVoice(gr, buildCylinders(gr)), tone = (rpm: number, thr: number, inj: number, drag = 0) => { const p = new Engine(); send(p, params(gr, rpm, thr, { drag })); send(p, { voice: { ...v, inj } }); run(p, 0.7); return spectrum(run(p, 2).L); };
    const tick = (rpm: number, thr: number) => 10 * Math.log10(band(tone(rpm, thr, v.inj!), 5000, 9000) / band(tone(rpm, thr, 0), 5000, 9000));
    if (argv.includes('--table')) console.log(`4grfse: injector tick adds ${tick(700, 0).toFixed(1)} dB at idle, ${tick(6000, 1).toFixed(1)} dB at 6000; tall gear ${(10 * Math.log10(band(tone(2000, 1, 0, 1), 60, 300) / band(tone(2000, 1, 0), 60, 300))).toFixed(1)} dB`);
    check(tick(700, 0) > 2 && tick(6000, 1) < 0.7, '4grfse: the injector tick belongs to idle'); check(band(tone(2000, 1, 0, 1), 60, 300) > 1.04 * band(tone(2000, 1, 0), 60, 300), '4grfse: a tall gear adds body');
    const p = start(gr, params(gr, 3000, 0.8)); run(p, 1); const ref = kink(run(p, 1).L), xs: Float32Array[] = []; for (const drag of [1, 0, 0.5, 0, 1]) { send(p, { drag }); xs.push(run(p, 0.1).L); } check(kink(join(xs)) < 1.6 * ref, '4grfse: gear state clicks');
  }
  for (const id of ['gcv160', 'k20c1', '2jz', '4grfse', 'ls3', '9a1', 'f140ga', '13brew']) {
    const e = get(id), rpm = e.redline * 0.6, at = (thr: number) => { const p = new Engine(); send(p, params(e, rpm, thr, { boostBar: 0, turboSpeed: 0, crackleHeat: 0 })); send(p, { voice: { ...engineVoice(e, buildCylinders(e)), tick: 0 } }); run(p, 0.7); return spectrum(run(p, 2).L); };   // the gas alone; shut and half may sit close, because engine braking has a hollow note of its own
    const shut = at(0), half = at(0.5), open = at(1), c = [shut, half, open].map(S => centroid(S.map((x, i) => (x * (i * HZ) ** 2) / ((i * HZ) ** 2 + 400 * 400))));   // by ear: the deepest bass counts little
    if (argv.includes('--table')) console.log(`${id}: centroid ${c.map(x => x.toFixed(0)).join(' → ')} Hz with the throttle shut, half and open`);
    check(c[2] > 1.1 * Math.max(c[0], c[1]), `${id}: load does not brighten the sound (${c.map(x => x.toFixed(0)).join(' → ')} Hz)`);
  }
  {
    // lift off at speed: no click, and the sound sinks with the revs
    const p = start(k20, params(k20, 6000, 1)); run(p, 1); const ref = kink(run(p, 1).L), xs: Float32Array[] = [];
    for (let r = 6000; r > 1500; r -= 45) { send(p, params(k20, r, 0, { boostBar: 0, turboSpeed: 0, crackleHeat: 0 })); xs.push(run(p, 0.016).L); }
    check(kink(join(xs)) < 1.5 * ref, `lifting off clicks (${kink(join(xs)).toFixed(4)} against ${ref.toFixed(4)})`);
    const hollow = (r: number) => centroid(spectrum(render(k20, params(k20, r, 0, { boostBar: 0, turboSpeed: 0 }))));
    check(hollow(2500) < 0.8 * hollow(6000), 'engine braking sinks with the revs');
  }

  // ---------------------------------------------------------------- the starter
  for (const id of ['cummins67', 'k20c1', 'w16', 'dfv', '13brew']) {
    const e = get(id), off = { targetRpm: 230, throttle: 0, load: 0 }, p = start(e, params(e, 230, 0, off)); run(p, 1); const coast = rms(run(p, 1).L);
    send(p, { starter: 1, pinion: 1 }); run(p, 0.3); const x = run(p, 1).L, S = spectrum(join([x, x])); let hot = 0; for (const v of x) if (Math.abs(v) > 0.87) hot++;
    check(x.every(Number.isFinite) && hot === 0 && rms(x) > 0.012 && rms(x) > 1.4 * coast, `${id}: starter heard over a dead engine (${rms(x).toFixed(3)} against ${coast.toFixed(3)})`);
    check(lineDb(S, 118 * 230 / 60, 6) > 6, `${id}: starter gear whine stands out`);
    send(p, { starter: 0 }); run(p, 0.4); check(rms(run(p, 0.5).L) < 1.3 * coast + 0.002, `${id}: starter goes quiet once released`);
  }
  // each kind of starter has a sound of its own, bigger than the engine being turned, and none of them clips
  {
    const turn = (id: string, rpm: number, more: Partial<AudioParams>, live: (t: number) => Partial<AudioParams>, sec = 1) => {
      const e = get(id), base = params(e, rpm, 0, { targetRpm: rpm, throttle: 0, load: 0, startEvt: 0, ...more }), p = start(e, base); run(p, 1); const quiet = rms(run(p, 1).L), xs: Float32Array[] = [];
      for (let t = 0; t < sec; t += 0.016) { send(p, { ...base, ...live(t) }); xs.push(run(p, 0.016).L); }
      const x = join(xs); let hot = 0; for (const v of x) if (Math.abs(v) > 0.87) hot++;
      check(x.every(Number.isFinite) && hot === 0, `${id}: starting is finite and clean (${hot} hot, peak ${peak(x).toFixed(2)})`); return { x, quiet, S: spectrum(join([x, x])) };
    };
    /** The last 0.7 s, laid end to end to fill the analysis window. */
    const twice = (x: Float32Array) => { const y = x.subarray(x.length - Math.round(0.7 * FS)); return join([y, y]); };
    const pull = (id: string) => turn(id, 400, {}, t => ({ starter: t < 0.4 ? 1 : 0, startEvt: 1, cord: t < 0.4 ? t / 0.4 : Math.max(0, 1 - (t - 0.4) / 0.4) }));
    for (const id of ['gcv160', 'ms500i']) { const { x, quiet, S } = pull(id); check(rms(x) > 1.3 * quiet, `${id}: the pull is heard (${rms(x).toFixed(4)} over ${quiet.toFixed(4)})`); check(lineDb(S, 72 * 400 / 60, 6) < 6, `${id}: no starter-motor whine from a cord`); }
    const box = turn('b2104', 3000, { targetRpm: 3000 }, t => ({ starter: 1, startEvt: 1, pinion: Math.min(1, t / 0.28) }), 1.6); check(rms(box.x) > 1.3 * box.quiet, `b2104: the starter box is heard (${rms(box.x).toFixed(4)} over ${box.quiet.toFixed(4)})`);
    check(lineDb(spectrum(twice(box.x)), 3000 / 60 * 12, 12) > 3, `b2104: the box motor follows the flywheel (${lineDb(spectrum(twice(box.x)), 600, 12).toFixed(1)} dB)`);
    const ev = turn('taycan', 0, {}, () => ({ startEvt: 1 }), 0.3); check(peak(ev.x) > 0.03 && ev.quiet < 0.001, `taycan: contactors clack (${peak(ev.x).toFixed(3)})`);
    // light-off: the low end swells once the flame is there; the starter's whistle climbs with N3 and stops with the valve
    const off = { n1: 0, n2: 0.02, lit: 0 }, jet = (n3: number, lit: number, sav: number) => turn('trentxwb', 100, { ...off, n3, sav: 1, duct: 1, starter: 1 }, () => ({ ...off, n3, lit, sav, duct: sav, starter: 1 }), 1.5);
    const dry = jet(0.24, 0, 1), lit = jet(0.26, 1, 1), shut = jet(0.5, 1, 0), hiss = (r: typeof dry) => band(spectrum(twice(r.x)), 2000, 6000);
    check(rms(dry.x) > 0.01, `trentxwb: bleed air and starter are heard (${rms(dry.x).toFixed(4)})`); check(band(lit.S, 25, 160) > 4 * band(dry.S, 25, 160), 'trentxwb: light-off thuds'); check(hiss(shut) < 0.3 * hiss(dry), `trentxwb: the starter falls silent once its valve shuts (${(hiss(shut) / hiss(dry)).toFixed(2)})`);
    const xwb = get('trentxwb'), saw = (rpm: number) => lineDb(spectrum(render(xwb, params(xwb, rpm, 1))), (rpm / 60) * 19, 3); check(saw(xwb.redline * 0.97) > 6, `trentxwb: shaft orders between the blade tones, the buzz-saw, at take-off (${saw(xwb.redline * 0.97).toFixed(1)} dB)`);
  }

  // ---------------------------------------------------------------- the user's clips
  {
    // a "recording" with a known tone: 100 Hz at 3000 rpm has to play at 150 Hz at 4500, steady through the grain joins
    const clip = (rpm: number, hz: number): ClipData => ({ rpm, fs: FS, data: Float32Array.from({ length: FS * 2 }, (_, i) => 0.28 * Math.sin((2 * Math.PI * hz * i) / FS)) });
    const p = start(k20, params(k20, 4500, 1, { turbo: 0, turboSpeed: 0, boostBar: 0 })); send(p, { clips: [clip(3000, 100)] }); send(p, { src: 1 }); run(p, 1);
    const x = run(p, 2).L, S = spectrum(x); check(band(S, 145, 155) > 0.9 * band(S, 20, 20000), 'clip pitch follows rpm and replaces the synth');
    let lo = 1, hi = 0; for (let i = 0; i + 4800 < x.length; i += 4800) { const r = rms(x.subarray(i, i + 4800)); lo = Math.min(lo, r); hi = Math.max(hi, r); }
    check(lo > 0.6 * hi, `granular playheads keep a steady level (${lo.toFixed(3)}–${hi.toFixed(3)})`);
    send(p, { clips: [clip(3000, 100), clip(6000, 200)] }); run(p, 0.5); const two = spectrum(run(p, 2).L); check(band(two, 145, 155) > 0.9 * band(two, 20, 20000), 'two clips cross-fade at one pitch');
    const r0 = rms(run(p, 0.5).L); send(p, { revLimiterCut: 1 }); run(p, 0.2); check(rms(run(p, 0.5).L) < 0.8 * r0, 'the limiter cuts a clip too');
    send(p, { revLimiterCut: 0, load: 0, throttle: 0, targetRpm: 0 }); run(p, 2); const still = rms(run(p, 0.3).L);
    send(p, { bov: 0 }); send(p, { bov: 1 }); check(rms(run(p, 0.1).L) > still + 0.005, 'the blow-off valve plays over a clip');
    const q = start(k20, params(k20, 3000, 1)); send(q, { src: 1 }); run(q, 1); check(rms(run(q, 0.5).L) > 0.01, 'clip mode without clips falls back to the synth');
  }
  {
    // the public API, before any audio context exists; decoding itself is the browser's
    G.OfflineAudioContext = class { async decodeAudioData(b: ArrayBuffer) { if (b.byteLength < 8) throw new Error('bad'); return { duration: 2, length: 96000, sampleRate: 48000, numberOfChannels: 2, getChannelData: () => new Float32Array(96000).fill(0.1) }; } };
    const a = new EngineAudio(), f = (n: string, bytes = 64) => new File([new Uint8Array(bytes)], n), fails = async (p: Promise<unknown>, re: RegExp) => { try { await p; return false; } catch (err) { return err instanceof Error && re.test(err.message); } };
    a.setSource('clip');
    check((await a.addClip(f('a.wav'), 3000))[0].baseRpm === 3000, 'a clip can be added before the sound is on');
    for (const r of [0, -1, NaN, Infinity]) check(await fails(a.addClip(f('x.wav'), r), /rpm/), `base rpm ${r} is refused`);
    check(await fails(a.addClip(f('notes.txt', 2), 900), /notes\.txt/), 'an undecodable file is refused by name');
    const late = await Promise.allSettled([a.addClip(f('b.wav'), 900), a.addClip(f('c.wav'), 6000), a.addClip(f('d.wav'), 7000)]);
    check(late.filter(r => r.status === 'fulfilled').length === 2 && a.setClipRpm(0, 3100).length === 3, 'never more than three clips, even when dropped together');
    let bad = false; try { a.setClipRpm(0, NaN); } catch { bad = true; } check(bad, 'a bad rpm edit is refused');
    check(a.removeClip(1).map(c => c.name).join() === 'a.wav,' + (late[0].status === 'fulfilled' && late[1].status === 'fulfilled' ? 'c.wav' : 'd.wav') && a.setClipRpm(0, 3100)[0].baseRpm === 3100, 'clips can be edited and removed');
  }

  // ---------------------------------------------------------------- cost
  for (const id of ['w16', 'r26b', 'taycan', 'trentxwb']) {
    const e = get(id), p = start(e, params(e, (e.electric?.maxRpm ?? e.redline) * 0.95, 1)), out = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]], go = (n: number) => { for (let b = 0; b < n; b++) p.process(out, out); };
    go(4000); const t = performance.now(); go(3750); const x = 10000 / (performance.now() - t); // 10 s of sound
    check(x > 8, `${id} renders at only ${x.toFixed(1)}× real time`);
    console.log(`${id}: ${x.toFixed(0)}× real time`);
    if (G.gc) {
      for (let i = 0; i < 4; i++) { G.gc(); go(2500); }                                             // the first collection throws optimised code away with the objects it was built on: warm up again
      // short runs straight after a collection, so nothing is collected in between and hides what was allocated
      const heap = () => G.process.memoryUsage().heapUsed as number; let sum = 0;
      for (let i = 0; i < 40; i++) { G.gc(); const h = heap(); go(20); sum += heap() - h; }
      const per = sum / 800; check(per < 200, `${id}: process() allocates ${per.toFixed(0)} bytes a block`); console.log(`${id}: ${per.toFixed(0)} heap bytes per block`);
    }
  }
  }
}
if (fails) throw new Error(`${fails} audiocheck failures`);
if (!argv.includes('--trim')) console.log(`audiocheck OK (${mine.length} engines measured, none listened to)`);
