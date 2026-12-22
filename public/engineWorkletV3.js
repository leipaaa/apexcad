// AudioWorklet: ApexCAD engine sound v3 (host: src/audio/engineAudio.ts, per-engine numbers: src/audio/voicing.ts).
//
// Everything rhythmic happens here, per sample, so nothing depends on the frame rate:
//   crank angle ─▶ each cylinder's volume and exhaust-valve area (tables sampled from the real cam) ─▶ gas leaving the
//   cylinder through that area (choked, then subsonic) ─▶ its own primary pipe ─▶ collector ─▶ tailpipe ─▶ open-end
//   radiation y[n] = x[n] − α·x[n−1] ─▶ + jet noise riding on the flow ─▶ muffler, Helmholtz chamber, formants
//   ─▶ warm saturation under 300 Hz, asymmetric bark 300 Hz – 4 kHz.
// Plus the crank-order body bank, intake, valvetrain, gear drive, forced induction, pops, knock, diesel clatter, electric
// drive units, and the granular player for the user's own recordings.
// No allocation in process(): voices and clips are prepared in the message handler and swapped in by reference.

const TAU = Math.PI * 2, DEG = Math.PI / 180;
const NC = 24, PLEN = 4096, CLIPS = 3;               // firings per 720°, samples per primary pipe, user clips

/**
 * Gives a class number fields that live in one Float64Array. V8 allocates a heap number whenever a double is stored in a
 * plain object field, or passed to or returned from a call it does not inline: at audio rate, megabytes of garbage a second.
 * So filters take their input and settings from fields, leave the result in fields, and run() itself carries no numbers.
 */
const doubles = (C, names) => {
  C.fields = names.length;
  names.forEach((n, i) => Object.defineProperty(C.prototype, n, { get() { return this.f64[i]; }, set(x) { this.f64[i] = x; } }));
};
const FS = sampleRate;

class SVF { // Chamberlin state-variable filter: input x, corner fc, damping q → lp, bp, hp
  constructor() { this.f64 = new Float64Array(SVF.fields); }
  run() {
    const f = 2 * Math.sin(Math.PI * Math.min(this.fc, FS / 6) / FS);
    const hp = this.x - this.lp - this.q * this.bp, bp = this.bp + f * hp;
    this.hp = hp; this.bp = bp; this.lp += f * bp;
  }
  clear() { this.f64.fill(0); }
}
doubles(SVF, ['x', 'fc', 'q', 'lp', 'bp', 'hp']);

class Waveguide { // digital delay line with damped, inverted open-end reflection: y = x + fb · lowpass(y[n − d])
  constructor(size) { this.f64 = new Float64Array(Waveguide.fields); this.buf = new Float32Array(size); this.i = 0; this.d = this.target = 100; }
  run() {
    this.d += (this.target - this.d) * 0.0005;                  // glide length changes (no zipper clicks)
    const n = this.buf.length, di = Math.min(n - 2, Math.max(2, this.d)), k = Math.floor(di), f = di - k;
    const a = this.buf[(this.i - k + n) % n], b = this.buf[(this.i - k - 1 + n) % n];
    this.lp += (a + (b - a) * f - this.lp) * this.damp;
    this.y = this.x + this.fb * this.lp;
    this.buf[this.i] = this.y; this.i = (this.i + 1) % n;
  }
  clear() { this.buf.fill(0); this.lp = 0; this.d = this.target; }
}
doubles(Waveguide, ['d', 'target', 'lp', 'x', 'fb', 'damp', 'y']);

const BIAS = 0.28, BIAS_Y = Math.tanh(BIAS), BIAS_K = 1 - BIAS_Y * BIAS_Y;   // the asymmetry gives even harmonics, like a real exhaust
const K_LO = 1 - Math.exp(-TAU * 300 / FS), K_MID = 1 - Math.exp(-TAU * 4000 / FS), K_TILT = 1 - Math.exp(-TAU * 900 / FS);
class Shaper { // three bands that sum back to the input: warm low end, asymmetric bark in the middle, clean top
  constructor() { this.f64 = new Float64Array(Shaper.fields); }
  run() {
    this.lo += (this.x - this.lo) * K_LO;
    const rest = this.x - this.lo, drive = this.drive; this.mid += (rest - this.mid) * K_MID;
    this.y = Math.tanh(this.lo * 1.4) / 1.4 + (Math.tanh(this.mid * drive + BIAS) - BIAS_Y) / (drive * BIAS_K) + rest - this.mid;
  }
  clear() { this.f64.fill(0); }
}
doubles(Shaper, ['lo', 'mid', 'x', 'drive', 'y']);

const at = (t, i) => { const k = i | 0; return t[k] + (t[k + 1] - t[k]) * (i - k); };   // 721-entry table, 1° steps
const wrap720 = (a) => { a %= 720; return a < 0 ? a + 720 : a; };
// soft ceiling at 0.9: the dyno-bay reflections still have to fit on top
const limit = (x) => { const a = Math.abs(x); return a < 0.6 ? x : Math.sign(x) * (0.6 + 0.3 * Math.tanh((a - 0.6) / 0.3)); };
const SEED = new Int32Array([20011]);
const rnd = () => (SEED[0] = (Math.imul(SEED[0], 1664525) + 1013904223) | 0) / 2147483648;   // white, −1..1; Math.random() allocates its result

