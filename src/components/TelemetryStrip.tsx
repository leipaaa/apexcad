import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { EnginePreset, SimState, Tune } from '../types/engine';
import { onFrame } from '../sim/bus';
import { gearboxOf } from '../sim/physics';
import { FUELS, fuelSystemOf } from '../sim/fuelEcu';
import { apexSpeed } from '../sim/rotary';
import { oilFeed, warnRpm } from '../sim/thermals';

/** Label, value, unit, and what a click on the unit does. */
type Cell = [string, string, string, (() => void)?];

interface Props { engine: EnginePreset; s: SimState; tune: Tune }

const LEDS = 15;
/** Tach arc: 44 segments over 240°, scaled to 8 % past the redline. */
const SEGS = 44, SPAN = 240, OVER = 1.08;
const spot = (f: number, r: number) => { const a = ((150 + f * SPAN) * Math.PI) / 180; return `${(50 + r * Math.cos(a)).toFixed(2)} ${(48 + r * Math.sin(a)).toFixed(2)}`; };
const segPath = (i: number) => `M${spot((i + 0.12) / SEGS, 40)}A40 40 0 0 1 ${spot((i + 0.88) / SEGS, 40)}`;
const tachTop = (e: EnginePreset) => e.electric?.maxRpm ?? e.redline;
/** What the variable tach allows right now. A two-stroke carries its oil in the fuel, so its cylinder temperature counts. */
const allowed = (e: EnginePreset, s: SimState) => (e.electric ? tachTop(e) : warnRpm(e, oilFeed(e) === 'premix' ? s.coolantC : s.oilC));

/**
 * Instrument cluster. The tach (numeral + shift lights) updates straight from the sim frame for smooth motion;
 * the secondary readouts take the throttled React state.
 */
