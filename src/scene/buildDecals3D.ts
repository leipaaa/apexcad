import * as THREE from 'three';
import { DEG } from '../sim/kinematics';
import type { Sites } from './buildPiping3D';
import type { Dims, ExtMat } from './castings';

type V3 = THREE.Vector3;
/** Paint for one pass: the colour on the colour canvas, `h` (0 = plate, 1 = top of the lettering) on the relief canvas. */
type Ink = (color: string, h?: number) => string;
interface Mark {
  /** 'lid' = the plate over the coils, 'hump' = the cam cover itself, 'timing' = the front cover, 'timer' = the round cover on a big twin. */
  on: 'lid' | 'hump' | 'plenum' | 'timing' | 'timer';
  /** Which banks or plenums (all when left out), and the cam side on a hump. */
  sd?: number; cam?: 'in' | 'ex';
  /** Position along the crank as a fraction of the part, and size, in bores. */
  z?: number; w: number; h: number;
  /** Which side the top of the lettering points to. */
  top?: 'in' | 'ex';
  metal?: boolean;                                    // raised parts are bare or chromed metal
  draw(g: CanvasRenderingContext2D, ink: Ink, W: number, H: number): void;
}

export const SANS = '"Helvetica Neue", Arial, sans-serif', SCRIPT = '"Snell Roundhand", "Brush Script MT", "Segoe Script", cursive';
/** Text fitted into a box: centred, squeezed or widened to `w`. */
export const text = (g: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, h: number, font: string, fill: string) => {
  g.save(); g.font = font.replace('$', `${h}px`); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = fill;
  g.translate(x, y); g.scale(w / Math.max(1, g.measureText(s).width), 1); g.fillText(s, 0, 0); g.restore();
};
export const plate = (g: CanvasRenderingContext2D, W: number, H: number, fill: string, edge?: string, r = 0.18) => {
  const m = H * 0.05; g.beginPath(); g.roundRect(m, m, W - 2 * m, H - 2 * m, H * r); g.fillStyle = fill; g.fill();
  if (edge) { g.lineWidth = H * 0.05; g.strokeStyle = edge; g.stroke(); }
};
const bars = (g: CanvasRenderingContext2D, W: number, ys: number[], h: number, fill: string) => { g.fillStyle = fill; for (const y of ys) g.fillRect(W * 0.03, y, W * 0.94, h); };
/** BMW M: three slanted stripes and the letter. */
const bmwM = (g: CanvasRenderingContext2D, ink: Ink, x: number, y: number, h: number, chrome: string) => {
  ['#5aa7e0', '#1d3a8a', '#d5202b'].forEach((c, i) => { const q = x + i * h * 0.26; g.fillStyle = ink(c, 0.7); g.beginPath(); g.moveTo(q + h * 0.24, y - h / 2); g.lineTo(q + h * 0.48, y - h / 2); g.lineTo(q + h * 0.24, y + h / 2); g.lineTo(q, y + h / 2); g.fill(); });
  text(g, 'M', x + h * 1.42, y + h * 0.04, h * 1.15, h * 1.34, `italic 900 $ ${SANS}`, ink(chrome, 1));
};
const SILVER = '#d6d9dc', RED = '#cf1f27';

