// Run: node --experimental-strip-types src/scene/inspectcheck.ts — maths of the CAD inspection tools, without a GPU.
import * as THREE from 'three';
import { ENGINES } from '../data/engines.ts';
import type { SimState } from '../types/engine.ts';
import { INSPECT_OFF } from '../types/inspect.ts';
import { buildCylinders } from '../sim/kinematics.ts';
import { housingPoint } from '../sim/rotary.ts';
import { createClipPlane, tagClip, tagClipCore } from './clipPlane.ts';
import { createExplodedView, tagExplode } from './explodedView.ts';
import { createFlowOverlay, hasCoolant, hasPressureOil, planMotor, planPiston, planRotary, type FlowPlan } from './flowOverlay.ts';
import type { FluidPath } from './fluids.ts';
import { crankCheek } from './shapes.ts';

(globalThis as { document?: unknown }).document ??= { createElement: () => ({ getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }) }) };
let fails = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fails++; console.error('FAIL', msg); } };
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) < tol;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const on = { ...INSPECT_OFF, explode: 0.8 };

/** A tilted, mirrored bank like the builders make: scale (s, s, −s), bore frame at `deg`, an animated piston and a lobe in a tilted frame. */
function engine(deg: number) {
  const root = new THREE.Group(), mm = new THREE.Group(), frame = new THREE.Group(), tilt = new THREE.Group();
  mm.scale.set(0.01, 0.01, -0.01); frame.rotation.z = deg; tilt.rotation.z = 0.3; tilt.scale.x = -1; root.add(mm); mm.add(frame); frame.add(tilt);
  const steel = new THREE.MeshStandardMaterial(), shell = new THREE.MeshStandardMaterial();
  const mesh = (p: THREE.Object3D, m: THREE.Material) => { const o = new THREE.Mesh(new THREE.BoxGeometry(50, 50, 50), m); p.add(o); return o; };
  const piston = mesh(frame, steel), lobe = mesh(tilt, steel), casting = mesh(mm, shell), throttle = mesh(casting, steel);
  tagExplode(piston, 'rotating', V(0, 100, 0)); tagExplode(lobe, 'valvetrain', V(0, 100, 0), { frame }); tagExplode(lobe, 'rotating', V(0, 50, 0), { frame });
  tagClip(casting, 'casting');
  return { root, frame, piston, lobe, casting, throttle, steel, shell };
}

// ---- exploded view ----
{
  const host = new THREE.Group(), ex = createExplodedView(host); let rig = engine(0.7); host.add(rig.root); ex.bind(rig.root);
  let t = 0; const pose = () => 20 * Math.sin(t);
  const frame = (o: typeof on, dt: number) => { ex.restore(); check(near(rig.piston.position.y, pose(), 1e-12), 'restore returns the exact pose'); t += Number.isFinite(dt) ? dt : 0; rig.piston.position.y = pose(); ex.update(o, dt); };
  let last = 0;
  for (let i = 0; i < 3000; i++) { frame(on, 1 / 60); const d = rig.piston.position.y - pose(); check(d >= last - 1e-9 && d <= 80 + 1e-9, 'spring rises without overshoot'); last = d; }
  check(near(last, 80), `piston settles 0.8 × 100 mm up its bore (${last}), nothing accumulates`);
  const world = (o: THREE.Object3D) => o.getWorldPosition(V(0, 0, 0)), axis = V(-Math.sin(0.7), Math.cos(0.7), 0);
  check(world(rig.lobe).distanceTo(axis.clone().multiplyScalar(1.2)) < 1e-6, 'a lobe in a tilted, mirrored frame rises straight up the bore, its two tags adding up');
  const lines = host.children.find(o => (o as THREE.LineSegments).isLineSegments) as THREE.LineSegments, p = lines.geometry.attributes.position, d = lines.geometry.attributes.lineDistance;
  check(lines.visible && near(d.getX(3), 0.8, 1e-5) && V(p.getX(3), p.getY(3), p.getZ(3)).distanceTo(world(rig.piston)) < 1e-5, 'the leader ends on the displaced part');
  rig.steel.visible = false; frame(on, 1 / 60); check(near(d.getX(3), 0) && lines.visible, 'a part that is not drawn has no leader'); rig.steel.visible = true;
  // rebuilt while exploded: the new engine appears where the old one was
  ex.bind(null); check(near(rig.piston.position.y, pose(), 1e-12), 'releasing an engine puts it back together');
  host.remove(rig.root); rig = engine(-0.4); host.add(rig.root); rig.piston.position.y = pose(); ex.bind(rig.root); frame(on, 0);
  check(near(rig.piston.position.y - pose(), 80), 'explode survives a rebuild');
  frame({ ...on, focus: 'valvetrain' }, 1e9); check(near(rig.piston.position.y - pose(), 0), 'focus releases the other categories, and a huge dt settles');
  for (const dt of [0, -1, NaN, Infinity]) frame({ ...on, explode: NaN }, dt);
  check(Number.isFinite(rig.piston.position.y + rig.lobe.position.x), 'no NaN from a bad dt or slider');
  tagExplode(new THREE.Group(), 'rotating', V(1, 0, 0)); ex.bind(new THREE.Group()); ex.update(on, 0.01); ex.dispose(); check(!host.children.includes(lines), 'dispose removes the leaders');
}

