// AudioWorklet: ApexCAD physical-waveguide engine sound (host: src/audio/engineAudio.ts).
//
// Everything rhythmic happens here, per sample, so firing is sub-millisecond accurate at any rpm:
//   crank θ integrated every sample ─▶ each cylinder's exhaust-valve opening (blowdown) ─▶ asymmetric pressure pulse
//   (sharp exponential rise, rounded decay, ±5–8 % cycle-to-cycle amplitude, ±0.4° timing jitter at idle)
//   + turbulent flow noise gated by the pulse ─▶ per-bank HEADER waveguide (delay line, damped inverted reflection;
//   unequal-length banks = boxer rumble from real wave interference) ─▶ collector ─▶ TAILPIPE waveguide whose length,
//   feedback and damping morph between Stock / Sport / Straight pipe ─▶ tanh saturation ─▶ muffler + exhaust formants.
// Plus: intake chamber driven by intake-valve events (opens up above half throttle), turbo whine + airflow rush,
// compressor-surge flutter or blow-off "pshh", Roots / centrifugal supercharger whine, overrun pops and shift bangs,
// true ignition-cut on the limiter, knock pings, diesel clatter and the 2-stroke expansion-chamber "hit".
// No allocation in process(): every buffer and voice is created in the constructor.

const TAU = Math.PI * 2;

class SVF { // Chamberlin state-variable filter: run() returns low-pass; .bp/.hp hold the other outputs
  constructor() { this.lp = 0; this.bp = 0; this.hp = 0; }
  run(x, fc, q, fs) {
    const f = 2 * Math.sin(Math.PI * Math.min(fc, fs / 6) / fs);
    this.hp = x - this.lp - q * this.bp;
    this.bp += f * this.hp; this.lp += f * this.bp;
    return this.lp;
  }
}

class Waveguide { // digital delay line with damped, inverted open-end reflection: y = x + fb · lowpass(y[n − d])
  constructor(size) { this.buf = new Float32Array(size); this.i = 0; this.d = 100; this.target = 100; this.lp = 0; }
  run(x, fb, damp) {
    this.d += (this.target - this.d) * 0.0005;                  // glide length changes (no zipper clicks)
    const n = this.buf.length, di = Math.min(n - 2, Math.max(2, this.d)), k = Math.floor(di), f = di - k;
    const a = this.buf[(this.i - k + n) % n], b = this.buf[(this.i - k - 1 + n) % n];
    this.lp += (a + (b - a) * f - this.lp) * damp;
    const y = x + fb * this.lp;
    this.buf[this.i] = y; this.i = (this.i + 1) % n;
    return y;
  }
}

const RING = 128, VOICES = 4;

