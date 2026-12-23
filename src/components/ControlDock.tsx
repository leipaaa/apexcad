import { useState, type KeyboardEvent } from 'react';
import type { BoxId, EnginePreset, FuelId, InductionConfig, InductionKind, Tune, ViewOptions } from '../types/engine';
import { BOX_LABEL, defaultBox, defaultTune, gearboxOf } from '../sim/drivetrain';
import { FUELS, fuelsFor } from '../sim/fuelEcu';
import { STARTER_LABEL, starterOf, startersOf } from '../sim/starter';
import { DETENTS, detentOf } from '../sim/turbofan';
import { isTurbo } from '../sim/dyno';
import { IconPause, IconPlay, IconPower, IconSoundOff, IconSoundOn, IconStepBack, IconStepFwd } from './icons';

interface Props {
  engine: EnginePreset;
  throttle: number; setThrottle(v: number): void; setPedal(down: boolean): void; pedalDown: boolean;
  timeScale: number; setTimeScale(v: number): void; paused: boolean; setPaused(v: boolean): void; step(deg: number): void;
  running: boolean; cranking: boolean; setRunning(v: boolean): void;
  /** One pull of the recoil cord by hand; absent on engines without one. */
  yank?(): void;
  cold: boolean; coldStart(): void; soak(cold: boolean): void;
  view: ViewOptions; setView(v: ViewOptions): void;
  induction: InductionConfig; setInduction(v: InductionConfig): void;
  gear: number; shift(g: number): void;
  tune: Tune; setTune(t: Tune): void; setBrake(down: boolean): void; clutchKick(): void;
  audioOn: boolean; toggleAudio(): void; volume: number; setVolume(v: number): void;
}

const INDUCTIONS: [InductionKind, string][] = [
  ['NA', 'Naturally aspirated'], ['turbo', 'Single turbo'], ['twin-turbo', 'Twin turbo'], ['quad-turbo', 'Quad turbo'],
  ['roots-sc', 'Roots supercharger'], ['twin-screw-sc', 'Twin-screw supercharger'], ['centrifugal-sc', 'Centrifugal supercharger'],
];

