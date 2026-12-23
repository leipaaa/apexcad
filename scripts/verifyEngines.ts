// Headless audit of every preset: geometry, firing order, valvetrain, live torque against the dyno, idle, limiter, resets.
// Run: npm run verify   (node --experimental-strip-types scripts/verifyEngines.ts)
import { ENGINES } from '../src/data/engines.ts';
import type { EnginePreset, SimState, Tune } from '../src/types/engine.ts';
import { DEG, buildCylinders, cyclePhase, pinDistance, pinSplits, pistonAlpha, pistonVelocity } from '../src/sim/kinematics.ts';
import { firePhase, housingPoint, rotorPose, rotorShaft } from '../src/sim/rotary.ts';
import { boostAt, hpFrom, stockTorque } from '../src/sim/dyno.ts';
import { newSimState, stepPhysics } from '../src/sim/physics.ts';
import { defaultTune, gearboxOf, shiftTo } from '../src/sim/drivetrain.ts';
import { coilHeights, headDims, liftAt, stockSet } from '../src/sim/valvetrain.ts';

const DT = 0.004;
const all: EnginePreset[] = ENGINES.flatMap(e => e.eras ?? [e]);
const fails: string[] = [];
const name = (e: EnginePreset) => (e.eraLabel ? `${e.id} (${e.eraLabel})` : e.id);
const check = (ok: boolean, e: EnginePreset, msg: string) => { if (!ok) fails.push(`${name(e)}: ${msg}`); return ok; };

/** Documented firing order, the crank angle between firings, and the angle between facing crankpins (0 = shared, 180 = boxer). */
const DOC: Record<string, { order: string; gaps?: number[]; pins?: number; note?: string }> = {
  gcv160: { order: '1', gaps: [720] }, yz250: { order: '1', gaps: [360], note: '2-stroke, fires every turn' }, ms500i: { order: '1', gaps: [360], note: '2-stroke, fires every turn' }, b2104: { order: '1', gaps: [360], note: '2-stroke, fires every turn' },
  m8114: { order: '1-2', gaps: [315, 405], pins: 0 }, g16e: { order: '1-2-3', gaps: [240] },
  r1cp4: { order: '1-3-2-4', gaps: [270, 180, 90, 180], note: 'crossplane' }, k20c1: { order: '1-3-4-2', gaps: [180] }, '3sge': { order: '1-3-4-2', gaps: [180] },
  '13brew': { order: '1-2', gaps: [180] }, r26b: { order: '1-3-2-4', gaps: [90] },
  ej257: { order: '1-3-2-4', gaps: [180], pins: 180, note: 'boxer' }, ea855: { order: '1-2-4-5-3', gaps: [144] },
  '2jz': { order: '1-5-3-6-2-4', gaps: [120] }, rb26: { order: '1-5-3-6-2-4', gaps: [120] }, s58: { order: '1-5-3-6-2-4', gaps: [120] }, cummins67: { order: '1-5-3-6-2-4', gaps: [120] },
  '9a1': { order: '1-6-2-4-3-5', gaps: [120], pins: 180, note: 'boxer' }, vr38: { order: '1-2-3-4-5-6', gaps: [120], pins: 60 },
  '4grfse': { order: '1-2-3-4-5-6', gaps: [120], pins: 60 },
  ls3: { order: '1-8-7-2-6-5-4-3', gaps: [90], pins: 0, note: 'cross-plane' }, hellcat: { order: '1-8-4-3-6-5-7-2', gaps: [90], pins: 0, note: 'cross-plane' },
  f136: { order: '1-5-3-7-4-8-2-6', gaps: [90], pins: 0, note: 'flat-plane' }, voodoo: { order: '1-5-4-8-3-7-2-6', gaps: [90], pins: 0, note: 'flat-plane' }, dfv: { order: '1-8-3-6-4-5-2-7', gaps: [90], pins: 0, note: 'flat-plane' },
  huracan: { order: '1-6-5-10-2-7-3-8-4-9', gaps: [90, 54], pins: 0, note: 'odd-fire' }, s85: { order: '1-6-5-10-2-7-3-8-4-9', gaps: [90, 54], pins: 0, note: 'odd-fire' },
  f140ga: { order: '1-7-5-11-3-9-6-12-2-8-4-10', gaps: [60] },
  w16: { order: '1-14-9-4-7-12-15-6-13-8-3-16-11-2-5-10', gaps: [45] },
  // the real 917 engine is a 180° V12: facing rods share a crankpin, so it is not a boxer although it is flat
  p912: { order: '1-9-5-12-3-8-6-10-2-7-4-11', gaps: [60], pins: 0, note: '180° V12, shared pins' },
};

