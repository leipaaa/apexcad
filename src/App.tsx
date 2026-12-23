import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { EnginePreset, InductionConfig, SimState, Tune, ViewOptions } from './types/engine';
import { ENGINES } from './data/engines';
import { buildCylinders } from './sim/kinematics';
import { advance, gearboxOf, newSimState, shiftTo, tick } from './sim/physics';
import { isCord, starterOf } from './sim/starter';
import { LBF } from './sim/turbofan';
import { canPop, defaultTune } from './sim/drivetrain';
import { isTurbo } from './sim/dyno';
import { emitFrame } from './sim/bus';
import { decodeBuild } from './sim/shareBuild';
import { INSPECT_OFF } from './types/inspect';
import { STARTER_CODE, EngineAudio, engineVoice, type AudioSource, type ClipInfo } from './audio/engineAudio';
import EngineViewport3D, { type CameraPreset } from './scene/EngineViewport3D';
import CylinderCutaway2D from './components/CylinderCutaway2D';
import FiringOrderPanel from './components/FiringOrderPanel';
import DynoChart from './components/DynoChart';
import ControlDock, { Pedal, Seg } from './components/ControlDock';
import SceneHud from './components/SceneHud';
import { IconClose, IconExpand, IconShrink, IconSoundOn } from './components/icons';
import BrandLogo from './components/BrandLogo';
import EngineSelector from './components/EngineSelector';
import ValveTimingLab from './components/ValveTimingLab';
import { camRough, lopeOf } from './sim/idle';
import { startEngine, stopEngine } from './sim/cranking';
import { coldSoak } from './sim/thermals';
import TelemetryStrip from './components/TelemetryStrip';
import { MotorCutaway2D, PhasePanel } from './components/MotorPanels';
import { EcamPanel, JetCutaway2D, SHAFT, ThrustChart } from './components/JetPanels';
import { PHASE_UVW } from './sim/motor';
import { firePhase } from './sim/rotary';
import RotaryCutaway2D from './components/RotaryCutaway2D';
import ToolDrawer from './components/ToolDrawer';
import InspectPanel, { keepInspect } from './components/InspectPanel';
import ComparePanel from './components/ComparePanel';
import ScaleBadge from './components/ScaleBadge';
import CopyBuildLink from './components/CopyBuildLink';
import AudioSourcePanel from './components/AudioSourcePanel';

const stockInduction = (e: EnginePreset): InductionConfig => ({ kind: e.stockInduction, boostBar: e.stockBoostBar });
const audio = new EngineAudio();