const SILENT = { // the voice before the first engine arrives; also the default of every field
  id: '', electric: 0, n: 0, firing: [], sides: [], gains: [], delays: [], long: [], twoBanks: 0, dual: 0,
  ex: null, exHi: null, in: null, vol: null, aRef: 1, volRef: 1, flow: 1, flowHi: 1, cylCc: 500, redline: 7000, idle: 800, exAdv: 0, inAdv: 0, diesel: 0, twoStroke: 0, pipeRpm: 0,
  pingHz: 6000, pipeMs: [2, 2], muffler: 1400, rasp: 0, body: 160, formants: [350, 1500], drive: 0.4, intake: 0.3, skew: 0,
  whistle: 0.5, crackle: 0, lope: 0, lopeGain: 1, noise: 0.4, steep: 0.3, helmHz: 90, pipeDia: 60, tick: 0, gearTeeth: 0, gearWhine: 0, metal: 0, metalHz: 3000,
  vgt: 0, orders: [], trim: 1, polePairs: 3, slots: 36, finalRatio: 9, lowRatio: 1, maxRpm: 16000, soundModes: 0,
};

// synthesized cabin-sound partials of the EV profiles: ratio to the root, level in Comfort, level in Sport
const EV_RATIO = [0.5, 1, 1.5, 2, 2.5, 3, 4, 6], EV_COMFORT = [0, 1, 0.5, 0.32, 0, 0.12, 0.04, 0], EV_SPORT = [0.75, 1, 0.7, 0.55, 0.4, 0.38, 0.28, 0.16];

class EngineProc extends AudioWorkletProcessor {
  constructor() {
    super();
    this.f64 = new Float64Array(EngineProc.fields);   // every plain number of the state: see doubles() at the bottom
    this.p = { // per frame, host → worklet
      targetRpm: 0, theta: 0, throttle: 0, load: 0, boostBar: 0, turbo: 0, turboSpeed: 0, revLimiterCut: 0, exhaustMode: 0,
      uelEnabled: 0, scType: 0, scLevel: 0, vtec: 0, vol: 0.6, bov: 0, bovMode: 0, regen: 0, torque: 0, knock: 0,
      shiftCut: 0, shiftPop: 0, crackleHeat: 0.5, lambda: 1, lope: undefined, exAdv: undefined, inAdv: undefined, evMode: 0, evLock: 1, starter: 0, burn: 1,
    };
    this.v = SILENT; this.nextV = null;
    this.count = 0; this.wi = 0; this.src = 0; this.lastBov = this.lastShiftPop = NaN; this.evG = this.lockS = this.syn = this.breath = 1;
    // one chamber per firing in the 720° schedule
    this.ph = new Float64Array(NC); this.V = new Float64Array(NC); this.P = new Float64Array(NC).fill(1); this.open = new Uint8Array(NC);
    this.energy = new Float32Array(NC).fill(1); this.jit = new Float32Array(NC); this.cut = new Uint8Array(NC); this.tab = new Array(NC).fill(null);
    this.pipe = new Float32Array(NC * PLEN); this.pipeLp = new Float32Array(NC); this.adv = new Float32Array(NC);
    this.coll = [new Waveguide(4096), new Waveguide(4096)]; this.tail = [new Waveguide(8192), new Waveguide(8192)];
    const pair = () => [new SVF(), new SVF()];
    this.radX = new Float64Array(2); this.mean = new Float64Array(2); this.powU = new Float64Array(2); this.powR = new Float64Array(2);
    this.jet = pair(); this.jetLp = pair(); this.muf = pair(); this.muf2 = pair(); this.helm = pair();
    this.f1 = pair(); this.f2 = pair(); this.raspF = pair(); this.metalF = pair(); this.shape = [new Shaper(), new Shaper()];
    this.pink = new Float32Array(3); this.bodyF = new SVF(); this.airbox = new SVF(); this.howl = new SVF();
    this.whineF = new SVF(); this.rushF = new SVF(); this.bovF = new SVF(); this.flutF = new SVF(); this.scF = new SVF();
    this.popEnv = new Float32Array(2); this.thumpF = new SVF(); this.pingF = new SVF(); this.clatF = new SVF(); this.tickF = new SVF(); this.stF = new SVF();
    this.evF = new Float64Array(20); this.evPh = new Float64Array(20); this.evY = new Float64Array(20); this.road = new SVF();   // electric: oscillator pitch, phase, output
    // the user's recordings: two overlapping playheads each
    this.clips = null; this.nextClips = null;
    this.hPos = new Float64Array(2 * CLIPS); this.hT = new Float64Array(2 * CLIPS);
    this.port.onmessage = (ev) => this.apply(ev.data);
  }

  apply(d) {
    if (d.voice) {
      const v = { ...SILENT, ...d.voice };
      // the same engine with another cam: no fade, every cylinder takes the new lobe at its next opening
      if (v.id === this.v.id && !this.nextV) this.v = v; else this.nextV = v;
      return;
    }
    if (d.clips) { this.nextClips = d.clips; return; }
    if (d.src !== undefined) { this.src = d.src; return; }
    if (d.starter && !this.p.starter) this.thump = Math.max(this.thump, 0.5);                 // the solenoid throws the pinion into the ring gear
    Object.assign(this.p, d);
    // counters: only a step up is an event (they restart from 0 with a new engine)
    if (d.bov !== undefined) {
      if (d.bov > this.lastBov) { if (this.p.bovMode) { this.flutEnv = 1; this.flutPh = 0; } else this.bovEnv = 1; }
      this.lastBov = d.bov;
    }
    if (d.shiftPop !== undefined) { if (d.shiftPop > this.lastShiftPop) this.bang(1.4); this.lastShiftPop = d.shiftPop; }
    // phase lock to the visual crank. Frame-time jitter is worth more degrees the faster it turns, so the pull fades with rpm
    if (d.theta !== undefined && this.rpmS > 1) {
      const diff = ((d.theta - this.ang + 1080) % 720) - 360;
      this.angErr = diff * 0.08 * Math.min(1, (1200 / this.rpmS) ** 2);
    }
  }

