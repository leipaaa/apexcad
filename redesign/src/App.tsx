import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EnginePreset, InductionConfig, SimState, Tune, ViewOptions } from './types/engine';
import { ENGINES } from './data/engines';
import { buildCylinders } from './sim/kinematics';
import { advance, gearboxOf, newSimState, shiftTo, stepPhysics } from './sim/physics';
import { defaultTune } from './sim/drivetrain';
import { isTurbo } from './sim/dyno';
import { emitFrame } from './sim/bus';
import { EngineAudio, engineVoice } from './audio/engineAudio';
import EngineViewport3D, { type CameraPreset } from './scene/EngineViewport3D';
import CylinderCutaway2D from './components/CylinderCutaway2D';
import FiringOrderPanel from './components/FiringOrderPanel';
import DynoChart from './components/DynoChart';
import Garage from './components/Garage';
import HeadToHead from './components/HeadToHead';
import Tachometer from './components/Tachometer';
import ControlDock, { Pedal, Seg } from './components/ControlDock';
import { IconClose, IconSoundOff, IconSoundOn } from './components/icons';
import EngineSelector from './components/EngineSelector';
import ValveTimingLab from './components/ValveTimingLab';
import { idleLope } from './sim/valvetrain';
import TelemetryStrip from './components/TelemetryStrip';
import { MotorCutaway2D, PhasePanel } from './components/MotorPanels';
import { PHASE_UVW } from './sim/motor';
import RotaryCutaway2D from './components/RotaryCutaway2D';

const stockInduction = (e: EnginePreset): InductionConfig => ({ kind: e.stockInduction, boostBar: e.stockBoostBar });
const audio = new EngineAudio();
/** Bring the lab into view as it opens; it unfolds below the stage. */
const labIn = (el: HTMLDivElement | null) => el?.scrollIntoView({ block: 'nearest' });
const KEYS: [string, string][] = [
  ['Space', 'Hold for full throttle'], ['↑ ↓', 'Nudge the throttle'], ['Q E', 'Shift down, up'], ['N', 'Neutral'],
  ['C', 'Kick the clutch'], ['B', 'Hold to brake'], ['P', 'Pause'], ['.', 'Step 1° of crank'],
];

