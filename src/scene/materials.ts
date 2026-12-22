import * as THREE from 'three';
import { PHASE_COLORS, type Stroke } from '../sim/kinematics';

/** The stroke colours parsed once: setting a colour from a string allocates, and these are used every frame. */
export const STROKE_COLOR = Object.fromEntries(Object.entries(PHASE_COLORS).map(([k, c]) => [k, new THREE.Color(c)])) as Record<Stroke, THREE.Color>;

/** Dark-CAD material set. One instance per engine build so view modes can toggle opacity/wireframe in place. */
export function createMaterials() {
  const m = {
    steel: new THREE.MeshStandardMaterial({ color: 0xc8c8c8, metalness: 0.85, roughness: 0.25 }),
    rod: new THREE.MeshStandardMaterial({ color: 0xa6a6a6, metalness: 0.85, roughness: 0.3 }),
    piston: new THREE.MeshStandardMaterial({ color: 0xbdbdbd, metalness: 0.7, roughness: 0.42 }),
    ring: new THREE.MeshStandardMaterial({ color: 0xf1f5f9, metalness: 0.95, roughness: 0.15 }),
    groove: new THREE.MeshStandardMaterial({ color: 0x2e2e2e, metalness: 0.4, roughness: 0.6 }),
    intakeValve: new THREE.MeshStandardMaterial({ color: 0xdadada, metalness: 0.9, roughness: 0.2 }),
    exhaustValve: new THREE.MeshStandardMaterial({ color: 0xb07a45, metalness: 0.85, roughness: 0.3, emissive: 0x3a1606 }),
    spring: new THREE.MeshStandardMaterial({ color: 0x8e8e8e, metalness: 0.75, roughness: 0.3 }),
    cam: new THREE.MeshStandardMaterial({ color: 0x9b9b9b, metalness: 0.9, roughness: 0.2 }),
    rocker: new THREE.MeshStandardMaterial({ color: 0x737373, metalness: 0.8, roughness: 0.35 }),
    vtecPin: new THREE.MeshStandardMaterial({ color: 0xe5322d, metalness: 0.6, roughness: 0.3, emissive: 0xe5322d, emissiveIntensity: 0.15 }),
    hubIn: new THREE.MeshStandardMaterial({ color: 0x34d399, metalness: 0.6, roughness: 0.35 }),
    hubEx: new THREE.MeshStandardMaterial({ color: 0xff6b1a, metalness: 0.6, roughness: 0.35 }),
    guide: new THREE.MeshStandardMaterial({ color: 0x3a3328, metalness: 0.1, roughness: 0.6 }),
    shell: new THREE.MeshStandardMaterial({ color: 0x262626, metalness: 0.3, roughness: 0.7, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide }),
    head: new THREE.MeshStandardMaterial({ color: 0x2b2b2b, metalness: 0.3, roughness: 0.7, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
    edge: new THREE.LineBasicMaterial({ color: 0x64707e, transparent: true, opacity: 0.5 }),
    edgeActive: new THREE.LineBasicMaterial({ color: 0xe5322d }),
    turbo: new THREE.MeshStandardMaterial({ color: 0x9b6b3c, metalness: 0.8, roughness: 0.4 }),
    compressor: new THREE.MeshStandardMaterial({ color: 0xd8d8d8, metalness: 0.9, roughness: 0.2 }),
    pipeHot: new THREE.MeshStandardMaterial({ color: 0x7c4a2a, metalness: 0.7, roughness: 0.4, emissive: 0x1a0700 }),
    pipeCold: new THREE.MeshStandardMaterial({ color: 0x737373, metalness: 0.55, roughness: 0.45 }),
    pipeCharge: new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.9, roughness: 0.22 }),
    filter: new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.1, roughness: 0.9 }),
    mark: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    spark: new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 6, 12), toneMapped: false }),   // plasma: far above white, so it blooms
  };
  return m;
}
export type Materials = ReturnType<typeof createMaterials>;

/** Smallest angle between two faces that counts as an edge of a casting, degrees: keeps outlines, drops facets. */
export const CREASE = 28;

