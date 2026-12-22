import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { CylinderGeom, EnginePreset, InductionConfig, SimState, ViewOptions } from '../types/engine';
import type { InspectOptions } from '../types/inspect';
import { buildEngine3D, type EngineRig } from './buildEngine3D';
import { buildMotor3D } from './buildMotor3D';
import { buildRotary3D } from './buildRotary3D';
import { createClipPlane } from './clipPlane';
import { createExplodedView } from './explodedView';
import { loadParts } from './parts';
import { onFrame } from '../sim/bus';
import { newMount, stepMount } from '../sim/mounts';

// exhaust metal colour by temperature: dark steel → dull cherry → orange → yellow-orange
const GLOW: [number, THREE.Color][] = [[450, new THREE.Color(0x000000)], [600, new THREE.Color(0x4a0800)], [780, new THREE.Color(0xb83200)], [920, new THREE.Color(0xff8a1a)]];
const glowAt = (t: number, out: THREE.Color) => {
  if (t <= GLOW[0][0]) return out.copy(GLOW[0][1]);
  for (let i = 1; i < GLOW.length; i++) if (t <= GLOW[i][0]) return out.copy(GLOW[i - 1][1]).lerp(GLOW[i][1], (t - GLOW[i - 1][0]) / (GLOW[i][0] - GLOW[i - 1][0]));
  return out.copy(GLOW[GLOW.length - 1][1]);
};
const COOL = new THREE.Color(0xa9cdd1), WARM = new THREE.Color(0xd99a52), tmpC = new THREE.Color(), tmpV = new THREE.Vector3();

/** Soft radial dot for flame and soot sprites. */
function puffTexture(inner: string, outer: string) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, inner); grd.addColorStop(1, outer);
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export type CameraPreset = 'iso' | 'front' | 'side' | 'top' | 'cyl' | 'cam';

interface Props {
  engine: EnginePreset; cyls: CylinderGeom[]; induction: InductionConfig; view: ViewOptions; inspect: InspectOptions;
  activeCyl: number; camera: { preset: CameraPreset; nonce: number };
  onPickCylinder(i: number): void;
}

