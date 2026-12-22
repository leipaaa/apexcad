// node --experimental-strip-types src/scene/framingcheck.ts
import * as THREE from 'three';
import { CameraMove, easeInOutCubic, frame } from './framing.ts';

const check = (ok: boolean, what: string) => { if (!ok) throw new Error(`framingcheck: ${what}`); };
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// any size, direction and window shape: everything is in view, and one side touches the wanted margin
for (const size of [0.2, 3, 40]) for (const aspect of [0.4, 1, 1.8, 4]) for (const d of [V(0.75, 0.5, 0.85), V(0, 0.09, 1), V(1, 0.13, 0), V(0.0008, 1, 0.008)]) {
  const pts: number[] = [], c = V(1, 2, 3), pos = V(0, 0, 0), target = V(0, 0, 0);
  for (let i = 0; i < 8; i++) pts.push(c.x + (i & 1 ? 1 : -1) * size, c.y + (i & 2 ? 0.6 : -0.3) * size, c.z + (i & 4 ? 2 : -1.4) * size);
  frame(pts, c, d.normalize(), 38, aspect, 0.8, pos, target);
  const cam = new THREE.PerspectiveCamera(38, aspect, 0.001, 1e4); cam.position.copy(pos); cam.lookAt(target); cam.updateMatrixWorld(true);
  let m = 0; for (let i = 0; i < pts.length; i += 3) { const p = V(pts[i], pts[i + 1], pts[i + 2]).project(cam); m = Math.max(m, Math.abs(p.x), Math.abs(p.y)); }
  check(Math.abs(m - 0.8) < 1e-3, `fills 80 % of the view (${m.toFixed(4)}, size ${size}, aspect ${aspect})`);
}

// a move eases, ends exactly on its goal, goes the short way round and never passes through the engine
{
  check(easeInOutCubic(0) === 0 && easeInOutCubic(1) === 1 && Math.abs(easeInOutCubic(0.5) - 0.5) < 1e-12, 'easing ends');
  const pos = V(1, 1, -10), t = V(0, 0, 0), goal = V(-1, 1, -10), move = new CameraMove(pos.clone(), t.clone(), goal, V(0, 1, 0));
  let n = 0; while (!move.step(1 / 60, pos, t)) { check(pos.distanceTo(t) > 8 && pos.z < -8, 'short way round, at a distance'); check(++n < 200, 'arrives'); }
  check(pos.equals(goal) && t.equals(V(0, 1, 0)), 'ends on the goal');
}
console.log('framingcheck OK');
