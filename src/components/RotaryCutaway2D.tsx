import type { EnginePreset } from '../types/engine';
import { PHASE_COLORS } from '../sim/kinematics';
import { flankPoint, faceStroke, housingPoint, plugXs, rotorPose, rotorShaft, sinceFire } from '../sim/rotary';
import { FONT, SANS, useCanvas } from './useCanvas';

const LABEL = { intake: 'Intake', compression: 'Compression', power: 'Power', exhaust: 'Exhaust' } as const;

/**
 * Section through one rotor: epitrochoid housing, the three chambers coloured by stroke, the rotor turning at ⅓
 * shaft speed on its eccentric, spark plugs on top, intake and exhaust ports at the bottom.
 */
export default function RotaryCutaway2D({ engine: e, rotor }: { engine: EnginePreset; rotor: number }) {
  const g = e.rotary!;
  const ref = useCanvas((c, w, h, s) => {
    const k = Math.min((w - 16) / (2 * (g.genRadiusMm + g.eccMm) + 20), (h - 40) / (2 * (g.genRadiusMm - g.eccMm) + 70));
    const cx = w / 2, cy = 8 + (g.genRadiusMm - g.eccMm + 34) * k;
    const X = (x: number) => cx + x * k, Y = (y: number) => cy - y * k;
    const pose = rotorPose(g, rotorShaft(g, s.theta, rotor));
    // chambers
    for (let i = 0; i < 3; i++) {
      const { stroke } = faceStroke(pose, i);
      c.beginPath();
      for (let j = 0; j <= 24; j++) { const [x, y] = housingPoint(g, pose.a + ((i + j / 24) * 2 * Math.PI) / 3); j ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)); }
      for (let j = 24; j >= 0; j--) { const [x, y] = flankPoint(g, pose, i, j / 24); c.lineTo(X(x), Y(y)); }
      c.fillStyle = PHASE_COLORS[stroke]; c.globalAlpha = 0.5; c.fill(); c.globalAlpha = 1;
    }
    // housing wall
    c.strokeStyle = '#8F8C88'; c.lineWidth = 2; c.beginPath();
    for (let j = 0; j <= 180; j++) { const [x, y] = housingPoint(g, (j / 180) * Math.PI * 2); j ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)); }
    c.stroke();
    // rotor
    c.fillStyle = '#4a4b4f'; c.strokeStyle = '#b5b6b2'; c.lineWidth = 1.2; c.beginPath();
    for (let i = 0; i < 3; i++) for (let j = 0; j < 16; j++) { const [x, y] = flankPoint(g, pose, i, j / 16); i || j ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)); }
    c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#26272a'; c.beginPath(); c.arc(X(pose.cx), Y(pose.cy), g.genRadiusMm * 0.36 * k, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#c8c8c8'; c.beginPath(); c.arc(X(0), Y(0), 7 * k + 2, 0, Math.PI * 2); c.fill();      // shaft
    c.strokeStyle = '#F59E0B'; c.lineWidth = 2; c.beginPath(); c.moveTo(X(0), Y(0)); c.lineTo(X(pose.cx), Y(pose.cy)); c.stroke(); // eccentric
    for (const [x, y] of pose.apex) { c.fillStyle = '#f2f2f0'; c.beginPath(); c.arc(X(x), Y(y), 2.5, 0, Math.PI * 2); c.fill(); }
    // spark plugs (top), ports (bottom)
    const since = sinceFire(g, s.theta, rotor), spark = s.running && s.rpm > 50 && since < 25;
    for (const px of plugXs(g)) {
      const x = X(px * g.genRadiusMm), y = Y(g.genRadiusMm - g.eccMm);
      c.fillStyle = spark ? '#FFB020' : '#5a5a5a'; c.fillRect(x - 3, y - 14, 6, 12);
      if (spark) { c.fillStyle = 'rgba(255,176,32,0.5)'; c.beginPath(); c.arc(x, y + 2, 6, 0, Math.PI * 2); c.fill(); }
    }
    c.font = `600 11px ${SANS}`; c.textAlign = 'center';
    const [ix, iy] = housingPoint(g, -62 * Math.PI / 180), [ex, ey] = housingPoint(g, -112 * Math.PI / 180);
    c.fillStyle = PHASE_COLORS.intake; c.fillText('IN ▲', X(ix * 0.7), Y(iy) + 14);
    c.fillStyle = PHASE_COLORS.exhaust; c.fillText('▼ EX', X(ex), Y(ey) + 14);
    // readout
    const top = faceStroke(pose, [0, 1, 2].reduce((b, i) => (faceStroke(pose, i).phase > 135 && faceStroke(pose, i).phase <= 270 ? i : b), 0));
    c.font = `11px ${FONT}`; c.fillStyle = '#A8A29E';
    c.fillText(`rotor ${((pose.a * 180) / Math.PI % 360).toFixed(0).padStart(3)}° · shaft ${(((rotorShaft(g, s.theta, rotor) % 360) + 360) % 360).toFixed(0).padStart(3)}°`, cx, h - 8);
    c.font = `600 13px ${SANS}`; c.fillStyle = PHASE_COLORS[top.stroke];
    c.fillText(spark ? 'Spark' : `${LABEL[top.stroke]} stroke on top face`, cx, h - 22);
  });
  return <canvas ref={ref} className="fill" role="img" aria-label={`Rotor ${rotor + 1} section: housing, three chambers coloured by stroke, rotor on the eccentric shaft`} />;
}
