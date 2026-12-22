import * as THREE from 'three';

/** Monotone-chain convex hull (CCW). */
export function convexHull(pts: THREE.Vector2[]) {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: THREE.Vector2[] = [], hi: THREE.Vector2[] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

/** Outline wrapped around circles [x, y, r]: forged arms, levers. */
export const armShape = (circles: [number, number, number][]) =>
  new THREE.Shape(convexHull(circles.flatMap(([x, y, r]) => Array.from({ length: 24 }, (_, i) => new THREE.Vector2(x + r * Math.cos(i * Math.PI / 12), y + r * Math.sin(i * Math.PI / 12))))));

/** Toothed wheel; a tooth points along angle `phase`. Rounded flanks, so sprockets, belt pulleys and spur gears share it. */
export function toothedShape(teeth: number, r: number, add: number, ded: number, phase: number, hole = 0) {
  const s = new THREE.Shape(), n = teeth * 10;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2, w = Math.max(-1, Math.min(1, 1.5 * Math.cos(teeth * a)));
    const rho = r + (w > 0 ? w * add : w * ded), x = rho * Math.cos(a + phase), y = rho * Math.sin(a + phase);
    if (i) s.lineTo(x, y); else s.moveTo(x, y);
  }
  if (hole) { const h = new THREE.Path(); h.absarc(0, 0, hole, 0, Math.PI * 2, true); s.holes.push(h); }
  return s;
}

/** Extrusion centred on z. */
export function slab(shape: THREE.Shape, depth: number) {
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, -depth / 2);
}

/** Give a geometry one vertex colour and make it mergeable with any other. */
export function paint(g: THREE.BufferGeometry, color: number) {
  const o = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = o.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  o.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (o !== g) g.dispose();
  return o;
}