/** The lettering seen on photos of these engines, and only that: sources in docs/ENGINE_VERIFICATION.md. Engines without an entry showed none, or carry it on a part that is not modelled. */
const MARKS: Record<string, Mark[]> = {
  gcv160: [{ on: 'hump', w: 0.86, h: 0.24, draw: (g, k, W, H) => text(g, 'HONDA', W / 2, H * 0.54, W * 0.94, H * 0.95, `900 $ ${SANS}`, k('#c9cac6', 1)) }],
  m8114: [{ on: 'timer', w: 0.62, h: 0.62, metal: true, draw: (g, k, W, H) => {
    g.fillStyle = k(SILVER, 1); g.beginPath(); g.moveTo(W * 0.2, H * 0.14); g.quadraticCurveTo(W * 0.36, H * 0.2, W * 0.5, H * 0.08); g.quadraticCurveTo(W * 0.64, H * 0.2, W * 0.8, H * 0.14); g.quadraticCurveTo(W * 0.88, H * 0.7, W * 0.5, H * 0.94); g.quadraticCurveTo(W * 0.12, H * 0.7, W * 0.2, H * 0.14); g.fill();
    g.fillStyle = k('#111214', 0.3); g.beginPath(); g.moveTo(W * 0.26, H * 0.22); g.quadraticCurveTo(W * 0.38, H * 0.25, W * 0.5, H * 0.16); g.quadraticCurveTo(W * 0.62, H * 0.25, W * 0.74, H * 0.22); g.quadraticCurveTo(W * 0.8, H * 0.66, W * 0.5, H * 0.86); g.quadraticCurveTo(W * 0.2, H * 0.66, W * 0.26, H * 0.22); g.fill();
    text(g, 'MOTOR', W / 2, H * 0.32, W * 0.34, H * 0.12, `800 $ ${SANS}`, k(SILVER, 1)); text(g, 'CYCLES', W / 2, H * 0.7, W * 0.32, H * 0.12, `800 $ ${SANS}`, k(SILVER, 1));
    g.fillStyle = k(SILVER, 1); g.fillRect(W * 0.03, H * 0.4, W * 0.94, H * 0.2); g.fillStyle = k('#111214', 0.4); g.fillRect(W * 0.05, H * 0.42, W * 0.9, H * 0.16); text(g, 'HARLEY-DAVIDSON', W / 2, H * 0.505, W * 0.86, H * 0.13, `800 $ ${SANS}`, k(SILVER, 1));
  } }],
  g16e: [{ on: 'hump', cam: 'in', w: 0.72, h: 0.46, top: 'ex', metal: true, draw: (g, k, W, H) => {
    text(g, 'turbo', W / 2, H * 0.2, W * 0.6, H * 0.36, `italic 800 $ ${SANS}`, k('#b9bcbf', 1)); g.fillStyle = k('#f1f1f1', 0.6); g.fillRect(W * 0.26, H * 0.44, W * 0.48, H * 0.5); g.fillStyle = k(RED, 0.6); g.fillRect(W * 0.28, H * 0.47, W * 0.24, H * 0.44); g.fillStyle = k('#111214', 0.6); g.fillRect(W * 0.52, H * 0.47, W * 0.2, H * 0.44);
    text(g, 'G', W * 0.4, H * 0.71, W * 0.17, H * 0.46, `900 $ ${SANS}`, k('#ffffff', 1)); text(g, 'R', W * 0.62, H * 0.71, W * 0.17, H * 0.46, `900 $ ${SANS}`, k('#ffffff', 1));
  } }],
  k20c1: [{ on: 'lid', w: 2.5, h: 0.4, top: 'in', metal: true, draw: (g, k, W, H) => { plate(g, W, H, k('#1a1b1d', 0.2), k('#2c2e31', 0.5), 0.08); text(g, 'HONDA', W / 2, H * 0.53, W * 0.5, H * 0.62, `900 $ "Rockwell", "Roboto Slab", Georgia, serif`, k(SILVER, 1)); } }],
  '3sge': [{ on: 'hump', cam: 'in', w: 3.1, h: 0.4, top: 'ex', draw: (g, k, W, H) => { for (const y of [0.1, 0.24, 0.38]) bars(g, W, [H * y], H * 0.05, k(SILVER, 0.6)); text(g, 'Beams', W * 0.24, H * 0.7, W * 0.3, H * 0.62, `italic 700 $ ${SCRIPT}`, k(RED, 0.8)); text(g, 'DUAL VVT-i', W * 0.72, H * 0.72, W * 0.26, H * 0.24, `700 $ ${SANS}`, k(RED, 0.8)); } }],
  ea855: [{ on: 'plenum', w: 4.2, h: 0.36, top: 'ex', metal: true, draw: (g, k, W, H) => {
    plate(g, W, H, k('#151617', 0.2), k(SILVER, 1), 0.42); g.lineWidth = H * 0.05; g.strokeStyle = k(SILVER, 1); for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(H * (0.75 + i * 0.29), H / 2, H * 0.19, 0, 7); g.stroke(); } text(g, 'TFSI', W - H * 1.1, H * 0.53, H * 1.05, H * 0.36, `700 $ ${SANS}`, k(SILVER, 1));
  } }],
  '2jz': [{ on: 'lid', w: 2.7, h: 0.3, top: 'in', draw: (g, k, W, H) => text(g, 'TOYOTA', W / 2, H * 0.54, W * 0.92, H * 0.8, `800 $ ${SANS}`, k('#8fb0bf', 1)) }],
  rb26: [{ on: 'lid', w: 3, h: 0.3, top: 'in', metal: true, draw: (g, k, W, H) => { plate(g, W, H, k('#c9ccce', 0.5), k('#e6e8ea', 1), 0.06); text(g, 'NISSAN', W * 0.23, H * 0.54, W * 0.34, H * 0.56, `900 $ ${SANS}`, k('#15161a', 0.2)); text(g, 'TWIN CAM 24VALVE', W * 0.7, H * 0.54, W * 0.5, H * 0.42, `700 $ ${SANS}`, k(RED, 0.2)); } },
    { on: 'timing', w: 0.72, h: 0.2, draw: (g, k, W, H) => text(g, 'RB26', W / 2, H * 0.54, W * 0.94, H * 0.95, `900 $ ${SANS}`, k('#8d9196', 1)) }],
  cummins67: [{ on: 'hump', w: 1.1, h: 0.72, top: 'in', metal: true, draw: (g, k, W, H) => {
    g.lineWidth = H * 0.2; g.strokeStyle = k(SILVER, 1); g.beginPath(); g.arc(W / 2, H / 2, H * 0.36, -0.75, 0.75, true); g.stroke(); g.fillStyle = k('#16181b', 0.2); g.fillRect(W * 0.2, H * 0.41, W * 0.6, H * 0.18); text(g, 'Cummins', W / 2, H * 0.51, W * 0.52, H * 0.2, `italic 800 $ ${SANS}`, k(SILVER, 1));
  } }],
  ls3: [{ on: 'hump', w: 2.8, h: 0.3, draw: (g, k, W, H) => { text(g, 'CORVETTE', W * 0.4, H * 0.54, W * 0.7, H * 0.72, `italic 800 $ ${SANS}`, k(RED, 1)); text(g, 'LS3', W * 0.9, H * 0.6, W * 0.14, H * 0.48, `italic 800 $ ${SANS}`, k(RED, 1)); } }],
  hellcat: [{ on: 'hump', w: 3.3, h: 0.27, draw: (g, k, W, H) => text(g, 'SUPERCHARGED HEMI', W / 2, H * 0.54, W * 0.96, H * 0.74, `800 $ ${SANS}`, k(SILVER, 1)) }],
  voodoo: [{ on: 'hump', cam: 'ex', w: 3.3, h: 0.26, draw: (g, k, W, H) => text(g, 'POWERED BY FORD', W / 2, H * 0.54, W * 0.96, H * 0.76, `700 $ ${SANS}`, k('#3c3f43', 1)) }],
  f136: [{ on: 'plenum', w: 3, h: 0.44, metal: true, draw: (g, k, W, H) => { bars(g, W, [H * 0.04, H * 0.88], H * 0.08, k(SILVER, 0.8)); text(g, 'Ferrari', W / 2, H * 0.52, W * 0.62, H * 0.62, `italic 700 $ Georgia, serif`, k(SILVER, 1)); } }],
  f140ga: [{ on: 'plenum', w: 3.2, h: 0.22, metal: true, draw: (g, k, W, H) => text(g, 'Ferrari', W / 2, H * 0.52, W * 0.42, H * 0.98, `italic 700 $ Georgia, serif`, k(SILVER, 1)) }],
  huracan: [{ on: 'plenum', w: 3.4, h: 0.44, metal: true, draw: (g, k, W, H) => { bars(g, W, [H * 0.04, H * 0.88], H * 0.06, k(SILVER, 0.7)); text(g, 'Lamborghini', W / 2, H * 0.5, W * 0.66, H * 0.7, `italic 700 $ ${SCRIPT}`, k(SILVER, 1)); } }],
  w16: [...([[-1, 'W16'], [1, '1500']] as const).map(([sd, s]): Mark => ({ on: 'plenum', sd, w: 0.66, h: 0.6, metal: true, draw: (g, k, W, H) => {
    // trapezoid plaque on the sloped nose of each cooler lid, as on the engine shown in Berlin
    g.fillStyle = k('#3d4147', 0.15); g.beginPath(); g.moveTo(W * 0.02, H * 0.97); g.lineTo(W * 0.98, H * 0.97); g.lineTo(W * 0.88, H * 0.03); g.lineTo(W * 0.12, H * 0.03); g.closePath(); g.fill(); g.lineWidth = H * 0.035; g.strokeStyle = k(SILVER, 0.7); g.stroke();
    text(g, s, W / 2, H * 0.3, W * 0.5, H * 0.3, `600 $ ${SANS}`, k('#f4f6f8', 1)); g.save(); g.translate(W * 0.42, H * 0.69); g.scale(-1, 1); text(g, 'E', 0, 0, W * 0.15, H * 0.4, `700 $ ${SANS}`, k('#f4f6f8', 1)); g.restore(); text(g, 'B', W * 0.57, H * 0.69, W * 0.15, H * 0.4, `700 $ ${SANS}`, k('#f4f6f8', 1));
  } })), { on: 'plenum', sd: 0, w: 2.2, h: 0.17, metal: true, draw: (g, k, W, H) => text(g, 'BUGATTI', W / 2, H * 0.54, W * 0.92, H * 0.85, `800 $ ${SANS}`, k('#2a2c2e', 1)) }],
  s58: [{ on: 'hump', cam: 'ex', w: 2.6, h: 0.32, top: 'in', metal: true, draw: (g, k, W, H) => { bmwM(g, k, W * 0.02, H / 2, H * 0.66, SILVER); text(g, 'BMW M Power', W * 0.62, H * 0.54, W * 0.6, H * 0.6, `800 $ ${SANS}`, k(SILVER, 1)); } }],
  s85: [{ on: 'plenum', sd: -1, z: -0.3, w: 0.85, h: 0.34, metal: true, draw: (g, k, W, H) => bmwM(g, k, W * 0.08, H / 2, H * 0.78, SILVER) }, { on: 'plenum', sd: 1, z: -0.3, w: 0.8, h: 0.34, metal: true, draw: (g, k, W, H) => text(g, 'V10', W / 2, H * 0.54, W * 0.86, H * 0.95, `italic 900 $ ${SANS}`, k(SILVER, 1)) }],
  dfv: ([-0.24, 0.24] as const).map((z): Mark => ({ on: 'hump', cam: 'ex', z, w: 1.6, h: 0.36, metal: true, draw: (g, k, W, H) => text(g, 'FORD', W / 2, H * 0.54, W * 0.94, H * 0.9, `800 $ ${SANS}`, k(SILVER, 1)) })),
};

