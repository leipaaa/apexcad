import type { EnginePreset } from '../types/engine';

/** 1 CSS mm, the size a browser holds a millimetre to be. */
const MM = 96 / 25.4;
/** How small the engine really is: its bore next to a one-euro coin (23.25 mm) and a millimetre ruler, all in CSS millimetres. */
export default function ScaleBadge({ engine: e }: { engine: EnginePreset }) {
  const coin = 23.25 * MM, w = 52 * MM, h = coin + 26;
  return (
    <figure className="scale-badge">
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Real size: ${e.boreMm} mm bore beside a 23.25 mm one-euro coin`}>
        <circle cx={coin / 2 + 1} cy={coin / 2 + 1} r={coin / 2} fill="#b99b52" /><circle cx={coin / 2 + 1} cy={coin / 2 + 1} r={coin * 0.35} fill="#b9bbbd" />
        <text x={coin / 2 + 1} y={coin / 2 + 6} textAnchor="middle" fontSize="15" fontWeight="700" fill="#4a4b4e">€1</text>
        <circle cx={coin * 1.6} cy={coin / 2 + 1} r={(e.boreMm / 2) * MM} fill="none" stroke="#e5322d" strokeWidth="1.5" /><text x={coin * 1.6} y={coin / 2 + 5} textAnchor="middle" fontSize="10" fill="#f2f2f0">bore</text>
        {Array.from({ length: 51 }, (_, i) => <line key={i} x1={1 + i * MM} x2={1 + i * MM} y1={h - 18} y2={h - 18 + (i % 10 ? (i % 5 ? 4 : 6) : 9)} stroke="#c9c6c1" strokeWidth="0.8" />)}
        {[0, 1, 2, 3, 4, 5].map(c => <text key={c} x={1 + c * 10 * MM} y={h - 1} textAnchor={c ? c === 5 ? 'end' : 'middle' : 'start'} fontSize="8.5" fill="#8f8c88">{c}{c === 5 ? ' cm' : ''}</text>)}
      </svg>
      <figcaption>1:1 on a standard display</figcaption>
    </figure>
  );
}
