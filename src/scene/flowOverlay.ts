import * as THREE from 'three';
import type { CylinderGeom, EnginePreset, RotarySpec, SimState } from '../types/engine.ts';
import type { InspectOptions } from '../types/inspect.ts';
import { DEG } from '../sim/kinematics.ts';
import { rotorShaft } from '../sim/rotary.ts';
import { tagClip } from './clipPlane.ts';
import { buildFluids, type FluidPath } from './fluids.ts';

/** Everything in the millimetre frame of the engine group. `coolers` are drawn as outlines: the cars' radiators are not modelled. */
export interface FlowPlan { routes: FluidPath[]; coolers: { at: THREE.Vector3; size: THREE.Vector3 }[] }

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const COOL = new THREE.Color('#22d3ee'), WARM = new THREE.Color('#ffb454');

/** Air-cooled engines carry their fins, the mower its bare barrel; everything else has a water jacket. */
export const hasCoolant = (e: EnginePreset) => !e.look.finned && !e.verticalShaft && !e.jet;
/** Two-strokes burn their oil, the mower splashes it, and an electric motor has no pressure-fed bearings. */
export const hasPressureOil = (e: EnginePreset) => !e.electric && !e.twoStroke && !e.verticalShaft && !e.jet;

/** Down one row of a radiator and back to where the stream began. `up` is the engine frame's direction that points at the sky. */
function throughCooler(pts: THREE.Vector3[], at: THREE.Vector3, up: THREE.Vector3, across: THREE.Vector3, h: number, x: number): FluidPath {
  const row = at.clone().addScaledVector(across, x), end = pts[pts.length - 1];
  return { fluid: 'coolant', pts: [end.clone(), row.clone().addScaledVector(up, h / 2), row.addScaledVector(up, -h / 2), pts[0].clone()] };
}

/**
 * Piston engine: takes the pressure-fed circuits the builder already lays out and adds what they lack: the way back
 * through the radiator, the crank drillings to every big end and the feeds to the cam phasers.
 */
export function planPiston(o: {
  e: EnginePreset; cyls: CylinderGeom[]; paths: FluidPath[]; crank: THREE.Object3D; rowGap: number; zOf(row: number): number;
  /** Centres of the variable cam phasers. */ phasers?: { at: THREE.Vector3; parent?: THREE.Object3D }[];
  /** Water-to-air charge coolers: for each one, the coolant's way through it from union to union. */ chargeCoolers?: { pts: THREE.Vector3[]; parent?: THREE.Object3D }[];
}): FlowPlan {
  const { e } = o, B = e.boreMm, r = e.strokeMm / 2, routes: FluidPath[] = [], coolers: FlowPlan['coolers'] = [];
  const UP = V(0, 1, 0), ACROSS = V(1, 0, 0), W = 3 * B, H = 2.1 * B;
  const water = hasCoolant(e) ? o.paths.filter(p => p.fluid === 'coolant' && p.pts.length > 1) : [];
  // jackets start at the pump; the streams in the heads (or the jackets themselves) end at the thermostat
  const outlets = water.some(p => p.parent) ? water.filter(p => p.parent) : water, pump = water.find(p => !p.parent)?.pts[0];
  if (pump) {
    const front = Math.min(...water.flatMap(p => p.pts.map(q => q.z))), at = V(0, pump.y, front - 1.6 * B);
    routes.push(...water);
    outlets.forEach((p, i) => routes.push(throughCooler([pump, p.pts[p.pts.length - 1]], at, UP, ACROSS, H, ((i + 0.5) / outlets.length - 0.5) * W * 0.85)));
    coolers.push({ at, size: V(W, H, 0.22 * B) });
    const cac = o.chargeCoolers ?? [], low = at.clone().setZ(at.z - 0.4 * B);        // low-temperature radiator, in front of the main one
    cac.forEach((c, i) => routes.push({ fluid: 'coolant', ...c }, throughCooler(c.pts, low, UP, ACROSS, H * 0.7, ((i + 0.5) / cac.length - 0.5) * W * 0.6)));
    if (cac.length) coolers.push({ at: low, size: V(W * 0.8, H * 0.7, 0.15 * B) });
  }
  if (hasPressureOil(e)) {
    const oil = o.paths.filter(p => p.fluid === 'oil' && !p.gravity && p.pts.length > 1), ends = (parent?: THREE.Object3D) => oil.filter(p => p.parent === parent).flatMap(p => [p.pts[0], p.pts[p.pts.length - 1]]);
    routes.push(...oil);
    for (const c of o.cyls) {
      // main journal → crank web → big end, in the crank's own frame
      const z = o.zOf(c.row), x = r * Math.sin(c.pinDeg * DEG), y = r * Math.cos(c.pinDeg * DEG);
      routes.push({ fluid: 'oil', parent: o.crank, pts: [V(0, 0, z - o.rowGap / 2), V(x * 0.45, y * 0.45, z - o.rowGap * 0.22), V(x, y, z)] });
    }
    for (const { at, parent } of o.phasers ?? []) {
      const near = ends(parent).sort((a, b) => a.distanceToSquared(at) - b.distanceToSquared(at))[0];
      if (near) routes.push({ fluid: 'oil', parent, pts: [near.clone(), at.clone()] });
    }
  }
  return { routes, coolers };
}