  /** Swap in the waiting voice. Only runs at zero gain, so every resonator can restart clean. */
  swap() {
    const v = this.v = this.nextV, p = this.p; this.nextV = null;
    this.ph.fill(0); this.V.fill(0); this.P.fill(1); this.open.fill(0); this.energy.fill(1); this.jit.fill(0); this.cut.fill(0);
    this.pipe.fill(0); this.pipeLp.fill(0); this.adv.fill(0); this.radX.fill(0); this.mean.fill(0); this.powU.fill(0); this.powR.fill(0); this.popEnv.fill(0);
    for (let s = 0; s < 2; s++) {
      this.coll[s].target = Math.max(8, v.pipeMs[s] * FS / 1000);
      this.coll[s].clear(); this.tail[s].clear(); this.muf[s].clear(); this.muf2[s].clear(); this.helm[s].clear();
      this.f1[s].clear(); this.f2[s].clear(); this.raspF[s].clear(); this.metalF[s].clear(); this.shape[s].clear();
    }
    this.bodyF.clear(); this.airbox.clear(); this.howl.clear();
    this.rpmS = p.targetRpm; this.loadS = p.load; this.thrS = p.throttle; this.boostS = p.boostBar; this.tspS = p.turboSpeed; this.lockS = p.evLock;
    this.exAdvS = p.exAdv === undefined ? v.exAdv : p.exAdv; this.inAdvS = p.inAdv === undefined ? v.inAdv : p.inAdv;
    this.breath = p.vtec && v.exHi ? v.flowHi : v.flow;
    this.torqueS = this.swell = this.overrun = this.thump = this.ping = this.clat = this.tick = this.bovEnv = this.flutEnv = 0;
    this.sportS = p.evMode === 1 ? 1 : 0; this.evG = v.soundModes && p.evMode === 2 ? 0 : 1;
  }

  bang(a) { this.popEnv[0] = Math.max(this.popEnv[0], a); this.popEnv[1] = Math.max(this.popEnv[1], a * (0.8 + 0.2 * Math.random())); this.thump = Math.max(this.thump, a); }

  /** Firing TDC of chamber k: decides how strong this cycle burns, and whether it burns at all. */
  fire(k) {
    const p = this.p, v = this.v, idleness = Math.max(0, 1 - this.loadS * 1.6), c = this.count++, cycle = Math.floor(c / v.n);
    // ignition cut: the limiter drops 3 of 4 firings in a pattern that rotates through the cylinders; a gear shift cuts all of them
    const cut = p.load <= 0 || p.shiftCut || (p.revLimiterCut && ((c + cycle) & 3) !== 0);
    this.cut[k] = cut ? 1 : 0; this.fireT = cut ? 0.12 : 1;
    if (cut) {
      if (p.starter) this.thump = Math.max(this.thump, 0.28);                                 // each compression kicks the block on its mounts
      if (p.load > 0 && Math.random() < 0.12 * v.crackle * (0.5 + p.crackleHeat)) this.bang(0.5 + Math.random() * 0.5); // unburnt fuel lights
      return;
    }
    let g = v.gains[k] * (1 + rnd() * (0.05 + 0.03 * idleness));                           // cycle-to-cycle variation
    const lope = Math.min(0.9, (p.lope === undefined ? v.lope : p.lope) * v.lopeGain);
    if (this.rpmS < v.idle * 1.7 && lope > 0) g *= 1 - (((k * 5 + cycle * 3) % 7) < 2 ? lope * 0.65 : 0) + lope * 0.25 * rnd(); // overlap dilutes some cycles
    g *= 1 + (p.burn - 1) * idleness;                                                        // the same strong and weak cycles that make the revs hunt
    this.energy[k] = g; this.jit[k] = rnd() * 0.8 * idleness;
    // overrun: the first second after lifting off from high rpm lights fuel in the pipe, a few times a second
    if (this.thrS < 0.08 && this.rpmS > Math.max(2500, v.idle * 1.8)
      && Math.random() < 16 * v.crackle * this.overrun * (0.4 + p.crackleHeat) * (p.lambda < 0.95 ? 1.6 : 1) * 120 / (v.n * this.rpmS)) this.bang(0.5 + Math.random() * 0.7);
    if (p.knock > 0 && Math.random() < p.knock) this.ping = Math.max(this.ping, 0.6 + 0.4 * p.knock);
    if (v.diesel) this.clat = Math.max(this.clat, 0.6 + 0.4 * idleness);
  }

