import type { EnginePreset } from '../types/engine';
import { ENGINES } from '../data/engines';
import BrandLogo from './BrandLogo';
import { compareFigures, type CompareFigures } from '../sim/compare';

interface Props { engine: EnginePreset; rival: EnginePreset | null; setRival(e: EnginePreset | null): void }

// eras share an id, so the position in this list is the select's value
const ALL = ENGINES.flatMap(e => e.eras ?? [e]);
const nameOf = (e: EnginePreset) => `${e.name}${e.eraLabel ? `, ${e.eraLabel}` : ''}`;
const show = (v: number | null, unit: string, digits = 0) =>
  v === null ? 'n/a' : `${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${unit}`;

const ROWS: [string, (f: CompareFigures) => string][] = [
  ['Take-off thrust', f => show(f.thrustKn, 'kN')],
  ['Peak power', f => show(f.hp, 'hp', f.hp !== null && f.hp < 10 ? 1 : 0)],
  ['Peak torque', f => show(f.nm, 'Nm', f.nm !== null && f.nm < 10 ? 1 : 0)],
  ['Power per litre', f => show(f.hpPerL, 'hp/L')],
  ['Piston speed at redline', f => show(f.pistonMs, 'm/s', 1)],
  ['Redline', f => show(f.redline, 'rpm')],
  ['0–100 km/h', f => show(f.t100, 's', 1)],
];

/** Factory figures of two engines side by side; the dyno panel overlays the rival's curves. */
export default function ComparePanel({ engine, rival, setRival }: Props) {
  const a = compareFigures(engine), b = rival && compareFigures(rival);
  return (
    <div className="tool-body">
      <label className="field">
        <span>Compare with</span>
        <select value={rival ? ALL.indexOf(rival) : ''} onChange={ev => setRival(ev.target.value === '' ? null : ALL[+ev.target.value])}>
          <option value="">Choose an engine</option>
          {ALL.map((e, i) => e !== engine && <option key={i} value={i}>{nameOf(e)} · {e.car}</option>)}
        </select>
      </label>
      {rival && b && <>
        <table className="cmp">
          <thead><tr>
            <td />
            <th scope="col"><i className="solid" aria-hidden="true" /><BrandLogo engine={engine} size={20} />{nameOf(engine)}</th>
            <th scope="col"><i className="dash" aria-hidden="true" /><BrandLogo engine={rival} size={20} />{nameOf(rival)}</th>
          </tr></thead>
          <tbody>{ROWS.filter(([k]) => k !== 'Take-off thrust' || a.thrustKn !== null || b.thrustKn !== null).map(([k, f]) => <tr key={k}><th scope="row">{k}</th><td className="num">{f(a)}</td><td className="num">{f(b)}</td></tr>)}</tbody>
        </table>
        <p className="lab-note">Factory figures, before your changes. 0–100 is simulated at full throttle with auto-shift, and n/a for an engine without its own car data or whose car cannot reach 100 km/h. On the dyno, your engine is solid and the rival dashed.</p>
        <button className="btn ghost" onClick={() => setRival(null)}>Stop comparing</button>
      </>}
    </div>
  );
}
