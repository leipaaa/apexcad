import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { EnginePreset, SimState } from '../types/engine';
import { DEG } from '../sim/kinematics';
import { face, SANS, stick, text } from './buildDecals3D';
import { Bin, type ExtMat } from './castings';
import { tagClip } from './clipPlane';
import { tagExplode } from './explodedView';
import { glow } from './hdr';
import { Runs, type HoseMats } from './hoses';
import { dress, type Materials } from './materials';
import { armShape, slab, toothedShape } from './shapes';

type V3 = THREE.Vector3;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);
const cylZ = (r: number, len: number, seg = 32, r2 = r) => new THREE.CylinderGeometry(r2, r, len, seg).rotateX(Math.PI / 2);
const box = (w: number, h: number, d: number, r = 2) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.02, h / 2.02, d / 2.02));
const spin = (p: [number, number][], seg = 48) => new THREE.LatheGeometry(p.map(([r, y]) => new THREE.Vector2(r, y)), seg);

export interface SmallCtx {
  e: EnginePreset; B: number; r: number; deck: number;
  engine: THREE.Group; crank: THREE.Group; exterior: THREE.Group; piping: THREE.Group;
  mats: Materials; ext: ExtMat; H: HoseMats; texs: THREE.Texture[];
  /** With forced induction the shared plumbing takes the place of the engine's own silencer and filter. */
  stock: boolean; pull: boolean; lift(o: THREE.Object3D, leader?: boolean): void;
}
export interface SmallBody {
  own: THREE.Material[]; hot: THREE.MeshStandardMaterial[]; tips: THREE.Object3D[]; softs: THREE.Group[];
  /** Flywheel: where the starter works. */
  fly: { z: number; r: number }; points: V3[]; update(s: SimState, dt: number): void;
}
/** Engines small enough to have a body of their own instead of the car castings. */
export const isSmall = (e: EnginePreset) => e.id === 'ms500i' || e.id === 'b2104';
export const buildSmall = (o: SmallCtx): SmallBody => (o.e.id === 'b2104' ? nitro(o) : saw(o));

/** What both bodies share: bins that explode and clip as one part. */
function kit(o: SmallCtx) {
  const own: THREE.Material[] = [], softs: THREE.Group[] = [], jobs: (() => void)[] = [], tips: THREE.Object3D[] = [];
  const std = (color: string, rough: number, metal: number, more: THREE.MeshStandardMaterialParameters = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...more }); own.push(m); return m; };
  const section = (parent: THREE.Object3D, move?: [Parameters<typeof tagExplode>[1], V3], soft = false) => {
    const g = new THREE.Group(), bin = new Bin(), runs = new Runs(o.B); parent.add(g); if (move) tagExplode(g, move[0], move[1], { leader: !soft });
    if (soft) softs.push(g); jobs.push(() => { bin.flush(g); runs.flush(g); });
    return { g, bin, runs };
  };
  const tip = (g: THREE.Object3D, p: V3) => { const t = new THREE.Object3D(); t.position.copy(p); g.add(t); tips.push(t); };
  return { own, softs, tips, std, section, tip, flush: () => jobs.forEach(j => j()) };
}
const wrap = (a: number) => a - Math.round(a / (Math.PI * 4)) * Math.PI * 4;       // theta runs over two turns

// ------------------------------------------------------------------------------------------------------------------ chainsaw
/**
 * MS 500i power head: magnesium crankcase, finned cylinder with the decompression valve, injected throttle body and HD2 filter at the
 * back, box silencer at the front, flywheel fan on the starter side and the centrifugal clutch with its 7-tooth sprocket and chain.
 * shortcut: outside shapes are read off photos and the parts list; the guide bar is the 50 cm (20 in) one.
 */
