// Dev check, run from the browser console of the dev server: `(await import('/tools/pipecheck.js')).run()`.
// Builds every engine and proves that both ends of every pipe touch another part (distance from the end point to the
// nearest surface that is not the pipe itself, in pipe radii) or lie inside one. Ends marked open are tailpipes and trumpets.
import * as THREE from 'three';
const DIRS = [[0.31, 0.83, 0.46], [-0.72, 0.21, 0.66], [0.15, -0.44, -0.88]].map(d => new THREE.Vector3(...d).normalize());
/** Point inside a closed mesh: odd number of surface crossings along most of three odd-angled rays. */
function inside(m, P) {
  const g = m.o.geometry, a = g.attributes.position, ix = g.index, O = P.clone().applyMatrix4(m.inv), t = [0, 1, 2].map(() => new THREE.Vector3()), hit = new THREE.Vector3();
  return DIRS.filter(d => {
    const ray = new THREE.Ray(O, d); let c = 0;
    for (let i = 0, n = ix ? ix.count : a.count; i < n; i += 3) { t.forEach((v, k) => v.fromBufferAttribute(a, ix ? ix.getX(i + k) : i + k)); if (ray.intersectTriangle(t[0], t[1], t[2], false, hit)) c++; }
    return c % 2;
  }).length >= 2;
}
const tri = new THREE.Triangle(), q = new THREE.Vector3();
/** Distance from a world point to the nearest surface of the meshes, or 0 inside one of them; looks no further than `max`. */
function gap(P, meshes, skip, max) {
  let best = Infinity;
  for (const m of meshes) {
    if (skip(m) || m.box.distanceToPoint(P) > Math.min(best, max)) continue;
    const g = m.o.geometry, a = g.attributes.position, ix = g.index, L = P.clone().applyMatrix4(m.inv), k = new THREE.Vector3().setFromMatrixScale(m.o.matrixWorld).x;
    for (let i = 0, n = ix ? ix.count : a.count; i < n; i += 3) {
      tri.a.fromBufferAttribute(a, ix ? ix.getX(i) : i); tri.b.fromBufferAttribute(a, ix ? ix.getX(i + 1) : i + 1); tri.c.fromBufferAttribute(a, ix ? ix.getX(i + 2) : i + 2);
      best = Math.min(best, tri.closestPointToPoint(L, q).distanceTo(L) * k);
    }
  }
  return best;
}
/**
 * `only` = an engine id or a list of them. `explode` = 0..1: how far the exploded view is open while checking; then only the
 * engine as it left the factory is built. Hoses, wires (also joined to each other) and badges are checked like the pipes.
 */
export async function run(only, explode = 0) {
  const { ENGINES } = await import('/src/data/engines.ts'), { buildCylinders } = await import('/src/sim/kinematics.ts');
  const { buildEngine3D } = await import('/src/scene/buildEngine3D.ts'), { buildRotary3D } = await import('/src/scene/buildRotary3D.ts'), { buildMotor3D } = await import('/src/scene/buildMotor3D.ts');
  const { buildTurbofan3D } = await import('/src/scene/buildTurbofan3D.ts'), { loadParts } = await import('/src/scene/parts.ts'), { createExplodedView } = await import('/src/scene/explodedView.ts');
  await loadParts();
  const out = [], P = new THREE.Vector3(), ids = only && [only].flat();
  let pipes = 0, badges = 0;
  for (const e of ENGINES) {
    if (ids && !ids.includes(e.id)) continue;
    for (const kind of e.electric || e.jet || explode ? [e.stockInduction] : ['NA', 'turbo', 'twin-turbo', 'quad-turbo', 'roots-sc', 'twin-screw-sc', 'centrifugal-sc']) {
      const ind = { kind, boostBar: 1 }, tag = `${e.id}/${kind}`, rig = (() => { try { return e.jet ? buildTurbofan3D(e) : e.electric ? buildMotor3D(e) : e.rotary ? buildRotary3D(e, ind) : buildEngine3D(e, buildCylinders(e), ind); } catch (x) { out.push(`${tag}: build failed, ${x}`); return null; } })();
      if (!rig) continue;
      let view;
      if (explode) { const host = new THREE.Group(); host.add(rig.root); view = createExplodedView(host); view.bind(rig.root); view.update({ explode, focus: 'full' }, 100); host.updateMatrixWorld(true); }
      rig.root.updateMatrixWorld(true);
      const meshes = []; rig.root.traverse(o => { if (o.geometry?.attributes.position?.array.some(v => !Number.isFinite(v))) out.push(`${tag}: NaN vertices in ${o.type}`); if (o.isMesh && o.geometry.attributes.position && !o.isInstancedMesh) { o.geometry.computeBoundingBox(); meshes.push({ o, box: o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld), inv: o.matrixWorld.clone().invert() }); } });
      for (const { o } of meshes) {
        const scale = new THREE.Vector3().setFromMatrixScale(o.matrixWorld).x;
        if (o.name === 'decal') {
          badges++; const a = o.geometry.attributes.position; P.set(0, 0, 0); for (let i = 0; i < 4; i++) P.add(q.fromBufferAttribute(a, i)); P.multiplyScalar(0.25).applyMatrix4(o.matrixWorld);
          const w = gap(P, meshes, m => m.o === o || m.o.name === 'decal', 0.1); if (w > 0.05) out.push(`${tag}: badge is ${(w * 100).toFixed(0)} mm off its part`);
        }
        const own = o.userData.pipes, list = own ?? (o.userData.pipe ? [o.userData.pipe] : []);
        for (const p of list) for (const end of ['a', 'b']) {
          if (end === 'a') pipes++;
          if (!p[end].toArray().every(Number.isFinite)) { out.push(`${tag}: NaN pipe`); continue; }
          if (p.open === end) continue;
          // a branch that ends in the loom it belongs to
          if (own?.some(w => w !== p && w.curve.getSpacedPoints(60).some((c, i, l) => { if (!i) return false; const s = new THREE.Line3(l[i - 1], c); return s.closestPointToPoint(p[end], true, q).distanceTo(p[end]) < w.rad + p.rad; }))) continue;
          P.copy(p[end]).applyMatrix4(o.matrixWorld);
          let best = gap(P, meshes, m => m.o === o, p.rad * scale * 3);
          if (best > p.rad * scale * 1.15 && meshes.some(m => m.o !== o && !m.o.userData.pipe && m.box.containsPoint(P) && inside(m, P))) best = 0;
          if (best > p.rad * scale * 1.15) out.push(`${tag}: end ${end} is ${(best / (p.rad * scale)).toFixed(2)} radii from any part, at ${p[end].toArray().map(v => v.toFixed(0))}, radius ${p.rad.toFixed(1)}`);
        }
      }
      view?.dispose(); rig.dispose();
    }
  }
  return { pipes, badges, problems: out };
}