  /** One sample of a piston or rotary engine into this.l / this.r. `syn` fades out everything a recording already contains. */
  combustion() {
    const w = this.w, pink = this.pinkN, syn = this.syn, p = this.p, v = this.v, nc = v.n, rpm = this.rpmS;
    if (!nc) { this.l = this.r = 0; return; }
    const load = this.loadS, rpmF = Math.min(1, rpm / v.redline), rpmA = Math.min(1, rpm / 7000), msS = FS / 1000;
    const pull = this.angErr * 0.004; this.angErr -= pull;
    this.ang += Math.max(0, rpm * 6 / FS + pull); if (this.ang >= 720) this.ang -= 720;
    const ang = this.ang, table = p.vtec && v.exHi ? v.exHi : v.ex, wi = this.wi = (this.wi + 1) & (PLEN - 1);
    // 2-stroke expansion chamber: the pipe "comes on" around its tuned rpm
    const pipeHit = v.twoStroke && v.pipeRpm ? 1 + 1.1 * Math.exp(-(((rpm - v.pipeRpm) / 1600) ** 2)) : 1;
    const charge = (0.55 + 3 * load) * (1 + 0.7 * this.boostS) * (v.diesel ? 0.85 : 1) * pipeHit;
    const uel = 3.5 * this.uelS * msS;                         // UEL: half the primaries grow by ~3.5 ms
    let b0 = 0, b1 = 0, suck = 0;
    for (let k = 0; k < nc; k++) {
      const ph = wrap720(ang - v.firing[k]);
      if (ph < this.ph[k] - 360) this.fire(k);
      this.ph[k] = ph;
      const vol = at(v.vol, ph), dV = this.V[k] > 0 ? vol - this.V[k] : 0; this.V[k] = vol;
      suck += Math.abs(dV) * at(v.in, wrap720(ph + this.inAdvS));
      // ---- blowdown through the valve's own lift curve; a cylinder keeps the lobe it opened on
      const A = at(this.open[k] ? this.tab[k] : table, wrap720(ph + this.exAdvS + this.jit[k]));
      let x = 0;
      if (A > 0) {
        if (!this.open[k]) { // opening earlier catches the gas less expanded: higher pressure, sharper pulse
          this.open[k] = 1; this.tab[k] = table;
          this.P[k] = 1 + (this.cut[k] ? 0.08 : charge * this.energy[k]) * Math.pow(v.volRef / vol, 1.3);
        }
        let P = this.P[k]; P -= 1.3 * P * dV / vol;                                         // the piston works on the gas
        const r = P > 1 ? 1 / P : P, s = (r - 0.528) / 0.472, psi = r < 0.528 ? 1 : Math.sqrt(Math.max(0, 1 - s * s));
        const q = (P > 1 ? P : -1) * psi * A, dP = 1.3 * q * (270 / FS) / vol;               // choked flow ≈ 270 cc/s per mm²
        this.P[k] = P > 1 ? Math.max(1, P - dP) : Math.min(1, P - dP); x = q / v.aRef;
      } else if (this.open[k]) { this.open[k] = 0; this.tick = Math.max(this.tick, 0.7 + 0.3 * Math.random()); }
      // ---- primary pipe: closed at the valve, open at the collector, so it rings at a quarter wave
      const D = Math.min(PLEN - 3, Math.max(4, 2 * (v.delays[k] * msS + uel * v.long[k]))), o = k * PLEN, d1 = D | 0;
      const ra = this.pipe[o + ((wi - d1) & (PLEN - 1))], rb = this.pipe[o + ((wi - d1 - 1) & (PLEN - 1))];
      this.pipeLp[k] += (ra + (rb - ra) * (D - d1) - this.pipeLp[k]) * 0.45;
      this.pipe[o + wi] = x - 0.42 * this.pipeLp[k] + 1e-15;                                 // + tiny offset: no denormals when it dies away
      // high pressure travels faster than low, so a strong pulse steepens towards a shock on its way down the pipe: the crack under load
      const h = Math.max(1, D / 2 * (1 - Math.max(-0.3, Math.min(0.5, v.steep * this.adv[k])))), d2 = h | 0;
      const ta = this.pipe[o + ((wi - d2) & (PLEN - 1))], tb = this.pipe[o + ((wi - d2 - 1) & (PLEN - 1))], y = ta + (tb - ta) * (h - d2);
      this.adv[k] += (y - this.adv[k]) * 0.2;                                                // rounded, or the feedback chatters at the shock
      if (!v.twoBanks) { b0 += y; b1 += y; } else if (v.sides[k]) b1 += y; else b0 += y;
    }
    const perBank = 1 / Math.sqrt(v.twoBanks ? nc / 2 : nc); b0 *= perBank; b1 *= perBank * (1 - 0.3 * v.skew);
    // ---- exhaust mode morph: 0 stock (long, damped) → 1 sport → 2 straight (short, bright, ringing)
    const m = this.modeS, m1 = Math.min(1, m), m2 = Math.max(0, m - 1);
    const tailMs = (7.5 - 3 * m1 - 1.9 * m2) * (v.twoStroke ? 1.6 : 1), tailFb = -(0.32 + 0.18 * m1 + 0.22 * m2), tailDamp = Math.min(0.95, 0.25 + 0.25 * m1 + 0.4 * m2);
    const mufHz = v.muffler * (1.15 + 0.5 * m1 + 0.75 * m2) * (p.turbo ? 0.85 : 1) * (0.7 + 0.6 * load) * this.breath, fTrack = 0.88 + 0.24 * rpmA;
    const alpha = 1 - (1 - Math.max(0.88, Math.min(0.96, 0.915 + 0.018 * m - (v.pipeDia - 60) * 0.0006))) * 48000 / FS;
    const jetHz = Math.min(2200, 90000 / v.pipeDia) * (0.7 + 0.5 * rpmF), jetUnit = 1.25 * Math.sqrt(FS / jetHz), kP = 5 / FS, keep = v.dual ? 0.72 : 0.5;
    for (let s = 0; s < 2; s++) {
      const c = this.coll[s]; c.target = Math.max(8, v.pipeMs[s] * msS); c.fb = -0.5; c.damp = 0.35 + 0.4 * Math.min(1, v.muffler / 4000);
      c.x = (s ? b1 : b0) * syn * (p.turbo ? 0.7 : 1) + this.popEnv[s] * w * 0.9; this.popEnv[s] *= 0.9965; c.run();
    }
    const c0 = this.coll[0].y, c1 = this.coll[1].y;
    let e0 = 0, e1 = 0;
    for (let s = 0; s < 2; s++) {
      const tp = this.tail[s]; tp.target = Math.max(16, tailMs * (s ? 1.07 : 1) * msS);
      tp.fb = tailFb; tp.damp = tailDamp;
      tp.x = s ? c1 * keep + c0 * (1 - keep) : c0 * keep + c1 * (1 - keep); tp.run(); const y = tp.y;
      // an open pipe end radiates the slope of the pressure, not the pressure itself
      const dry = (y - alpha * this.radX[s]) * 3.2; this.radX[s] = y;
      // turbulent jet at the pipe mouth: noise around its Strouhal frequency, gated by the gas velocity and held at a fixed share of the radiated sound
      this.mean[s] += (y - this.mean[s]) * kP; const u = Math.abs(y - this.mean[s]);
      this.powU[s] += (u * u - this.powU[s]) * kP; this.powR[s] += (dry * dry - this.powR[s]) * kP;
      this.jet[s].x = rnd(); this.jet[s].fc = jetHz; this.jet[s].q = 1.1; this.jet[s].run();
      this.jetLp[s].x = this.jet[s].bp; this.jetLp[s].fc = jetHz * 1.8; this.jetLp[s].q = 1.2; this.jetLp[s].run();
      const jet = this.jetLp[s].lp * jetUnit * u * Math.sqrt(this.powR[s] / (this.powU[s] + 1e-9));
      const rad = (1 - v.noise) * dry + v.noise * jet;
      this.muf[s].x = rad; this.muf[s].fc = mufHz; this.muf[s].q = 0.9; this.muf[s].run(); this.muf2[s].x = this.muf[s].lp; this.muf2[s].fc = mufHz * 1.4; this.muf2[s].q = 1.1; this.muf2[s].run();
      const mu = this.muf2[s].lp, fk = fTrack * (s ? 1 - 0.3 * v.skew : 1);
      this.helm[s].x = y; this.helm[s].fc = v.helmHz * (1 + 0.15 * m); this.helm[s].q = 0.5; this.helm[s].run();
      this.f1[s].x = y; this.f1[s].fc = v.formants[0] * fk; this.f1[s].q = 0.3; this.f1[s].run(); this.f2[s].x = rad; this.f2[s].fc = v.formants[1] * fk; this.f2[s].q = 0.4; this.f2[s].run();
      this.raspF[s].x = rad; this.raspF[s].fc = 1800 + 1600 * v.rasp; this.raspF[s].q = 0.7; this.raspF[s].run(); this.metalF[s].x = rad; this.metalF[s].fc = v.metalHz; this.metalF[s].q = 0.07; this.metalF[s].run();
      const o = mu * (1 + 1.5 * (1 - rpmF) ** 2) + this.helm[s].bp * (0.22 - 0.06 * m) + this.f1[s].bp * 0.3 + this.f2[s].bp * 0.3 * (0.4 + load)
        + this.raspF[s].bp * v.rasp * (0.12 + 0.14 * m) * (0.3 + load) + this.metalF[s].bp * v.metal * 0.16;
      if (s) e1 = o; else e0 = o;
    }
    // ---- crank-order body bank: harmonics locked to the crank, loudest where the block resonates
    let bank = 0;
    for (let j = 0; j < v.orders.length; j++) {
      const f = v.orders[j][0] * rpm / 60, d = (f - v.body) / (0.7 * v.body);
      bank += Math.sin(ang * DEG * v.orders[j][0] + j * 1.7) * v.orders[j][1] * (0.12 + 1 / (1 + d * d)) * Math.min(1, f / 30);
    }
    this.bodyF.x = (b0 + b1) * 0.5; this.bodyF.fc = v.body; this.bodyF.q = 0.3; this.bodyF.run();
    // ---- intake: the pistons' own suction through the intake lobes, opening up past half throttle
    const suction = suck * FS / (v.cylCc * v.redline * 0.0524 * Math.sqrt(nc)), wide = 1 / (1 + Math.exp(-(this.thrS - 0.5) * 14));
    this.airbox.x = suction * (1 + 0.12 * w); this.airbox.fc = 85 + rpm * 0.045; this.airbox.q = 0.25; this.airbox.run(); this.howl.x = suction * (1 + 0.22 * w); this.howl.fc = 220 + rpm * 0.12; this.howl.q = 0.2; this.howl.run();
    const intake = (this.airbox.bp * 0.3 + this.howl.bp * 0.5) * v.intake * (0.12 + 0.88 * wide) * (p.turbo ? 0.5 : 1);
    // ---- valve seating ticks, and gear-driven cams: tooth-mesh whine with the wobble of a slightly eccentric gear
    this.tickF.x = w * this.tick; this.tickF.fc = 4300; this.tickF.q = 0.35; this.tickF.run(); this.tick *= 0.985;
    let mech = this.tickF.bp * v.tick * 0.1 * (0.5 + 0.5 * rpmF);
    if (v.gearWhine) {
      const g = ang * DEG * v.gearTeeth;
      mech += (Math.sin(g + 0.5 * Math.sin(ang * DEG)) + 0.5 * Math.sin(2 * g) + 0.22 * Math.sin(3 * g)) * v.gearWhine * 0.04 * (0.15 + rpmF) * (1 + 0.35 * Math.sin(ang * DEG * 0.5));
    }
    this.clatF.x = w * this.clat; this.clatF.fc = 2600; this.clatF.q = 0.25; this.clatF.run(); this.clat *= 0.992;
    mech += this.clatF.bp * 0.3 * (1 - 0.5 * load);
    // ---- supercharger: 1 Roots gear whine, 2 centrifugal impeller, 3 twin-screw lobe passing (3 lobes at 2.36 × crank)
    if (p.scType && rpm > 1) {
      const ph = this.scPh = (this.scPh + TAU * (rpm / 60) * (p.scType === 1 ? 14 : p.scType === 2 ? 26 : 7.08) / FS) % (TAU * 1000);
      const a = 0.03 * Math.min(1, rpm / 2000) * (0.3 + load) * (0.6 + 0.6 * p.scLevel);
      if (p.scType === 3) {
        this.scF.x = pink; this.scF.fc = 900 + 2200 * rpmF; this.scF.q = 0.4; this.scF.run();
        mech += (Math.sin(ph) + 0.75 * Math.sin(2 * ph + 0.4) + 0.5 * Math.sin(3 * ph) + 0.35 * Math.sin(5 * ph) + this.scF.bp * 0.5) * a * (0.6 + 1.1 * rpmF);
      } else mech += p.scType === 1 ? (Math.sin(ph) + 0.45 * Math.sin(ph * 2.003)) * a : (Math.sin(ph) * (0.4 + 0.6 * rpmA) + 0.2 * Math.sin(ph * 3.01)) * a * 1.1;
    }
    this.layers();
    // a real idle sits ~25 dB under full load; a loudspeaker at a steady volume wants about half of that
    const lift = 1 + 2.4 * (1 - rpmF) ** 2 * (1 - 0.6 * load);
    const common = (bank * 0.09 * (0.25 + 0.75 * load) * this.fireG + this.bodyF.bp * 0.1 * Math.min(1, v.trim) * lift + intake * v.trim + mech) * syn + this.fx;
    const spread = v.twoBanks ? 0.64 : 0.5, tr = v.trim * 0.5 * lift * (1 + 0.22 * m) * Math.sqrt(this.breath);
    this.l = (e0 * spread + e1 * (1 - spread)) * tr + common;
    this.r = (e1 * spread + e0 * (1 - spread)) * tr + common;
  }