function saw(o: SmallCtx): SmallBody {
  const { B, r, deck, ext, mats, H, crank } = o, k = kit(o), { std, section } = k, fwd = V(0, 0, -2.6 * B);
  const mag = dress(ext('#a8aaa6', 0.13, 0.62, 0.55), 'sand', 1.2), magD = ext('#8b8e8b', 0.2, 0.6, 0.55), finM = ext('#9da09d', 0.34, 0.5, 0.65), bolt = ext('#a9adb0', 0.5, 0.32, 0.9), black = ext('#1b1c1e', 0.42, 0.6, 0.05), orange = ext('#e8661b', 0.36, 0.45, 0.05), grey = ext('#c9cac7', 0.34, 0.5, 0.05), rubber = ext('#232427', 0.5, 0.85, 0);
  const steel = std('#c6c9cc', 0.28, 0.9), dark = std('#3b3e42', 0.45, 0.75), lining = std('#7d5a3c', 0.8, 0.2), bronze = std('#b98d4c', 0.35, 0.85);
  const Z0 = 36, top = r + 0.42 * B;

  // ---- crankcase: round crank chamber growing into the bar mount in front and the tank wall behind, ribs, bosses, split line ----
  const c = section(o.exterior), outline = (g: number) => {
    const s = new THREE.Shape(); s.moveTo(-104 - g, -30); s.quadraticCurveTo(-104 - g, -47 - g, -86, -47 - g); s.lineTo(52, -44 - g); s.quadraticCurveTo(74 + g, -42 - g, 76 + g, -22); s.lineTo(76 + g, 6); s.quadraticCurveTo(74 + g, 22, 56, 26); s.lineTo(44, top + g); s.lineTo(-44, top + g); s.quadraticCurveTo(-58, top + g, -64, 34); s.lineTo(-98, 32); s.quadraticCurveTo(-104 - g, 32, -104 - g, 22); s.closePath(); return s; };
  const bore = (s: THREE.Shape, rad: number) => { const h = new THREE.Path(); h.absarc(0, 0, rad, 0, Math.PI * 2, true); s.holes.push(h); return s; };
  for (const q of [-1, 1]) c.bin.add(mag, new THREE.ExtrudeGeometry(bore(outline(0), r + 0.32 * B), { depth: Z0 - 9, bevelEnabled: true, bevelSize: 2, bevelThickness: 3, bevelSegments: 3, curveSegments: 24 }), 0, 0, q > 0 ? 2.5 : -Z0 + 6.5);
  c.bin.add(magD, slab(bore(outline(3), r + 0.32 * B), 3));
  for (const q of [-1, 1]) {
    c.bin.add(magD, slab(bore(armShape([[0, 0, r + 0.36 * B]]), 0.2 * B), 7), 0, 0, q * (Z0 - 2)); c.bin.add(steel, new THREE.TorusGeometry(0.25 * B, 3, 10, 36), 0, 0, q * (Z0 - 1));
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.2, L = r + 0.36 * B - 0.24 * B; c.bin.add(magD, new THREE.BoxGeometry(L, 3, 8).translate(0.24 * B + L / 2, 0, 0).rotateZ(a), 0, 0, q * (Z0 + 1)); }
  }
  for (const [x, y] of [[-92, -36], [-50, -38], [8, -40], [62, -34], [64, 14], [-90, 22], [-52, 38], [38, 38]]) { c.bin.add(mag, cylZ(6, 2 * Z0 - 2, 20), x, y, 0); for (const q of [-1, 1]) c.bin.add(bolt, cylZ(3.6, 4, 6), x, y, q * (Z0 + 1)); }
  for (let i = 0; i < 6; i++) c.bin.add(magD, new THREE.BoxGeometry(3, 5, 2 * Z0 - 8), -84 + i * 26, -48, 0);
  // oil filler and fuel caps with their flip levers, on the bar side of the tank wall
  for (const [x, col] of [[-80, orange], [48, black]] as const) { const y = x < 0 ? -10 : -26; c.bin.add(col, cylZ(12, 9, 32), x, y, -Z0 - 4); c.bin.add(black, new THREE.BoxGeometry(17, 4, 4), x, y, -Z0 - 9); }

  // ---- cylinder: plates round the barrel, more on the head, plug and decompression valve ----
  const cy = section(o.exterior); o.lift(cy.g, true);
  const plate = (w: number, d: number, hole: number) => { const s = new THREE.Shape(), a = w / 2, b = d / 2, q = 9; s.moveTo(-a + q, -b); s.lineTo(a - q, -b); s.quadraticCurveTo(a, -b, a, -b + q); s.lineTo(a, b - q); s.quadraticCurveTo(a, b, a - q, b); s.lineTo(-a + q, b); s.quadraticCurveTo(-a, b, -a, b - q); s.lineTo(-a, -b + q); s.quadraticCurveTo(-a, -b, -a + q, -b); if (hole) bore(s, hole); return slab(s, 1.7).rotateX(Math.PI / 2); };
  const finTop = deck + 0.44 * B, y0 = top + 9, n = 15;
  cy.bin.add(finM, spin([[B * 0.57, y0 - 7], [B * 0.62, deck - 6], [B * 0.62, deck + 0.12 * B], [B * 0.45, deck + 0.34 * B], [B * 0.2, deck + 0.4 * B], [0.01, deck + 0.4 * B]]));
  for (let i = 0; i < n; i++) { const u = i / (n - 1), y = y0 + u * (finTop - y0); cy.bin.add(finM, plate(74 + 14 * Math.sin(Math.PI * Math.min(1, u * 0.8)), 66 + 8 * u, y < deck ? B * 0.55 : 0), 0, y, 0); }
  cy.bin.add(finM, plate(70, 60, B * 0.55).scale(1, 3.4, 1), 0, top + 2, 0); for (const x of [-29, 29]) for (const z of [-24, 24]) cy.bin.add(bolt, new THREE.CylinderGeometry(3.4, 3.4, 7, 6), x, top + 7, z);
  const plug = V(-4, finTop + 1, 6), ceramic = std('#e9e7e0', 0.3, 0); cy.bin.add(bolt, new THREE.CylinderGeometry(7.4, 7.4, 8, 6), plug.x, plug.y + 3, plug.z); cy.bin.add(ceramic, new THREE.CylinderGeometry(4.4, 5.6, 14, 16), plug.x, plug.y + 13, plug.z);
  const boot = section(o.exterior, undefined, true); o.lift(boot.g); boot.runs.cyl(rubber, plug.clone().add(V(0, 17, 0)), UP, 7.5, 16, 18); boot.runs.box(black, plug.clone().add(V(-6, 25, 3)), V(-1, 0, 0.5), 13, 12, 22, 5);
  const coilAt = V(-44, 40, Z0 + 18); boot.runs.run(rubber, [plug.clone().add(V(-14, 25, 7)), plug.clone().add(V(-32, 20, 18)), V(-52, 86, Z0 + 6), V(-50, 58, Z0 + 16), coilAt.clone().add(V(0, 9, 0))], 3.2, { seg: 30, around: 10 }); boot.runs.cyl(black, coilAt.clone().add(V(0, 11, 0)), UP, 4.4, 7, 14);
  // decompression valve on top: pressed in for the pull, thrown out by the first firing stroke
  const dv = V(20, finTop + 1, -10); cy.bin.add(bolt, new THREE.CylinderGeometry(6.5, 6.5, 12, 6), dv.x, dv.y + 4, dv.z); cy.bin.add(bolt, new THREE.CylinderGeometry(5, 5, 7, 20), dv.x, dv.y + 12, dv.z);
  const button = new THREE.Group(), blue = std('#2f6fd0', 0.4, 0.1); button.position.copy(dv); cy.g.add(button);
  { const b = new Bin(); b.add(steel, new THREE.CylinderGeometry(2.2, 2.2, 12, 12), 0, 15, 0); b.add(blue, new THREE.CylinderGeometry(6, 6, 5, 24), 0, 23, 0); b.add(blue, new THREE.SphereGeometry(6, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 1), 0, 25.5, 0); b.flush(button); }

  // ---- crank: cheeks come from the shared model; here the journals and the sealing rings ----
  const cr = new Bin(); cr.add(steel, cylZ(9, 78, 24), 0, 0, -43); cr.add(steel, cylZ(8.5, 50, 24), 0, 0, 43); cr.add(steel, cylZ(13, 14, 28), 0, 0, -28); cr.add(steel, cylZ(13, 14, 28), 0, 0, 28); cr.flush(crank);

  // ---- starter side: flywheel with fan blades and magnets, ignition module on its lamination, housing ----
  const flyZ = Z0 + 16, flyR = 45, fw = new Bin();
  fw.add(finM, spin([[8, 5], [flyR, 5], [flyR, -5], [8, -5], [8, 5]], 56).rotateX(Math.PI / 2), 0, 0, flyZ);
  for (let i = 0; i < 22; i++) { const a = (i / 22) * Math.PI * 2; fw.add(finM, new THREE.BoxGeometry(20, 1.9, 13).rotateZ(-0.55).translate(34, 0, 0).rotateZ(a), 0, 0, flyZ + 10); }
  for (const a of [0.2, 0.45]) fw.add(dark, new THREE.BoxGeometry(4, 10, 8).translate(flyR - 0.5, 0, 0).rotateZ(a), 0, 0, flyZ); fw.add(finM, new THREE.BoxGeometry(9, 22, 9).translate(flyR - 7, 0, 0).rotateZ(Math.PI + 0.32), 0, 0, flyZ + 1); fw.add(steel, cylZ(9, 8, 6), 0, 0, flyZ + 12);
  fw.flush(crank);
  const st = section(o.exterior); const sh = bore(armShape([[0, 0, 60], [-46, 34, 24], [44, -24, 24]]), 52);
  st.bin.add(black, new THREE.ExtrudeGeometry(sh, { depth: 34, bevelEnabled: true, bevelSize: 1.5, bevelThickness: 1.5, bevelSegments: 2, curveSegments: 40 }), 0, 0, Z0 + 1.5); st.runs.box(black, coilAt, V(0, 0, 1), 26, 20, 24, 3);
  for (const x of [-9, 0, 9]) st.bin.add(dark, new THREE.BoxGeometry(5, 20, 9), coilAt.x + 6 + x * 0.9, coilAt.y - 10 + Math.abs(x) * 0.3, flyZ);

  // ---- clutch side: hub and three shoes on the crank, drum and sprocket free on their needle bearing, brake band, bar and chain ----
  const zS = -Z0 - 14, zD = -Z0 - 31, pitch = 9.525 * 2, rp = (7 * pitch) / (2 * Math.PI), shoes: THREE.Group[] = [], hub = new Bin();
  hub.add(dark, slab(armShape([0, 1, 2].map(i => [Math.cos(i * 2.094) * 15, Math.sin(i * 2.094) * 15, 7])), 13), 0, 0, zD - 1); hub.add(steel, cylZ(8, 8, 6), 0, 0, zD - 12); hub.flush(crank);
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group(), a = i * 2.094 + 1.047; g.rotation.z = a; g.position.z = zD - 1; crank.add(g); const sl = new THREE.Group(); g.add(sl); shoes.push(sl);
    const s = new THREE.Shape(), h = 0.93; s.absarc(0, 0, 32, -h, h, false); s.absarc(0, 0, 17, h * 0.86, -h * 0.86, true); s.closePath(); const f = new THREE.Shape(); f.absarc(0, 0, 33.6, -h * 0.94, h * 0.94, false); f.absarc(0, 0, 32, h * 0.94, -h * 0.94, true); f.closePath();
    const b = new Bin(); b.add(dark, slab(s, 13)); b.add(lining, slab(f, 13)); b.flush(sl);
    const coil = new THREE.CatmullRomCurve3(Array.from({ length: 60 }, (_, q) => { const u = q / 59, w = (u - 0.5) * 1.5 + Math.PI / 3; return V(Math.cos(w) * 25 + Math.cos(u * 75) * 2.2 * Math.cos(w), Math.sin(w) * 25 + Math.cos(u * 75) * 2.2 * Math.sin(w), Math.sin(u * 75) * 2.2); }));
    const sp = new THREE.Mesh(new THREE.TubeGeometry(coil, 150, 0.7, 5), steel); sp.position.z = -8.5; g.add(sp);
  }
  const front = section(o.exterior, ['rotating', fwd]), driven = new THREE.Group(); front.g.add(driven); tagClip(driven, 'never');
  { const b = new Bin(); b.add(steel, spin([[11, 0], [36, 0], [36, 22], [38, 22], [38, -2], [11, -2], [11, 0]], 56).rotateX(-Math.PI / 2), 0, 0, zD + 9); for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; b.add(dark, cylZ(4.2, 3, 16), Math.cos(a) * 24, Math.sin(a) * 24, zD + 10.4); }
    b.add(bronze, cylZ(11.5, 22, 24), 0, 0, zS - 1); b.add(steel, slab(toothedShape(7, rp - 2, 3.4, 4.2, 0, 11.6), 7), 0, 0, zS); for (const q of [-5, 5]) b.add(steel, cylZ(rp + 2.4, 2, 40), 0, 0, zS + q); b.flush(driven); }
  // brake band round the drum, its lever pivot; bar studs, tensioner, spiked bumper
  { const s = new THREE.Shape(); s.absarc(0, 0, 41, -0.4, Math.PI * 1.55, false); s.absarc(0, 0, 39.4, Math.PI * 1.55, -0.4, true); s.closePath(); front.bin.add(dark, slab(s, 13), 0, 0, zD - 1); front.bin.add(bolt, cylZ(4, 40, 16), 37, -16, zD + 16); front.runs.rod(dark, V(37, -16, zD), V(0, -40.5, zD), 2.4); }
  const barEnd = 590, nose = 26, zB = zS, bar = new THREE.Shape(); bar.moveTo(38, 17); bar.lineTo(110, 24); bar.lineTo(barEnd - nose, nose); bar.absarc(barEnd - nose, 0, nose, Math.PI / 2, -Math.PI / 2, true); bar.lineTo(110, -24); bar.lineTo(38, -17); bar.closePath();
  { const slot = new THREE.Path(); slot.moveTo(44, -3.5); slot.lineTo(44, 3.5); slot.lineTo(92, 3.5); slot.lineTo(92, -3.5); bar.holes.push(slot); const barM = dress(std('#d4d6d6', 0.35, 0.8), 'brushed', 0.4); front.bin.add(barM, slab(bar, 4.4), 0, 0, zB); front.bin.add(steel, cylZ(17, 5, 30), barEnd - nose, 0, zB); front.bin.add(dark, cylZ(4, 6, 14), barEnd - nose, 0, zB);
    for (const x of [54, 76]) { front.bin.add(bolt, cylZ(4, 34, 16), x, 0, zB + 8); front.bin.add(steel, cylZ(7.5, 7, 6), x, 0, zB - 8); front.bin.add(steel, cylZ(10, 1.8, 24), x, 0, zB - 4); } }
  c.bin.add(dark, slab((() => { const s = new THREE.Shape(); s.moveTo(72, 20); s.lineTo(72, -34); for (let i = 0; i < 5; i++) { s.lineTo(80, -34 + i * 11); s.lineTo(93, -28.5 + i * 11); s.lineTo(80, -23 + i * 11); } s.closePath(); return s; })(), 4), 0, 0, -Z0 + 4);
  // chain: drive links, tie straps and cutters travel round a stadium of sprocket and bar nose
  const r1 = rp + 3.2, r2 = nose + 3, xN = barEnd - nose, tilt = Math.asin((r1 - r2) / xN), run = Math.sqrt(xN ** 2 - (r1 - r2) ** 2), a1 = Math.PI + 2 * tilt, a2 = Math.PI - 2 * tilt, total = run * 2 + r1 * a1 + r2 * a2, LINKS = Math.round(total / pitch), step = total / LINKS;
  /** Point on the loop at arc length s, and its heading: clockwise from the bar side, over the top towards the nose. */
  const chainAt = (s: number, out: { x: number; y: number; a: number }) => {
    s = ((s % total) + total) % total; const t0 = Math.PI / 2 - tilt;
    if (s < run) { out.a = -tilt; out.x = Math.cos(t0) * r1 + Math.cos(out.a) * s; out.y = Math.sin(t0) * r1 + Math.sin(out.a) * s; return out; }
    s -= run; if (s < r2 * a2) { const w = t0 - s / r2; out.x = xN + Math.cos(w) * r2; out.y = Math.sin(w) * r2; out.a = w - Math.PI / 2; return out; }
    s -= r2 * a2; if (s < run) { out.a = Math.PI + tilt; out.x = xN + Math.cos(-t0) * r2 + Math.cos(out.a) * s; out.y = Math.sin(-t0) * r2 + Math.sin(out.a) * s; return out; }
    s -= run; const w = -t0 - s / r1; out.x = Math.cos(w) * r1; out.y = Math.sin(w) * r1; out.a = w - Math.PI / 2; return out;
  };
  const linkG = slab(armShape([[-4.7, 0, 3.1], [4.7, 0, 3.1], [0, -4.6, 1.6]]), 1.6), strapG = slab(armShape([[-4.7, 0, 3], [4.7, 0, 3]]), 1.1), cutG = new THREE.ExtrudeGeometry((() => { const s = new THREE.Shape(); s.moveTo(-5.5, -2.5); s.lineTo(5.5, -2.5); s.lineTo(6.6, 3); s.lineTo(3.6, 4.6); s.lineTo(3, 1.5); s.lineTo(1.4, 6.2); s.lineTo(-5.5, 5); s.closePath(); return s; })(), { depth: 1.2, bevelEnabled: false });
  const chainM = std('#a9adb1', 0.35, 0.9), cutM = std('#d8dadb', 0.22, 0.95), chain = [[linkG, chainM, LINKS, 0, 0], [strapG, chainM, LINKS, 0.5, 1.7], [strapG, chainM, LINKS, 0.5, -1.7], [cutG, cutM, Math.floor(LINKS / 2), 0.5, 2.4]].map(([g, m, cnt, ph, dz]) => { const q = new THREE.InstancedMesh(g as THREE.BufferGeometry, m as THREE.Material, cnt as number); q.frustumCulled = false; q.position.z = zB; q.userData.ph = ph; q.userData.dz = dz; q.userData.skip = (cnt as number) < LINKS ? 2 : 1; front.g.add(q); return q; });

  // ---- induction: rubber manifold, throttle body, HD2 filter under its orange cover, purge bulb and the fuel lines to the injector ----
  const px = B * 0.62 + 4, py = deck - 0.42 * B, back = V(-2 * B, 0.5 * B, 0), hot: THREE.MeshStandardMaterial[] = [];
  const inj = section(o.exterior, undefined, true), IJ = V(-30, 30, -Z0 + 12); inj.runs.cyl(H.metal, IJ, V(-0.6, 1, -0.2), 5, 22, 16); inj.runs.cyl(black, IJ.clone().add(V(-7, 13, -3)), V(-0.6, 1, -0.2), 7, 13, 16); inj.runs.plug(H.plug, IJ.clone().add(V(-13, 16, -7)), V(-1, 0.2, -0.4), 1);
  if (o.stock) {
    const s = section(o.piping, ['induction', back]);
    s.bin.add(rubber, new THREE.CylinderGeometry(15, 17, 24, 28).rotateZ(Math.PI / 2), -px - 9, py, 0); for (const x of [-px - 2, -px - 17]) s.bin.add(bolt, new THREE.TorusGeometry(16.5, 1.4, 8, 32).rotateY(Math.PI / 2), x, py, 0);
    s.bin.add(magD, box(24, 42, 44, 4), -px - 33, py, 0); s.bin.add(bolt, cylZ(3, 56, 14), -px - 33, py, 0); s.runs.cyl(black, V(-px - 33, py, 30), V(0, 0, 1), 10, 9, 24); s.runs.box(black, V(-px - 33, py + 5, -30), UP, 26, 20, 26, 3);
    s.bin.add(black, new THREE.CylinderGeometry(17, 15, 14, 28).rotateZ(Math.PI / 2), -px - 51, py, 0); s.bin.add(black, box(10, 66, 74, 5), -px - 60, py + 12, 0);
    // pleated HD2 element: a star-folded band between two caps
    const star = new THREE.Shape(); for (let i = 0; i <= 120; i++) { const a = (i / 120) * Math.PI * 2, q = (i % 2 ? 31 : 25.5); star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q * 0.9); } const pleat = std('#d8d2bd', 0.9, 0), f = V(-px - 84, py + 12, 0);
    s.bin.add(pleat, slab(star, 36).rotateY(Math.PI / 2), f.x, f.y, f.z); for (const x of [-19, 19]) s.bin.add(black, new THREE.CylinderGeometry(33, 33, 4, 40).rotateZ(Math.PI / 2).scale(1, 0.92, 1), f.x + x, f.y, 0);
    const cov = section(o.piping, ['induction', back.clone().multiplyScalar(1.9)]);
    cov.bin.add(orange, spin([[41, -2], [42, 4], [41, 40], [35, 50], [20, 54], [0.01, 55]], 48).rotateZ(Math.PI / 2).scale(1, 1.02, 0.98), f.x + 22, f.y, 0); cov.bin.add(grey, new THREE.TorusGeometry(41.6, 2.2, 8, 48).rotateY(Math.PI / 2), f.x + 20, f.y, 0); cov.runs.cyl(black, V(f.x - 34, f.y, 0), V(-1, 0, 0), 11, 5, 28); cov.runs.box(black, V(f.x - 38, f.y, 0), V(0, 1, 0), 5, 5, 20, 2);
    const w = face({ w: 3.4, h: 1, draw: (g, q, W, Hh) => text(g, 'STIHL', W / 2, Hh * 0.55, W * 0.92, Hh * 0.92, `italic 900 $ ${SANS}`, q('#f6f4ef', 1)) }, ext, o.texs); stick(cov.g, V(f.x + 1, f.y, -41.2), V(0, 0, -1), UP, 34, 12, w);
    // manual fuel pump: the clear bulb you press before a cold start
    const P = V(-px - 33, py - 34, -28); s.runs.box(black, P.clone().add(V(0, 0, 6)), V(0, 0, 1), 26, 24, 12, 4); s.bin.add(magD, box(12, 20, 12, 2), P.x, P.y + 12, P.z + 14); s.bin.add(orange, new THREE.TorusGeometry(9.6, 1.6, 8, 28), P.x, P.y, P.z);
    const bulbM = std('#e4ecef', 0.12, 0, { transparent: true, opacity: 0.55 }), bulb = new THREE.Mesh(new THREE.SphereGeometry(9, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2), bulbM); bulb.position.copy(P); s.g.add(bulb); bulb.name = 'purge';
    const l = section(o.piping, ['induction', back], true); l.runs.run(H.rubber, [P.clone().add(V(-9, -12, 6)), P.clone().add(V(-12, -24, 6)), V(-92, 40, -18), V(-88, 28, -16)], 2.2, { seg: 20 }); l.runs.cyl(H.metal, V(-88.6, 27, -15.8), V(0.3, 1, -0.2), 3, 6, 12);
    l.runs.run(H.rubber, [P.clone().add(V(9, -12, 6)), P.clone().add(V(16, -20, 4)), IJ.clone().add(V(-12, 20, -2)), IJ.clone().add(V(-9, 18, -4))], 2.2, { seg: 20 }); l.runs.cyl(H.metal, IJ.clone().add(V(-9.4, 18.4, -4)), V(1, -0.7, -0.7), 3, 5, 12);
    // ---- silencer: pressed box with a seam, guard ribs, spark screen, baffles that glow inside ----
    const m = section(o.piping, ['induction', V(2.3 * B, 0, 0)]), mx = px + 34, my = deck - 0.5 * B, shell = std('#6d6258', 0.45, 0.8, { transparent: true }); shell.userData.fade = 0.3; const inner = glow(std('#5b4a3e', 0.5, 0.7)); inner.userData.cooler = -120; shell.userData.cooler = 160; hot.push(shell, inner);
    m.bin.add(shell, box(48, 66, 78, 9), mx, my, 0); m.bin.add(shell, box(4, 71, 83, 9), mx + 3, my, 0); for (let i = 0; i < 5; i++) m.bin.add(shell, box(3, 4, 60, 1.5), mx + 25, my - 22 + i * 11, 0); m.bin.add(mats.steel, box(8, 34, 44, 3), px + 3, my, 0);
    for (const x of [-10, 8]) { const s2 = new THREE.Shape(); s2.moveTo(-30, -36); s2.lineTo(30, -36); s2.lineTo(30, 36); s2.lineTo(-30, 36); for (let i = 0; i < 12; i++) { const h = new THREE.Path(); h.absarc(-20 + (i % 4) * 13.3, -22 + Math.floor(i / 4) * 22, 3.8, 0, Math.PI * 2, true); s2.holes.push(h); } m.bin.add(inner, slab(s2, 1.6).rotateY(Math.PI / 2).rotateX(Math.PI / 2), mx + x, my, 0); }
    for (const z of [-30, 30]) for (const y of [-24, 24]) m.bin.add(bolt, new THREE.CylinderGeometry(3.6, 3.6, 5, 6).rotateZ(Math.PI / 2), mx + 26, my + y, z);
    const out = V(mx + 26, my + 14, -24); m.runs.cyl(dark, out, V(1, 0.15, -0.5), 9, 16, 22); for (let i = -2; i <= 2; i++) m.runs.cyl(bolt, out.clone().add(V(8, 1.4 + i * 3, -4)), V(0.4, 0, 1), 0.6, 15, 6); k.tip(m.g, out.clone().add(V(9, 2, -5)));
  }
  // ---- hand guard bracket and the front handle's stub: what the housing carries on top ----
  const ms = face({ w: 4.4, h: 1, draw: (g, q, W, Hh) => { text(g, 'MS 500', W * 0.42, Hh * 0.55, W * 0.72, Hh * 0.86, `800 $ ${SANS}`, q('#f3f1ec', 1)); text(g, 'i', W * 0.86, Hh * 0.55, W * 0.06, Hh * 0.86, `800 $ ${SANS}`, q('#ef7a2a', 1)); } }, ext, o.texs);
  c.bin.add(black, box(52, 15, 3, 1.5), -72, 12, -Z0 - 3); stick(c.g, V(-72, 12, -Z0 - 4.6), V(0, 0, -1), UP, 46, 10.5, ms);
  k.flush();

  const M = new THREE.Matrix4(), zAx = V(0, 0, 1), qt = new THREE.Quaternion(), pos = V(0, 0, 0), one = V(1, 1, 1), at = { x: 0, y: 0, a: 0 }; let bite = 0, wD = 0, turn = 0, was = NaN, press = 0;
  return { own: k.own, hot, tips: k.tips, softs: k.softs, fly: { z: flyZ + 18, r: flyR }, points: [V(-70, -30, -26), V(-70, -30, 26), V(60, -30, -26), V(60, -30, 26)],
    update(s, dt) {
      const d = s.paused ? 0 : dt * s.timeScale, th = -s.theta * DEG, w = -s.rpm * 6 * DEG;
      // shoes leave their springs a little above idle and drag the drum up to speed
      const out = THREE.MathUtils.smoothstep(s.rpm, 3300, 4300); bite += (out - bite) * Math.min(1, dt * 25); for (const sh2 of shoes) sh2.position.x = 2.3 * bite;
      wD += (w * (bite > 0.5 ? 1 : 0) - wD) * Math.min(1, d * (bite > 0.5 ? 14 : 5)); if (Math.abs(wD) < 0.5) wD = 0;
      if (bite > 0.95 && Math.abs(wD - w) < Math.abs(w) * 0.04 && !Number.isNaN(was)) turn += wrap(th - was); else turn += wD * d; was = th;
      driven.rotation.z = turn; const travel = -turn * r1;
      for (const c2 of chain) { for (let i = 0; i < c2.count; i++) { chainAt(travel + (i * c2.userData.skip + c2.userData.ph) * step, at); c2.setMatrixAt(i, M.compose(pos.set(at.x, at.y, c2.userData.dz), qt.setFromAxisAngle(zAx, at.a), one)); } c2.instanceMatrix.needsUpdate = true; }
      const need = (s.starter || s.cord > 0) && !s.running ? 1 : 0; press += (need - press) * Math.min(1, dt * (need ? 12 : 30)); button.position.y = dv.y - 4 * press;
    } };
}

