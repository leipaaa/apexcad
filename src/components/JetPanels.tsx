import { useMemo } from 'react';
import type { EnginePreset } from '../types/engine';
import { DETENTS, LBF, detentOf, n1For, newJet, stations, thrustAt } from '../sim/turbofan';
import { FONT, SANS, useCanvas } from './useCanvas';

/** Shaft colours, the same in the 3D view: LP / fan cyan, IP amber, HP red-orange. */
export const SHAFT = { n1: '#22D3EE', n2: '#F59E0B', n3: '#FF5A2B' } as const;

/** Gas colour by temperature: cold blue, through the compressor's violet, to combustor white. */
function heat(c: number) {
  const stops: [number, number, number, number][] = [[0, 56, 110, 190], [250, 110, 100, 190], [550, 190, 80, 90], [900, 255, 107, 26], [1300, 255, 190, 80], [1800, 255, 244, 224]];
  let i = 0; while (i < stops.length - 2 && c > stops[i + 1][0]) i++;
  const [a, b] = [stops[i], stops[i + 1]], t = Math.max(0, Math.min(1, (c - a[0]) / (b[0] - a[0])));
  return `rgb(${[1, 2, 3].map(k => Math.round(a[k] + (b[k] - a[k]) * t)).join(',')})`;
}

// core gas path along the axis, x and radii as fractions of the drawing (0..1 of the length, 1 = nacelle radius): inner wall, outer wall
const PATH: [number, number, number][] = [
  [0.17, 0.27, 0.47], [0.215, 0.27, 0.44], [0.24, 0.25, 0.41], [0.40, 0.29, 0.355], [0.43, 0.24, 0.31], [0.555, 0.245, 0.275], [0.58, 0.2, 0.33], [0.645, 0.21, 0.33], [0.665, 0.25, 0.32], [0.69, 0.26, 0.335], [0.745, 0.27, 0.37], [0.77, 0.27, 0.4], [0.9, 0.27, 0.49], [0.985, 0.13, 0.39],
];
const wall = (x: number, k: 1 | 2) => { let i = 0; while (i < PATH.length - 2 && x > PATH[i + 1][0]) i++; const a = PATH[i], b = PATH[i + 1], t = Math.max(0, Math.min(1, (x - a[0]) / (b[0] - a[0]))); return a[k] + (b[k] - a[k]) * t * t * (3 - 2 * t); };
const N = 90, seedX = Float32Array.from({ length: N }, (_, i) => (i * 0.618) % 1), seedR = Float32Array.from({ length: N }, (_, i) => (i * 0.377) % 1);

