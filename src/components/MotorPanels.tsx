import type { EnginePreset } from '../types/engine';
import { DEG } from '../sim/kinematics';
import { PHASE_UVW, elecAngle, phaseCurrents, rotorDeg, slotPhase } from '../sim/motor';
import { FONT, SANS, useCanvas } from './useCanvas';

/**
 * Cross-section through the stator and rotor. Each slot shows its conductors' current: ● coming toward you,
 * ✕ going away, brightness = magnitude. A wound rotor shows its coils lit by the DC field current instead of magnets. The amber arrow is the stator field, the white line the rotor's magnet
 * (d-) axis: torque comes from the field pulling the magnets round, 90° electrical ahead of them.
 */
export function MotorCutaway2D({ engine: e }: { engine: EnginePreset }) {
  const m = e.electric!;
  const ref = useCanvas((g, w, h, s) => {
    const R = Math.min(w * 0.42, (h - 44) * 0.46), cx = w / 2, cy = 6 + R;
    const k = R / 110, pp = m.poles / 2;
    const I = phaseCurrents(e, s), rot = rotorDeg(s.theta) * DEG;
    // stator yoke + slots
    g.fillStyle = '#2c2d2f'; g.beginPath(); g.arc(cx, cy, 110 * k, 0, Math.PI * 2); g.arc(cx, cy, 72 * k, 0, Math.PI * 2, true); g.fill();
    for (let i = 0; i < m.slots; i++) {
      const { phase, sign } = slotPhase(i, m.slots, m.poles);
      const a = (i / m.slots) * Math.PI * 2, cur = sign * I[phase];
      const x = cx + Math.cos(a) * 88 * k, y = cy - Math.sin(a) * 88 * k, r = Math.max(2.5, 8 * k);
      g.globalAlpha = 0.25 + 0.75 * Math.min(1, Math.abs(cur) * 1.4);
      g.fillStyle = PHASE_UVW[phase]; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1;
      if (Math.abs(cur) > 0.08) {
        g.strokeStyle = '#0c0c0c'; g.fillStyle = '#0c0c0c'; g.lineWidth = 1.4;
        if (cur > 0) { g.beginPath(); g.arc(x, y, r * 0.3, 0, Math.PI * 2); g.fill(); }
        else { const d = r * 0.45; g.beginPath(); g.moveTo(x - d, y - d); g.lineTo(x + d, y + d); g.moveTo(x + d, y - d); g.lineTo(x - d, y + d); g.stroke(); }
      }
    }
    const eesm = m.rotor === 'eesm';
    if (eesm) {
      // wound rotor: one pole tooth and copper coil per pole, lit by the DC excitation current
      for (let p = 0; p < m.poles; p++) {
        const c = (p / m.poles) * Math.PI * 2 + rot, sh = (Math.PI / m.poles) * 0.74;
        g.save(); g.translate(cx, cy); g.rotate(-c); g.fillStyle = '#4a4b4e';
        g.fillRect(14 * k, -12 * k, 46 * k, 24 * k);
        g.beginPath(); g.arc(0, 0, 70 * k, -sh, sh); g.arc(0, 0, 58 * k, sh * 0.96, -sh * 0.96, true); g.fill();
        for (const sd of [-1, 1]) {
          g.fillStyle = '#8a5a2c'; g.fillRect(33 * k, (sd > 0 ? 13 : -21) * k, 22 * k, 8 * k);
          g.globalAlpha = s.exc; g.fillStyle = '#FFB25A'; g.fillRect(33 * k, (sd > 0 ? 13 : -21) * k, 22 * k, 8 * k); g.globalAlpha = 1;
        }
        g.restore();
        g.globalAlpha = 0.15 + 0.85 * s.exc; g.fillStyle = '#f2f2f0'; g.font = `600 ${Math.max(9, 11 * k)}px ${FONT}`; g.textAlign = 'center';
        g.fillText(p % 2 ? 'S' : 'N', cx + Math.cos(c) * 64 * k, cy - Math.sin(c) * 64 * k + 4); g.globalAlpha = 1;
      }
      g.fillStyle = '#3d3e41'; g.beginPath(); g.arc(cx, cy, 30 * k, 0, Math.PI * 2); g.fill();
    } else {
      g.fillStyle = '#3d3e41'; g.beginPath(); g.arc(cx, cy, 70 * k, 0, Math.PI * 2); g.fill();
      const f = 6 / m.poles;
      for (let p = 0; p < m.poles; p++) {
        const c = (p / m.poles) * Math.PI * 2 + rot;
        g.fillStyle = p % 2 ? '#8a8c90' : '#E5322D';
        for (const sd of [-1, 1]) {
          const a = c + sd * 0.2 * f;
          g.save(); g.translate(cx + Math.cos(a) * 52 * k, cy - Math.sin(a) * 52 * k); g.rotate(-(a + sd * 0.55));
          g.fillRect(-2.8 * k, -12 * k * f, 5.6 * k, 24 * k * f); g.restore();
        }
        g.fillStyle = '#f2f2f0'; g.font = `600 ${Math.max(9, 11 * k)}px ${FONT}`; g.textAlign = 'center';
        g.fillText(p % 2 ? 'S' : 'N', cx + Math.cos(c) * 30 * k, cy - Math.sin(c) * 30 * k + 4);
      }
    }
    g.fillStyle = '#c8c8c8'; g.beginPath(); g.arc(cx, cy, 16 * k, 0, Math.PI * 2); g.fill();
    // rotor d-axis (north pole centre) and stator field direction
    const arrow = (a: number, len: number, col: string, lw: number) => {
      const x = cx + Math.cos(a) * len, y = cy - Math.sin(a) * len;
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = lw;
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke();
      g.beginPath(); g.moveTo(x, y);
      g.lineTo(x - Math.cos(a - 0.4) * 10, y + Math.sin(a - 0.4) * 10); g.lineTo(x - Math.cos(a + 0.4) * 10, y + Math.sin(a + 0.4) * 10); g.fill();
    };
    if (!eesm || s.exc > 0.05) arrow(rot, 66 * k, '#f2f2f0', 1.5);
    const load = Math.abs(s.torqueNm) / e.peakNm;
    if (load > 0.02) arrow(rot + (Math.sign(s.torqueNm) * Math.PI) / 2 / pp, 100 * k, '#F59E0B', 2.5);
    // readout
    const fe = (s.rpm / 60) * pp;
    g.font = `11px ${FONT}`; g.fillStyle = '#A8A29E'; g.textAlign = 'center';
    g.fillText(`θe ${((elecAngle(e, s.theta) / DEG) % 360).toFixed(0).padStart(3)}° · ${fe.toFixed(0)} Hz · ${s.torqueNm < -1 ? 'regen' : 'drive'} ${(load * 100).toFixed(0)}%`, cx, h - 8);
    g.font = `600 13px ${SANS}`; g.fillStyle = s.torqueNm < -1 ? '#34D399' : load > 0.02 ? '#F59E0B' : '#8F8C88';
    g.fillText(s.torqueNm < -1 ? 'Regenerating' : load > 0.02 ? eesm ? 'DC field on, rotor pulled round' : 'Field pulling the rotor' : eesm ? 'Field off: coasting, no magnet drag' : 'Coasting', cx, h - 24);
  });
  return <canvas ref={ref} className="fill" role="img" aria-label="Motor cross-section: stator slots coloured by phase current, rotor poles, field arrow" />;
}

