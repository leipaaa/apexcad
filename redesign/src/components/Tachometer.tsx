import { useEffect, useRef } from 'react';
import type { EnginePreset } from '../types/engine';
import { onFrame } from '../sim/bus';

const A0 = -130, SWEEP = 260, C = 200;
const at = (deg: number, r: number) => [C + Math.sin((deg * Math.PI) / 180) * r, C - Math.cos((deg * Math.PI) / 180) * r] as const;
const SELF_TEST_MS = 1300;

/** White-faced analog tachometer on the live sim. On load the needle does the ignition self-test sweep. */
export default function Tachometer({ engine: e }: { engine: EnginePreset }) {
  const needle = useRef<SVGGElement>(null);
  const digits = useRef<SVGTextElement>(null);
  const max = Math.ceil((e.redline * 1.08) / 1000);           // dial end, ×1000 rpm
  const step = max > 12 ? 2 : 1;
  const end = Math.ceil(max / step) * step;
  const deg = (k: number) => A0 + (k / end) * SWEEP;
  const live = useRef(end);
  live.current = end;

  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now();
    return onFrame(s => {
      const t = (performance.now() - t0) / SELF_TEST_MS;
      const test = !still && t < 1 ? Math.sin(Math.PI * t) ** 2 : 0;
      const frac = Math.max(test, Math.min(1.02, s.rpm / 1000 / live.current));
      if (needle.current) needle.current.style.transform = `rotate(${A0 + frac * SWEEP}deg)`;
      if (digits.current) digits.current.textContent = Math.round(s.rpm).toLocaleString('en-US');
    });
  }, []);

  const minor = Array.from({ length: (end / step) * 10 + 1 }, (_, i) => (i * step) / 10);
  const [rx0, ry0] = at(deg(e.redline / 1000), 168), [rx1, ry1] = at(deg(end), 168);
  const major = Array.from({ length: end / step + 1 }, (_, i) => i * step);
  return (
    <svg className="tacho" viewBox="0 0 400 400" role="img" aria-label={`Tachometer for the ${e.name}, redline ${e.redline.toLocaleString('en-US')} rpm`}>
      <circle cx={C} cy={C} r={198} className="t-bezel" />
      <circle cx={C} cy={C} r={186} className="t-face" />
      <path d={`M${rx0} ${ry0}A168 168 0 0 1 ${rx1} ${ry1}`} className="t-red" />
      {minor.map((k, i) => {
        const big = i % 10 === 0, mid = i % 5 === 0;
        const [x0, y0] = at(deg(k), 177), [x1, y1] = at(deg(k), big ? 150 : mid ? 160 : 166);
        return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} className={big ? 't-maj' : 't-min'} />;
      })}
      {major.map(k => { const [x, y] = at(deg(k), 126); return <text key={k} x={x} y={y + 13} className="t-num">{k}</text>; })}
      <text x={C} y={148} className="t-unit">rpm × 1000</text>
      <text x={C} y={272} className="t-name">{e.name}</text>
      <rect x={150} y={286} width={100} height={34} rx={3} className="t-window" />
      <text ref={digits} x={C} y={310} className="t-digits">0</text>
      <g ref={needle} className="t-needle">
        <path d="M196.5 236L198.6 42L201.4 42L203.5 236Z" />
      </g>
      <circle cx={C} cy={C} r={17} className="t-hub" />
    </svg>
  );
}