/** Axial section of the engine with the Brayton cycle written along it: pressure and temperature at every station, live. */
export function JetCutaway2D({ engine: e }: { engine: EnginePreset }) {
  const st = useMemo(() => stations(e, newJet(e.jet!)), [e]);
  const ref = useCanvas((g, w, h, s, dt) => {
    const q = s.jet; if (!q) return;
    stations(e, q, st);
    const j = e.jet!, m = 12, W = w - 2 * m, top = 14, foot = 50, R = Math.min((h - top - foot) / 2, W * 0.27), cy = top + R, X = (x: number) => m + x * W, Y = (r: number) => cy - r * R;
    const both = (f: (sg: 1 | -1) => void) => { f(1); f(-1); };
    // which station a place on the axis belongs to
    const tAt = (x: number) => { const k = x < 0.13 ? 0 : x < 0.225 ? 1 : x < 0.41 ? 1 + (x - 0.225) / 0.185 : x < 0.57 ? 2 + (x - 0.41) / 0.16 : x < 0.65 ? 3 + (x - 0.57) / 0.05 : x < 0.69 ? 4 + (x - 0.655) / 0.03 : x < 0.76 ? 5 + (x - 0.69) / 0.06 : 6 + (x - 0.76) / 0.15; const i = Math.max(0, Math.min(6, Math.floor(k))), f = Math.max(0, Math.min(1, k - i)); return st[i].c + (st[i + 1].c - st[i].c) * f; };
    // gas in the core, coloured by its temperature
    for (let i = 0; i < 80; i++) {
      const a = 0.17 + (i / 80) * 0.815, b = a + 0.815 / 80 + 0.001, c = tAt(a);
      g.fillStyle = heat(c); g.globalAlpha = 0.22 + 0.5 * Math.min(1, c / 900);
      both(sg => { g.beginPath(); g.moveTo(X(a), Y(sg * wall(a, 1))); g.lineTo(X(a), Y(sg * wall(a, 2))); g.lineTo(X(b), Y(sg * wall(b, 2))); g.lineTo(X(b), Y(sg * wall(b, 1))); g.fill(); });
    }
    g.globalAlpha = 1;
    // flame ring and the fuel nozzles that feed it
    if (q.lit > 0.02) both(sg => {
      const x = X(0.612), y = Y(sg * 0.265), r = R * 0.13, grd = g.createRadialGradient(x - r * 0.4, y, 0, x, y, r * 1.6);
      grd.addColorStop(0, 'rgba(255,250,235,0.95)'); grd.addColorStop(0.4, 'rgba(255,170,40,0.8)'); grd.addColorStop(1, 'rgba(255,80,20,0)');
      g.globalAlpha = q.lit * (0.8 + 0.2 * Math.random()); g.fillStyle = grd; g.beginPath(); g.ellipse(x, y, W * 0.034, r * 0.62, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
    });
    // bypass and core streaks: the cold stream carries bpr times the air
    const spd = dt * s.timeScale * (s.paused ? 0 : 1);
    for (let i = 0; i < N; i++) {
      const by = i < N * j.bpr / (1 + j.bpr), n = (by ? q.n1 : q.n3) / 100;
      seedX[i] += spd * n * (by ? 1.3 : 1); if (seedX[i] > 1) seedX[i] -= 1;
      if (n < 0.02) continue;
      const x = by ? seedX[i] * 0.78 : 0.17 + seedX[i] * 0.83, sg = i % 2 ? 1 : -1;
      const r = by ? (x < 0.2 ? 0.3 + seedR[i] * 0.6 : 0.55 + seedR[i] * 0.33 - Math.max(0, x - 0.5) * 0.12) : wall(Math.min(0.985, x), 1) + (wall(Math.min(0.985, x), 2) - wall(Math.min(0.985, x), 1)) * (0.15 + 0.7 * seedR[i]);
      g.strokeStyle = by ? '#8FD3F4' : heat(tAt(x) + 250); g.globalAlpha = 0.25 + 0.5 * n; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(X(x), Y(sg * r)); g.lineTo(X(x) - 4 - 16 * n, Y(sg * r)); g.stroke();
    }
    g.globalAlpha = 1;
    // nacelle, fan case and casings
    g.lineWidth = 2; g.strokeStyle = '#6b6e73'; g.lineJoin = 'round';
    both(sg => {
      g.fillStyle = '#1b1c1e'; g.beginPath(); g.moveTo(X(0.0), Y(sg * 0.95)); g.quadraticCurveTo(X(-0.01), Y(sg * 1), X(0.05), Y(sg * 1)); g.lineTo(X(0.5), Y(sg * 1)); g.quadraticCurveTo(X(0.7), Y(sg * 0.97), X(0.79), Y(sg * 0.79)); g.quadraticCurveTo(X(0.6), Y(sg * 0.9), X(0.22), Y(sg * 0.905)); g.lineTo(X(0.05), Y(sg * 0.905)); g.closePath(); g.fill(); g.stroke();
      // splitter and core casing
      g.beginPath(); g.moveTo(X(0.17), Y(sg * 0.49)); for (let x = 0.17; x <= 0.985; x += 0.02) g.lineTo(X(x), Y(sg * (wall(x, 2) + 0.012))); g.stroke();
      g.strokeStyle = '#46484c'; g.beginPath(); for (let x = 0.17; x <= 0.985; x += 0.02) (x === 0.17 ? g.moveTo : g.lineTo).call(g, X(x), Y(sg * wall(x, 1))); g.lineTo(X(0.999), Y(0)); g.stroke(); g.strokeStyle = '#6b6e73';
    });
    // three shafts, one inside the other: LP reaches from the last turbine to the fan
    const shaft = (x0: number, x1: number, r: number, col: string) => { g.fillStyle = col; g.globalAlpha = 0.75; g.fillRect(X(x0), Y(r), X(x1) - X(x0), 2 * r * R); g.globalAlpha = 1; };
    shaft(0.43, 0.67, 0.13, SHAFT.n3); shaft(0.24, 0.735, 0.085, SHAFT.n2); shaft(0.1, 0.89, 0.042, SHAFT.n1);
    // blade rows: a moving shimmer in the shaft's colour, still guide vanes between them in grey
    const row = (x: number, wd: number, r0: number, r1: number, col: string, a: number, blades: number, web: number) => both(sg => {
      g.fillStyle = col; g.globalAlpha = 0.6 + 0.4 * Math.abs(Math.sin((a * Math.PI / 180) * blades / 4 + x * 40));
      g.beginPath(); g.moveTo(X(x), Y(sg * r0)); g.lineTo(X(x + wd), Y(sg * r0)); g.lineTo(X(x + wd * 0.86), Y(sg * r1)); g.lineTo(X(x + wd * 0.14), Y(sg * r1)); g.fill();
      g.globalAlpha = 0.45; g.fillRect(X(x + wd * 0.3), Math.min(Y(sg * r0), Y(sg * web)), W * wd * 0.4, Math.abs(Y(r0) - Y(web))); g.globalAlpha = 1;
    });
    const vane = (x: number, wd: number, r0: number, r1: number) => both(sg => { g.fillStyle = '#53565b'; g.fillRect(X(x), Math.min(Y(sg * r0), Y(sg * r1)), W * wd, Math.abs(Y(r0) - Y(r1))); });
    row(0.105, 0.04, 0.24, 0.89, SHAFT.n1, q.a1, j.blades, 0.03); vane(0.215, 0.014, 0.5, 0.9);
    both(sg => { g.fillStyle = '#2b2d30'; g.beginPath(); g.moveTo(X(0.035), Y(0)); g.quadraticCurveTo(X(0.06), Y(sg * 0.16), X(0.105), Y(sg * 0.24)); g.lineTo(X(0.145), Y(sg * 0.25)); g.lineTo(X(0.145), Y(0)); g.fill(); });
    const bank = (n: number, x0: number, x1: number, col: string, a: number, web: number, tight = 0.55) => { const p = (x1 - x0) / n; for (let i = 0; i < n; i++) { const x = x0 + i * p, r0 = wall(x + p * 0.3, 1), r1 = wall(x + p * 0.3, 2); vane(x + p * 0.66, p * 0.2, r0, r1); row(x, p * tight, r0, r1, col, a, 24 + i * 3, web); } };
    bank(j.stages.ipc, 0.245, 0.405, SHAFT.n2, q.a2, 0.085); bank(j.stages.hpc, 0.433, 0.557, SHAFT.n3, q.a3, 0.13);
    bank(j.stages.hpt, 0.66, 0.69, SHAFT.n3, q.a3, 0.13); bank(j.stages.ipt, 0.695, 0.75, SHAFT.n2, q.a2, 0.085); bank(j.stages.lpt, 0.77, 0.9, SHAFT.n1, q.a1, 0.042);
    // the cycle, station by station: name, pressure, temperature, joined to its place on the axis
    const at = [0.05, 0.135, 0.33, 0.5, 0.612, 0.675, 0.722, 0.84], n = st.length, col = W / n, small = w < 420, y0 = cy + R + 13;
    g.textAlign = 'center';
    st.forEach((q2, i) => {
      const x = m + (i + 0.5) * col; g.strokeStyle = '#3a3c40'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(at[i]), cy + R * (i < 2 ? 0.93 : 0.45)); g.lineTo(x, y0 - 9); g.stroke();
      g.fillStyle = '#C9C6C1'; g.font = `600 ${small ? 9.5 : 11}px ${SANS}`; g.fillText(small && q2.label === 'Combustor' ? 'Comb.' : q2.label, x, y0 + 2);
      g.fillStyle = heat(q2.c + 220); g.font = `${small ? 9.5 : 11}px ${FONT}`; g.fillText(`${q2.c.toFixed(0)}°C`, x, y0 + 16); g.fillStyle = '#A8A29E'; g.fillText(`${q2.bar < 10 ? q2.bar.toFixed(1) : q2.bar.toFixed(0)} bar`, x, y0 + 29);
      if (i) { g.fillStyle = '#6b6e73'; g.fillText('›', x - col / 2, y0 + 2); }
    });
  });
  return <canvas ref={ref} className="fill" role="img" aria-label="Axial section of the turbofan with pressure and temperature at every station, from the intake through fan, compressors, combustor and turbines" />;
}

