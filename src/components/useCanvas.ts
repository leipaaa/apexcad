import { useEffect, useRef } from 'react';
import type { SimState } from '../types/engine';
import { onFrame } from '../sim/bus';

/** High-DPI canvas whose draw function runs on the shared sim frame. Draw receives CSS-pixel width/height. */
export function useCanvas(draw: (g: CanvasRenderingContext2D, w: number, h: number, s: SimState, dt: number) => void) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    const cv = ref.current!;
    const g = cv.getContext('2d')!;
    let w = 0, h = 0;
    const ro = new ResizeObserver(() => {
      const dpr = Math.min(devicePixelRatio, 2);
      w = cv.clientWidth; h = cv.clientHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    });
    ro.observe(cv);
    let seen = true;                                 // off the screen, or squeezed to a sliver mid-resize (radii would turn negative): nothing to draw
    const io = new IntersectionObserver(es => { seen = es[es.length - 1].isIntersecting; }, { rootMargin: '200px' });
    io.observe(cv);
    const off = onFrame((s, dt) => { if (seen && w > 60 && h > 60) { g.clearRect(0, 0, w, h); drawRef.current(g, w, h, s, dt); } });
    return () => { off(); ro.disconnect(); io.disconnect(); };
  }, []);
  return ref;
}

/** Numerals and measurements. */
export const FONT = '"JetBrains Mono Variable", "SF Mono", ui-monospace, Menlo, monospace';
/** Labels and words. */
export const SANS = '"Archivo Variable", system-ui, sans-serif';