export default function App() {
  const [engine, setEngine] = useState<EnginePreset>(ENGINES.find(e => e.id === 'k20c1')!);
  const cyls = useMemo(() => buildCylinders(engine), [engine]);
  const [induction, setInduction] = useState<InductionConfig>(() => stockInduction(engine));
  const [view, setView] = useState<ViewOptions>({ mode: 'xray', gas: true, fluids: true, valvetrain: true, piping: true, stand: true, mountFlex: true });
  const [activeCyl, setActiveCyl] = useState(0);
  const [camera, setCamera] = useState<{ preset: CameraPreset; nonce: number }>({ preset: 'iso', nonce: 0 });
  const [throttle, setThrottle] = useState(0);
  const [audioOn, setAudioOn] = useState(false);
  const [volume, setVolume] = useState(0.6);
  const [tune, setTuneState] = useState<Tune>(() => defaultTune(engine));
  const sim = useRef<SimState>(newSimState(engine));
  const [tele, setTele] = useState<SimState>(() => ({ ...sim.current }));
  const pedal = useRef(false);
  const [pedalDown, setPedalDown] = useState(false);
  const [lab, setLab] = useState(false);          // Valve Timing Lab: a full-width row under the stage
  const [headZoom, setHeadZoom] = useState(false);
  const [camOverlay, setCamOverlay] = useState(false);
  const [hintOpen, setHintOpen] = useState(true);
  const bench = useRef<HTMLElement>(null);
  const [benchIn, setBenchIn] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([en]) => setBenchIn(en.isIntersecting), { rootMargin: '-35% 0px -35% 0px' });
    io.observe(bench.current!);
    return () => io.disconnect();
  }, []);
  const setPedal = useCallback((d: boolean) => {
    pedal.current = d; setPedalDown(d);
    if (d) setTimeout(() => setHintOpen(false), 1200);
  }, []);

  // latest values for the rAF loop without restarting it
  const live = useRef({ engine, cyls, induction, throttle, audioOn, volume, tune });
  live.current = { engine, cyls, induction, throttle, audioOn, volume, tune };
  // tune changes reach the physics loop at once, not on the next render
  const setTune = useCallback((t: Tune) => { live.current.tune = t; setTuneState(t); }, []);
  /** Shift; picking a gear outside Road load switches to it. */
  const shift = useCallback((g: number) => {
    const L = live.current;
    if (g > 0 && L.tune.mode !== 'road') setTune({ ...L.tune, mode: 'road' });
    shiftTo(sim.current, L.engine, g, live.current.tune);
  }, [setTune]);

  // ---- the single simulation loop: physics → every view (3D, cutaway, dial, dyno) → audio ----
  useEffect(() => {
    let raf = 0, last = performance.now(), teleT = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const L = live.current, s = sim.current;
      const target = pedal.current ? 1 : L.throttle;
      s.throttle += (target - s.throttle) * Math.min(1, dt * 10);
      const steps = Math.ceil(dt / 0.004);
      for (let i = 0; i < steps; i++) stepPhysics(s, L.engine, L.induction, L.cyls, dt / steps, L.tune);
      emitFrame(s, dt);
      if (L.audioOn) {
        const turbo = isTurbo(L.induction.kind), on = s.running ? 1 : 0;
        audio.set({
          targetRpm: s.paused ? 0 : s.rpm * s.timeScale, theta: s.theta, throttle: s.throttle * on, load: Math.max(s.throttle, 0.1) * on,
          boostBar: s.boostBar, turbo: turbo ? 1 : 0, turboSpeed: turbo ? Math.min(1.2, Math.max(0, s.boostBar) / Math.max(0.4, L.induction.boostBar)) : 0,
          scType: L.induction.kind === 'roots-sc' ? 1 : L.induction.kind === 'centrifugal-sc' ? 2 : 0, scLevel: L.induction.boostBar,
          revLimiterCut: s.limiter ? 1 : 0, exhaustMode: L.tune.exhaustMode, uelEnabled: L.tune.uel ? 1 : 0, vtec: s.vtec ? 1 : 0,
          regen: s.torqueNm < -1 ? 1 : 0, torque: Math.abs(s.torqueNm) / L.engine.peakNm, vol: L.volume * Math.min(1, 0.4 + s.timeScale),
          bov: s.bovEvent, bovMode: L.tune.flutter ? 1 : 0, knock: s.knock, shiftCut: s.shiftT > 0 ? 1 : 0, shiftPop: s.shiftPop,
          crackleHeat: Math.min(1, Math.max(0, (s.headerC - 300) / 600)), lambda: s.lambda,
          lope: idleLope(L.engine, L.tune.cam),
        });
      }
      teleT += dt;
      if (teleT > 0.08) { teleT = 0; setTele({ ...s }); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // per-engine audio schedule: firing angles in order, each routed to its bank's exhaust
  const pushAudioEngine = useCallback(() => {
    audio.setEngine(engineVoice(engine, cyls), engine.displacementCc);
  }, [cyls, engine]);
  useEffect(() => { if (audioOn) pushAudioEngine(); }, [audioOn, pushAudioEngine]);

  const toggleAudio = async () => {
    if (audioOn) { audio.suspend(); setAudioOn(false); return; }
    try { await audio.start(); setAudioOn(true); } catch (err) { console.warn('audio unavailable', err); }
  };

  const selectEngine = useCallback((e: EnginePreset) => {
    const prev = sim.current;
    sim.current = { ...newSimState(e), timeScale: prev.timeScale };
    setEngine(e); setInduction(stockInduction(e)); setActiveCyl(0); setThrottle(0); setTune(defaultTune(e));
    setCamera(c => ({ preset: 'iso', nonce: c.nonce + 1 }));
  }, [setTune]);
  const goToBench = useCallback(() => {
    bench.current!.scrollIntoView();
    bench.current!.focus({ preventScroll: true });
  }, []);
  const loadOnBench = useCallback((e: EnginePreset) => {
    if (e.id !== live.current.engine.id) selectEngine(e);
    goToBench();
  }, [selectEngine, goToBench]);
  const setRunning = (v: boolean) => { sim.current.running = v; if (v && sim.current.rpm < engine.idle * 0.5) sim.current.rpm = engine.idle * 0.6; };
  const fireUp = () => { if (!audioOn) toggleAudio(); setRunning(true); goToBench(); };
  const pick = (i: number) => { setActiveCyl(i); sim.current.activeCyl = i; };

  // keyboard: hold Space for full throttle, ↑/↓ nudge the throttle, P pause, . step
  useEffect(() => {
    // Shortcuts belong to the bench: they work while it holds focus, or fills the screen with nothing focused.
    const armed = () => {
      const b = bench.current!, a = document.activeElement;
      if (b.contains(a)) return true;
      const r = b.getBoundingClientRect(), mid = innerHeight / 2;
      return a === document.body && r.top < mid && r.bottom > mid;
    };
    let tabbing = false; // keyboard users press Space on the focused control; after a mouse click Space still revs
    const pointer = () => { tabbing = false; };
    const down = (ev: KeyboardEvent) => {
      if (ev.key === 'Tab') tabbing = true;
      const el = ev.target as HTMLElement;
      if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || !armed()) return;
      if (el.matches('select, input[type=number]') || (tabbing && ev.code === 'Space' && el.matches('button, input, summary'))) return;
      if (ev.code.startsWith('Arrow') && (el === document.body || el.matches('input'))) return;
      if (ev.code === 'ArrowUp' || ev.code === 'ArrowDown') ev.preventDefault();
      if (ev.code === 'Space') { if (!ev.repeat) setPedal(true); ev.preventDefault(); }
      if (ev.code === 'ArrowUp') setThrottle(t => Math.min(1, t + 0.05));
      if (ev.code === 'ArrowDown') setThrottle(t => Math.max(0, t - 0.05));
      if (ev.code === 'KeyP') sim.current.paused = !sim.current.paused;
      if (ev.code === 'KeyE') shift(sim.current.gear + 1);
      if (ev.code === 'KeyQ') shift(sim.current.gear - 1);
      if (ev.code === 'KeyN') shift(0);
      if (ev.code === 'KeyC') sim.current.clutchT = 0.3;
      if (ev.code === 'KeyB') sim.current.brake = true;
      if (ev.code === 'Period') { sim.current.paused = true; advance(sim.current, live.current.cyls, 1); }
    };
    const up = (ev: KeyboardEvent) => { if (ev.code === 'Space') setPedal(false); if (ev.code === 'KeyB') sim.current.brake = false; };
    const lost = () => { setPedal(false); sim.current.brake = false; };
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', lost); addEventListener('pointerdown', pointer);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', lost); removeEventListener('pointerdown', pointer); };
  }, [setPedal, shift]);

  const e = engine;
  const showLab = lab && !!e.cam;
  /** Look straight down the camshafts; the solid and wire modes would hide them behind the covers. */
  const lockCamera = () => {
    // a vertical crank has its timing end facing the floor, so the floor has to go
    setView(v => ({ ...v, valvetrain: true, stand: v.stand && !e.verticalShaft, mode: v.mode === 'open' ? 'open' : 'xray' }));
    setCamera(c => ({ preset: 'cam', nonce: c.nonce + 1 }));
  };
  const fmtRpm = (n: number) => n.toLocaleString('en-US');
  const specs: [string, string][] = e.electric ? [
    ['Type', e.electric.type],
    ['Poles / slots', `${e.electric.poles} / ${e.electric.slots}`],
    ['Max speed', `${fmtRpm(e.electric.maxRpm)} rpm`],
    ['Reduction', `${e.electric.gearRatio}:1 single speed`],
    ['Pack', `${e.electric.volts} V nominal`],
    ['Peak power', `${Math.round(e.peakHp * 0.7457)} kW (${e.peakHp} hp) @ ${fmtRpm(e.peakHpRpm)}`],
    ['Peak torque', `${e.peakNm} Nm, 0–${fmtRpm(e.peakNmRpm[1])}`],
  ] : e.rotary ? [
    ['Layout', e.configLabel],
    ['Displacement', `${e.displacementCc.toLocaleString('en-US')} cc (2 × ${e.displacementCc / e.cylinders})`],
    ['Rotor', `R ${e.rotary.genRadiusMm} · e ${e.rotary.eccMm} · ${e.rotary.widthMm} mm wide`],
    ['Compression', `${e.compression.toFixed(1)}:1`],
    ['Ports', 'Side intake, peripheral exhaust'],
    ['Induction', e.inductionLabel],
    ['Peak power', `${e.peakHp} hp @ ${fmtRpm(e.peakHpRpm)}`],
    ['Peak torque', `${e.peakNm} Nm @ ${fmtRpm(e.peakNmRpm[0])}`],
  ] : [
    ['Layout', e.configLabel],
    ['Displacement', `${e.displacementCc.toLocaleString('en-US')} cc`],
    ['Bore × stroke', `${e.boreMm} × ${e.strokeMm} mm`],
    ['Compression', `${e.compression}:1`],
    ['Valvetrain', e.valvetrainLabel],
    ['Induction', e.inductionLabel],
    ['Peak power', `${e.peakHp.toLocaleString('en-US')} hp @ ${e.peakHpRpm.toLocaleString('en-US')}`],
    ['Peak torque', `${e.peakNm.toLocaleString('en-US')} Nm @ ${e.peakNmRpm[0] === e.peakNmRpm[1] ? e.peakNmRpm[0].toLocaleString('en-US') : `${e.peakNmRpm[0].toLocaleString('en-US')}–${e.peakNmRpm[1].toLocaleString('en-US')}`}`],
  ];
  return (
    <>
      <a className="skip" href="#bench">Skip to the bench</a>
      <header className="mast">
        <a className="logo" href="#top" aria-label="ApexCAD, back to top">Apex<b>CAD</b></a>
        <nav aria-label="Sections"><a href="#bench">Bench</a><a href="#garage">Garage</a><a href="#compare">Compare</a></nav>
        <button className={`btn icon-only ${audioOn ? 'on' : ''}`} onClick={toggleAudio} aria-pressed={audioOn} aria-label="Engine sound">{audioOn ? <IconSoundOn /> : <IconSoundOff />}</button>
      </header>

      <main>
      <section className="hero wrap" id="top">
        <div className="hero-copy">
          <h1>{ENGINES.length} engines. One throttle.</h1>
          <p>From a lawn mower single to the Chiron’s W16: put a real engine on the stand, see inside it while it runs, and hear what boost, fuel and gearing do to it.</p>
          <div className="row">
            <button className="btn cta" onClick={fireUp}><IconSoundOn />Fire it up</button>
            <Pedal down={pedalDown} setPedal={setPedal} compact />
          </div>
        </div>
        <Tachometer engine={e} />
      </section>

      <section className="bench" id="bench" ref={bench} tabIndex={-1} aria-label="Test bench">
      <div className="bench-head">
        <EngineSelector engine={e} onSelect={selectEngine} />
        <dl className="specs">
          {specs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </div>

      <div className="stage">
        <div className="panel view3d">
          <EngineViewport3D engine={e} cyls={cyls} induction={induction} view={view} activeCyl={activeCyl} camera={camera} onPickCylinder={pick} />
          <div className="vp-top">
            {e.electric ? (
              <div className="overlay-legend" aria-label="Phase colours">
                {['U', 'V', 'W'].map((n, k) => <span key={n}><i style={{ background: PHASE_UVW[k] }} />Phase {n}</span>)}
              </div>
            ) : (
              <div className="overlay-legend" aria-label="Stroke colours">
                <span><i style={{ background: '#34D399' }} />Intake</span>
                <span><i style={{ background: '#F59E0B' }} />Compression</span>
                <span><i style={{ background: '#FF6B1A' }} />Power</span>
                <span><i style={{ background: '#A8A29E' }} />Exhaust</span>
              </div>
            )}
            <div className="vp-tools">
              <Seg label="Render mode" value={view.mode} onChange={m => setView({ ...view, mode: m })}
                options={[['xray', 'X-ray'], ['open', 'Open'], ['solid', 'Solid'], ['wire', 'Wire']]} />
              <div className="seg" role="group" aria-label="Move the camera">
                {([['iso', 'Iso'], ['front', 'Front'], ['side', 'Side'], ['top', 'Top'], ['cyl', e.electric || e.rotary ? 'Rotor' : `Cyl ${activeCyl + 1}`], ...(e.cam ? [['cam', 'Cams']] : [])] as [CameraPreset, string][]).map(([v, l]) =>
                  <button key={v} onClick={() => (v === 'cam' ? lockCamera() : setCamera(c => ({ preset: v, nonce: c.nonce + 1 })))}>{l}</button>)}
              </div>
            </div>
          </div>
          {hintOpen && (
            <div className="hint" role="note">
              <p>Hold <kbd className="kbd-desk">Space</kbd><span className="kbd-desk"> or </span>the pedal to {e.electric ? 'accelerate. Let go to regen-brake.' : e.rotary ? 'rev. Q / E shift gears.' : 'rev. Tap any cylinder to inspect it.'}</p>
              {!audioOn && <button className="btn on" onClick={toggleAudio}><IconSoundOn />Turn on sound</button>}
              <button className="btn icon-only ghost" onClick={() => setHintOpen(false)} aria-label="Dismiss"><IconClose /></button>
            </div>
          )}
          <div className="overlay-hint">Drag to orbit, right-drag to pan, click then scroll to zoom.{e.verticalShaft ? ' Vertical crankshaft, as fitted to the mower.' : ''}</div>
        </div>
        <div className="side">
          {e.electric ? (
            <>
              <div className="panel cut">
                <div className="panel-h"><h2>Motor cross-section</h2><span>synced to the rotor</span></div>
                <MotorCutaway2D engine={e} />
              </div>
              <div className="panel fo">
                <div className="panel-h"><h2>Phase currents</h2><span>U · V · W, one electrical turn</span></div>
                <PhasePanel engine={e} />
              </div>
            </>
          ) : e.rotary ? (
            <>
              <div className="panel cut">
                <div className="panel-h"><h2>Rotor 1 section</h2><span>rotor turns at ⅓ shaft speed</span></div>
                <RotaryCutaway2D engine={e} rotor={0} />
              </div>
              <div className="panel fo">
                <div className="panel-h"><h2>Rotor 2 section</h2><span>fires 180° after rotor 1</span></div>
                <RotaryCutaway2D engine={e} rotor={1} />
              </div>
            </>
          ) : (
            <>
              <div className="panel cut">
                <div className="panel-h"><h2>Cylinder {activeCyl + 1} cutaway</h2><span>synced to the crank</span>
                  {e.cam && <div className="panel-tools">
                    <button className={`btn ${headZoom ? 'on' : ''}`} aria-pressed={headZoom} onClick={() => setHeadZoom(!headZoom)}>Zoom to valves</button>
                    <button className={`btn ${showLab ? 'on' : ''}`} aria-expanded={showLab} onClick={() => setLab(!lab)}>Valve timing lab</button>
                  </div>}
                </div>
                <CylinderCutaway2D engine={e} cyls={cyls} activeCyl={activeCyl} zoom={headZoom} />
              </div>
              <div className="panel fo">
                <div className="panel-h"><h2>Firing order <span className="num fo-seq">{e.firingOrder.join('–')}</span></h2><span>{e.firingIntervals ? `odd-fire, ${[...new Set(e.firingIntervals)].join('° / ')}° gaps` : `even fire, every ${(720 / e.cylinders).toFixed(0)}°`}</span></div>
                <FiringOrderPanel engine={e} cyls={cyls} activeCyl={activeCyl} onPick={pick} />
              </div>
            </>
          )}
        </div>
      </div>

      {showLab && tele.cams && (
        <div className="panel labp" ref={labIn}>
          <div className="panel-h"><h2>Valve timing lab</h2><span>cylinder {activeCyl + 1}</span>
            <div className="panel-tools"><button className="btn icon-only ghost" onClick={() => setLab(false)} aria-label="Close valve timing lab"><IconClose /></button></div>
          </div>
          <ValveTimingLab engine={e} cyls={cyls} activeCyl={activeCyl} induction={induction} s={tele} cam={tune.cam} setCam={cam => setTune({ ...live.current.tune, cam })}
            overlay={camOverlay} setOverlay={setCamOverlay} lockCamera={lockCamera} />
        </div>
      )}

      <TelemetryStrip engine={e} s={tele} tune={tune} />
      <ControlDock
        engine={e}
        dyno={
          <div className="panel dyno">
            <div className="panel-h"><h2>Dyno</h2><span>{e.electric ? 'motor shaft, before the 9:1 gear' : 'dashed line is stock'}</span></div>
            <DynoChart engine={e} induction={induction} cam={tune.cam} />
          </div>
        }
        throttle={throttle} setThrottle={setThrottle} setPedal={setPedal} pedalDown={pedalDown}
        timeScale={tele.timeScale} setTimeScale={v => { sim.current.timeScale = v; }}
        paused={tele.paused} setPaused={v => { sim.current.paused = v; }}
        step={deg => { sim.current.paused = true; advance(sim.current, cyls, deg + 720); }}
        running={tele.running} setRunning={setRunning}
        view={view} setView={setView}
        induction={induction} setInduction={setInduction}
        gear={tele.gear} shift={shift}
        tune={tune} setTune={setTune} setBrake={d => { sim.current.brake = d; }} clutchKick={() => { sim.current.clutchT = 0.3; }}
        audioOn={audioOn} toggleAudio={toggleAudio} volume={volume} setVolume={setVolume}
      />
      <dl className="keys" aria-label="Keyboard shortcuts">
        {KEYS.map(([k, what]) => <div key={k}><dt>{k.split(' ').map(x => <kbd key={x}>{x}</kbd>)}</dt><dd>{what}</dd></div>)}
      </dl>
      </section>

      <Garage engine={e} onLoad={loadOnBench} />
      <HeadToHead engine={e} onSelect={selectEngine} />
      </main>

      <footer className="wrap">
        <span className="logo">Apex<b>CAD</b></span>
        <p>Power, torque and dimensions follow published figures. Sound, heat and some cam data are modelled, so treat them as representative. Not affiliated with any manufacturer named here.</p>
      </footer>
      <div className={`mobile-drive ${benchIn ? '' : 'away'}`}>
        <span className="num">{Math.round(tele.rpm).toLocaleString('en-US')}<small> rpm</small></span>
        <button className={`btn icon-only ${audioOn ? 'on' : ''}`} onClick={toggleAudio} aria-label={audioOn ? 'Sound off' : 'Sound on'}><IconSoundOn /></button>
        {gearboxOf(e, tune) && (
          <span className="m-gear">
            <button className="btn icon-only" onClick={() => shift(sim.current.gear - 1)} aria-label="Shift down">−</button>
            <b className="num" aria-label="Gear">{tele.gear || 'N'}</b>
            <button className="btn icon-only" onClick={() => shift(sim.current.gear + 1)} aria-label="Shift up">+</button>
          </span>
        )}
        <Pedal down={pedalDown} setPedal={setPedal} compact />
      </div>
    </>
  );
}
