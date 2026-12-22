import type { EnginePreset } from '../types/engine';
import { INSPECT_OFF, type ClipAxis, type ExplodeFocus, type InspectOptions } from '../types/inspect';
import { hasCoolant, hasPressureOil } from '../scene/flowOverlay';
import { Seg } from './ControlDock';

interface Props { engine: EnginePreset; value: InspectOptions; onChange(v: InspectOptions): void }

const FOCUS: [ExplodeFocus, string][] = [
  ['full', 'Full Engine'], ['valvetrain', 'Valvetrain & Timing'], ['rotating', 'Rotating Assembly'], ['induction', 'Induction & Turbo'],
];

const JET_FOCUS: typeof FOCUS = [['full', 'Full Engine'], ['rotating', 'Modules'], ['valvetrain', 'Casings'], ['induction', 'Fan Case & Gearbox']];
/** The focus presets an engine has: no valvetrain without poppet valves, no intake on a motor. */
const focusOf = (e: EnginePreset) => e.jet ? JET_FOCUS : FOCUS.filter(([k]) => (k !== 'valvetrain' || e.cam) && (k !== 'induction' || !e.electric));
/** Inspection settings survive an engine switch; only a focus the new engine lacks falls back to the full engine. */
export const keepInspect = (v: InspectOptions, e: EnginePreset): InspectOptions => (focusOf(e).some(([k]) => k === v.focus) ? v : { ...v, focus: 'full' });

/** Exploded view, section plane and flow overlays for the 3D view. */
export default function InspectPanel({ engine: e, value: v, onChange }: Props) {
  const set = (patch: Partial<InspectOptions>) => onChange({ ...v, ...patch });
  const water = hasCoolant(e), oil = hasPressureOil(e);
  const check = (key: 'clip' | 'coolantFlow' | 'oilFlow', label: string) => (
    <label className="chk"><input type="checkbox" checked={v[key]} onChange={ev => set({ [key]: ev.target.checked })} /><span>{label}</span></label>
  );
  const pct = Math.round(v.clipPos * 100), pos = `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}%`;
  return (
    <div className="tool-body inspect">
      <label className="field">
        <span>Explode <output className="num">{Math.round(v.explode * 100)}%</output></span>
        <input type="range" min={0} max={100} step={1} value={Math.round(v.explode * 100)} aria-valuetext={`${Math.round(v.explode * 100)}%`} onChange={ev => set({ explode: +ev.target.value / 100 })} />
      </label>
      <div className="seg-grid"><Seg label="Explode focus" value={v.focus} options={focusOf(e)} onChange={f => set({ focus: f })} /></div>

      {check('clip', 'Clip plane')}
      <fieldset className={`field ${v.clip ? '' : 'off'}`} disabled={!v.clip} aria-label="Clip plane settings">
        <div className="row">
          <Seg<ClipAxis> label="Clip axis" value={v.clipAxis} options={[['x', 'X'], ['y', 'Y'], ['z', 'Z']]} onChange={clipAxis => set({ clipAxis })} />
          <button className={`btn ${v.clipFlip ? 'on' : ''}`} aria-pressed={v.clipFlip} onClick={() => set({ clipFlip: !v.clipFlip })}>Flip normal</button>
        </div>
        <label className="field">
          <span>Position <output className="num">{pos}</output></span>
          <input type="range" min={-1} max={1} step={0.01} value={v.clipPos} aria-valuetext={pos} onChange={ev => set({ clipPos: +ev.target.value })} />
        </label>
        <Seg label="What the plane cuts" value={v.clipInternals ? 'all' : 'cast'} options={[['cast', 'Castings Only'], ['all', 'Slice Internals Too']]} onChange={k => set({ clipInternals: k === 'all' })} />
      </fieldset>

      {(water || oil) && (
        <div className="checks two">
          {water && check('coolantFlow', 'Coolant Flow')}
          {oil && check('oilFlow', 'Oil Galleries')}
        </div>
      )}
      <button className="btn ghost" onClick={() => onChange(INSPECT_OFF)}>Reset inspection</button>
    </div>
  );
}
