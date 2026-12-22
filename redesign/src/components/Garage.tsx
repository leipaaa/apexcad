import { memo, useState } from 'react';
import { flushSync } from 'react-dom';
import type { EnginePreset, Layout } from '../types/engine';
import { ENGINES } from '../data/engines';
import { fmt, hpPerL, litres, peakDigits } from '../data/metrics';
import { Seg } from './ControlDock';
import { IconChevron } from './icons';

type Family = 'all' | 'inline' | 'vee' | 'boxer' | 'other';
type Air = 'all' | 'na' | 'boost';
type SortKey = 'cylinders' | 'litres' | 'hp' | 'nm' | 'redline' | 'hpl';

const FAMILY: Record<Layout, Family> = { I: 'inline', V: 'vee', W: 'vee', F: 'boxer', R: 'other', E: 'other' };
const COLS: { key: SortKey; label: string; unit: string; digits: number | typeof peakDigits; get(e: EnginePreset): number | null }[] = [
  { key: 'litres', label: 'Displacement', unit: 'L', digits: 2, get: litres },
  { key: 'hp', label: 'Power', unit: 'hp', digits: peakDigits, get: e => e.peakHp },
  { key: 'nm', label: 'Torque', unit: 'Nm', digits: peakDigits, get: e => e.peakNm },
  { key: 'redline', label: 'Redline', unit: 'rpm', digits: 0, get: e => e.redline },
  { key: 'hpl', label: 'Specific output', unit: 'hp/L', digits: 0, get: hpPerL },
];
const sortValue = (e: EnginePreset, k: SortKey) => (k === 'cylinders' ? e.cylinders : COLS.find(c => c.key === k)!.get(e));

/** Rows glide to their new place on the compositor where View Transitions exist; elsewhere they just change. */
const glide = (change: () => void) => {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  document.startViewTransition(() => flushSync(change)).ready.catch(() => {}); // a faster second click skips the first glide
};

export default memo(function Garage({ engine, onLoad }: { engine: EnginePreset; onLoad(e: EnginePreset): void }) {
  const [family, setFamily] = useState<Family>('all');
  const [air, setAir] = useState<Air>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'cylinders', dir: 1 });

  const rows = ENGINES
    .filter(e => family === 'all' || FAMILY[e.layout] === family)
    .filter(e => air === 'all' || (!e.electric && (e.stockInduction === 'NA') === (air === 'na')))
    .sort((a, b) => {
      const x = sortValue(a, sort.key), y = sortValue(b, sort.key);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // no value always sorts last
      return (x - y) * sort.dir;
    });
  const by = (key: SortKey) => glide(() => setSort(s => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : -1 })));

  return (
    <section className="garage wrap" id="garage" aria-labelledby="garage-h">
      <div className="sec-h">
        <h2 id="garage-h">The garage</h2>
        <p>Every engine here runs on the bench with its own firing order, gearbox and sound. Sort by what you care about, then load one.</p>
      </div>
      <div className="filters">
        <Seg<Family> label="Layout" value={family} onChange={v => glide(() => setFamily(v))}
          options={[['all', 'All'], ['inline', 'Inline'], ['vee', 'V and W'], ['boxer', 'Boxer'], ['other', 'Rotary, electric']]} />
        <Seg<Air> label="Induction" value={air} onChange={v => glide(() => setAir(v))}
          options={[['all', 'Any air'], ['na', 'Atmo'], ['boost', 'Boosted']]} />
        <label className="sort-by">Sort by{' '}
          <select value={sort.key} onChange={ev => { const key = ev.target.value as SortKey; glide(() => setSort({ key, dir: key === 'cylinders' ? 1 : -1 })); }}>
            <option value="cylinders">Cylinders</option>
            {COLS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        <output className="count">{rows.length} of {ENGINES.length}</output>
      </div>
      {rows.length ? (
        <table className="roster">
          <thead>
            <tr>
              <th scope="col" aria-sort={sort.key === 'cylinders' ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                <button onClick={() => by('cylinders')}>Engine<IconChevron /></button>
              </th>
              <th scope="col" className="c-layout">Layout</th>
              {COLS.map(c => (
                <th key={c.key} scope="col" className={`n c-${c.key}`} aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  <button onClick={() => by(c.key)}>{c.label} <small>{c.unit}</small><IconChevron /></button>
                </th>
              ))}
              <th scope="col"><span className="sr">Load</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(e => {
              const on = e.id === engine.id;
              return (
                <tr key={e.id} className={on ? 'on' : ''} style={{ viewTransitionName: `row-${e.id}` }}>
                  <th scope="row">
                    <b>{e.name}</b><span>{e.car}</span>
                    <span className="m-spec">{e.configLabel}{litres(e) !== null && `, ${fmt(litres(e), 2)} L`}</span>
                  </th>
                  <td className="c-layout">{e.configLabel}</td>
                  {COLS.map(c => <td key={c.key} className={`n num c-${c.key}`}>{fmt(c.get(e), typeof c.digits === 'number' ? c.digits : c.digits(c.get(e) ?? 0))}</td>)}
                  <td className="c-load">
                    <button className="btn" onClick={() => onLoad(e)} aria-label={on ? `${e.name} is on the bench, go to it` : `Load ${e.name} on the bench`}>{on ? 'On bench' : 'Load'}</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="empty">
          <p>No engine here matches both filters.</p>
          <button className="btn" onClick={() => glide(() => { setFamily('all'); setAir('all'); })}>Show all {ENGINES.length}</button>
        </div>
      )}
    </section>
  );
});
