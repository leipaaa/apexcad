import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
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
  const kind = (e: (typeof ENGINES)[number]) => (e.jet ? -2 : e.rotary ? -1 : e.cylinders);
  const groups = [...new Set(ENGINES.map(kind))];

  useEffect(() => {
    if (!open) return;
    drawer.current?.querySelector<HTMLButtonElement>('.card.on')?.focus();
  }, [open]);
  const close = () => { setOpen(false); btn.current?.focus(); };
  // the page behind is covered, so focus stays in the list: arrows, Tab, Home and End move through it
  const key = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === 'Escape') return close();
    const cards = [...ev.currentTarget.querySelectorAll<HTMLButtonElement>('.card')], at = cards.indexOf(document.activeElement as HTMLButtonElement);
    const to = ev.key === 'Home' ? 0 : ev.key === 'End' ? cards.length - 1
      : ev.key === 'ArrowDown' || (ev.key === 'Tab' && !ev.shiftKey) ? at + 1 : ev.key === 'ArrowUp' || ev.key === 'Tab' ? Math.max(at, 0) - 1 : null;
    if (to === null) return;
    ev.preventDefault(); cards[(to + cards.length) % cards.length].focus();
  };

  return (
    <div className="selector">
      <button ref={btn} className="sel-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog">
        <BrandLogo engine={engine} size={28} />
        <span className="sel-name">{engine.name}</span>
        <span className="sel-car">{engine.car}</span>
        <span className="caret"><IconChevron /></span>
      </button>
      {open && (
        <>
          <div className="scrim" onClick={close} />
          <div className="drawer" ref={drawer} role="dialog" aria-modal="true" aria-label="Engines" tabIndex={-1} onKeyDown={key}>
            {groups.map(n => (
              <div key={n} className="group" role="group" aria-labelledby={`group-${n}`}>
                <div className="group-h" id={`group-${n}`}>{n === -2 ? 'Turbofan' : n === -1 ? 'Rotary' : n === 0 ? 'Electric' : n === 1 ? 'Single cylinder' : `${n} cylinders`}</div>
                {ENGINES.filter(e => kind(e) === n).map(e => (
                  <button key={e.id} aria-current={e.id === engine.id || undefined} className={`card ${e.id === engine.id ? 'on' : ''}`} onClick={() => { onSelect(e); close(); }}>
                    {/* the emblem says the make, so the name is cut to the engine code */}
                    <span className="card-top"><b><BrandLogo engine={e} size={20} />{e.name.slice(e.name.indexOf(' ') + 1)}</b><span className="num">{e.jet ? `${e.jet.thrustKn} kN` : `${e.peakHp.toLocaleString('en-US')} hp`}</span></span>
                    <span className="card-car">{e.car}</span>
                    <span className="card-spec">{e.jet ? `${e.configLabel} · ${(e.jet.fanMm / 1000).toFixed(2)} m fan` : e.electric ? `${e.configLabel} · ${Math.round(e.peakHp * 0.7457)} kW · ${e.inductionLabel}` : `${e.configLabel} · ${e.displacementCc < 100 ? `${e.displacementCc} cc` : `${(e.displacementCc / 1000).toFixed(e.displacementCc < 1000 ? 2 : 1)} L`} · ${e.inductionLabel}`}</span>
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
