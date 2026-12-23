// Run: npm test — asserts the kinematics and dyno model against the preset specs.
import { ENGINES } from '../data/engines.ts';
import { buildCylinders, cyclePhase, pinSplits, pistonAlpha, pinDistance, DEG } from './kinematics.ts';
import { stockTorque, sweep } from './dyno.ts';
import { fuelCut, newSimState, shiftTo, stepPhysics, tick } from './physics.ts';
import { crankTarget, isCord, starterOf } from './starter.ts';
import { stations } from './turbofan.ts';
import { canPop, defaultTune, gearboxOf, wheelRpm } from './drivetrain.ts';
import { STOCK_LAB, accAt, camDirection, camSet, coilHeights, contactGap, events, headDims, idleLope, kinematics, liftAt, lobeOutline, minClearance, stockSet, velAt, type Pt } from './valvetrain.ts';
import { oilFeed, oilPressure, coldSoak, warnRpm } from './thermals.ts';
import { startEngine, stopEngine } from './cranking.ts';
import { pistonLoad } from './stress.ts';
import { fuelSystemOf } from './fuelEcu.ts';
import { faceStroke, firePhase, flankPoint, housingPoint, rotorPose, rotorShaft, sinceFire, trumpetExt } from './rotary.ts';

// combustion varies at random from cycle to cycle: a fixed seed keeps the limits below from failing one run in fifteen
let seed = 1; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
let fails = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fails++; console.error('FAIL', msg); } };