export default function EngineViewport3D({ engine, cyls, induction, view, inspect, activeCyl, camera, onPickCylinder }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; controls: OrbitControls;
    rig?: EngineRig; fly?: { pos: THREE.Vector3; target: THREE.Vector3 };
    explode: ReturnType<typeof createExplodedView>; clip: ReturnType<typeof createClipPlane>;
    mount: THREE.Group; fx: THREE.Group; flames: THREE.Sprite[]; soot: THREE.Sprite[];
  } | null>(null);
  const liveRef = useRef({ engine, cyls, view, inspect });
  liveRef.current = { engine, cyls, view, inspect };
  const pickRef = useRef(onPickCylinder);
  pickRef.current = onPickCylinder;

  // renderer / scene lifecycle
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    // studio reflections: machined metal needs something to reflect or it reads as flat plastic
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment(), envTex = pmrem.fromScene(room, 0.04).texture; room.dispose();
    scene.environment = envTex;
    scene.environmentIntensity = 0.55;
    const fog = scene.fog = new THREE.Fog(0x080808, 14, 34);
    const cam = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
    cam.position.set(6, 4, 7);
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x0a0d12, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 2.6); key.position.set(4, 9, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 30 });
    const rim = new THREE.DirectionalLight(0xfff1e0, 0.9); rim.position.set(-6, 3, -5);
    const fill = new THREE.DirectionalLight(0xffd6a8, 0.6); fill.position.set(-3, -4, 6);
    scene.add(key, rim, fill);
    // elastic engine mounts: the whole engine (and its pick targets) hangs from this group
    const mount = new THREE.Group(), fx = new THREE.Group();
    scene.add(mount, fx);
    const flameMat = new THREE.SpriteMaterial({ map: puffTexture('rgba(255,244,224,1)', 'rgba(255,107,26,0)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const sootMat = new THREE.SpriteMaterial({ map: puffTexture('rgba(18,18,18,0.9)', 'rgba(18,18,18,0)'), depthWrite: false, transparent: true });
    const explode = createExplodedView(mount), clip = createClipPlane(mount, renderer, [explode.materials[0]], [explode.materials[1]]);
    ctx.current = { renderer, scene, cam, controls, explode, clip, mount, fx, flames: [], soot: [] };
    const mnt = newMount();

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
      cam.aspect = w / Math.max(1, h); cam.updateProjectionMatrix();
    });
    ro.observe(el);

    // click (not drag) to inspect a cylinder
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    let down = { x: 0, y: 0 };
    const onDown = (ev: PointerEvent) => { down = { x: ev.clientX, y: ev.clientY }; };
    const onUp = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 4 || !ctx.current?.rig) return;
      const rc = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - rc.left) / rc.width) * 2 - 1, -((ev.clientY - rc.top) / rc.height) * 2 + 1);
      ray.setFromCamera(ndc, cam);
      const hit = ray.intersectObjects(ctx.current.rig.pickables, false).find(h => !clip.hides(h));
      if (hit) pickRef.current(hit.object.userData.cyl);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    const off = onFrame((s: SimState, dt: number) => {
      const c = ctx.current!, L = liveRef.current;
      // the builders pose the parts as assembled; the exploded view lifts them off that pose and puts them back next frame
      explode.restore(); c.rig?.update(s, dt); explode.update(L.inspect, dt); c.rig?.inspect(s, L.inspect, dt);
      if (c.rig) {
        // mount flex: torque twist + firing ripple + unbalanced shake
        const m = stepMount(mnt, s, L.engine, L.cyls, dt), on = L.view.mountFlex ? 1 : 0;
        c.mount.rotation.set(m.pitch * on, 0, m.roll * on);
        c.mount.position.y = m.lift * on * c.rig.size.y;
        clip.update(L.inspect);
        // heat: glowing headers / turbine, charge-pipe tint, overrun flames and diesel soot at the outlets
        const th = c.rig.thermal;
        if (th) {
          for (const mat of th.hot) {
            glowAt(s.headerC - (mat.userData.cooler ?? 0), tmpC);         // the downpipe runs cooler than the header
            mat.userData.base ??= mat.emissive.clone();
            mat.emissive.copy(mat.userData.base).add(tmpC);
          }
          const warm = Math.min(1, Math.max(0, (s.chargeC - 30) / 60));
          for (const mat of th.charge) {
            mat.userData.base ??= mat.color.clone();
            mat.color.copy(mat.userData.base).lerp(tmpC.copy(COOL).lerp(WARM, warm), 0.45);
          }
          if (c.flames.length !== th.tips.length) {
            for (const sp of [...c.flames, ...c.soot]) c.fx.remove(sp);
            c.flames = th.tips.map(() => new THREE.Sprite(flameMat));
            c.soot = th.tips.map(() => new THREE.Sprite(sootMat));
            c.fx.add(...c.flames, ...c.soot);
          }
          const big = Math.max(c.rig.size.x, c.rig.size.y, c.rig.size.z);
          for (let i = 0; i < th.tips.length; i++) {
            th.tips[i].getWorldPosition(tmpV);
            const f = c.flames[i], sm = c.soot[i];
            f.visible = s.flame > 0.05 && L.view.piping;
            f.position.copy(tmpV); f.scale.setScalar(big * 0.16 * s.flame * (0.7 + 0.5 * Math.random()));
            sm.visible = s.soot > 0.05 && L.view.piping;
            sm.position.set(tmpV.x, tmpV.y + big * 0.08 * s.soot, tmpV.z);
            sm.scale.setScalar(big * 0.22 * s.soot);
            sm.material.opacity = 0.8 * s.soot;
          }
        }
      }
      if (c.fly) {
        const k = Math.min(1, dt * 4);
        cam.position.lerp(c.fly.pos, k);
        controls.target.lerp(c.fly.target, k);
        if (cam.position.distanceTo(c.fly.pos) < 0.01) c.fly = undefined;
      }
      controls.update();
      // an exploded engine is viewed from further away: the fog keeps behind it
      fog.near = Math.max(14, cam.position.distanceTo(controls.target) + 8); fog.far = fog.near + 20;
      renderer.render(scene, cam);
    });
    return () => {
      off(); ro.disconnect(); controls.dispose();
      explode.dispose(); clip.dispose(); ctx.current?.rig?.dispose();
      for (const m of [flameMat, sootMat]) { m.map!.dispose(); m.dispose(); }
      key.dispose(); envTex.dispose(); pmrem.dispose(); renderer.dispose(); el.removeChild(renderer.domElement);
      ctx.current = null;
    };
  }, []);

  // Blender parts: build once they arrive (or once loading gives up, with the procedural stand-ins)
  const [partsReady, setPartsReady] = useState(false), framed = useRef(false);
  useEffect(() => { loadParts().then(() => setPartsReady(true)); }, []);

  // (re)build engine when preset or induction changes
  useEffect(() => {
    if (!partsReady) return;
    const c = ctx.current!;
    c.explode.bind(null); c.clip.bind(null);
    if (c.rig) { c.mount.remove(c.rig.root); c.rig.dispose(); }
    c.rig = engine.electric ? buildMotor3D(engine) : engine.rotary ? buildRotary3D(engine, induction) : buildEngine3D(engine, cyls, induction);
    c.mount.add(c.rig.root);
    c.rig.setView(view);
    c.rig.setActive(activeCyl);
    c.explode.bind(c.rig.root); c.clip.bind(c.rig.root, c.rig.size, c.rig.centre);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, cyls, induction, partsReady]);

  useEffect(() => { ctx.current?.rig?.setView(view); }, [view]);
  useEffect(() => { ctx.current?.rig?.setActive(activeCyl); }, [activeCyl]);

  // camera presets fly smoothly; first build snaps to iso
  useEffect(() => {
    const c = ctx.current!;
    if (!c.rig) return;
    const { size, centre } = c.rig;
    // portrait viewports need to back off so the engine's width still fits
    const d = (Math.max(size.x, size.y, size.z) * 1.3 + 0.4) * Math.max(1, 1.15 / (host.current!.clientWidth / Math.max(1, host.current!.clientHeight)));
    const target = centre.clone();
    const pos = new THREE.Vector3();
    switch (camera.preset) {
      case 'front': pos.set(centre.x, centre.y + d * 0.1, centre.z + d * 1.1); break;
      case 'side': pos.set(centre.x + d * 1.15, centre.y + d * 0.15, centre.z); break;
      case 'top': pos.set(centre.x + 0.001, centre.y + d * 1.2, centre.z + 0.01); break;
      case 'cyl': {
        c.rig.cylinderWorld(activeCyl, target);
        pos.copy(target).add(new THREE.Vector3(d * 0.32, d * 0.12, d * 0.38));
        break;
      }
      case 'cam': { const v = c.rig.camView?.(activeCyl); if (v) { target.copy(v.target); pos.copy(v.pos); break; } }
      // falls through: engines without camshafts use the iso view
      default: pos.set(centre.x + d * 0.75, centre.y + d * 0.5, centre.z + d * 0.85);
    }
    // nothing was framed until the first rig arrived: start there instead of flying in
    if (!framed.current) { framed.current = true; c.cam.position.copy(pos); c.controls.target.copy(target); return; }
    c.fly = { pos, target };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, engine, partsReady]);

  return <div ref={host} className="viewport3d" />;
}
