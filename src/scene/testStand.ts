import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Bin } from './castings';
import { tagClip } from './clipPlane';
import { freeTree } from './shapes';

export interface StandSpec {
  /** The posed engine in world units; its parts are measured so uprights and hoop keep clear of the plumbing. */
  engine: THREE.Object3D;
  box: THREE.Box3;
  /** Size of the hardware: about one bore, world units. */
  u: number;
  /** Where the engine is bolted on: two per side, world units. */
  points: THREE.Vector3[];
  /** Scatter shield round the flywheel of a longitudinal engine. */
  hoop?: { z: number; r: number };
}
export interface TestStand {
  /** Bolted to the floor: goes in the scene, not on the rocking engine. */
  group: THREE.Group;
  /** Brackets on the engine side of the rubber: go with the engine. */
  brackets: THREE.Group;
  floorY: number;
  /** Points on the engine and its base frame, x,y,z: what the camera has to get in view. */
  outline: number[];
  /** Squash the rubber between the stand and the engine as posed by `mount`. */
  flex(mount: THREE.Object3D): void;
  setVisible(on: boolean): void;
  /** Lines on the floor; without them it is a matte surface. */
  setGrid(on: boolean): void;
  dispose(): void;
}

/** Engines that sit across the car or in a motorcycle frame, where a flywheel hoop has no place. */
const TRANSVERSE = new Set(['gcv160', 'yz250', 'm8114', 'r1cp4', 'k20c1', 'g16e', 'ea855']);
export const isTransverse = (id: string) => TRANSVERSE.has(id);

/** World-space points on the drawn surfaces, thinned where a mesh is dense. */
function samplePoints(root: THREE.Object3D) {
  const out: number[] = [], v = new THREE.Vector3();
  root.traverseVisible(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (o as THREE.InstancedMesh).isInstancedMesh) return;
    const p = m.geometry.attributes.position;
    const step = Math.max(1, Math.floor(p.count / 3000));
    for (let i = 0; i < p.count; i += step) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); out.push(v.x, v.y, v.z); }
  });
  return out;
}