/** One face of lettering: colour, relief and gloss drawn offscreen, so it catches the light like a cast or stuck-on badge. */
export function face(m: Pick<Mark, 'w' | 'h' | 'metal' | 'draw'>, ext: ExtMat, texs: THREE.Texture[]) {
  const W = 1024, H = Math.max(64, Math.round((W * m.h) / m.w / 4) * 4), canvas = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const col = canvas(), rel = canvas(), a = col.getContext('2d')!, b = rel.getContext('2d', { willReadFrequently: true })!;
  const grey = (h: number) => { const v = Math.round(255 * h); return `rgb(${v},${v},${v})`; };
  m.draw(a, c => c, W, H); b.fillStyle = '#000'; b.fillRect(0, 0, W, H); m.draw(b, (_c, h = 0.5) => grey(h), W, H);
  // glTF packing: green = roughness, blue = metalness
  const px = b.getImageData(0, 0, W, H), gloss = canvas(), g = gloss.getContext('2d')!, q = g.createImageData(W, H);
  for (let i = 0; i < px.data.length; i += 4) { const v = px.data[i] / 255; q.data[i + 1] = 255 * (0.75 - 0.5 * v); q.data[i + 2] = m.metal ? 255 * Math.max(0, v - 0.35) * 1.5 : 40; q.data[i + 3] = 255; }
  g.putImageData(q, 0, 0);
  const tex = (c: HTMLCanvasElement, srgb = false) => { const t = new THREE.CanvasTexture(c); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; texs.push(t); return t; };
  const mat = ext('#ffffff', 0.5, 1, 1), pack = tex(gloss);
  mat.map = tex(col, true); mat.bumpMap = tex(rel); mat.bumpScale = 3; mat.roughnessMap = mat.metalnessMap = pack;
  mat.alphaTest = 0.02; mat.polygonOffset = true; mat.polygonOffsetFactor = -2; mat.polygonOffsetUnits = -2;
  return mat;
}