export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange(v: T): void; label: string }) {
  const at = options.findIndex(([v]) => v === value), stop = Math.max(0, at);
  // one tab stop per group; the arrow keys move inside it
  const move = (ev: KeyboardEvent<HTMLDivElement>) => {
    const d = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    ev.preventDefault();
    const btns = [...ev.currentTarget.children] as HTMLElement[], from = btns.indexOf(ev.target as HTMLElement);
    const i = ((from < 0 ? stop : from) + d + options.length) % options.length;
    onChange(options[i][0]); btns[i].focus();
  };
  return (
    <div className="seg" role="radiogroup" aria-label={label} onKeyDown={move}>
      {options.map(([v, l], i) => (
        <button key={String(v)} role="radio" aria-checked={i === at} tabIndex={i === stop ? 0 : -1} className={i === at ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

export function Pedal({ down, setPedal, compact }: { down: boolean; setPedal(d: boolean): void; compact?: boolean }) {
  return (
    <button
      className={`pedal ${down ? 'down' : ''} ${compact ? 'compact' : ''}`}
      onPointerDown={ev => { ev.currentTarget.setPointerCapture(ev.pointerId); setPedal(true); }}
      onPointerUp={() => setPedal(false)} onPointerCancel={() => setPedal(false)}
      onKeyDown={ev => { if (ev.key === 'Enter') setPedal(true); }} onKeyUp={ev => { if (ev.key === 'Enter') setPedal(false); }}
      aria-label="Full throttle while held"
    >
      <span className="pedal-grip" aria-hidden="true" />
      <span>Hold to rev</span>
      {!compact && <kbd>Space</kbd>}
    </button>
  );
}

export default function ControlDock(p: Props) {
  const toggle = (key: keyof Omit<ViewOptions, 'mode' | 'block'>, label: string, disabled = false) => (
    <label className={`chk ${disabled ? 'off' : ''}`}>
      <input type="checkbox" checked={p.view[key]} disabled={disabled} onChange={ev => p.setView({ ...p.view, [key]: ev.target.checked })} />
      <span>{label}</span>
    </label>
  );
  const gb = gearboxOf(p.engine, p.tune);
  const stock = p.induction.kind === p.engine.stockInduction && Math.abs(p.induction.boostBar - p.engine.stockBoostBar) < 0.01;

  return (
    <div className="dock">
      <section className="drive">
        <Pedal down={p.pedalDown} setPedal={p.setPedal} />
        <div className="drive-main">
          <label className="field">
            <span>{p.engine.jet ? 'Thrust lever' : 'Throttle'} <output className="num">{p.engine.jet ? `${detentOf(p.throttle)[1]} · ` : ''}{Math.round(p.throttle * 100)}%</output></span>
            <input type="range" min={0} max={1} step={0.01} value={p.throttle} onChange={ev => p.setThrottle(+ev.target.value)} />
          </label>
          {p.engine.jet && <Seg<number> label="Thrust lever detent" value={DETENTS.find(([v]) => Math.abs(v - p.throttle) < 0.005)?.[0] ?? -1} onChange={p.setThrottle} options={DETENTS} />}
          <div className="row">
            <button className={p.running || p.cranking ? 'btn warn' : 'btn go'} onClick={() => p.setRunning(!p.running && !p.cranking)} title="Start / Stop">
              <IconPower />{p.running ? 'Stop' : p.cranking ? (p.engine.jet ? 'Starting' : 'Cranking') : 'Start'}
            </button>
            {p.yank && !p.running && <button className="btn" onClick={p.yank} title="One pull by hand; a cold engine needs a second one">Yank cord</button>}
            {!p.engine.electric && <>
              <button className="btn" onClick={p.coldStart} title={p.engine.jet ? 'Shut down and go through the whole start sequence' : 'Stop, cool down to 20 °C and start again on the starter'}>Cold start</button>
              {!p.engine.jet && <button className="btn" onClick={() => p.soak(!p.cold)} title={p.cold ? 'Bring coolant and oil up to temperature in a few seconds' : 'Cool the whole engine down to 20 °C'}>{p.cold ? 'Warm up' : 'Cold soak'}</button>}
            </>}
            <button className={`btn ${p.audioOn ? 'on' : ''}`} data-sound onClick={p.toggleAudio} aria-pressed={p.audioOn}>
              {p.audioOn ? <IconSoundOn /> : <IconSoundOff />}{p.audioOn ? 'Sound on' : 'Sound off'}
            </button>
            <input type="range" className="vol" min={0} max={1} step={0.01} value={p.volume} onChange={ev => p.setVolume(+ev.target.value)} aria-label="Volume" disabled={!p.audioOn} />
          </div>
          {gb && (
            <div className="gears" title={`${gb.label} · keys Q / E${p.engine.electric ? '' : ', N for neutral'}`}>
              <span>Gear</span>
              <Seg label="Gear" value={p.gear} onChange={p.shift} options={[...(p.engine.electric ? [] : [[0, 'N'] as [number, string]]), ...gb.ratios.map((_, i) => [i + 1, String(i + 1)] as [number, string])]} />
            </div>
          )}
        </div>
      </section>

      <section>
        <h3>Playback speed</h3>
        <Seg label="Playback speed" value={p.timeScale} onChange={p.setTimeScale} options={[[1, 'Real'], [0.25, '¼'], [0.05, '1/20'], [0.01, '1/100']]} />
        <div className="row">
          <button className={`btn icon-only ${p.paused ? 'on' : ''}`} onClick={() => p.setPaused(!p.paused)} aria-label={p.paused ? 'Resume' : 'Pause'} title={p.paused ? 'Resume (P)' : 'Pause (P)'}>
            {p.paused ? <IconPlay /> : <IconPause />}
          </button>
          <button className="btn" onClick={() => p.step(-10)} title="Back 10°"><IconStepBack />10°</button>
          <button className="btn" onClick={() => p.step(1)} title="Forward 1° (.)"><IconStepFwd />1°</button>
          <button className="btn" onClick={() => p.step(10)} title="Forward 10°"><IconStepFwd />10°</button>
        </div>
      </section>

      <section>
        <h3>Show</h3>
        <div className="checks">
          {toggle('gas', p.engine.jet ? 'Airflow and flame' : p.engine.electric ? 'Phase current glow' : 'Gas and spark')}
          {!p.engine.electric && !p.engine.rotary && !p.engine.verticalShaft && !p.engine.twoStroke && !p.engine.jet && toggle('fluids', p.engine.look.finned ? 'Oil flow' : 'Oil and coolant flow')}
          {!p.engine.rotary && !p.engine.twoStroke && !p.engine.jet && toggle('valvetrain', p.engine.electric ? 'Reduction gears' : 'Cams and springs')}
          {toggle('piping', p.engine.jet ? 'Nacelle and ducts' : p.engine.electric ? 'Inverter and HV cables' : 'Intake, exhaust and turbos')}
          {toggle('wiring', 'Wiring and hoses')}
          {toggle('stand', 'Stand and floor')}
          {toggle('bloom', 'Bloom')}
          <label className="field">
            <span>Block opacity <output className="num">{Math.round((p.view.mode === 'solid' ? 1 : p.view.block) * 100)}%</output></span>
            <input type="range" min={0} max={1} step={0.01} value={p.view.mode === 'solid' ? 1 : p.view.block} onChange={ev => p.setView({ ...p.view, mode: 'xray', block: +ev.target.value })} />
          </label>
        </div>
      </section>

      <Tuning {...p} />

      {p.engine.jet ? (
        <section>
          <h3>Bypass</h3>
          <p className="muted dock-note">{p.engine.jet.bpr} kg of air goes round the core for every kilogram through it, and makes most of the thrust. The core&apos;s compressors already reach {p.engine.jet.opr}:1, so there is nothing for a turbo to add.</p>
        </section>
      ) : p.engine.electric ? (
        <section>
          <h3>Drive unit</h3>
          <p className="muted dock-note">Electric: no induction to tune. {p.engine.electric.rotor === 'eesm' ? 'The rotor is a wound electromagnet, fed with DC through slip rings and carbon brushes: no magnets and no rare earths.' : 'Full torque from 0 rpm, the inverter limits current; above base speed it holds constant power.'}</p>
        </section>
      ) : (
      <section>
        <h3>Forced induction <span className={`tag ${stock ? '' : 'mod'}`}>{stock ? 'Stock' : 'Modified'}</span></h3>
        <select value={p.induction.kind} aria-label="Induction type" onChange={ev => {
          const kind = ev.target.value as InductionKind;
          p.setInduction({ kind, boostBar: kind === 'NA' ? 0 : p.induction.boostBar || 0.7 });
        }}>
          {INDUCTIONS.map(([k, l]) => <option key={k} value={k}>{l}{k === p.engine.stockInduction ? ' (stock)' : ''}</option>)}
        </select>
        <label className={`field ${p.induction.kind === 'NA' ? 'off' : ''}`}>
          <span>Boost target <output className="num">{p.induction.boostBar.toFixed(2)} bar</output></span>
          <input type="range" min={0} max={2.5} step={0.05} value={p.induction.boostBar} disabled={p.induction.kind === 'NA'}
            onChange={ev => p.setInduction({ ...p.induction, boostBar: +ev.target.value })} />
        </label>
        <button className="btn ghost" disabled={stock} onClick={() => p.setInduction({ kind: p.engine.stockInduction, boostBar: p.engine.stockBoostBar })}>Reset to stock</button>
      </section>
      )}
    </div>
  );
}

const BOXES: BoxId[] = ['factory', 'hothatch', 'gt', 'superbike', 'diesel', 'mower', 'custom'];

/** Test mode + gearbox, Fuel & ECU, exhaust: one tabbed section so the dock keeps its height. */
function Tuning(p: Props) {
  const [tab, setTab] = useState<'drive' | 'ecu' | 'exhaust'>('drive');
  const e = p.engine, t = p.tune, set = (patch: Partial<Tune>) => p.setTune({ ...t, ...patch });
  const brake = (
    <button className="btn" onPointerDown={ev => { ev.currentTarget.setPointerCapture(ev.pointerId); p.setBrake(true); }}
      onPointerUp={() => p.setBrake(false)} onPointerCancel={() => p.setBrake(false)} title="Hold to brake (B)">Brake <kbd>B</kbd></button>
  );
  if (e.electric) return (
    <section>
      <h3>Drivetrain <span className="tag">{e.electric.gears ? 'Road load, 2-speed' : BOX_LABEL.ev}</span></h3>
      {e.electric.soundModes && <Seg<Tune['evSound']> label="Drive sound" value={t.evSound} onChange={evSound => set({ evSound })} options={[[0, 'Comfort'], [1, 'Sport'], [2, 'Eco Pro']]} />}
      {e.electric.gears && <div className="checks two">
        <label className="chk"><input type="checkbox" checked={t.autoShift} onChange={ev => set({ autoShift: ev.target.checked })} /><span>Auto-shift</span></label>
        <label className="chk"><input type="checkbox" checked={t.launchOn} onChange={ev => set({ launchOn: ev.target.checked })} /><span>Launch Control</span></label>
      </div>}
      <div className="row">{brake}</div>
      <p className="muted dock-note">{e.electric.gears ? 'Floor it from a stop: the planetary set starts in 1st (carrier held) and locks solid for 2nd.'
        : e.electric.rotor === 'eesm' ? 'Lift off and the rotor field switches off, so it coasts freely. The brake switches it back on to regenerate. Eco Pro is silent.'
        : 'The motor drives the wheels through one fixed reduction: no clutch, full torque from 0 rpm, regen on lift-off. Floor it from a stop to time 0–100 km/h.'}</p>
    </section>
  );
  if (e.jet) return (
    <section>
      <h3>Start and limits</h3>
      <Weight t={t} set={set} label="Shaft inertia" />
      <label className="chk"><input type="checkbox" checked={p.view.mountFlex} onChange={ev => p.setView({ ...p.view, mountFlex: ev.target.checked })} /><span>Mount flex</span></label>
      <p className="muted dock-note">Bleed air turns N3 through the gearbox under the fan case. Fuel and igniters at 25 % N3, valve shut at 50 %. TGT limits: {e.jet.tgt.start} °C starting, {e.jet.tgt.mct} continuous, {e.jet.tgt.toga} for five minutes, {e.jet.tgt.over} over-temperature. The start runs about three times faster than the real one.</p>
    </section>
  );
  const factory = defaultTune(e);
  const ecuStock = t.fuel === factory.fuel && t.lambda === factory.lambda && t.timing === factory.timing;
  const gb = gearboxOf(e, t);
  const stoich = FUELS[t.fuel].stoich, starters = startersOf(e);
  return (
    <section className="tuning">
      <Seg<'drive' | 'ecu' | 'exhaust'> label="Tuning page" value={tab} onChange={setTab} options={[['drive', 'Drive'], ['ecu', 'Fuel & ECU'], ['exhaust', 'Exhaust']]} />
      {tab === 'drive' && <>
        <Seg<Tune['mode']> label="Test mode" value={t.mode} onChange={mode => set({ mode })} options={[['free', 'Free rev'], ['dyno', 'Dyno brake'], ['road', 'Road load']]} />
        <Weight t={t} set={set} label="Flywheel weight" />
        {starters.length > 1 && <Seg<Tune['starter']> label="Starter" value={starterOf(e, t)} onChange={starter => set({ starter })} options={starters.map(k => [k, STARTER_LABEL[k]])} />}
        {t.mode === 'dyno' && (
          <label className="field">
            <span>Absorber holds <output className="num">{t.dynoRpm.toLocaleString('en-US')} rpm</output></span>
            <input type="range" min={Math.round(e.idle / 100) * 100} max={e.redline} step={100} value={t.dynoRpm} onChange={ev => set({ dynoRpm: +ev.target.value })} />
          </label>
        )}
        {t.mode !== 'dyno' && <>
          <select value={t.box} aria-label="Transmission" onChange={ev => {
            const box = ev.target.value as BoxId;
            set(box === 'custom' ? { box, custom: { ...(gb ?? t.custom), label: 'Custom', ratios: [...(gb ?? t.custom).ratios] } } : { box });
          }}>
            {BOXES.map(b => <option key={b} value={b}>{b === 'factory' ? `Factory: ${e.gearbox?.label ?? BOX_LABEL[defaultBox(e)]}` : BOX_LABEL[b]}</option>)}
          </select>
          {t.box === 'custom' && (
            <details className="ratios" open>
              <summary>Ratios</summary>
              <div>
                {t.custom.ratios.map((r, i) => (
                  <label key={i}><span>{i + 1}</span><input type="number" step={0.001} min={0.3} max={15} value={r}
                    onChange={ev => { const ratios = [...t.custom.ratios]; ratios[i] = Math.max(0.3, +ev.target.value || r); set({ custom: { ...t.custom, ratios } }); }} /></label>
                ))}
                <label><span>FD</span><input type="number" step={0.001} min={1} max={15} value={t.custom.final}
                  onChange={ev => set({ custom: { ...t.custom, final: Math.max(0.5, +ev.target.value || t.custom.final) } })} /></label>
              </div>
            </details>
          )}
          <div className="checks two">
            <label className="chk"><input type="checkbox" checked={p.view.mountFlex} onChange={ev => p.setView({ ...p.view, mountFlex: ev.target.checked })} /><span>Mount flex</span></label>
            {gb && t.mode === 'road' && <>
              <label className="chk"><input type="checkbox" checked={t.autoShift} onChange={ev => set({ autoShift: ev.target.checked })} /><span>Auto-shift</span></label>
              <label className="chk"><input type="checkbox" checked={t.launchOn} onChange={ev => set({ launchOn: ev.target.checked })} /><span>2-step launch</span></label>
            </>}
          </div>
          {gb && t.mode === 'road' && <>
            {t.launchOn && (
              <label className="field">
                <span>Launch rpm <output className="num">{t.launchRpm.toLocaleString('en-US')}</output></span>
                <input type="range" min={Math.round(e.idle * 1.5 / 100) * 100} max={Math.round(e.redline * 0.8 / 100) * 100} step={100} value={t.launchRpm} onChange={ev => set({ launchRpm: +ev.target.value })} />
              </label>
            )}
            <div className="row">
              {brake}
              <button className="btn" onClick={p.clutchKick} title="Kick the clutch (C)">Clutch kick <kbd>C</kbd></button>
            </div>
          </>}
        </>}
      </>}
      {tab === 'ecu' && <>
        <h3>Fuel &amp; ECU <span className={`tag ${ecuStock ? '' : 'mod'}`}>{ecuStock ? 'Stock map' : 'Modified'}</span></h3>
        {e.diesel ? (
          <p className="muted dock-note">{FUELS.diesel.label}, stoich {FUELS.diesel.stoich}:1. Compression ignition: torque follows injected fuel and boost, lean at light load, no spark to knock.</p>
        ) : <>
          <select value={t.fuel} aria-label="Fuel" onChange={ev => set({ fuel: ev.target.value as FuelId })}>
            {fuelsFor(e).map(f => <option key={f} value={f}>{FUELS[f].label} · {FUELS[f].stoich}:1</option>)}
          </select>
          <label className="field">
            <span>Target WOT λ <output className="num">{t.lambda.toFixed(2)} · AFR {(t.lambda * stoich).toFixed(1)}</output></span>
            <input type="range" min={0.72} max={1.15} step={0.01} value={t.lambda} onChange={ev => set({ lambda: +ev.target.value })} />
          </label>
          {e.glow ? <p className="muted dock-note">Glow ignition: no spark to time. The plug&apos;s heat range and the nitro content set when it lights; more nitro makes more power and runs closer to detonation.</p> : <label className="field">
            <span>Ignition timing <output className="num">{t.timing > 0 ? '+' : ''}{t.timing}° {t.timing < 0 ? 'retard' : t.timing > 0 ? 'advance' : 'MBT'}</output></span>
            <input type="range" min={-12} max={12} step={1} value={t.timing} onChange={ev => set({ timing: +ev.target.value })} />
          </label>}
          <button className="btn ghost" disabled={ecuStock} onClick={() => set({ fuel: factory.fuel, lambda: factory.lambda, timing: factory.timing })}>Reset to stock map</button>
        </>}
      </>}
      {tab === 'exhaust' && <>
        <Seg<Tune['exhaustMode']> label="Exhaust" value={t.exhaustMode} onChange={exhaustMode => set({ exhaustMode })} options={[[0, 'Stock'], [1, 'Sport'], [2, 'Straight pipe']]} />
        {e.layout === 'F' && <label className="chk"><input type="checkbox" checked={t.uel} onChange={ev => set({ uel: ev.target.checked })} /><span>Unequal-length headers (boxer rumble)</span></label>}
        {isTurbo(p.induction.kind) && (
          <div className="gears"><span>Lift-off</span><Seg<number> label="Blow-off" value={t.flutter ? 1 : 0} onChange={v => set({ flutter: v === 1 })} options={[[0, 'BOV pshh'], [1, 'Flutter']]} /></div>
        )}
        <p className="muted dock-note">Sound only: the tailpipe length, reflection and muffler change; the dyno stays the same.</p>
      </>}
    </section>
  );
}

/** Flywheel mass against standard: a light one revs and drops faster, a heavy one carries the engine along. */
function Weight({ t, set, label }: { t: Tune; set(p: Partial<Tune>): void; label: string }) {
  return (
    <label className="field">
      <span>{label} <output className="num">{t.flywheel < 0.95 ? 'Lightweight' : t.flywheel > 1.05 ? 'Heavy' : 'Standard'} · {Math.round(t.flywheel * 100)}%</output></span>
      <input type="range" min={0.4} max={2} step={0.05} value={t.flywheel} onChange={ev => set({ flywheel: +ev.target.value })} />
    </label>
  );
}
