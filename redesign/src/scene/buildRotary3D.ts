import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { EnginePreset, InductionConfig, SimState, ViewOptions } from '../types/engine';
import { PHASE_COLORS } from '../sim/kinematics';
import { isTurbo } from '../sim/dyno';
import { flankPoint, faceStroke, housingPoint, rotorPose, rotorShaft } from '../sim/rotary';
import type { EngineRig } from './buildEngine3D';
import { MM, tipAt } from './buildEngine3D';
import { turboAssembly } from './parts';

const D = Math.PI / 180;
const CH = 20;                                   // samples per chamber edge

/**
 * Wankel rotary in millimetres, housing frame +y = spark plugs, ports on −y; the whole unit is turned 90° so the
 * major axis stands vertical with the plugs on the left and the ports on the right, as it sits in the car.
 * Rotor housings + side plates (translucent in X-ray), rotors orbiting the eccentric shaft, chamber gas coloured by
 * stroke, twin leading/trailing plugs per rotor, intake plenum on top, exhaust into the turbos.
 */
export function buildRotary3D(e: EnginePreset, ind: InductionConfig): EngineRig {
  const g = e.rotary!, R = g.genRadiusMm, E = g.eccMm, W = g.widthMm, n = e.cylinders;
  const root = new THREE.Group(), unit = new THREE.Group();
  unit.scale.setScalar(MM); unit.rotation.z = Math.PI / 2; root.add(unit);
  const own: THREE.Material[] = [];
  const std = (color: string, rough: number, metal: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }); own.push(m); return m;
  };
  const housingMat = std('#a7a8a4', 0.5, 0.7, { transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
  const plateMat = std('#4f514f', 0.6, 0.5, { transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide });
  const rotorMat = std('#6f7175', 0.35, 0.85);
  const steel = std('#c9c9c9', 0.25, 0.9);
  const dark = std('#1a1a1a', 0.5, 0.3);
  const hot = std('#8a5a3c', 0.45, 0.7);
  const plenumMat = std(e.look.plenum, 0.5, 0.45);
  const plugGlow = std('#2a2a2a', 0.4, 0.3, { emissive: new THREE.Color('#FFB020'), emissiveIntensity: 0 });

  const pitch = W + 22, zOf = (k: number) => (k - (n - 1) / 2) * pitch;
  const outW = R + E + 34, outH = R - E + 48;
  const outline = () => {
    const s = new THREE.Shape(), rr = 26;
    s.moveTo(-outW + rr, -outH); s.lineTo(outW - rr, -outH); s.quadraticCurveTo(outW, -outH, outW, -outH + rr);
    s.lineTo(outW, outH - rr); s.quadraticCurveTo(outW, outH, outW - rr, outH); s.lineTo(-outW + rr, outH);
    s.quadraticCurveTo(-outW, outH, -outW, outH - rr); s.lineTo(-outW, -outH + rr); s.quadraticCurveTo(-outW, -outH, -outW + rr, -outH);
    return s;
  };
  // rotor housing: rounded block with the epitrochoid bore
  const hs = outline(), bore = new THREE.Path();
  for (let i = 0; i <= 180; i++) { const [x, y] = housingPoint(g, (i / 180) * Math.PI * 2); i ? bore.lineTo(x, y) : bore.moveTo(x, y); }
  hs.holes.push(bore);
  const housingGeo = new THREE.ExtrudeGeometry(hs, { depth: W, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -W / 2);
  const ps = outline(), shaftHole = new THREE.Path(); shaftHole.absarc(0, 0, 26, 0, Math.PI * 2, true); ps.holes.push(shaftHole);
  const plateGeo = new THREE.ExtrudeGeometry(ps, { depth: 20, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -10);
  const shell = new THREE.Group(); unit.add(shell);
  for (let k = 0; k < n; k++) { const h = new THREE.Mesh(housingGeo, housingMat); h.position.z = zOf(k); shell.add(h); }
  for (let k = 0; k <= n; k++) { const p = new THREE.Mesh(plateGeo, plateMat); p.position.z = zOf(k) - pitch / 2; shell.add(p); }

  // rotor (shape in its own frame: shaft angle 0 → centre (E,0), rotation 0)
  const p0 = rotorPose(g, 0), rs = new THREE.Shape();
  for (let i = 0; i < 3; i++) for (let j = 0; j < 16; j++) {
    const [x, y] = flankPoint(g, p0, i, j / 16); i || j ? rs.lineTo(x - p0.cx, y - p0.cy) : rs.moveTo(x - p0.cx, y - p0.cy);
  }
  const gearHole = new THREE.Path(); gearHole.absarc(0, 0, R * 0.36, 0, Math.PI * 2, true); rs.holes.push(gearHole);
  const rotorGeo = new THREE.ExtrudeGeometry(rs, { depth: W - 4, bevelEnabled: true, bevelSize: 1.5, bevelThickness: 1.5, bevelSegments: 2, curveSegments: 4 }).translate(0, 0, -(W - 4) / 2);
  const ringGeo = new THREE.TorusGeometry(R * 0.33, 5, 8, 48);
  const rotors: THREE.Group[] = [];
  for (let k = 0; k < n; k++) {
    const r = new THREE.Group(); r.position.z = zOf(k);
    r.add(new THREE.Mesh(rotorGeo, rotorMat), new THREE.Mesh(ringGeo, steel));
    unit.add(r); rotors.push(r);
  }
  // eccentric shaft with one lobe per rotor, front pulley, rear flywheel
  const shaft = new THREE.Group(); unit.add(shaft);
  const span = n * pitch + 240;
  shaft.add(new THREE.Mesh(new THREE.CylinderGeometry(21, 21, span, 24).rotateX(Math.PI / 2), steel));
  for (let k = 0; k < n; k++) {
    const lobe = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.3, R * 0.3, W - 10, 32).rotateX(Math.PI / 2), steel);
    lobe.position.set(E * Math.cos(k * Math.PI), E * Math.sin(k * Math.PI), zOf(k)); shaft.add(lobe);
  }
  const pulley = new THREE.Mesh(new THREE.CylinderGeometry(62, 62, 34, 40).rotateX(Math.PI / 2), dark); pulley.position.z = span / 2 - 40;
  const fly = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.95, R * 0.95, 16, 48).rotateX(Math.PI / 2), dark); fly.position.z = -span / 2 + 30;
  const notch = new THREE.Mesh(new THREE.BoxGeometry(8, 22, 36), steel); notch.position.set(0, 52, span / 2 - 40);
  shaft.add(pulley, fly, notch);

  // chamber gas: a strip between housing and rotor flank per face, front and back of each rotor, recoloured by stroke
  const gasGroup = new THREE.Group(); unit.add(gasGroup);
  const chambers: { geo: THREE.BufferGeometry; mat: THREE.MeshBasicMaterial; k: number; i: number }[] = [];
  const idx: number[] = [];
  for (let j = 0; j < CH - 1; j++) { const a = j * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, c, b, d, c); }
  for (let k = 0; k < n; k++) for (let i = 0; i < 3; i++) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(CH * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ color: '#888', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    own.push(mat);
    for (const zz of [-0.46, 0.46]) { const m = new THREE.Mesh(geo, mat); m.position.z = zOf(k) + zz * W; m.frustumCulled = false; gasGroup.add(m); }
    chambers.push({ geo, mat, k, i });
  }

  // spark plugs (leading + trailing) through the housing on the +y side
  const plugs: THREE.Mesh[][] = [];
  for (let k = 0; k < n; k++) {
    const pair: THREE.Mesh[] = [];
    for (const x of [-0.16 * R, 0.16 * R]) {
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 70, 12), plugGlow.clone()); own.push(pl.material as THREE.Material);
      pl.position.set(x, outH + 20, zOf(k)); shell.add(pl); pair.push(pl);
      const boot = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 40, 12), dark); boot.position.set(x, outH + 66, zOf(k)); shell.add(boot);
    }
    plugs.push(pair);
  }

  // intake: side-port runners from each side plate up to a plenum (world top); exhaust: peripheral port into the turbos
  const piping = new THREE.Group(); unit.add(piping);
  const tube = (pts: THREE.Vector3[], rad: number, m: THREE.Material) =>
    piping.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 32, rad, 12), m));
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const zs = Array.from({ length: n }, (_, k) => zOf(k));
  const plenumX = outW + 110, plenumY = -0.35 * R;
  const plen = new THREE.Mesh(new RoundedBoxGeometry(80, 90, n * pitch + 120, 4, 18), plenumMat); plen.position.set(plenumX, plenumY, 0); piping.add(plen);
  for (const z of zs) for (const s of [-1, 1]) tube([V(0.42 * R, -0.55 * R, z + s * (pitch / 2)), V(outW - 10, -0.5 * R, z + s * (pitch / 2 + 6)), V(plenumX - 30, plenumY, z + s * pitch * 0.3)], 13, plenumMat);
  const tb = new THREE.Mesh(new THREE.CylinderGeometry(34, 34, 50, 24).rotateX(Math.PI / 2), steel); tb.position.set(plenumX, plenumY, -(n * pitch) / 2 - 85); piping.add(tb);
  const turbo = isTurbo(ind.kind);
  const nT = !turbo ? 0 : ind.kind === 'turbo' ? 1 : 2;
  const exits = zs.map(z => { const [x, y] = housingPoint(g, -112 * D); return V(x, y, z); });
  const turbos: THREE.Object3D[] = [];
  const TB = 92, tx = -0.3 * R, ty = -outH - 115;           // turbos sized like a ~92 mm-bore engine's
  const comp = std('#b9bab6', 0.35, 0.75);
  const inlets: THREE.Vector3[] = [], tips: THREE.Object3D[] = [];
  for (let t = 0; t < nT; t++) {
    const c = V(tx, ty, nT === 1 ? 0 : (t - 0.5) * pitch * 1.25);
    const asm = turboAssembly(TB, { turbo: hot, compressor: comp, steel });
    asm.group.position.copy(c); piping.add(asm.group); turbos.push(asm.wheel);
    inlets.push(c.clone().add(V(0, 0.34 * TB, 0)));
    // downpipe off the turbine, charge pipe from the compressor up and over to the throttle body
    const dp = c.clone().add(V(0, 0, -0.2 * TB));
    tube([dp, dp.clone().add(V(-0.3 * TB, -0.2 * TB, -0.4 * TB)), dp.clone().add(V(-1.4 * TB, -0.5 * TB, -1.6 * TB))], 0.15 * TB, hot);
    tipAt(piping, dp.clone().add(V(-1.4 * TB, -0.5 * TB, -1.6 * TB)), tips);
    const co = c.clone().add(V(0, -0.36 * TB, 0.36 * TB));
    tube([co, co.clone().add(V(0, -0.5 * TB, 0.3 * TB)), V(plenumX + 60, plenumY - 60, -(n * pitch) / 2 - 200), V(plenumX, plenumY, -(n * pitch) / 2 - 110)], 0.13 * TB, comp);
  }
  exits.forEach((p, k) => {
    const out = p.clone().setLength(p.length() + 50);
    const to = inlets[Math.min(k, inlets.length - 1)];
    tube(to ? [p, out, out.clone().lerp(to, 0.5).add(V(0, 0, 0)), to] : [p, out, V(out.x - 40, out.y - 240, p.z), V(out.x - 60, out.y - 420, p.z + 200)], 0.15 * TB, hot);
  });
  if (!nT) tube([V(plenumX, plenumY, -(n * pitch) / 2 - 110), V(plenumX, plenumY, -(n * pitch) / 2 - 220)], 30, dark);

  // floor + grid
  const standGroup = new THREE.Group();
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(unit);
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  const floorY = box.min.y - size.y * 0.15;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.5 }));
  own.push(floor.material as THREE.Material);
  floor.position.set(centre.x, floorY, centre.z); floor.receiveShadow = true;
  const grid = new THREE.GridHelper(Math.max(size.x, size.z) * 4, 40, 0x2a2a2a, 0x181818); grid.position.set(centre.x, floorY, centre.z);
  standGroup.add(floor, grid); root.add(standGroup);
  root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.material !== housingMat && m.material !== plateMat) { m.castShadow = true; m.receiveShadow = true; } });

  let turboOmega = 0;
  const update = (s: SimState, dt: number) => {
    for (let k = 0; k < n; k++) {
      const sh = rotorShaft(s.theta, k), pose = rotorPose(g, sh);
      rotors[k].position.x = pose.cx; rotors[k].position.y = pose.cy; rotors[k].rotation.z = pose.a;
      // plug flash for the 25° after this rotor's compression TDC
      const since = (((s.theta - k * 180) % 360) + 360) % 360;
      for (const pl of plugs[k]) (pl.material as THREE.MeshStandardMaterial).emissiveIntensity = s.running && s.rpm > 50 && since < 25 ? 3 * (1 - since / 25) : 0;
    }
    shaft.rotation.z = rotorShaft(s.theta, 0) * D;
    for (const c of chambers) {
      const pose = rotorPose(g, rotorShaft(s.theta, c.k));
      const pos = c.geo.attributes.position.array as Float32Array;
      for (let j = 0; j < CH; j++) {
        const sj = j / (CH - 1);
        const [hx, hy] = housingPoint(g, pose.a + ((c.i + sj) * 2 * Math.PI) / 3);
        const [fx, fy] = flankPoint(g, pose, c.i, sj);
        pos.set([hx, hy, 0, fx, fy, 0], j * 6);
      }
      c.geo.attributes.position.needsUpdate = true;
      c.mat.color.set(PHASE_COLORS[faceStroke(pose, c.i).stroke]);
    }
    const sim = s.paused ? 0 : s.timeScale;
    const target = s.rpm < 50 ? 0 : 6 + 70 * s.boostBar + 30 * (s.rpm / e.redline);
    turboOmega += (target - turboOmega) * Math.min(1, dt * sim * (target > turboOmega ? 1.5 : 2.5));
    for (const w of turbos) w.rotation.z += turboOmega * dt * sim;
  };
  const setView = (v: ViewOptions) => {
    shell.visible = v.mode !== 'open';
    const solid = v.mode === 'solid';
    for (const m of [housingMat, plateMat]) { m.opacity = solid ? 1 : v.mode === 'wire' ? 0.04 : m === housingMat ? 0.14 : 0.1; m.depthWrite = solid; m.needsUpdate = true; }
    for (const m of own) if (m instanceof THREE.MeshStandardMaterial) m.wireframe = v.mode === 'wire';
    gasGroup.visible = v.gas;
    piping.visible = v.piping;
    standGroup.visible = v.stand;
  };
  return {
    root, pickables: [], size, centre,
    cylinderWorld: (i, out) => out.set(0, 0, zOf(Math.min(i, n - 1))).applyMatrix4(unit.matrixWorld),
    update, setView, setActive: () => {},
    thermal: { hot: hot instanceof THREE.MeshStandardMaterial ? [hot] : [], charge: comp instanceof THREE.MeshStandardMaterial ? [comp] : [], tips },
    dispose: () => {
      root.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
      for (const m of own) m.dispose();
    },
  };
}