const finite = (o: object) => Object.entries(o).filter(([, v]) => typeof v === 'number' && !Number.isFinite(v)).map(([k]) => k);
const stock = (e: EnginePreset) => ({ kind: e.stockInduction, boostBar: e.stockBoostBar });
interface Rig { e: EnginePreset; s: SimState; t: Tune; cyls: ReturnType<typeof buildCylinders>; ind: ReturnType<typeof stock> }
const rig = (e: EnginePreset, patch: Partial<Tune> = {}): Rig => ({ e, s: newSimState(e), t: { ...defaultTune(e), ...patch }, cyls: e.electric ? [] : buildCylinders(e), ind: stock(e) });
const run = (r: Rig, secs: number, each?: (s: SimState) => void) => { for (let i = Math.round(secs / DT); i > 0; i--) { stepPhysics(r.s, r.e, r.ind, r.cyls, DT, r.t); each?.(r.s); } return r.s; };

/** Throw positions by row, to tell a flat-plane from a cross-plane crank. */
const planes = (e: EnginePreset) => new Set(buildCylinders(e).filter(c => c.bankDeg < 0).map(c => Math.round(c.pinDeg) % 180)).size;

function geometry(e: EnginePreset) {
  if (e.electric) return '–';
  if (e.rotary) {
    const g = e.rotary, cc = (3 * Math.sqrt(3) * g.eccMm * g.genRadiusMm * g.widthMm * e.cylinders) / 1000, err = cc / e.displacementCc - 1;
    check(Math.abs(err) < 0.015, e, `displacement ${cc.toFixed(0)} cc against ${e.displacementCc}`);
    for (let th = 0; th < 720; th++) for (let k = 0; k < e.cylinders; k++) {
      const p = rotorPose(g, rotorShaft(g, th, k));
      check(Math.abs(Math.hypot(p.cx, p.cy) - g.eccMm) < 1e-3 && p.apex.flat().every(Number.isFinite), e, `rotor ${k + 1} pose at ${th}°`);
      for (const [x, y] of p.apex) check(Math.abs(Math.hypot(x - p.cx, y - p.cy) - g.genRadiusMm) < 1e-3, e, `rotor ${k + 1} apex leaves the rotor at ${th}°`);
    }
    check(housingPoint(g, 0).every(Number.isFinite), e, 'housing');
    return `${(err * 100).toFixed(2)}%`;
  }
  const cc = (Math.PI / 4) * e.boreMm ** 2 * e.strokeMm * e.cylinders / 1000, err = cc / e.displacementCc - 1;
  check(Math.abs(err) < 0.015, e, `displacement ${cc.toFixed(0)} cc against ${e.displacementCc}`);
  const r = e.strokeMm / 2, L = e.rodMm;
  let worst = 0;
  for (let th = 0; th < 720; th++) for (const c of buildCylinders(e)) {
    const a = (th + c.pinDeg) * DEG, b = c.bankDeg * DEG, al = pistonAlpha(th, c), h = pinDistance(al, r, L);
    worst = Math.max(worst, Math.abs(Math.hypot(h * Math.sin(b) - r * Math.sin(a), h * Math.cos(b) - r * Math.cos(a)) - L));
    check([h, al, cyclePhase(th, c), pistonVelocity(al, 500, r / 1000, L / 1000)].every(Number.isFinite), e, `NaN at ${th}°, cylinder ${c.number}`);
  }
  check(worst < 1e-3, e, `rod length drifts ${worst.toFixed(4)} mm`);
  return `${(err * 100).toFixed(2)}%`;
}

