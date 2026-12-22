import * as THREE from 'three';
import type { InspectOptions } from '../types/inspect.ts';

/** 'casting' is always sectioned, 'never' stays whole (stand, floor); untagged parts are internals, cut only with clipInternals. */
type ClipKind = 'casting' | 'never';
/** Tag a group for the section plane. `extra` = materials its parts can switch to later (e.g. the active cylinder's outline). */
export function tagClip(o: THREE.Object3D, kind: ClipKind, ...extra: THREE.Material[]) { o.userData.clip = { kind, extra }; }
/** The block or housings: position 0 of the plane is the middle of this part, not of the box, which long exhausts pull off centre. */
export function tagClipCore(o: THREE.Object3D) { tagClip(o, 'casting'); o.userData.clipCore = true; }

/** Is this object cut with the castings? The nearest tag above it decides. */
export function isCasting(o: THREE.Object3D | null): boolean { for (; o; o = o.parent) if (o.userData.clip) return o.userData.clip.kind === 'casting'; return false; }

const AXES = ['x', 'y', 'z'] as const;
type Drawn = THREE.Object3D & { material?: THREE.Material };
interface Cut { mat: THREE.Material; casting: boolean; side: THREE.Side; single: boolean }

/**
 * Section plane through the engine, defined in the frame of `host` (the rotating mount group) and moved to world space
 * every frame, because three clips in world space: it stays fixed to the engine while the engine rocks on its mounts.
 * Draw order per frame: set the mount, then update(), then render.
 * `castings` and `internals` = materials drawn outside the engine that are cut along with those (the leader lines).
 * shortcut: cut walls show their inside faces and are not capped, add stencil caps if the castings get true cavities.
 */