/**
 * Wankel in the housing frame (spark plugs on +y, so +x is up once installed). Coolant runs through every housing along
 * the hot plug side and back along the ports; oil goes to the main bearings, then through the shaft into the rotors.
 */
export function planRotary(o: { g: RotarySpec; rotors: number; pitch: number; zOf(k: number): number; shaft: THREE.Object3D; outW: number; outH: number; /** pulley end of the shaft, signed */ frontZ: number }): FlowPlan {
  const { g, rotors: n, zOf, outW, outH } = o, R = g.genRadiusMm, f = Math.sign(o.frontZ) || 1, end = (n * o.pitch) / 2 + 10, routes: FluidPath[] = [];
  const UP = V(1, 0, 0), ACROSS = V(0, 1, 0), at = V(0, 0, o.frontZ + f * 3.2 * R), pump = V(0.3 * R, 0, o.frontZ + f * 20);
  for (const [i, s] of [-1, 1].entries()) {
    // mid-wall between the trochoid bore and the outer face
    const x = s * 0.42 * R, wall = R - g.eccMm, y = (outH + wall) / 2 + 2;
    const pts = [pump, V(x, y, f * end), V(x, y, -f * end), V(s * 0.9 * outW, 0, -f * (end + 6)), V(x, -y, -f * end), V(x, -y, f * end)];
    routes.push({ fluid: 'coolant', pts }, throughCooler(pts, at, UP, ACROSS, 2 * R, (i - 0.5) * 1.4 * R));
  }
  const gal = V(-0.8 * outW, -(outH + R - g.eccMm) / 2, 0), sump = -outW - 45;
  routes.push({ fluid: 'oil', pts: [V(sump, 0, 0), V(sump, 0, f * end * 0.8), V(-0.5 * outW, -0.2 * R, f * (end + 14)), gal.clone().setZ(f * end), gal.clone().setZ(-f * end)] });
  for (let k = 0; k <= n; k++) { const z = (k - n / 2) * o.pitch; routes.push({ fluid: 'oil', pts: [gal.clone().setZ(z), V(gal.x * 0.4, gal.y * 0.4, z), V(0, 0, z)] }); }
  for (let k = 0; k < n; k++) {
    const a = (rotorShaft(g, 0, k) - rotorShaft(g, 0, 0)) * DEG, z = zOf(k), x = Math.cos(a), y = Math.sin(a), E = g.eccMm;
    for (const s of [-1, 1]) routes.push({ fluid: 'oil', parent: o.shaft, pts: [V(0, 0, z + (s * o.pitch) / 2), V(E * x, E * y, z + s * o.pitch * 0.15), V((E + 0.3 * R) * x, (E + 0.3 * R) * y, z)] });
  }
  return { routes, coolers: [{ at, size: V(2 * R, 2.4 * R, 24) }] };
}

/** Electric drive units: radiator → inverter cold plate → spiral jacket round the stator → radiator. No oil circuit is drawn. */
export function planMotor(units: { x: number; stackMm: number; jacketR: number; inverterY: number }[]): FlowPlan {
  const routes: FluidPath[] = [], UP = V(0, 1, 0), ACROSS = V(0, 0, 1), TURNS = 4, N = 16;
  const at = V(Math.max(...units.map(u => u.x + u.jacketR)) + 260, 60, 0);
  units.forEach((u, i) => {
    const h = u.stackMm / 2, helix = (t: number) => V(u.x + u.jacketR * Math.sin(t * 2 * Math.PI), u.jacketR * Math.cos(t * 2 * Math.PI), -h + (u.stackMm * t) / TURNS);
    const plate = [V(u.x + 90, u.inverterY - 28, h), V(u.x - 60, u.inverterY - 28, h * 0.4), V(u.x - 60, u.inverterY - 28, -h * 0.6), helix(0)];
    routes.push({ fluid: 'coolant', pts: plate });
    // one route per turn: a stream is sampled at a fixed number of points
    for (let k = 0; k < TURNS; k++) routes.push({ fluid: 'coolant', pts: Array.from({ length: N + 1 }, (_, j) => helix(k + j / N)) });
    routes.push(throughCooler([plate[0], helix(TURNS)], at, UP, ACROSS, 260, ((i + 0.5) / units.length - 0.5) * 240));
  });
  return { routes, coolers: [{ at, size: V(30, 260, 340) }] };
}