function firing(e: EnginePreset) {
  if (e.electric) return '–';
  const doc = DOC[e.id];
  if (!check(!!doc, e, 'no documented firing order in this script')) return '?';
  const turn = e.twoStroke || e.rotary ? 360 : 720;
  const at = e.rotary ? Array.from({ length: e.cylinders }, (_, k) => ({ n: k + 1, a: firePhase(e.rotary!, k) })) : buildCylinders(e).map(c => ({ n: c.number, a: c.firingDeg }));
  at.sort((x, y) => x.a - y.a);
  const gaps = at.map((x, i) => (i + 1 < at.length ? at[i + 1].a : turn + at[0].a) - x.a);
  check(at.map(x => x.n).join('-') === doc.order && e.firingOrder.join('-') === doc.order, e, `fires ${at.map(x => x.n).join('-')}, documented ${doc.order}`);
  check(gaps.every((g, i) => Math.abs(g - doc.gaps![i % doc.gaps!.length]) < 1e-6), e, `firing gaps ${gaps.join(',')}`);
  if (doc.pins !== undefined && !e.rotary) check(pinSplits(e, buildCylinders(e)).every(d => Math.abs(d - doc.pins!) < 1e-6), e, `crankpin split ${pinSplits(e, buildCylinders(e))}, documented ${doc.pins}`);
  if (e.cylinders === 8) check(planes(e) === (doc.note === 'cross-plane' ? 2 : 1), e, `crank is not ${doc.note}`);
  if (e.id === 'w16') check(new Set(e.bankOf).size === 4 && Math.abs(e.bankOf[0] - e.bankOf[1]) === 15, e, 'W16 is not two 15° VR banks');
  console.log(`${name(e).padEnd(22)} ${at.map(x => `${x.n}@${x.a}°`).join(' ')}${doc.note ? `   [${doc.note}]` : ''}`);
  return doc.gaps!.join('/') + '°';
}

function valves(e: EnginePreset) {
  if (!e.cam) return '–';
  const set = stockSet(e), d = headDims(e);
  let gap = 1e9;
  for (const side of ['in', 'ex'] as const) for (const L of side === 'ex' && set.exHi ? [set.ex, set.exHi] : [set[side]]) {
    check(Math.min(...L.y) > -1e-9, e, `${side} lobe dips below its base circle`);
    // half crank speed: one lift event per 720° of crank
    let opens = 0; for (let p = 0; p < 1440; p++) if (liftAt(L, p) > 0.5 && liftAt(L, p - 1 + 1440) <= 0.5) opens++;
    check(opens === 2, e, `${side} valve opens ${opens} times in four crank turns`);
    const seat = d.Lv - 0.082 * d.B - (e.valvetrain === 'OHV' && e.valvesPerCyl === 4 ? 0.08 * d.B : 0) - d.springSeat;
    for (let p = 0; p < 720; p++) {
      const y = coilHeights(seat - liftAt(L, p), d.wire * 2, 96);
      for (let i = 0; i + 16 < y.length; i++) gap = Math.min(gap, y[i + 16] - y[i] - d.wire * 2);
    }
  }
  check(gap > 0, e, `valve spring coil binds (${gap.toFixed(3)} mm)`);
  return `${gap.toFixed(2)} mm`;
}