  /** Live events that play over the synth and over the user's recordings alike. */
  layers() {
    const w = this.w, pink = this.pinkN, p = this.p, v = this.v;
    let o = 0;
    // a variable-geometry turbo keeps its vanes closed at low flow, so it already whistles off boost
    const spin = p.turbo ? Math.max(this.tspS, v.vgt * Math.min(0.45, this.rpmS / 5000)) : 0;
    if (spin > 0.01) {
      const f = 1400 + 6800 * spin, a = Math.min(1, spin * 1.3) * v.whistle;
      this.turboPh = (this.turboPh + TAU * f / FS) % TAU;
      this.whineF.x = w; this.whineF.fc = f; this.whineF.q = 0.08; this.whineF.run(); this.rushF.x = pink; this.rushF.fc = 1200 + 2200 * spin; this.rushF.q = 0.7; this.rushF.run();
      o += (Math.sin(this.turboPh) * 0.018 * (1 + v.vgt) + this.whineF.bp * 0.03) * a + this.rushF.bp * 0.09 * a * (0.3 + 0.7 * this.thrS);
    }
    if (this.bovEnv > 0.001) { this.bovF.x = w; this.bovF.fc = 2600; this.bovF.q = 0.5; this.bovF.run(); o += this.bovF.hp * 0.2 * this.bovEnv; this.bovEnv *= Math.exp(-1 / (FS * 0.22)); }
    if (this.flutEnv > 0.001) {                                // "stututu": air bouncing off the closed throttle
      this.flutPh += (11 + 9 * this.flutEnv) / FS;
      const ph = this.flutPh % 1, gate = ph < 0.35 ? Math.sin(Math.PI * ph / 0.35) : 0;
      this.flutF.x = w; this.flutF.fc = 700 + 500 * this.flutEnv; this.flutF.q = 0.4; this.flutF.run();
      o += this.flutF.bp * 0.3 * gate * this.flutEnv; this.flutEnv *= Math.exp(-1 / (FS * 0.45));
    }
    this.thumpF.x = w * this.thump; this.thumpF.fc = 120; this.thumpF.q = 0.3; this.thumpF.run(); this.thump *= 0.997;
    this.pingF.x = w * this.ping; this.pingF.fc = v.pingHz; this.pingF.q = 0.02; this.pingF.run(); this.ping *= 0.9985;
    // ---- starter motor: pinion on a 118-tooth ring gear, so its pitch sags into every compression and it growls harder there
    this.stG += ((p.starter ? 1 : 0) - this.stG) * (p.starter ? 0.0025 : 0.0012);
    if (this.stG > 0.001) {
      const mesh = this.stPh = (this.stPh + TAU * Math.min(3000, 118 * this.rpmS / 60 + 40) / FS) % (TAU * 100), strain = Math.max(0.3, Math.min(1.4, 1.5 - this.rpmS / 260));
      this.stF.x = w; this.stF.fc = 1900; this.stF.q = 0.5; this.stF.run();
      o += (Math.sin(mesh) * 0.5 + Math.sin(2 * mesh + 0.6) * 0.42 + Math.sin(3 * mesh) * 0.26 + Math.sin(5 * mesh) * 0.12 + Math.sin(mesh * 0.29) * 0.3 + this.stF.bp * 0.45) * 0.085 * strain * this.stG;
    }
    this.fx = o + this.thumpF.lp * 1.1 + this.pingF.bp * 0.25;
  }

