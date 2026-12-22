import { useMemo, useRef } from 'react';
import type { CamLab, CylinderGeom, EnginePreset, InductionConfig, SimState } from '../types/engine';
import { cyclePhase, pinDistance } from '../sim/kinematics';
import { sweep } from '../sim/dyno';
import { STOCK_LAB, accAt, camReport, curtain, exLobe, isStockCam, liftAt, stockSet, velAt, type Lobe } from '../sim/valvetrain';
import { FONT, SANS, useCanvas } from './useCanvas';
import { Range } from './ControlDock';

interface Props {
  engine: EnginePreset; cyls: CylinderGeom[]; activeCyl: number; induction: InductionConfig;
  /** throttled sim snapshot for the numbers; the chart itself follows the sim frame */
  s: SimState;
  cam: CamLab; setCam(c: CamLab): void;
  overlay: boolean; setOverlay(v: boolean): void;
  lockCamera(): void;
}

const IN_COLOR = '#12A5BD', EX_COLOR = '#FF5A36';
const INK = '#C9C6C1', MUTED = '#9DA2A0';

/** Which side of a dead centre an event falls on: before (+) or after (−). */
const at = (deg: number, before: string, after: string) => (Math.round(deg) ? `${Math.abs(deg).toFixed(0)}° ${deg > 0 ? before : after}` : before.slice(1));
const signed = (v: number, unit: string) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}${unit}`;

export default function ValveTimingLab({ engine: e, cyls, activeCyl, induction, s: tele, cam, setCam, overlay, setOverlay, lockCamera }: Props) {
  const cyl = cyls[Math.min(activeCyl, cyls.length - 1)];
  const hover = useRef<number | null>(null);
  const plot = useRef({ pl: 0, W: 1 });

  const ref = useCanvas((g, w, h, s) => {
    if (!s.cams || w < 80 || h < 60) return;
    const pl = 30, pr = 8, pt = 16, pb = 26, W = w - pl - pr, H = h - pt - pb;
    plot.current = { pl, W };
    const inL = s.cams.in, exL = exLobe(s, cyl.index), idle = s.cams.exHi && exL !== s.cams.exHi ? s.cams.exHi : null;
    const stock = stockSet(e), modified = s.cams !== stock || cam.inPhase !== 0 || cam.exPhase !== 0;
    // axis fixed by the factory cams at the slider's top end, so a lift change reads as a taller curve
    const yMax = Math.ceil(Math.max(stock.in.peak, stock.ex.peak, stock.exHi?.peak ?? 0) * 1.27);
    const X = (p: number) => pl + (p / 720) * W, Y = (mm: number) => pt + H - (mm / yMax) * H;
    g.lineJoin = 'round'; g.lineWidth = 1; g.font = `11px ${FONT}`;

    const tick = yMax > 14 ? 5 : yMax > 7 ? 3 : 2;
    g.textAlign = 'right';
    for (let mm = 0; mm <= yMax; mm += tick) { g.strokeStyle = '#2B2E30'; g.beginPath(); g.moveTo(pl, Y(mm)); g.lineTo(pl + W, Y(mm)); g.stroke(); g.fillStyle = MUTED; g.fillText(String(mm), pl - 5, Y(mm) + 3); }
    g.textAlign = 'left'; g.fillText('mm', 4, 10);
    for (let d = 0; d <= 720; d += 180) {
      g.strokeStyle = d === 360 ? '#4A4A4A' : '#2B2E30'; g.beginPath(); g.moveTo(X(d), pt); g.lineTo(X(d), pt + H); g.stroke();
      g.fillStyle = MUTED; g.textAlign = d === 0 ? 'left' : d === 720 ? 'right' : 'center'; g.fillText(`${d}°`, X(d), pt + H + 11);
    }
    g.font = `11px ${SANS}`; g.textAlign = 'center';
    ['Power', 'Exhaust', 'Intake', 'Compression'].forEach((n, i) => g.fillText(n, X(90 + i * 180), pt + H + 22));
    g.fillText('overlap TDC', X(360), 10);

    // overlap window: both valves off their seats
    const r = camReport(e, s.cams, exL, s.inAdv, s.exAdv);
    if (r.overlap > 0) {
      g.fillStyle = 'rgba(242,242,240,0.07)'; g.fillRect(X(r.inOpen), pt, X(r.exClose) - X(r.inOpen), H);
      g.fillStyle = 'rgba(242,242,240,0.28)'; g.beginPath(); g.moveTo(X(r.inOpen), Y(0));
      for (let p = r.inOpen; p <= r.exClose; p++) g.lineTo(X(p), Y(Math.min(liftAt(inL, p + s.inAdv), liftAt(exL, p + s.exAdv))));
      g.lineTo(X(r.exClose), Y(0)); g.fill();
    }

    const curve = (f: (p: number) => number, col: string, lw: number, dash: number[] = []) => {
      g.strokeStyle = col; g.lineWidth = lw; g.setLineDash(dash); g.beginPath();
      let pen = false;
      for (let p = 0; p <= 720; p += 2) { const y = f(p); if (Number.isNaN(y)) { pen = false; continue; } if (pen) g.lineTo(X(p), y); else g.moveTo(X(p), y); pen = true; }
      g.stroke(); g.setLineDash([]);
    };
    // piston travel, scaled to the plot: top of the chart = top dead centre
    const rr = e.strokeMm / 2, top = pinDistance(0, rr, e.rodMm);
    curve(p => pt + 3 + ((top - pinDistance(p % 360, rr, e.rodMm)) / e.strokeMm) * (H - 6), '#6B6864', 1, [4, 4]);
    if (modified) { curve(p => Y(liftAt(stock.in, p + s.vvtIn)), IN_COLOR + '66', 1); curve(p => Y(liftAt(exL === s.cams!.exHi ? stock.exHi! : stock.ex, p + s.vvtEx)), EX_COLOR + '66', 1); }
    if (idle) curve(p => Y(liftAt(idle, p + s.exAdv)), EX_COLOR + '99', 1, [2, 3]);
    if (overlay) { // each trace runs ±100% of its own peak about the middle of the plot
      const mid = pt + H / 2, amp = H * 0.44;
      g.strokeStyle = '#3A3A3A'; g.beginPath(); g.moveTo(pl, mid); g.lineTo(pl + W, mid); g.stroke();
      g.fillStyle = MUTED; g.textAlign = 'left'; g.fillText('v, a: % of peak', pl + 4, mid - 4);
      for (const [L, adv, col] of [[exL, s.exAdv, EX_COLOR], [inL, s.inAdv, IN_COLOR]] as [Lobe, number, string][]) {
        const vm = peakOf(L.v), am = peakOf(L.a), up = (p: number, v: number) => (liftAt(L, p + adv) > 0 ? mid - v * amp : NaN);   // drawn only while the valve is open
        curve(p => up(p, velAt(L, p + adv) / vm), col + 'CC', 1, [6, 3]);
        curve(p => up(p, accAt(L, p + adv) / am), col + 'CC', 1, [1.5, 2.5]);
      }
    }
    curve(p => Y(liftAt(exL, p + s.exAdv)), EX_COLOR, 2);
    curve(p => Y(liftAt(inL, p + s.inAdv)), IN_COLOR, 2);

    // spark: a bolt at its real advance before firing TDC (the right-hand end of the cycle)
    if (s.running && s.sparkBtdc > 0) {
      const x = X(720 - s.sparkBtdc);
      g.strokeStyle = '#F2F2F0'; g.globalAlpha = 0.35; g.beginPath(); g.moveTo(x, pt); g.lineTo(x, pt + H); g.stroke(); g.globalAlpha = 1;
      g.fillStyle = '#F2F2F0'; g.beginPath(); for (const [dx, dy] of [[2, 0], [-4, 8], [-0.5, 8], [-2, 15], [4, 6], [0.5, 6]]) g.lineTo(x + dx, pt + 2 + dy); g.closePath(); g.fill();
      g.font = `11px ${FONT}`; g.textAlign = 'right'; g.fillStyle = INK; g.fillText(`${e.diesel ? 'inject' : 'spark'} ${s.sparkBtdc.toFixed(0)}° BTDC`, Math.min(w - 2, x + 8), 10);
    }

    // live crank cursor, with a dot on each curve
    const phi = cyclePhase(s.theta, cyl), dots = (p: number) => {
      for (const [y, col] of [[liftAt(exL, p + s.exAdv), EX_COLOR], [liftAt(inL, p + s.inAdv), IN_COLOR]] as [number, string][]) {
        g.beginPath(); g.arc(X(p), Y(y), 4, 0, Math.PI * 2); g.fillStyle = col; g.fill(); g.strokeStyle = '#131313'; g.lineWidth = 1.5; g.stroke();
      }
    };
    g.strokeStyle = '#F2F2F0'; g.lineWidth = 1.25; g.beginPath(); g.moveTo(X(phi), pt); g.lineTo(X(phi), pt + H); g.stroke(); dots(phi);

    const hp = hover.current;
    if (hp !== null) {
      g.strokeStyle = '#9DA2A0'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(hp), pt); g.lineTo(X(hp), pt + H); g.stroke(); dots(hp);
      const row = (L: Lobe, adv: number) => `${liftAt(L, hp + adv).toFixed(2)} mm` + (overlay ? `  ${velAt(L, hp + adv).toFixed(3)} mm/°  ${(accAt(L, hp + adv) * 1000).toFixed(2)} µm/°²` : '');
      const rows: [string, string | null][] = [[`${hp.toFixed(0)}° crank`, null], [row(inL, s.inAdv), IN_COLOR], [row(exL, s.exAdv), EX_COLOR]];
      g.font = `11px ${FONT}`;
      const tw = Math.max(...rows.map(q => g.measureText(q[0]).width)) + 28, tx = X(hp) + 10 + tw > w ? X(hp) - 10 - tw : X(hp) + 10;
      g.fillStyle = 'rgba(10,10,11,0.94)'; g.strokeStyle = '#333'; g.beginPath(); g.roundRect(tx, pt + 6, tw, 50, 4); g.fill(); g.stroke();
      g.textAlign = 'left';
      rows.forEach(([t, c], i) => { if (c) { g.fillStyle = c; g.fillRect(tx + 8, pt + 15 + i * 15, 7, 7); } g.fillStyle = i ? '#F2F2F0' : MUTED; g.fillText(t, tx + (c ? 20 : 8), pt + 22 + i * 15); });
    }
  });

  const set = tele.cams!, exL = exLobe(tele, cyl.index), r = camReport(e, set, exL, tele.inAdv, tele.exAdv), phi = cyclePhase(tele.theta, cyl);
  const stock = useMemo(() => sweep(e, induction), [e, induction]), cur = useMemo(() => sweep(e, induction, 120, cam), [e, induction, cam]);
  const changed = !isStockCam(cam);
  const gap = (mm: number): [string, string] => [mm.toFixed(1) + ' mm', mm <= 0 ? 'hit' : mm < 1 ? 'tight' : ''];
  const cells: [string, string, string?][] = [
    ['IVO', at(r.ivo, 'BTDC', 'ATDC')], ['IVC', at(r.ivc, 'ABDC', 'BBDC')], ['EVO', at(r.evo, 'BBDC', 'ABDC')], ['EVC', at(r.evc, 'ATDC', 'BTDC')],
    ['Overlap', `${Math.max(0, r.overlap).toFixed(0)}°`], ['LSA', `${r.lsa.toFixed(1)}°`],
    ['P-V gap, in', ...gap(tele.clearIn)],
    ['In @.050″', `${r.inDur.toFixed(0)}°`], ['Ex @.050″', `${r.exDur.toFixed(0)}°`],
    ['In max lift', `${set.in.peak.toFixed(2)} mm`], ['Ex max lift', `${exL.peak.toFixed(2)} mm`],
    ['In flow now', `${curtain(e, 'in', liftAt(set.in, phi + tele.inAdv)).toFixed(0)} mm²`], ['Ex flow now', `${curtain(e, 'ex', liftAt(exL, phi + tele.exAdv)).toFixed(0)} mm²`],
    ['P-V gap, ex', ...gap(tele.clearEx)],
  ];
  const slide = (k: keyof CamLab, label: string, min: number, max: number, step: number, txt: string) => (
    <label className="field" key={k}>
      <span>{label}<output className="num">{txt}</output></span>
      <Range min={min} max={max} step={step} value={cam[k]} aria-valuetext={txt} onChange={ev => setCam({ ...cam, [k]: +ev.target.value })} />
    </label>
  );
  const phase = (v: number) => (v ? `${signed(v, '°')} ${v > 0 ? 'adv' : 'ret'}` : '0°');
  const vvt = e.cam!.vvtIn || e.cam!.vvtEx;

  return (
    <div className="panel-body lab">
      <div className="fo-head">
        <span className="legend">
          <span><i style={{ background: IN_COLOR }} />Intake lift</span><span><i style={{ background: EX_COLOR }} />Exhaust lift</span>
          <span><i className="dash" />Piston</span>
        </span>
        <label className="chk"><input type="checkbox" checked={overlay} onChange={ev => setOverlay(ev.target.checked)} />Velocity and acceleration</label>
      </div>
      <canvas ref={ref} className="fill" role="img" aria-label="Valve lift against crank angle over 720 degrees"
        onPointerMove={ev => { const p = ((ev.nativeEvent.offsetX - plot.current.pl) / plot.current.W) * 720; hover.current = p >= 0 && p <= 720 ? p : null; }}
        onPointerLeave={() => { hover.current = null; }} />
      <div className="lab-foot">
        {overlay && <p className="lab-note">Peak, in / ex: velocity (dashed) {peakOf(set.in.v).toFixed(2)} / {peakOf(exL.v).toFixed(2)} mm/°, acceleration (dotted) {(peakOf(set.in.a) * 1000).toFixed(1)} / {(peakOf(exL.a) * 1000).toFixed(1)} µm/°²</p>}
        <dl className="cam-nums">{cells.map(([k, v, c]) => <div key={k} className={c}><dt>{k}</dt><dd className="num">{v}</dd></div>)}</dl>
        <div className="cam-sliders">
          {slide('inPhase', 'Intake phase', -25, 25, 1, phase(cam.inPhase))}
          {slide('exPhase', 'Exhaust phase', -25, 25, 1, phase(cam.exPhase))}
          {slide('lift', 'Lift', 0.7, 1.25, 0.01, `${cam.lift.toFixed(2)}×`)}
          {slide('inDur', 'Intake duration', -30, 30, 1, signed(cam.inDur, '°') || '0°')}
          {slide('exDur', 'Exhaust duration', -30, 30, 1, signed(cam.exDur, '°') || '0°')}
          <div className="row"><button className="btn" onClick={lockCamera}>Lock to camshaft</button><button className="btn" disabled={!changed} onClick={() => setCam(STOCK_LAB)}>Reset</button></div>
        </div>
        <p className="lab-note">
          Peak <b className="num strong">{cur.maxHp.toFixed(0)} hp</b> · <b className="num strong">{cur.maxNm.toFixed(0)} Nm</b>
          {changed && <> ({signed(Math.round(cur.maxHp - stock.maxHp), ' hp')}, {signed(Math.round(cur.maxNm - stock.maxNm), ' Nm')} vs factory cams)</>}
          {vvt && <> · Phasers now: {e.cam!.vvtIn && `in ${signed(Math.round(tele.vvtIn), '°')}`}{e.cam!.vvtIn && e.cam!.vvtEx && ', '}{e.cam!.vvtEx && `ex ${signed(Math.round(tele.vvtEx), '°')}`}</>}
          {set.capped && <> · <b className="warn-ink">Lift capped: a taller lobe would come to a point on this flat bucket</b></>}
          {e.cam!.est && <> · Cam figures are estimates</>}
        </p>
      </div>
    </div>
  );
}
const peakOf = (v: number[]) => v.reduce((m, x) => Math.max(m, Math.abs(x)), 1e-9);
