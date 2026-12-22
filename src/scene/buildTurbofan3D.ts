import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { EnginePreset, SimState, ViewOptions } from '../types/engine';
import type { InspectOptions } from '../types/inspect';
import { DEG } from '../sim/kinematics';
import type { EngineRig } from './buildEngine3D';
import { airTurbineStarter } from './buildStarter3D';
import { face, plate, SANS, stick, text } from './buildDecals3D';
import { Bin, type ExtMat } from './castings';
import { tagClip, tagClipCore } from './clipPlane';
import { tagExplode } from './explodedView';
import { hoseMaterials, Runs } from './hoses';
import { castOpacity, dress } from './materials';
import { buildTestStand } from './testStand';
import { freeTree, meshPhase, slab, toothedShape } from './shapes';

/** A 3 m fan at the scale of the other engines would leave the room: 1 unit = 650 mm here, so light, shadows and camera still fit. */
const K = 1 / 650, LEN = 5812, MID = 2900;
export const SPOOL = ['#22d3ee', '#f59e0b', '#ff5a2b'] as const;            // N1, N2, N3: same as the panels
const Z = (x: number) => MID - x;                                          // station (mm from the spinner tip) → local z; the fan faces +z
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Station x, radius r, clock angle a from the top, positive towards +x. */
const P = (x: number, r: number, a: number) => V(r * Math.sin(a), r * Math.cos(a), Z(x));
type Line = [number, number][];
const along = (l: Line, x: number) => { let i = 0; while (i < l.length - 2 && x > l[i + 1][0]) i++; const [a, b] = [l[i], l[i + 1]]; return a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, (x - a[0]) / (b[0] - a[0]))); };
// gas path and casing, mm. shortcut: proportions read off cutaway pictures, only the fan, the length and the stage counts are published
const TIP: Line = [[1020, 725], [1350, 690], [2240, 590], [2410, 490], [3000, 432], [3070, 480], [3340, 505], [3400, 522], [3470, 535], [3540, 565], [3760, 650], [3840, 700], [4640, 890], [4900, 880], [5380, 700]];
const HUB: Line = [[1020, 470], [1350, 440], [2240, 500], [2410, 405], [3000, 382], [3070, 355], [3340, 395], [3400, 425], [3470, 425], [3540, 425], [3760, 445], [3840, 475], [4640, 545], [4900, 540], [5380, 380], [LEN, 45]];
const CASE: Line = [[1020, 735], [1350, 750], [1800, 740], [2260, 690], [2400, 730], [2440, 650], [3000, 590], [3060, 640], [3340, 640], [3480, 650], [3780, 740], [3840, 790], [4650, 975], [4900, 960], [5380, 720]];

/** Solid of revolution round the engine axis. Stations rising = the surface faces out, falling = it faces in. */
const rev = (pts: Line, seg = 96) => new THREE.LatheGeometry([...pts].reverse().map(([x, r]) => new THREE.Vector2(r, Z(x))), seg).rotateX(Math.PI / 2);
const tube = (x0: number, x1: number, r: number, seg = 40) => rev([[x0, r], [x1, r]], seg);

interface Row { n: number; x: number; r0: number; r1: number; chord: number; /** stagger from axial at root and tip, degrees */ st: [number, number]; camber: number; thick: number; /** +1 / −1: the way it turns, or would be turned */ s: number; spans?: number; pts?: number; sweep?: (v: number) => number; width?: (v: number) => number }
/** A ring of twisted aerofoils: root to tip in `spans` steps, each section `pts` points round. */
function bladeRow(o: Row) {
  const S = o.spans ?? 2, m = o.pts ?? 8, half = m / 2, pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= S; j++) {
    const v = j / S, r = o.r0 + (o.r1 - o.r0) * v, c = o.chord * (o.width?.(v) ?? 1), st = (o.st[0] + (o.st[1] - o.st[0]) * v) * DEG, th = o.thick * c * (1 - 0.55 * v), sw = o.sweep?.(v) ?? 0;
    for (let i = 0; i < m; i++) {
      // round the section: leading edge → back → trailing edge → front
      const up = i <= half, u = up ? i / half : 2 - i / half, q = (1 - Math.cos(Math.PI * u)) / 2, t = th * 2.6 * Math.sqrt(q + 0.004) * (1 - q) + th * 0.08, w = o.camber * c * 4 * q * (1 - q) + (up ? t : -t);
      const ax = (0.5 - q) * c, X = o.s * -1 * (ax * Math.sin(st) - w * Math.cos(st)), z = ax * Math.cos(st) + w * Math.sin(st);
      const a = X / r; pos.push(r * Math.sin(a), r * Math.cos(a), Z(o.x) + z - sw);
    }
  }
  const at = (j: number, i: number) => j * m + (i % m);
  for (let j = 0; j < S; j++) for (let i = 0; i < m; i++) idx.push(at(j, i), at(j, i + 1), at(j + 1, i), at(j, i + 1), at(j + 1, i + 1), at(j + 1, i));
  for (let i = 1; i < m - 1; i++) idx.push(at(S, 0), at(S, i), at(S, i + 1));
  if (o.s < 0) idx.reverse();
  const one = new THREE.BufferGeometry(); one.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); one.setIndex(idx); one.computeVertexNormals();
  const all = Array.from({ length: o.n }, (_, k) => one.clone().rotateZ((k / o.n) * Math.PI * 2)), g = mergeGeometries(all)!; all.forEach(q => q.dispose()); one.dispose();
  return g;
}
const merge = (parent: THREE.Object3D, gs: THREE.BufferGeometry[], m: THREE.Material) => { const o = new THREE.Mesh(mergeGeometries(gs)!, m); gs.forEach(g => g.dispose()); parent.add(o); return o; };
/** Turbine or compressor disc: thick bore, thin web, wide rim. */
const disc = (x: number, bore: number, rim: number, w: number) => rev([[x - w * 0.5, bore], [x - w * 0.5, bore + (rim - bore) * 0.22], [x - w * 0.13, bore + (rim - bore) * 0.42], [x - w * 0.13, rim - (rim - bore) * 0.2], [x - w * 0.55, rim - (rim - bore) * 0.08], [x - w * 0.55, rim], [x + w * 0.55, rim], [x + w * 0.55, rim - (rim - bore) * 0.08], [x + w * 0.13, rim - (rim - bore) * 0.2], [x + w * 0.13, bore + (rim - bore) * 0.42], [x + w * 0.5, bore + (rim - bore) * 0.22], [x + w * 0.5, bore], [x - w * 0.5, bore]].map(([a, b]): [number, number] => [a, b]), 56);

/** Colour of the gas along the core, by station. */
const HEAT: [number, THREE.Color][] = [[1020, new THREE.Color(0.05, 0.35, 0.6)], [2240, new THREE.Color(0.25, 0.4, 0.55)], [2990, new THREE.Color(0.9, 0.42, 0.12)], [3120, new THREE.Color(3.4, 1.9, 0.7)], [3400, new THREE.Color(3, 1.3, 0.3)], [3800, new THREE.Color(1.8, 0.55, 0.1)], [4640, new THREE.Color(0.9, 0.22, 0.05)], [5400, new THREE.Color(0.5, 0.12, 0.04)], [7600, new THREE.Color(0.02, 0.01, 0.01)]];
const heatAt = (x: number, out: THREE.Color) => { let i = 0; while (i < HEAT.length - 2 && x > HEAT[i + 1][0]) i++; return out.copy(HEAT[i][1]).lerp(HEAT[i + 1][1], Math.max(0, Math.min(1, (x - HEAT[i][0]) / (HEAT[i + 1][0] - HEAT[i][0])))); };