/** Largest live-against-chart error of a stock engine at full throttle: at peak power, at peak torque, and across the range. */
function parity(e: EnginePreset) {
  const out = { hp: 0, nm: 0, max: 0, at: 0, clear: 9, rpmOff: 0 };
  const note = (err: number, rpm: number) => { if (Math.abs(err) > Math.abs(out.max)) { out.max = err; out.at = rpm; } };
  if (e.electric) {
    // an EV is always in its car: read torque and power through one full pull, away from the shift
    const r = rig(e, { launchOn: true }); r.s.throttle = 1; r.s.exc = 1;   // rotor field already up, as boost is for the turbos
    let first = 0, best = 0, hp = 0; const gears = e.electric.gears;
    run(r, 40, s => {
      best = Math.max(best, s.torqueNm); if (s.rpm < 200) first = Math.max(first, s.torqueNm); hp = Math.max(hp, s.powerHp);
      if (!s.limiter && s.rpm > 200 && (!gears || s.evLock === 0 || s.evLock === 1)) note(s.torqueNm / stockTorque(e, s.rpm) - 1, s.rpm);
      check(s.knock === 0 && s.lambda === 1 && s.fuelGs === 0 && s.headerC < 120 && s.egtC < 120, e, 'combustion readings on an electric motor');
    });
    out.nm = first / e.peakNm - 1; out.hp = hp / e.peakHp - 1;
    return out;
  }
  const lo = Math.max(e.idle * 1.4, e.redline * 0.25), pts = [e.peakHpRpm, e.peakNmRpm[0], e.peakNmRpm[1]];
  for (let i = 0; i < 9; i++) pts.push(lo + ((e.redline * 0.985 - lo) * i) / 8);
  pts.forEach((rpm, i) => {
    const r = rig(e, { mode: 'dyno', dynoRpm: rpm }); r.s.rpm = rpm; r.s.throttle = 1; r.s.boostBar = boostAt(e, r.ind, rpm);
    run(r, 3);
    let nm = 0, hp = 0, n = 0, at = 0;
    run(r, 1, s => { nm += s.torqueNm; hp += s.powerHp; at += s.rpm; n++; out.clear = Math.min(out.clear, s.clearIn, s.clearEx); });
    nm /= n; hp /= n; at /= n;
    out.rpmOff = Math.max(out.rpmOff, Math.abs(at - rpm));
    note(nm / stockTorque(e, rpm) - 1, rpm);
    if (i === 0) out.hp = hp / hpFrom(stockTorque(e, rpm), rpm) - 1;
    if (i === 1) out.nm = nm / stockTorque(e, rpm) - 1;
  });
  return out;
}

function idleAndLimiter(e: EnginePreset) {
  if (e.electric) return { idle: '–', cut: '–' };
  const r = rig(e); r.s.rpm = e.idle * 1.6; run(r, 8);
  let lo = 1e9, hi = 0; run(r, 4, s => { lo = Math.min(lo, s.rpm); hi = Math.max(hi, s.rpm); });
  check(lo > e.idle * 0.92 && hi < e.idle * 1.08, e, `idles at ${lo.toFixed(0)}–${hi.toFixed(0)} rpm, target ${e.idle}`);
  check(hi - lo < e.idle * 0.04, e, `idle hunts by ${(hi - lo).toFixed(0)} rpm`);
  r.s.throttle = 1; run(r, 6);
  let a = 1e9, b = 0, cuts = 0, was = r.s.limiter; run(r, 2, s => { a = Math.min(a, s.rpm); b = Math.max(b, s.rpm); if (s.limiter && !was) cuts++; was = s.limiter; });
  check(b >= e.redline && b < e.redline * 1.03 + 60, e, `limiter tops out at ${b.toFixed(0)}, redline ${e.redline}`);
  check(a > e.redline * 0.93 && cuts >= 4, e, `limiter bounce ${a.toFixed(0)}–${b.toFixed(0)} rpm, ${cuts} cuts in 2 s`);
  r.s.throttle = 0; run(r, 12);
  check(Math.abs(r.s.rpm / e.idle - 1) < 0.08, e, `does not return to idle after the limiter (${r.s.rpm.toFixed(0)} rpm)`);
  return { idle: `${lo.toFixed(0)}–${hi.toFixed(0)}`, cut: `${a.toFixed(0)}–${b.toFixed(0)}` };
}