/**
 * Animated coolant and oil on top of fluids.ts, added to the engine's millimetre group. `unit` = the engine's
 * characteristic size (bore, mm). Build it after the engine's bounding box has been measured: radiators stand outside it.
 */
export function createFlowOverlay(host: THREE.Object3D, plan: FlowPlan, e: EnginePreset, unit: number) {
  type Points = THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  const streams: { fluid: 'oil' | 'coolant'; flow: ReturnType<typeof buildFluids>; mat: THREE.PointsMaterial; size: number; by?: THREE.Object3D }[] = [];
  const length = (r: FluidPath) => r.pts.reduce((a, p, i) => a + (i ? p.distanceTo(r.pts[i - 1]) : 0), 0);
  const sound = plan.routes.filter(r => length(r) > 0.3 * unit);                       // also drops empty and NaN routes
  // where a moving part's circuit meets the engine's, a run of dots keeps the two joined when the exploded view parts them
  const ends = (r: FluidPath) => [r.pts[0], r.pts[r.pts.length - 1]], links: FluidPath[] = [];
  for (const r of sound) if (r.parent) for (const [k, p] of ends(r).entries()) {
    const meets = (q: FluidPath) => q.fluid === r.fluid && ends(q).some(x => x.distanceTo(p) < 1);
    if (sound.some(q => !q.parent && meets(q)) && !links.some(l => l.link!.by === r.parent && meets(l))) links.push({ fluid: r.fluid, pts: [p, p], link: { by: r.parent, back: k === 1, len: 2.5 * unit } });
  }
  const sets: { parent: THREE.Object3D; by?: THREE.Object3D; fluid: 'oil' | 'coolant'; routes: FluidPath[] }[] = [];
  for (const r of [...sound, ...links]) {
    const parent = r.parent ?? host, by = r.link?.by, s = sets.find(x => x.fluid === r.fluid && x.parent === parent && x.by === by);
    if (s) s.routes.push(r); else sets.push({ parent, by, fluid: r.fluid, routes: [r] });
  }
  for (const { parent, by, fluid, routes } of sets) {
    const flow = buildFluids(routes, unit, e.idle, e.redline, Math.abs(host.scale.x));
    const mat = (flow.group.children[0] as Points).material;
    if (fluid === 'coolant') tagClip(flow.group, 'casting');                            // the jackets go with the castings they run in
    flow.group.visible = false; parent.add(flow.group); streams.push({ fluid, flow, mat, size: mat.size, by });
  }
  const outline = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.6 }), radiators = new THREE.Group();
  if (streams.some(s => s.fluid === 'coolant')) for (const c of plan.coolers) {
    const box = new THREE.BoxGeometry(c.size.x, c.size.y, c.size.z), edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), outline);
    box.dispose(); edges.position.copy(c.at); radiators.add(edges);
  }
  tagClip(radiators, 'never'); radiators.visible = false; host.add(radiators);

  let beat = 0;
  /** `dt` = frame time; pause and slow motion are applied here. */
  const update = (s: SimState, o: Pick<InspectOptions, 'coolantFlow' | 'oilFlow'>, dt: number) => {
    // fluids.ts moves a dot by less than one path length per step up to here
    const h = s.paused || !(dt > 0) || !Number.isFinite(dt) ? 0 : Math.min(0.03, dt * s.timeScale);
    // an EV's pump is electric and runs whenever the car is on
    const rpm = e.electric ? (s.running ? 0.3 * e.redline : 0) : Math.min(s.rpm || 0, 1.1 * e.redline), speed = rpm / e.redline;
    if (rpm > 30) beat = (beat + h * 2 * Math.PI * (0.8 + 5 * speed)) % (2 * Math.PI);
    // the models run at 82 °C and top out near 96 °C (EVs at 100 °C)
    const warm = THREE.MathUtils.smoothstep(Number.isFinite(s.coolantC) ? s.coolantC : 20, 78, 96);
    outline.color.lerpColors(COOL, WARM, warm); radiators.visible = o.coolantFlow;
    for (const x of streams) {
      x.flow.group.visible = (x.fluid === 'oil' ? o.oilFlow : o.coolantFlow) && (!x.by || x.by.position.lengthSq() > 1);
      if (!x.flow.group.visible) continue;
      x.flow.update(rpm, h);
      if (x.fluid === 'coolant') x.mat.color.copy(outline.color);
      else { const p = 0.5 + 0.5 * Math.sin(beat); x.mat.size = x.size * (0.85 + 0.35 * p); x.mat.opacity = 0.65 + 0.3 * p; }
    }
  };
  const dispose = () => {
    for (const x of streams) { x.flow.group.removeFromParent(); x.flow.dispose(); }
    for (const l of radiators.children) (l as THREE.LineSegments).geometry.dispose();
    radiators.removeFromParent(); outline.dispose();
  };
  return { update, dispose };
}

