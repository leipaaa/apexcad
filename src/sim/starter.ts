import type { EnginePreset, SimState, StarterKind, Tune } from '../types/engine.ts';
import { isTurbo } from './dyno.ts';

/** Every starter this engine can wear; the first is the one it left the factory with. */
export const startersOf = (e: EnginePreset): StarterKind[] => e.electric ? ['none'] : e.starters ?? (e.verticalShaft ? ['recoil-pull'] : ['electric-bendix']);
export const starterOf = (e: EnginePreset, t?: Pick<Tune, 'starter'>): StarterKind => { const all = startersOf(e); return t && all.includes(t.starter) ? t.starter : all[0]; };
export const isCord = (k: StarterKind) => k === 'recoil-pull' || k === 'pull-start';
export const STARTER_LABEL: Record<StarterKind, string> = {
  'electric-bendix': 'Electric starter', 'recoil-pull': 'Recoil cord', 'bump-box': 'Starter box wheel', 'pull-start': 'EZ-Start pull cord', 'air-turbine': 'Air turbine starter', none: 'No starter motor',
};

/** Mean speed the starter turns the engine at, rpm: diesels labour, big engines chunk along, small ones spin freely. */
export function crankTarget(e: EnginePreset) {
  if (e.crankRpm) return e.crankRpm;
  if (e.verticalShaft) return 420;
  if (e.diesel) return 165;
  if (e.id === 'dfv' || e.id === 'p912' || e.rotary) return 270;
  if (e.cylinders >= 8) return 220;
  return e.cylinders === 1 || e.displacementCc < 1100 ? 310 : e.cylinders === 2 ? 230 : isTurbo(e.stockInduction) && e.cylinders > 4 ? 250 : 300;
}

/** Flywheel ring-gear teeth over pinion teeth: the pinion turns this much faster than the crank. */
export const RING_TEETH = 118, PINION_TEETH = 10;
export const gearRatio = (e: EnginePreset) => (e.cylinders === 1 ? 72 : RING_TEETH) / PINION_TEETH;

/** One pull of a cord, seconds: how long the hand pulls and how long the spring takes to wind it back in. */
export const pullTime = (e: EnginePreset) => (e.verticalShaft ? { out: 0.55, back: 0.6 } : e.glow ? { out: 0.3, back: 0.3 } : { out: 0.34, back: 0.4 });

/** Moves the starter hardware along; returns 0..1, how hard it drives the crank right now. */
export function stepStarter(s: SimState, e: EnginePreset, t: Tune, dt: number): number {
  const kind = starterOf(e, t), going = s.starter;
  s.starterT += dt;
  if (isCord(kind)) {
    const { out, back } = pullTime(e);
    if (!going || s.starterT >= out) { s.cord = Math.max(0, s.cord - dt / back); return 0; }
    s.cord = Math.min(1, s.starterT / out);
    // the arm starts soft, is strongest in the middle and gives up at full stretch
    return Math.sin(Math.PI * Math.min(1, 0.12 + 0.88 * s.cord)) ** 0.5;
  }
  // solenoid throws the pinion in before the motor gets its current; the one-way clutch lets go and the spring pulls it back
  const reach = kind === 'bump-box' ? 0.28 : 0.09;
  s.pinion = Math.max(0, Math.min(1, s.pinion + (going ? dt / reach : -dt / (reach * 1.3))));
  return going && s.pinion >= 1 ? 1 : 0;
}
