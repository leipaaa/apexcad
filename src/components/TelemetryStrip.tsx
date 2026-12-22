import { useEffect, useRef, useState } from 'react';
import type { EnginePreset, SimState, Tune } from '../types/engine';
import { onFrame } from '../sim/bus';
import { gearboxOf } from '../sim/physics';
import { FUELS, fuelSystemOf } from '../sim/fuelEcu';
import { apexSpeed } from '../sim/rotary';

interface Props { engine: EnginePreset; s: SimState; tune: Tune }

const LEDS = 15;

/**
 * Instrument cluster. The tach (numeral + shift lights) updates straight from the sim frame for smooth motion;
 * the secondary readouts take the throttled React state.
 */
export default function TelemetryStrip({ engine: e, s, tune }: Props) {
  const [mph, setMph] = useState(false);
  const rpmEl = useRef<HTMLSpanElement>(null);
  const ledsEl = useRef<HTMLDivElement>(null);
  const redRef = useRef(e.redline);
  redRef.current = e.redline;

  useEffect(() => onFrame(st => {
    if (rpmEl.current) rpmEl.current.textContent = Math.round(st.rpm).toLocaleString('en-US');
    const leds = ledsEl.current?.children;
    if (!leds) return;
    const start = redRef.current * 0.55, frac = (st.rpm - start) / (redRef.current * 0.98 - start);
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
  const cells: [string, string, string][] = ev ? [
    ['Power', s.powerHp.toFixed(0), 'hp'],
    ['Torque', s.torqueNm.toFixed(0), 'Nm'],
    ['Road speed', spd(s.speedMs), mph ? 'mph' : 'km/h'],
    ['Load', ((Math.abs(s.torqueNm) / e.peakNm) * 100).toFixed(0), '%'],
    ...(ev.rotor === 'eesm' ? [['Rotor field', (s.exc * 100).toFixed(0), '% DC'] as [string, string, string]] : []),
    ['Elec. freq', ((s.rpm / 60) * (ev.poles / 2)).toFixed(0), 'Hz'],
    ['Battery', ((s.powerHp * 745.7) / ev.volts).toFixed(0), 'A'],
    ['Stator', s.coolantC.toFixed(0), '°C'],
    ['Inverter', s.egtC.toFixed(0), '°C'],
  ] : [
    ['Power', s.powerHp.toFixed(0), 'hp'],
    ['Torque', s.torqueNm.toFixed(0), 'Nm'],
    ['Boost', (s.boostBar >= 0 ? '+' : '') + s.boostBar.toFixed(2), 'bar'],
    ['Lambda λ', cut ? (s.running ? 'cut' : '—') : s.lambda.toFixed(2), cut ? '' : `AFR ${(s.lambda * stoich).toFixed(1)}`],
    [e.diesel ? 'Injection' : 'Spark', s.sparkBtdc.toFixed(0), '°BTDC'],
    ['Fuel flow', s.fuelLh.toFixed(1), 'L/h'],
    ['Inj. duty', fuelSystemOf(e) === 'carb' ? 'carb' : s.duty.toFixed(0), fuelSystemOf(e) === 'carb' ? '' : '%'],
    ['Knock margin', e.diesel ? '—' : (s.knockMargin * 100).toFixed(0), e.diesel ? '' : '%'],
    ['EGT', s.egtC.toFixed(0), '°C'],
    ['Charge air', s.chargeC.toFixed(0), '°C'],
    e.rotary ? ['Apex speed', apexSpeed(e.rotary, s.rpm).toFixed(1), 'm/s'] : ['Piston speed', pistonSpeed.toFixed(1), 'm/s'],
  ];

  return (
    <div className="cluster">
      <div className="tach">
        <div className="tach-read">
          <span ref={rpmEl} className="rpm num">{Math.round(s.rpm)}</span>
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
          {e.cam && Math.min(s.clearIn, s.clearEx) < 1 && <span className={`flag ${Math.min(s.clearIn, s.clearEx) <= 0 ? 'red' : 'amber'}`}>{Math.min(s.clearIn, s.clearEx) <= 0 ? 'PISTON-VALVE INTERFERENCE' : `Piston-valve gap ${Math.min(s.clearIn, s.clearEx).toFixed(1)} mm`}</span>}
          {s.vtec && <span className="flag red">VTEC</span>}
          {s.knock > 0.05 && <span className="flag red">Knock detected</span>}
          {s.launch && <span className="flag red">2-step</span>}
          {s.shiftT > 0 && <span className="flag info">Shift</span>}
          {s.clutchT > 0 && <span className="flag info">Clutch</span>}
          {s.brake && <span className="flag">Brake</span>}
          {sprintTxt && <span className={`flag ${s.sprintT >= 0 ? 'info' : 'green'}`}>{sprintTxt}</span>}
          {ev?.rotor === 'eesm' && s.exc < 0.05 && s.speedMs > 1 && <span className="flag info">Coasting, field off</span>}
          {ev && s.torqueNm < -1 && <span className="flag green">Regen</span>}
          {!s.running && <span className="flag">{ev ? 'Inverter off' : 'Engine off'}</span>}
          {s.paused ? <span className="flag info">Paused</span> : s.timeScale < 1 && <span className="flag info">{s.timeScale === 0.25 ? '¼' : `1/${Math.round(1 / s.timeScale)}`} speed</span>}
        </div>
      </div>
      <dl className="readouts">
        {cells.map(([k, v, u]) => (
          <div key={k}><dt>{k}</dt><dd><span className="num">{v}</span><small>{u}</small></dd></div>
        ))}
      </dl>
    </div>
  );
}
