import { useEffect, useRef, useState } from 'react';
import type { EnginePreset } from '../types/engine';
import { ENGINES } from '../data/engines';
import BrandLogo from './BrandLogo';
import { IconChevron } from './icons';

interface Props { engine: EnginePreset; onSelect(e: EnginePreset): void }

/** Header button + drawer of presets grouped by cylinder count. */
export default function EngineSelector({ engine, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const kind = (e: (typeof ENGINES)[number]) => (e.rotary ? -1 : e.cylinders);
  const groups = [...new Set(ENGINES.map(kind))];

  useEffect(() => {
    if (!open) return;
    drawer.current?.querySelector<HTMLButtonElement>('.card.on')?.focus();
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [open]);

  return (
    <div className="selector">
      <button ref={btn} className="sel-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="listbox">
        <BrandLogo engine={engine} size={28} />
        <span className="sel-name">{engine.name}</span>
        <span className="sel-car">{engine.car}</span>
        <span className="caret"><IconChevron /></span>
      </button>
      {open && (
        <>
          <div className="scrim" onClick={() => setOpen(false)} />
          <div className="drawer" ref={drawer} role="listbox" aria-label="Engines">
            {groups.map(n => (
              <div key={n} className="group">
                <div className="group-h">{n === -1 ? 'Rotary' : n === 0 ? 'Electric' : n === 1 ? 'Single cylinder' : `${n} cylinders`}</div>
                {ENGINES.filter(e => kind(e) === n).map(e => (
                  <button key={e.id} role="option" aria-selected={e.id === engine.id} className={`card ${e.id === engine.id ? 'on' : ''}`} onClick={() => { onSelect(e); setOpen(false); btn.current?.focus(); }}>
                    {/* the emblem says the make, so the name is cut to the engine code */}
                    <span className="card-top"><b><BrandLogo engine={e} size={20} />{e.name.slice(e.name.indexOf(' ') + 1)}</b><span className="num">{e.peakHp.toLocaleString('en-US')} hp</span></span>
                    <span className="card-car">{e.car}</span>
                    <span className="card-spec">{e.electric ? `${e.configLabel} · ${Math.round(e.peakHp * 0.7457)} kW · ${e.inductionLabel}` : `${e.configLabel} · ${(e.displacementCc / 1000).toFixed(e.displacementCc < 1000 ? 2 : 1)} L · ${e.inductionLabel}`}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