// ---- section plane ----
{
  const host = new THREE.Group(), gl = { localClippingEnabled: false }, clip = createClipPlane(host, gl), rig = engine(0); host.add(rig.root);
  host.rotation.set(0.2, 0, 0.3); host.position.y = 0.4; host.updateMatrixWorld(true);
  clip.bind(rig.root, V(2, 4, 6), V(0, 1, 0));
  const cut = { ...INSPECT_OFF, clip: true }, dist = (x: number, y: number, z: number) => clip.plane.distanceToPoint(V(x, y, z).applyMatrix4(host.matrixWorld));
  for (const [clipAxis, half, c] of [['x', 1, 0], ['y', 2, 1], ['z', 3, 0]] as const) for (const clipPos of [-1, 0, 0.5, 1]) for (const clipFlip of [false, true]) {
    clip.update({ ...cut, clipAxis, clipPos, clipFlip });
    const q = V(0.3, 0.3, 0.3); q[clipAxis] = c + half * clipPos; const at = dist(q.x, q.y, q.z); q[clipAxis] -= 0.5; const below = dist(q.x, q.y, q.z);
    check(Math.abs(at) < 0.01 && near(below - at, clipFlip ? -0.5 : 0.5), `plane sits at ${clipAxis} ${clipPos} on the rocking engine, flip ${clipFlip}`);
  }
  clip.update(cut);
  check(gl.localClippingEnabled && rig.shell.clippingPlanes?.[0] === clip.plane && rig.shell.clipShadows && rig.shell.side === THREE.DoubleSide, 'castings are cut, with their shadows and both faces');
  check(rig.throttle.material !== rig.steel && rig.piston.material === rig.steel && !rig.steel.clippingPlanes, 'a material shared with the internals is cut on the casting only');
  rig.steel.wireframe = true; clip.update(cut); check((rig.throttle.material as THREE.MeshStandardMaterial).wireframe, 'the twin follows view changes');
  const hit = (object: THREE.Object3D, x: number) => clip.hides({ object, distance: 1, point: V(x, 0, 0).applyMatrix4(host.matrixWorld) } as THREE.Intersection);
  check(hit(rig.casting, 0.5) && !hit(rig.casting, -0.5) && !hit(rig.piston, 0.5), 'picks ignore only what has been cut away');
  clip.update({ ...cut, clipInternals: true }); check(hit(rig.piston, 0.5), 'internals are cut on request');
  clip.update(INSPECT_OFF); check(!rig.steel.clippingPlanes && !rig.shell.clippingPlanes && rig.shell.side === THREE.FrontSide && !hit(rig.casting, 0.5), 'switching off restores every material');
  clip.update(cut); clip.bind(null); check(rig.throttle.material === rig.steel && !rig.shell.clippingPlanes, 'releasing an engine gives its materials back');
  clip.bind(rig.root, V(0, 0, 0), V(NaN, 0, 0)); clip.update({ ...cut, clipPos: NaN }); check(Number.isFinite(clip.plane.constant + clip.plane.normal.x), 'a zero-size box gives a finite plane');
  // leaders are cut with their own kind of part
  {
    const ex = createExplodedView(host), c = createClipPlane(host, gl, [ex.materials[0]], [ex.materials[1]]), r = engine(0); host.add(r.root); tagExplode(r.casting, 'induction', V(0, 100, 0));
    ex.bind(r.root); c.bind(r.root, V(2, 4, 6), V(0, 1, 0)); c.update(cut);
    const g = (host.children.find(o => (o as THREE.LineSegments).isLineSegments && (o as THREE.LineSegments).material instanceof Array) as THREE.LineSegments).geometry.groups;
    check(g[0].count === 2 && g[1].start === 2 && ex.materials[0].clippingPlanes?.[0] === c.plane && !ex.materials[1].clippingPlanes?.length, 'a castings-only cut takes the leaders of castings and no others');
    c.dispose(); ex.dispose(); host.remove(r.root);
  }
  // a long exhaust shifts the box, not the middle cut: core at z = 1 in a box spanning -3..3
  const off = new THREE.Group(), core = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()); core.position.z = 1; tagClipCore(core); off.add(core); host.add(off);
  clip.bind(off, V(2, 4, 6), V(0, 0, 0));
  for (const [clipPos, z] of [[-1, -3], [0, 1], [1, 3]]) { clip.update({ ...cut, clipAxis: 'z', clipPos }); check(Math.abs(dist(0, 0, z)) < 0.01, `plane position ${clipPos} with an off-centre block`); }
  clip.dispose();
}

