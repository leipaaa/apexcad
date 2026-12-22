import * as THREE from 'three';
import type { ExplodeFocus, InspectOptions } from '../types/inspect.ts';
import { isCasting } from './clipPlane.ts';

/** Which preset moves a part; 'full' moves all of them. */
export type ExplodeCategory = Exclude<ExplodeFocus, 'full'>;
const CATEGORIES: ExplodeCategory[] = ['valvetrain', 'rotating', 'induction'];

interface ExplodeTag { category: ExplodeCategory; vector: THREE.Vector3; frame?: THREE.Object3D; leader: boolean }

/**
 * Declare how far a part travels at explode = 1. The vector is in the axes of the part's parent, or of `frame` when given
 * (e.g. a cam lobe hanging from a tilted valve frame that has to rise straight up its bore with the camshaft).
 * A part may carry several tags, which add up: a valve rises with the head for 'rotating' and off it for 'valvetrain'.
 * Tag after any clone() of the object: three copies userData through JSON.
 */
export function tagExplode(o: THREE.Object3D, category: ExplodeCategory, vector: THREE.Vector3, opt: { frame?: THREE.Object3D; leader?: boolean } = {}) {
  ((o.userData.explode ??= []) as ExplodeTag[]).push({ category, vector, frame: opt.frame, leader: opt.leader ?? true });
}

interface Item { obj: THREE.Object3D; base: THREE.Vector3; travel: THREE.Vector3[]; anchor: THREE.Vector3; leader: boolean; casting: boolean; drawn: THREE.Material[] }

const STIFF = 9;                                       // rad/s: critically damped, so parts settle in ~0.6 s without overshoot
const LEADER_FROM = 0.05;
const finite = (v: THREE.Vector3) => Number.isFinite(v.x + v.y + v.z);

/**
 * Exploded view. Builders assign part positions every frame, so the offset is laid on top of the finished pose and taken
 * off again before the next one: call restore(), then rig.update(), then update(). restore() puts the saved position
 * back exactly, so nothing accumulates and the parts keep their phase.
 * `host` is the group the engine hangs from; it carries the leader lines, so they flex with the mounts.
 */
