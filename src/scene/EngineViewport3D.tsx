import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { StarterKind, CylinderGeom, EnginePreset, InductionConfig, SimState, ViewOptions } from '../types/engine';
import type { InspectOptions } from '../types/inspect';
import { buildEngine3D, type EngineRig } from './buildEngine3D';
import { buildMotor3D } from './buildMotor3D';
import { buildRotary3D } from './buildRotary3D';
import { buildTurbofan3D } from './buildTurbofan3D';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { createClipPlane } from './clipPlane';
import { createExplodedView } from './explodedView';
import { CameraMove, frame } from './framing';
import { BLOOM_FROM, glow } from './hdr';
import { loadParts } from './parts';
import { onFrame } from '../sim/bus';
import { newMount, stepMount } from '../sim/mounts';

// exhaust metal colour by temperature: dark steel → dull cherry → orange → yellow-orange
const GLOW: [number, THREE.Color][] = [[450, new THREE.Color(0x000000)], [600, new THREE.Color(0x4a0800)], [780, new THREE.Color(0xb83200)], [920, new THREE.Color(0xff5a0a)]];
const glowAt = (t: number, out: THREE.Color) => {
  if (t <= GLOW[0][0]) return out.copy(GLOW[0][1]);
  for (let i = 1; i < GLOW.length; i++) if (t <= GLOW[i][0]) return out.copy(GLOW[i - 1][1]).lerp(GLOW[i][1], (t - GLOW[i - 1][0]) / (GLOW[i][0] - GLOW[i - 1][0]));
  return out.copy(GLOW[GLOW.length - 1][1]);
};
/** Metal gives off light steeply with heat: a dull cherry header does not bloom, an orange one does. */
const glowGain = (t: number) => 1 + 2.6 * THREE.MathUtils.smoothstep(t, 640, 900);
const BACKDROP = 0x0a0d12;
const COOL = new THREE.Color(0xa9cdd1), WARM = new THREE.Color(0xd99a52), tmpC = new THREE.Color(), tmpV = new THREE.Vector3();

/** Soft radial dot for flame and soot sprites. */
function puffTexture(inner: string, outer: string) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, inner); grd.addColorStop(1, outer);
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Vapour sprites per exhaust outlet. */
const WISPS = 7;

export type CameraPreset = 'iso' | 'front' | 'side' | 'top' | 'cyl' | 'cam' | 'starter';

interface Props {
  engine: EnginePreset; cyls: CylinderGeom[]; induction: InductionConfig; view: ViewOptions; inspect: InspectOptions; starter: StarterKind;
  activeCyl: number; camera: { preset: CameraPreset; nonce: number };
  onPickCylinder(i: number): void;
  /** The engine alone, filling the window: more room around it, and every swipe and wheel turn is the camera's. */
  clean: boolean;
}

const DAMPING = 0.08;   // orbit glide: share of the remaining motion taken per 1/60 s

