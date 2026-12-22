import type { CylinderGeom, EnginePreset, SimState } from '../types/engine';
import {
  DEG, PHASE_COLORS, chamberHeat, cyclePhase, pinDistance, pistonAlpha, pistonVelocity, strokeOf,
} from '../sim/kinematics';
import {
  BUCKET_R, COILS, camDirection, clearanceAt, coilHeights, events, exLobe, headDims, kinematics, liftAt, lobeOutline, pocketAt, toBore,
  type Kin, type Lobe, type Pt, type Side,
} from '../sim/valvetrain';
import { FONT, SANS, useCanvas } from './useCanvas';
import { fuelSystemOf } from '../sim/fuelEcu';
import { pistonLoad } from '../sim/stress';

interface Props { engine: EnginePreset; cyls: CylinderGeom[]; activeCyl: number; zoom?: boolean; stress?: boolean; /** 0..1, how much rougher than stock the cam idles */ rough?: number }

const N_PART = 70;
// flow particles: preallocated, parameterised along a port path (t 0..1), side 0 = intake, 1 = exhaust
const part = { t: new Float32Array(N_PART), side: new Uint8Array(N_PART), jit: new Float32Array(N_PART) };
for (let i = 0; i < N_PART; i++) { part.t[i] = Math.random(); part.side[i] = i % 2; part.jit[i] = Math.random() * 2 - 1; }

export default function CylinderCutaway2D({ engine: e, cyls, activeCyl, zoom, stress, rough }: Props) {
  const ref = useCanvas((g, w, h, s, dt) => draw(g, w, h, s, dt, e, cyls[Math.min(activeCyl, cyls.length - 1)], !!zoom && !!e.cam, !!stress, rough ?? 0));
  return <canvas ref={ref} className="fill" role="img" aria-label={`Cylinder ${activeCyl + 1} cutaway: piston, rod and valves moving with the crank, and the timing ring`} />;
}