class EngineProc extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.p = {
      // per-frame (host → worklet)
      targetRpm: 0, theta: 0, throttle: 0, load: 0, boostBar: 0, turboSpeed: 0, revLimiterCut: 0, exhaustMode: 0,
      uelEnabled: 0, scType: 0, scLevel: 0, vtec: 0, vol: 0.6, bov: 0, bovMode: 0, regen: 0, torque: 0, knock: 0,
      shiftCut: 0, shiftPop: 0, crackleHeat: 0.5, lambda: 1,
      // per-engine voice
      firing: [], sides: [], gains: [], delays: [], n: 4, cylCc: 500, twoBanks: 0, dual: 0, idle: 800, evo: 128,
      pipeMs: [2.5, 2.7], muffler: 1400, rasp: 0.5, body: 160, pulseMs: 1.2, formants: [350, 1500], level: 1,
      sharp: 0.5, drive: 0.4, intake: 0.3, skew: 0, whistle: 0.5, crackle: 0.1, lope: 0, uel: 0,
      diesel: 0, twoStroke: 0, pipeRpm: 0, pingHz: 6000, turbo: 0, electric: 0,
    };
    this.fs = sampleRate;
    this.theta = 0; this.rpmS = 0; this.loadS = 0; this.thrS = 0; this.boostS = 0; this.tspS = 0; this.modeS = 0; this.uelS = 0;
    this.t = 0; this.cycle = 0;
    // scheduled events (pulse arrivals at the collector after their header delay)
    this.evT = new Float64Array(RING); this.evG = new Float32Array(RING); this.evS = new Int8Array(RING); this.evK = new Uint8Array(RING);
    this.evHead = 0; this.evCount = 0;
    // pulse voices per bank (overlapping blowdowns at high rpm / many cylinders)
    this.vN = new Float32Array(2 * VOICES).fill(1e9); this.vA = new Float32Array(2 * VOICES); this.vLen = new Float32Array(2 * VOICES);
    this.vNext = new Uint8Array(2);
    this.flowNz = new Float32Array(2);
    this.header = [new Waveguide(4096), new Waveguide(4096)];
    this.tail = [new Waveguide(8192), new Waveguide(8192)];
    this.muf = [new SVF(), new SVF()]; this.muf2 = [new SVF(), new SVF()];
    this.f1 = [new SVF(), new SVF()]; this.f2 = [new SVF(), new SVF()]; this.raspF = [new SVF(), new SVF()];
    this.dcX = new Float32Array(2); this.dcY = new Float32Array(2);
    this.pink = new Float32Array(3);
    // intake chamber, body, induction howl
    this.airbox = new SVF(); this.howl = new SVF(); this.bodyF = new SVF(); this.intakeKick = 0;
    // forced induction
    this.turboPh = 0; this.whineF = new SVF(); this.rushF = new SVF(); this.bovF = new SVF(); this.flutF = new SVF();
    this.bovEnv = 0; this.lastBov = 0; this.flutEnv = 0; this.flutPh = 0; this.scPh = 0;
    // pops, knock, diesel
    this.popEnv = new Float32Array(2); this.thumpF = new SVF(); this.thump = 0; this.lastShiftPop = 0;
    this.pingF = new SVF(); this.ping = 0; this.clatF = new SVF(); this.clat = 0;
    this.port.onmessage = (ev) => this.apply(ev.data);
    if (options && options.processorOptions) this.apply(options.processorOptions);
    this.rpmS = this.p.targetRpm; this.loadS = this.p.load; this.thrS = this.p.throttle; this.boostS = this.p.boostBar;
    this.tspS = this.p.turboSpeed; this.modeS = this.p.exhaustMode; this.uelS = this.p.uelEnabled ? 1 : 0;
  }

  apply(d) {
    Object.assign(this.p, d);
    if (d.bov !== undefined && d.bov !== this.lastBov) {
      this.lastBov = d.bov;
      if (this.p.bovMode) { this.flutEnv = 1; this.flutPh = 0; } else this.bovEnv = 1;
    }
    if (d.shiftPop !== undefined && d.shiftPop !== this.lastShiftPop) { this.lastShiftPop = d.shiftPop; this.bang(1.4); }
    if (d.theta !== undefined && this.rpmS > 1) { // phase-lock gently to the visual crank
      const diff = ((d.theta - this.theta + 1080) % 720) - 360;
      this.theta = Math.abs(diff) > 200 ? d.theta : (this.theta + diff * 0.08 + 720) % 720;
    }
  }

  bang(a) { this.popEnv[0] = Math.max(this.popEnv[0], a); this.popEnv[1] = Math.max(this.popEnv[1], a * (0.8 + 0.2 * Math.random())); this.thump = Math.max(this.thump, a); }

  schedule(delaySamples, g, side, kind) {
    if (this.evCount >= RING) return;
    const j = (this.evHead + this.evCount) % RING;
    this.evT[j] = this.t + delaySamples; this.evG[j] = g; this.evS[j] = side; this.evK[j] = kind;
    this.evCount++;
  }

  // a cylinder's exhaust valve opens: blowdown pulse (or nothing, if its spark was cut)
  blowdown(k) {
    const p = this.p, fs = this.fs;
    const side = p.twoBanks ? (p.sides[k] || 0) : 2;
    // ignition cut: the limiter drops 3 of 4 firings in a rotating pattern; a gear shift cuts all of them
    const cut = p.shiftCut || (p.revLimiterCut && ((this.cycle + k) & 3) !== 0);
    if (cut) {
      if (Math.random() < 0.12 * p.crackle * (0.5 + p.crackleHeat)) this.bang(0.5 + Math.random() * 0.5); // unburnt fuel lights
      return;
    }
    const idleness = Math.max(0, 1 - this.loadS * 1.6);
    let g = (p.gains[k] || 1) * (0.28 + 0.62 * this.loadS + 0.22 * this.boostS) * (p.diesel ? 1.15 : 1);
    g *= 1 + (Math.random() * 2 - 1) * (0.05 + 0.03 * idleness);                         // combustion variation
    if (this.rpmS < p.idle * 1.7 && p.lope > 0) {                                         // cam-overlap lope
      const weak = ((k * 5 + this.cycle * 3) % 7) < 2;
      g *= 1 - p.lope * (weak ? 0.6 : 0) + p.lope * 0.25 * (Math.random() - 0.5);
    }
    const degPerSample = Math.max(0.02, this.rpmS * 6 / fs);
    const jitter = (Math.random() * 2 - 1) * 0.4 * (0.2 + 0.8 * idleness) / degPerSample;
    const header = (p.delays[k] || 0) * fs / 1000;
    this.schedule(Math.max(0, header + jitter), g, side, 0);
    // overrun: lifting off from high rpm lights fuel in the header (more when hot and rich)
    if (this.loadS < 0.08 && this.rpmS > 2500 && Math.random() < p.crackle * 0.25 * (0.4 + p.crackleHeat) * (p.lambda < 0.95 ? 1.6 : 1))
      this.schedule(header + 30 + Math.random() * 200, 0.6 + Math.random() * 0.7, side, 1);
    if (p.knock > 0 && Math.random() < p.knock) this.ping = Math.max(this.ping, 0.6 + 0.4 * p.knock);
    if (p.diesel) this.clat = Math.max(this.clat, 0.6 + 0.4 * idleness);
  }

  process(_in, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0];
    const p = this.p, fs = this.fs;
    if (p.electric) return this.processElectric(L, R, fs);
    const nf = p.firing.length;
    const perSide = p.twoBanks ? Math.max(1, p.n / 2) : p.n;
    const norm = (p.twoBanks ? 1 : 0.62) / Math.sqrt(Math.max(1, p.n / (p.twoBanks ? 3 : 4)));
    const driveBase = 1 + 5 * p.drive;
    const att = Math.max(2, fs * 0.00008 * (1.6 - p.sharp));                                // pulse rise time
    for (let i = 0; i < L.length; i++) {
      this.t++;
      // smoothed controls
      this.rpmS += (p.targetRpm - this.rpmS) * 0.0008;
      this.loadS += (p.load - this.loadS) * 0.002;
      this.thrS += (p.throttle - this.thrS) * 0.003;
      this.boostS += (p.boostBar - this.boostS) * 0.0004;
      this.tspS += (p.turboSpeed - this.tspS) * 0.0006;
      this.modeS += (p.exhaustMode - this.modeS) * 0.0002;
      this.uelS += ((p.uelEnabled ? 1 : 0) - this.uelS) * 0.0002;
      const rpmF = Math.min(1, this.rpmS / 7000);
      // ---- crank: per-sample integration; blowdown at EVO after each firing, intake kick at IVO
      const dth = this.rpmS * 6 / fs, prev = this.theta;
      if (dth > 0) {
        this.theta = (this.theta + dth) % 720;
        const wrapped = this.theta < prev;
        if (wrapped) this.cycle++;
        for (let k = 0; k < nf; k++) {
          const ex = (p.firing[k] + p.evo) % 720;
          if (wrapped ? (ex > prev || ex <= this.theta) : (ex > prev && ex <= this.theta)) this.blowdown(k);
          const iv = (p.firing[k] + (p.twoStroke ? 110 : 350)) % 720;
          if (wrapped ? (iv > prev || iv <= this.theta) : (iv > prev && iv <= this.theta)) this.intakeKick = Math.max(this.intakeKick, 1);
        }
      }
      // ---- events reaching the collector
      while (this.evCount > 0 && this.evT[this.evHead] <= this.t) {
        const g = this.evG[this.evHead], side = this.evS[this.evHead], kind = this.evK[this.evHead];
        this.evHead = (this.evHead + 1) % RING; this.evCount--;
        if (kind === 1) { this.bang(g); continue; }
        const period = 120 / (Math.max(this.rpmS, 300) * perSide);
        const len = Math.max(12, Math.min(fs * (p.pulseMs / 1000) * (1.8 - 1.3 * p.sharp) * (1.3 - 0.5 * rpmF), fs * period * 1.4));
        for (let s = 0; s < 2; s++) if (side === 2 || side === s) {
          const v = s * VOICES + this.vNext[s]; this.vNext[s] = (this.vNext[s] + 1) % VOICES;
          this.vN[v] = 0; this.vA[v] = g * (s === 1 ? 1 - 0.3 * p.skew : 1); this.vLen[v] = len * (s === 1 ? 1 + 0.6 * p.skew : 1);
        }
      }
      // ---- noise sources (white + cheap pink)
      const w = Math.random() * 2 - 1;
      this.pink[0] = 0.99765 * this.pink[0] + w * 0.099; this.pink[1] = 0.963 * this.pink[1] + w * 0.2965; this.pink[2] = 0.57 * this.pink[2] + w * 1.0527;
      const pink = (this.pink[0] + this.pink[1] + this.pink[2] + w * 0.1848) * 0.22;
      // ---- exhaust mode morph: 0 stock (long, damped) → 1 sport → 2 straight (short, bright, ringing)
      const m = this.modeS, m1 = Math.min(1, m), m2 = Math.max(0, m - 1);
      const tailMs = (7.5 - 3 * m1 - 1.9 * m2) * (p.twoStroke ? 1.6 : 1);
      const tailFb = -(0.32 + 0.18 * m1 + 0.22 * m2);
      const tailDamp = Math.min(0.95, 0.25 + 0.25 * m1 + 0.4 * m2);
      const mufHz = p.muffler * (1 + 0.8 * m1 + 2.2 * m2) * (p.turbo ? 0.85 : 1) * (0.7 + 0.6 * this.loadS) * (p.vtec ? 1.25 : 1);
      const drive = driveBase * (0.6 + 0.8 * this.loadS) * (1 + 0.3 * m1 + 0.4 * m2), driveN = 1 / Math.tanh(drive);
      const fTrack = 0.88 + 0.24 * rpmF;
      // 2-stroke expansion chamber: the pipe "comes on" around its tuned rpm
      const pipeHit = p.twoStroke && p.pipeRpm ? 1 + 1.4 * Math.exp(-(((this.rpmS - p.pipeRpm) / 1600) ** 2)) : 1;
      let o0 = 0, o1 = 0, bodyIn = 0;
      for (let s = 0; s < 2; s++) {
        // pulse voices: sharp exponential rise, rounded (raised-cosine) decay
        let x = 0;
        for (let j = 0; j < VOICES; j++) {
          const v = s * VOICES + j, n = this.vN[v], len = this.vLen[v];
          if (n < len) { x += this.vA[v] * (1 - Math.exp(-n / att)) * 0.5 * (1 + Math.cos(Math.PI * n / len)); this.vN[v] = n + 1; }
        }
        bodyIn += x;
        // turbulent flow noise rides on the gas velocity
        this.flowNz[s] += (Math.abs(x) - this.flowNz[s]) * 0.05;
        const turb = pink * this.flowNz[s] * (0.25 + 0.45 * p.drive);
        const pop = this.popEnv[s] * w; this.popEnv[s] *= 0.9965;
        const src = (x + turb) * (p.turbo ? 0.62 : 1) * pipeHit + pop * 0.6;
        // header waveguide per bank; UEL: bank B's primaries are ~3.5 ms longer
        const hdr = this.header[s];
        hdr.target = Math.max(8, (p.pipeMs[s] + (s === 1 ? 3.5 * this.uelS : 0)) * fs / 1000);
        const y = hdr.run(src, -0.6, 0.35 + 0.4 * (p.muffler / 4000));
        if (s === 0) o0 = y; else o1 = y;
      }
      // collector: two tailpipes (dual exhaust keeps the banks mostly apart; a single system mixes them)
      const keep = p.dual ? 0.72 : 0.5;
      const c0 = o0 * keep + o1 * (1 - keep), c1 = o1 * keep + o0 * (1 - keep);
      let e0 = 0, e1 = 0;
      for (let s = 0; s < 2; s++) {
        const tp = this.tail[s];
        tp.target = Math.max(16, tailMs * (s === 1 ? 1.07 : 1) * fs / 1000);
        const y = tp.run(s === 0 ? c0 : c1, tailFb, tailDamp);
        const sat = Math.tanh(y * drive) * driveN;
        let mu = this.muf[s].run(sat, mufHz, 0.9, fs);
        mu = this.muf2[s].run(mu, mufHz * 1.4, 1.1, fs);
        const fk = fTrack * (s === 1 ? 1 - 0.3 * p.skew : 1);
        this.f1[s].run(sat, p.formants[0] * fk, 0.22, fs);
        this.f2[s].run(sat, p.formants[1] * fk, 0.3, fs);
        const form = this.f1[s].bp * 0.5 + this.f2[s].bp * 0.33 * (0.4 + this.loadS);
        this.raspF[s].run(pink * this.flowNz[s] * 4, 1800 + 1600 * p.rasp, 0.5, fs);
        const v = (mu * 0.9 + form + this.raspF[s].hp * p.rasp * (0.35 + 0.25 * m) * (0.4 + this.loadS)) * norm;
        const dc = v - this.dcX[s] + 0.995 * this.dcY[s]; this.dcX[s] = v; this.dcY[s] = dc;
        if (s === 0) e0 = dc; else e1 = dc;
      }
      // ---- block / crankcase body
      this.bodyF.run(bodyIn * 0.5, p.body, 0.25, fs);
      const body = this.bodyF.bp * 0.3;
      // ---- intake: low resonant chamber kicked by each intake event, opening sharply past half throttle
      this.intakeKick *= 0.9985;
      const open = 1 / (1 + Math.exp(-(this.thrS - 0.5) * 14));
      this.airbox.run(this.intakeKick * (0.6 + 0.4 * w) + pink * 0.15, 85 + this.rpmS * 0.045, 0.18, fs);
      this.howl.run(bodyIn * 0.6 + w * 0.06 * this.intakeKick, 220 + this.rpmS * 0.12, 0.16, fs);
      const intake = (this.airbox.bp * 0.35 + this.howl.bp * 0.22) * p.intake * (0.15 + 0.85 * open) * this.loadS
        * Math.min(1, this.rpmS / 2500) * (p.turbo ? 0.5 : 1);
      // ---- turbo: pitch-tracked turbine whine + airflow rush, surge flutter or blow-off
      let fi = 0;
      if (p.turbo && this.tspS > 0.01) {
        const f = 1400 + 6800 * this.tspS;
        this.turboPh = (this.turboPh + TAU * f / fs) % TAU;
        this.whineF.run(w, f, 0.08, fs);
        this.rushF.run(pink, 1200 + 2200 * this.tspS, 0.7, fs);
        const a = Math.min(1, this.tspS * 1.3) * p.whistle;
        fi += (Math.sin(this.turboPh) * 0.012 + this.whineF.bp * 0.02) * a + this.rushF.bp * 0.07 * a * (0.3 + 0.7 * this.thrS);
      }
      if (this.bovEnv > 0.001) {
        this.bovF.run(w, 2600, 0.5, fs);
        fi += this.bovF.hp * 0.15 * this.bovEnv;
        this.bovEnv *= Math.exp(-1 / (fs * 0.22));
      }
      if (this.flutEnv > 0.001) {                                // "stututu": air bouncing off the closed throttle
        const rate = 11 + 9 * this.flutEnv;
        this.flutPh += rate / fs;
        const ph = this.flutPh % 1, gate = ph < 0.35 ? Math.sin(Math.PI * ph / 0.35) : 0;
        this.flutF.run(w, 700 + 500 * this.flutEnv, 0.4, fs);
        fi += this.flutF.bp * 0.22 * gate * this.flutEnv;
        this.flutEnv *= Math.exp(-1 / (fs * 0.45));
      }
      // ---- supercharger: helical Roots gear whine (two harmonics) vs centrifugal impeller scream
      if (p.scType && this.rpmS > 1) {
        const mult = p.scType === 1 ? 14 : 26;
        this.scPh = (this.scPh + TAU * (this.rpmS / 60) * mult / fs) % (TAU * 100);
        const a = 0.018 * Math.min(1, this.rpmS / 2000) * (0.3 + this.loadS) * (0.6 + 0.6 * p.scLevel);
        fi += p.scType === 1 ? (Math.sin(this.scPh) + 0.45 * Math.sin(this.scPh * 2.003)) * a
          : (Math.sin(this.scPh) * (0.4 + 0.6 * rpmF) + 0.2 * Math.sin(this.scPh * 3.01)) * a * 1.1;
      }
      // ---- pops (low-mid thump + crackle), knock pings, diesel clatter
      this.thumpF.run(w * this.thump, 120, 0.3, fs); this.thump *= 0.997;
      const thump = this.thumpF.lp * 0.9;
      this.pingF.run(w * this.ping, p.pingHz, 0.02, fs); this.ping *= 0.9985;
      this.clatF.run(w * this.clat, 3200, 0.15, fs); this.clat *= 0.992;
      const extra = thump + this.pingF.bp * 0.25 + this.clatF.bp * 0.12 * (0.5 + 0.5 * (1 - this.loadS));
      const common = body + intake + fi + extra;
      const spread = p.twoBanks ? 0.64 : 0.5, gain = p.vol * 2.4 * p.level;
      L[i] = Math.tanh((e0 * spread + e1 * (1 - spread) + common) * gain);
      R[i] = Math.tanh((e1 * spread + e0 * (1 - spread) + common) * gain);
    }
    return true;
  }
}

