import { memo, useState } from 'react';
import type { EnginePreset } from '../types/engine';
import { ENGINES } from '../data/engines';
import { fmt, hpPerL, litres, peakDigits, pistonSpeed } from '../data/metrics';

const ROWS: [string, string, number | typeof peakDigits, (e: EnginePreset) => number | null][] = [
  ['Peak power', 'hp', peakDigits, e => e.peakHp],
  ['Peak torque', 'Nm', peakDigits, e => e.peakNm],
  ['Redline', 'rpm', 0, e => e.redline],
  ['Displacement', 'L', 2, litres],
  ['Specific output', 'hp/L', 0, hpPerL],
  ['Compression', ':1', 1, e => e.compression || null],
  ['Piston speed at redline', 'm/s', 1, pistonSpeed],
];

export default memo(function HeadToHead({ engine: a, onSelect }: { engine: EnginePreset; onSelect(e: EnginePreset): void }) {
  const [rivalId, setRivalId] = useState('f136');
  const b = ENGINES.find(e => e.id === rivalId && e.id !== a.id) ?? ENGINES.find(e => e.id !== a.id)!;
  const gap = a.peakHp - b.peakHp;
  const [strong, weak] = gap >= 0 ? [a, b] : [b, a];
  return (
    <section className="h2h wrap" id="compare" aria-labelledby="h2h-h">
      <div className="sec-h">
        <h2 id="h2h-h">Head to head</h2>
        <p>{gap === 0 ? 'Level on peak power.' : <>The {strong.name} makes <b><span className="num">{fmt(Math.abs(gap))}</span> hp</b> more than the {weak.name}.</>} Each pair of bars is scaled to its larger value.</p>
      </div>
      <table className="duel">
        <thead>
          <tr>
            <th scope="col"><b>{a.name}</b><span>On the bench</span></th>
            <td><button className="btn" onClick={() => { onSelect(b); setRivalId(a.id); }}>Swap</button></td>
            <th scope="col">
              <select aria-label="Rival engine" value={b.id} onChange={ev => setRivalId(ev.target.value)}>
                {ENGINES.filter(e => e.id !== a.id).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
              <span>{b.car}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map(([label, unit, digits, get]) => {
            const x = get(a), y = get(b), top = Math.max(x ?? 0, y ?? 0) || 1;
            const side = (v: number | null, other: number | null) => (
              <td className={(v ?? 0) >= (other ?? 0) && v !== null ? 'up' : ''}>
                <span className="num">{fmt(v, typeof digits === 'number' ? digits : digits(v ?? 0))}</span>
                <i className="bar" aria-hidden="true"><i style={{ transform: `scaleX(${(v ?? 0) / top})` }} /></i>
              </td>
            );
            return <tr key={label}>{side(x, y)}<th scope="row">{label} <small>{unit}</small></th>{side(y, x)}</tr>;
          })}
        </tbody>
      </table>
    </section>
  );
});
