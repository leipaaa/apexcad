import { useMemo, useRef } from 'react';
import type { CylinderGeom, EnginePreset } from '../types/engine';
import { PHASE_COLORS, cyclePhase, strokeOf } from '../sim/kinematics';
import { FONT, SANS, useCanvas } from './useCanvas';

interface Props { engine: EnginePreset; cyls: CylinderGeom[]; activeCyl: number; onPick(i: number): void }

/** Left: 720° firing dial (each cylinder's spark position, pointer = θ). Right: physical bank map coloured by stroke. */
export default function FiringOrderPanel({ engine: e, cyls, activeCyl, onPick }: Props) {
  const hits = useRef<{ x: number; y: number; r: number; i: number }[]>([]);
  const banks = useMemo(() => [...new Set(cyls.map(c => c.bankDeg))].sort((a, b) => a - b), [cyls]);
  const ref = useCanvas((g, w, h, s) => {
    hits.current.length = 0;
    const dialR = Math.min(h / 2 - 14, w * 0.2);
    if (dialR < 12) return; // panel squeezed too small to draw
    const cx = dialR + 18, cy = h / 2 + 4;
    const ang = (d: number) => (d / 720) * Math.PI * 2 - Math.PI / 2;
    g.strokeStyle = '#262626'; g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, dialR, 0, Math.PI * 2); g.stroke();
    for (let d = 0; d < 720; d += 45) {
      const a = ang(d); g.beginPath();
      g.moveTo(cx + Math.cos(a) * dialR * 0.93, cy + Math.sin(a) * dialR * 0.93);
      g.lineTo(cx + Math.cos(a) * dialR, cy + Math.sin(a) * dialR); g.stroke();
    }
    // many cylinders on a small dial: dots that touch nothing, and the numbers only where they fit
    const rr = Math.min(Math.max(7, Math.min(11, dialR * 0.11)), (Math.PI * dialR * 0.78) / cyls.length - 1);
    g.font = `600 12px ${FONT}`; g.textAlign = 'center';
    for (const c of cyls) {
      const a = ang(c.firingDeg), phi = cyclePhase(s.theta, c);
      const recent = phi < 60 ? 1 - phi / 60 : 0;
      const px = cx + Math.cos(a) * dialR * 0.78, py = cy + Math.sin(a) * dialR * 0.78;
      g.fillStyle = recent > 0 ? `rgba(255,107,26,${0.25 + recent * 0.75})` : '#1A1A1A';
      g.beginPath(); g.arc(px, py, rr, 0, Math.PI * 2); g.fill();
      g.strokeStyle = c.index === activeCyl ? '#E5322D' : '#363636'; g.lineWidth = c.index === activeCyl ? 2 : 1; g.stroke();
      if (rr >= 6.5) { g.fillStyle = '#F2F2F0'; g.fillText(String(c.number), px, py + 3.5); }
      hits.current.push({ x: px, y: py, r: rr + 2, i: c.index });
    }
    const pa = ang(s.theta);
    g.strokeStyle = '#E5322D'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(pa) * dialR, cy + Math.sin(pa) * dialR); g.stroke();
    g.fillStyle = '#F2F2F0'; g.font = `600 12px ${FONT}`;
    if (dialR > 52) g.fillText(`θ ${s.theta.toFixed(0)}°`, cx, cy + 4);                    // no room between the numbers on a small dial
    g.fillStyle = '#A8A29E'; g.font = `11px ${FONT}`;
    g.fillText('0°', cx, cy - dialR - 6);

    // bank map: rows along X, banks along Y (sorted by bank angle)
    const mx0 = cx + dialR + 30, mw = w - mx0 - 10;
    const rows = Math.max(...e.rowOf) + 1;
    const cell = Math.min(mw / (rows + 0.6), (h - 50) / Math.max(2, banks.length + 0.5), 34);
    const my0 = (h - banks.length * cell) / 2 + 6;
    g.textAlign = 'right'; g.fillStyle = '#A8A29E'; g.font = `11px ${FONT}`;
    if (cell >= 12) banks.forEach((b, bi) => g.fillText(b ? `${b > 0 ? 'L' : 'R'} ${Math.abs(b)}°` : '0°', mx0 + 6, my0 + bi * cell + cell / 2 + 3));
    g.textAlign = 'center';
    for (const c of cyls) {
      const bi = banks.indexOf(c.bankDeg);
      const px = mx0 + 22 + c.row * cell + cell / 2, py = my0 + bi * cell + cell / 2;
      const st = strokeOf(cyclePhase(s.theta, c)), rr = cell * 0.4;
      g.fillStyle = PHASE_COLORS[st]; g.globalAlpha = 0.85;
      g.beginPath(); g.arc(px, py, rr, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
      if (c.index === activeCyl) { g.strokeStyle = '#F2F2F0'; g.lineWidth = 2; g.stroke(); }
      g.fillStyle = '#0B0B0C'; g.font = `700 ${Math.max(8, Math.round(rr * 0.85))}px ${FONT}`;
      if (rr >= 5) g.fillText(String(c.number), px, py + rr * 0.32);
      hits.current.push({ x: px, y: py, r: rr, i: c.index });
    }
    g.textAlign = 'left'; g.fillStyle = '#A8A29E'; g.font = `11px ${SANS}`;
    g.fillText('← Pulley end', mx0 + 22, my0 - 10);
  });

  const click = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const rc = ev.currentTarget.getBoundingClientRect();
    const x = ev.clientX - rc.left, y = ev.clientY - rc.top;
    const hit = hits.current.find(p => Math.hypot(p.x - x, p.y - y) <= p.r);
    if (hit) onPick(hit.i);
  };

  return (
    <div className="panel-body">
      <canvas ref={ref} className="fill click" onClick={click} role="img" aria-label={`Firing order ${e.firingOrder.join(', ')}. ${e.numberingNote}`} />
      <div className="fo-note" title={e.numberingNote}>{e.numberingNote}</div>
    </div>
  );
}