export function buildTestStand({ engine, box, u, points, hoop }: StandSpec): TestStand {
  const group = new THREE.Group(), brackets = new THREE.Group(); tagClip(brackets, 'never');
  const anodized = new THREE.MeshStandardMaterial({ color: 0x20262f, metalness: 0.75, roughness: 0.42 });
  const billet = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.95, roughness: 0.28 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0e0e0f, metalness: 0, roughness: 0.95 });
  const cloud = samplePoints(engine);
  const H = 0.2 * u, RAIL = 0.2 * u, foot = 0.07 * u;
  const floorY = Math.min(box.min.y - 0.3 * u, Math.min(...points.map(p => p.y)) - H - RAIL - foot - 0.55 * u);
  const railTop = floorY + foot + RAIL;
  const hits = (inside: (x: number, y: number, z: number) => boolean) => { let n = 0; for (let i = 0; i < cloud.length; i += 3) if (inside(cloud[i], cloud[i + 1], cloud[i + 2])) n++; return n; };

  // ---- per side: one line of uprights, as close to the block as the pipes allow, each free to slide along the engine ----
  const mid = (Math.min(...points.map(p => p.x)) + Math.max(...points.map(p => p.x))) / 2;
  const legs: { p: THREE.Vector3; x: number; z: number }[] = [];
  for (const side of [-1, 1]) {
    const ps = points.filter(p => Math.sign(p.x - mid) === side), edge = side * Math.max(...ps.map(p => side * p.x));
    let best = Infinity, pick: typeof legs = [];
    for (const off of [0.3, 0.5, 0.75, 1.05, 1.4]) {
      const x = edge + side * off * u; let cost = off * 2; const here: typeof legs = [];
      for (const p of ps) {
        let b = Infinity, bz = p.z;
        // the points this upright can touch, picked out once for all its positions: a big engine has a few hundred thousand
        const near: number[] = [];
        for (let i = 0; i < cloud.length; i += 3) if (Math.abs(cloud[i] - x) < 0.17 * u && cloud[i + 1] < p.y + 0.12 * u) near.push(cloud[i + 2]);
        for (const dz of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
          const z = p.z + dz * u, n = near.reduce((k, c) => k + +(Math.abs(c - z) < 0.2 * u), 0);
          const k = Math.abs(dz) + (n ? 10 + Math.min(40, n) : 0);
          if (k < b) { b = k; bz = z; }
        }
        cost += b; here.push({ p, x, z: bz });
      }
      if (cost < best) { best = cost; pick = here; }
    }
    legs.push(...pick);
  }

  // ---- uprights, rubber isolators and the brackets that reach the block ----
  const bin = new Bin(), arm = new Bin(), bolt = (b: Bin, x: number, y: number, z: number, r = 0.035 * u) => b.add(billet, new THREE.CylinderGeometry(r, r, 0.05 * u, 6), x, y, z);
  const pads: { mesh: THREE.Mesh; top: THREE.Vector3; y0: number }[] = [];
  const padGeo = new THREE.CylinderGeometry(0.13 * u, 0.13 * u, 1, 28, 4).translate(0, 0.5, 0);
  { // barrel shape: rubber bulges between its plates
    const q = padGeo.attributes.position;
    for (let i = 0; i < q.count; i++) { const k = 0.86 + 0.56 * q.getY(i) * (1 - q.getY(i)); q.setX(i, q.getX(i) * k); q.setZ(i, q.getZ(i) * k); }
    padGeo.computeVertexNormals();
  }
  for (const { p, x, z } of legs) {
    const topY = p.y, padY = topY - H, h = padY - 0.03 * u - railTop;
    const plate = new THREE.Shape(); plate.moveTo(-0.24 * u, 0); plate.lineTo(0.24 * u, 0); plate.lineTo(0.13 * u, h); plate.lineTo(-0.13 * u, h); plate.closePath();
    const n = Math.max(1, Math.min(4, Math.floor(h / (0.34 * u))));
    for (let i = 0; i < n; i++) { const hole = new THREE.Path(), y = ((i + 0.5) / n) * h; hole.absarc(0, y, Math.min(0.09 * u, (0.3 * h) / n), 0, Math.PI * 2, true); plate.holes.push(hole); }
    const bevel = 0.012 * u, geo = new THREE.ExtrudeGeometry(plate, { depth: 0.1 * u, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 20 });
    bin.add(anodized, geo.translate(0, 0, -0.05 * u).rotateY(Math.PI / 2), x, railTop, z);
    bin.add(anodized, new RoundedBoxGeometry(0.3 * u, 0.05 * u, 0.56 * u, 2, 0.012 * u), x, railTop + 0.025 * u, z);
    for (const q of [-1, 1]) bolt(bin, x + 0.1 * u, railTop + 0.065 * u, z + q * 0.2 * u);
    bin.add(billet, new THREE.CylinderGeometry(0.16 * u, 0.16 * u, 0.03 * u, 32), x, padY - 0.015 * u, z);
    const pad = new THREE.Mesh(padGeo, rubber); pad.position.set(x, padY, z); pad.scale.y = H; group.add(pad);
    pads.push({ mesh: pad, top: new THREE.Vector3(x, topY, z), y0: padY });
    arm.add(billet, new THREE.CylinderGeometry(0.16 * u, 0.16 * u, 0.03 * u, 32), x, topY + 0.015 * u, z); bolt(arm, x, topY + 0.115 * u, z, 0.05 * u);
    const a = new THREE.Vector3(x, topY + 0.06 * u, z), b = new THREE.Vector3(p.x, topY + 0.06 * u, p.z), len = a.distanceTo(b);
    const beam = new RoundedBoxGeometry(0.2 * u, 0.06 * u, len + 0.2 * u, 2, 0.015 * u).applyMatrix4(new THREE.Matrix4().lookAt(a, b, new THREE.Vector3(0, 1, 0)));
    arm.add(anodized, beam, (a.x + b.x) / 2, a.y, (a.z + b.z) / 2);
  }

  // ---- scatter shield: takes the first size that clears the exhaust, or is left off ----
  const xs = legs.map(l => l.x), zs = legs.map(l => l.z);
  let z0 = Math.min(...zs) - 0.42 * u, x0 = Math.min(...xs), x1 = Math.max(...xs);
  const z1 = Math.max(...zs) + 0.42 * u;
  if (hoop) for (const k of [1.12, 1.24, 1.38, 1.55]) {
    const r = hoop.r * k, w = 0.09 * u, d = 0.2 * u;
    const n = hits((x, y, z) => Math.abs(z - hoop.z) < d / 2 + 0.03 * u && (y > 0 ? Math.abs(Math.hypot(x, y) - r - w / 2) < w : Math.abs(Math.abs(x) - r - w / 2) < w));
    if (n) continue;
    const s = new THREE.Shape(); s.moveTo(r + w, railTop); s.lineTo(r + w, 0); s.absarc(0, 0, r + w, 0, Math.PI, false); s.lineTo(-r - w, railTop); s.lineTo(-r, railTop); s.lineTo(-r, 0); s.absarc(0, 0, r, Math.PI, 0, true); s.lineTo(r, railTop); s.closePath();
    bin.add(anodized, new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: 0.01 * u, bevelThickness: 0.01 * u, bevelSegments: 1, curveSegments: 48 }), 0, 0, hoop.z - d / 2);
    for (const q of [-1, 1]) { bin.add(anodized, new RoundedBoxGeometry(0.34 * u, 0.05 * u, 0.36 * u, 2, 0.012 * u), q * (r + w / 2), railTop + 0.025 * u, hoop.z); for (const j of [-1, 1]) bolt(bin, q * (r + w + 0.08 * u), railTop + 0.065 * u, hoop.z + j * 0.12 * u); }
    z0 = Math.min(z0, hoop.z - 0.3 * u); x0 = Math.min(x0, -r - w / 2); x1 = Math.max(x1, r + w / 2);
    break;
  }

  // ---- base frame: rails under the uprights, tied together at the ends, on levelling feet ----
  const rail = (w: number, d: number, x: number, z: number) => bin.add(anodized, new RoundedBoxGeometry(w, RAIL, d, 3, 0.025 * u), x, floorY + foot + RAIL / 2, z);
  for (const x of new Set([x0, x1, ...xs])) rail(0.3 * u, z1 - z0, x, (z0 + z1) / 2);
  for (const z of [z0 + 0.15 * u, z1 - 0.15 * u]) rail(x1 - x0, 0.26 * u, (x0 + x1) / 2, z);
  for (const x of [x0, x1]) for (const z of [z0 + 0.2 * u, z1 - 0.2 * u]) bin.add(rubber, new THREE.CylinderGeometry(0.12 * u, 0.15 * u, foot, 24), x, floorY + foot / 2, z);
  bin.flush(group); arm.flush(brackets);
  for (const g of [group, brackets]) g.traverse(o => { o.castShadow = o.receiveShadow = true; });

  // ---- floor: a pool of light with an endless grid that fades out, darkened where the engine stands ----
  const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2, reach = Math.max(box.max.x - box.min.x, box.max.z - box.min.z, box.max.y - floorY);
  const floorMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { mid: { value: new THREE.Vector2(cx, cz) }, foot: { value: new THREE.Vector4((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2 + 0.5 * u, (z1 - z0) / 2 + 0.5 * u) }, reach: { value: reach }, cell: { value: 0.5 * u }, lines: { value: 1 } },
    vertexShader: 'varying vec2 vP; void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec2 vP; uniform vec2 mid; uniform vec4 foot; uniform float reach, cell, lines;
      // a line one pixel wide at any distance, faded before the cells get smaller than the pixels
      float grid( vec2 p ) { vec2 w = max( fwidth( p ), 1e-5 ), a = abs( fract( p - 0.5 ) - 0.5 ) / w; float m = max( w.x, w.y ); return ( 1.0 - min( min( a.x, a.y ), 1.0 ) ) * ( 1.0 - smoothstep( 0.15, 0.6, m ) ); }
      void main() {
        float r = length( vP - mid ) / reach, fade = exp( -1.6 * r * r );
        float line = max( grid( vP / cell ) * 0.35, grid( vP / ( cell * 5.0 ) ) );
        vec3 col = vec3( 0.020, 0.026, 0.036 ) + vec3( 0.050, 0.068, 0.092 ) * line * lines;
        // contact shadow: darkest under the rails, gone half a footprint away
        float c = length( max( abs( vP - foot.xy ) - foot.zw * 0.6, 0.0 ) / ( foot.zw * 0.75 ) );
        col *= 1.0 - 0.9 * ( 1.0 - smoothstep( 0.0, 1.0, c ) );
        gl_FragColor = vec4( col, fade );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(plane, floorMat); floor.scale.setScalar(reach * 6); floor.position.set(cx, floorY, cz); floor.renderOrder = -2;
  const shadow = new THREE.Mesh(plane, new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.55 })); shadow.scale.setScalar(reach * 4); shadow.position.set(cx, floorY + 0.002, cz); shadow.renderOrder = -1; shadow.receiveShadow = true;
  group.add(floor, shadow);

  const v = new THREE.Vector3();
  return {
    group, brackets, floorY, outline: [...cloud, ...[x0, x1].flatMap(x => [z0, z1].flatMap(z => [x, floorY, z]))],
    setGrid(on) { floorMat.uniforms.lines.value = on ? 1 : 0; },
    flex(mount) {
      for (const { mesh, top, y0 } of pads) {
        mount.updateMatrix(); v.copy(top).applyMatrix4(mount.matrix);
        const sy = Math.max(0.45, Math.min(1.6, (v.y - y0) / H)), bulge = 1 / Math.sqrt(sy);
        mesh.scale.set(bulge, sy * H, bulge);
        mesh.position.x = top.x + (v.x - top.x) / 2; mesh.position.z = top.z + (v.z - top.z) / 2;
      }
    },
    setVisible(on) { group.visible = brackets.visible = on; },
    dispose() { freeTree(group); freeTree(brackets); },
  };
}