  /**
   * One sample of an electric drive unit. rpm is the rear rotor. On a 2-speed axle the final drive behind the planetary set
   * follows the road, so when the clutch locks the set (evLock 0 → 1) every rotor tone falls with the ratio while the final drive holds.
   */
  electric() {
    const w = this.w, syn = this.syn, p = this.p, v = this.v, rpm = this.rpmS;
    this.torqueS += (p.torque - this.torqueS) * 0.003; this.lockS += (p.evLock - this.lockS) * 0.002;
    this.sportS += ((p.evMode === 1 ? 1 : 0) - this.sportS) * 0.0004; this.evG += ((v.soundModes && p.evMode === 2 ? 0 : 1) - this.evG) * 0.0008;
    const push = p.regen ? p.torque * 0.3 : p.torque; this.swell += (push - this.swell) * (push > this.swell ? 0.00012 : 0.00005);
    const t = this.torqueS, on = Math.min(1, rpm / 60), fr = rpm / 60, fe = fr * v.polePairs;
    const out = fr * (1 + (v.lowRatio - 1) * this.lockS) / v.lowRatio, road = Math.min(1, out * 60 / v.maxRpm), low = Math.min(1, rpm / 1500);
    // two-stage reduction split evenly; teeth fall as the ratio grows (shortcut: no maker publishes tooth counts)
    const stage = Math.sqrt(v.finalRatio), teeth = Math.round(60 / stage), carrier = 2600 + 5400 * Math.min(1, rpm / 4000);
    // cabin profile: a chord that climbs with speed and opens up with torque
    const root = 48 + 190 * Math.pow(road, 0.75) + 26 * this.swell, F = this.evF, Y = this.evY, sp = this.sportS;
    F[0] = out * teeth; F[1] = out * teeth * 2; F[2] = out / stage * teeth;                  // gear mesh
    F[3] = fe * 6; F[4] = fr * v.slots; F[5] = fe * 3; F[6] = fe * 1.5; F[7] = fr * 30;      // torque ripple, slot passing, stator hum, planet mesh
    F[8] = carrier - 2 * fe; F[9] = carrier + 2 * fe; F[10] = carrier;                       // inverter
    for (let j = 0; j < 8; j++) F[12 + j] = root * EV_RATIO[j];
    for (let k = 0; k < 20; k++) { this.evPh[k] = (this.evPh[k] + TAU * Math.min(F[k], FS * 0.45) / FS) % TAU; Y[k] = Math.sin(this.evPh[k]); }
    const gear = (Y[0] * 0.05 + Y[1] * 0.012 + Y[2] * 0.03) * on * (0.25 + 0.75 * t) * low;
    let mag = t * (Y[3] * 0.045 + Y[4] * 0.02);
    if (v.lowRatio > 1) mag += (0.3 + 0.7 * t) * (Y[5] * 0.09 + Y[6] * 0.05 + Y[7] * 0.05 * (1 - this.lockS));   // the planets only mesh in 1st
    const inv = on * (0.15 + 0.85 * t) * (1 - 0.75 * Math.min(1, rpm / 6000)) * ((Y[8] + Y[9]) * 0.012 + Y[10] * 0.004);
    let wide = 0, chord = 0;
    if (v.soundModes) {
      this.lfo = (this.lfo + 0.31 / FS) % 1;
      for (let j = 0; j < 8; j++) {
        const a = EV_COMFORT[j] + (EV_SPORT[j] - EV_COMFORT[j]) * sp, bright = Math.min(1, 0.12 + this.swell * (1.5 - 0.16 * j) + 0.25 * road), y = Y[12 + j] * a * (j > 1 ? bright : 1);
        chord += y; wide += y * Math.sin(TAU * this.lfo + j * 2.1) * 0.3;
      }
      const lvl = Math.min(1, rpm / 300) * (0.25 + 0.75 * this.swell) * (0.07 + 0.05 * sp);
      chord = Math.tanh(chord * (1 + 1.6 * sp * this.swell)) * lvl; wide *= lvl;
    }
    this.road.x = w; this.road.fc = 250 + road * 900; this.road.q = 0.8; this.road.run();
    const g = this.evG * syn * 2.6 * v.trim, base = ((gear + mag * on) * (p.regen ? 0.8 : 1) * (v.soundModes ? 0.5 : 1) + chord) * g, hiss = this.road.lp * 0.45 * road * road * syn;
    this.l = base + (wide + inv) * g + hiss; this.r = base + (inv * 0.8 - wide) * g + hiss;
  }

