import type { SimState } from '../types/engine';

/** One rAF loop in App steps the sim, then calls every subscriber with the same state: all views stay on one θ. */
type FrameFn = (s: SimState, dt: number) => void;
const subs = new Set<FrameFn>();
export const onFrame = (fn: FrameFn) => { subs.add(fn); return () => { subs.delete(fn); }; };
export const emitFrame = (s: SimState, dt: number) => { for (const fn of subs) fn(s, dt); };