/** Spinner paint: the white comma that tells ground crew the fan is turning. */
function spiral() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d')!;
  g.fillStyle = '#17181b'; g.fillRect(0, 0, 1024, 512); g.fillStyle = '#e9e4d2';
  // u runs round the cone, v from the base (bottom) to the tip (top)
  for (let i = 0; i <= 700; i++) { const t = i / 700, v = 0.1 + 0.62 * t, w = 40 * Math.sin(Math.PI * Math.min(1, t * 1.05)) ** 0.6 + 6; for (const o of [0, 1024]) g.fillRect(((t * 1.15 * 1024) % 1024) - o, v * 512, w, 5); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
/** Licking flames for the combustor ring: soft tongues that tile round the ring. */
function flameTex() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 64; const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 64); g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 90; i++) { const x = Math.random() * 512, y = 10 + Math.random() * 44, r = 8 + Math.random() * 22; for (const o of [-512, 0, 512]) { const q = g.createRadialGradient(x + o, y, 0, x + o, y, r); q.addColorStop(0, 'rgba(255,255,255,0.4)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(x + o - r, y - r, 2 * r, 2 * r); } }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

/**
 * Three-shaft turbofan, modelled in millimetres along its axis: every blade row of the three spools with the vanes between them,
 * annular combustor with its spray nozzles, the pipework and controls on the fan case and core, and the gearbox with the air starter.
 */
export function buildTurbofan3D(e: EnginePreset): EngineRig {
  const j = e.jet!, st = j.stages, root = new THREE.Group(), unit = new THREE.Group(); unit.scale.setScalar(K); root.add(unit);
  const own: THREE.Material[] = [], texs: THREE.Texture[] = [], faded: { m: THREE.MeshStandardMaterial; base: number }[] = [], softs: THREE.Group[] = [];
  const std = (color: string, rough: number, metal: number, more: THREE.MeshStandardMaterialParameters = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...more }); own.push(m); return m; };
  const ext: ExtMat = (color, base, rough = 0.5, metal = 0.4) => { const m = std(color, rough, metal, { transparent: true, side: THREE.DoubleSide }); faded.push({ m, base }); return m; };
  const group = (parent: THREE.Object3D = unit) => { const g = new THREE.Group(); parent.add(g); return g; };

  // ---------- materials ----------
  const titan = std('#6d7277', 0.3, 0.92), blade = std('#b4b9bd', 0.28, 0.92), vane = std('#8b9297', 0.36, 0.85), nickel = std('#a58f77', 0.38, 0.88), steel = std('#c5c9cc', 0.25, 0.9), dark = std('#2e3236', 0.5, 0.6);
  const spool = SPOOL.map(c => std(c, 0.36, 0.55, { emissive: new THREE.Color(c), emissiveIntensity: 0.16 }));
  const hot = (cooler: number, color = '#8d7763') => { const m = std(color, 0.42, 0.85); m.userData.cooler = cooler; return m; };
  const hpHot = hot(-190), ipHot = hot(-90), lpHot = hot(40), liner = hot(-150, '#6e6357');
  const fanCase = dress(ext('#74797f', 0.16, 0.5, 0.65), 'sand', 0.5), lip = ext('#d3d6d9', 0.2, 0.2, 0.95), rust = ext('#4a2f25', 0.22, 0.9, 0.05), acoustic = ext('#4c5157', 0.14, 0.75, 0.2), carbon = dress(ext('#24272b', 0.2, 0.55, 0.2), 'carbon', 0.5);
  const coreCase = ext('#a9a69c', 0.12, 0.36, 0.85), hpCase = ext('#a8977c', 0.12, 0.36, 0.85), lpCase = ext('#a8823f', 0.14, 0.34, 0.88), flangeM = ext('#c0bcb0', 0.24, 0.3, 0.9), bolt = ext('#8e9296', 0.3, 0.35, 0.9);
  const pipeS = ext('#c9cdd0', 0.42, 0.24, 0.92), pipeG = ext('#b39a63', 0.42, 0.3, 0.88), brown = ext('#7a4a2c', 0.5, 0.7, 0.1), boxM = ext('#3f454c', 0.5, 0.55, 0.4), alloy = ext('#9ea3a7', 0.42, 0.42, 0.75), tank = ext('#b9bdc0', 0.45, 0.35, 0.8), yellow = ext('#d9ac2c', 0.6, 0.45, 0.15), gearCase = dress(ext('#8f9599', 0.26, 0.55, 0.65), 'sand', 1);
  const nozzle = hot(150, '#8a7f73'); nozzle.transparent = true; nozzle.side = THREE.DoubleSide; faded.push({ m: nozzle, base: 0.22 });
  const H = hoseMaterials(ext);

  // ---------- modules: each comes off along the axis; its casing then lifts clear ----------
  const mFan = group(), mFanCase = group(), mIP = group(), mHP = group(), mIPT = group(), mLP = group(), mTail = group(), mEGB = group();
  const slide = (g: THREE.Group, dz: number) => tagExplode(g, 'rotating', V(0, 0, dz), { leader: false });
  slide(mFan, 2500); slide(mFanCase, 1350); slide(mHP, -950); slide(mIPT, -1750); slide(mLP, -2500); slide(mTail, -3500); slide(mEGB, 1350);
  tagExplode(mFanCase, 'induction', V(0, 0, 900)); tagExplode(mEGB, 'induction', V(0, -900, 900));
  const casing = (parent: THREE.Group, lift: number) => { const g = group(parent); tagClip(g, 'casting'); tagExplode(g, 'valvetrain', V(0, lift, 0)); return g; };
  const cFan = group(mFanCase), cIP = casing(mIP, 1900), cHP = casing(mHP, 1700), cIPT = casing(mIPT, 1700), cLP = casing(mLP, 2200), cTail = casing(mTail, 0);
  tagClip(cFan, 'casting'); tagClip(mEGB, 'casting'); tagClipCore(cIP);
  const fan = group(mFan), ipc = group(mIP), hpc = group(mHP), ipt = group(mIPT), lpt = group(mLP), n1 = [fan, lpt], n2 = [ipc, ipt], n3 = [hpc];
  const flange = (bin: Bin, x: number, r: number, h: number, w: number, n: number) => {
    bin.add(flangeM, rev([[x - w / 2, r - 4], [x - w / 2, r + h], [x + w / 2, r + h], [x + w / 2, r - 4]]));
    for (let i = 0; i < n; i++) { const p = P(x, r + h * 0.55, (i / n) * Math.PI * 2); bin.add(bolt, new THREE.CylinderGeometry(h * 0.24, h * 0.24, w + 22, 6).rotateX(Math.PI / 2), p.x, p.y, p.z); }
  };

  // ---------- N1: fan, spinner, LP shaft, LP turbine ----------
  const SPIN: Line = [[0, 2], [14, 26], [60, 72], [160, 158], [300, 268], [400, 338], [470, 384]];
  const spinTex = spiral(); texs.push(spinTex); const spinMat = std('#ffffff', 0.35, 0.15, { map: spinTex });
  const swept = (v: number) => 70 * Math.sin(Math.PI * Math.min(1, v * 1.15)) - 150 * v ** 3;                  // belly forward in the middle, tip swept back
  const fanRow = bladeRow({ n: j.blades, x: 650, r0: 400, r1: j.fanMm / 2, chord: 440, st: [18, 63], camber: 0.075, thick: 0.05, s: -1, spans: 18, pts: 20, sweep: v => -swept(v), width: v => 0.92 + 0.42 * Math.sin(Math.PI * Math.min(1, v * 0.85)) });
  fan.add(new THREE.Mesh(rev(SPIN, 64), spinMat)); merge(fan, [fanRow], titan).name = 'fan';
  // the metal leading edge of each blade: a thin bright strip catches the light as it turns
  merge(fan, [rev([[470, 384], [640, 420], [860, 455], [900, 440], [900, 200], [860, 190], [640, 175], [470, 160]], 72)], dark);
  merge(fan, [disc(680, 90, 410, 240), tube(500, 1180, 88), rev([[1150, 88], [1150, 128], [1190, 128], [1190, 60]], 48)], spool[0]);
  const IPC = Array.from({ length: st.ipc }, (_, i) => 1395 + i * 104), HPC = Array.from({ length: st.hpc }, (_, i) => 2465 + i * 88), LPT = Array.from({ length: st.lpt }, (_, i) => 3905 + i * 128), IPT = Array.from({ length: st.ipt }, (_, i) => 3585 + i * 112), HPT = 3425;
  const rot = (xs: number[], chord: number, n0: number, dn: number, s: number, stg: [number, number], camber: number, spans = 3) => xs.map((x, i) => bladeRow({ n: n0 + dn * i, x, r0: along(HUB, x) - 4, r1: along(TIP, x) - 5, chord, st: stg, camber, thick: 0.09, s, spans }));
  const stat = (xs: number[], chord: number, n0: number, dn: number, s: number, stg: [number, number], camber: number) => xs.map((x, i) => bladeRow({ n: n0 + dn * i, x, r0: along(HUB, x) + 5, r1: along(TIP, x) + 6, chord, st: stg, camber, thick: 0.08, s }));
  const drum = (xs: number[], pad: number) => rev([[xs[0] - pad, along(HUB, xs[0] - pad) - 26], [xs[0] - pad, along(HUB, xs[0] - pad) - 3], ...xs.map((x): [number, number] => [x, along(HUB, x) - 3]), [xs[xs.length - 1] + pad, along(HUB, xs[xs.length - 1] + pad) - 3], [xs[xs.length - 1] + pad, along(HUB, xs[xs.length - 1] + pad) - 26], [xs[0] - pad, along(HUB, xs[0] - pad) - 26]], 72);
  merge(lpt, rot(LPT, 74, 108, 4, -1, [22, 44], -0.16), lpHot);
  // shrouded tips with two knife-edge seals each
  merge(lpt, LPT.flatMap(x => [rev([[x - 34, along(TIP, x) - 7], [x + 34, along(TIP, x) + 6], [x + 34, along(TIP, x) - 4]], 72), ...[-14, 14].map(d => rev([[x + d - 3, along(TIP, x) - 2], [x + d, along(TIP, x) + 14], [x + d + 3, along(TIP, x) - 2]], 72))]), lpHot);
  merge(lpt, [drum(LPT, 40), ...LPT.map(x => disc(x, 250, along(HUB, x) - 24, 62)), rev([[4200, 250], [4260, 210], [4420, 66], [4450, 66], [4300, 235], [4220, 275]], 48), tube(1165, 4780, 62, 32), rev([[4780, 62], [4780, 0.5]], 32)], spool[0]);
  // spline coupling where the fan shaft meets the LP shaft
  merge(lpt, [slab(toothedShape(36, 80, 5, 5, 0, 60), 90).translate(0, 0, Z(1215))], steel);

  // ---------- N2: 8-stage IP compressor and 2-stage IP turbine ----------
  merge(ipc, rot(IPC, 60, 34, 7, -1, [34, 54], 0.06), blade);
  merge(ipc, [drum(IPC, 42), ...IPC.map(x => disc(x, 170, along(HUB, x) - 24, 46)), rev([[2140, 200], [2200, 160], [2300, 100], [2300, 88], [2190, 140], [2120, 190]], 48), tube(1500, 2330, 100, 36)], spool[1]);
  merge(ipt, rot(IPT, 66, 96, 6, -1, [20, 42], -0.17), ipHot);
  merge(ipt, [drum(IPT, 44), ...IPT.map(x => disc(x, 130, along(HUB, x) - 24, 78)), tube(2300, 3740, 96, 36), rev([[3600, 180], [3560, 130], [3500, 97], [3520, 97], [3590, 120], [3630, 170]], 48)], spool[1]);

  // ---------- N3: 6 blisks, conical drive shaft and the single HP turbine ----------
  merge(hpc, rot(HPC, 52, 46, 8, 1, [38, 56], 0.05), blade);
  merge(hpc, [bladeRow({ n: 68, x: HPT, r0: along(HUB, HPT), r1: along(TIP, HPT) - 4, chord: 62, st: [18, 46], camber: -0.19, thick: 0.13, s: 1, spans: 4, pts: 12 })], hpHot);
  merge(hpc, [drum(HPC, 38), ...HPC.map(x => disc(x, 165, along(HUB, x) - 24, 52)), rev([[2920, 360], [3010, 330], [3120, 250], [3360, 250], [3400, 300], [3400, 280], [3350, 232], [3110, 232], [3000, 312], [2920, 340]], 64), disc(HPT, 150, along(HUB, HPT) - 6, 118), tube(2380, 2500, 140, 36)], spool[2]);

  // ---------- guide vanes ----------
  const sFan = group(mFanCase), sIP = group(mIP), sHP = group(mHP), sIPT = group(mIPT), sLP = group(mLP);
  merge(sFan, [bladeRow({ n: 44, x: 1440, r0: 745, r1: 1512, chord: 210, st: [20, 12], camber: 0.09, thick: 0.06, s: 1, spans: 5, pts: 12, sweep: v => 90 * v })], std('#7d848a', 0.45, 0.55));
  merge(sIP, [...stat(IPC.map(x => x + 52), 44, 46, 8, 1, [30, 40], 0.08), bladeRow({ n: 46, x: 1200, r0: 455, r1: 712, chord: 110, st: [26, 14], camber: 0.1, thick: 0.07, s: 1, spans: 3 })], vane);
  merge(sHP, stat([...HPC.map(x => x + 44)], 36, 62, 9, -1, [30, 40], 0.08), vane);
  merge(sHP, stat([HPT - 62], 58, 40, 0, -1, [40, 48], -0.14), hpHot);
  merge(sIPT, stat(IPT.map(x => x - 56), 54, 56, 8, 1, [38, 46], -0.14), ipHot);
  merge(sLP, stat(LPT.map(x => x - 64), 60, 84, 6, 1, [34, 44], -0.14), lpHot);
  // struts of the intermediate case, between IP and HP compressor
  merge(sIP, [bladeRow({ n: 10, x: 2325, r0: 470, r1: 570, chord: 120, st: [0, 0], camber: 0, thick: 0.14, s: 1, pts: 12 })], vane);

  // ---------- combustor ----------
  const lin: Line = [[3075, 425], [3085, 470], [3130, 487], [3230, 492], [3320, 486], [3345, 480]], lin2: Line = [[3345, 428], [3300, 402], [3180, 372], [3100, 378], [3075, 418]];
  // the outer wall belongs to the castings, so X-ray and the section plane open the view on the flame
  const linerOut = hot(-150, '#6e6357'), holes = ext('#24262a', 0.3, 0.6, 0.5), co = new Bin(), gLiner = group(sHP); tagClip(gLiner, 'casting');
  liner.side = linerOut.side = THREE.DoubleSide; linerOut.transparent = true; faded.push({ m: linerOut, base: 0.16 }); const cb = new Bin();
  co.add(linerOut, rev(lin, 80)); cb.add(liner, rev(lin2, 80));
  for (let i = 0; i < 3; i++) for (let k = 0; k < 40; k++) { const p = P(3140 + i * 62, 491, ((k + (i % 2) / 2) / 40) * Math.PI * 2); co.add(holes, new THREE.CylinderGeometry(6.5, 6.5, 4, 10).applyMatrix4(new THREE.Matrix4().makeRotationZ(-((k + (i % 2) / 2) / 40) * Math.PI * 2)), p.x, p.y, p.z); }
  const manifold = 700, spray = std('#d8dadb', 0.25, 0.9);
  for (let i = 0; i < j.nozzles; i++) {
    const a = ((i + 0.5) / j.nozzles) * Math.PI * 2, M = new THREE.Matrix4().makeRotationZ(-a);
    // stem from the casing flange down to the swirler in the head of the liner
    cb.add(spray, new THREE.CylinderGeometry(9, 9, 185, 10), 0, 555, Z(3050), M); cb.add(spray, new THREE.BoxGeometry(62, 16, 44), 0, 652, Z(3050), M);
    for (const [r, x, h] of [[27, 3066, 30], [19, 3088, 16]] as const) cb.add(spray, new THREE.CylinderGeometry(r * 0.72, r, h, 18).rotateX(-Math.PI / 2), 0, 448, Z(x), M);
  }
  cb.flush(sHP); co.flush(gLiner);
  // the flame: a scrolling sheet of tongues inside the liner, a tongue at every nozzle and the hot gas leaving
  const fTex = flameTex(); texs.push(fTex); fTex.repeat.set(5, 1);
  const flameM = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 0.62, 0.12), map: fTex, toneMapped: false, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const coreM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.8, 2), toneMapped: false, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  own.push(flameM, coreM);
  const flames = group(mHP); flames.visible = false;
  for (const r of [0, 14, 28]) flames.add(new THREE.Mesh(rev([[3088, 440 + r], [3150, 446 + r], [3250, 442 + r], [3340, 446 + r]], 90), flameM));
  const tongues = new THREE.InstancedMesh(new THREE.ConeGeometry(20, 100, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -50), coreM, j.nozzles); tongues.frustumCulled = false; flames.add(tongues);
  const sparkM = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 7, 13), toneMapped: false }); own.push(sparkM);
  const sparks = group(mHP); for (const a of [2.1, -2.1]) { const s = new THREE.Mesh(new THREE.SphereGeometry(15, 12, 8), sparkM); s.position.copy(P(3120, 474, a)); sparks.add(s); }

  // ---------- casings ----------
  const b = new Bin(), bi = new Bin(), bh = new Bin(), bt = new Bin(), bl = new Bin(), bn = new Bin(), R = j.fanMm / 2 + 14;
  // fan case: rolled lip, abradable track over the blade tips, stiffening ribs, bolted flanges
  b.add(lip, rev([[330, R + 6], [300, R + 26], [292, R + 58], [312, R + 92], [380, R + 108]])); b.add(rust, rev([[470, R - 2], [330, R + 4]])); b.add(rust, rev([[860, R - 2], [470, R - 2]]));
  b.add(acoustic, rev([[1800, R - 6], [1300, R - 2], [860, R]])); b.add(fanCase, rev([[380, R + 104], [420, R + 62], [900, R + 60], [960, R + 46], [1720, R + 40], [1800, R + 30]]));
  for (const x of [450, 535, 620, 710, 800]) b.add(fanCase, rev([[x - 9, R + 60], [x - 9, R + 92], [x + 9, R + 92], [x + 9, R + 60]]));
  for (const [x, h] of [[385, 34], [955, 58], [1720, 46], [1795, 60]] as const) flange(b, x, R + 44, h, 22, 72);
  // splitter and the carbon fairing round the front of the core
  b.add(carbon, rev([[1090, 716], [1022, 724], [1006, 731], [1022, 740], [1120, 752], [1340, 768], [1500, 776], [1790, 772]]));
  b.flush(cFan);
  const shell = (bin: Bin, m: THREE.Material, x0: number, x1: number) => { const p: Line = [[x0, along(CASE, x0)], ...CASE.filter(([x]) => x > x0 + 1 && x < x1 - 1), [x1, along(CASE, x1)]]; bin.add(m, rev(p)); };
  shell(bi, coreCase, 1345, 2435); for (const [x, h] of [[1350, 26], [2255, 34], [2400, 40], [2436, 30]] as const) flange(bi, x, along(CASE, x), h, 18, 60);
  shell(bh, hpCase, 2445, 3480); for (const [x, h] of [[2452, 34], [3055, 38], [3345, 38], [3474, 34]] as const) flange(bh, x, along(CASE, x), h, 18, 64);
  shell(bt, hpCase, 3486, 3790); for (const [x, h] of [[3494, 34], [3784, 34]] as const) flange(bt, x, along(CASE, x), h, 18, 64);
  // LP turbine case: bronze-coloured, a rib over every vane row, cooling-air tubes round it
  shell(bl, lpCase, 3796, 4660); for (const [x, h] of [[3806, 36], [4648, 44]] as const) flange(bl, x, along(CASE, x), h, 20, 80);
  for (const x of LPT) { const r = along(CASE, x - 64); bl.add(lpCase, rev([[x - 74, r - 4], [x - 74, r + 20], [x - 56, r + 22], [x - 56, r]])); const t = along(CASE, x) + 26; bl.add(pipeS, new THREE.TorusGeometry(t, 9, 8, 90).translate(0, 0, Z(x))); }
  // tail bearing housing with its struts, hot nozzle and the plug
  shell(bn, lpCase, 4668, 4920); flange(bn, 4676, along(CASE, 4676), 42, 18, 80); flange(bn, 4910, along(CASE, 4910), 34, 18, 72);
  bn.add(nozzle, rev([[4920, 955], [5100, 880], [5380, 716], [5392, 708], [5380, 702], [5100, 866], [4920, 930]])); bn.add(nozzle, rev([[4700, 540], [4930, 540], [5120, 505], [5380, 380], [5620, 210], [5770, 90], [LEN, 40], [LEN, 1]], 72)); flange(bn, 4940, 536, 14, 16, 36);
  bi.flush(cIP); bh.flush(cHP); bt.flush(cIPT); bl.flush(cLP); bn.flush(cTail);
  const sTail = group(mTail); merge(sTail, [bladeRow({ n: 13, x: 4800, r0: 535, r1: 925, chord: 190, st: [0, 0], camber: 0, thick: 0.09, s: 1, pts: 12 })], nickel);
  { const h = new Bin(); h.add(steel, rev([[4700, 75], [4700, 150], [4880, 150], [4900, 75]], 48)); h.add(steel, rev([[4660, 300], [4700, 535], [4714, 535], [4690, 290]], 48)); h.add(steel, rev([[4690, 150], [4700, 300], [4716, 300], [4712, 150]], 48)); h.flush(sTail); }
  // bearing housings: three thrust races side by side in the intermediate case, rollers at the other ends
  { const h = new Bin(), race = (bin: Bin, x: number, r: number) => { bin.add(steel, new THREE.TorusGeometry(r, 7, 8, 40).translate(0, 0, Z(x - 12))); bin.add(steel, new THREE.TorusGeometry(r, 7, 8, 40).translate(0, 0, Z(x + 12))); for (let i = 0; i < 20; i++) { const p = P(x, r, (i / 20) * Math.PI * 2); bin.add(steel, new THREE.SphereGeometry(11, 10, 8), p.x, p.y, p.z); } }; race(h, 1260, 118); race(h, 2355, 170); race(h, 2310, 128); h.add(vane, rev([[2290, 200], [2360, 200], [2360, 480], [2350, 480], [2350, 214], [2290, 214]], 48)); h.add(vane, rev([[1250, 140], [1270, 140], [1330, 440], [1310, 440]], 48)); h.flush(sIP); const q = new Bin(); race(q, 4760, 78); q.flush(sTail); }

  // ---------- controls and pipework ----------
  const rFan = R + 44, jobs: [Runs, THREE.Object3D, boolean][] = [], runs = (parent: THREE.Object3D, soft = false) => { const g = group(parent), r = new Runs(200); jobs.push([r, g, soft]); if (soft) softs.push(g); return r; };
  const pf = runs(cFan), wf = runs(cFan, true), pi = runs(cIP), ph = runs(cHP), pl = runs(cLP), wc = runs(cHP, true), wi = runs(cIP, true);
  const arc = (r: Runs, m: THREE.Material, x: number, rad: number, a0: number, a1: number, off: number, drop = 34) => {
    const n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 0.16)), pts = Array.from({ length: n + 1 }, (_, i) => P(x, off, a0 + ((a1 - a0) * i) / n));
    pts.unshift(P(x, off - drop, a0 - 0.012 * Math.sign(a1 - a0))); pts.push(P(x, off - drop, a1 + 0.012 * Math.sign(a1 - a0)));
    r.run(m, pts, rad, { seg: n * 4, around: 10 }); return pts;
  };
  // fan case: the bundle of oil, fuel and air lines, held by brown saddle clamps every quarter turn
  const bundle: [number, number, number, number, THREE.Material][] = [[1010, 13, -2.45, 2.2, pipeS], [1042, 10, -2.2, 2.45, pipeS], [1070, 8, -2.5, 1.9, pipeG], [1096, 12, -1.9, 2.5, pipeS], [1130, 9, -2.4, 0.6, pipeS], [1158, 14, -2.1, 2.4, pipeS], [1560, 11, -2.3, 2.3, pipeS], [1590, 9, -2.1, 2.5, pipeG], [1620, 13, -2.5, 1.7, pipeS]];
  for (const [x, rad, a0, a1, m] of bundle) arc(pf, m, x, rad, a0, a1, rFan + 34);
  for (const x of [1084, 1590]) for (let i = -7; i <= 7; i++) { const a = i * 0.31, p = P(x, rFan + 24, a); pf.box(brown, p, V(0, 0, 1), 46, 36, x === 1084 ? 178 : 92, 8); }
  // connecting lines running fore and aft between the two bundles
  for (let i = 0; i < 9; i++) { const a = -2 + i * 0.47 + (i % 2) * 0.09, m = i % 3 ? pipeS : pipeG; pf.run(m, [P(1158, rFan + 34, a), P(1190, rFan + 52, a), P(1330, rFan + 46, a + 0.05), P(1480, rFan + 46, a + 0.05), P(1540, rFan + 50, a + 0.02), P(1560, rFan + 34, a + 0.02)], 8 + (i % 3) * 2, { seg: 40 }); pf.cyl(flangeM, P(1335, rFan + 46, a + 0.05), V(0, 0, 1), 17, 34, 6); }
  // oil tank with its sight glass and filler, both EEC channels, igniter boxes, ID plate
  const boxOn = (r: Runs, m: THREE.Material, x: number, a: number, off: number, w: number, h: number, d: number, round = 14) => r.add(m, new RoundedBoxGeometry(w, h, d, 3, round).rotateZ(-a), P(x, off + h / 2, a));
  for (const da of [-0.24, -0.08, 0.08, 0.24]) boxOn(pf, tank, 1290, 1.25 + da, rFan + 14, 290, 150, 250, 58);
  boxOn(pf, yellow, 1290, 0.94, rFan + 40, 70, 90, 90, 14); pf.cyl(yellow, P(1200, rFan + 195, 1.08), P(0, 1, 1.08).setZ(0), 34, 60, 24); for (const x of [1210, 1370]) arc(pf, flangeM, x, 7, 0.92, 1.58, rFan + 172, 174);
  const eec: [number, number][] = [[-1.22, 1300], [-1.52, 1300]];
  for (const [a, x] of eec) {
    boxOn(pf, boxM, x, a, rFan + 26, 330, 120, 300, 12); for (let i = -4; i <= 4; i++) boxOn(pf, boxM, x + i * 30, a, rFan + 146, 310, 16, 8, 2);
    for (const q of [-1, 1]) for (const k of [-1, 1]) pf.cyl(flangeM, P(x + q * 120, rFan + 14, a + k * 0.085), P(0, 1, a).setZ(0), 16, 32, 14);
    for (let i = 0; i < 5; i++) { const p = P(x - 160, rFan + 80, a + (i - 2) * 0.034); wf.cyl(H.metal, p, V(0, 0, 1), 19, 26, 18); wf.run(H.loom, [p.clone().add(V(0, 0, 12)), P(x - 215, rFan + 78, a + (i - 2) * 0.034), P(x - 250, rFan + 60, a + (i - 2) * 0.02 + 0.03), P(930, rFan + 34, a + 0.16)], 11, { seg: 20 }); }
  }
  arc(wf, H.loom, 930, 21, -2.4, 2.4, rFan + 34); arc(wf, H.loom, 1690, 17, -2.2, 2.4, rFan + 34); arc(wf, H.braid, 885, 11, -1.8, 2.1, rFan + 28, 44);
  for (let i = -8; i <= 8; i++) for (const x of [930, 1690]) wf.box(brown, P(x, rFan + 24, i * 0.27), V(0, 0, 1), 52, 44, 26, 8);
  for (let i = 0; i < 6; i++) { const a = -2 + i * 0.8; wf.run(H.loom, [P(930, rFan + 34, a), P(990, rFan + 88, a), P(1300, rFan + 84, a + 0.03), P(1640, rFan + 80, a + 0.02), P(1690, rFan + 34, a)], 9, { seg: 36 }); }
  boxOn(pf, tank, 1655, 0.42, rFan + 14, 200, 60, 90, 8); boxOn(pf, tank, 1655, -0.5, rFan + 14, 200, 60, 90, 8);
  // front mount on the intermediate case, rear mount on the tail case, and the thrust links between them
  { const m = runs(cIP); m.box(alloy, V(0, along(CASE, 2380) + 100, Z(2380)), V(1, 0, 0), 150, 150, 560, 20); for (const q of [-1, 1]) { m.rod(alloy, V(q * 215, along(CASE, 2380) + 60, Z(2380)), P(2330, along(CASE, 2330), q * 0.6), 34, 16); m.cyl(steel, V(q * 230, along(CASE, 2380) + 175, Z(2380)), V(0, 1, 0), 30, 70, 6); m.rod(pipeS, V(q * 120, along(CASE, 2380) + 60, Z(2340)), P(1380, 775, q * 0.45), 26, 18); } }
  { const m = runs(cTail); m.box(alloy, V(0, along(CASE, 4790) + 80, Z(4790)), V(1, 0, 0), 120, 120, 420, 18); for (const q of [-1, 1]) m.rod(alloy, V(q * 190, along(CASE, 4790) + 55, Z(4790)), P(4790, along(CASE, 4790) - 10, q * 0.42), 28, 16); }
  // variable vanes of the IP compressor: a lever on every vane, a unison ring per row, rams on each side
  for (const [i, x] of [1330 + 80, ...IPC.slice(0, 2).map(q => q + 156)].entries()) {
    const r = along(CASE, x), n = 40; pi.add(flangeM, new THREE.TorusGeometry(r + 62, 11, 8, 100), V(0, 0, Z(x + 34)));
    for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2, u = P(0, 1, a).setZ(0); pi.cyl(bolt, P(x, r + 22, a), u, 8, 50, 8); pi.box(flangeM, P(x + 17, r + 50, a), V(0, 0, 1), 14, 8, 48, 3); }
    for (const a of [1.7, -1.7]) { pi.cyl(alloy, P(x - 10 + i * 6, r + 96, a), P(0, 1, a + Math.PI / 2).setZ(0), 24, 190, 18); pi.cyl(steel, P(x + 34, r + 84, a + 0.17), P(0, 1, a + Math.PI / 2).setZ(0), 10, 90, 12); }
  }
  // handling bleed valves on the back of both compressors
  for (let i = 0; i < 6; i++) { const a = 0.5 + i * 1.05, u = P(0, 1, a).setZ(0); pi.cyl(alloy, P(2170, along(CASE, 2170) + 38, a), u, 52, 78, 24, 44); pi.cyl(boxM, P(2170, along(CASE, 2170) + 86, a), u, 40, 26, 24); }
  for (let i = 0; i < 4; i++) { const a = 0.9 + i * 1.5, u = P(0, 1, a).setZ(0); ph.cyl(alloy, P(2880, along(CASE, 2880) + 40, a), u, 44, 88, 22, 36); ph.cyl(boxM, P(2880, along(CASE, 2880) + 92, a), u, 34, 22, 22); }
  // fuel manifold with a pigtail to each spray nozzle; two igniters with their armoured leads
  ph.add(flangeM, new THREE.TorusGeometry(manifold + 32, 11, 10, 120), V(0, 0, Z(2985)));
  for (let i = 0; i < j.nozzles; i++) { const a = ((i + 0.5) / j.nozzles) * Math.PI * 2; ph.run(pipeS, [P(2985, manifold + 32, a + 0.07), P(3000, manifold + 66, a + 0.06), P(3034, manifold + 62, a + 0.015), P(3050, 662, a)], 5.5, { seg: 14, around: 8 }); ph.cyl(flangeM, P(3050, 672, a), P(0, 1, a).setZ(0), 13, 30, 6); }
  for (const a of [2.1, -2.1]) { const u = P(0, 1, a).setZ(0); ph.cyl(steel, P(3120, 575, a), u, 9, 210, 12); ph.cyl(flangeM, P(3120, 652, a), u, 22, 26, 6); wc.run(H.braid, [P(3120, 680, a), P(3120, 740, a), P(3060, 780, a * 0.98), P(2700, 740, a * 0.96), P(2460, 760, a * 0.94)], 11, { seg: 30 }); wc.cyl(H.metal, P(3120, 688, a), u, 15, 26, 6); wc.cyl(H.metal, P(2460, 760, a * 0.94), V(0, 0, 1), 17, 26, 12); }
  // core lines: oil feed and scavenge, cooling air, sense lines; they follow the case and jog round each other
  const rnd = (i: number) => { const v = Math.sin(i * 127.1) * 43758.5; return v - Math.floor(v); };
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + 0.05, big = i % 5 === 0, rad = big ? 24 : 7 + 7 * rnd(i), off = big ? 62 : 30 + 26 * rnd(i + 40), x0 = 2470 + 40 * rnd(i + 7), x1 = big ? 3760 : 3330 + 400 * rnd(i + 3), jog = (rnd(i + 11) - 0.5) * 0.22;
    const pts: THREE.Vector3[] = [P(x0, along(CASE, x0) + 6, a)]; for (let k = 0; k <= 9; k++) { const x = x0 + 40 + ((x1 - x0 - 80) * k) / 9; pts.push(P(x, Math.max(along(CASE, x), along(CASE, x + 40), along(CASE, x - 40)) + off + 34, a + jog * THREE.MathUtils.smoothstep(k / 9, 0.25 + 0.2 * rnd(i), 0.6))); }
    pts.push(P(x1, along(CASE, x1) + 6, a + jog)); ph.run(i % 4 === 1 ? pipeG : pipeS, pts, rad, { seg: 60, around: big ? 16 : 9 });
    for (const q of [pts[0], pts[pts.length - 1]]) ph.cyl(flangeM, q, P(0, 1, Math.atan2(q.x, q.y)).setZ(0), rad * 1.7, 26, 8);
    if (i % 2) ph.box(brown, pts[5], V(0, 0, 1), rad * 2 + 14, rad * 2 + 10, 26, 5);
  }
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 + 0.2, rad = 8 + 5 * rnd(i + 60), x0 = 1720 + 90 * rnd(i + 21), x1 = 2350; pi.run(i % 4 ? pipeS : pipeG, [P(x0, along(CASE, x0) + 4, a), P(x0 + 10, along(CASE, x0) + 54, a), P(1960, along(CASE, 1960) + 58, a + 0.05 * rnd(i)), P(2140, along(CASE, 2140) + 62, a + 0.06), P(2290, along(CASE, 2290) + 60, a + 0.06), P(x1, along(CASE, x1) + 4, a + 0.06)], rad, { seg: 36, around: 9 }); }
  // turbine case cooling: a feed pipe down the side with a stub to every ring; core harness; vibration and temperature probes
  for (const a of [1.35, -1.35]) { pl.run(pipeS, [P(3830, along(CASE, 3830) + 50, a), ...LPT.map(x => P(x, along(CASE, x) + 62, a)), P(4600, along(CASE, 4600) + 52, a)], 22, { seg: 50, around: 14 }); for (const x of LPT) pl.cyl(flangeM, P(x, along(CASE, x) + 40, a), P(0, 1, a).setZ(0), 13, 44, 10); for (const x of [3830, 4600]) pl.cyl(flangeM, P(x, along(CASE, x) + 48, a), V(0, 0, 1), 32, 26, 20); }
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 + 0.1, u = P(0, 1, a).setZ(0); pl.cyl(boxM, P(3850, along(CASE, 3850) + 22, a), u, 14, 54, 8); pl.cyl(flangeM, P(3850, along(CASE, 3850) + 50, a), u, 18, 12, 6); }
  const wl = runs(cLP, true); wl.add(H.braid, new THREE.TorusGeometry(along(CASE, 3850) + 66, 8, 8, 100), V(0, 0, Z(3850)));
  for (const a of [0.8, -0.8, 2.6]) { wc.run(H.loom, [P(2465, 720, a), ...[2600, 2800, 3000, 3200, 3400, 3465].map(x => P(x, along(CASE, x) + 116, a + 0.04))], 14, { seg: 40 }); wc.cyl(H.metal, P(2465, 720, a), V(0, 0, 1), 20, 28, 14); wc.cyl(H.metal, P(3465, along(CASE, 3465) + 116, a + 0.04), V(0, 0, 1), 20, 34, 14); wc.box(brown, P(3465, along(CASE, 3465) + 60, a + 0.04), P(0, 1, a + 0.04).setZ(0), 40, 30, 110, 6); for (const x of [2650, 3000, 3300]) wc.box(brown, P(x, along(CASE, x) + 104, a + 0.04), V(0, 0, 1), 44, 40, 24, 6); }
  wi.add(H.loom, new THREE.TorusGeometry(along(CASE, 2060) + 96, 13, 8, 100), V(0, 0, Z(2060))); for (let i = 0; i < 12; i++) wi.box(brown, P(2060, along(CASE, 2060) + 84, i * 0.52), V(0, 0, 1), 40, 44, 24, 6);

  // ---------- external gearbox under the fan case, driven off the HP shaft ----------
  const rG = R + 330, xG = 1240, GN = 7, GR = 118, step = 2 * Math.asin(GR / rG), gearA = (i: number) => Math.PI + (i - 3) * step, eg = new Bin(), er = runs(mEGB), ew = runs(mEGB, true);
  { // housing: a curved box that follows the fan case
    const s = new THREE.Shape(), a0 = -0.5 * Math.PI - 3.75 * step, a1 = -0.5 * Math.PI + 3.75 * step; s.absarc(0, 0, rG + 150, a0, a1, false); s.absarc(0, 0, rG - 150, a1, a0, true); s.closePath();
    eg.add(gearCase, new THREE.ExtrudeGeometry(s, { depth: 190, bevelEnabled: true, bevelSize: 14, bevelThickness: 14, bevelSegments: 3, curveSegments: 40 }).translate(0, 0, Z(xG) - 95));
    for (const q of [-1, 1]) { const f = new THREE.Shape(); f.absarc(0, 0, rG + 178, a0 - 0.015, a1 + 0.015, false); f.absarc(0, 0, rG - 178, a1 + 0.015, a0 - 0.015, true); f.closePath(); eg.add(gearCase, slab(f, 14).translate(0, 0, Z(xG) + q * 34)); }
    for (let i = 0; i <= 20; i++) { const a = Math.PI - 3.75 * step + (i / 20) * 7.5 * step; for (const r of [rG - 164, rG + 164]) { const p = P(xG, r, a); eg.add(bolt, new THREE.CylinderGeometry(10, 10, 106, 6).rotateX(Math.PI / 2), p.x, p.y, p.z); } }
    for (const a of [gearA(0.6), gearA(5.4)]) er.rod(alloy, P(xG, rG - 140, a), P(xG, R + 40, a), 36, 18);
  }
  const gears: { o: THREE.Object3D; dir: number; phase: number }[] = []; let phase = 0;
  for (let i = 0; i < GN; i++) {
    const p = P(xG, rG, gearA(i)); if (i) { const q = P(xG, rG, gearA(i - 1)); phase = meshPhase(phase, 26, Math.atan2(p.y - q.y, p.x - q.x), 26); }
    const o = group(mEGB); o.position.copy(p); o.add(new THREE.Mesh(slab(toothedShape(26, GR, 8, 9, 0, 40), 70), spool[2]), new THREE.Mesh(new THREE.CylinderGeometry(38, 38, 230, 20).rotateX(Math.PI / 2), steel));
    gears.push({ o, dir: i % 2 ? -1 : 1, phase });
  }
  /** Accessory on a gearbox pad: flange, body, end cap, and a connector or two. */
  const unitOn = (i: number, rear: boolean, r: number, len: number, m: THREE.Material, ribs = 0) => {
    const d = V(0, 0, rear ? -1 : 1), p = P(xG, rG, gearA(i)).add(V(0, 0, (rear ? -1 : 1) * 110)); er.cyl(flangeM, p.clone().addScaledVector(d, 14), d, r * 1.12, 28, 32); er.cyl(m, p.clone().addScaledVector(d, 28 + len / 2), d, r, len, 32); er.cyl(flangeM, p.clone().addScaledVector(d, 34 + len), d, r * 0.82, 24, 32, r * 0.6);
    for (let k = 0; k < ribs; k++) er.cyl(m, p.clone().addScaledVector(d, 60 + (k * (len - 70)) / Math.max(1, ribs - 1)), d, r * 1.07, 12, 32);
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; er.cyl(bolt, p.clone().add(V(Math.cos(a) * r * 1.02, Math.sin(a) * r * 1.02, 0)).addScaledVector(d, 32), d, 8, 16, 6); }
    const out = P(0, 1, gearA(i)).setZ(0), c = p.clone().addScaledVector(d, 28 + len * 0.6).addScaledVector(out, r); ew.box(H.plug, c, out, 70, 50, 34, 6);
    return { p, d, c, out };
  };
  const vfg1 = unitOn(2, true, 118, 300, alloy, 7), vfg2 = unitOn(5, true, 118, 300, alloy, 7), hyd = unitOn(6, true, 78, 190, boxM), pump = unitOn(1, false, 104, 200, alloy, 3), oil = unitOn(3, false, 92, 170, tank, 2), pma = unitOn(5, false, 74, 90, boxM);
  for (const u of [vfg1, vfg2]) { const a = u.c.clone().addScaledVector(u.out, 16); ew.run(H.rubber, [a, a.clone().addScaledVector(u.out, 50), a.clone().addScaledVector(u.out, 30).add(V(0, 0, -120)), P(1715, rFan + 120, Math.atan2(a.x, a.y)), P(1715, rFan - 6, Math.atan2(a.x, a.y))], 20, { seg: 30, around: 12 }); ew.cyl(H.metal, P(1715, rFan + 6, Math.atan2(a.x, a.y)), P(0, 1, Math.atan2(a.x, a.y)).setZ(0), 30, 30, 16); }
  for (const [u, m] of [[pump, pipeS], [oil, pipeG], [hyd, pipeS], [pma, pipeS]] as const) { const up = u.out.clone().negate(), s = u.p.clone().addScaledVector(u.d, 90).addScaledVector(up, 70); er.run(m, [s, s.clone().addScaledVector(up, 90), P(xG - u.d.z * 190, rFan + 40, Math.atan2(s.x, s.y) + 0.02), P(xG - u.d.z * 190, rFan - 4, Math.atan2(s.x, s.y) + 0.02)], 15, { seg: 24, around: 12 }); er.cyl(flangeM, P(xG - u.d.z * 190, rFan + 6, Math.atan2(s.x, s.y) + 0.02), P(0, 1, Math.atan2(s.x, s.y) + 0.02).setZ(0), 24, 28, 6); }
  // step-aside gearbox under the core, radial shaft down to it, angled shaft on to the external gearbox
  const xS = 2340, box = P(xS, 850, Math.PI), drive0 = V(0, -205, Z(xS)), drive1 = P(xG + 100, rG, gearA(3)), rad = group(mEGB), ang = group(mEGB);
  tagExplode(rad, 'induction', V(0, 0, 0), { leader: false });
  const rod8 = (a: THREE.Vector3, b2: THREE.Vector3, r: number, g: THREE.Group) => { // an octagon with collars, so its turning can be seen
    g.position.copy(a).lerp(b2, 0.5); g.quaternion.setFromUnitVectors(V(0, 1, 0), b2.clone().sub(a).normalize()); const L = a.distanceTo(b2), q = new THREE.Group(); g.add(q);
    const m = std(SPOOL[2], 0.35, 0.6, { emissive: new THREE.Color(SPOOL[2]), emissiveIntensity: 0.2, flatShading: true }); q.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 6), m));
    for (const y of [-0.5, 0.5]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(y < 0 ? r * 1.4 : r * 2.4, y < 0 ? r * 2.4 : r * 1.4, r * 1.6, 14), steel); c.position.y = y * (L - r * 1.4); q.add(c); } return q; };
  const spinR = rod8(drive0, box, 24, rad), spinA = rod8(box, drive1, 26, ang);
  const bev = new THREE.Mesh(slab(toothedShape(40, 160, 8, 8, 0, 130), 34).translate(0, 0, Z(2300)), spool[2]); hpc.add(bev);
  er.box(gearCase, box, V(0, 1, 0), 230, 230, 210, 40); er.cyl(flangeM, box.clone().add(V(0, 112, 0)), V(0, 1, 0), 84, 30, 28);
  const ad = drive1.clone().sub(box); er.cyl(gearCase, box.clone().addScaledVector(ad, 0.14), ad, 58, ad.length() * 0.1, 24); er.cyl(gearCase, drive1.clone().addScaledVector(ad, -0.09), ad, 62, ad.length() * 0.18, 24, 44);
  // the thin fairing that carries the shaft across the bypass duct
  { const s = new THREE.Shape(); s.moveTo(Z(1480), -R + 6); s.lineTo(Z(1790), -R + 6); s.lineTo(Z(1790), -772); s.lineTo(Z(1480), -772); s.closePath(); const f = new Bin(); f.add(carbon, new THREE.ExtrudeGeometry(s, { depth: 70, bevelEnabled: true, bevelSize: 20, bevelThickness: 30, bevelSegments: 3 }).translate(0, 0, -35).rotateY(-Math.PI / 2)); f.flush(cFan); }
  eg.flush(mEGB);
  // the starter sits behind the gearbox; its duct climbs round the fan case to the bleed supply in the pylon
  const pad = P(xG, rG, gearA(1)).add(V(0, 0, -110)), duct = [2.55, 2.2, 1.85, 1.5, 1.15, 0.8, 0.5].map(a => P(1735, rFan + 130, a)).reverse();
  const starter = airTurbineStarter({ parent: mEGB, at: pad, dir: V(0, 0, -1), duct: [...duct, P(1700, rG - 120, gearA(-0.6))], S: 108, ext, H }); own.push(...starter.mats); softs.push(...starter.softs);
  for (const [r, g] of jobs) r.flush(g);

  // ---------- badges ----------
  const badge = face({ w: 1, h: 1.3, metal: true, draw: (g, k, W, Hh) => { plate(g, W, Hh, k('#101f57', 0.2), k('#d6d9dc', 0.9), 0.04); text(g, 'ROLLS', W / 2, Hh * 0.16, W * 0.62, Hh * 0.12, `600 $ ${SANS}`, k('#e8ebee', 1)); text(g, 'RR', W / 2, Hh * 0.52, W * 0.52, Hh * 0.46, '400 $ Georgia, "Times New Roman", serif', k('#e8ebee', 1)); text(g, 'ROYCE', W / 2, Hh * 0.86, W * 0.62, Hh * 0.12, `600 $ ${SANS}`, k('#e8ebee', 1)); } }, ext, texs);
  const word = face({ w: 6, h: 1, draw: (g, k, W, Hh) => text(g, 'TRENT XWB', W / 2, Hh * 0.55, W * 0.94, Hh * 0.8, `700 $ ${SANS}`, k('#dfe3e6', 0.9)) }, ext, texs);
  const plateM = face({ w: 2, h: 1, metal: true, draw: (g, k, W, Hh) => { plate(g, W, Hh, k('#b9bdc0', 0.7), k('#5c6166', 0.3), 0.04); text(g, `ROLLS-ROYCE  TRENT ${e.eraLabel}`, W / 2, Hh * 0.24, W * 0.84, Hh * 0.15, `700 $ ${SANS}`, k('#1b1d20', 0.2)); text(g, `TAKE-OFF THRUST ${j.thrustKn} kN`, W / 2, Hh * 0.5, W * 0.8, Hh * 0.12, `600 $ ${SANS}`, k('#1b1d20', 0.2)); text(g, 'TYPE CERT. EASA.E.111', W / 2, Hh * 0.74, W * 0.7, Hh * 0.1, `600 $ ${SANS}`, k('#1b1d20', 0.2)); } }, ext, texs);
  for (const sd of [-1, 1]) { const a = sd * 0.62, n = P(0, 1, a).setZ(0), up = P(0, 1, a - sd * Math.PI / 2).setZ(0); stick(cFan, P(620, R + 95, a), n, up, 210, 270, badge, false); stick(cFan, P(655, R + 95, a + sd * 0.28), n.clone().applyAxisAngle(V(0, 0, 1), -sd * 0.28), up.clone().applyAxisAngle(V(0, 0, 1), -sd * 0.28), 390, 66, word, false); }
  { const a = -1.86, n = P(0, 1, a).setZ(0); stick(cFan, P(1300, rFan + 24, a), n, P(0, 1, a + Math.PI / 2).setZ(0), 260, 130, plateM, false); }

  // ---------- stand ----------
  root.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(unit), size = bbox.getSize(new THREE.Vector3()), centre = bbox.getCenter(new THREE.Vector3());
  const points = [-1, 1].flatMap(sd => [P(960, R + 60, sd * 1.95), P(4648, 1000, sd * 1.75)].map(p => p.applyMatrix4(unit.matrixWorld)));
  const stand = buildTestStand({ engine: unit, box: bbox, u: 0.9, points }); root.add(stand.brackets);
  tagExplode(stand.group, 'induction', V(0, -900 * K, 0), { leader: false });
  root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.material instanceof THREE.MeshStandardMaterial && !m.material.transparent) { m.castShadow = true; m.receiveShadow = true; } });

  // ---------- gas: cold bypass and hot core streaks in the ratio of the bypass, core glow and plume (added after measuring) ----------
  const gas = group(), HOT = 24, COLD = Math.round(HOT * j.bpr);
  const streakM = () => { const m = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }); own.push(m); return m; };
  const coldM = streakM(), hotM = streakM(), sg = new THREE.CapsuleGeometry(4.5, 150, 2, 6).rotateX(Math.PI / 2);
  const cold = new THREE.InstancedMesh(sg, coldM, COLD), hotS = new THREE.InstancedMesh(sg.clone(), hotM, HOT); for (const m of [cold, hotS]) { m.frustumCulled = false; gas.add(m); }
  const tmpC = new THREE.Color(), M = new THREE.Matrix4(), one = V(1, 1, 1), size3 = V(1, 1, 1), pos = V(0, 0, 0), qt = new THREE.Quaternion();
  for (let i = 0; i < COLD; i++) cold.setColorAt(i, tmpC.setRGB(0.16, 0.7 + 0.35 * rnd(i), 1.25)); for (let i = 0; i < HOT; i++) hotS.setColorAt(i, tmpC.setRGB(1, 1, 1));
  const FAR = 7600;
  const sheet = (hub: Line, tip: Line, x0: number, x1: number, n: number, mix: number) => { const pts: Line = Array.from({ length: n + 1 }, (_, i) => { const x = x0 + ((x1 - x0) * i) / n; return [x, along(hub, x) + (along(tip, x) - along(hub, x)) * mix]; }); const g = rev(pts, 48), p = g.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) heatAt(MID - p.getZ(i), tmpC).toArray(c, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  const glowM = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }), plumeM = glowM.clone(); own.push(glowM, plumeM);
  for (const m of [0.35, 0.7]) gas.add(new THREE.Mesh(sheet(HUB, TIP, 1020, 5380, 60, m), glowM));
  const OUT: Line = [[5380, 700], [5812, 640], [FAR, 860]], plume = group(gas); for (const r of [1, 0.72, 0.45]) plume.add(new THREE.Mesh(sheet([[5380, 0], [FAR, 0]], OUT, 5392, FAR, 24, r), plumeM));
  tagClip(gas, 'casting');

  let gasOn = true, flowC = 0, flowH = 0, flick = 0, apart = false;
  const update = (s: SimState, dt: number) => {
    const q = s.jet!, d = s.paused ? 0 : dt * s.timeScale;
    for (const g of n1) g.rotation.z = -q.a1 * DEG; for (const g of n2) g.rotation.z = -q.a2 * DEG; for (const g of n3) g.rotation.z = q.a3 * DEG;
    spinR.rotation.y = q.a3 * DEG * 1.25; spinA.rotation.y = q.a3 * DEG * 1.25;
    for (const g of gears) g.o.rotation.z = g.phase + g.dir * q.a3 * DEG;
    starter.update(s, dt); flick += d;
    // flame: fades in at light-off, brightens and stretches with fuel flow
    const burn = q.lit * (0.45 + 0.55 * Math.min(1, q.ff / j.fuelKgS)); flames.visible = gasOn && q.lit > 0.02;
    if (flames.visible) {
      flameM.opacity = 0.75 * burn; fTex.offset.x = flick * 0.9; fTex.offset.y = Math.sin(flick * 5) * 0.12; coreM.opacity = 0.75 * burn;
      for (let i = 0; i < j.nozzles; i++) { const a = ((i + 0.5) / j.nozzles) * Math.PI * 2, w = 0.8 + 0.25 * Math.sin(flick * 31 + i * 2.4) + 0.12 * Math.sin(flick * 53 + i); tongues.setMatrixAt(i, M.compose(pos.set(448 * Math.sin(a), 448 * Math.cos(a), Z(3092)), qt.identity(), size3.set(1, 1, w * (0.6 + 1.1 * burn)))); }
      tongues.instanceMatrix.needsUpdate = true;
    }
    sparks.visible = q.ign && !s.paused && (flick * 3) % 1 < 0.22;
    // streaks: both flows run with their shafts; the core stream picks up its colour from where it is
    const f = q.n1 / 100, show = gasOn && !apart && q.n1 > 1.5; gas.visible = gasOn && !apart;
    flowC += d * (0.02 + 0.55 * f); flowH += d * (0.03 + 0.7 * f);
    coldM.opacity = Math.min(0.5, 0.1 + 0.5 * f); hotM.opacity = 0.75 * q.lit; cold.visible = show; hotS.visible = show && q.lit > 0.02;
    if (show) {
      for (let i = 0; i < COLD; i++) {
        const u = (flowC + i / COLD * 7.31) % 1, x = -500 + (FAR + 500) * u, v = 0.1 + 0.85 * ((i * 0.618) % 1), a = i * 2.39996 - 0.25 * THREE.MathUtils.smoothstep(x, 500, 900) * (1 - THREE.MathUtils.smoothstep(x, 1350, 1560));
        const lo = x < 1000 ? 420 + (780 - 420) * Math.max(0, x) / 1000 : x < 3000 ? 790 : 790 + 330 * THREE.MathUtils.smoothstep(x, 3300, 4700), hi = x < 1800 ? 1470 : 1470 - 150 * Math.min(1, (x - 1800) / 2200), r = lo + (hi - lo) * v;
        cold.setMatrixAt(i, M.compose(pos.set(r * Math.sin(a), r * Math.cos(a), Z(x)), qt.identity(), size3.set(1, 1, (0.5 + 1.1 * f) * Math.min(1, (1 - u) * 6, u * 10 + 0.1))));
      }
      cold.instanceMatrix.needsUpdate = true;
      if (hotS.visible) {
        for (let i = 0; i < HOT; i++) {
          const u = (flowH + i / HOT * 5.27) % 1, x = 1020 + (FAR - 1020) * u, a = i * 2.39996 + 2.2 * u, v = 0.2 + 0.6 * ((i * 0.618) % 1), r = x < 5380 ? along(HUB, x) + (along(TIP, x) - along(HUB, x)) * v : (380 + 320 * v) * (1 - 0.1 * (x - 5380) / 2200);
          hotS.setMatrixAt(i, M.compose(pos.set(r * Math.sin(a), r * Math.cos(a), Z(x)), qt.identity(), one)); hotS.setColorAt(i, heatAt(x, tmpC));
        }
        hotS.instanceMatrix.needsUpdate = true; hotS.instanceColor!.needsUpdate = true;
      }
    }
    glowM.opacity = q.lit * (0.05 + 0.13 * burn); plumeM.opacity = q.lit * (0.08 + 0.3 * s.air); plume.scale.set(1 + 0.012 * Math.sin(flick * 40), 1 + 0.012 * Math.cos(flick * 47), 1);
  };
  const inspect = (_s: SimState, o: InspectOptions) => { apart = o.explode > 0; };
  const setView = (v: ViewOptions) => {
    for (const g of [cFan, cIP, cHP, cIPT, cLP, cTail]) g.visible = v.mode !== 'open';
    for (const m of own) if (m instanceof THREE.MeshStandardMaterial) m.wireframe = v.mode === 'wire';
    for (const { m, base } of faded) { m.opacity = v.mode === 'solid' ? 1 : v.mode === 'wire' ? 0.05 : castOpacity(base, v.block); m.visible = m.opacity > 0.002; m.depthWrite = m.opacity > 0.97; m.needsUpdate = true; }
    gasOn = v.gas; for (const g of softs) g.visible = v.wiring; stand.setVisible(v.stand);
    for (const [r, g, soft] of jobs) if (!soft && r !== er) g.visible = v.piping;
  };
  return {
    root, stand, pickables: [], size, centre,
    cylinderWorld: (_i, out) => out.copy(P(3150, 300, 1)).applyMatrix4(unit.matrixWorld),
    camView: () => ({ target: P(1430, rG * 0.96, gearA(1.7)).applyMatrix4(unit.matrixWorld), pos: V(2650, -1550, Z(3100)).applyMatrix4(unit.matrixWorld) }),
    update, inspect, setView, setActive: () => {},
    thermal: { hot: [hpHot, ipHot, lpHot, liner, linerOut, nozzle], charge: [], tips: [] },
    dispose: () => { freeTree(root); stand.dispose(); for (const m of own) m.dispose(); for (const t of texs) t.dispose(); },
  };
}
