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
export async function run(only) {
  const { ENGINES } = await import('/src/data/engines.ts'), { buildCylinders } = await import('/src/sim/kinematics.ts');
  const { buildEngine3D } = await import('/src/scene/buildEngine3D.ts'), { buildRotary3D } = await import('/src/scene/buildRotary3D.ts'), { loadParts } = await import('/src/scene/parts.ts');
  await loadParts();
  const tri = new THREE.Triangle(), q = new THREE.Vector3(), out = [], P = new THREE.Vector3();
  let pipes = 0;
  for (const e of ENGINES) {
    if (e.electric || (only && e.id !== only)) continue;
    for (const kind of ['NA', 'turbo', 'twin-turbo', 'quad-turbo', 'roots-sc', 'twin-screw-sc', 'centrifugal-sc']) {
      const ind = { kind, boostBar: 1 }, rig = (() => { try { return e.rotary ? buildRotary3D(e, ind) : buildEngine3D(e, buildCylinders(e), ind); } catch (x) { out.push(`${e.id}/${kind}: build failed, ${x}`); return null; } })();
      if (!rig) continue;
      rig.root.updateMatrixWorld(true);
      const meshes = []; rig.root.traverse(o => { if (o.geometry?.attributes.position?.array.some(v => !Number.isFinite(v))) out.push(`${e.id}/${kind}: NaN vertices in ${o.type}`); if (o.isMesh && o.geometry.attributes.position && !o.isInstancedMesh) { o.geometry.computeBoundingBox(); meshes.push({ o, box: o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld), inv: o.matrixWorld.clone().invert() }); } });
      for (const { o } of meshes) {
        const p = o.userData.pipe; if (!p) continue; pipes++;
        const scale = new THREE.Vector3().setFromMatrixScale(o.matrixWorld).x;
        if (![p.a.x, p.a.y, p.a.z, p.b.x, p.b.y, p.b.z].every(Number.isFinite)) out.push(`${e.id}/${kind}: NaN pipe`);
        for (const end of ['a', 'b']) {
          if (p.open === end) continue;
          P.copy(p[end]).applyMatrix4(o.matrixWorld);
          let best = Infinity;
          for (const m of meshes) {
            if (m.o === o || m.box.distanceToPoint(P) > Math.min(best, p.rad * scale * 3)) continue;
            const g = m.o.geometry, a = g.attributes.position, ix = g.index, L = P.clone().applyMatrix4(m.inv), k = new THREE.Vector3().setFromMatrixScale(m.o.matrixWorld).x;
            for (let i = 0, n = ix ? ix.count : a.count; i < n; i += 3) {
              tri.a.fromBufferAttribute(a, ix ? ix.getX(i) : i); tri.b.fromBufferAttribute(a, ix ? ix.getX(i + 1) : i + 1); tri.c.fromBufferAttribute(a, ix ? ix.getX(i + 2) : i + 2);
              best = Math.min(best, tri.closestPointToPoint(L, q).distanceTo(L) * k);
            }
          }
          if (best > p.rad * scale * 1.15 && meshes.some(m => m.o !== o && !m.o.userData.pipe && m.box.containsPoint(P) && inside(m, P))) best = 0;
          if (best > p.rad * scale * 1.15) out.push(`${e.id}/${kind}: end ${end} is ${(best / (p.rad * scale)).toFixed(2)} radii from any part, at ${p[end].toArray().map(v => v.toFixed(0))}`);
        }
      }
      rig.dispose();
    }
  }
  return { pipes, problems: out };
}
