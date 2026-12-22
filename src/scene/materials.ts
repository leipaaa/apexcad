import * as THREE from 'three';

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
    edge: new THREE.LineBasicMaterial({ color: 0x4d4d4d, transparent: true, opacity: 0.75 }),
    edgeActive: new THREE.LineBasicMaterial({ color: 0xe5322d }),
    turbo: new THREE.MeshStandardMaterial({ color: 0x9b6b3c, metalness: 0.8, roughness: 0.4 }),
    compressor: new THREE.MeshStandardMaterial({ color: 0xd8d8d8, metalness: 0.9, roughness: 0.2 }),
    pipeHot: new THREE.MeshStandardMaterial({ color: 0x7c4a2a, metalness: 0.7, roughness: 0.4, emissive: 0x1a0700 }),
    pipeCold: new THREE.MeshStandardMaterial({ color: 0x737373, metalness: 0.55, roughness: 0.45 }),
    pipeCharge: new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.9, roughness: 0.22 }),
    filter: new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.1, roughness: 0.9 }),
    stand: new THREE.MeshStandardMaterial({ color: 0x19191b, metalness: 0.25, roughness: 0.85 }),
    floor: new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.5 }),
    spark: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  };
  return m;
}
export type Materials = ReturnType<typeof createMaterials>;

/** Chamber gas / port flow materials are per-cylinder because their colour changes with that cylinder's stroke. */
export const gasMaterial = () =>
  new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.4, depthWrite: false });

/**
 * Opacity of a casting that is `base` see-through at the default X-ray setting (14 %), for a slider value of 0..1:
 * 0 hides every casting, 1 makes them all solid.
 */
export const castOpacity = (base: number, v: number) => (v <= 0.14 ? (base * v) / 0.14 : base + ((1 - base) * (v - 0.14)) / 0.86);