export default function EngineViewport3D({ engine, cyls, induction, view, inspect, starter, activeCyl, camera, onPickCylinder, clean }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const ctx = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; controls: OrbitControls;
    /** Compile the new engine's shaders off the main thread; until then the last picture stays up and the page stays responsive. */
    warm(rig: EngineRig): void;
    /** Pose of the last camera preset for the view's present shape; gone once the user has moved the camera. */
    aim?(): { pos: THREE.Vector3; target: THREE.Vector3 };
    touch(): void;
    rig?: EngineRig; fly?: CameraMove; stage: THREE.Group;
    explode: ReturnType<typeof createExplodedView>; clip: ReturnType<typeof createClipPlane>;
    mount: THREE.Group; fx: THREE.Group; flames: THREE.Sprite[]; soot: THREE.Sprite[]; vapor: THREE.Sprite[];
  } | null>(null);
  const liveRef = useRef({ engine, cyls, view, inspect, clean });
  liveRef.current = { engine, cyls, view, inspect, clean };
  const pickRef = useRef(onPickCylinder);
  pickRef.current = onPickCylinder;

  // renderer / scene lifecycle
  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch { setFailed(true); return; }   // the rest of the app works without 3D
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.setAttribute('role', 'img');
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    // studio reflections: machined metal needs something to reflect or it reads as flat plastic
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment(), envTex = pmrem.fromScene(room, 0.04).texture; room.dispose();
    scene.environment = envTex;
    scene.environmentIntensity = 0.7;
    const fog = scene.fog = new THREE.Fog(BACKDROP, 14, 34);
    // drawn by a shader, so it is tone mapped the same with and without post-processing
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, uniforms: { base: { value: new THREE.Color(BACKDROP) } },
      vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = vec4( position.xy, 1.0, 1.0 ); }',
      fragmentShader: `varying vec2 vP; uniform vec3 base;
        void main() {
          float r = length( vP * vec2( 0.75, 0.9 ) - vec2( 0.0, 0.1 ) );
          gl_FragColor = vec4( base * mix( 3.4, 0.9, smoothstep( 0.0, 1.15, r ) ), 1.0 );
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    backdrop.frustumCulled = false; backdrop.renderOrder = -1000; scene.add(backdrop);
    const cam = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
    cam.position.set(6, 4, 7);
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = DAMPING;
    controls.addEventListener('start', () => { if (ctx.current) ctx.current.fly = ctx.current.aim = undefined; });   // the user takes over
    // in the one-column layout the page scrolls: vertical swipes and the wheel belong to it, until a click in the view hands the wheel over
    const page = matchMedia('(max-width: 1180px)');
    let engaged = false, seen = true;
    const touch = () => { renderer.domElement.style.touchAction = page.matches && !liveRef.current.clean ? 'pan-y' : 'none'; };
    const engage = () => { engaged = true; }, release = () => { engaged = false; };
    const wheel = (ev: WheelEvent) => { controls.enableZoom = liveRef.current.clean || !page.matches || engaged || ev.ctrlKey; };
    const twoFingers = () => { controls.enableZoom = true; };
    touch(); page.addEventListener('change', touch);
    el.addEventListener('pointerdown', engage); el.addEventListener('pointerleave', release);
    el.addEventListener('wheel', wheel, { capture: true, passive: true }); el.addEventListener('touchstart', twoFingers, { capture: true, passive: true });
    const io = new IntersectionObserver(es => { seen = es[es.length - 1].isIntersecting; }, { rootMargin: '200px' });
    io.observe(el);
    scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x141210, 0.35));
    const key = new THREE.DirectionalLight(0xe6efff, 2.6); key.position.set(4, 9, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 30 });
    // slate-blue rim from behind parts dark castings from the backdrop; a dim warm bounce keeps the pan and crank readable from below
    const rim = new THREE.DirectionalLight(0x6f9bd6, 2.2); rim.position.set(-6, 4, -6);
    const fill = new THREE.DirectionalLight(0xffd6a8, 0.55); fill.position.set(-2, -6, 4);
    scene.add(key, rim, fill);
    // elastic engine mounts: the whole engine (and its pick targets) hangs from this group
    const mount = new THREE.Group(), fx = new THREE.Group(), stage = new THREE.Group();     // stage: the stand, which stays put
    scene.add(mount, fx, stage);
    const flameMat = new THREE.SpriteMaterial({ map: puffTexture('rgba(255,244,224,1)', 'rgba(255,107,26,0)'), color: new THREE.Color(3.5, 2.2, 1.3), toneMapped: false, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    // each wisp fades on its own, so each has its own material; dim enough to stay far below the bloom threshold
    const wispTex = puffTexture('rgba(214,220,228,0.5)', 'rgba(214,220,228,0)');
    const sootMat = new THREE.SpriteMaterial({ map: puffTexture('rgba(18,18,18,0.9)', 'rgba(18,18,18,0)'), depthWrite: false, transparent: true });
    const explode = createExplodedView(mount), clip = createClipPlane(mount, renderer, [explode.materials[0]], [explode.materials[1]]);
    let cold: EngineRig | undefined;
    const warm = (rig: EngineRig) => {
      cold = rig;
      const done = () => { if (cold === rig && ctx.current) { cold = undefined; fit(); } };
      const to = renderer.getRenderTarget();
      renderer.setRenderTarget(liveRef.current.view.bloom ? composer.readBuffer : null);     // shaders differ between the bloom chain and the bare canvas
      const ready = renderer.compileAsync(scene, cam); renderer.setRenderTarget(to);
      ready.then(done, done);
    };
    ctx.current = { warm, touch, renderer, scene, cam, controls, explode, clip, mount, fx, stage, flames: [], soot: [], vapor: [] };
    const mnt = newMount();
    let wispT = 0, hazeT = 0;

    // scene in linear HDR with 4× MSAA → bloom on what glows → tone mapping. Without bloom the scene goes straight to the canvas.
    const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    composer.setPixelRatio(renderer.getPixelRatio());
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.35, 0.25, BLOOM_FROM);
    composer.addPass(new RenderPass(scene, cam)); composer.addPass(bloom); composer.addPass(new OutputPass());
    const draw = () => { if (liveRef.current.view.bloom) composer.render(); else renderer.render(scene, cam); };

    const fit = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h || cold) return;                    // a hidden panel, or shaders on their way: keep the last buffers
      renderer.setSize(w, h, false); composer.setSize(w, h);
      renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
      const c = ctx.current, shape = cam.aspect; cam.aspect = w / h; cam.updateProjectionMatrix();
      if (c?.aim && !c.fly && Math.abs(shape - cam.aspect) > 1e-3) { const v = c.aim(); cam.position.copy(v.pos); controls.target.copy(v.target); controls.update(); }
      draw();                                          // resizing clears the canvas: fill it before the browser paints
    };
    const ro = new ResizeObserver(fit);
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
        c.rig.stand.flex(c.mount);
        clip.update(L.inspect);
        // heat: glowing headers / turbine, charge-pipe tint, overrun flames and diesel soot at the outlets
        const th = c.rig.thermal;
        if (th) {
          for (const mat of th.hot) {
            glowAt(s.headerC - (mat.userData.cooler ?? 0), tmpC);         // the downpipe runs cooler than the header
            mat.userData.base ??= mat.emissive.clone();
            mat.emissive.copy(mat.userData.base).add(tmpC.multiplyScalar(glowGain(s.headerC - (mat.userData.cooler ?? 0))));
          }
          const warm = Math.min(1, Math.max(0, (s.chargeC - 30) / 60));
          for (const mat of th.charge) {
            mat.userData.base ??= mat.color.clone();
            mat.color.copy(mat.userData.base).lerp(tmpC.copy(COOL).lerp(WARM, warm), 0.45);
          }
          if (c.flames.length !== th.tips.length) {
            for (const sp of [...c.flames, ...c.soot, ...c.vapor]) c.fx.remove(sp);
            for (const sp of c.vapor) sp.material.dispose();
            c.vapor = th.tips.flatMap(() => Array.from({ length: WISPS }, () => new THREE.Sprite(new THREE.SpriteMaterial({ map: wispTex, color: 0x9aa3ad, depthWrite: false, transparent: true }))));
            c.flames = th.tips.map(() => new THREE.Sprite(flameMat));
            c.soot = th.tips.map(() => new THREE.Sprite(sootMat));
            if (th.tips.length) c.fx.add(...c.flames, ...c.soot, ...c.vapor);
          }
          const big = Math.max(c.rig.size.x, c.rig.size.y, c.rig.size.z);
          if (!s.paused) { wispT += dt * Math.max(0.05, s.timeScale); hazeT += dt * Math.max(0.05, s.timeScale) * (0.5 + 1.3 * s.throttle) * (1 + 0.6 * Math.sin(wispT * 9)); }
          for (let i = 0; i < th.tips.length; i++) {
            th.tips[i].getWorldPosition(tmpV);
            const f = c.flames[i], sm = c.soot[i];
            f.visible = s.flame > 0.05 && L.view.piping;
            f.position.copy(tmpV); f.scale.setScalar(big * 0.16 * s.flame * (0.7 + 0.5 * Math.random()));
            sm.visible = s.soot > 0.05 && L.view.piping;
            sm.position.set(tmpV.x, tmpV.y + big * 0.08 * s.soot, tmpV.z);
            sm.scale.setScalar(big * 0.22 * s.soot);
            sm.material.opacity = 0.8 * s.soot;
            // condensation: wisps leave the pipe with the exhaust, then slow down, rise, spread and thin out
            const out = Math.sign(tmpV.x) || 1, haze = L.engine.glow && s.rpm > 300 ? (s.running ? 0.45 + 0.75 * s.throttle : 0.3) : 0, mist = Math.max(s.vapor, haze), steam = L.view.piping && mist > 0.02;
            for (let j = 0; j < WISPS; j++) {
              const p = c.vapor[i * WISPS + j]; p.visible = steam; if (!steam) continue;
              p.material.color.set(haze ? 0xb4cbf5 : 0x9aa3ad);
              // nitro and castor oil never burn clean: blue-white puffs that leave faster the wider the carb is open
              const a = (haze ? hazeT + j / WISPS : wispT * 0.42 + j / WISPS + i * 0.13) % 1, sway = Math.sin(j * 2.6 + wispT * 0.9) * 0.05 * a;
              p.position.set(tmpV.x + big * (out * 0.16 * Math.sqrt(a) + sway), tmpV.y + big * 0.34 * a * a + big * 0.02 * a, tmpV.z + big * (0.08 * a + sway * 0.6));
              p.scale.setScalar(big * (0.05 + 0.26 * a));
              p.material.opacity = 0.42 * mist * Math.min(1, a * 8) * (1 - a) ** 1.6; p.material.rotation = j + a;
            }
          }
        }
      }
      if (c.fly) {
        if (c.fly.step(dt, cam.position, controls.target)) c.fly = undefined;
      }
      controls.dampingFactor = 1 - (1 - DAMPING) ** (dt * 60);                 // the same glide at any refresh rate
      controls.update();
      // an exploded engine is viewed from further away: the fog keeps behind it
      fog.near = Math.max(14, cam.position.distanceTo(controls.target) + 8); fog.far = fog.near + 20;
      if (seen && !cold) draw();
    });
    return () => {
      off(); ro.disconnect(); io.disconnect(); controls.dispose(); page.removeEventListener('change', touch);
      el.removeEventListener('pointerdown', engage); el.removeEventListener('pointerleave', release);
      el.removeEventListener('wheel', wheel, { capture: true }); el.removeEventListener('touchstart', twoFingers, { capture: true });
      explode.dispose(); clip.dispose(); ctx.current?.rig?.dispose();
      for (const sp of ctx.current?.vapor ?? []) sp.material.dispose(); wispTex.dispose();
      for (const m of [flameMat, sootMat]) { m.map!.dispose(); m.dispose(); }
      for (const p of composer.passes) p.dispose(); composer.dispose();
      backdrop.geometry.dispose(); backdrop.material.dispose();
      key.dispose(); envTex.dispose(); pmrem.dispose(); renderer.dispose(); el.removeChild(renderer.domElement);
      ctx.current = null;
    };
  }, []);

  // Blender parts: build once they arrive (or once loading gives up, with the procedural stand-ins)
  const [partsReady, setPartsReady] = useState(false), framed = useRef(false);
  useEffect(() => { loadParts().then(() => setPartsReady(true)); }, []);

  // (re)build engine when preset or induction changes
  useEffect(() => {
    const c = ctx.current;
    if (!partsReady || !c) return;
    c.explode.bind(null); c.clip.bind(null);
    if (c.rig) { c.mount.remove(c.rig.root); c.stage.remove(c.rig.stand.group); c.rig.dispose(); }
    c.rig = engine.jet ? buildTurbofan3D(engine) : engine.electric ? buildMotor3D(engine) : engine.rotary ? buildRotary3D(engine, induction) : buildEngine3D(engine, cyls, induction, starter);
    c.mount.add(c.rig.root); c.stage.add(c.rig.stand.group);
    for (const m of c.rig.thermal?.hot ?? []) glow(m);
    c.rig.setView(view); c.rig.stand.setGrid(!clean);
    c.rig.setActive(activeCyl);
    c.explode.bind(c.rig.root, c.rig.stand.group); c.clip.bind(c.rig.root, c.rig.size, c.rig.centre);
    c.warm(c.rig);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, cyls, induction, starter, partsReady]);

  useEffect(() => { ctx.current?.renderer.domElement.setAttribute('aria-label', `3D model of the ${engine.name}`); }, [engine]);
  useEffect(() => { ctx.current?.rig?.setView(view); }, [view]);
  useEffect(() => { ctx.current?.touch(); ctx.current?.rig?.stand.setGrid(!clean); }, [clean]);
  useEffect(() => { ctx.current?.rig?.setActive(activeCyl); }, [activeCyl]);

  // camera presets fly smoothly; first build snaps to iso
  useEffect(() => {
    const c = ctx.current;
    if (!c?.rig) return;
    const aim = () => {
    const { size, centre } = c.rig!, el = host.current!, aspect = el.clientWidth / Math.max(1, el.clientHeight);
    // the clean scene leaves space around the engine; an upright phone has none to give away
    const fill = !clean ? 0.8 : aspect < 1 ? 0.88 : 0.62;
    const target = centre.clone(), pos = new THREE.Vector3(), dir = new THREE.Vector3();
    const from = (x: number, y: number, z: number) => frame(c.rig!.stand.outline, centre, dir.set(x, y, z).normalize(), c.cam.fov, aspect, fill, pos, target);
    switch (camera.preset) {
      case 'front': from(0, 0.09, 1); break;
      case 'side': from(1, 0.13, 0); break;
      case 'top': from(0.0008, 1, 0.008); break;
      case 'cyl': {
        const d = Math.max(size.x, size.y, size.z) * 1.4 * Math.max(1, 1.15 / aspect);
        c.rig!.cylinderWorld(activeCyl, target);
        pos.copy(target).add(new THREE.Vector3(d * 0.32, d * 0.12, d * 0.38));
        break;
      }
      case 'starter': { const v = c.rig!.starterView?.(); if (v) { target.copy(v.target); pos.copy(v.pos); } else from(0.75, 0.5, 0.85); break; }
      case 'cam': { const v = c.rig!.camView?.(activeCyl); if (v) { target.copy(v.target); pos.copy(v.pos); break; } }
      // falls through: engines without camshafts use the iso view
      default: from(0.75, 0.5, 0.85);
    }
    return { pos, target };
    };
    const { pos, target } = aim(); c.aim = aim;
    // the first engine is framed at once, and so is every move for people who prefer less motion
    if (!framed.current || matchMedia('(prefers-reduced-motion: reduce)').matches) { framed.current = true; c.fly = undefined; c.cam.position.copy(pos); c.controls.target.copy(target); return; }
    c.fly = new CameraMove(c.cam.position.clone(), c.controls.target.clone(), pos, target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, engine, partsReady]);

  return <div ref={host} className="viewport3d">{failed && <p className="no-3d" role="status">This browser cannot show the 3D engine, because WebGL is off or not supported. The cutaway, dyno and controls still work.</p>}</div>;
}