const ARC0 = Math.PI * 0.85, ARC = Math.PI * 1.3;
/** Engine page in the manner of an Airbus ECAM: round gauges with limits, then fuel flow and thrust in figures. */
export function EcamPanel({ engine: e }: { engine: EnginePreset }) {
  const ref = useCanvas((g, w, h, s) => {
    const q = s.jet; if (!q) return;
    const j = e.jet!, starting = q.phase === 'start', lim = starting ? j.tgt.start : j.tgt.toga;
    const dials: [string, number, number, number, string, string][] = [
      ['N1', q.n1, 110, j.toga[0], q.n1.toFixed(1), SHAFT.n1], ['TGT', q.tgt, 1000, lim, q.tgt.toFixed(0), '#4ADE80'], ['N2', q.n2, 110, j.toga[1] + 0.6, q.n2.toFixed(1), SHAFT.n2], ['N3', q.n3, 110, j.toga[2] + 0.6, q.n3.toFixed(1), SHAFT.n3],
    ];
    const cw = w / 4, r = Math.min(cw * 0.4, (h - 54) * 0.5), cy = 10 + r;
    dials.forEach(([name, v, max, limit, txt, col], i) => {
      const cx = cw * (i + 0.5), a = (x: number) => ARC0 + ARC * Math.max(0, Math.min(1, x / max)), over = v > limit + 0.5;
      g.lineWidth = 3; g.strokeStyle = '#3a3c40'; g.beginPath(); g.arc(cx, cy, r, ARC0, a(limit)); g.stroke();
      g.strokeStyle = '#EF4444'; g.beginPath(); g.arc(cx, cy, r, a(limit), ARC0 + ARC); g.stroke();
      g.strokeStyle = over ? '#EF4444' : col; g.lineWidth = 4; g.beginPath(); g.arc(cx, cy, r - 5, ARC0, a(v)); g.stroke();
      if (name === 'N1' && q.phase === 'run') { const t = a(n1For(j, s.pedal)); g.fillStyle = '#4ADE80'; g.beginPath(); g.arc(cx + Math.cos(t) * (r + 5), cy + Math.sin(t) * (r + 5), 3, 0, Math.PI * 2); g.fill(); }   // where the lever asks the fan to go
      g.strokeStyle = '#F2F2F0'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx + Math.cos(a(v)) * r * 0.45, cy + Math.sin(a(v)) * r * 0.45); g.lineTo(cx + Math.cos(a(v)) * r, cy + Math.sin(a(v)) * r); g.stroke();
      g.textAlign = 'center'; g.fillStyle = over ? '#EF4444' : '#4ADE80'; g.font = `600 ${Math.max(11, Math.min(17, r * 0.42))}px ${FONT}`; g.fillText(txt, cx, cy + r * 0.62);
      g.fillStyle = '#A8A29E'; g.font = `600 11px ${SANS}`; g.fillText(`${name} ${name === 'TGT' ? '°C' : '%'}`, cx, cy + 3);
    });
    const y = h - 24, cell = (i: number, k: string, v: string, col = '#4ADE80') => { g.textAlign = 'center'; g.fillStyle = '#8F8C88'; g.font = `11px ${SANS}`; g.fillText(k, cw * (i + 0.5), y); g.fillStyle = col; g.font = `600 13px ${FONT}`; g.fillText(v, cw * (i + 0.5), y + 15); };
    cell(0, 'Thrust', `${q.thrustKn.toFixed(0)} kN`); cell(1, 'Thrust', `${Math.round(q.thrustKn * LBF / 10) * 10 >= 1000 ? (Math.round(q.thrustKn * LBF / 10) * 10).toLocaleString('en-US') : (q.thrustKn * LBF).toFixed(0)} lbf`);
    cell(2, 'Fuel flow', `${q.ff.toFixed(2)} kg/s`);
    const word = q.phase === 'run' ? detentOf(s.pedal)[1] : starting ? (q.ign ? 'IGNITION' : q.sav ? 'START VALVE' : 'SPOOL-UP') : 'OFF';
    cell(3, q.phase === 'run' ? 'Lever' : 'Status', word, starting ? '#F59E0B' : q.phase === 'off' ? '#8F8C88' : '#4ADE80');
  });
  return <canvas ref={ref} className="fill" role="img" aria-label="Engine gauges: N1, turbine gas temperature, N2 and N3, with thrust and fuel flow below" />;
}

