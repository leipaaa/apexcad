/** CAD inspection tools: exploded view, section plane and flow overlays. Set by the panels, applied by the 3D viewport. */
export type ExplodeFocus = 'full' | 'valvetrain' | 'rotating' | 'induction';
export type ClipAxis = 'x' | 'y' | 'z';

export interface InspectOptions {
  explode: number;          // 0..1 slider target; the viewport springs towards it
  focus: ExplodeFocus;
  clip: boolean;
  clipAxis: ClipAxis;
  clipPos: number;          // -1..1 across the engine's bounding box, 0 = middle
  clipFlip: boolean;
  clipInternals: boolean;   // false = castings only
  coolantFlow: boolean;
  oilFlow: boolean;
}

export const INSPECT_OFF: InspectOptions = {
  explode: 0, focus: 'full', clip: false, clipAxis: 'x', clipPos: 0, clipFlip: false, clipInternals: false,
  coolantFlow: false, oilFlow: false,
};