function draw(g: CanvasRenderingContext2D, w: number, h: number, s: SimState, dt: number, e: EnginePreset, c: CylinderGeom, zoom: boolean, stress: boolean, rough: number) {
  const B = e.boreMm, R = B / 2, r = e.strokeMm / 2, L = e.rodMm;
  const ch = 0.3 * B, deck = r + L + ch + 1.2, pistonH = 0.62 * B, headH = e.cam ? headDims(e).headH : 0.95 * B;
  const phi = cyclePhase(s.theta, c), alpha = pistonAlpha(s.theta, c);
  const sDist = pinDistance(alpha, r, L);
  const st = strokeOf(phi), heat = chamberHeat(phi);
  const valveless = !e.cam || !s.cams, ohv = e.valvetrain === 'OHV';
  const exL = valveless ? null : exLobe(s, c.index);
  const inMm = valveless ? 0 : liftAt(s.cams!.in, phi + s.inAdv), exMm = exL ? liftAt(exL, phi + s.exAdv) : 0;
  const inLift = valveless ? 0 : inMm / s.cams!.in.peak, exLift = exL ? exMm / exL.peak : 0;   // 0..1, for flow and colour
  const kin = valveless ? null : { in: kin2D(e, 'in'), ex: kin2D(e, 'ex') };
  // layout: section drawing on the left, timing ring on the right
  const ringW = Math.min(w * 0.36, Math.max(144, h * 0.8));
  const secW = w - ringW;
  const camTop = kin ? Math.max(...(['in', 'ex'] as const).map(q => ohv ? kin[q].seat[1] + kin[q].Lv + 0.16 * B : toBore(kin[q], ...kin[q].cam)[1] + kin[q].rb + 0.12 * B)) : deck + headH + 0.4 * B;
  const top = Math.max(camTop, deck + headH) + 0.04 * B, bottom = !zoom ? -(r + 0.45 * B) : ohv ? kin!.in.cam[1] - 0.35 * B : deck - 0.12 * B;
  const pad = zoom ? 6 : 12;
  // section fills the height; the stroke readout sits in the free space to its left
  const k = Math.min((h - 2 * pad) / (top - bottom), (secW - 24) / (B * (ohv ? 2.75 : 2.3)));
  const cx = secW * (stress && !zoom ? 0.62 : 0.5), cy = pad + top * k;
  const X = (x: number) => cx + x * k, Y = (y: number) => cy - y * k;

  g.lineJoin = 'round';
  // grid
  g.strokeStyle = '#161616'; g.lineWidth = 1;
  for (let gx = cx % 20; gx < secW; gx += 20) { g.beginPath(); g.moveTo(gx, 0); g.lineTo(gx, h); g.stroke(); }
  for (let gy = cy % 20; gy < h; gy += 20) { g.beginPath(); g.moveTo(0, gy); g.lineTo(secW, gy); g.stroke(); }
  g.strokeStyle = '#202020'; g.setLineDash([6, 4]);
  g.beginPath(); g.moveTo(cx, 6); g.lineTo(cx, h - 6); g.stroke(); g.setLineDash([]);

  // crankcase
  g.strokeStyle = '#363636'; g.lineWidth = 1.5;
  g.beginPath(); g.arc(X(0), Y(0), (r + 0.4 * B) * k, 0, Math.PI * 2); g.stroke();

  // chamber gas
  const crown = sDist + ch;
  const gasCol = phi < 14 ? '#FFF4E0' : PHASE_COLORS[st];
  g.globalAlpha = st === 'power' ? 0.35 + 0.55 * heat : st === 'compression' ? 0.25 + 0.45 * heat : 0.3;
  g.fillStyle = gasCol;
  // chamber: pent roof above the deck, crown with valve pockets below
  const ridge = kin && e.valvetrain === 'DOHC' ? (kin.in.seat[0] + kin.in.vR * Math.cos(kin.in.beta)) * Math.tan(kin.in.beta) : 0;
  const crownPath = () => { for (let i = 0; i <= 80; i++) { const x = R * 0.985 * (1 - i / 40), q: Side = x < 0 ? 'in' : 'ex'; g.lineTo(X(x), Y(crown + (kin ? pocketAt(e, q, kin[q], Math.abs(x), 0, 0) : 0))); } };
  const chamber = () => { g.beginPath(); g.moveTo(X(-R), Y(deck)); if (ridge) g.lineTo(X(0), Y(deck + ridge)); g.lineTo(X(R), Y(deck)); crownPath(); g.closePath(); };
  chamber(); g.fill();
  if (st === 'power' && phi < 70) {
    const grd = g.createRadialGradient(X(0), Y(deck), 0, X(0), Y(deck), (R + phi) * k);
    grd.addColorStop(0, 'rgba(255,255,255,0.9)'); grd.addColorStop(0.3, 'rgba(255,107,26,0.7)'); grd.addColorStop(1, 'rgba(239,68,68,0)');
    g.fillStyle = grd; g.globalAlpha = 1 - phi / 70;
    g.fill();
  }
  g.globalAlpha = 1;

  // cylinder walls (hatched block section)
  const lb = L - r + ch - pistonH - 4;
  for (const sgn of [-1, 1]) {
    const x0 = sgn < 0 ? X(-R - 0.18 * B) : X(R);
    g.fillStyle = '#181818'; g.fillRect(x0, Y(deck), 0.18 * B * k, (deck - lb) * k);
    hatch(g, x0, Y(deck), 0.18 * B * k, (deck - lb) * k);
    g.strokeStyle = '#4D4D4D'; g.lineWidth = 1.5; g.strokeRect(x0, Y(deck), 0.18 * B * k, (deck - lb) * k);
  }

  // head with ports
  g.fillStyle = '#181818';
  g.fillRect(X(-R - 0.18 * B), Y(deck + headH), (2 * R + 0.36 * B) * k, headH * k);
  hatch(g, X(-R - 0.18 * B), Y(deck + headH), (2 * R + 0.36 * B) * k, headH * k);
  if (ridge) { // cut the pent roof out of the head section and refill it with chamber gas
    g.fillStyle = '#131313'; g.beginPath(); g.moveTo(X(-R), Y(deck)); g.lineTo(X(0), Y(deck + ridge)); g.lineTo(X(R), Y(deck)); g.closePath(); g.fill();
    g.fillStyle = gasCol; g.globalAlpha = st === 'power' ? 0.35 + 0.55 * heat : st === 'compression' ? 0.25 + 0.45 * heat : 0.3; g.fill(); g.globalAlpha = 1;
  }
  const portPath = (sgn: number) => {
    const q = kin![sgn < 0 ? 'in' : 'ex'], a = toBore(q, 0, 0.05 * B), b = toBore(q, 0.03 * B, 0.17 * B);
    return [[sgn * a[0], a[1]], [sgn * b[0], b[1]], [sgn * (R + 0.1 * B), deck + 0.31 * B], [sgn * (R + 0.6 * B), deck + 0.38 * B]] as const;
  };
  const portR = (sgn: number) => (kin ? kin[sgn < 0 ? 'in' : 'ex'].vR * 0.8 : 0.17 * B);
  for (const sgn of valveless ? [] : [-1, 1]) {
    const p = portPath(sgn), lift = sgn < 0 ? inLift : exLift;
    g.lineCap = 'round';
    g.strokeStyle = '#0B0B0C'; g.lineWidth = portR(sgn) * 1.55 * k;
    g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)))); g.stroke();
    g.strokeStyle = sgn < 0 ? PHASE_COLORS.intake : '#FF8A3D';
    g.globalAlpha = 0.08 + lift * 0.35; g.lineWidth = portR(sgn) * 1.35 * k; g.stroke(); g.globalAlpha = 1;
    g.lineCap = 'butt';
  }
  g.strokeStyle = '#4D4D4D'; g.lineWidth = 1.5;
  g.strokeRect(X(-R - 0.18 * B), Y(deck + headH), (2 * R + 0.36 * B) * k, headH * k);
  g.font = `600 12px ${SANS}`; g.textAlign = 'center';
  if (!valveless) {
    // below the ports and outside the wall (outside the pushrods on an OHV), clear of springs and carburettor
    const lx = ohv ? 1.12 * B : R + 0.26 * B, ly = Y(deck + 0.22 * B) + 14;
    g.fillStyle = '#6EE7B7'; g.textAlign = 'right'; g.fillText('Intake', X(-lx), ly);
    g.fillStyle = '#FDBA74'; g.textAlign = 'left'; g.fillText('Exhaust', X(lx), ly);
    g.textAlign = 'center';
  } else drawTwoStrokePorts(g, X, Y, k, e, s, sDist + ch, B, R, r, L, ch, deck);

  // flow particles
  const omega = (s.rpm * 2 * Math.PI) / 60;
  const vp = Math.abs(pistonVelocity(alpha, omega, r / 1000, L / 1000));
  const adv = dt * Math.max(0.02, s.timeScale) * (0.25 + vp / 12) * (s.paused ? 0 : 1);
  for (let i = 0; i < (valveless ? 0 : N_PART); i++) {
    const side = part.side[i], lift = side ? exLift : inLift;
    if (lift < 0.03) continue;
    part.t[i] += adv * (0.6 + lift);
    if (part.t[i] > 1) part.t[i] -= 1;
    const p = portPath(side ? 1 : -1);
    const tt = side ? part.t[i] : 1 - part.t[i];            // intake flows inward, exhaust outward
    const seg = Math.min(2, Math.floor(tt * 3)), f = tt * 3 - seg;
    const x = p[seg][0] + (p[seg + 1][0] - p[seg][0]) * f, y = p[seg][1] + (p[seg + 1][1] - p[seg][1]) * f;
    g.fillStyle = side ? '#FFB37A' : '#6EE7B7';
    g.globalAlpha = 0.4 + lift * 0.6;
    g.beginPath(); g.arc(X(x) + part.jit[i] * 0.09 * B * k, Y(y), 1.8, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1;

  // reversion: with a long overlap and deep vacuum, burnt gas is pushed back up the intake port once a cycle
  if (kin) {
    if (phi >= 360 && phi < 540 && (revert.phi < 360 || revert.phi > 540)) revert.t = s.running && rough > 0.02 && s.mapBar < -0.15 ? 0 : 1;
    revert.phi = phi;
    if (revert.t < 1) {
      if (!s.paused) revert.t += (dt * s.timeScale) / 0.09;
      const p = portPath(-1), t = Math.min(1, revert.t), at = 0.15 + 0.75 * (1 - (1 - t) ** 2);
      for (let i = 0; i < 7; i++) {
        const u = Math.max(0, at - i * 0.07) * 3, seg = Math.min(2, Math.floor(u)), f = u - seg;
        g.fillStyle = i < 3 ? '#C9A48C' : '#FF9A5A'; g.globalAlpha = (0.2 + 0.4 * Math.min(1, rough * 1.5)) * (1 - t) * (1 - i * 0.09);
        g.beginPath(); g.arc(X(p[seg][0] + (p[seg + 1][0] - p[seg][0]) * f), Y(p[seg][1] + (p[seg + 1][1] - p[seg][1]) * f + Math.sin(i * 2.4) * 0.03 * B), (0.05 + 0.06 * t) * B * k, 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
    }
  }

  // valvetrain: same solver and geometry as the 3D view, drawn in each valve's own frame
  if (kin) {
    drawValvetrain(g, e, kin.in, -1, X(0), Y(0), k, phi + s.inAdv, s.cams!.in, inMm, null);
    drawValvetrain(g, e, kin.ex, 1, X(0), Y(0), k, phi + s.exAdv, s.cams!.ex, exMm, s.cams!.exHi ? { hi: s.cams!.exHi, pin: s.pins[c.index] ?? 0 } : null);
  }

  // fuel delivery (carb mist, port / direct / dual injectors, diesel injector), knock, exhaust flames
  drawFuel(g, X, Y, k, e, s, phi, B, R, deck, headH, crown, valveless ? null : portPath(-1), inLift);
  if (s.knock > 0.05 && phi < 60 && !e.diesel) {
    for (let i = 0; i < 5; i++) if (Math.random() < s.knock) {
      const sx = (Math.random() < 0.5 ? -1 : 1) * R * (0.7 + 0.25 * Math.random()), sy = deck - Math.random() * (deck - crown) * 0.8;
      g.fillStyle = '#FFF4E0'; g.shadowColor = '#FF6B1A'; g.shadowBlur = 10;
      g.beginPath(); g.arc(X(sx), Y(sy), 2 + 3 * Math.random(), 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
    }
  }
  if (s.flame > 0.05) {
    const [fx, fy] = valveless ? [R + 0.9 * B, twoStrokeExTop(B, r, L, ch) - 0.18 * B] : portPath(1)[3];
    drawFlame(g, X(fx), Y(fy), s.flame * B * 0.9 * k, s.soot);
  } else if (s.soot > 0.05) {
    const [fx, fy] = valveless ? [R + 0.9 * B, 0] : portPath(1)[3];
    drawFlame(g, X(fx), Y(fy), 0, s.soot, 0.6 * B * k);
  }

  // spark plug + arc (diesel: no plug, the central injector sits there)
  const sparkAt = 720 - s.sparkBtdc;
  if (!e.diesel) g.fillStyle = '#57534E', g.fillRect(X(-0.05 * B), Y(deck + headH * 0.9), 0.1 * B * k, headH * 0.86 * k);
  if (e.glow) {
    // no spark: the platinum coil glows, bright when the igniter clip feeds it, dull from its own combustion heat afterwards
    const hot = s.starter ? 1 : s.running ? 0.45 + 0.3 * heat : 0;
    g.strokeStyle = hot > 0.8 ? '#FFD9A0' : '#FF6B1A'; g.globalAlpha = 0.2 + 0.8 * hot; g.lineWidth = 2; g.shadowColor = '#FF6B1A'; g.shadowBlur = 12 * hot;
    g.beginPath(); for (let i = 0; i <= 20; i++) { const x = X(Math.sin(i * 1.57) * 0.045 * B), y = Y(deck + (0.02 + 0.004 * i) * B); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); g.shadowBlur = 0; g.globalAlpha = 1;
  } else if (!e.diesel && s.running && wrapDeg(phi - sparkAt) < 8) {
    g.strokeStyle = '#FFFFFF'; g.lineWidth = 2; g.shadowColor = '#FFB37A'; g.shadowBlur = 14;
    g.beginPath(); g.moveTo(X(0), Y(deck + 0.04 * B));
    for (let i = 1; i <= 4; i++) g.lineTo(X((i % 2 ? 1 : -1) * 0.04 * B), Y(deck + 0.04 * B - i * 0.025 * B));
    g.stroke(); g.shadowBlur = 0;
  }

  // piston, sectioned through the valve pockets
  const body = () => { g.beginPath(); g.moveTo(X(R * 0.985), Y(crown - pistonH)); crownPath(); g.lineTo(X(-R * 0.985), Y(crown - pistonH)); g.closePath(); };
  body(); g.fillStyle = '#B5B5B5'; g.fill();
  g.fillStyle = '#2E2E2E';
  for (const off of kin ? [0.13, 0.18, 0.24] : [0.08, 0.13, 0.2]) g.fillRect(X(-R * 0.985), Y(crown - off * B), 2 * R * 0.985 * k, 0.025 * B * k);
  // crown edge turns amber, then red, as a valve closes in on its pocket
  const gap = kin ? Math.min(clearanceAt(e, 'in', s.cams!.in, s.inAdv, phi), clearanceAt(e, 'ex', exL!, s.exAdv, phi)) : 9;
  body(); g.strokeStyle = gap <= 0 ? '#EF4444' : gap < 1 ? '#F59E0B' : '#F2F2F0'; g.lineWidth = gap < 1 ? 2.5 : 1; g.stroke();

  // crank (local frame: α measured from bore axis)
  const a = alpha * DEG, pinX = r * Math.sin(a), pinY = r * Math.cos(a);
  g.fillStyle = '#5C5C5C';
  g.beginPath(); g.arc(X(0), Y(0), (r + 0.25 * B) * k, a, a + Math.PI); g.closePath(); g.fill(); // counterweight opposite the pin
  g.strokeStyle = '#9B9B9B'; g.lineWidth = 0.55 * B * k; g.lineCap = 'round';
  g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(pinX), Y(pinY)); g.stroke(); g.lineCap = 'butt';
  g.fillStyle = '#C4C4C4'; g.beginPath(); g.arc(X(0), Y(0), 0.27 * B * k, 0, Math.PI * 2); g.fill();

  // conrod
  g.strokeStyle = '#A6A6A6'; g.lineWidth = 0.17 * B * k;
  g.beginPath(); g.moveTo(X(pinX), Y(pinY)); g.lineTo(X(0), Y(sDist)); g.stroke();
  g.fillStyle = '#A6A6A6';
  g.beginPath(); g.arc(X(pinX), Y(pinY), 0.33 * B * k, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(X(0), Y(sDist), 0.17 * B * k, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#F2F2F0';
  g.beginPath(); g.arc(X(pinX), Y(pinY), 0.24 * B * k, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(X(0), Y(sDist), 0.1 * B * k, 0, Math.PI * 2); g.fill();

  if (stress && !zoom) drawStress(g, X, Y, k, h, s, e, c, crown, sDist, pinX, pinY, B, R);

  // header text
  // stroke readout lives under the timing ring, clear of the section drawing
  const ringH = Math.min(h - 58, ringW + 10);
  drawTimingRing(g, secW, 0, ringW, ringH, phi, valveless ? null : { in: events(s.cams!.in, s.inAdv), ex: events(exL!, s.exAdv), hi: exL !== s.cams!.ex }, e.diesel ? null : 720 - s.sparkBtdc);
  // the longest stroke name is wider than a narrow ring: slide the readout left to keep it whole
  g.font = `700 15px ${SANS}`;
  const tx = Math.min(secW + ringW / 2, w - g.measureText('Compression stroke').width / 2 - 8);
  g.textAlign = 'center';
  g.fillStyle = PHASE_COLORS[st]; g.font = `700 15px ${SANS}`;
  g.fillText(st[0].toUpperCase() + st.slice(1) + ' stroke', tx, ringH + 14);
  g.font = `12px ${FONT}`; g.fillStyle = '#D6D3D1';
  g.fillText(valveless ? 'ports, no valves' : `in ${inMm.toFixed(1)} · ex ${exMm.toFixed(1)} mm`, tx, ringH + 32);
  if (gap <= 0) { g.textAlign = 'left'; badge(g, tx - 48, ringH + 40, 'Valve hits piston', '#EF4444'); }
  else if (s.vtec) { g.textAlign = 'left'; badge(g, tx - 22, ringH + 40, 'VTEC', '#EF4444'); }
}

/** Where the last reversion puff is: cycle phase seen last frame, and age 0..1. */
const revert = { phi: 0, t: 1 };
const kN = (n: number) => { const v = Math.abs(n) / 1000; return `${v.toFixed(v < 10 ? 1 : 0)} kN`; };
const GAS = '#FF6B1A', PULL = '#7DB4FF';

/** Live forces: gas on the crown (down), inertia at the wrist pin, and what is left for the rod: squeezed or stretched. */
function drawStress(g: CanvasRenderingContext2D, X: XY, Y: XY, k: number, h: number, s: SimState, e: EnginePreset, c: CylinderGeom, crown: number, pin: number, pinX: number, pinY: number, B: number, R: number) {
  const f = pistonLoad(s, e, c), rod = f.gas - f.inertia, two = e.twoStroke;
  // both arrows share one scale: the pull at the redline draws one bore long; bigger loads saturate instead of leaving the panel
  const ref = Math.max(f.pull, (f.pull * e.redline * e.redline) / Math.max(1, s.rpm * s.rpm)), len = (n: number) => Math.sign(n) * 1.15 * B * Math.tanh(Math.abs(n) / Math.max(1, ref) / 1.15);
  const arrow = (x: number, y0: number, y1: number, col: string) => {
    if (Math.abs(y1 - y0) * k < 3) return;
    const d = Math.sign(y1 - y0), hd = Math.min(9, (Math.abs(y1 - y0) * k) / 2);
    const path = () => { g.beginPath(); g.moveTo(X(x), Y(y0)); g.lineTo(X(x), Y(y1) + d * hd); g.moveTo(X(x) - hd * 0.8, Y(y1) + d * hd); g.lineTo(X(x), Y(y1)); g.lineTo(X(x) + hd * 0.8, Y(y1) + d * hd); g.closePath(); };
    g.lineJoin = 'miter';
    path(); g.strokeStyle = '#0B0B0C'; g.lineWidth = 7; g.stroke();
    path(); g.strokeStyle = g.fillStyle = col; g.lineWidth = 3.5; g.stroke(); g.fill();
  };
  // the rod takes the difference
  const strain = Math.min(1, Math.abs(rod) / Math.max(1, ref));
  g.strokeStyle = rod < 0 ? PULL : GAS; g.globalAlpha = 0.25 + 0.75 * strain; g.lineWidth = 0.09 * B * k; g.lineCap = 'round';
  g.beginPath(); g.moveTo(X(pinX), Y(pinY)); g.lineTo(X(0), Y(pin)); g.stroke(); g.globalAlpha = 1; g.lineCap = 'butt';
  const down = len(f.gas), up = len(f.inertia);
  for (const x of [-0.55, 0, 0.55]) arrow(x * R, crown + (down > 0 ? 0.02 * B : -0.02 * B), crown - down * (x ? 0.8 : 1), GAS);
  arrow(0.28 * R, pin, pin + up, PULL); arrow(-0.28 * R, pin, pin + up, PULL);
  // figures, bottom left, clear of the crankcase circle
  g.textAlign = 'left';
  const share = Math.round((s.rpm / e.redline) ** 2 * 100), rows: [string, string, string][] = [
    ['Gas', `${kN(f.gas)} ${f.gas < 0 ? 'up' : 'down'}`, GAS], ['Inertia', `${kN(f.inertia)} ${f.inertia < 0 ? 'down' : 'up'}`, PULL],
    ['Rod', `${kN(rod)} ${rod < 0 ? 'pull' : 'push'}`, rod < 0 ? PULL : GAS], [two ? 'Peak pull, TDC' : 'Peak pull, exhaust TDC', '', '#A8A29E'], ['', `${kN(f.pull)}, ${share}% of redline`, PULL],
  ];
  rows.forEach(([name, val, col], i) => {
    const y = h - 12 - (rows.length - 1 - i) * 16;
    g.font = `12px ${SANS}`; const w = g.measureText(name).width; g.font = `600 12px ${FONT}`; const vw = val ? g.measureText(val).width : 0, vx = 10 + (name ? (val ? 48 : w) : 0);
    g.fillStyle = 'rgba(11,11,12,0.72)'; g.fillRect(6, y - 12, (val ? vx + vw : 10 + w) - 2, 16);
    g.font = `12px ${SANS}`; g.fillStyle = val ? '#A8A29E' : col; g.fillText(name, 10, y);
    if (val) { g.font = `600 12px ${FONT}`; g.fillStyle = col; g.fillText(val, vx, y); }
  });
}

function hatch(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.strokeStyle = '#232323'; g.lineWidth = 1; g.beginPath();
  for (let d = -h; d < w; d += 7) { g.moveTo(x + d, y + h); g.lineTo(x + d + h, y); }
  g.stroke(); g.restore();
}

function badge(g: CanvasRenderingContext2D, x: number, y: number, text: string, col: string) {
  g.font = `700 11px ${SANS}`;
  const tw = g.measureText(text).width + 10;
  g.fillStyle = col; g.fillRect(x, y, tw, 16);
  g.fillStyle = '#0B0B0C'; g.fillText(text, x + 5, y + 12);
}

const kins = new WeakMap<EnginePreset, Record<Side, Kin>>();
/** Section geometry. Pushrod engines are unfolded: each valve sits on its own side with its lifter and lobe beside the bore. */
function kin2D(e: EnginePreset, side: Side) {
  let v = kins.get(e);
  if (!v) {
    const o = e.valvetrain === 'OHV' ? { cam: [0.98 * e.boreMm, e.strokeMm / 2 + 0.62 * e.rodMm] as Pt, x: 0.265 * e.boreMm } : undefined;
    v = { in: kinematics(e, 'in', o), ex: kinematics(e, 'ex', o) }; kins.set(e, v);
  }
  return v[side];
}
const outlines = new WeakMap<Lobe, Pt[]>();

/** One valve with its seat, guide, spring, retainer, keepers, follower and lobe. `m` mirrors the intake side; φ includes cam advance. */
function drawValvetrain(g: CanvasRenderingContext2D, e: EnginePreset, q: Kin, m: number, ox: number, oy: number, k: number, phi: number, lobe: Lobe, lift: number, vtec: { hi: Lobe; pin: number } | null) {
  const d = headDims(e), B = d.B, px = 1 / k, p = q.pose(lift), ohv = q.type === 'ohv-pushrod', stem = 0.026 * B;
  const dir = m * camDirection(e), locked = !!vtec && vtec.pin >= 1;
  const poly = (pts: Pt[]) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
  const box = (x: number, y: number, w: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const disc = (x: number, y: number, r: number, col: string, line?: string) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = col; g.fill(); if (line) { g.strokeStyle = line; g.lineWidth = px; g.stroke(); } };
  const cam = (L: Lobe, fill: string | null, line: string) => {
    let pts = outlines.get(L); if (!pts) { pts = lobeOutline(q, L, dir); outlines.set(L, pts); }
    g.save(); g.translate(...q.cam); g.rotate((-dir * phi * DEG) / 2); poly(pts);
    if (fill) { g.fillStyle = fill; g.fill(); } else g.setLineDash([3 * px, 3 * px]);
    g.strokeStyle = line; g.lineWidth = 1.3 * px; g.stroke(); g.setLineDash([]);
    if (fill) { disc(0, 0, q.rb * 0.4, '#0B0B0C'); box(-px, -q.rb * 0.4, 2 * px, q.rb * 0.4, '#D6D3D1'); }
    g.restore();
  };
  /** Outline around circles in the arm frame. */
  const arm = (cs: [number, number, number][], fill: string) => {
    g.beginPath();
    g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = fill;
    for (let i = 0; i < cs.length; i++) { const a = cs[i], b = cs[(i + 1) % cs.length]; g.lineWidth = 2 * Math.min(a[2], b[2]); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    for (const [x, y, r] of cs) disc(x, y, r, fill);
    g.lineCap = 'butt';
  };

  g.save();
  g.translate(ox, oy); g.scale(m * k, -k);                       // bore frame in mm, y up, mirrored for the intake side
  if (ohv) {
    // lobe in the block, roller lifter, pushrod
    cam(lobe, '#57534E', '#A8A29E');
    const y = q.cam[1] + q.rb + q.rr + p.lifter;
    box(q.cam[0] - 0.075 * B, y + q.rr * 0.5, 0.15 * B, q.lifterH - q.rr * 0.5, '#8A8D91'); disc(q.cam[0], y, q.rr, '#C4C4C4', '#0B0B0C');
    g.strokeStyle = '#D6D3D1'; g.lineWidth = 0.045 * B; g.beginPath(); g.moveTo(q.cam[0], y + q.lifterH); g.lineTo(...p.cup); g.stroke();
  }
  g.translate(...q.seat); g.rotate(-q.beta);
  const vR = q.vR, mg = 0.016 * B, half = (pts: Pt[]) => poly([...pts, ...pts.map(([x, y]): Pt => [-x, y]).reverse()]);
  // seat insert, guide, spring seat
  for (const sg of [-1, 1]) {
    poly([[sg * vR * 0.84, mg + 0.035 * B], [sg * vR, mg], [sg * vR * 1.12, mg], [sg * vR * 1.12, mg + 0.065 * B], [sg * vR * 0.84, mg + 0.065 * B]]); g.fillStyle = '#9CA3AF'; g.fill();
    box(sg > 0 ? stem : -stem * 1.9, d.springSeat * 0.36, stem * 0.9, d.springSeat * 0.72, '#B5803A');
  }
  box(-d.springR * 1.25, d.springSeat - 0.014 * B, d.springR * 2.5, 0.014 * B, '#8A8D91');
  // valve
  g.save(); g.translate(0, -lift);
  half([[0, 0], [vR, 0], [vR, mg], [vR * 0.86, mg + 0.03 * B], [vR * 0.5, 0.075 * B], [stem * 1.6, 0.13 * B], [stem, 0.2 * B], [stem, q.Lv]]);
  g.fillStyle = m < 0 ? '#DADADA' : '#C08550'; g.fill();
  g.restore();
  // progressive spring: cut wire sections on both sides, front half-turns between them
  const ret = q.Lv - 0.07 * B - lift, y = coilHeights(ret - 0.012 * B - d.springSeat, d.wire * 2, COILS * 8), R = d.springR;
  g.strokeStyle = m < 0 ? '#6EE7B7' : '#FDBA74'; g.lineWidth = d.wire * 1.7; g.lineCap = 'round';
  for (let i = 0; i < COILS; i++) { g.beginPath(); g.moveTo(-R, d.springSeat + y[i * 8]); g.lineTo(R, d.springSeat + y[i * 8 + 4]); g.stroke(); }
  g.lineCap = 'butt';
  for (let i = 0; i <= COILS * 2; i++) disc(i % 2 ? R : -R, d.springSeat + y[i * 4], d.wire, '#E7E5E4', '#0B0B0C');
  // retainer and split keepers
  half([[stem * 1.5, ret - 0.02 * B], [R * 0.72, ret - 0.02 * B], [R * 0.8, ret], [R * 1.12, ret], [R * 1.12, ret + 0.012 * B], [R * 0.72, ret + 0.022 * B], [stem * 1.7, ret + 0.03 * B]]); g.fillStyle = '#9AA3B5'; g.fill();
  for (const sg of [-1, 1]) { poly([[sg * stem, ret - 0.022 * B], [sg * stem * 1.45, ret - 0.022 * B], [sg * stem * 1.75, ret + 0.04 * B], [sg * stem, ret + 0.04 * B]]); g.fillStyle = '#E0C37A'; g.fill(); }

  if (q.type === 'dohc-bucket') {
    const t = q.Lv - lift, b = BUCKET_R * B;
    poly([[-b, t - 0.2 * B], [-b, t + q.bucketTop], [b, t + q.bucketTop], [b, t - 0.2 * B], [b * 0.9, t - 0.2 * B], [b * 0.9, t], [-b * 0.9, t], [-b * 0.9, t - 0.2 * B]]);
    g.fillStyle = '#8A8D91'; g.fill(); g.strokeStyle = '#D6D3D1'; g.lineWidth = px; g.stroke();
    cam(lobe, '#57534E', '#A8A29E');
  } else {
    if (q.type !== 'ohv-pushrod' && q.type !== 'sohc-rocker') box(q.pivot[0] - 0.05 * B, q.pivot[1] - 0.25 * B, 0.1 * B, 0.22 * B, '#6B7075'); // lash adjuster
    g.save(); g.translate(...q.pivot); g.rotate(p.angle);
    const [rx, ry] = q.roller;
    if (ohv || q.type === 'sohc-rocker') { arm([[0, 0, 0.06 * B], [q.pad, 0, q.padR], [rx, ry, ohv ? 0.035 * B : q.rr]], '#85898D'); disc(0, 0, 0.035 * B, '#0B0B0C', '#D6D3D1'); } else {
      arm([[0, 0, 0.045 * B], [rx, ry - 0.02 * B, 0.045 * B], [q.pad, 0, q.padR * 0.95]], '#85898D');
      disc(rx, ry, q.rr, '#C4C4C4', '#0B0B0C'); disc(rx, ry, 0.022 * B, '#3C3F43');
    }
    if (vtec) disc(q.pad * 0.8, 0, 0.026 * B, locked ? '#EF4444' : '#0B0B0C', '#EF4444'); // locking pin: solid when engaged
    g.restore();
    if (!ohv) { // on VTEC the idle lobe shows as a dashed outline behind the working one
      if (vtec) cam(locked ? lobe : vtec.hi, null, locked ? '#78716C' : '#EF444488');
      cam(locked ? vtec!.hi : lobe, locked ? '#7F1D1D' : '#57534E', locked ? '#EF4444' : '#A8A29E');
    }
  }
  g.restore();
}

/** 720° valve-timing ring: one revolution of the dial = one full 4-stroke cycle. 0° (top) = firing TDC. */
function drawTimingRing(g: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, phi: number, cam: { in: { open: number; close: number }; ex: { open: number; close: number }; hi: boolean } | null, spark: number | null) {
  const cx = x0 + w / 2, cy = y0 + h / 2, R = Math.min(w / 2 - 34, h / 2 - 26); // the BDC labels sit beside the ring
  if (R < 12) return; // panel squeezed too small to draw a legible ring
  const ang = (d: number) => (d / 720) * Math.PI * 2 - Math.PI / 2;
  const strokes = ['power', 'exhaust', 'intake', 'compression'] as const;
  strokes.forEach((sname, i) => {
    g.strokeStyle = PHASE_COLORS[sname]; g.globalAlpha = 0.22; g.lineWidth = R * 0.32;
    g.beginPath(); g.arc(cx, cy, R * 0.7, ang(i * 180), ang((i + 1) * 180)); g.stroke();
    g.globalAlpha = 1;
    if (R < 62) return; // too small to label legibly; colours match the legend above the 3D view
    g.fillStyle = PHASE_COLORS[sname]; g.font = `600 11px ${SANS}`; g.textAlign = 'center';
    const m = ang(i * 180 + 90);
    g.fillText(sname === 'compression' ? 'Comp.' : sname[0].toUpperCase() + sname.slice(1), cx + Math.cos(m) * R * 0.7, cy + Math.sin(m) * R * 0.7 + 4);
  });
  const arc = (p: { open: number; close: number }, rad: number, col: string) => {
    g.strokeStyle = col; g.lineWidth = 4; g.beginPath(); g.arc(cx, cy, rad, ang(p.open), ang(p.close)); g.stroke();
  };
  if (cam) {
    arc(cam.in, R * 1.0, '#34D399');
    arc(cam.ex, R * 1.08, cam.hi ? '#EF4444' : '#A8A29E');
  }
  g.strokeStyle = '#262626'; g.lineWidth = 1; g.beginPath(); g.arc(cx, cy, R * 0.92, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#A8A29E'; g.font = `11px ${SANS}`; g.textAlign = 'center';
  for (const [d, t] of [[0, 'TDC fire'], [180, 'BDC'], [360, 'TDC'], [540, 'BDC']] as const) {
    const a = ang(d); g.fillText(t, cx + Math.cos(a) * (R + 17), cy + Math.sin(a) * (R + 17) + 3);
  }
  // spark marker
  if (spark !== null) { g.fillStyle = '#FFFFFF'; const sa = ang(spark); g.beginPath(); g.arc(cx + Math.cos(sa) * R * 0.92, cy + Math.sin(sa) * R * 0.92, 3.5, 0, Math.PI * 2); g.fill(); }
  // pointer
  const pa = ang(phi);
  g.strokeStyle = '#F2F2F0'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(pa) * R * 1.12, cy + Math.sin(pa) * R * 1.12); g.stroke();
  g.fillStyle = '#F2F2F0'; g.beginPath(); g.arc(cx, cy, 3, 0, Math.PI * 2); g.fill();
  g.font = `600 13px ${FONT}`; g.fillText(`${phi.toFixed(0)}°`, cx, cy + R * 0.2 + 8);
}

const wrapDeg = (d: number) => ((d % 720) + 720) % 720;
type XY = (v: number) => number;
const twoStrokeExTop = (B: number, r: number, L: number, ch: number) => pinDistance(110, r, L) + ch + 0.01 * B;

/** Two-stroke ports in the cylinder wall: the piston crown is the valve. Exhaust right, transfer left, reed + carb below. */
function drawTwoStrokePorts(g: CanvasRenderingContext2D, X: XY, Y: XY, k: number, e: EnginePreset, s: SimState, crown: number, B: number, R: number, r: number, L: number, ch: number, deck: number) {
  const exTop = twoStrokeExTop(B, r, L, ch), trTop = pinDistance(125, r, L) + ch;
  const port = (x0: number, top: number, hgt: number, col: string, label: string, side: number) => {
    const open = Math.min(1, Math.max(0, (top - crown) / hgt));
    g.fillStyle = '#0B0B0C'; g.fillRect(X(x0), Y(top), 0.18 * B * k, hgt * k);
    if (open > 0) { g.fillStyle = col; g.globalAlpha = 0.25 + 0.6 * open; g.fillRect(X(x0), Y(top), 0.18 * B * k, hgt * k); g.globalAlpha = 1; }
    if (B * k > 70) { g.fillStyle = col; g.font = `600 11px ${SANS}`; g.textAlign = 'center'; g.fillText(label, X(x0 + side * 0.6 * B), Y(top - hgt) + 14); }
  };
  port(R, exTop, 0.38 * B, '#FF8A3D', 'Exhaust port', 1);
  // exhaust duct out to the expansion chamber
  g.fillStyle = '#141414'; g.fillRect(X(R + 0.18 * B), Y(exTop), 0.9 * B * k, 0.38 * B * k);
  g.strokeStyle = '#4D4D4D'; g.lineWidth = 1; g.strokeRect(X(R + 0.18 * B), Y(exTop), 0.9 * B * k, 0.38 * B * k);
  port(-R - 0.18 * B, trTop, 0.3 * B, '#34D399', 'Transfer', -1);
  // the third window: a boost port in the back of the liner, aimed at the head
  const bw = 0.34 * B, open3 = Math.min(1, Math.max(0, (trTop - crown) / (0.26 * B)));
  g.setLineDash([3, 3]); g.strokeStyle = '#6EE7B7'; g.lineWidth = 1; g.strokeRect(X(-bw / 2), Y(trTop), bw * k, 0.26 * B * k); g.setLineDash([]);
  if (open3) { g.fillStyle = '#34D399'; g.globalAlpha = 0.35 * open3; g.fillRect(X(-bw / 2), Y(trTop), bw * k, 0.26 * B * k * open3); g.globalAlpha = 1; }
  if (e.id !== 'yz250') return;
  // power valve: a blade that lowers the exhaust port top at low rpm (YPVS)
  const pv = Math.min(1, Math.max(0, (s.rpm - 5500) / 2500));
  g.fillStyle = '#A8A29E'; g.fillRect(X(R), Y(exTop + 0.06 * B), 0.18 * B * k, (0.04 + 0.12 * (1 - pv)) * B * k);
  if (B * k > 70) { g.font = `11px ${SANS}`; g.fillStyle = '#A8A29E'; g.textAlign = 'center'; g.fillText(`power valve ${pv > 0.5 ? 'open' : 'low'}`, X(R + 0.6 * B), Y(exTop - 0.38 * B) + 28); }
  void deck;
}

/**
 * Fuel delivery synced to the cycle. Carburettor: continuous mist pulled in with the air. Port injection: a fan spray
 * onto the back of the intake valve. Direct: a high-pressure needle jet into the chamber on the intake stroke.
 * Dual: both, port at light load crossfading to direct under load. Diesel: central multi-hole injector near TDC,
 * lit by compression heat. Spray length and density follow fuel flow (E85 sprays visibly longer).
 */
function drawFuel(g: CanvasRenderingContext2D, X: XY, Y: XY, k: number, e: EnginePreset, s: SimState, phi: number, B: number, R: number, deck: number, headH: number, crown: number, intake: readonly (readonly [number, number])[] | null, inLift: number) {
  if (!s.running || s.fuelGs <= 0) return;
  const sys = fuelSystemOf(e), load = s.throttle;
  const span = Math.min(300, 30 + s.duty * 2.6);
  const dense = Math.min(1, 0.35 + s.duty / 120);
  const cone = (x0: number, y0: number, x1: number, y1: number, half: number, col: string, a: number) => {
    const dx = x1 - x0, dy = y1 - y0, n = Math.hypot(dx, dy) || 1, px = -dy / n * half, py = dx / n * half;
    const grd = g.createLinearGradient(X(x0), Y(y0), X(x1), Y(y1));
    grd.addColorStop(0, col); grd.addColorStop(1, 'rgba(159,231,225,0)');
    g.fillStyle = grd; g.globalAlpha = a;
    g.beginPath(); g.moveTo(X(x0), Y(y0)); g.lineTo(X(x1 + px), Y(y1 + py)); g.lineTo(X(x1 - px), Y(y1 - py)); g.closePath(); g.fill();
    g.globalAlpha = 1;
  };
  const injector = (x: number, y: number, ang: number, len: number) => {
    g.save(); g.translate(X(x), Y(y)); g.rotate(ang);
    g.fillStyle = '#3F3F46'; g.fillRect(-0.04 * B * k, -len * k, 0.08 * B * k, len * k);
    g.fillStyle = '#A8A29E'; g.fillRect(-0.025 * B * k, -0.03 * B * k, 0.05 * B * k, 0.03 * B * k);
    g.restore();
  };
  const within = (start: number) => wrapDeg(phi - start) < span;
  if (sys === 'carb') {
    // venturi + throttle blade on the intake runner, mist drawn in whenever air flows
    const [ox, oy] = intake ? intake[3] : [-R - 0.8 * B, 0.1 * B];
    g.strokeStyle = '#4D4D4D'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(X(ox - 0.1 * B), Y(oy + 0.28 * B)); g.quadraticCurveTo(X(ox + 0.1 * B), Y(oy + 0.1 * B), X(ox + 0.3 * B), Y(oy + 0.28 * B)); g.stroke();
    g.beginPath(); g.moveTo(X(ox - 0.1 * B), Y(oy - 0.28 * B)); g.quadraticCurveTo(X(ox + 0.1 * B), Y(oy - 0.1 * B), X(ox + 0.3 * B), Y(oy - 0.28 * B)); g.stroke();
    const blade = (1 - load) * 1.2;
    g.strokeStyle = '#D6D3D1'; g.lineWidth = 2; g.beginPath();
    g.moveTo(X(ox + 0.1 * B - Math.sin(blade) * 0.1 * B), Y(oy - Math.cos(blade) * 0.1 * B)); g.lineTo(X(ox + 0.1 * B + Math.sin(blade) * 0.1 * B), Y(oy + Math.cos(blade) * 0.1 * B)); g.stroke();
    const flow = e.twoStroke ? 0.6 + 0.4 * load : inLift;
    if (flow > 0.05) for (let i = 0; i < 14; i++) {
      const t = ((performance.now() / 600) * (0.5 + s.rpm / 8000) + i / 14) % 1;
      const pts = intake ?? [[ox, oy], [ox + 0.6 * B, oy + 0.2 * B], [ox + 1.0 * B, oy + 0.3 * B], [ox + 1.2 * B, oy + 0.3 * B]] as const;
      const seg = Math.min(2, Math.floor((1 - t) * 3)), f = (1 - t) * 3 - seg;
      const x = pts[3 - seg][0] + (pts[2 - seg][0] - pts[3 - seg][0]) * f, y = pts[3 - seg][1] + (pts[2 - seg][1] - pts[3 - seg][1]) * f;
      g.fillStyle = '#9FE7E1'; g.globalAlpha = 0.25 * flow * dense;
      g.beginPath(); g.arc(X(x) + Math.sin(i * 7.1) * 3, Y(y) + Math.cos(i * 3.3) * 3, 2.2, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    if (B * k > 70) { g.fillStyle = '#9FE7E1'; g.font = `600 11px ${SANS}`; g.textAlign = 'center'; g.fillText('Carb', X(ox + 0.1 * B), Y(oy + 0.32 * B) - 4); }
    return;
  }
  if (e.twoStroke) {
    // electronic injection straight into the crankcase: a pulse on the up stroke, while the case draws air
    injector(-R - 0.1 * B, 0.12 * B, 1.1, 0.34 * B);
    if (phi > 380 && phi < 380 + span * 0.7) cone(-R - 0.08 * B, 0.1 * B, 0.1 * B, 0.02 * B, 0.2 * B, '#9FE7E1', 0.75 * dense);
    if (B * k > 70) { g.fillStyle = '#9FE7E1'; g.font = `600 11px ${SANS}`; g.textAlign = 'right'; g.fillText('Injector', X(-R - 0.24 * B), Y(-0.05 * B)); }
    return;
  }
  const portShare = sys === 'port' ? 1 : sys === 'dual' ? Math.max(0, 1 - load * 1.4) : 0;
  const directShare = sys === 'direct' ? 1 : sys === 'dual' ? Math.min(1, load * 1.4) : 0;
  if (portShare > 0 && intake) {
    const [ax, ay] = intake[2], [vx, vy] = intake[0];
    injector(ax + 0.05 * B, ay + 0.2 * B, 0.5, 0.32 * B);
    if (within(300)) cone(ax + 0.02 * B, ay + 0.17 * B, vx, vy + 0.15 * B, 0.12 * B, '#9FE7E1', 0.7 * dense * portShare);
  }
  if (directShare > 0) {
    if (e.diesel) {
      // central common-rail injector; multi-hole plumes near TDC, then the charge self-ignites from compression heat
      injector(0, deck + headH * 0.92, 0, headH * 0.9);
      if (within(705)) for (const a of [-0.75, -0.35, 0.35, 0.75]) cone(0, deck - 0.02 * B, Math.sin(a) * R * 0.95, deck - Math.cos(a) * R * 0.5, 0.05 * B, '#E7F4F2', 0.8 * dense);
      if (phi < 40) {
        const grd = g.createRadialGradient(X(0), Y(deck - 0.1 * B), 0, X(0), Y(deck - 0.1 * B), R * k);
        grd.addColorStop(0, 'rgba(255,176,32,0.8)'); grd.addColorStop(1, 'rgba(255,107,26,0)');
        g.fillStyle = grd; g.globalAlpha = 1 - phi / 40; g.fillRect(X(-R), Y(deck), 2 * R * k, (deck - crown) * k); g.globalAlpha = 1;
      }
    } else {
      // side-mounted DI injector; 350 bar needle jet into the chamber on the intake stroke
      injector(-0.32 * R, deck + headH * 0.75, 0.25, headH * 0.7);
      if (within(400)) cone(-0.3 * R, deck - 0.01 * B, 0.25 * R, Math.max(crown + 0.05 * B, deck - 0.7 * B), 0.045 * B, '#E7F4F2', 0.85 * dense * directShare);
    }
  }
}

function drawFlame(g: CanvasRenderingContext2D, x: number, y: number, len: number, soot: number, sootR = 0) {
  if (len > 1) {
    const grd = g.createLinearGradient(x, y, x + len, y);
    grd.addColorStop(0, 'rgba(255,244,224,0.95)'); grd.addColorStop(0.35, 'rgba(255,176,32,0.85)'); grd.addColorStop(1, 'rgba(255,107,26,0)');
    g.fillStyle = grd; g.beginPath(); g.moveTo(x, y - len * 0.12);
    for (let i = 1; i <= 6; i++) g.lineTo(x + (len * i) / 6, y + (Math.random() - 0.5) * len * 0.25 * (1 - i / 7));
    g.lineTo(x, y + len * 0.12); g.closePath(); g.fill();
  }
  if (soot > 0.05) {
    g.fillStyle = `rgba(20,20,20,${0.6 * soot})`;
    for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(x + (sootR || len) * (0.3 + i * 0.35), y - i * 4, (sootR || len) * (0.18 + 0.1 * i) * soot + 2, 0, Math.PI * 2); g.fill(); }
  }
}