export default function App() {
  const [shared] = useState(() => decodeBuild(location.hash));   // opened from a build link
  const [engine, setEngine] = useState<EnginePreset>(shared?.engine ?? ENGINES.find(e => e.id === 'k20c1')!);
  const cyls = useMemo(() => buildCylinders(engine), [engine]);
  const [induction, setInduction] = useState<InductionConfig>(() => shared?.induction ?? stockInduction(engine));
  const [view, setView] = useState<ViewOptions>({ mode: 'xray', gas: true, fluids: true, valvetrain: true, piping: true, wiring: true, stand: true, mountFlex: true, bloom: true, block: 0.14 });
  const [activeCyl, setActiveCyl] = useState(0);
  const [camera, setCamera] = useState<{ preset: CameraPreset; nonce: number }>({ preset: 'iso', nonce: 0 });
  const [throttle, setThrottle] = useState(0);
  const [bench, setBench] = useState(true);       // the full workbench; off = the engine alone, fullscreen
  const [audioOn, setAudioOn] = useState(false);
  const [audioFail, setAudioFail] = useState(false);
  const [volume, setVolume] = useState(0.6);
  const [tune, setTuneState] = useState<Tune>(() => shared?.tune ?? defaultTune(engine));
  const sim = useRef<SimState>(newSimState(engine));
  const [tele, setTele] = useState<SimState>(() => ({ ...sim.current }));
  const shown = useMemo(() => (bench ? view : { ...view, fluids: false }), [bench, view]);   // the coloured coolant and oil dots stay on the workbench
  const pedal = useRef(false);
  const [pedalDown, setPedalDown] = useState(false);
  const [lab, setLab] = useState(false);          // Valve Timing Lab replaces firing order + dyno
  const [headZoom, setHeadZoom] = useState(false);
  const [stress, setStress] = useState(false);
  const [camOverlay, setCamOverlay] = useState(false);
  const [hintOpen, setHintOpen] = useState(true);
  const [tool, setTool] = useState<'inspect' | 'compare' | 'audio' | null>(null);   // one drawer at a time
  const drawer = (t: NonNullable<typeof tool>) => ({ open: tool === t, setOpen: (v: boolean) => setTool(v ? t : null) });
  const [inspect, setInspect] = useState(INSPECT_OFF);
  const [rival, setRival] = useState<EnginePreset | null>(null);
  const [audioSource, setAudioSource] = useState<AudioSource>('synth');
  const [clips, setClips] = useState<ClipInfo[]>([]);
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
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now;
      const L = live.current, s = sim.current;
      s.pedal = pedal.current ? 1 : L.throttle;
      tick(s, L.engine, L.induction, L.cyls, dt, L.tune);
      // the physics runs in fixed steps; show the crank where it is by now, so it turns evenly at any refresh rate
      const at = s.theta, ahead = s.paused || s.w || s.starter ? 0 : s.rpm * 6 * s.acc * s.timeScale;
      s.theta = (at + ahead) % 720;
      emitFrame(s, dt);
      if (L.audioOn) {
        const turbo = isTurbo(L.induction.kind), on = s.running ? 1 : 0, slow = s.paused ? 0 : s.timeScale;
        audio.set({
          targetRpm: s.paused || s.w < 0 ? 0 : s.rpm * s.timeScale, theta: s.theta, throttle: s.throttle * on, load: Math.max(s.throttle, 0.1) * on,
          boostBar: s.boostBar, turbo: turbo ? 1 : 0, turboSpeed: turbo ? Math.min(1.2, Math.max(0, s.boostBar) / Math.max(0.4, L.induction.boostBar)) : 0,
          scType: ({ 'roots-sc': 1, 'centrifugal-sc': 2, 'twin-screw-sc': 3 } as Record<string, number>)[L.induction.kind] ?? 0, evMode: L.tune.evSound, scLevel: L.induction.boostBar,
          revLimiterCut: s.limiter ? 1 : 0, exhaustMode: L.tune.exhaustMode, uelEnabled: L.tune.uel ? 1 : 0, vtec: s.vtec ? 1 : 0,
          regen: s.torqueNm < -1 ? 1 : 0, torque: Math.abs(s.torqueNm) / L.engine.peakNm, vol: L.volume * Math.min(1, 0.4 + s.timeScale),
          bov: s.bovEvent, bovMode: L.tune.flutter ? 1 : 0, knock: s.knock, shiftCut: s.shiftT > 0 ? 1 : 0, shiftPop: s.shiftPop,
          popOk: canPop(s, L.engine) ? 1 : 0, drag: s.gear > 0 && s.shiftT <= 0 && s.clutchT <= 0 ? s.gear / (gearboxOf(L.engine, L.tune)?.ratios.length ?? s.gear) : 0,
          crackleHeat: Math.min(1, Math.max(0, (s.headerC - 300) / 600)), lambda: s.lambda,
          lope: lopeOf(L.engine, L.tune.cam), starter: s.starter ? 1 : 0, burn: s.burn, stKind: STARTER_CODE[starterOf(L.engine, L.tune)], pinion: s.pinion, cord: s.cord, startEvt: s.startEvt,
          ...(s.jet ? { n1: s.jet.n1 / 100 * slow, n2: s.jet.n2 / 100 * slow, n3: s.jet.n3 / 100 * slow, duct: s.jet.duct / 38, sav: s.jet.sav ? 1 : 0, lit: s.jet.lit } : null), exAdv: s.exAdv, inAdv: s.inAdv, evLock: s.evLock,
        });
      }
      s.theta = at;
      teleT += dt;
      if (teleT > 0.08) { teleT = 0; setTele({ ...s }); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // per-engine audio schedule: firing angles in order, each routed to its bank's exhaust
  const pushAudioEngine = useCallback(() => {
    audio.setEngine(engineVoice(engine, cyls, tune.cam), engine.displacementCc);
  }, [cyls, engine, tune.cam]);
  useEffect(() => { if (audioOn) pushAudioEngine(); }, [audioOn, pushAudioEngine]);

  const toggleAudio = async () => {
    setAudioFail(false);
    if (audioOn) { audio.suspend(); setAudioOn(false); return; }
    try { await audio.start(); setAudioOn(true); } catch (err) { console.warn('audio unavailable', err); setAudioFail(true); }
  };
  // browsers allow sound only after a click, tap or key press: the first one turns it on, unless it is on a sound button, which decides for itself
  useEffect(() => {
    const kinds = ['pointerdown', 'pointerup', 'keydown'] as const;
    const stop = () => { for (const k of kinds) removeEventListener(k, first, true); };
    const first = (ev: Event) => {
      if (ev instanceof KeyboardEvent && !['Space', 'ArrowUp', 'KeyE'].includes(ev.code)) return;
      if ((ev.target as Element).closest?.('[data-sound]')) return stop();
      if (navigator.userActivation && !navigator.userActivation.isActive) return;      // a finger going down does not count yet, lifting it does
      stop(); audio.start().then(() => setAudioOn(true), err => console.warn('audio unavailable', err));
    };
    for (const k of kinds) addEventListener(k, first, true);
    return stop;
  }, []);

  /** Workbench ↔ fullscreen scene. The camera frames the engine again for the new shape of the view. */
  const full = useRef(false);
  const setFull = useCallback((on: boolean) => {
    if (full.current === on) return;
    full.current = on; setBench(!on); setTool(null); setCamera(c => ({ preset: 'iso', nonce: c.nonce + 1 }));
    // iPhones and some embedded pages have no real fullscreen: the scene then fills the browser window instead
    if (on) document.documentElement.requestFullscreen?.().then(() => { if (!full.current) return document.exitFullscreen(); }).catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);
  // Esc in real fullscreen never reaches the page as a key, the browser just leaves
  useEffect(() => {
    const left = () => { if (!document.fullscreenElement) setFull(false); };
    document.addEventListener('fullscreenchange', left);
    return () => document.removeEventListener('fullscreenchange', left);
  }, [setFull]);

  const selectEngine = (e: EnginePreset, keepCamera = false) => {
    const prev = sim.current;
    sim.current = { ...newSimState(e), timeScale: prev.timeScale };
    setEngine(e); setInduction(stockInduction(e)); setActiveCyl(0); setThrottle(0); setTune(defaultTune(e));
    setInspect(v => keepInspect(v, e)); setRival(r => (r === e ? null : r));
    if (!keepCamera) setCamera(c => ({ preset: 'iso', nonce: c.nonce + 1 }));
  };
  // a build link opened in this tab changes only the hash; a broken one is ignored
  useEffect(() => {
    const load = () => {
      const b = decodeBuild(location.hash);
      // render at once, as a click does: no frame may see the new sim state with the old engine's views
      if (b) flushSync(() => { selectEngine(b.engine); setInduction(b.induction); setTune(b.tune); });
    };
    addEventListener('hashchange', load);
    return () => removeEventListener('hashchange', load);
  }, []);
  const pick = (i: number) => { setActiveCyl(i); sim.current.activeCyl = i; };

  // keyboard: hold Space for full throttle, ↑/↓ nudge the throttle, P pause, . step
  useEffect(() => {
    let tabbing = false;   // Space presses the control a keyboard user has tabbed to; after a mouse click it still revs
    const pointer = () => { tabbing = false; };
    const down = (ev: KeyboardEvent) => {
      if (ev.key === 'Tab') tabbing = true;
      const el = ev.target as HTMLInputElement;
      if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || el.closest?.('[aria-modal]')) return;
      if (el.tagName === 'SELECT' || (el.type === 'range' && ev.code.startsWith('Arrow'))) return;
      // typing in a box is not a shortcut
      if (el.matches?.('input:not([type=range], [type=checkbox])') || (tabbing && ev.code === 'Space' && el.matches?.('button:not(.pedal), input, summary'))) return;
      if (ev.code === 'Space') { if (!ev.repeat) setPedal(true); ev.preventDefault(); }
      if (ev.code === 'ArrowUp') setThrottle(t => Math.min(1, t + 0.05));
      if (ev.code === 'ArrowDown') setThrottle(t => Math.max(0, t - 0.05));
      if (ev.code === 'KeyF' && !ev.repeat) setFull(!full.current);
      if (ev.code === 'Escape') setFull(false);
      if (ev.code === 'KeyP') sim.current.paused = !sim.current.paused;
      if (ev.code === 'KeyE') shift(sim.current.gear + 1);
      if (ev.code === 'KeyQ') shift(sim.current.gear - 1);
      if (ev.code === 'KeyN') shift(0);
      if (ev.code === 'KeyC') sim.current.clutchT = 0.3;
      if (ev.code === 'KeyB') sim.current.brake = true;
      if (ev.code === 'Period') { sim.current.paused = true; advance(sim.current, live.current.cyls, 1); }
    };
    const up = (ev: KeyboardEvent) => { if (ev.code === 'Space') setPedal(false); if (ev.code === 'KeyB') sim.current.brake = false; };
    const lost = () => { setPedal(false); sim.current.brake = false; };   // no keyup arrives once the window has lost focus
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', lost); addEventListener('pointerdown', pointer);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', lost); removeEventListener('pointerdown', pointer); };
  }, [setPedal, shift, setFull]);

  const e = engine;
  const showLab = lab && !!e.cam;
  const labTabs = e.cam && <Seg label="Side panel" value={showLab ? 'lab' : 'run'} onChange={v => setLab(v === 'lab')} options={[['run', 'Firing + dyno'], ['lab', 'Valve timing']]} />;
  /** Look straight down the camshafts; the solid and wire modes would hide them behind the covers. */
  const lockCamera = () => {
    // a vertical crank has its timing end facing the floor, so the floor has to go
    setView(v => ({ ...v, valvetrain: true, stand: v.stand && !e.verticalShaft, mode: v.mode === 'open' ? 'open' : 'xray' }));
    setCamera(c => ({ preset: 'cam', nonce: c.nonce + 1 }));
  };
  const fmtRpm = (n: number) => n.toLocaleString('en-US');
  const nextRotor = e.rotary ? e.firingOrder[(e.firingOrder.indexOf(activeCyl + 1) + 1) % e.cylinders] - 1 : 0;
  const specs: [string, string][] = e.jet ? [
    ['Layout', e.configLabel],
    ['Fan', `${(e.jet.fanMm / 1000).toFixed(2)} m (118 in), ${e.jet.blades} wide-chord blades`],
    ['Core', `${e.jet.stages.ipc} IPC + ${e.jet.stages.hpc} HPC, ${e.jet.stages.hpt} HPT, ${e.jet.stages.ipt} IPT, ${e.jet.stages.lpt} LPT`],
    ['Pressure ratio', `${e.jet.opr}:1`],
    ['Bypass / airflow', `${e.jet.bpr}:1 · ${fmtRpm(e.jet.airKgS)} kg/s`],
    ['Length / dry weight', `${fmtRpm(e.jet.lengthMm)} mm · ${fmtRpm(e.jet.dryKg)} kg`],
    ['Shafts at 100 %', `${e.jet.n100.map(fmtRpm).join(' / ')} rpm`],
    ['Take-off thrust', `${e.jet.thrustKn} kN (${fmtRpm(Math.round(e.jet.thrustKn * LBF / 100) * 100)} lbf)`],
  ] : e.electric ? [
    ['Type', e.electric.type],
    ['Poles / slots', `${e.electric.poles} / ${e.electric.slots}`],
    ['Max speed', `${fmtRpm(e.electric.maxRpm)} rpm`],
    ...(e.electric.rear && e.electric.front ? [
      ['Rear axle', `${e.electric.rear.kw} kW · ${e.electric.rear.nm} Nm · ${e.electric.gears ? `2-speed ${e.electric.gears.map(g => g.toFixed(2)).join(' / ')}` : `${e.electric.rear.ratio}:1`}`],
      ['Front axle', `${e.electric.front.kw} kW · ${e.electric.front.nm} Nm · ${e.electric.front.ratio}:1`],
    ] as [string, string][] : [['Reduction', `${e.electric.gearRatio}:1 single speed`] as [string, string]]),
    ['Pack', `${e.electric.volts} V nominal`],
    ['Peak power', `${Math.round(e.peakHp * 0.7457)} kW (${e.peakHp} hp) @ ${fmtRpm(e.peakHpRpm)}`],
    ['Peak torque', `${e.peakNm} Nm, 0–${fmtRpm(e.peakNmRpm[1])}`],
  ] : e.rotary ? [
    ['Layout', e.configLabel],
    ['Displacement', `${e.displacementCc.toLocaleString('en-US')} cc (${e.cylinders} × ${e.displacementCc / e.cylinders})`],
    ['Rotor', `R ${e.rotary.genRadiusMm} · e ${e.rotary.eccMm} · ${e.rotary.widthMm} mm wide`],
    ['Compression', `${e.compression.toFixed(1)}:1`],
    ['Ports', e.rotary.peripheral ? 'Peripheral intake and exhaust' : 'Side intake, peripheral exhaust'],
    ['Ignition', `${e.rotary.plugs ?? 2} plugs per rotor`],
    ...(e.cylinders > 2 ? [['Firing order', e.firingOrder.join('–')] as [string, string]] : []),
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
    <div className={bench ? 'app' : 'app scene'}>
      <header>
        <h1 className="logo" aria-label="ApexCAD">Apex<b>CAD</b></h1>
        <EngineSelector engine={e} onSelect={selectEngine} />
        {bench && <><dl className="specs">
          {specs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        <div className="tools">
          <ToolDrawer label="Compare" title="Compare engines" active={!!rival} {...drawer('compare')}>
            <ComparePanel engine={e} rival={rival} setRival={r => { setRival(r); if (r) setLab(false); }} />
          </ToolDrawer>
          <ToolDrawer label="Sound source" title="Sound source" active={audioSource === 'clip'} {...drawer('audio')}>
            <AudioSourcePanel engine={e} source={audioSource} setSource={s => { audio.setSource(s); setAudioSource(s); }} clips={clips} onClips={setClips}
              addClip={(f, rpm) => audio.addClip(f, rpm)} removeClip={i => audio.removeClip(i)} setClipRpm={(i, rpm) => audio.setClipRpm(i, rpm)} />
          </ToolDrawer>
          <CopyBuildLink engine={e} induction={induction} tune={tune} />
        </div></>}
        <button className="btn full-btn" onClick={() => setFull(bench)} title={bench ? 'Shortcut: F' : 'Shortcut: Esc or F'}>
          {bench ? <><IconExpand />Fullscreen</> : <><IconShrink />Exit fullscreen<kbd className="kbd-desk">Esc</kbd></>}
        </button>
      </header>

      <main>
        <div className="panel view3d">
          <EngineViewport3D engine={e} cyls={cyls} induction={induction} view={shown} activeCyl={activeCyl} camera={camera} inspect={inspect} starter={starterOf(e, tune)} onPickCylinder={pick} clean={!bench} />
          {bench && <><div className="vp-top">
            {e.jet ? (
              <div className="overlay-legend" aria-label="Shaft colours">
                <span><i style={{ background: SHAFT.n1 }} />N1 fan + LPT</span><span><i style={{ background: SHAFT.n2 }} />N2 IPC + IPT</span><span><i style={{ background: SHAFT.n3 }} />N3 HPC + HPT</span>
              </div>
            ) : e.electric ? (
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
              <Seg<CameraPreset | ''> label="Camera" value="" onChange={v => (v === 'cam' && !e.jet ? lockCamera() : v && setCamera(c => ({ preset: v, nonce: c.nonce + 1 })))}
                options={[['iso', 'Iso'], ['front', 'Front'], ['side', 'Side'], ['top', 'Top'], ['cyl', e.jet ? 'Core' : e.electric ? 'Rotor' : e.rotary ? `Rotor ${activeCyl + 1}` : `Cyl ${activeCyl + 1}`],
                  ...(e.jet ? [['cam', 'Gearbox'] as [CameraPreset, string]] : e.cam ? [['cam', 'Cams'] as [CameraPreset, string]] : e.electric?.gears ? [['cam', 'Gearset'] as [CameraPreset, string]] : e.electric?.rotor === 'eesm' ? [['cam', 'Rings'] as [CameraPreset, string]] : []), ...(e.jet || e.electric ? [] : [['starter', 'Starter'] as [CameraPreset, string]])]} />
            </div>
          </div>
          <ToolDrawer label="Inspect" title="Inspect" {...drawer('inspect')}><InspectPanel engine={e} value={inspect} onChange={setInspect} /></ToolDrawer>
          {hintOpen && (
            <div className="hint" role="note">
              <p>Hold <kbd className="kbd-desk">Space</kbd><span className="kbd-desk"> or </span>the pedal {e.jet ? 'for TOGA, or pick a lever detent. The fan takes about six seconds to spool up.' : <>to {e.electric ? e.electric.rotor === 'eesm' ? 'accelerate. Let go to coast, hold B to regen.' : 'accelerate. Let go to regen-brake.' : e.rotary ? 'rev. Q / E shift gears.' : 'rev. Tap any cylinder to inspect it.'}</>}</p>
              {!audioOn && <button className="btn on" data-sound onClick={toggleAudio}><IconSoundOn />Turn on sound</button>}
              <button className="btn icon-only ghost" onClick={() => setHintOpen(false)} aria-label="Dismiss"><IconClose /></button>
            </div>
          )}
          {e.eras && (
            <div className="era"><span>{e.jet ? 'Variant' : 'Spec'}</span>
              <Seg label="Era" value={e.eraLabel!} onChange={v => selectEngine(e.eras!.find(x => x.eraLabel === v)!, true)} options={(e.jet ? e.eras : [...e.eras].reverse()).map(x => [x.eraLabel!, x.jet ? `${x.eraLabel} · ${x.car.replace('Airbus ', '')}` : `${x.eraLabel} · ${x.peakHp} bhp`])} />
            </div>
          )}
          <div className="overlay-hint">Drag to orbit · right-drag to pan · scroll to zoom{e.verticalShaft ? ' · vertical crankshaft, as fitted to the mower' : ''}</div>
          {e.id === 'b2104' && <ScaleBadge engine={e} />}</>}
        </div>
        {bench && <div className={`side ${showLab ? 'with-lab' : stress && !e.electric && !e.rotary && !e.jet ? 'with-stress' : ''}`}>
          {e.jet ? (
            <>
              <div className="panel cut">
                <div className="panel-h"><h2>Brayton cycle</h2><span>axial section, live pressure and temperature</span></div>
                <JetCutaway2D engine={e} />
              </div>
              <div className="panel cut">
                <div className="panel-h"><h2>Engine gauges</h2><span>green dot: where the lever sends N1</span></div>
                <EcamPanel engine={e} />
              </div>
            </>
          ) : e.electric ? (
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
                <div className="panel-h"><h2>Rotor {activeCyl + 1} section</h2><span>rotor turns at ⅓ shaft speed</span>
                  {e.cylinders > 2 && <div className="panel-tools"><Seg label="Rotor" value={activeCyl} onChange={pick} options={cyls.map(c => [c.index, String(c.number)] as [number, string])} /></div>}</div>
                <RotaryCutaway2D engine={e} rotor={activeCyl} />
              </div>
              <div className="panel fo">
                <div className="panel-h"><h2>Rotor {nextRotor + 1} section</h2><span>fires {((firePhase(e.rotary, nextRotor) - firePhase(e.rotary, activeCyl)) % 360 + 360) % 360}° later</span></div>
                <RotaryCutaway2D engine={e} rotor={nextRotor} />
              </div>
            </>
          ) : (
            <>
              <div className="panel cut">
                <div className="panel-h"><h2>Cylinder {activeCyl + 1} cutaway</h2><span>synced to the crank</span>
                  <div className="panel-tools">
                    <button className={`btn ${stress ? 'on' : ''}`} aria-pressed={stress} onClick={() => setStress(!stress)} title="Show the forces on the piston and rod">Stress<span className="w"> vectors</span></button>
                    {e.cam && <><button className={`btn ${headZoom ? 'on' : ''}`} aria-pressed={headZoom} onClick={() => setHeadZoom(!headZoom)}>Zoom<span className="w"> to valves</span></button>
                    {!showLab && <button className="btn to-lab" onClick={() => setLab(true)}>Valve timing</button>}</>}
                  </div>
                </div>
                <CylinderCutaway2D engine={e} cyls={cyls} activeCyl={activeCyl} zoom={headZoom} stress={stress} rough={camRough(e, tune.cam)} />
              </div>
              {showLab && tele.cams ? (
                <div className="panel labp">
                  <div className="panel-h"><h2>Valve timing lab</h2><span>cylinder {activeCyl + 1}</span><div className="panel-tools">{labTabs}</div></div>
                  <ValveTimingLab engine={e} cyls={cyls} activeCyl={activeCyl} induction={induction} s={tele} cam={tune.cam} setCam={cam => setTune({ ...live.current.tune, cam })}
                    overlay={camOverlay} setOverlay={setCamOverlay} lockCamera={lockCamera} />
                </div>
              ) : <div className="panel fo">
                <div className="panel-h"><h2 title={e.firingOrder.join('–')}>Firing order <span className="num fo-seq">{e.firingOrder.join('–')}</span></h2><span>{e.firingIntervals ? `odd-fire, ${[...new Set(e.firingIntervals)].join('° / ')}° gaps` : `even fire, every ${((e.twoStroke ? 360 : 720) / e.cylinders).toFixed(0)}°`}</span>{labTabs && <div className="panel-tools">{labTabs}</div>}</div>
                <FiringOrderPanel engine={e} cyls={cyls} activeCyl={activeCyl} onPick={pick} />
              </div>}
            </>
          )}
          {!showLab && <div className="panel dyno">
            <div className="panel-h"><BrandLogo engine={e} size={18} /><h2>{e.jet ? 'Thrust' : 'Dyno'}</h2><span>{e.jet ? `${e.name} ${e.eraLabel}, dashed line is the other rating` : rival ? `${e.name}, dashed line is ${rival.name}` : e.electric ? (e.electric.front ? 'both motors, against rear rotor speed' : 'motor shaft, before the 9:1 gear') : `${e.name}, dashed line is stock`}</span></div>
            {e.jet ? <ThrustChart engine={e} /> : <DynoChart engine={e} induction={induction} cam={tune.cam} rival={rival?.jet ? null : rival} />}
          </div>}
        </div>}
      </main>

      {!bench && <SceneHud unit={e.jet ? 'rpm · fan' : 'rpm'} gear={tele.gear} audioOn={audioOn} toggleAudio={toggleAudio} pedalDown={pedalDown} setPedal={setPedal} />}
      {bench && <><TelemetryStrip engine={e} s={tele} tune={tune} induction={induction} />
      <ControlDock
        engine={e}
        throttle={throttle} setThrottle={setThrottle} setPedal={setPedal} pedalDown={pedalDown}
        timeScale={tele.timeScale} setTimeScale={v => { sim.current.timeScale = v; }}
        paused={tele.paused} setPaused={v => { sim.current.paused = v; }}
        step={deg => { sim.current.paused = true; advance(sim.current, cyls, deg + 720); }}
        running={tele.running} cranking={tele.starter || tele.restart} setRunning={v => (v ? startEngine(sim.current, e, live.current.tune) : stopEngine(sim.current))}
        yank={isCord(starterOf(e, tune)) ? () => startEngine(sim.current, e, live.current.tune, true) : undefined}
        cold={tele.coolantC < 60 && !tele.warming}
        coldStart={() => { const s = sim.current; coldSoak(s); stopEngine(s); s.restart = true; }}
        soak={cold => { if (cold) coldSoak(sim.current); else sim.current.warming = true; }}
        view={view} setView={setView}
        induction={induction} setInduction={setInduction}
        gear={tele.gear} shift={shift}
        tune={tune} setTune={setTune} setBrake={d => { sim.current.brake = d; }} clutchKick={() => { sim.current.clutchT = 0.3; }}
        audioOn={audioOn} toggleAudio={toggleAudio} volume={volume} setVolume={setVolume}
      /></>}
      {audioFail && <p className="toast" role="alert">Sound could not start. Check that this browser allows audio, then try again.</p>}
      {bench && <div className="mobile-drive">
        <span className="num">{Math.round(tele.rpm).toLocaleString('en-US')}<small> rpm</small></span>
        <button className={`btn icon-only ${audioOn ? 'on' : ''}`} data-sound onClick={toggleAudio} aria-label={audioOn ? 'Sound off' : 'Sound on'}><IconSoundOn /></button>
        {gearboxOf(e, tune) && (
          <span className="m-gear">
            <button className="btn icon-only" onClick={() => shift(sim.current.gear - 1)} aria-label="Shift down">−</button>
            <b className="num" aria-label="Gear">{tele.gear || 'N'}</b>
            <button className="btn icon-only" onClick={() => shift(sim.current.gear + 1)} aria-label="Shift up">+</button>
          </span>
        )}
        <Pedal down={pedalDown} setPedal={setPedal} compact />
      </div>}
    </div>
  );
}