/** Road → free → dyno and back at full noise: nothing from the last mode may linger. */
function resets(e: EnginePreset) {
  const n = fails.length, bad = (s: SimState, where: string) => { const f = finite(s); check(!f.length, e, `${where}: ${f.join(', ')} not finite`); };
  if (e.electric) { const r = rig(e); r.s.throttle = 1; run(r, 6); for (const mode of ['free', 'dyno', 'road'] as const) { r.t = { ...r.t, mode }; run(r, 0.3); bad(r.s, mode); } }
  else {
    const r = rig(e, { mode: 'road', autoShift: true }); r.s.throttle = 1; run(r, 8); bad(r.s, 'road pull');
    const gb = gearboxOf(e, r.t); if (gb) check(r.s.speedMs > 5, e, `road pull only reaches ${r.s.speedMs.toFixed(1)} m/s`);
    r.s.clutchT = 0.3; r.s.shiftT = 0.1;
    r.t = { ...r.t, mode: 'free' }; run(r, 0.1);
    check(r.s.speedMs === 0 && r.s.gear === 0 && r.s.shiftT === 0 && r.s.sprintT === -1 && !r.s.launch, e, `road → free keeps speed ${r.s.speedMs.toFixed(1)} m/s, gear ${r.s.gear}, shift ${r.s.shiftT.toFixed(2)}`);
    r.t = { ...r.t, mode: 'dyno', dynoRpm: e.peakNmRpm[0] }; run(r, 4); check(r.s.clutchT <= 0, e, 'clutch kick survives into the dyno');
    check(Math.abs(r.s.rpm / e.peakNmRpm[0] - 1) < 0.05, e, `dyno holds ${r.s.rpm.toFixed(0)}, set ${e.peakNmRpm[0]}`);
    for (let i = 0; i < 30; i++) { r.t = { ...r.t, mode: (['road', 'free', 'dyno'] as const)[i % 3] }; run(r, 0.06); bad(r.s, 'rapid switching'); }
    r.t = { ...r.t, mode: 'free' }; r.s.throttle = 0; run(r, 12); check(Math.abs(r.s.rpm / e.idle - 1) < 0.08, e, `stuck at ${r.s.rpm.toFixed(0)} rpm after mode switching`);
    // a gearbox with fewer gears than the one engaged
    if (gb) { const q = rig(e, { mode: 'road' }); q.s.throttle = 0.5; for (let g = 1; g <= gb.ratios.length; g++) { q.s.speedMs = Math.max(q.s.speedMs, 12 * g); shiftTo(q.s, e, g, q.t); } q.t = { ...q.t, box: 'custom', custom: { ...q.t.custom, ratios: [3, 2, 1] } }; run(q, 1); bad(q.s, 'fewer gears'); }
    // forced induction off at full boost
    if (e.stockInduction !== 'NA') { const q = rig(e, { mode: 'dyno', dynoRpm: e.peakNmRpm[1] }); q.s.throttle = 1; run(q, 4); q.ind = { kind: 'NA', boostBar: 0 }; run(q, 1); check(Math.abs(q.s.boostBar) < 0.02, e, `boost ${q.s.boostBar.toFixed(2)} bar with no compressor`); }
  }
  return fails.length === n ? 'ok' : 'FAIL';
}

/** Swept volume as printed on the maker's sheet: a preset must not drift from it. */
const SHEET: Record<string, number> = { ms500i: 79.2, b2104: 3.49, gcv160: 160, yz250: 249 };
for (const e of all) if (SHEET[e.id]) check(e.displacementCc === SHEET[e.id] && Math.abs((Math.PI / 4) * e.boreMm ** 2 * e.strokeMm / 1000 / SHEET[e.id] - 1) < 0.01, e, `displacement is not the documented ${SHEET[e.id]} cc`);