export default function TelemetryStrip({ engine: e, s, tune }: Props) {
  const [mph, setMph] = useState(false);
  const [us, setUs] = useState(false);            // psi and inHg instead of bar
  const rpmEl = useRef<HTMLSpanElement>(null);
  const ledsEl = useRef<HTMLDivElement>(null);
  const arcEl = useRef<SVGGElement>(null), needleEl = useRef<SVGPathElement>(null), limitEl = useRef<SVGTextElement>(null);
  const eng = useRef(e);
  eng.current = e;

  useEffect(() => onFrame(st => {
    if (rpmEl.current) rpmEl.current.textContent = Math.round(st.rpm).toLocaleString('en-US');
    const E = eng.current, top = tachTop(E), warn = allowed(E, st), segs = arcEl.current?.children;
    if (segs) for (let i = 0; i < SEGS; i++) {
      // the warning field starts amber, turns red and shrinks back to the true redline as the oil warms, like BMW M's variable tach
      const rpm = ((i + 0.5) / SEGS) * top * OVER, c = rpm >= top ? 'red' : rpm < warn ? (rpm <= st.rpm ? 'lit' : '') : rpm < warn + top * 0.09 ? 'warn' : 'hot';
      if (segs[i].getAttribute('class') !== c) segs[i].setAttribute('class', c);
    }
    needleEl.current?.setAttribute('transform', `rotate(${(Math.min(1, st.rpm / (top * OVER)) * SPAN).toFixed(1)} 50 48)`);
    if (limitEl.current) { const cold = warn < top * 0.99, txt = `${(warn / 1000).toFixed(1)}k`; if (limitEl.current.textContent !== txt) limitEl.current.textContent = txt; limitEl.current.setAttribute('class', cold ? 'cold' : ''); }
    const leds = ledsEl.current?.children;
    if (!leds) return;
    const start = E.redline * 0.55, frac = (st.rpm - start) / (E.redline * 0.98 - start);
    const flash = st.limiter && Math.floor(performance.now() / 70) % 2 === 0;
    for (let i = 0; i < LEDS; i++) {
      const on = st.limiter ? flash : frac * LEDS > i;
      leds[i].className = on ? (st.limiter ? 'led lim' : i < 5 ? 'led g' : i < 10 ? 'led a' : 'led r') : 'led';
    }
  }), []);

  const stoich = FUELS[e.diesel ? 'diesel' : tune.fuel].stoich;
  const cut = !s.running || s.lambda > 2.5;
  const gb = gearboxOf(e, tune);
  const spd = (ms: number) => (ms * (mph ? 2.23694 : 3.6)).toFixed(0);
  const sprintTxt = s.sprintT >= 0 ? `${s.sprintT.toFixed(1)} s` : s.t100 ? `0–100 ${s.t100.toFixed(2)} s${s.t200 ? ` · 0–200 ${s.t200.toFixed(1)} s` : ''}` : '';
  const pistonSpeed = (2 * (e.strokeMm / 1000) * s.rpm) / 60;
  const ev = e.electric;
  const feed = oilFeed(e), flip = () => setUs(!us), signed = (x: number, d: number) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d);
  // vacuum reads in inHg and boost in psi on a US gauge
  const map: Cell = us ? (s.mapBar < 0 ? ['MAP vacuum', signed(s.mapBar * 29.53, 1), 'inHg', flip] : ['MAP boost', signed(s.mapBar * 14.504, 1), 'psi', flip])
    : [s.mapBar < -0.02 ? 'MAP vacuum' : s.mapBar > 0.02 ? 'MAP boost' : 'MAP', signed(s.mapBar, 2), 'bar', flip];
  const cells: Cell[] = ev ? [
    ['Power', s.powerHp.toFixed(0), 'hp'],
    ['Torque', s.torqueNm.toFixed(0), 'Nm'],
    ['Road speed', spd(s.speedMs), mph ? 'mph' : 'km/h'],
    ['Load', ((Math.abs(s.torqueNm) / e.peakNm) * 100).toFixed(0), '%'],
    ...(ev.rotor === 'eesm' ? [['Rotor field', (s.exc * 100).toFixed(0), '% DC'] as Cell] : []),
    ['Elec. freq', ((s.rpm / 60) * (ev.poles / 2)).toFixed(0), 'Hz'],
    ['Battery', ((s.powerHp * 745.7) / ev.volts).toFixed(0), 'A'],
    ['Stator', s.coolantC.toFixed(0), '°C'],
    ['Inverter', s.egtC.toFixed(0), '°C'],
  ] : [
    ['Power', s.powerHp.toFixed(0), 'hp'],
    ['Torque', s.torqueNm.toFixed(0), 'Nm'],
    map,
    ['Lambda λ', cut ? (s.running ? 'cut' : '—') : s.lambda.toFixed(2), cut ? '' : `AFR ${(s.lambda * stoich).toFixed(1)}`],
    [e.diesel ? 'Injection' : 'Spark', s.sparkBtdc.toFixed(0), '°BTDC'],
    ['Fuel flow', s.fuelLh.toFixed(1), 'L/h'],
    ['Inj. duty', fuelSystemOf(e) === 'carb' ? 'carb' : s.duty.toFixed(0), fuelSystemOf(e) === 'carb' ? '' : '%'],
    ['Knock margin', e.diesel ? '—' : (s.knockMargin * 100).toFixed(0), e.diesel ? '' : '%'],
    [e.look.finned ? 'Cylinder head' : 'Coolant', s.coolantC.toFixed(0), '°C'],
    ...(feed === 'premix' ? [] : [['Oil temp', s.oilC.toFixed(0), '°C'] as Cell]),
    ...(feed === 'pump' ? [['Oil pressure', us ? (s.oilBar * 14.504).toFixed(0) : s.oilBar.toFixed(1), us ? 'psi' : 'bar', flip] as Cell] : []),
    ['EGT', s.egtC.toFixed(0), '°C'],
    ['Charge air', s.chargeC.toFixed(0), '°C'],
    e.rotary ? ['Apex speed', apexSpeed(e.rotary, s.rpm).toFixed(1), 'm/s'] : ['Piston speed', pistonSpeed.toFixed(1), 'm/s'],
  ];

  return (
    <div className="cluster">
      <div className="tach">
        <svg className="arc" viewBox="0 0 100 80" aria-hidden="true">
          <g ref={arcEl}>{Array.from({ length: SEGS }, (_, i) => <path key={i} d={segPath(i)} />)}</g>
          <path ref={needleEl} className="needle" d={`M${spot(0, 24)}L${spot(0, 35)}`} />
          <text ref={limitEl} x="50" y="52" />
          <text className="cap" x="50" y="63">limit</text>
        </svg>
        <div className="tach-read">
          <span ref={rpmEl} className="rpm num">{Math.round(s.rpm).toLocaleString('en-US')}</span>
          <span className="unit">rpm</span>
          <span className="redline-note">limit {e.redline.toLocaleString('en-US')}</span>
          {(gb || e.electric) && (
            <button className="gear-read" onClick={() => setMph(!mph)} title="Switch km/h / mph">
              {gb && <b className="num">{s.gear || 'N'}</b>}<span className="num">{spd(s.speedMs)}</span> {mph ? 'mph' : 'km/h'}
              {gb && s.gear > 0 && <span className="ratio num">× {(gb.ratios[s.gear - 1] * gb.final).toFixed(2)}</span>}
            </button>
          )}
        </div>
        <div ref={ledsEl} className="leds" aria-hidden="true">
          {Array.from({ length: LEDS }, (_, i) => <i key={i} className="led" />)}
        </div>
        <div className="flags" aria-live="polite">
          {s.limiter && <span className="flag red">Limiter</span>}
          {s.starter && <span className="flag amber">Starter</span>}
          {s.warming && <span className="flag info">Warming up</span>}
          {s.running && !ev && !s.limiter && s.rpm > allowed(e, s) && allowed(e, s) < e.redline * 0.99 && <span className="flag red">Cold oil, stay under {(Math.floor(allowed(e, s) / 100) * 100).toLocaleString('en-US')}</span>}
          {e.cam && Math.min(s.clearIn, s.clearEx) < 1 && <span aria-live="off" className={`flag ${Math.min(s.clearIn, s.clearEx) <= 0 ? 'red' : 'amber'}`}>{Math.min(s.clearIn, s.clearEx) <= 0 ? 'PISTON-VALVE INTERFERENCE' : `Piston-valve gap ${Math.min(s.clearIn, s.clearEx).toFixed(1)} mm`}</span>}
          {s.vtec && <span className="flag red">VTEC</span>}
          {s.knock > 0.05 && <span className="flag red">Knock detected</span>}
          {s.launch && <span className="flag red">2-step</span>}
          {s.shiftT > 0 && <span className="flag info">Shift</span>}
          {s.clutchT > 0 && <span className="flag info">Clutch</span>}
          {s.brake && <span className="flag">Brake</span>}
          {sprintTxt && <span aria-live={s.sprintT >= 0 ? 'off' : undefined} className={`flag ${s.sprintT >= 0 ? 'info' : 'green'}`}>{sprintTxt}</span>}
          {ev?.rotor === 'eesm' && s.exc < 0.05 && s.speedMs > 1 && <span className="flag info">Coasting, field off</span>}
          {ev && s.torqueNm < -1 && <span className="flag green">Regen</span>}
          {!s.running && !s.starter && <span className="flag">{ev ? 'Inverter off' : 'Engine off'}</span>}
          {s.paused ? <span className="flag info">Paused</span> : s.timeScale < 1 && <span className="flag info">{s.timeScale === 0.25 ? '¼' : `1/${Math.round(1 / s.timeScale)}`} speed</span>}
        </div>
      </div>
      <dl className="readouts" style={{ '--cols': Math.ceil(cells.length / 2) } as CSSProperties}>
        {cells.map(([k, v, u, flipUnit]) => (
          <div key={k.startsWith('MAP') ? 'MAP' : k}><dt>{k}</dt><dd><span className="num">{v}</span>{flipUnit ? <button className="unit-flip" onClick={flipUnit} title="Switch bar / psi and inHg">{u}</button> : <small>{u}</small>}</dd></div>
        ))}
      </dl>
    </div>
  );
}