// ------------------------------------------------------------------------------------------------------------------ nitro
/**
 * O.S. Speed B2104: black crankcase with its front bearing housing, tall anodised cooling head round the glow plug, rotary-valve crank with
 * tungsten balance slugs, slide carburettor, flywheel with three-shoe clutch, and the manifold and tuned pipe of the 1:8 buggy.
 * shortcut: the tuned pipe is drawn about a third shorter than the 2155 so the engine stays the subject.
 */
function nitro(o: SmallCtx): SmallBody {
  const { B, r, deck, ext, mats, crank } = o, k = kit(o), { std, section } = k, front = V(0, 0, -2.4 * B);
  const caseM = dress(ext('#1d1f22', 0.16, 0.62, 0.45), 'sand', 0.7), rib = ext('#292c30', 0.26, 0.55, 0.5), navy = ext('#16295c', 0.3, 0.26, 0.75), bolt = ext('#b9bdc1', 0.55, 0.28, 0.9), black = ext('#17181a', 0.45, 0.6, 0.1), blueRing = ext('#2a6fe0', 0.6, 0.4, 0.1), red = ext('#c0211f', 0.5, 0.3, 0.7), brass = ext('#c9a24a', 0.6, 0.3, 0.85), silver = ext('#d4d7da', 0.45, 0.25, 0.9);
  const dlc = std('#2a2c30', 0.22, 0.85), tungsten = std('#d9dcdf', 0.18, 0.95), alu = std('#cfd2d5', 0.28, 0.85), chrome = std('#d9dcdf', 0.12, 0.95), shoeM = std('#8d9297', 0.35, 0.8), lining = std('#c8b68a', 0.7, 0.05);
  const Rc = r + 0.32 * B + 1.6, zN = -3.05 * B, zBack = 0.86 * B;
  const bore = (s: THREE.Shape, rad: number) => { const h = new THREE.Path(); h.absarc(0, 0, rad, 0, Math.PI * 2, true); s.holes.push(h); return s; };

  // ---- crankcase ----
  const c = section(o.exterior);
  c.bin.add(caseM, new THREE.ExtrudeGeometry(bore(armShape([[0, 0, Rc + 2], [-5, 14, 9], [5, 14, 9]]), Rc - 1.4), { depth: 1.5 * B, bevelEnabled: true, bevelSize: 0.6, bevelThickness: 0.8, bevelSegments: 2, curveSegments: 32 }), 0, 0, -0.75 * B);
  c.bin.add(caseM, spin([[B * 0.66, 15], [B * 0.72, 18], [B * 0.72, deck - 5], [B * 0.86, deck - 3.4], [B * 0.86, deck], [B * 0.62, deck], [B * 0.62, 15]]));
  for (let i = 0; i < 5; i++) c.bin.add(rib, spin([[B * 0.7, 0], [B * 0.84, 0], [B * 0.84, 1.1], [B * 0.7, 1.1]], 40), 0, 17.5 + i * 3.4, 0);
  // front housing tapers to the nose, with ribs along it; mounting lugs; back plate
  c.bin.add(caseM, spin([[Rc, 0.72 * B], [Rc * 0.92, 0.95 * B], [0.62 * B, 1.3 * B], [0.55 * B, 2.3 * B], [0.55 * B, -zN - 2], [0.5 * B, -zN], [0.3 * B, -zN]], 44).rotateX(-Math.PI / 2)); for (let i = 0; i < 6; i++) { const a = Math.PI * (1.1 + i * 0.16); c.bin.add(rib, new THREE.BoxGeometry(5, 1, 1.35 * B).translate(0.6 * B, 0, 0).rotateZ(a), 0, 0, -1.75 * B); }
  c.bin.add(blueRing, new THREE.TorusGeometry(0.44 * B, 0.8, 10, 40), 0, 0, zN - 0.2); c.bin.add(bolt, new THREE.TorusGeometry(0.34 * B, 1, 10, 36), 0, 0, zN + 0.3);
  for (const q of [-1, 1]) { c.bin.add(caseM, box(9, 4.6, 1.75 * B, 1), q * (Rc + 5), -1.5, 0); for (const z of [-0.58, 0.58]) { c.bin.add(bolt, new THREE.CylinderGeometry(1.9, 1.9, 1.8, 20), q * (Rc + 6.4), 1.6, z * B); c.bin.add(black, new THREE.CylinderGeometry(1, 1, 0.5, 6), q * (Rc + 6.4), 2.6, z * B); } for (const z of [-0.3, 0, 0.3]) c.bin.add(rib, box(6, 5, 1, 0.3), q * (Rc + 3), 2, z * B); }
  if (!o.pull) { const bp = section(o.exterior, ['rotating', V(0, 0, 1.5 * B)]); bp.bin.add(caseM, slab(armShape([[8, 8, 4], [-8, 8, 4], [8, -8, 4], [-8, -8, 4]]), 2.6), 0, 0, zBack); bp.bin.add(rib, cylZ(7.5, 1.4, 36), 0, 0, zBack + 1.8); for (const x of [-9, 9]) for (const y of [-9, 9]) bp.bin.add(bolt, cylZ(1.5, 1.5, 14), x, y, zBack + 1.9); }
  const os = face({ w: 1.5, h: 1, draw: (g, q, W, Hh) => text(g, 'O.S.', W / 2, Hh * 0.55, W * 0.9, Hh * 0.8, `900 $ ${SANS}`, q('#c9cdd1', 1)) }, ext, o.texs); stick(c.g, V(0, 19, -0.75 * B - 0.9), V(0, 0, -1), UP, 6.9, 4.6, os);

  // ---- chromed brass liner: exhaust window towards the pipe, two transfers and a boost port opposite ----
  { const lin = section(o.exterior), lm = ext('#c9a65a', 0.3, 0.25, 0.85), R1 = B * 0.56, ring = (y0: number, y1: number, a0 = 0, a1 = Math.PI * 2) => lin.bin.add(lm, new THREE.CylinderGeometry(R1, R1, y1 - y0, 40, 1, true, a0, a1 - a0), 0, (y0 + y1) / 2, 0), p0 = deck - 0.86 * B, p1 = deck - 0.42 * B; lm.side = THREE.DoubleSide;
    ring(r + 0.3 * B, p0); ring(p1, deck); lin.bin.add(lm, new THREE.TorusGeometry(R1 + 0.5, 0.7, 8, 48).rotateX(Math.PI / 2), 0, deck - 0.6, 0);
    // bridges between the windows; angle 0 is +z, a quarter turn is +x, where the exhaust leaves
    for (const [c, w] of [[Math.PI * 0.18, 0.2], [Math.PI * 0.82, 0.2], [Math.PI * 1.3, 0.24], [Math.PI * 1.7, 0.24]]) ring(p0, p1, c - w, c + w); }

  // ---- cooling head: round fins that bulge in the middle, deep centre well, six screws, engraved top ----
  const h = section(o.exterior); o.lift(h.g, true); const fins = 9, hy = deck + 0.5, fh = 3.05;
  h.bin.add(navy, spin([[B * 0.72, hy], [B * 0.78, hy + 2], [B * 0.62, hy + 4], [B * 0.62, hy + fins * fh], [B * 0.4, hy + fins * fh], [B * 0.34, hy + 7], [B * 0.24, hy + 5], [B * 0.24, hy]], 56));
  for (let i = 0; i < fins; i++) { const u = i / (fins - 1), R = B * (1.0 + 0.24 * Math.sin(Math.PI * Math.min(1, 0.22 + u * 0.72))), y = hy + 2.6 + i * fh; h.bin.add(navy, spin([[B * 0.55, y], [R - 0.5, y], [R, y + 0.4], [R, y + 1.2], [R - 0.5, y + 1.6], [B * 0.55, y + 1.6]], 64)); }
  const topY = hy + 2.6 + (fins - 1) * fh + 1.6; for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.3; h.bin.add(bolt, new THREE.CylinderGeometry(1.35, 1.35, 1.4, 16), Math.cos(a) * B * 0.52, topY + 0.3, Math.sin(a) * B * 0.52); h.bin.add(black, new THREE.CylinderGeometry(0.75, 0.75, 0.3, 6), Math.cos(a) * B * 0.52, topY + 1.05, Math.sin(a) * B * 0.52); }
  for (const q of [-1, 1]) { const f = face({ w: 2.6, h: 1, metal: true, draw: (g, p, W, Hh) => text(g, 'SPEED', W / 2, Hh * 0.55, W * 0.94, Hh * 0.9, `italic 900 $ ${SANS}`, p('#e6e9ec', 1)) }, ext, o.texs); stick(h.g, V(0, topY + 0.05, q * B * 0.83), UP, V(0, 0, q > 0 ? 1 : 1), 17, 5.2, f); }
  // T-P3 turbo plug: hex body with a tapered seat, platinum coil below it
  const plugY = deck + 1.2; h.bin.add(bolt, new THREE.CylinderGeometry(3.2, 3.2, 4, 6), 0, plugY + 8, 0); h.bin.add(silver, new THREE.CylinderGeometry(2.7, 1.6, 7, 20), 0, plugY + 3, 0); h.bin.add(brass, new THREE.CylinderGeometry(1, 1.2, 3.4, 14), 0, plugY + 11.4, 0);
  const coilM = glow(std('#b9a79a', 0.35, 0.8, { emissive: new THREE.Color('#ff5a14'), emissiveIntensity: 0 })), helix = new THREE.CatmullRomCurve3(Array.from({ length: 49 }, (_, i) => V(Math.cos(i * 0.785) * 0.95, i * 0.055, Math.sin(i * 0.785) * 0.95))), coil = new THREE.Mesh(new THREE.TubeGeometry(helix, 160, 0.17, 6), coilM); coil.position.y = plugY - 2.6; h.g.add(coil);
  // glow igniter: clips on for the start, comes off once it runs
  const clip = new THREE.Group(); clip.position.y = plugY + 11; h.g.add(clip); tagClip(clip, 'never'); const igM = glow(std('#ffb35c', 0.4, 0.2, { emissive: new THREE.Color('#ff8a2a'), emissiveIntensity: 2.2 }));
  { const b = new Bin(), knurl = dress(std('#c3352b', 0.4, 0.5), 'braid', 1.5), k2 = std('#1a1b1d', 0.6, 0.1); b.add(alu, new THREE.CylinderGeometry(2.3, 2.3, 15, 24), 0, 6, 0); b.add(alu, new THREE.CylinderGeometry(2.9, 2.6, 3, 24), 0, -1, 0); b.add(knurl, new THREE.CylinderGeometry(4.6, 4.6, 26, 28), 0, 26, 0); b.add(k2, new THREE.CylinderGeometry(4.8, 4.8, 2, 28), 0, 40, 0); b.add(k2, new THREE.CylinderGeometry(3, 4.6, 3, 28), 0, 42, 0); b.add(igM, new THREE.CylinderGeometry(4.7, 4.7, 1.4, 28), 0, 15, 0); b.flush(clip); }

  // ---- crankshaft: one web, two tungsten slugs, hollow shaft with its rotary-valve window ----
  const cr = new Bin(), web = armShape([[0, 0, 0.4 * B], [0, r, 0.3 * B]]), cw = new THREE.Shape(); cw.absarc(0, 0, r + 0.27 * B, -Math.PI * 0.9, -Math.PI * 0.1, false); cw.lineTo(0.38 * B, 0); cw.lineTo(-0.38 * B, 0); cw.closePath(); const zW = -0.33 * B;
  for (const s of [web, cw]) cr.add(dlc, slab(s, 0.26 * B), 0, 0, zW); for (const q of [-1, 1]) { cr.add(tungsten, cylZ(0.13 * B, 0.28 * B, 24), q * 0.27 * B, -r * 0.88, zW); cr.add(dlc, new THREE.TorusGeometry(0.135 * B, 0.25, 8, 28), q * 0.27 * B, -r * 0.88, zW - 0.13 * B); }
  cr.add(dlc, cylZ(0.42 * B, 0.36 * B, 32), 0, 0, -0.62 * B);
  { const w = new THREE.CylinderGeometry(0.4 * B, 0.4 * B, 0.62 * B, 32, 1, true, 0.6, Math.PI * 2 - 1.2).rotateX(Math.PI / 2); cr.add(dlc, w, 0, 0, -1.12 * B); cr.add(dlc, cylZ(0.4 * B, 0.7 * B, 32), 0, 0, -1.77 * B); }
  cr.add(dlc, cylZ(0.21 * B, 1.7 * B, 24), 0, 0, -2.9 * B); cr.add(mats.steel, cylZ(0.15 * B, 1.0 * B, 20), 0, 0, -4.2 * B); for (let i = 0; i < 12; i++) cr.add(mats.steel, new THREE.TorusGeometry(0.15 * B, 0.22, 6, 20), 0, 0, -4.68 * B + i * 0.55);
  for (const [z, rad] of [[-0.62, 0.52], [-2.86, 0.32]]) for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; cr.add(tungsten, new THREE.SphereGeometry(0.075 * B, 10, 8), Math.cos(a) * rad * B, Math.sin(a) * rad * B, z * B); }

  // ---- flywheel, three shoes and the bell with its pinion ----
  const zF = zN - 0.34 * B, Rf = 1.06 * B, zC = zF - 0.52 * B, shoes: THREE.Group[] = [];
  cr.add(alu, spin([[0.2 * B, 2.6], [Rf - 1, 2.6], [Rf, 1.8], [Rf, -1.8], [Rf - 1, -2.6], [0.2 * B, -2.6], [0.2 * B, 2.6]], 64).rotateX(Math.PI / 2), 0, 0, zF); for (let i = 0; i < 60; i++) { const a = (i / 60) * Math.PI * 2; cr.add(alu, new THREE.BoxGeometry(0.5, 0.7, 3.4).translate(Rf, 0, 0).rotateZ(a), 0, 0, zF); }
  for (let i = 0; i < 3; i++) { const a = i * 2.094; cr.add(tungsten, cylZ(1.3, 0.75 * B, 16), Math.cos(a) * 0.5 * B, Math.sin(a) * 0.5 * B, zF - 0.4 * B); } cr.add(navy, cylZ(0.3 * B, 0.3 * B, 6), 0, 0, zF - 0.28 * B);
  cr.flush(crank);
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group(), a = i * 2.094; g.position.set(Math.cos(a) * 0.5 * B, Math.sin(a) * 0.5 * B, zC); crank.add(g); shoes.push(g); g.rotation.z = a;
    const s = new THREE.Shape(), cx = -0.5 * B, arc = (R: number, a0: number, a1: number, ccw: boolean) => s.absarc(cx, 0, R, a0, a1, ccw); arc(0.72 * B, 0.12, 1.86, false); arc(0.42 * B, 1.86, -0.05, true); s.closePath(); const l = new THREE.Shape(); l.absarc(cx, 0, 0.755 * B, 0.2, 1.8, false); l.absarc(cx, 0, 0.72 * B, 1.8, 0.2, true); l.closePath();
    const b = new Bin(); b.add(shoeM, slab(s, 0.26 * B)); b.add(lining, slab(l, 0.26 * B)); b.add(tungsten, new THREE.TorusGeometry(1.7, 0.28, 6, 24), 0, 0, -0.15 * B); b.flush(g);
  }
  const bellS = section(o.exterior, ['rotating', front]), bell = new THREE.Group(); bellS.g.add(bell);
  { const b = new Bin(), bm = ext('#a8acb0', 0.32, 0.3, 0.85); b.add(bm, spin([[0.24 * B, 7.4], [0.78 * B, 7.4], [0.86 * B, 6.8], [0.86 * B, -0.4], [0.8 * B, -0.4], [0.8 * B, 6.4], [0.24 * B, 6.4]], 56).rotateX(-Math.PI / 2), 0, 0, zC + 1.6); for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; b.add(black, cylZ(1.5, 1.2, 16), Math.cos(a) * 0.52 * B, Math.sin(a) * 0.52 * B, zC - 5.4); } b.add(mats.steel, slab(toothedShape(13, 0.38 * B, 0.7, 0.85, 0, 0.2 * B), 5), 0, 0, zC - 8.4); b.add(brass, cylZ(0.24 * B, 1.4, 24), 0, 0, zC - 11.4); b.flush(bell); }

  // ---- slide carburettor on the front housing ----
  const px = B * 0.72, hot: THREE.MeshStandardMaterial[] = [], cz = -1.12 * B, cy = 0.55 * B + 9;
  const cb = section(o.exterior, ['induction', V(0, 2.4 * B, -0.8 * B)]), slide = new THREE.Group(); cb.g.add(slide);
  cb.bin.add(caseM, new THREE.CylinderGeometry(6.6, 7.4, 6, 32), 0, 0.55 * B + 1.6, cz); cb.bin.add(blueRing, new THREE.TorusGeometry(6.2, 0.6, 8, 32).rotateX(Math.PI / 2), 0, 0.55 * B + 5, cz);
  cb.bin.add(black, new THREE.CylinderGeometry(6, 6, 5, 32), 0, cy - 3, cz); cb.bin.add(black, new THREE.CylinderGeometry(6.4, 6.4, 25, 36).rotateZ(Math.PI / 2), 1.5, cy + 3, cz); cb.bin.add(black, new THREE.CylinderGeometry(7.6, 7, 6, 32), 0, cy + 11, cz); cb.bin.add(red, spin([[4.2, 0], [4, 4], [5, 8], [7, 10], [7.4, 10], [7.4, 9], [6, 6.5], [6, 0]], 40), 0, cy + 6, cz);
  cb.bin.add(navy, new THREE.CylinderGeometry(6.9, 6.9, 2.4, 36).rotateZ(Math.PI / 2), 14, cy + 3, cz); const ml = V(16.4, cy + 3, cz);
  cb.runs.cyl(brass, ml, V(1, 0, 0), 2.6, 6, 6); cb.runs.cyl(brass, ml.clone().add(V(4.6, 0, 0)), V(1, 0, 0), 2, 4, 18); cb.runs.cyl(brass, V(6, cy + 9.4, cz - 6), V(0.3, 0.6, -1), 1.9, 7, 18); cb.runs.cyl(brass, V(9, cy + 1, cz + 7), V(0, 0, 1), 1.4, 6, 14);
  { const b = new Bin(); b.add(alu, new THREE.CylinderGeometry(4.6, 4.6, 24, 28).rotateZ(Math.PI / 2), -9, cy + 3, cz); for (let i = 0; i < 4; i++) b.add(black, new THREE.TorusGeometry(4.9 - i * 0.35, 0.9, 8, 28).rotateY(Math.PI / 2), -13 - i * 1.7, cy + 3, cz); b.add(alu, new THREE.CylinderGeometry(1.2, 1.2, 8, 14).rotateZ(Math.PI / 2), -24, cy + 3, cz); b.add(tungsten, new THREE.SphereGeometry(2, 18, 12), -28.4, cy + 3, cz); b.flush(slide); }
  const fl = section(o.exterior, ['induction', V(0, 2.4 * B, -0.8 * B)], true), tubeM = ext('#6fb2d8', 0.5, 0.25, 0.05), en = V(9, cy + 1, cz + 10); fl.runs.cyl(tubeM, en.clone().add(V(0, 0, 0.6)), V(0, 0, 1), 2, 3, 14); fl.runs.run(tubeM, [en, en.clone().add(V(0, 0, 4)), en.clone().add(V(13, -4, 9)), en.clone().add(V(16, -14, 14))], 1.5, { seg: 26, around: 10, open: 'b' });

  // ---- header, joint and tuned pipe ----
  if (o.stock) {
    const py = deck - 0.52 * B, m = section(o.piping, ['induction', V(2 * B, 0, 0.6 * B)]), pipeM = dress(std('#c3c6c9', 0.24, 0.92, { side: THREE.DoubleSide }), 'brushed', 0.25); pipeM.userData.cooler = 260; chrome.userData.cooler = 190; hot.push(chrome, pipeM);
    c.bin.add(caseM, box(6, 0.74 * B, 0.92 * B, 2), px, py, 0); const p0 = V(px + 1, py, 0), pts = [p0, V(px + 9, py, 0), V(px + 1.5 * B, py - 0.1 * B, 0.35 * B), V(px + 1.95 * B, py - 0.1 * B, 1.5 * B), V(px + 1.95 * B, py - 0.05 * B, 2.6 * B)], e1 = pts[4];
    m.bin.add(chrome, box(2.4, 0.78 * B, 1.0 * B, 2.2), px + 4, py, 0); for (const z of [-0.42, 0.42]) { m.bin.add(mats.spring, new THREE.CylinderGeometry(0.7, 0.7, 13, 10).rotateZ(Math.PI / 2), px + 1, py + 6.4, z * B); for (let i = 0; i < 7; i++) m.bin.add(mats.spring, new THREE.TorusGeometry(1.2, 0.3, 6, 16).rotateY(Math.PI / 2), px - 2.6 + i * 1.2, py + 6.4, z * B); }
    m.runs.run(chrome, pts, 0.4 * B, { seg: 40, around: 28 });
    // silicone joint, then diffuser, belly, baffle cone and stinger as one skin
    m.runs.cyl(blueRing, e1.clone().add(V(0, 0, 0.12 * B)), V(0, 0, 1), 0.52 * B, 0.62 * B, 32); for (const z of [-0.08, 0.32]) m.runs.cyl(bolt, e1.clone().add(V(0, 0, z * B)), V(0, 0, 1), 0.55 * B, 0.07 * B, 32);
    m.bin.add(pipeM, spin([[0.42 * B, 0], [0.45 * B, 0.3 * B], [1.02 * B, 2.6 * B], [1.05 * B, 2.75 * B], [1.05 * B, 3.7 * B], [1.02 * B, 3.85 * B], [0.42 * B, 5 * B], [0.24 * B, 5.2 * B], [0.24 * B, 6 * B], [0.2 * B, 6 * B], [0.2 * B, 5.3 * B]], 56).rotateX(Math.PI / 2), e1.x, e1.y, e1.z + 0.2 * B); for (const z of [2.95, 4.05]) m.bin.add(pipeM, new THREE.TorusGeometry(1.05 * B, 0.5, 8, 56), e1.x, e1.y, e1.z + z * B);
    const nip = V(e1.x, e1.y + 1.05 * B, e1.z + 3.3 * B); m.runs.cyl(brass, nip, UP, 1.5, 5, 6); const l = section(o.piping, ['induction', V(2 * B, 0, 0.6 * B)], true); l.runs.run(tubeM, [nip.clone().add(V(0, 1.5, 0)), nip.clone().add(V(0, 7, -1)), nip.clone().add(V(-7, 10, -10)), nip.clone().add(V(-10, 6, -20))], 1.5, { seg: 24, around: 10, open: 'b' });
    const id = face({ w: 3, h: 1, draw: (g, q, W, Hh) => text(g, 'EFRA 2155', W / 2, Hh * 0.55, W * 0.92, Hh * 0.7, `800 $ ${SANS}`, q('#22252a', 0.2)) }, ext, o.texs); stick(m.g, V(e1.x, e1.y + 1.05 * B, e1.z + 3.62 * B), UP, V(-1, 0, 0), 11, 3.4, id);
    k.tip(m.g, V(e1.x, e1.y, e1.z + 6.3 * B));
  }
  k.flush();
  let bite = 0, wB = 0, turn = 0, seen = 0;
  return { own: k.own, hot, tips: k.tips, softs: k.softs, fly: { z: zF, r: Rf }, points: [-1, 1].flatMap(q => [-0.5, 0.5].map(z => V(q * (Rc + 8), -2.6, z * B))),
    update(s, dt) {
      const d = s.paused ? 0 : dt * s.timeScale, on = s.starter || s.pinion > 0.02 || s.cord > 0.01 || (s.running && s.runT < 1.2) ? 1 : 0;
      seen += (on - seen) * Math.min(1, dt * (on ? 9 : 3.5)); clip.visible = seen > 0.03; clip.position.y = plugY + 11 + 46 * (1 - seen) ** 1.5;
      // the clip heats the coil bright orange; running, combustion keeps it at a cherry glow that follows the load
      const heat = on && seen > 0.8 ? 5 : s.running ? 1.1 + 2.4 * s.throttle : 0; coilM.emissiveIntensity += (heat - coilM.emissiveIntensity) * Math.min(1, dt * 5);
      slide.position.x = -7.5 * s.throttle;
      const out = THREE.MathUtils.smoothstep(s.rpm, 9000, 13000); bite += (out - bite) * Math.min(1, dt * 25); for (const g of shoes) g.children[0] && (g.rotation.z = shoes.indexOf(g) * 2.094 + 0.1 * bite);
      wB += (-s.rpm * 6 * DEG * (bite > 0.5 ? 1 : 0) - wB) * Math.min(1, d * (bite > 0.5 ? 18 : 4)); turn += wB * d; bell.rotation.z = turn;
    } };
}