export function createClipPlane(host: THREE.Object3D, renderer: Pick<THREE.WebGLRenderer, 'localClippingEnabled'>, castings: THREE.Material[] = [], internals: THREE.Material[] = []) {
  renderer.localClippingEnabled = true;
  const plane = new THREE.Plane(), planes = [plane], local = new THREE.Plane(), nm = new THREE.Matrix3();
  const centre = new THREE.Vector3(), half = new THREE.Vector3(1, 1, 1), mid = new THREE.Vector3(), coreBox = new THREE.Box3();
  let cuts: Cut[] = [], split: { mesh: Drawn; from: THREE.Material; to: THREE.Material }[] = [], twins: { from: THREE.Material; to: THREE.Material }[] = [];
  let level = 0;                                       // 0 off, 1 castings, 2 castings and internals

  // the cut itself: a faint sheet with a crisp glowing rim, drawn in the plane
  const size = new THREE.Vector2(1, 1);
  const glow = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { size: { value: size } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 vUv; uniform vec2 size;
      void main() {
        vec2 q = (0.5 - abs(vUv - 0.5)) * size; float d = min(q.x, q.y), px = max(fwidth(d), 1e-6);
        float line = 1.0 - smoothstep(1.0, 2.2, d / px), halo = 0.45 * exp(-d / 0.05);
        gl_FragColor = vec4(mix(vec3(0.0, 0.85, 1.0), vec3(0.75, 1.0, 1.0), line), max(line, halo + 0.035));
      }`,
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glow);
  sheet.visible = false; sheet.renderOrder = 5; host.add(sheet);

  const apply = (to: number) => {
    for (const c of cuts) {
      const on = to === 2 || (to === 1 && c.casting);
      c.mat.clippingPlanes = on ? planes : null; c.mat.clipShadows = on;
      // both faces, so the cut opens onto the inner walls; one pass, or three re-derives the program twice per frame
      const side = on ? THREE.DoubleSide : c.side;
      if (c.mat.side !== side) { c.mat.side = side; c.mat.forceSinglePass = on || c.single; c.mat.needsUpdate = true; }
    }
    level = to;
  };

  /** Take over a freshly built engine with its assembled bounding box, or null to let go of the current one. */
  const bind = (root: THREE.Object3D | null, boxSize?: THREE.Vector3, boxCentre?: THREE.Vector3) => {
    apply(0);
    for (const s of split) if (s.mesh.material === s.to) s.mesh.material = s.from;
    for (const t of twins) t.to.dispose();
    cuts = []; split = []; twins = []; sheet.visible = false;
    if (!root) return;
    for (const k of AXES) {
      const h = (boxSize?.[k] ?? 0) / 2, c = boxCentre?.[k] ?? 0;
      half[k] = (Number.isFinite(h) ? Math.abs(h) : 0) * 1.002 + 1e-3; centre[k] = Number.isFinite(c) ? c : 0;   // a hair outside, so the end stops never graze a face
    }
    let core: THREE.Object3D | undefined;
    const cutMeshes: Drawn[] = [], cast = new Set<THREE.Material>(castings), inner = new Set<THREE.Material>(internals), never = new Set<THREE.Material>();
    const walk = (o: Drawn, kind?: ClipKind) => {
      const tag = o.userData.clip as { kind: ClipKind; extra: THREE.Material[] } | undefined;
      if (o.userData.clipCore) core = o;
      if (tag) { kind = tag.kind; if (kind === 'casting') for (const m of tag.extra) cast.add(m); }
      if (o.material) { (kind === 'casting' ? cast : kind === 'never' ? never : inner).add(o.material); if (kind === 'casting') cutMeshes.push(o); }
      for (const c of o.children) walk(c, kind);
    };
    walk(root);
    mid.copy(centre);
    if (core) {
      host.updateWorldMatrix(true, true);
      if (!coreBox.setFromObject(core).isEmpty()) host.worldToLocal(coreBox.getCenter(mid));
      for (const k of AXES) mid[k] = Number.isFinite(mid[k]) ? THREE.MathUtils.clamp(mid[k], centre[k] - half[k], centre[k] + half[k]) : centre[k];
    }
    // castings that share a material with something left whole get a twin of it, kept in step by update()
    for (const mesh of cutMeshes) {
      const from = mesh.material!;
      if (!inner.has(from) && !never.has(from)) continue;
      let to = twins.find(t => t.from === from)?.to;
      if (!to) { to = from.clone(); to.defines = from.defines && { ...from.defines }; twins.push({ from, to }); cast.delete(from); cast.add(to); }
      mesh.material = to; split.push({ mesh, from, to });
    }
    for (const mat of cast) cuts.push({ mat, casting: true, side: mat.side, single: mat.forceSinglePass });
    for (const mat of inner) if (!never.has(mat) && !cast.has(mat)) cuts.push({ mat, casting: false, side: mat.side, single: mat.forceSinglePass });
  };

  const update = (o: Pick<InspectOptions, 'clip' | 'clipAxis' | 'clipPos' | 'clipFlip' | 'clipInternals'>) => {
    for (const { from, to } of twins) {
      const f = from as THREE.MeshStandardMaterial, t = to as THREE.MeshStandardMaterial;
      t.opacity = f.opacity; t.visible = f.visible; t.depthWrite = f.depthWrite; t.wireframe = f.wireframe;
      if (f.color) t.color.copy(f.color);
      if (f.emissive) { t.emissive.copy(f.emissive); t.emissiveIntensity = f.emissiveIntensity; }
    }
    const to = !o.clip || !cuts.length ? 0 : o.clipInternals ? 2 : 1;
    if (to !== level) apply(to);
    sheet.visible = to > 0;
    if (!to) return;
    const k = o.clipAxis, pos = Number.isFinite(o.clipPos) ? THREE.MathUtils.clamp(o.clipPos, -1, 1) : 0;
    const at = mid[k] + pos * (half[k] + Math.sign(pos) * (centre[k] - mid[k])), s = o.clipFlip ? 1 : -1;
    local.normal.set(0, 0, 0); local.normal[k] = s; local.constant = -s * at;       // keeps the side below the cut, or above it when flipped
    host.updateWorldMatrix(true, false);
    plane.copy(local).applyMatrix4(host.matrixWorld, nm.getNormalMatrix(host.matrixWorld));
    sheet.position.copy(centre); sheet.position[k] = at;
    sheet.rotation.set(k === 'y' ? Math.PI / 2 : 0, k === 'x' ? Math.PI / 2 : 0, 0);
    size.set(k === 'x' ? half.z : half.x, k === 'y' ? half.z : half.y).multiplyScalar(2).addScalar(0.3);
    sheet.scale.set(size.x, size.y, 1);
  };

  /** True when a ray hit lies on geometry the section has removed. */
  const hides = (hit: THREE.Intersection) => {
    const m = (hit.object as Drawn).material;
    return level > 0 && m?.clippingPlanes === planes && plane.distanceToPoint(hit.point) < 0;
  };

  const dispose = () => { bind(null); host.remove(sheet); sheet.geometry.dispose(); glow.dispose(); };
  return { plane, bind, update, hides, dispose };
}