/** Three-phase currents across one electrical revolution, with the live electrical angle as the cursor. */
export function PhasePanel({ engine: e }: { engine: EnginePreset }) {
  const pp = e.electric!.poles / 2;
  const ref = useCanvas((g, w, h, s) => {
    const pl = 26, pr = 12, pt = 12, pb = 22, W = w - pl - pr, H = h - pt - pb, mid = pt + H / 2;
    const amp = s.torqueNm / e.peakNm;
    g.strokeStyle = '#1d1d1d'; g.lineWidth = 1;
    for (const y of [pt, mid, pt + H]) { g.beginPath(); g.moveTo(pl, y); g.lineTo(pl + W, y); g.stroke(); }
    g.font = `11px ${FONT}`; g.fillStyle = '#8F8C88'; g.textAlign = 'center';
    for (let d = 0; d <= 360; d += 90) { const x = pl + (d / 360) * W; g.beginPath(); g.moveTo(x, pt); g.lineTo(x, pt + H); g.stroke(); g.fillText(`${d}°`, x, h - 7); }
    g.textAlign = 'right'; g.fillText('+I', pl - 4, pt + 8); g.fillText('−I', pl - 4, pt + H);
    for (let k = 0; k < 3; k++) {
      g.strokeStyle = PHASE_UVW[k]; g.lineWidth = Math.abs(amp) > 0.02 ? 2 : 1; g.setLineDash(Math.abs(amp) > 0.02 ? [] : [3, 3]);
      g.beginPath();
      for (let i = 0; i <= 120; i++) {
        const th = (i / 120) * Math.PI * 2;
        const v = (Math.abs(amp) > 0.02 ? amp : 0.25) * Math.cos(th + Math.PI / 2 - (k * 2 * Math.PI) / 3);
        const x = pl + (i / 120) * W, y = mid - v * (H / 2) * 0.95;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }
    g.setLineDash([]);
    const te = (elecAngle(e, s.theta) % (Math.PI * 2)), x = pl + (te / (Math.PI * 2)) * W;
    g.strokeStyle = 'rgba(242,242,240,0.5)'; g.beginPath(); g.moveTo(x, pt); g.lineTo(x, pt + H); g.stroke();
    const I = phaseCurrents(e, s);
    for (let k = 0; k < 3; k++) { g.fillStyle = PHASE_UVW[k]; g.beginPath(); g.arc(x, mid - I[k] * (H / 2) * 0.95, 3.5, 0, Math.PI * 2); g.fill(); }
    g.textAlign = 'left'; g.font = `11px ${FONT}`; g.fillStyle = '#A8A29E';
    g.fillText(`${((s.rpm / 60) * pp).toFixed(0)} Hz electrical · ${pp} pole pairs`, pl + 4, pt + 10);
  });
  return (
    <div className="panel-body">
      <canvas ref={ref} className="fill" role="img" aria-label="Three-phase current waveforms U, V, W" />
      <div className="fo-note">The inverter builds three sine currents 120° apart. Their sum is a field that turns {pp}× slower than the electrical angle, locked {'≈'}90° ahead of the rotor's {e.electric!.rotor === 'eesm' ? 'excited poles' : 'magnets'}.</div>
    </div>
  );
}
