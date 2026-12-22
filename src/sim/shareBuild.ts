import type { BoxId, EnginePreset, FuelId, Gearbox, InductionConfig, InductionKind, Tune } from '../types/engine.ts';
import { ENGINES } from '../data/engines.ts';
import { BOX_LABEL, defaultTune, gearboxOf } from './drivetrain.ts';
import { STOCK_LAB } from './valvetrain.ts';

/** Everything a build link carries. Test mode, launch rpm and view settings are not part of a build. */
export interface Build { engine: EnginePreset; induction: InductionConfig; tune: Tune }

const PREFIX = '#build=', VERSION = '1', SEP = '~';

// Record, so a new kind in the types is a type error here until it is listed
const KINDS = Object.keys({ NA: 1, turbo: 1, 'twin-turbo': 1, 'quad-turbo': 1, 'roots-sc': 1, 'twin-screw-sc': 1, 'centrifugal-sc': 1 } satisfies Record<InductionKind, 1>) as InductionKind[];
const PETROL: FuelId[] = ['regular', 'premium', 'e85', 'race'];
const BOXES = (Object.keys(BOX_LABEL) as BoxId[]).filter(b => b !== 'ev');
/** Boxes a custom one can start from: they supply the car (mass, tyre, drag), which the ratio editor cannot change. */
const BASES: BoxId[] = ['factory', 'hothatch', 'gt', 'superbike', 'diesel'];

// slider ranges, as in ControlDock and ValveTimingLab
const R = {
  boost: [0, 2.5], lambda: [0.72, 1.15], timing: [-12, 12], phase: [-25, 25], dur: [-30, 30], lift: [0.7, 1.25], ratio: [0.3, 15], final: [0.5, 15],
} as const;
const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

/** Thrown for any bad field; decodeBuild turns it into null. */
const bad = (): never => { throw new Error('bad build link'); };
const num = (s: string | undefined, range: readonly [number, number]) => /^-?\d{1,6}(\.\d{1,6})?$/.test(s ?? '') ? clamp(Number(s), range) : bad();
const int = (s: string | undefined, range: readonly [number, number]) => Math.round(num(s, range));
const oneOf = <T extends string>(s: string | undefined, known: readonly T[]) => known.find(k => k === s) ?? bad();
/** One digit, 0..max; unlike a slider value, an unknown option is an error. */
const option = (s: string | undefined, max: number) => s && /^\d$/.test(s) && +s <= max ? +s : bad();
const fmt = (v: number, range: readonly [number, number]) => String(+clamp(v, range).toFixed(4));

const baseBox = (e: EnginePreset, b: BoxId): Gearbox => (b === 'factory' ? defaultTune(e).custom : gearboxOf(e, { box: b, custom: defaultTune(e).custom })!);
const erasOf = (e: EnginePreset) => e.eras ?? [e];

/** `#build=1~engine~era~induction~boost~fuel~lambda~timing~cam,…~flags~box[~base~final~ratio,…]`. Eras are stored by position, so new ones go at the end of the list. */
export function encodeBuild({ engine: e, induction: ind, tune: t }: Build): string {
  const f = [VERSION, e.id, Math.max(0, erasOf(e).indexOf(e)), ind.kind, fmt(ind.boostBar, R.boost), t.fuel, fmt(t.lambda, R.lambda), fmt(t.timing, R.timing),
    [fmt(t.cam.inPhase, R.phase), fmt(t.cam.exPhase, R.phase), fmt(t.cam.inDur, R.dur), fmt(t.cam.exDur, R.dur), fmt(t.cam.lift, R.lift)].join(','),
    `${t.exhaustMode}${+t.uel}${+t.flutter}${t.evSound}`, t.box];
  if (t.box === 'custom') {
    const c = t.custom, base = BASES.find(b => { const g = baseBox(e, b); return g.kg === c.kg && g.tyreM === c.tyreM && g.ratios.length === c.ratios.length; }) ?? 'factory';
    f.push(base, fmt(c.final, R.final), c.ratios.map(r => fmt(r, R.ratio)).join(','));
  }
  return PREFIX + f.join(SEP);
}

/** Reads a link's hash. It is untrusted: unknown ids and malformed fields give null, out-of-range numbers are clamped. */
export function decodeBuild(hash: string): Build | null {
  if (!hash.startsWith(PREFIX) || hash.length > 400) return null;
  try {
    const f = decodeURIComponent(hash.slice(PREFIX.length)).split(SEP);
    if (f[0] !== VERSION) return null;
    const box = f[10];
    if (f.length !== (box === 'custom' ? 14 : 11)) return null;
    const preset = ENGINES.find(e => e.id === f[1]) ?? bad();
    const engine = /^\d$/.test(f[2]) ? erasOf(preset)[+f[2]] ?? bad() : bad();
    const kind = oneOf(f[3], engine.electric ? ['NA'] : KINDS), boost = num(f[4], R.boost);
    const tune = defaultTune(engine);
    tune.fuel = oneOf(f[5], engine.diesel ? ['diesel'] : PETROL);
    tune.lambda = num(f[6], R.lambda);
    tune.timing = int(f[7], R.timing);
    const c = f[8].split(',');
    if (c.length !== 5) return null;
    const cam = { inPhase: int(c[0], R.phase), exPhase: int(c[1], R.phase), inDur: int(c[2], R.dur), exDur: int(c[3], R.dur), lift: num(c[4], R.lift) };
    tune.cam = engine.cam ? cam : STOCK_LAB;
    if (f[9].length !== 4) return null;
    tune.exhaustMode = option(f[9][0], 2) as Tune['exhaustMode'];
    tune.uel = option(f[9][1], 1) === 1 && engine.layout === 'F';
    tune.flutter = option(f[9][2], 1) === 1;
    tune.evSound = option(f[9][3], 2) as Tune['evSound'];
    tune.box = oneOf(box, engine.electric ? ['ev'] : BOXES);
    if (tune.box === 'custom') {
      const base = baseBox(engine, oneOf(f[11], BASES)), ratios = f[13].split(',');
      if (ratios.length !== base.ratios.length) return null;
      tune.custom = { ...base, label: 'Custom', final: num(f[12], R.final), ratios: ratios.map(r => num(r, R.ratio)) };
    }
    return { engine, induction: { kind, boostBar: kind === 'NA' ? 0 : boost }, tune };
  } catch { return null; }
}