// Electric drive unit: no combustion pulses. Reduction-gear mesh whine, the motor's magnetic orders (torque
// ripple at 6× electrical frequency, slot harmonic), inverter switching tones (loudest at low speed) and
// tyre + wind noise rising with road speed.
EngineProc.prototype.processElectric = function (L, R, fs) {
  const p = this.p, pp = p.polePairs || 3;
  if (!this.ev) this.ev = { ph: new Float64Array(8), freqs: new Float64Array(8), road: new SVF(), torque: 0 };
  const ev = this.ev;
  for (let i = 0; i < L.length; i++) {
    this.rpmS += (p.targetRpm - this.rpmS) * 0.002;
    ev.torque += ((p.torque || 0) - ev.torque) * 0.003;
    const fr = this.rpmS / 60, fe = fr * pp, t = ev.torque, on = this.rpmS > 1 ? 1 : 0;
    const spd = Math.min(1, this.rpmS / (p.maxRpm || 16000));
    const fc = 2600 + 5400 * Math.min(1, this.rpmS / 4000);
    const F = ev.freqs;
    F[0] = fr * 20; F[1] = fr * 40; F[2] = (fr / 3) * 20; F[3] = fe * 6; F[4] = fr * 36; F[5] = fc - 2 * fe; F[6] = fc + 2 * fe; F[7] = fc;
    for (let k = 0; k < 8; k++) ev.ph[k] = (ev.ph[k] + (TAU * Math.min(F[k], fs * 0.45)) / fs) % TAU;
    const gearA = on * (0.25 + 0.75 * t) * Math.min(1, this.rpmS / 1500);
    const gear = Math.sin(ev.ph[0]) * 0.05 * gearA + Math.sin(ev.ph[1]) * 0.012 * gearA + Math.sin(ev.ph[2]) * 0.03 * gearA;
    const mag = on * t * (Math.sin(ev.ph[3]) * 0.045 + Math.sin(ev.ph[4]) * 0.02);
    const invA = on * (0.15 + 0.85 * t) * (1 - 0.75 * Math.min(1, this.rpmS / 6000));
    const inv = invA * (Math.sin(ev.ph[5]) * 0.012 + Math.sin(ev.ph[6]) * 0.012 + Math.sin(ev.ph[7]) * 0.004);
    const nz = Math.random() * 2 - 1;
    ev.road.run(nz, 250 + spd * 900, 0.8, fs);
    const road = ev.road.lp * 0.5 * spd * spd;
    const v = (gear + mag) * (p.regen ? 0.8 : 1) + inv + road;
    L[i] = Math.tanh(v * p.vol * 4.8 + road * 0.1 * nz);
    R[i] = Math.tanh((v * 0.96 + inv * 0.1) * p.vol * 4.8);
  }
  return true;
};

registerProcessor('engine-proc', EngineProc);
