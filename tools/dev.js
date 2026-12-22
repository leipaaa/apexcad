// Dev helpers for the running app: `await import('/tools/dev.js')` puts pick / btn / fps on window.
const wait = ms => new Promise(r => setTimeout(r, ms));
Object.assign(globalThis, {
  wait,
  pick: async n => { document.querySelector('header button').click(); await wait(300); const c = [...document.querySelectorAll('.card')].find(c => c.textContent.includes(n)); c?.click(); await wait(2500); return c?.textContent; },
  btn: t => { const b = [...document.querySelectorAll('button,[role=radio]')].find(b => b.textContent.trim() === t || b.getAttribute('aria-label') === t); b?.click(); return !!b; },
  fps: async () => { let n = 0; const t = performance.now(); await new Promise(r => { const f = () => { n++; performance.now() - t > 2500 ? r() : requestAnimationFrame(f); }; f(); }); return +(n / 2.5).toFixed(1); },
});
const ph = await import('/src/sim/physics.ts'), cr = await import('/src/sim/cranking.ts'), dt = await import('/src/sim/drivetrain.ts');
/** For contact sheets: run a start (or `idle` it) for so many seconds, moving the model along. */
globalThis.from = (sec, { off = true, tune = {}, thr = 0 } = {}) => ({ st, e, ind, cyls, rig, i }) => {
  const t = { ...dt.defaultTune(e), ...tune }, T = Array.isArray(sec) ? sec[i] : sec;
  if (off) { cr.stopEngine(st); st.rpm = 0; if (st.jet) Object.assign(st.jet, { n1: 0, n2: 0, n3: 0, lit: 0, tgt: 25, duct: 0 }); cr.startEngine(st, e, t); }
  st.throttle = st.pedal = thr;
  for (let k = 0; k < T * 60; k++) { ph.tick(st, e, ind, cyls, 1 / 60, t); rig.update(st, 1 / 60); }
};