  /** The user's clips at this rpm: neighbours cross-fade, each read by two playheads whose windows sum to 1. */
  clip() {
    const C = this.clips, rpm = this.rpmS, electric = this.v.electric;
    let hi = 0; while (hi < C.length && C[hi].rpm < rpm) hi++;   // clips arrive sorted by rpm
    const lo = Math.max(0, hi - 1); if (hi >= C.length) hi = C.length - 1;
    const mix = C[hi].rpm > C[lo].rpm ? Math.log(rpm / C[lo].rpm) / Math.log(C[hi].rpm / C[lo].rpm) : 0;
    let o = 0;
    for (let c = lo; c <= hi; c++) {
      const amp = c === lo ? Math.cos(mix * Math.PI / 2) : Math.sin(mix * Math.PI / 2);
      if (amp < 1e-4) continue;
      const K = C[c], d = K.data, n = d.length, rate = Math.max(0.2, Math.min(5, rpm / K.rpm)) * K.fs / FS;
      const cycle = K.fs * 120 / K.rpm, grain = Math.min(n * 0.4, Math.max(cycle * 2, K.fs * 0.12)), end = n - grain - 2;
      for (let h = 0; h < 2; h++) {
        const j = c * 2 + h; this.hT[j] += rate / grain; this.hPos[j] += rate;
        if (this.hT[j] >= 1) { // silent moment: jump to a random spot a whole number of engine cycles from the other head, so the two stay in step
          this.hT[j] -= 1;
          const base = this.hPos[c * 2 + 1 - h] % cycle, slots = Math.floor((end - base) / cycle);
          this.hPos[j] = slots >= 1 ? base + Math.floor(Math.random() * (slots + 1)) * cycle : Math.random() * Math.max(0, end);
        }
        const pos = this.hPos[j], k = Math.floor(pos);
        if (k < n - 1) o += (d[k] + (d[k + 1] - d[k]) * (pos - k)) * (0.5 - 0.5 * Math.cos(TAU * this.hT[j])) * amp;
      }
    }
    // load tilts the spectrum around 900 Hz: lift off and the top closes down, open up and it barks
    this.tilt += (o - this.tilt) * K_TILT;
    const load = electric ? this.torqueS : this.loadS;
    this.rec = (this.tilt * (1.05 - 0.15 * load) + (o - this.tilt) * (0.3 + 1.15 * load)) * (0.45 + 0.65 * load) * (electric ? 1 : this.fireG) * Math.min(1, rpm / 250);
  }

