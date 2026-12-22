import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Detailed hero parts modelled in Blender (tools/blender/build_parts.py → public/models/parts.json, embedded glTF), in units of
 * one bore (1.0 = B) so each builder scales them to its engine. Until the file has loaded, or if it fails, every
 * part falls back to a simple procedural stand-in, so the engine always builds.
 */
let lib: Map<string, THREE.Object3D> | null = null;
let loading: Promise<void> | null = null;

export function loadParts(): Promise<void> {
  loading ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/parts.json`)
    .then(gltf => {
      lib = new Map();
      for (const o of gltf.scene.children) lib.set(o.name, o);
    })
    .catch(err => { console.warn('parts.json not loaded, using procedural parts', err); });
  return loading;
}

/** A clone of a Blender part, its materials swapped for the builder's (keyed by the Blender material name). */
export function part(name: string, B: number, mats: Record<string, THREE.Material>): THREE.Object3D | null {
  const src = lib?.get(name);
  if (!src) return null;
  const o = src.clone(true);
  o.position.set(0, 0, 0); o.rotation.set(0, 0, 0);
  o.scale.setScalar(B);
  o.traverse(c => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const key = (m.material as THREE.Material).name.replace(/\.\d+$/, '');
    if (mats[key]) m.material = mats[key];
    m.castShadow = m.receiveShadow = true;
  });
  return o;
}

/**
 * Turbocharger on its shaft axis (+Z = compressor side), turbine scroll at the origin. Returns the compressor
 * wheel separately so the builder can spin it.
 */
export function turboAssembly(B: number, mats: { turbo: THREE.Material; compressor: THREE.Material; steel: THREE.Material }) {
  const group = new THREE.Group();
  const model = part('turbo', B, { Turbine: mats.turbo, Compressor: mats.compressor, Steel: mats.steel });
  const wheelModel = part('turbo_wheel', B, { Steel: mats.steel, Compressor: mats.steel });
  if (model && wheelModel) {
    group.add(model);
    const wheel = new THREE.Group(); wheel.position.z = 0.5 * B; wheel.add(wheelModel); group.add(wheel);
    return { group, wheel };
  }
  const cyl = (rad: number, len: number, m: THREE.Material, z: number, rTop = rad) => {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rad, len, 24).rotateX(Math.PI / 2), m); c.position.z = z; return c;
  };
  group.add(new THREE.Mesh(new THREE.TorusGeometry(0.34 * B, 0.17 * B, 14, 32), mats.turbo));   // turbine scroll
  group.add(cyl(0.16 * B, 0.3 * B, mats.turbo, 0.12 * B));                                        // centre section
  group.add(cyl(0.38 * B, 0.3 * B, mats.compressor, 0.36 * B, 0.24 * B));                        // compressor housing
  const wheel = new THREE.Group();
  for (let j = 0; j < 9; j++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.025 * B, 0.2 * B, 0.12 * B), mats.steel);
    const a = (j / 9) * Math.PI * 2;
    blade.position.set(Math.sin(a) * 0.1 * B, Math.cos(a) * 0.1 * B, 0); blade.rotation.z = -a; blade.rotation.y = 0.5;
    wheel.add(blade);
  }
  wheel.position.z = 0.53 * B; group.add(wheel);
  return { group, wheel };
}
