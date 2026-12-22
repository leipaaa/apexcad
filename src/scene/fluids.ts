import * as THREE from 'three';

/**
 * Oil and coolant shown as particle streams along the engine's real circuits. A pumped stream's speed follows
 * engine rpm (both pumps are crank-driven, so flow stops with the engine); a gravity stream (oil draining back to
 * the sump, squirter oil dripping off the piston) keeps falling for a while after shutdown, like the real thing.
 */
export interface FluidPath {
  pts: THREE.Vector3[]; fluid: 'oil' | 'coolant'; gravity?: boolean;
  /** Moving part whose frame the points are in; used by flowOverlay.ts, ignored here. */
  parent?: THREE.Object3D;
  /** A straight run from pts[0] to where that point sits on `by`, a part at its parent's origin until the exploded view moves it. */
  link?: { by: THREE.Object3D; back: boolean; len: number };
}

export const FLUID_COLORS = { oil: '#D9962B', coolant: '#F472B6' } as const;

const SAMPLES = 48;

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d')!, grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.55, 'rgba(255,255,255,0.85)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

/**
 * `unit` = the engine's characteristic size (bore, mm) for particle size, jitter and flow speed. `worldScale` = the
 * parent group's scale: point size is in world units and ignores object scale.
 */
export function buildFluids(paths: FluidPath[], unit: number, idle: number, redline: number, worldScale: number) {
  const group = new THREE.Group();
  const tex = dotTexture();
  const disposables: { dispose(): void }[] = [tex];
  const streams: { update(rpm: number, dt: number): void }[] = [];
  for (const fluid of ['oil', 'coolant'] as const) {
    const ps = paths.filter(p => p.fluid === fluid && p.pts.length >= 2);
    if (!ps.length) continue;
    const tables = ps.map(p => {
      if (p.link) { const tab = new Float32Array(SAMPLES * 3); for (let i = 0; i < SAMPLES; i++) p.pts[0].toArray(tab, i * 3); return { tab, len: p.link.len, gravity: false, link: p.link }; }
      const curve = new THREE.CatmullRomCurve3(p.pts, false, 'centripetal');
      const pts = curve.getSpacedPoints(SAMPLES - 1), tab = new Float32Array(SAMPLES * 3);
      pts.forEach((v, i) => v.toArray(tab, i * 3));
      return { tab, len: curve.getLength(), gravity: !!p.gravity, link: undefined };
    });
    const total = tables.reduce((a, t) => a + t.len, 0);
    // particle density per unit length, so long galleries and short feeds look equally full
    const n = Math.min(2200, Math.max(200, Math.round((total / unit) * 11)));
    const pathOf = new Uint16Array(n), u = new Float32Array(n), jit = new Float32Array(n * 3), pos = new Float32Array(n * 3);
    let k = 0;
    tables.forEach((t, pi) => {
      const m = pi === tables.length - 1 ? n - k : Math.round((n * t.len) / total);
      for (let j = 0; j < m && k < n; j++, k++) { pathOf[k] = pi; u[k] = Math.random(); }
    });
    for (let i = 0; i < n * 3; i++) jit[i] = (Math.random() - 0.5) * unit * (fluid === 'coolant' ? 0.16 : 0.08);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({
      color: FLUID_COLORS[fluid], size: unit * worldScale * (fluid === 'oil' ? 0.19 : 0.22), map: tex, transparent: true,
      opacity: 0.9, depthWrite: false, sizeAttenuation: true, alphaTest: 0.05,
    });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 3; pts.name = fluid;
    group.add(pts); disposables.push(geo, mat);
    let drain = 1;                                     // gravity streams fade out over ~20 s after shutdown
    const place = () => {
      for (let i = 0; i < n; i++) {
        const t = tables[pathOf[i]], f = u[i] * (SAMPLES - 1), a = Math.min(SAMPLES - 2, Math.floor(f)), w = f - a;
        for (let c = 0; c < 3; c++) pos[i * 3 + c] = t.tab[a * 3 + c] * (1 - w) + t.tab[(a + 1) * 3 + c] * w + jit[i * 3 + c];
        if (t.link) { const s = t.link.back ? 1 - u[i] : u[i], o = t.link.by.position; pos[i * 3] += o.x * s; pos[i * 3 + 1] += o.y * s; pos[i * 3 + 2] += o.z * s; }
      }
      geo.attributes.position.needsUpdate = true;
    };
    place(); geo.computeBoundingSphere();
    streams.push({
      update(rpm, dt) {
        const pumped = rpm > 30 ? unit * (1.2 + 7 * (rpm / redline)) : 0;        // mm/s along the circuit
        drain = rpm > idle * 0.5 ? 1 : Math.max(0, drain - dt / 20);
        if (pumped === 0 && drain === 0) return;
        for (let i = 0; i < n; i++) {
          const t = tables[pathOf[i]];
          const v = t.gravity ? unit * 2.2 * drain : pumped;
          u[i] += (v * dt) / t.len;
          u[i] -= Math.floor(u[i]);                    // stays in 0..1 whatever the step: the first frame's dt can be slightly negative
        }
        place();
      },
    });
  }
  return {
    group,
    update: (rpm: number, dt: number) => { for (const s of streams) s.update(rpm, dt); },
    dispose: () => { for (const d of disposables) d.dispose(); },
  };
}
