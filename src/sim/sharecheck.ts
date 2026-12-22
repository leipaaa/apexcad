// Run: node --experimental-strip-types src/sim/sharecheck.ts — build links round-trip, hostile ones are refused, compare figures are sane.
import type { Tune } from '../types/engine.ts';
import { ENGINES } from '../data/engines.ts';
import { compareFigures } from './compare.ts';
import { PROFILES, defaultTune } from './drivetrain.ts';
import { fuelsFor } from './fuelEcu.ts';
import { decodeBuild, encodeBuild, pack, type Build } from './shareBuild.ts';

let fails = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fails++; console.error('FAIL', msg); } };
const ALL = ENGINES.flatMap(e => e.eras ?? [e]);

const same = (b: Build, what: string) => {
  const hash = encodeBuild(b), d = decodeBuild(hash);
  check(!!d && d.engine === b.engine && JSON.stringify([d.induction, d.tune]) === JSON.stringify([b.induction, b.tune]), `${what} round trip: ${hash}`);
  check(!!d && encodeBuild(d) === hash, `${what} encodes the same again`);
  check(/^#[a-zA-Z0-9-]{1,128}$/.test(hash), `${what} link is a plain name of up to 128 characters, all that claude.ai passes on: ${hash.length - 1} ${hash}`);
};
for (const e of ALL) {
  const stock: Build = { engine: e, induction: { kind: e.stockInduction, boostBar: e.stockBoostBar }, tune: defaultTune(e) }, what = `${e.id} ${e.eraLabel ?? ''}`;
  same(stock, what);
  if (e.electric) { same({ ...stock, tune: { ...stock.tune, evSound: 2 } }, `${what} EV sound`); continue; }
  if (e.jet) { check(decodeBuild(encodeBuild({ ...stock, induction: { kind: 'turbo', boostBar: 1 } })) === null, `${what}: no turbo on a jet`); continue; }
  const tune: Tune = {
    ...stock.tune, fuel: fuelsFor(e).at(-2) ?? 'diesel', lambda: 0.93, timing: -7, cam: e.cam ? { inPhase: 12, exPhase: -9, inDur: 20, exDur: -30, lift: 1.13 } : stock.tune.cam,
    exhaustMode: 2, uel: false, flutter: true,
  };
  same({ engine: e, induction: { kind: 'twin-screw-sc', boostBar: 1.35 }, tune: { ...tune, box: 'superbike' } }, `${what} modified`);
  const custom = stock.tune.custom;
  same({ ...stock, tune: { ...tune, box: 'custom', custom: { ...custom, final: 5.123, ratios: custom.ratios.map(r => +(r * 0.9).toFixed(3)) } } }, `${what} custom ratios`);
  // the longest link the controls can produce
  same({ engine: e, induction: { kind: 'centrifugal-sc', boostBar: 1.35 }, tune: { ...tune, fuel: fuelsFor(e)[1] ?? 'diesel', timing: -12, cam: e.cam ? { inPhase: -25, exPhase: -25, inDur: -30, exDur: -30, lift: 1.13 } : tune.cam,
    box: 'custom', custom: { ...custom, final: 14.999, ratios: custom.ratios.map((_, i) => +(14.999 - i).toFixed(3)) } } }, `${what} longest`);
  same({ ...stock, tune: { ...tune, box: 'custom', custom: { ...PROFILES.gt, label: 'Custom', ratios: [...PROFILES.gt.ratios] } } }, `${what} custom from GT`);
}

const f = '1~k20c1~0~turbo~1.6~premium~0.8~0~0,0,0,0,1~0000~factory'.split('~');
const link = (patch: Record<number, string> = {}, extra: string[] = []) => pack([...f.map((v, i) => patch[i] ?? v), ...extra].join('~'));
check(!!decodeBuild(link()), 'reference link decodes');
const custom = (base: string, gears: string) => link({ 10: 'custom' }, [base, gears]), good = '2mg2bc1jk15o0rs0m80go';   // base 2 = GT; 3.4, then 3 2 1.5 1 0.8 0.6
check(decodeBuild(custom('2', good))?.tune.custom.ratios.join() === '3,2,1.5,1,0.8,0.6', 'reference custom link decodes');
const hostile: string[] = [
  '', '#', '#build-', '#build-1', '#other-1', link().slice(1), '#build-%', '#build-%E0%A4%A', '#build-{"__proto__":{"x":1}}', link() + '-', link() + '-extra', link() + '~', link() + 'x'.repeat(500),
  ...['', '0', '2', '1.0'].map(v => link({ 0: v })),
  ...['', 'nope', '__proto__', 'constructor', 'K20C1'].map(v => link({ 1: v })),
  ...['', '1', '-1', '9', '0.5', 'length', '__proto__'].map(v => link({ 2: v })),
  ...['', 'nitrous', '__proto__', 'toString'].map(v => link({ 3: v })),
  ...[4, 6, 7].flatMap(i => ['', 'NaN', 'Infinity', '-Infinity', '1e3', '0x10', ' 1', '1,2', '--1', '9'.repeat(40), '<script>'].map(v => link({ [i]: v }))),
  ...['', 'diesel', '__proto__', 'nitro', 'nitro25'].map(v => link({ 5: v })),
  ...['', '0,0,0,0', '0,0,0,0,1,1', '0,0,0,0,', 'a,0,0,0,1', '0,0,NaN,0,1'].map(v => link({ 8: v })),
  ...['', '000', '00000', '3000', '0200', '0020', '0003', 'abcd', '-000'].map(v => link({ 9: v })),
  ...['', 'ev', '__proto__', 'constructor', 'custom'].map(v => link({ 10: v })),
  ...['', '5', '-1', 'gt', '__proto__'].map(v => custom(v, good)), ...['', good.slice(3), good + '0rs', good.slice(1), good.slice(1) + '-', good.slice(1) + '.', good.slice(1) + 'Z', '0'.repeat(180)].map(v => custom('2', v)),
  ...['1~tesla3d7~0~turbo~1~premium~0.88~0~0,0,0,0,1~0000~ev', '1~tesla3d7~0~NA~0~premium~0.88~0~0,0,0,0,1~0000~gt', '1~cummins67~0~turbo~2.3~premium~1~0~0,0,0,0,1~0000~factory'].map(pack),
];
for (const h of hostile) check(decodeBuild(h) === null, `should refuse ${h.slice(0, 90)}`);
check(({} as Record<string, unknown>).x === undefined, 'object prototype untouched');
const wild = decodeBuild(link({ 4: '999', 6: '-5', 7: '500', 8: '-99,99,99,-99,50' }));
check(!!wild && wild.induction.boostBar === 2.5 && wild.tune.lambda === 0.72 && wild.tune.timing === 12 && JSON.stringify(wild.tune.cam) === '{"inPhase":-25,"exPhase":25,"inDur":30,"exDur":-30,"lift":1.25}', 'out-of-range numbers are clamped');
const wildBox = decodeBuild(custom('2', '000zzz0000rs0rs0rs0rs'))?.tune.custom;
check(!!wildBox && wildBox.final === 0.5 && wildBox.ratios[0] === 15 && wildBox.ratios[1] === 0.3 && wildBox.kg === PROFILES.gt.kg, 'custom ratios are clamped and the car comes from the profile');

for (const e of ALL) {
  const c = compareFigures(e), within = (v: number | null, lo: number, hi: number) => v === null || (Number.isFinite(v) && v >= lo && v <= hi);
  check(within(c.hp, 1, 3000) && within(c.nm, 0.5, 5000) && within(c.redline, 1000, 45000) && within(c.hpPerL, 10, 800) && within(c.thrustKn, 100, 600) && within(c.pistonMs, 4, 32) && within(c.t100, 1.5, 30), `${e.id} compare figures ${JSON.stringify(c)}`);
  check((c.hpPerL === null) === !!(e.electric || e.jet) && (c.pistonMs === null) === !!(e.electric || e.rotary || e.jet), `${e.id} n/a where a figure has no meaning`);
  check(!!e.electric || !!e.gearbox || c.t100 === null, `${e.id} no 0-100 on a generic car`);
  check(compareFigures(e) === c, `${e.id} figures are cached`);
}
const k20 = ENGINES.find(e => e.id === 'k20c1')!;
check(compareFigures({ ...k20 }).t100 === compareFigures(k20).t100, '0-100 is deterministic');

console.log(fails ? `${fails} failure(s)` : `share and compare checks passed for ${ALL.length} engines`);
if (fails) throw new Error('sharecheck failed');
