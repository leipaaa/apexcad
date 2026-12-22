import type { EnginePreset } from '../types/engine.ts';

export const litres = (e: EnginePreset) => (e.displacementCc ? e.displacementCc / 1000 : null);
export const hpPerL = (e: EnginePreset) => (e.displacementCc ? e.peakHp / (e.displacementCc / 1000) : null);
/** Decimals to show for peak figures: small engines are quoted to a tenth. */
export const peakDigits = (v: number) => (Number.isInteger(v) ? 0 : 1);
/** Mean piston speed at the redline, m/s; engines without pistons have none. */
export const pistonSpeed = (e: EnginePreset) => (e.strokeMm && !e.rotary ? (2 * (e.strokeMm / 1000) * e.redline) / 60 : null);
export const fmt = (v: number | null, digits = 0) =>
  v === null ? '–' : v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