/** Thrust against fan speed, with the lever detents on the curve. */
export function ThrustChart({ engine: e }: { engine: EnginePreset }) {
  const all = e.eras ?? [e];
  const ref = useCanvas((g, w, h, s) => {
    const q = s.jet; if (!q) return;
    const pl = 40, pr = 46, pt = 14, pb = 22, W = w - pl - pr, H = h - pt - pb, max = 450, X = (n: number) => pl + ((n - 15) / 95) * W, Y = (k: number) => pt + H - (k / max) * H;
    g.lineWidth = 1; g.font = `11px ${FONT}`;
    for (let k = 0; k <= 4; k++) { const v = k * 100, y = Y(v); g.strokeStyle = '#1d1d1d'; g.beginPath(); g.moveTo(pl, y); g.lineTo(pl + W, y); g.stroke(); g.fillStyle = '#A8A29E'; g.textAlign = 'right'; g.fillText(String(v), pl - 5, y + 3); g.textAlign = 'left'; g.fillText(`${Math.round((v * LBF) / 1000)}k`, pl + W + 5, y + 3); }
    g.textAlign = 'center'; for (let n = 20; n <= 100; n += 20) { g.strokeStyle = '#1d1d1d'; g.beginPath(); g.moveTo(X(n), pt); g.lineTo(X(n), pt + H); g.stroke(); g.fillStyle = '#8F8C88'; g.fillText(`${n}%`, X(n), h - 7); }
    for (const x of all) { const j = x.jet!, me = x === e; g.strokeStyle = me ? SHAFT.n1 : '#8F8C88'; g.lineWidth = me ? 2.2 : 1.2; g.setLineDash(me ? [] : [4, 3]); g.beginPath(); for (let n = j.idle[0]; n <= j.toga[0]; n += 1) (n === j.idle[0] ? g.moveTo : g.lineTo).call(g, X(n), Y(thrustAt(j, n))); g.lineTo(X(j.toga[0]), Y(j.thrustKn)); g.stroke(); }
    g.setLineDash([]);
    for (const [lever, name] of DETENTS) { const n = n1For(e.jet!, lever), y = Y(thrustAt(e.jet!, n)); g.fillStyle = '#F2F2F0'; g.beginPath(); g.arc(X(n), y, 2.5, 0, Math.PI * 2); g.fill(); g.textAlign = 'right'; g.fillStyle = '#C9C6C1'; g.fillText(name, X(n) - (lever ? 8 : -30), y + (lever === 1 ? -4 : lever ? 9 : -8)); }
    g.strokeStyle = 'rgba(242,242,240,0.45)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(Math.max(15, q.n1)), pt); g.lineTo(X(Math.max(15, q.n1)), pt + H); g.stroke();
    g.fillStyle = SHAFT.n1; g.beginPath(); g.arc(X(Math.max(15, q.n1)), Y(q.thrustKn), 4, 0, Math.PI * 2); g.fill();
    g.textAlign = 'left'; g.fillStyle = '#A8A29E'; g.fillText('kN', 6, h - 7); g.textAlign = 'right'; g.fillText('lbf', w - 6, h - 7);
  });
  return (
    <div className="panel-body">
      <div className="fo-head">
        <span className="legend"><span><i style={{ background: SHAFT.n1 }} />Thrust against N1</span></span>
        <span className="muted">Take-off <b className="num strong">{e.jet!.thrustKn} kN</b> · <b className="num strong">{(Math.round(e.jet!.thrustKn * LBF / 100) * 100).toLocaleString('en-US')} lbf</b></span>
      </div>
      <canvas ref={ref} className="fill" role="img" aria-label={`Thrust chart. Take-off thrust ${e.jet!.thrustKn} kilonewtons`} />
    </div>
  );
}