  process(_in, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0], p = this.p, step = 1 / (0.02 * FS);
    for (let i = 0; i < L.length; i++) {
      // an engine change fades out, swaps in silence and fades back in; a newer choice just replaces the waiting one
      if (this.nextV) { this.g -= step; if (this.g <= 0) { this.g = 0; this.swap(); } } else if (this.g < 1) this.g = Math.min(1, this.g + step);
      if (this.nextClips) {
        this.clipG -= step;
        if (this.clipG <= 0) {
          this.clipG = 0; this.clips = this.nextClips.length ? this.nextClips : null; this.nextClips = null;
          for (let j = 0; j < 2 * CLIPS; j++) { this.hT[j] = (j & 1) * 0.5; this.hPos[j] = 0; }
        }
      } else if (this.clipG < 1) this.clipG = Math.min(1, this.clipG + step);
      const v = this.v;
      this.rpmS += (p.targetRpm - this.rpmS) * (v.electric ? 0.002 : 0.0008);
      this.loadS += (p.load - this.loadS) * 0.002;
      this.thrS += (p.throttle - this.thrS) * 0.003;
      this.boostS += (p.boostBar - this.boostS) * 0.0004;
      this.tspS += (p.turboSpeed - this.tspS) * 0.0006;
      this.modeS += (p.exhaustMode - this.modeS) * 0.0002;
      this.uelS += ((p.uelEnabled ? 1 : 0) - this.uelS) * 0.0002;
      this.exAdvS += ((p.exAdv === undefined ? v.exAdv : p.exAdv) - this.exAdvS) * 0.001;
      this.inAdvS += ((p.inAdv === undefined ? v.inAdv : p.inAdv) - this.inAdvS) * 0.001;
      this.breath += ((p.vtec && v.exHi ? v.flowHi : v.flow) - this.breath) * 0.0006;
      this.fireG += (this.fireT - this.fireG) * 0.004;
      this.overrun = this.thrS > 0.4 ? 1 : this.overrun * (1 - 1.2 / FS);
      this.srcS += ((this.src && this.clips ? 1 : 0) - this.srcS) * 0.002;
      const w = rnd();
      this.pink[0] = 0.99765 * this.pink[0] + w * 0.099; this.pink[1] = 0.963 * this.pink[1] + w * 0.2965; this.pink[2] = 0.57 * this.pink[2] + w * 1.0527;
      const pink = (this.pink[0] + this.pink[1] + this.pink[2] + w * 0.1848) * 0.22;
      this.w = w; this.pinkN = pink; this.syn = 1 - this.srcS;
      if (v.electric) this.electric(); else this.combustion();
      const drive = v.electric ? 0.4 : (0.8 + 2.2 * v.drive) * (0.6 + 0.8 * this.loadS) * (1 + 0.25 * this.modeS);
      if (this.clips && this.srcS > 1e-4) this.clip(); else this.rec = 0;
      const rec = this.rec * this.clipG * this.srcS, gain = p.vol * 1.6 * this.g;
      const a = this.shape[0], b = this.shape[1];
      a.x = this.l; a.drive = drive; a.run(); L[i] = limit((a.y + rec) * gain);
      b.x = this.r; b.drive = drive; b.run(); R[i] = limit((b.y + rec) * gain);
    }
    return true;
  }
}

doubles(EngineProc, [
  'g', 'ang', 'angErr', 'rpmS', 'loadS', 'thrS', 'boostS', 'tspS', 'modeS', 'uelS', 'exAdvS', 'inAdvS', 'fireG', 'fireT', 'overrun',
  'turboPh', 'bovEnv', 'lastBov', 'flutEnv', 'flutPh', 'scPh', 'thump', 'lastShiftPop', 'ping', 'clat', 'tick', 'torqueS', 'swell',
  'stG', 'stPh', 'breath', 'sportS', 'evG', 'lockS', 'lfo', 'srcS', 'clipG', 'tilt', 'w', 'pinkN', 'syn', 'fx', 'rec', 'l', 'r',
]);

registerProcessor('engine-v3', EngineProc);
