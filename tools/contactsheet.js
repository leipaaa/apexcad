// Dev check, run in the dev server's page: `(await import('/tools/contactsheet.js')).sheet(['s58','s85'], { mode: 'solid' })`.
// `dir` may be a list, one direction per picture; `at` = offset of the look-at point from the middle, as a fraction of the size; `clip` = { clipAxis, clipPos, clipInternals }.
// `prep({ st, e, ind, cyls, rig, i })` runs before the picture, to step the simulation to a moment of interest.
// Renders the named engines side by side over the app, for looking at many models in one screenshot.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
export async function sheet(ids, { mode = 'xray', block = 0.14, dir: dirs = [0.75, 0.5, 0.85], cols = 2, zoom = 1, s = {}, prep, explode = 0, focus = 'full', clip, at: ats, tune, starter, induction, w = 1200, h = 860 } = {}) {
  const { ENGINES } = await import('/src/data/engines.ts'), { buildCylinders } = await import('/src/sim/kinematics.ts'), { newSimState, stepPhysics } = await import('/src/sim/physics.ts');
  const { buildEngine3D } = await import('/src/scene/buildEngine3D.ts'), { buildRotary3D } = await import('/src/scene/buildRotary3D.ts'), { buildMotor3D } = await import('/src/scene/buildMotor3D.ts'), { buildTurbofan3D } = await import('/src/scene/buildTurbofan3D.ts'), { loadParts } = await import('/src/scene/parts.ts');
  const { createExplodedView } = await import('/src/scene/explodedView.ts'), { createClipPlane } = await import('/src/scene/clipPlane.ts');
  await loadParts();
  document.getElementById('sheet')?.remove();
  const host = Object.assign(document.createElement('canvas'), { id: 'sheet', width: w, height: h }); host.style.cssText = `position:fixed;left:0;top:0;width:100vw;height:auto;z-index:99;background:#111`;
  document.body.append(host); const g = host.getContext('2d');
  const rows = Math.ceil(ids.length / cols), cw = w / cols, ch = h / rows;
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setSize(cw, ch, false); r.setPixelRatio(1.5); r.toneMapping = THREE.ACESFilmicToneMapping; r.setClearColor('#141414');
  const env = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture, calls = {};
  ids.forEach((id, i) => {
    const dir = Array.isArray(dirs) && typeof dirs[0] !== 'number' ? dirs[i % dirs.length] : dirs;
    const e = ENGINES.find(x => x.id === id), cyls = buildCylinders(e), ind = induction ?? { kind: e.stockInduction, boostBar: e.stockBoostBar };
    const rig = e.jet ? buildTurbofan3D(e) : e.electric ? buildMotor3D(e) : e.rotary ? buildRotary3D(e, ind) : buildEngine3D(e, cyls, ind, starter);
    const st = newSimState(e); stepPhysics(st, e, ind, cyls, 0.004); Object.assign(st, s); for (let k = 0; k < 90; k++) rig.update(st, 0.02); prep?.({ st, e, ind, cyls, rig, i });
    rig.setView({ mode, block, gas: true, fluids: true, valvetrain: true, piping: true, wiring: true, stand: false, mountFlex: false });
    const sc = new THREE.Scene(); sc.environment = env; sc.environmentIntensity = 0.55; const host = new THREE.Group(); host.add(rig.root); sc.add(host, new THREE.HemisphereLight(0xffffff, 0x0a0d12, 0.5));
    const ex = createExplodedView(host), cp = createClipPlane(host, r); ex.bind(rig.root); cp.bind(rig.root, rig.size, rig.centre); if (explode) { ex.update({ explode, focus }, 100); rig.inspect(st, { explode, focus }, 0); } if (clip) cp.update({ clip: true, clipFlip: false, clipInternals: true, ...clip });
    const key = new THREE.DirectionalLight(0xffffff, 2.6); key.position.set(4, 9, 5); sc.add(key);
    const cam = new THREE.PerspectiveCamera(38, cw / ch, 0.05, 200), cv = dir === 'cam' ? rig.camView?.(0) : dir === 'starter' ? rig.starterView?.() : null, d = (Math.max(rig.size.x, rig.size.y, rig.size.z) * 1.3 + 0.4) / zoom;
    if (cv) { cam.position.copy(cv.pos); cam.lookAt(cv.target); } else { cam.position.copy(rig.centre).add(new THREE.Vector3(...(typeof dir === 'string' ? [0.75, 0.5, 0.85] : dir)).multiplyScalar(d)); const c = rig.centre.clone(), at = Array.isArray(ats?.[0]) ? ats[i % ats.length] : ats; if (at) c.add(new THREE.Vector3(...at).multiply(rig.size)); cam.position.add(c).sub(rig.centre); cam.lookAt(c); }
    r.render(sc, cam); calls[id] = r.info.render.calls;
    g.drawImage(r.domElement, (i % cols) * cw, Math.floor(i / cols) * ch, cw, ch);
    g.fillStyle = '#fff'; g.font = '15px system-ui'; g.fillText(`${e.name} · ${ind.kind}`, (i % cols) * cw + 10, Math.floor(i / cols) * ch + 20);
    ex.dispose(); cp.dispose(); rig.dispose();
  });
  r.dispose();
  return calls;
}
