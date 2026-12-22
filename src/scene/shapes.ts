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

/** Lay a surface texture over a boxy part at real scale (one tile = 180 mm), projected along each face's main axis. */
export function boxUV<G extends THREE.BufferGeometry>(g: G): G {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, step = g.index ? 1 : 3;
  for (let i = 0; i < p.count; i += step) {
    let x = 0, y = 0, z = 0; for (let k = i; k < i + step; k++) { x += Math.abs(n.getX(k)); y += Math.abs(n.getY(k)); z += Math.abs(n.getZ(k)); }
    for (let k = i; k < i + step; k++) uv.setXY(k, (x > y && x > z ? p.getZ(k) : p.getX(k)) / 180, (y > x && y > z ? p.getZ(k) : p.getY(k)) / 180);
  }
  return g;
}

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

/** One crank cheek, pin at +y: a boss round the crankpin and a fan-shaped counterweight on the exact opposite side of the main journal. */
export function crankCheek(r: number, B: number, thick: number) {
  const Rc = r + 0.25 * B, half = 66 * Math.PI / 180, neck = 0.31 * B, bevel = Math.min(0.018 * B, thick * 0.2), s = new THREE.Shape(), at = (a: number): [number, number] => [Rc * Math.cos(a), Rc * Math.sin(a)];
  const [rx, ry] = at(-Math.PI / 2 + half);
  s.moveTo(neck, 0.1 * B); s.lineTo(0.33 * B, r); s.absarc(0, r, 0.33 * B, 0, Math.PI, false); s.lineTo(-neck, 0.1 * B);
  s.quadraticCurveTo(-neck, ry * 0.55, -rx, ry); s.absarc(0, 0, Rc, -Math.PI / 2 - half, -Math.PI / 2 + half, false); s.quadraticCurveTo(neck, ry * 0.55, neck, 0.1 * B);
  return new THREE.ExtrudeGeometry(s, { depth: thick - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 28 }).translate(0, 0, bevel - thick / 2);
}

/** Give a geometry one vertex colour and make it mergeable with any other. */
export function paint(g: THREE.BufferGeometry, color: number) {
  const o = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = o.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  o.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (o !== g) g.dispose();
  return o;
}

/** Tooth phase of a gear of N teeth so it meshes with one of `fromN` teeth whose tooth points along `fromPhase`; psi = direction to the new gear. */
export const meshPhase = (fromPhase: number, fromN: number, psi: number, N: number) => psi + Math.PI - (Math.PI - fromN * (psi - fromPhase)) / N;
/** Internal gear (ring): the outline's tooth-shaped notches point along `phase`. */
export function ringGearShape(teeth: number, r: number, add: number, ded: number, phase: number, outer: number) {
  const s = new THREE.Shape(); s.absarc(0, 0, outer, 0, Math.PI * 2, false);
  s.holes.push(new THREE.Path(toothedShape(teeth, r, add, ded, phase).getPoints(1).reverse()));
  return s;
}
/** Tooth counts of a two-stage spur reduction as close as possible to an overall ratio. */
export function twoStage(ratio: number): [number, number, number, number] {
  let best: [number, number, number, number] = [20, 60, 20, 60], err = 1e9;
  for (let a = 19; a <= 24; a++) for (let b = Math.round(a * 2.6); b <= a * 3.2; b++) for (let c = 19; c <= 24; c++) {
    const d = Math.round((ratio * a * c) / b), x = Math.abs((b * d) / (a * c) - ratio);
    if (d / c > 2.5 && d / c < 3.4 && x < err) { err = x; best = [a, b, c, d]; }
  }
  return best;
}

/** Free what a built engine holds on the GPU: geometries, every material still on a mesh (the grid brings its own) and instance buffers. */
export function freeTree(root: THREE.Object3D) {
  root.traverse(o => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const x of [m.material].flat()) x?.dispose();
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
  });
}