/** A turbofan has no cylinders to measure: certified speeds and thrust at every detent, and no NaN in any mode. */
function turbofan(e: EnginePreset) {
  const n = fails.length, j = e.jet!, r = rig(e), q = r.s.jet!, out: number[] = [];
  run(r, 4); const idle = `${r.s.rpm.toFixed(0)}`; check(Math.abs(r.s.rpm / e.idle - 1) < 0.02, e, `idles at ${idle} rpm`);
  for (const [lever, n1, kn] of [[0.88, j.mct[0], j.mctKn], [1, j.toga[0], j.thrustKn]]) {
    r.s.throttle = lever; run(r, 20);
    check(Math.abs(q.n1 - n1) < 0.5, e, `N1 ${q.n1.toFixed(1)} % at lever ${lever}, certified ${n1}`);
    // the certified MCT thrust is flat-rated for a hotter day than its N1 row, so it gets a wider margin
    out.push(q.thrustKn / kn - 1); check(Math.abs(q.thrustKn / kn - 1) < (lever === 1 ? 0.01 : 0.12), e, `thrust ${q.thrustKn.toFixed(0)} kN at lever ${lever}, certified ${kn}`);
    check(q.tgt < (lever === 1 ? j.tgt.toga : j.tgt.mct), e, `TGT ${q.tgt.toFixed(0)} °C over the limit`);
  }
  for (const mode of ['road', 'dyno', 'free'] as const) { r.t = { ...r.t, mode }; run(r, 0.3); check(!finite(r.s).length && !finite(q).length, e, `${mode}: ${finite(q)} not finite`); }
  return { engine: name(e), 'displ.': '–', fires: '–', 'coil gap': '–', 'valve gap': '–', 'live hp': pct(out[1]), 'live Nm': pct(out[0]), 'worst Nm': '–', idle, limiter: '–', modes: 'ok', result: fails.length === n ? 'PASS' : 'FAIL' };
}

console.log('Firing angles (cylinder@crank angle)\n');
const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
const rows = all.map(e => {
  if (e.jet) return turbofan(e);                  // 'live hp' = take-off thrust, 'live Nm' = max continuous thrust
  const n = fails.length, disp = geometry(e), fire = firing(e), spring = valves(e), p = parity(e), il = idleAndLimiter(e), rs = resets(e);
  check(Math.abs(p.hp) < 0.03, e, `live peak power off by ${pct(p.hp)}`);
  check(Math.abs(p.nm) < 0.03, e, `live peak torque off by ${pct(p.nm)}`);
  check(Math.abs(p.max) < 0.03, e, `live torque off the dyno curve by ${pct(p.max)} at ${p.at.toFixed(0)} rpm`);
  if (!e.electric) check(p.rpmOff < e.redline * 0.01, e, `dyno brake misses its set speed by ${p.rpmOff.toFixed(0)} rpm`);
  if (e.cam) check(p.clear > 0, e, 'false PISTON-VALVE INTERFERENCE on the stock cams');
  return { engine: name(e), 'displ.': disp, fires: fire, 'coil gap': spring, 'valve gap': e.cam ? `${p.clear.toFixed(1)} mm` : '–', 'live hp': pct(p.hp), 'live Nm': pct(p.nm), 'worst Nm': pct(p.max), idle: il.idle, limiter: il.cut, modes: rs, result: fails.length === n ? 'PASS' : 'FAIL' };
});
const cols = Object.keys(rows[0]) as (keyof (typeof rows)[number])[], w = cols.map(c => Math.max(c.length, ...rows.map(r => r[c].length)));
console.log(`\n| ${cols.map((c, i) => c.padEnd(w[i])).join(' | ')} |\n| ${w.map(x => '-'.repeat(x)).join(' | ')} |`);
for (const r of rows) console.log(`| ${cols.map((c, i) => r[c].padEnd(w[i])).join(' | ')} |`);
const unique = [...new Set(fails)];
if (unique.length) throw new Error(`${unique.length} problems:\n${unique.slice(0, 120).join('\n')}`);
console.log(`\nAll ${rows.length} presets pass.`);