// ---- flow overlays ----
const run = (plan: FlowPlan, e: (typeof ENGINES)[number], unit: number) => {
  const host = new THREE.Group(); host.scale.setScalar(0.01);
  const o = createFlowOverlay(host, plan, e, unit), s = { rpm: e.redline * 1.2, running: true, paused: false, timeScale: 1, coolantC: 120 } as SimState;
  for (const dt of [0, 0.016, 5, NaN, Infinity, ...Array(300).fill(0.05)]) o.update(s, { coolantFlow: true, oilFlow: true }, dt);
  const box = new THREE.Box3(), reach = new THREE.Box3(); for (const r of plan.routes) for (const p of r.pts) reach.expandByPoint(p);
  const fluids = new Set<string>();
  const scan = (root: THREE.Object3D) => root.traverse(q => { const g = (q as THREE.Points).isPoints && (q as THREE.Points).geometry; if (g) { const a = g.attributes.position; for (let i = 0; i < a.count; i++) box.expandByPoint(V(a.getX(i), a.getY(i), a.getZ(i))); check(!a.array.some(Number.isNaN), `${e.id}: no NaN in a stream`); } });
  scan(host); for (const r of plan.routes) { fluids.add(r.fluid); if (r.parent) scan(r.parent); }
  if (plan.routes.length) check(reach.expandByScalar(unit * 1.5).containsBox(box), `${e.id}: dots stay on their circuits after a stutter`);
  o.dispose(); check(host.children.length === 0, `${e.id}: overlay leaves nothing behind`);
  return fluids;
};
// a gallery that lifts off with its head stays joined to the block's circuit by a run of dots, and only then
{
  const host = new THREE.Group(), head = new THREE.Group(); host.add(head);
  const plan: FlowPlan = { routes: [{ fluid: 'oil', pts: [V(0, 0, 0), V(0, 200, 0)] }, { fluid: 'oil', pts: [V(0, 200, 0), V(200, 200, 0)], parent: head }] } as FlowPlan;
  const o = createFlowOverlay(host, plan, ENGINES.find(x => !x.electric && !x.rotary)!, 90), s = { rpm: 3000, running: true, paused: false, timeScale: 1 } as SimState;
  const top = () => { let y = 0; host.traverseVisible(q => { const g = (q as THREE.Points).isPoints && (q as THREE.Points).geometry; for (let i = 0, a = g && g.attributes.position; a && i < a.count; i++) if (q.parent?.parent !== head) y = Math.max(y, a.getY(i)); }); return y; };
  const go = () => { for (let i = 0; i < 100; i++) o.update(s, { coolantFlow: true, oilFlow: true }, 0.02); return top(); };
  check(go() < 230, 'no joining dots on an assembled engine'); head.position.y = 300; const y = go(); check(y > 380 && y < 530, `joining dots reach the lifted head (${y.toFixed(0)} of 500 mm)`);
  o.dispose();
}
for (const e of ENGINES.flatMap(x => x.eras ?? [x])) {
  if (e.electric) { const f = run(planMotor([{ x: 0, stackMm: 140, jacketR: 119, inverterY: 185 }]), e, 90); check(f.has('coolant') && !f.has('oil'), `${e.id}: coolant only`); continue; }
  if (e.rotary) {
    const g = e.rotary, n = e.cylinders, pitch = g.widthMm + 22, outW = g.genRadiusMm + g.eccMm + 34, outH = g.genRadiusMm - g.eccMm + 48;
    const plan = planRotary({ g, rotors: n, pitch, zOf: k => (k - (n - 1) / 2) * pitch, shaft: new THREE.Group(), outW, outH, frontZ: (n * pitch) / 2 + 80 });
    check(run(plan, e, 90).size === 2, `${e.id}: coolant and oil`);
    // the jacket runs between the bore and the outer face
    const jacket = plan.routes[0].pts.slice(1, 3); let gap = 1e9; for (let i = 0; i < 720; i++) { const [x, y] = housingPoint(g, (i / 360) * Math.PI); gap = Math.min(gap, Math.hypot(x - jacket[0].x, y - jacket[0].y)); }
    check(gap > 8 && Math.abs(jacket[0].y) < outH - 8, `${e.id}: jacket stays inside the housing wall (${gap.toFixed(1)} mm from the bore)`);
    continue;
  }
  const cyls = buildCylinders(e), B = e.boreMm, crank = new THREE.Group();
  const paths: FluidPath[] = [{ fluid: 'coolant', pts: [V(0, 40, -B), V(B, 200, 0), V(0, 300, -2 * B)] }, { fluid: 'oil', pts: [V(0, -100, 0), V(-60, 0, -B), V(-60, 0, B)] }, { fluid: 'oil', gravity: true, pts: [V(0, 0, 0), V(0, -100, 0)] }];
  const plan = planPiston({ e, cyls, paths, crank, rowGap: B * 1.2, zOf: r => r * B * 1.2, phasers: [{ at: V(0, 300, -B) }] }), f = run(plan, e, B);
  check(f.has('coolant') === hasCoolant(e) && f.has('oil') === hasPressureOil(e), `${e.id}: only the circuits it has`);
  check(plan.routes.filter(r => r.parent === crank).length === (hasPressureOil(e) ? cyls.length : 0), `${e.id}: one drilling per big end`);
}
// ---- crank cheeks: the counterweight's mass hangs exactly opposite the pin, on every engine ----
for (const e of ENGINES) {
  if (e.electric || e.rotary) continue;
  const g = crankCheek(e.strokeMm / 2, e.boreMm, 0.12 * e.boreMm), p = g.attributes.position, a = V(0, 0, 0), b = V(0, 0, 0), c = V(0, 0, 0); let m = 0, mx = 0, below = 0, deep = 0;
  for (let i = 0; i < p.count; i += 3) { // signed tetrahedra against the origin give mass and first moment
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2); const v = a.dot(b.clone().cross(c)) / 6, y = (a.y + b.y + c.y) / 4;
    m += v; mx += (v * (a.x + b.x + c.x)) / 4; below += v * y; deep = Math.min(deep, a.y, b.y, c.y);
  }
  g.computeBoundingBox();
  check(m > 0 && near(mx / m / e.boreMm, 0, 1e-3), `${e.id}: cheek is symmetric about the pin's axis`);
  check(below / m < 0 && g.boundingBox!.max.y > e.strokeMm / 2 && near(deep, -(e.strokeMm / 2 + 0.25 * e.boreMm), 0.02 * e.boreMm), `${e.id}: counterweight outweighs the pin side (centre ${(below / m).toFixed(1)} mm)`);
}
if (fails) throw new Error(`${fails} inspection checks failed`);
console.log('inspectcheck OK');
