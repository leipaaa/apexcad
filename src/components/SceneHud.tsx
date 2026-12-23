import { useEffect, useRef } from 'react';
import { onFrame } from '../sim/bus';
import { Pedal } from './ControlDock';
import { IconSoundOff, IconSoundOn } from './icons';

interface Props { unit: string; gear: number; audioOn: boolean; toggleAudio(): void; pedalDown: boolean; setPedal(d: boolean): void }

/** The clean scene's only readouts: revs, throttle, sound. Written straight from the sim frame, so they move as smoothly as the engine. */
export default function SceneHud({ unit, gear, audioOn, toggleAudio, pedalDown, setPedal }: Props) {
  const rpm = useRef<HTMLSpanElement>(null), bar = useRef<HTMLElement>(null);
  useEffect(() => onFrame(s => {
    const t = (Math.round(s.rpm / 10) * 10).toLocaleString('en-US');
    if (rpm.current!.textContent !== t) rpm.current!.textContent = t;
    bar.current!.style.transform = `scaleX(${s.throttle.toFixed(3)})`;
  }), []);
  return (
    <div className="hud">
      <button className="hud-btn" data-sound onClick={toggleAudio} aria-pressed={audioOn} aria-label="Sound">{audioOn ? <IconSoundOn /> : <IconSoundOff />}</button>
      <div className="hud-read">
        <p><span className="num" ref={rpm} /> <small>{unit}{gear > 0 && ` · gear ${gear}`}</small></p>
        <div className="hud-bar" aria-hidden="true"><i ref={bar} /></div>
      </div>
      <Pedal down={pedalDown} setPedal={setPedal} compact />
    </div>
  );
}