/** One badge on a flat spot. `n` = out of the surface, `up` = top of the letters. Piston engines are mirrored in z, so the reading direction is n × up there and up × n in a frame that is not. */
export function stick(parent: THREE.Object3D, c: V3, n: V3, up: V3, w: number, h: number, mat: THREE.Material, mirrored = true) {
  const R = n.clone().cross(up).normalize().multiplyScalar((mirrored ? w : -w) / 2), U = up.clone().normalize().multiplyScalar(h / 2), o = c.clone().addScaledVector(n, 0.012 * h), p: number[] = [], g = new THREE.BufferGeometry();
  for (const [x, y] of [[-1, -1], [-1, 1], [1, 1], [1, -1]]) o.clone().addScaledVector(R, x).addScaledVector(U, y).toArray(p, p.length);
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 2, 3].flatMap(() => n.toArray()), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 1, 1, 0], 2)); g.setIndex(mirrored ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
  const mesh = new THREE.Mesh(g, mat); mesh.name = 'decal'; mesh.renderOrder = 1; parent.add(mesh); return mesh;
}

/** Hang every confirmed badge on the part that wears it, so it moves, fades and explodes with it. Returns their textures. */
export function buildDecals(d: Dims, ext: ExtMat, sites: Sites, at: { covers: THREE.Group[]; timing: THREE.Object3D[]; timer?: THREE.Object3D; block: THREE.Object3D }): THREE.Texture[] {
  const { e, B, deck, headH, headX, coverH, camX, sideGroups } = d, texs: THREE.Texture[] = [], Y = new THREE.Vector3(0, 1, 0), V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const put = (parent: THREE.Object3D, c: V3, n: V3, up: V3, m: Mark, mat: THREE.Material) => stick(parent, c, n, up, m.w * B, m.h * B, mat);
  for (const m of MARKS[e.id] ?? []) {
    const mat = face(m, ext, texs);
    if (m.on === 'plenum') for (const p of sites.plenums) { if (m.sd !== undefined && m.sd !== p.sd) continue; put(p.group, p.c.clone().add(V(0, 0, (m.z ?? 0) * p.len)), p.n, p.up.clone().multiplyScalar(m.top === 'ex' ? -1 : 1), m, mat); }
    else if (m.on === 'timer') { if (at.timer) put(at.block, at.timer.position.clone().add(V(0, 0, -0.07 * B)), V(0, 0, -1), Y, m, mat); }
    else sideGroups.forEach((g, i) => {
      const es = g.sd, dohc = e.valvetrain === 'DOHC', base = deck + headH - 0.02 * B, zc = (g.z0 + g.z1) / 2;
      if (m.on === 'timing') { const o = at.timing[i], b = g.bBar * DEG, h = deck + 0.62 * headH; if (o) put(o, V(h * Math.sin(b), h * Math.cos(b), -0.09 * B), V(0, 0, -1), V(Math.sin(b), Math.cos(b), 0), m, mat); return; }
      const up = V(m.top === 'ex' ? es : -es, 0, 0), side = m.cam === 'in' ? -es : es;
      const x = m.on === 'lid' ? 0 : dohc ? side * (camX + (g.w - headX) / 2) : d.e.look.coils === 'side' ? -es * 0.16 * g.w : 0;
      put(at.covers[i], V(x, m.on === 'lid' ? base + coverH + 0.16 * B : base + (dohc ? coverH : 0.3 * B), zc + (m.z ?? 0) * (g.z1 - g.z0 + d.headW)), Y, up, m, mat);
    });
  }
  return texs;
}
