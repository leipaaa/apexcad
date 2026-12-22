import { useMemo } from 'react';
import type { CamLab, EnginePreset, InductionConfig } from '../types/engine';
import { isTurbo, sweep, type DynoCurve } from '../sim/dyno';
import { FONT, useCanvas } from './useCanvas';

interface Props { engine: EnginePreset; induction: InductionConfig; cam: CamLab; rival?: EnginePreset | null }

/** Stock, or the rival engine when one is picked, (dashed) vs current setup (solid): HP, Nm, boost vs RPM, with a live cursor at the current RPM. */
export default function DynoChart({ engine: e, induction, cam, rival }: Props) {
  const stock = useMemo(() => sweep(e, null), [e]);
  const cur = useMemo(() => sweep(e, induction, 120, cam), [e, induction, cam]);
  const foe = useMemo(() => (rival ? sweep(rival, null) : null), [rival]);
  const ref = useCanvas((g, w, h, s) => {
    // dyno-sheet layout: torque on the left axis, power on the right, boost as a band along the bottom
    const pl = 40, pr = 40, pt = 14, pb = 22;
    const W = w - pl - pr, H = h - pt - pb;
    const rpmMin = Math.floor(Math.min(stock.rpm[0], foe?.rpm[0] ?? Infinity) / 500) * 500, rpmMax = Math.max(e.redline, rival?.redline ?? 0);
    const nmMax = niceMax(Math.max(cur.maxNm, stock.maxNm, foe?.maxNm ?? 0) * 1.12), hpMax = niceMax(Math.max(cur.maxHp, stock.maxHp, foe?.maxHp ?? 0) * 1.12);
    const bPeak = Math.max(...cur.boost, ...stock.boost);
    const bH = bPeak > 0.01 ? H * 0.22 : 0, bMax = Math.max(0.5, Math.ceil(bPeak * 2) / 2);
    const X = (r: number) => pl + ((r - rpmMin) / (rpmMax - rpmMin)) * W;
    const YN = (v: number) => pt + H - (v / nmMax) * H;
    const YP = (v: number) => pt + H - (v / hpMax) * H;
    const YB = (v: number) => pt + H - (v / bMax) * bH;
    g.lineWidth = 1; g.font = `11px ${FONT}`;
    for (let i = 0; i <= 4; i++) {
      const y = pt + H - (H * i) / 4;
      g.strokeStyle = '#1d1d1d'; g.beginPath(); g.moveTo(pl, y); g.lineTo(pl + W, y); g.stroke();
      g.fillStyle = '#C08A2E'; g.textAlign = 'right'; g.fillText(((nmMax * i) / 4).toFixed(nmMax < 4 ? 2 : nmMax < 20 ? 1 : 0), pl - 5, y + 3);
      g.fillStyle = '#A8A29E'; g.textAlign = 'left'; g.fillText(((hpMax * i) / 4).toFixed(hpMax < 20 ? 1 : 0), pl + W + 5, y + 3);
    }
    g.fillStyle = '#8F8C88'; g.textAlign = 'center';
    const step = rpmMax - rpmMin > 25000 ? 5000 : rpmMax - rpmMin > 10000 ? 2000 : rpmMax - rpmMin > 5000 ? 1000 : 500;
    for (let r = Math.ceil(rpmMin / step) * step; r <= rpmMax; r += step) {
      g.strokeStyle = '#1d1d1d'; g.beginPath(); g.moveTo(X(r), pt); g.lineTo(X(r), pt + H); g.stroke();
      g.fillText(`${r / 1000}k`, X(r), h - 7);
    }
    // redline zone
    g.fillStyle = 'rgba(229,50,45,0.10)'; g.fillRect(X(e.redline * 0.97), pt, X(e.redline) - X(e.redline * 0.97), H);
    // boost band
    if (bH) {
      g.fillStyle = 'rgba(232,121,249,0.10)'; g.beginPath(); g.moveTo(X(cur.rpm[0]), pt + H);
      for (let i = 0; i < cur.rpm.length; i++) g.lineTo(X(cur.rpm[i]), YB(cur.boost[i]));
      g.lineTo(X(cur.rpm[cur.rpm.length - 1]), pt + H); g.fill();
      g.fillStyle = '#B57BC0'; g.textAlign = 'left'; g.fillText(`${bMax.toFixed(1)} bar`, pl + 4, YB(bMax) + 10);
    }
    const line = (c: DynoCurve, Y: (v: number) => number, key: 'hp' | 'nm' | 'boost', col: string, dashed: boolean, lw = 2) => {
      g.strokeStyle = col; g.lineWidth = dashed ? 1.2 : lw; g.setLineDash(dashed ? [4, 3] : []);
      g.beginPath();
      for (let i = 0; i < c.rpm.length; i++) { const y = Y(c[key][i]); i ? g.lineTo(X(c.rpm[i]), y) : g.moveTo(X(c.rpm[i]), y); }
      g.stroke(); g.setLineDash([]);
    };
    const changed = cur !== stock && (Math.abs(cur.maxHp - stock.maxHp) > 1 || Math.abs(cur.maxNm - stock.maxNm) > 1);
    if (foe) { line(foe, YN, 'nm', '#F59E0BB0', true); line(foe, YP, 'hp', '#F2F2F0B0', true); }
    else if (changed) { line(stock, YN, 'nm', '#F59E0B88', true); line(stock, YP, 'hp', '#F2F2F088', true); }
    if (bH) line(cur, YB, 'boost', '#E879F9', false, 1.5);
    line(cur, YN, 'nm', '#F59E0B', false); line(cur, YP, 'hp', '#F2F2F0', false, 2.4);
    // peak markers
    const peak = (key: 'hp' | 'nm') => { let k = 0; for (let i = 1; i < cur.rpm.length; i++) if (cur[key][i] > cur[key][k]) k = i; return k; };
    const kh = peak('hp'), kn = peak('nm');
    const tag = (x: number, y: number, txt: string, col: string) => {
      g.font = `600 11px ${FONT}`; const tw = g.measureText(txt).width + 8;
      const tx = Math.min(pl + W - tw, Math.max(pl, x - tw / 2)), ty = Math.max(pt, y - 18);
      g.fillStyle = 'rgba(12,12,12,0.85)'; g.fillRect(tx, ty, tw, 14);
      g.fillStyle = col; g.textAlign = 'left'; g.fillText(txt, tx + 4, ty + 10);
      g.beginPath(); g.arc(x, y, 2.5, 0, Math.PI * 2); g.fill();
    };
    tag(X(cur.rpm[kn]), YN(cur.nm[kn]), `${fig(cur.nm[kn])} Nm`, '#F59E0B');
    tag(X(cur.rpm[kh]), YP(cur.hp[kh]), `${fig(cur.hp[kh])} hp`, '#F2F2F0');
    // live cursor at the current rpm
    const rx = X(Math.min(rpmMax, Math.max(rpmMin, s.rpm)));
    g.strokeStyle = s.limiter ? '#EF4444' : 'rgba(242,242,240,0.45)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(rx, pt); g.lineTo(rx, pt + H); g.stroke();
    g.fillStyle = '#F2F2F0'; g.beginPath(); g.arc(rx, YP(Math.max(0, s.powerHp)), 3.5, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#F59E0B'; g.beginPath(); g.arc(rx, YN(Math.max(0, s.torqueNm)), 3.5, 0, Math.PI * 2); g.fill();
    g.font = `11px ${FONT}`; g.fillStyle = '#C08A2E'; g.textAlign = 'left'; g.fillText('Nm', 4, h - 7);
    g.fillStyle = '#A8A29E'; g.textAlign = 'right'; g.fillText('hp', w - 4, h - 7);
  });
  return (
    <div className="panel-body">
      <div className="fo-head">
        <span className="legend"><span><i style={{ background: '#F2F2F0' }} />Power, hp<span className="w"> (right)</span></span><span><i style={{ background: '#F59E0B' }} />Torque, Nm<span className="w"> (left)</span></span>{isTurbo(induction.kind) || induction.kind !== 'NA' ? <span><i style={{ background: '#E879F9' }} />Boost</span> : null}</span>
        <span className="muted">Peak <b className="num strong">{fig(cur.maxHp)} hp</b> · <b className="num strong">{fig(cur.maxNm)} Nm</b>{Math.abs(cur.maxHp - stock.maxHp) > 1 && <span className={cur.maxHp > stock.maxHp ? 'gain' : 'loss'}> {cur.maxHp > stock.maxHp ? '+' : '−'}{Math.abs(cur.maxHp - stock.maxHp).toFixed(0)} hp vs stock</span>}</span>
      </div>
      <canvas ref={ref} className="fill" role="img" aria-label={`Dyno chart, power, torque and boost against rpm. Peak ${cur.maxHp.toFixed(0)} hp and ${cur.maxNm.toFixed(0)} Nm${rival ? `, compared with ${rival.name}` : ''}`} />
    </div>
  );
}

/** Two decimals for an engine that makes less than ten of anything. */
const fig = (v: number) => v.toFixed(v < 10 ? 2 : 0);
function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p / 0.5) * 0.5 * p;
}