export function createExplodedView(host: THREE.Object3D) {
  const mat = new THREE.LineDashedMaterial({ color: 0x9fb4bd, dashSize: 0.05, gapSize: 0.035, transparent: true, opacity: 0, depthWrite: false });
  // two copies, so the section plane can cut the lines of the castings alone
  const materials = [mat, mat.clone()], lines = new THREE.LineSegments(new THREE.BufferGeometry(), materials);
  lines.frustumCulled = false; lines.visible = false; lines.renderOrder = 4; host.add(lines);
  const amount = CATEGORIES.map(() => ({ x: 0, v: 0 }));   // kept across bind(), so a rebuilt engine appears already exploded
  let items: Item[] = [], leaders: Item[] = [], applied = false;
  let pos = new Float32Array(0), dist = new Float32Array(0);
  const toHost = new THREE.Matrix4(), M = new THREE.Matrix4(), a = new THREE.Vector3(), b = new THREE.Vector3();

  const restore = () => {
    if (applied) for (const it of items) it.obj.position.copy(it.base);
    applied = false;
  };

  /** Take over a freshly built engine (already parented to the host), plus anything that moves along with it; null lets go of the current one. */
  const bind = (...roots: (THREE.Object3D | null)[]) => {
    restore(); items = [];
    for (const root of roots) if (root) {
      root.updateWorldMatrix(true, true);
      const box = new THREE.Box3(), inv = new THREE.Matrix4(), axes = new THREE.Matrix3();
      root.traverse(o => {
        const tags = o.userData.explode as ExplodeTag[] | undefined;
        if (!tags || !o.parent) return;
        inv.copy(o.parent.matrixWorld).invert();
        const travel = CATEGORIES.map(() => new THREE.Vector3());
        for (const t of tags) {
          const v = t.vector.clone();
          if (t.frame) v.applyMatrix3(axes.setFromMatrix4(M.multiplyMatrices(inv, t.frame.matrixWorld)));
          if (finite(v)) travel[CATEGORIES.indexOf(t.category)].add(v);
        }
        // leader lines join the middle of the part to the middle of its seat
        box.setFromObject(o);
        const anchor = new THREE.Vector3();
        if (!box.isEmpty()) box.getCenter(anchor).applyMatrix4(inv).sub(o.position);
        if (!finite(anchor)) anchor.set(0, 0, 0);
        const drawn = new Set<THREE.Material>();
        o.traverse(q => { for (const m of [(q as THREE.Mesh).material].flat()) if (m) drawn.add(m); });
        items.push({ obj: o, base: o.position.clone(), travel, anchor, leader: tags.some(t => t.leader), casting: isCasting(o), drawn: [...drawn] });
      });
    }
    leaders = items.filter(it => it.leader).sort((p, q) => +q.casting - +p.casting);
    lines.geometry.dispose();
    const geo = lines.geometry = new THREE.BufferGeometry();
    pos = new Float32Array(leaders.length * 6); dist = new Float32Array(leaders.length * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('lineDistance', new THREE.BufferAttribute(dist, 1).setUsage(THREE.DynamicDrawUsage));
    const cut = leaders.filter(it => it.casting).length * 2;
    geo.addGroup(0, cut, 0); geo.addGroup(cut, leaders.length * 2 - cut, 1);
    geo.boundingSphere = new THREE.Sphere();           // only orders the draw; never measured from the moving points
    lines.visible = false;
  };

  // a hidden group, or castings faded out completely, take their leader with them
  const shown = (it: Item) => {
    for (let p: THREE.Object3D | null = it.obj; p && p !== host; p = p.parent) if (!p.visible) return false;
    for (const m of it.drawn) if (m.visible) return true;
    return false;
  };

  const update = (o: Pick<InspectOptions, 'explode' | 'focus'>, dt: number) => {
    restore();
    const h = dt > 0 && Number.isFinite(dt) ? dt : 0, want = Number.isFinite(o.explode) ? THREE.MathUtils.clamp(o.explode, 0, 1) : 0, e = Math.exp(-STIFF * h);
    let most = 0;
    for (let i = 0; i < amount.length; i++) {
      // exact solution of the critically damped spring: stable for any dt
      const s = amount[i], goal = o.focus === 'full' || o.focus === CATEGORIES[i] ? want : 0, d = s.x - goal, j = (s.v + STIFF * d) * h;
      s.x = goal + (d + j) * e; s.v = (s.v - STIFF * j) * e;
      if (Math.abs(s.x - goal) < 1e-5 && Math.abs(s.v) < 1e-4) { s.x = goal; s.v = 0; }
      most = Math.max(most, s.x);
    }
    lines.visible = most > LEADER_FROM && leaders.length > 0;
    if (most === 0) return;
    for (const it of items) {
      it.base.copy(it.obj.position);
      for (let i = 0; i < amount.length; i++) it.obj.position.addScaledVector(it.travel[i], amount[i].x);
    }
    applied = true;
    if (!lines.visible) return;
    materials[0].opacity = materials[1].opacity = 0.55 * Math.min(1, (most - LEADER_FROM) / 0.1);
    host.updateWorldMatrix(true, true);
    toHost.copy(host.matrixWorld).invert();
    for (let i = 0; i < leaders.length; i++) {
      const it = leaders[i];
      M.multiplyMatrices(toHost, it.obj.parent!.matrixWorld);
      a.copy(it.base).add(it.anchor).applyMatrix4(M);
      if (shown(it)) b.copy(it.obj.position).add(it.anchor).applyMatrix4(M); else b.copy(a);
      a.toArray(pos, i * 6); b.toArray(pos, i * 6 + 3); dist[i * 2 + 1] = a.distanceTo(b);
    }
    lines.geometry.attributes.position.needsUpdate = true; lines.geometry.attributes.lineDistance.needsUpdate = true;
  };

  const dispose = () => { bind(null); host.remove(lines); lines.geometry.dispose(); for (const m of materials) m.dispose(); };
  return { bind, restore, update, dispose, materials };
}