/** Chamber gas / port flow materials are per-cylinder because their colour changes with that cylinder's stroke. */
export const gasMaterial = () =>
  new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.4, depthWrite: false });

/**
 * Opacity of a casting that is `base` see-through at the default X-ray setting (14 %), for a slider value of 0..1:
 * 0 hides every casting, 1 makes them all solid.
 */
export const castOpacity = (base: number, v: number) => (v <= 0.14 ? (base * v) / 0.14 : base + ((1 - base) * (v - 0.14)) / 0.86);

export type Surface = 'wrinkle' | 'sand' | 'brushed' | 'carbon' | 'belt' | 'braid' | 'fins';
const surfaces = new Map<Surface, THREE.CanvasTexture>();
/** Procedural surface map drawn once on an offscreen canvas and shared by every build; used as bump and roughness map. */
export function surface(kind: Surface): THREE.CanvasTexture {
  const hit = surfaces.get(kind); if (hit) return hit;
  const n = 256, c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d')!, img = g.createImageData(n, n);
  // tileable value noise with `p` cells across the tile
  const grid = Array.from({ length: 64 * 64 }, () => Math.random());
  const noise = (x: number, y: number, p: number) => {
    const u = (x / n) * p, v = (y / n) * p, i = Math.floor(u), j = Math.floor(v), f = u - i, k = v - j, sm = (t: number) => t * t * (3 - 2 * t);
    const at = (a: number, b: number) => grid[(b % p) * 64 + (a % p)], a = at(i, j) + (at(i + 1, j) - at(i, j)) * sm(f), b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sm(f);
    return a + (b - a) * sm(k);
  };
  const rows = Array.from({ length: n }, () => Math.random());
  const value = (x: number, y: number) => {
    // sharp ridges between smooth cells: how wrinkle paint dries
    if (kind === 'wrinkle') return (1 - Math.abs(2 * (0.6 * noise(x, y, 32) + 0.4 * noise(x, y, 64)) - 1)) ** 2.2;
    if (kind === 'sand') return 0.45 + 0.3 * Math.random() + 0.25 * noise(x, y, 40);
    if (kind === 'brushed') return 0.35 + 0.5 * rows[y] + 0.15 * noise(x, y, 8);
    if (kind === 'belt') return x % 16 < 5 ? 0.25 : 0.75;
    // steel braid: two sets of diagonal strands, over and under
    if (kind === 'braid') { const a = ((x + y) % 32) / 32, b = ((x - y + n) % 32) / 32; return 0.25 + 0.7 * Math.max(Math.sin(Math.PI * a) ** 2 * (Math.floor((x - y + n) / 32) % 2 ? 1 : 0.6), Math.sin(Math.PI * b) ** 2 * (Math.floor((x + y) / 32) % 2 ? 1 : 0.6)); }
    // bar-and-plate cooler: flat bars with a zigzag of thin fins between them
    if (kind === 'fins') { const v = y % 32; if (v < 8) return 0.95; const w = x % 16, t = (v - 8) / 24; return Math.abs(w - 16 * (Math.floor(y / 32) % 2 ? t : 1 - t)) < 2.5 ? 0.85 : 0.18; }
    // 2×2 twill: each tow is a small rounded cylinder, warp and weft lit from different sides
    const q = 16, i = Math.floor(x / q), j = Math.floor(y / q), warp = (i + j) % 4 < 2, t = ((warp ? x : y) % q) / q;
    return (warp ? 0.72 : 0.3) * (0.55 + 0.45 * Math.sin(Math.PI * t));
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const o = (y * n + x) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = 255 * value(x, y); img.data[o + 3] = 255; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  t.repeat.setScalar(kind === 'carbon' ? 2 : kind === 'belt' ? 1 : 3);
  surfaces.set(kind, t);
  return t;
}
/** Give a material one of the surfaces above. */
export function dress(m: THREE.MeshStandardMaterial, kind: Surface, bump: number) {
  m.bumpMap = m.roughnessMap = surface(kind); m.bumpScale = bump;
  if (kind === 'carbon') { m.map = surface(kind); m.color.set('#6a6d70'); }
  if (kind === 'fins') m.map = surface(kind);
  return m;
}