for (const e of ENGINES.flatMap(x => x.eras ?? [x])) {
  if (e.rotary) {
    // the rotor flank must clear the housing all the way round, and every apex must ride on the epitrochoid
    const g = e.rotary, wall: [number, number][] = [];
    for (let i = 0; i < 1440; i++) wall.push(housingPoint(g, (i / 1440) * Math.PI * 2));
    const wallR = (x: number, y: number) => { const a = Math.atan2(y, x); let best = wall[0], bd = 9; for (const w of wall) { const d = Math.abs(Math.atan2(w[1], w[0]) - a); if (d < bd) { bd = d; best = w; } } return Math.hypot(best[0], best[1]); };
    let minGap = 1e9;
    for (let th = 0; th < 1080; th += 6) {
      const pose = rotorPose(g, th);
      for (let i = 0; i < 3; i++) for (let j = 1; j < 10; j++) { const [x, y] = flankPoint(g, pose, i, j / 10); minGap = Math.min(minGap, wallR(x, y) - Math.hypot(x, y)); }
      for (const [x, y] of pose.apex) check(Math.abs(wallR(x, y) - Math.hypot(x, y)) < 1.5, `${e.id} apex off the housing at ${th}°`);
    }
    check(minGap > 0.5, `${e.id} rotor flank hits the housing (gap ${minGap.toFixed(2)} mm)`);
    // at its firing phase every rotor has a face at compression TDC, and the rotors fire in the published order
    for (let k = 0; k < e.cylinders; k++) {
      const pose = rotorPose(g, rotorShaft(g, firePhase(g, k), k));
      check([0, 1, 2].some(i => Math.abs(faceStroke(pose, i).phase - 180) < 1e-6) && sinceFire(g, firePhase(g, k), k) === 0, `${e.id} rotor ${k + 1} at TDC when it fires`);
    }
    check(e.firingOrder.every((r, i) => firePhase(g, r - 1) === (i * 360) / e.cylinders), `${e.id} rotor phases follow the firing order`);
    const vol = (3 * Math.sqrt(3) * g.eccMm * g.genRadiusMm * g.widthMm) / 1000; // one face's swept volume, cc (how Mazda rates it)
    check(Math.abs(vol - e.displacementCc / e.cylinders) / (e.displacementCc / e.cylinders) < 0.02, `${e.id} chamber displacement ${vol.toFixed(0)} cc`);
    continue;
  }
  if (e.electric) {
    const d = sweep(e, null);
    check(Math.abs(d.maxHp - e.peakHp) / e.peakHp < 0.03, `${e.id} peak hp ${d.maxHp.toFixed(0)} vs ${e.peakHp}`);
    check(Math.abs(d.maxNm - e.peakNm) / e.peakNm < 0.02, `${e.id} peak Nm`);
    continue;
  }
  if (e.jet) continue;
  const cyls = buildCylinders(e);
  const r = e.strokeMm / 2, L = e.rodMm;
  check(cyls.length === e.cylinders && e.bankOf.length === e.cylinders && e.rowOf.length === e.cylinders, `${e.id} cylinder arrays`);
  const bore2 = (e.boreMm / 20) ** 2 * Math.PI * (e.strokeMm / 10) * e.cylinders;
  check(Math.abs(bore2 - e.displacementCc) / e.displacementCc < 0.01, `${e.id} displacement ${bore2.toFixed(0)} vs ${e.displacementCc}`);
  for (let th = 0; th < 720; th += 7.3) for (const c of cyls) {
    // big end (crankpin) to small end (wrist pin) distance must always equal the rod length
    const a = (th + c.pinDeg) * DEG, b = c.bankDeg * DEG;
    const px = r * Math.sin(a), py = r * Math.cos(a);
    const s = pinDistance(pistonAlpha(th, c), r, L);
    const wx = s * Math.sin(b), wy = s * Math.cos(b);
    check(Math.abs(Math.hypot(wx - px, wy - py) - L) < 1e-6, `${e.id} rod length drift cyl ${c.number} @${th}`);
    // piston crank angle must equal 4-stroke phase mod 360 (TDC on compression ≡ TDC geometrically)
    const dd = ((cyclePhase(th, c) - pistonAlpha(th, c)) % 360 + 360) % 360;
    if (!e.twoStroke) check(Math.min(dd, 360 - dd) < 1e-6, `${e.id} phase/geometry mismatch`);
  }
  const d = sweep(e, null);
  check(Math.abs(d.maxHp - e.peakHp) / e.peakHp < 0.03, `${e.id} peak hp ${d.maxHp.toFixed(0)} vs ${e.peakHp}`);
  check(Math.abs(d.maxNm - e.peakNm) / e.peakNm < 0.02, `${e.id} peak Nm ${d.maxNm.toFixed(0)} vs ${e.peakNm}`);
}
// crankpins: engines whose opposed cylinders share a throw must come out that way from the firing order
for (const [id, want] of Object.entries({ m8114: 0, ej257: 180, '9a1': 180, vr38: 60, '4grfse': 60, ls3: 0, f136: 0, voodoo: 0, huracan: 0, s85: 0, hellcat: 0, dfv: 0, p912: 0 })) {
  const e = ENGINES.find(x => x.id === id)!, sp = pinSplits(e, buildCylinders(e));
  check(sp.length === e.cylinders / 2 && sp.every(d => Math.abs(d - want) < 1e-6), `${id} crankpin split ${sp} (want ${want}°)`);
}
check(trumpetExt(3000) === 1 && trumpetExt(9000) === 0, 'R26B trumpets retract with rpm');
// published curve points: Ferrari quotes 80% of peak torque at 3,500 rpm for the F140 GA
const f140 = ENGINES.find(e => e.id === 'f140ga')!;
check(Math.abs(stockTorque(f140, 3500) / f140.peakNm - 0.8) < 0.03, 'F140 GA: 80% torque at 3500 rpm');
// dyno curves must be smooth: torque never changes faster than 10% of peak per 100 rpm (a fast-spooling turbo reaches ~8%)
for (const e of ENGINES) {
  const c = sweep(e, null);
  for (let i = 1; i < c.nm.length; i++) check(Math.abs(c.nm[i] - c.nm[i - 1]) / (c.rpm[i] - c.rpm[i - 1]) * 100 < e.peakNm * 0.1, `${e.id}: torque curve jumps at ${c.rpm[i].toFixed(0)} rpm`);
}
// gearbox: a 2JZ launched in 1st at full throttle pulls away, shifting up drops the revs by the ratio step
{
  const e = ENGINES.find(x => x.id === '2jz')!, cyls = buildCylinders(e), ind = { kind: e.stockInduction, boostBar: e.stockBoostBar };
  const tune = { ...defaultTune(e), mode: 'road' as const };
  const s = newSimState(e); s.throttle = 1; shiftTo(s, e, 1);
  for (let t = 0; t < 2.2; t += 0.004) stepPhysics(s, e, ind, cyls, 0.004, tune);
  check(s.speedMs * 3.6 > 30 && s.rpm <= e.redline + 150, `2jz launch: ${(s.speedMs * 3.6).toFixed(0)} km/h at ${s.rpm.toFixed(0)} rpm`);
  const before = s.rpm; shiftTo(s, e, 2);
  for (let t = 0; t < 0.4; t += 0.004) stepPhysics(s, e, ind, cyls, 0.004, tune);
  const g = e.gearbox!.ratios;
  check(Math.abs(s.rpm / before - g[1] / g[0]) < 0.12, `2jz 1→2 rpm drop ${before.toFixed(0)}→${s.rpm.toFixed(0)}`);
  check(!shiftTo(s, e, 1) || s.speedMs < 20, '2jz over-rev downshift refused');
}
// exhaust pops: only a shift or a lift-off out of a real pull may light fuel
for (const id of ['2jz', 'ls3', 'k20c1', '4grfse']) {
  const e = ENGINES.find(x => x.id === id)!, cyls = buildCylinders(e), ind = { kind: e.stockInduction, boostBar: e.stockBoostBar }, tune = { ...defaultTune(e), mode: 'road' as const }, top = gearboxOf(e, tune)!.ratios.length;
  const go = (s: ReturnType<typeof newSimState>, pedal: number, secs: number) => { let pop = 0; s.pedal = pedal; for (let t = 0; t < secs; t += 1 / 60) { tick(s, e, ind, cyls, 1 / 60, tune); if (canPop(s, e)) pop++; } return pop; };
  const idle = newSimState(e); let armed = 0;
  for (let g = 1; g <= top; g++) { shiftTo(idle, e, g, tune); armed += go(idle, 0, 0.5); } shiftTo(idle, e, 0, tune); armed += go(idle, 0, 0.5);
  check(idle.shiftPop === 0 && armed === 0, `${id}: ${idle.shiftPop} pops from shifting at idle`);
  const low = newSimState(e); low.speedMs = 8; low.gear = top - 1; armed = go(low, 0.2, 1); shiftTo(low, e, top, tune); armed += go(low, 0, 1); check(low.shiftPop === 0 && armed === 0, `${id}: pops on a gentle low-rev shift`);
  const pull = newSimState(e); shiftTo(pull, e, 1, tune); pull.pedal = 1; for (let i = 0; i < 600 && pull.rpm < e.redline * 0.85; i++) tick(pull, e, ind, cyls, 1 / 60, tune);
  shiftTo(pull, e, 2, tune); check(pull.shiftPop === 1, `${id}: a full-throttle upshift lost its pop`);
  // rolling on with the foot off, still at high revs, the window has closed
  const roll = newSimState(e); roll.gear = 2; roll.rpm = e.redline * 0.8; roll.speedMs = roll.rpm / wheelRpm(gearboxOf(e, tune)!, 2, 1); go(roll, 0, 0.3); shiftTo(roll, e, 3, tune); check(roll.shiftPop === 0 && roll.popT === 0, `${id}: coasting upshift pops without a pull before it`);
  const lift = newSimState(e); lift.gear = 3; lift.rpm = e.redline * 0.8; lift.speedMs = lift.rpm / wheelRpm(gearboxOf(e, tune)!, 3, 1); go(lift, 1, 0.4); check(go(lift, 0, 0.5) > 0, `${id}: lift-off out of a pull may crackle`); go(lift, 0, 2); check(!canPop(lift, e), `${id}: the overrun window never closes`);
}
// drivetrain / ECU / dyno brake
const run = (id: string, patch: Record<string, unknown>, secs: number, setup?: (s: ReturnType<typeof newSimState>) => void) => {
  const e = ENGINES.find(x => x.id === id)!, cyls = buildCylinders(e), ind = { kind: e.stockInduction, boostBar: e.stockBoostBar };
  const tune = { ...defaultTune(e), ...patch }, s = newSimState(e);
  s.throttle = 1; setup?.(s);
  for (let t = 0; t < secs; t += 0.004) stepPhysics(s, e, ind, cyls, 0.004, tune);
  return s;
};
{
  const s = run('k20c1', { mode: 'road', autoShift: true }, 12);
  check(s.t100 > 4.5 && s.t100 < 7.5, `K20C1 0–100 km/h ${s.t100.toFixed(2)} s`);
  const d = run('2jz', { mode: 'dyno', dynoRpm: 4000 }, 4);
  check(Math.abs(d.rpm - 4000) < 250 && d.torqueNm > 300, `dyno brake holds 4000 rpm (${d.rpm.toFixed(0)} rpm, ${d.torqueNm.toFixed(0)} Nm)`);
  const safe = run('2jz', {}, 3), bad = run('2jz', { fuel: 'regular', timing: 10, lambda: 1.05 }, 3);
  check(safe.knock === 0 && bad.knock > 0, `knock: stock ${safe.knock.toFixed(2)}, lean+advanced on regular ${bad.knock.toFixed(2)}`);
  const e85 = run('2jz', { fuel: 'e85' }, 3);
  check(e85.duty > safe.duty * 1.3, `E85 injector duty ${e85.duty.toFixed(0)}% vs ${safe.duty.toFixed(0)}%`);
  // EVs: sprint times, the 2-speed axle, and a wound rotor that coasts with its field off
  const i4 = run('i4m50', {}, 8), tay = run('taycan', {}, 12), day = run('taycan', { launchOn: false }, 12), tes = run('tesla3d7', {}, 12);
  check(i4.t100 > 3.4 && i4.t100 < 4.4, `i4 M50 0–100 ${i4.t100.toFixed(2)} s (BMW: 3.9)`);
  check(tay.t100 > 2.1 && tay.t100 < 2.9 && day.t100 > tay.t100, `Taycan 0–100 ${tay.t100.toFixed(2)} s (Porsche: 2.4), without Launch Control ${day.t100.toFixed(2)}`);
  check(tay.gear === 2 && tay.evLock === 1, 'Taycan has shifted to 2nd'); check(tes.t100 > 5 && tes.t100 < 7.5, `Tesla 0–100 ${tes.t100.toFixed(2)} s`);
  const tg = ENGINES.find(x => x.id === 'taycan')!.electric!.gears!; check(Math.abs(tg[0] - 2 * tg[1]) < 1e-9, 'Taycan 1st = 2 × 2nd, as the planetary set draws it');
  check(i4.exc > 0.9, 'i4 rotor excited under throttle');
  const e4 = ENGINES.find(x => x.id === 'i4m50')!, roll = (id: string) => { const e = ENGINES.find(x => x.id === id)!, s = newSimState(e); s.speedMs = 25; for (let q = 0; q < 1; q += 0.004) stepPhysics(s, e, { kind: 'NA', boostBar: 0 }, [], 0.004); return s; };
  const c4 = roll('i4m50'), c3 = roll('tesla3d7');
  check(c4.exc < 0.01 && c4.torqueNm === 0 && c3.torqueNm < 0 && c4.speedMs > c3.speedMs, `lift-off: i4 coasts (${c4.speedMs.toFixed(1)} m/s), Tesla regenerates (${c3.speedMs.toFixed(1)} m/s)`);
  const b4 = newSimState(e4); b4.speedMs = 25; b4.brake = true; for (let q = 0; q < 0.5; q += 0.004) stepPhysics(b4, e4, { kind: 'NA', boostBar: 0 }, [], 0.004);
  check(b4.torqueNm < 0 && b4.exc > 0.5, 'i4 regenerates on the brake with its field on');
  const dsl = run('cummins67', {}, 3);
  check(dsl.knock === 0 && dsl.lambda > 1, `diesel λ ${dsl.lambda.toFixed(2)}`);
  const ts = ENGINES.find(x => x.id === 'yz250')!, c = buildCylinders(ts)[0];
  check(cyclePhase(0, c) === 0 && cyclePhase(360, c) === 0 && cyclePhase(180, c) === 360, 'two-stroke fires every 360°');
}
// starting, stopping and warming up
{
  const D = 0.004, rig = (id: string, patch = {}) => {
    const e = ENGINES.find(x => x.id === id)!, cyls = buildCylinders(e), s = newSimState(e), t = { ...defaultTune(e), ...patch }, ind = { kind: e.stockInduction, boostBar: e.stockBoostBar };
    return { e, s, t, cyls, go: (secs: number, each?: (t: number) => void) => { for (let i = 1; i <= secs / D; i++) { stepPhysics(s, e, ind, cyls, D, t); check(Number.isFinite(s.rpm + s.theta + s.oilC + s.oilBar + s.mapBar + s.burn) && s.rpm >= 0 && s.theta >= 0 && s.theta < 720, `${id}: state stays finite and in range`); each?.(i * D); } } };
  };
  for (const e0 of ENGINES) {
    if (e0.electric || e0.jet) continue;
    const { e, s, t, go } = rig(e0.id), id = e.id;
    go(2); const hot = s.oilBar;
    // Stop: fuel goes at once, the crank ends at rest, and it does not start again by itself
    stopEngine(s); go(D); check(s.fuelGs === 0 && s.torqueNm === 0, `${id}: Stop cuts the fuel at once`);
    let turns = 0, dir = 1; go(6, () => { const d = Math.sign(s.w); if (d && d !== dir) { turns++; dir = d; } }); check(s.rpm === 0 && !s.running, `${id}: comes to rest (${s.rpm.toFixed(0)} rpm)`);
    if (['gcv160', 'yz250', 'm8114', 'cummins67'].includes(id)) check(turns >= 1, `${id}: rocks back off the last compression`);
    if (['f140ga', 'w16', 'r26b', 'p912'].includes(id)) check(turns === 0, `${id}: coasts down without bouncing`);
    // cold start: the starter slows into every compression, then it catches, flares and settles on a fast idle
    coldSoak(s); startEngine(s, e); let lo = 1e9, hi = 0, sum = 0, n = 0;
    while (s.starter && n < 999) go(D, () => { n++; if (s.starter && s.crankT < 0.8) { lo = Math.min(lo, s.rpm); hi = Math.max(hi, s.rpm); sum += s.rpm; } });
    // each starter turns its engine at its own speed: a diesel labours at 165, a starter box spins a nitro engine at 3,200; cords are checked on their own
    const mean = sum / (0.8 / D), want = crankTarget(e), cord = isCord(starterOf(e, t)); check(s.running && (cord || Math.abs(mean / want - 1) < 0.12), `${id}: cranks at ${mean.toFixed(0)} rpm, meant ${want}`);
    check(cord || hi - lo > (e.cylinders <= 4 && !e.rotary ? 80 : 2), `${id}: cranking speed ripples by ${(hi - lo).toFixed(0)} rpm`);
    let flare = 0; go(4, () => { flare = Math.max(flare, s.rpm); });
    const fast = s.rpm; check(flare > e.idle && fast > e.idle * 1.05 && flare > fast * 0.9, `${id}: flares to ${flare.toFixed(0)}, fast idle ${fast.toFixed(0)}`);
    if (fuelSystemOf(e) !== 'carb' && !e.diesel && e.idle <= 1000) check(fast > 1150 && fast < 1650, `${id}: EFI fast idle ${fast.toFixed(0)} rpm`);
    if (oilFeed(e) === 'pump') check(s.oilBar > 2 * hot && hot > 0.8, `${id}: oil pressure ${s.oilBar.toFixed(1)} bar cold, ${hot.toFixed(1)} hot`);
    check(s.vapor > 0.9 && warnRpm(e, s.oilC) < e.redline * 0.7, `${id}: cold exhaust steams, tach holds the revs down`);
    s.warming = true; go(9); check(Math.abs(s.rpm / e.idle - 1) < 0.05 && s.vapor < 0.02 && warnRpm(e, s.oilC) === e.redline && !s.warming, `${id}: warm: idle ${s.rpm.toFixed(0)}, vapour ${s.vapor.toFixed(2)}, oil ${s.oilC.toFixed(0)} °C`);
    // the pedal works at any moment
    coldSoak(s); stopEngine(s); s.restart = true; go(8); check(s.running, `${id}: Cold start stops, cranks and fires by itself`);
    s.throttle = 1; go(6); check(s.rpm > e.redline * 0.9, `${id}: a cold engine still revs (${s.rpm.toFixed(0)} rpm)`);
    check(oilPressure(e, e.redline, 95) >= oilPressure(e, e.idle, 95) && oilPressure(e, e.redline, 20) < 7, `${id}: oil pressure climbs with rpm up to the relief valve`);
  }
  for (const id of ['i4m50', 'taycan', 'tesla3d7']) {
    const { s, go } = rig(id); s.speedMs = 20; go(0.1); stopEngine(s); let last = 1e9; go(15, () => { check(s.rpm <= last + 1e-6, `${id}: glides down`); last = s.rpm; });
    check(s.rpm === 0 && s.w === 0 && s.vapor === 0, `${id}: ends at 0 rpm, no bounce, no vapour`);
  }
  // a longer cam: less vacuum, a hunting idle; wide open there is no vacuum, on boost the gauge goes positive
  const idle = (id: string, cam: typeof STOCK_LAB) => { const r = rig(id, { cam }); let lo = 1e9, hi = 0, map = 0; r.go(4); r.go(5, () => { lo = Math.min(lo, r.s.rpm); hi = Math.max(hi, r.s.rpm); map += r.s.mapBar * D / 5; }); return { hunt: (hi - lo) / r.e.idle, map }; };
  const race = { ...STOCK_LAB, inDur: 30, exDur: 30 }, a = idle('k20c1', STOCK_LAB), b = idle('k20c1', race);
  check(a.map < -0.6 && b.map > -0.42 && b.map < -0.25, `K20C1 idle vacuum ${a.map.toFixed(2)} bar stock, ${b.map.toFixed(2)} with a race cam`);
  check(a.hunt < 0.02 && b.hunt > 0.06 && b.hunt < 0.35, `K20C1 idle hunts by ${(a.hunt * 100).toFixed(0)} % stock, ${(b.hunt * 100).toFixed(0)} % with a race cam`);
  const wot = (id: string) => { const r = rig(id, { mode: 'dyno', dynoRpm: ENGINES.find(x => x.id === id)!.peakNmRpm[1] }); r.s.throttle = 1; r.go(4); return r.s.mapBar; };
  check(Math.abs(wot('s85')) < 0.02 && Math.abs(wot('2jz') - ENGINES.find(x => x.id === '2jz')!.stockBoostBar) < 0.1, 'MAP: 0 wide open without boost, the boost target with it');
}
// revving: every engine takes its own time from idle to the redline, the same at any frame rate, and falls back by itself
{
  const rev = (id: string, hz: number, patch = {}) => {
    const e = ENGINES.find(x => x.id === id)!, s = newSimState(e), c = buildCylinders(e), t = { ...defaultTune(e), ...patch }, ind = { kind: e.stockInduction, boostBar: e.stockBoostBar }, go = (n: number) => { for (let i = 0; i < n * hz; i++) tick(s, e, ind, c, 1 / hz, t); };
    go(1); s.pedal = 1; for (let i = 0; i < 15 * hz && !s.freeRev; i++) tick(s, e, ind, c, 1 / hz, t);
    const up = s.freeRev; s.pedal = 0; let down = 0; while (s.rpm > e.idle * 1.4 && down < 20) { tick(s, e, ind, c, 1 / hz, t); down += 1 / hz; }
    return { up, down };
  };
  const want: Record<string, [number, number]> = {
    b2104: [0.25, 0.45], ms500i: [0.25, 0.35], dfv: [0.5, 0.8], r26b: [0.5, 0.8], f140ga: [0.5, 0.8], s85: [0.5, 0.8], r1cp4: [0.35, 0.6], k20c1: [0.9, 1.3], s58: [0.9, 1.3], '9a1': [0.9, 1.3],
    ls3: [1, 1.5], hellcat: [1.2, 1.7], cummins67: [1.5, 2.4], gcv160: [0.8, 1.3], trentxwb: [5, 8],
  };
  const got: Record<string, { up: number; down: number }> = {};
  for (const [id, [lo, hi]] of Object.entries(want)) {
    const a = got[id] = rev(id, 60), b = rev(id, 144);
    check(a.up >= lo && a.up <= hi, `${id}: idle to redline in ${a.up.toFixed(2)} s, wanted ${lo}–${hi}`);
    check(Math.abs(a.up - b.up) < 0.02 && Math.abs(a.down - b.down) < 0.06, `${id}: 60 Hz ${a.up.toFixed(3)} / ${a.down.toFixed(2)} s, 144 Hz ${b.up.toFixed(3)} / ${b.down.toFixed(2)} s`);
  }
  check(got.cummins67.down > 3 * got.dfv.down && got.ms500i.down < 0.6, `rev-down: Cummins ${got.cummins67.down.toFixed(1)} s, DFV ${got.dfv.down.toFixed(1)} s, chainsaw ${got.ms500i.down.toFixed(2)} s`);
  check(rev('ls3', 60, { flywheel: 0.5 }).up < got.ls3.up * 0.75 && rev('ls3', 60, { flywheel: 1.8 }).up > got.ls3.up * 1.4, 'a lighter flywheel revs faster, a heavy one slower');
  // the limiter chatters: the spark comes back at a different speed every time; the fuel is off on the overrun
  const e = ENGINES.find(x => x.id === 'k20c1')!, s = newSimState(e), ind = { kind: e.stockInduction, boostBar: e.stockBoostBar }, c = buildCylinders(e), cuts = new Set<number>(); s.pedal = 1;
  for (let i = 0; i < 60 * 4; i++) { tick(s, e, ind, c, 1 / 60); if (s.cutAt) cuts.add(s.cutAt); }
  check(cuts.size > 8 && [...cuts].every(r => r < fuelCut(e) && r > fuelCut(e) * 0.97), `limiter lets go at ${cuts.size} different speeds`);
  s.pedal = 0; for (let i = 0; i < 40; i++) tick(s, e, ind, c, 1 / 60); check(s.overrun && s.fuelGs === 0 && s.torqueNm === 0 && s.mapBar < -0.6, 'no fuel on the overrun');
}
// starters: a cord fails once on a cold engine and catches on the second pull, the pinion is out of mesh once the engine runs
for (const id of ['gcv160', 'ms500i', 'b2104', 'k20c1', 'cummins67']) for (const kind of ENGINES.find(x => x.id === id)!.starters ?? [undefined]) {
  const e = ENGINES.find(x => x.id === id)!, s = newSimState(e), c = buildCylinders(e), t = { ...defaultTune(e), ...(kind && { starter: kind }) }, ind = { kind: e.stockInduction, boostBar: 0 }; let top = 0, pin = 0, pulls = 0;
  const go = (secs: number) => { for (let i = 0; i < secs * 60; i++) { tick(s, e, ind, c, 1 / 60, t); if (!s.running) top = Math.max(top, s.rpm); pin = Math.max(pin, s.pinion, s.cord); } };
  for (const cold of [false, true]) {
    stopEngine(s); go(6); if (cold) coldSoak(s); top = pin = 0; const n = s.startEvt; startEngine(s, e, t); go(4); pulls = s.startEvt - n;
    check(s.running && pin > 0.8 && s.pinion === 0 && s.cord === 0, `${id} ${kind ?? ''}: starts (${s.running}), hardware travels ${pin} and returns`);
    if (isCord(starterOf(e, t))) check(pulls === (cold ? 2 : 1) && top > 150, `${id}: ${pulls} pulls ${cold ? 'cold' : 'warm'}, spun to ${top.toFixed(0)} rpm`);
  }
  if (id === 'b2104' && kind === 'bump-box') check(top > 2500 && top < 4000, `starter box spins it to ${top.toFixed(0)} rpm`);
}
// turbofan: start sequence, limits, spool order, shaft directions, pressures along the core
for (const e of ENGINES.find(x => x.jet)!.eras!) {
  const j = e.jet!, s = newSimState(e), q = s.jet!, t = defaultTune(e), go = (secs: number, each?: () => void) => { for (let i = 0; i < secs * 60; i++) { tick(s, e, { kind: 'NA', boostBar: 0 }, [], 1 / 60, t); check(Object.values(q).every(v => typeof v !== 'number' || Number.isFinite(v)) && Number.isFinite(s.rpm), `${e.eraLabel} stays finite`); each?.(); } }, name = `Trent ${e.eraLabel}`;
  stopEngine(s); go(60); check(q.n3 === 0 && q.ff < 0.01 && q.thrustKn < 0.5, `${name} runs down (N3 ${q.n3.toFixed(1)} %)`);
  startEngine(s, e, t); let light = 0, shut = 0, n1At30 = -1, idle = 0, time = 0;
  go(40, () => { time += 1 / 60; if (!light && q.ff > 0.01 && q.ign) light = q.n3; if (n1At30 < 0 && q.n3 >= 30) n1At30 = q.n1; if (light && !shut && !q.sav) shut = q.n3; if (!idle && q.avail) idle = time; });
  check(Math.abs(light - 25) < 1 && Math.abs(shut - 50) < 1 && n1At30 < 2, `${name}: light-off at N3 ${light.toFixed(1)} %, valve shut at ${shut.toFixed(1)} %, N1 ${n1At30.toFixed(1)} % when N3 passes 30`);
  check(q.peakTgt > 550 && q.peakTgt < j.tgt.start && s.running && q.avail && idle < 25, `${name}: start peaks at ${q.peakTgt.toFixed(0)} °C, idle after ${idle.toFixed(0)} s`);
  check(Math.abs(q.n1 - j.idle[0]) < 1.5 && Math.abs(q.n3 - j.idle[2]) < 1.5, `${name}: idles at N1 ${q.n1.toFixed(1)}, N3 ${q.n3.toFixed(1)}`);
  const span = (k: 0 | 1 | 2) => ([q.n1, q.n2, q.n3][k] - j.idle[k]) / (j.toga[k] - j.idle[k]); s.pedal = 1; go(1.5);
  check(span(2) > span(1) && span(1) > span(0), `${name}: N3 leads, N1 lags (${[0, 1, 2].map(k => (span(k as 0) * 100).toFixed(0)).join('/')} %)`);
  let hot = 0; go(15, () => { hot = Math.max(hot, q.tgt); });
  check([q.n1, q.n2, q.n3].every((n, k) => Math.abs(n - j.toga[k]) < 0.6) && Math.abs(q.thrustKn / j.thrustKn - 1) < 0.02 && hot < j.tgt.toga, `${name}: TOGA ${q.n1.toFixed(1)}/${q.n2.toFixed(1)}/${q.n3.toFixed(1)} %, ${q.thrustKn.toFixed(0)} kN, TGT ${hot.toFixed(0)} °C`);
  const st = stations(e, q), p = (id: string) => st.find(x => x.id === id)!; check(Math.abs(p('P3').bar / p('P0').bar / j.opr - 1) < 0.03, `${name}: overall pressure ratio ${(p('P3').bar / p('P0').bar).toFixed(1)}`);
  check(p('P4').c > p('P44').c && p('P44').c > p('P45').c && p('P45').c > p('P5').c && p('P4').bar > p('P44').bar && p('P44').bar > p('P45').bar && p('P5').bar >= 1, `${name}: the turbines take heat and pressure out in turn: ${st.map(x => `${x.id} ${x.c.toFixed(0)}° ${x.bar.toFixed(1)}`).join(', ')}`);
}
// forces on the piston: pressure squeezes the rod at firing, inertia stretches it at exhaust TDC and grows with rpm²
for (const id of ['k20c1', 'ls3', 'gcv160', 'cummins67', 'yz250']) {
  const e = ENGINES.find(x => x.id === id)!, c = buildCylinders(e)[0], at = (rpm: number, phi: number, nm: number, map: number) => pistonLoad({ ...newSimState(e), rpm, torqueNm: nm, mapBar: map, theta: (c.firingDeg + phi) % 720 }, e, c);
  let peak = 0, mean = 0; const vd = e.displacementCc / e.cylinders, vol = (p: number) => (Math.PI / 4) * e.boreMm ** 2 * (e.strokeMm / 2 + e.rodMm - pinDistance(p, e.strokeMm / 2, e.rodMm)) / 1000, rpm = e.peakNmRpm[0];
  for (let p = 0; p < 720; p++) { const f = at(rpm, p, e.peakNm, e.stockBoostBar); peak = Math.max(peak, f.bar); mean += f.bar * (vol(p + 1) - vol(p)) / vd; }
  check(peak > 25 && peak < (e.diesel ? 260 : 190), `${id}: peak cylinder pressure ${peak.toFixed(0)} bar`);
  const bmep = (e.peakNm * 4 * Math.PI) / (e.displacementCc / 10); if (!e.twoStroke) check(Math.abs(mean / (bmep + 1.2) - 1) < 0.2, `${id}: the pressure trace does the work of the torque (${mean.toFixed(1)} bar mean, ${(bmep + 1.2).toFixed(1)} expected)`);
  const f1 = at(3000, 360, 0, 0), f2 = at(6000, 360, 0, 0); check(Math.abs(f2.inertia / f1.inertia - 4) < 1e-9 && Math.abs(f1.inertia - f1.pull) < 1e-6 * f1.pull && at(3000, 180, 0, 0).inertia < 0, `${id}: inertia pulls at TDC, pushes at BDC, ∝ rpm²`);
}
// valvetrain: lobe and follower touch all the way round, motion is smooth, springs never bind, at stock and at every slider's end stop
{
  const labs = [STOCK_LAB, { inPhase: 0, exPhase: 0, inDur: 30, exDur: 30, lift: 1.25 }, { inPhase: 0, exPhase: 0, inDur: -30, exDur: -30, lift: 0.7 }];
  for (const e of ENGINES) {
    if (!e.cam) continue;
    check(!!e.valvetrainType && !!e.timingDrive, `${e.id} valvetrain type`);
    for (const lab of labs) {
      const set = camSet(e, lab), d = headDims(e);
      for (const side of ['in', 'ex'] as const) for (const L of side === 'ex' && set.exHi ? [set.ex, set.exHi] : [set[side]]) {
        const views: ({ cam: Pt; x: number } | undefined)[] = e.valvetrain === 'OHV' ? [{ cam: [0.98 * e.boreMm, e.strokeMm / 2 + 0.62 * e.rodMm], x: 0.265 * e.boreMm }, { cam: [0.87 * e.boreMm, e.strokeMm / 2 + 0.35 * e.rodMm], x: 0 }] : [undefined];
        for (const v of views) {
          const k = kinematics(e, side, v), dir = camDirection(e), pts = lobeOutline(k, L, dir);
          for (let phi = 0; phi < 720; phi += 3) { const gap = contactGap(k, L, pts, dir, phi); check(Math.abs(gap) < 0.02, `${e.id} ${side} lobe contact ${gap.toFixed(3)} mm @${phi}`); }
        }
        let top = 0;
        for (let p = 0; p < 720; p += 0.5) {
          top = Math.max(top, liftAt(L, p));
          check(Math.abs(velAt(L, p + 0.5) - velAt(L, p)) < 0.02 && Math.abs(accAt(L, p + 0.02) - accAt(L, p)) < 2e-4, `${e.id} ${side} lift is not smooth @${p}`);
        }
        check(Math.abs(top - L.peak) < 0.02, `${e.id} ${side} peak lift ${top.toFixed(2)} vs ${L.peak.toFixed(2)}`);
        const y = coilHeights(d.Lv - 0.082 * d.B - (e.valvetrain === 'OHV' && e.valvesPerCyl === 4 ? 0.08 * d.B : 0) - d.springSeat - L.peak, d.wire * 2, 96);
        for (let i = 0; i + 16 < y.length; i++) check(y[i + 16] - y[i] >= d.wire * 2 - 1e-6, `${e.id} ${side} coil bind at ${L.peak.toFixed(1)} mm lift`);
      }
    }
    const st = stockSet(e), c = e.cam;
    for (const f of [0, 1]) {
      check(minClearance(e, 'in', st.in, f * (c.vvtIn ?? 0)).mm > 0.9 && minClearance(e, 'ex', st.exHi ?? st.ex, -f * (c.vvtEx ?? 0)).mm > 0.9, `${e.id} factory cams clear the piston`);
    }
    const factory = sweep(e, null);
    check(Math.abs(sweep(e, { kind: e.stockInduction, boostBar: e.stockBoostBar }, 120, STOCK_LAB).maxHp - factory.maxHp) < 0.5, `${e.id} neutral sliders leave the dyno alone`);
  }
  const stockInd = (e: (typeof ENGINES)[number]) => ({ kind: e.stockInduction, boostBar: e.stockBoostBar });
  const at = (id: string) => ENGINES.find(x => x.id === id)!;
  const k20 = at('k20c1'), set = stockSet(k20);
  for (let p = 0; p < 720; p++) check(liftAt(set.exHi!, p) >= liftAt(set.ex, p) - 1e-9, `K20C1 high lobe under the low one @${p}`);
  const lo = run('k20c1', { mode: 'dyno', dynoRpm: 2500 }, 5), hi = run('k20c1', { mode: 'dyno', dynoRpm: 6000 }, 5);
  check(lo.pins.every(x => x === 0) && hi.vtec && hi.pins.length === 4 && hi.pins.every(x => x === 1), `K20C1 VTEC pins ${lo.pins} / ${hi.pins}`);
  check(lo.cams!.in === hi.cams!.in, 'K20C1 intake lobe must not change on VTEC');
  check(Math.abs(lo.vvtIn - hi.vvtIn) > 2 && Math.abs(lo.vvtEx - hi.vvtEx) > 2, `K20C1 dual VTC moves both cams: in ${lo.vvtIn.toFixed(0)}/${hi.vvtIn.toFixed(0)}, ex ${lo.vvtEx.toFixed(0)}/${hi.vvtEx.toFixed(0)}`);
  // hot cams move the torque peak up the range and make the idle lumpier; too much advance puts the valve into the piston
  const ls = at('ls3'), hot = { ...STOCK_LAB, inDur: 25, exDur: 25, lift: 1.15 }, a = sweep(ls, null), b = sweep(ls, stockInd(ls), 120, hot);
  const nmAt = (d: typeof a, r: number) => d.nm[d.rpm.findIndex(x => x >= r)];
  check(nmAt(b, 1800) < nmAt(a, 1800) && nmAt(b, 6300) > nmAt(a, 6300), 'LS3 hot cam trades low-end torque for top end');
  check(idleLope(ls, hot) > idleLope(ls, STOCK_LAB) + 0.1, 'LS3 hot cam lopes');
  const wild = camSet(k20, { ...STOCK_LAB, inDur: 30, lift: 1.25 });
  check(minClearance(k20, 'in', wild.in, (k20.cam!.vvtIn ?? 0) + 25).mm < 0, 'K20C1 extreme intake cam hits the piston');
  check(events(wild.in, 25).open < events(set.in, 0).open, 'advance opens the valve earlier');
}
if (fails) throw new Error(`${fails} selfcheck failures`);
console.log(`selfcheck OK (${ENGINES.length} engines)`);
