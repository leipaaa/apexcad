import { useRef, useState, type DragEvent } from 'react';
import type { EnginePreset } from '../types/engine';
import type { AudioSource, ClipInfo } from '../audio/engineAudio';
import { MAX_CLIPS } from '../audio/sampleEngine';
import { Seg } from './ControlDock';
import { IconClose } from './icons';

interface Props {
  engine: EnginePreset;
  source: AudioSource; setSource(s: AudioSource): void;
  clips: ClipInfo[]; onClips(c: ClipInfo[]): void;
  addClip(file: File, baseRpm: number): Promise<ClipInfo[]>;
  removeClip(i: number): ClipInfo[];
  setClipRpm(i: number, rpm: number): ClipInfo[];
}

const MAX_MB = 20, RPM_MIN = 300, RPM_MAX = 20000;
const isAudio = (f: File) => /\.(wav|mp3)$/i.test(f.name) || /^audio\/(x-wav|wav|wave|mpeg|mp3)$/.test(f.type);

/** Synth or the user's own recordings. Clips are decoded in the browser and never leave it. */
export default function AudioSourcePanel({ engine: e, source, setSource, clips, onClips, addClip, removeClip, setClipRpm }: Props) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const full = clips.length >= MAX_CLIPS;

  const add = async (files: File[]) => {
    if (busy || !files.length) return;
    setBusy(true); setError('');
    const problems: string[] = [];
    let list = clips;
    for (const f of files) {
      if (list.length >= MAX_CLIPS) { problems.push(`Only ${MAX_CLIPS} clips fit. Remove one to add ${f.name}.`); break; }
      if (!isAudio(f)) { problems.push(`${f.name} is not a WAV or MP3 file.`); continue; }
      if (f.size > MAX_MB * 1e6) { problems.push(`${f.name} is over ${MAX_MB} MB. Trim it to a few seconds of steady running.`); continue; }
      // first guess: idle, mid-range, near redline
      const rpm = Math.round([e.idle, e.redline * 0.5, e.redline * 0.85][list.length] / 50) * 50;
      try { list = await addClip(f, Math.max(RPM_MIN, rpm)); onClips(list); } catch (err) { problems.push((err as Error).message); }
    }
    setError(problems.join(' ')); setBusy(false);
  };
  const setRpm = (i: number, input: HTMLInputElement) => {
    const rpm = Math.round(input.valueAsNumber);
    if (rpm >= RPM_MIN && rpm <= RPM_MAX) { setError(''); input.value = String(rpm); if (rpm !== clips[i].baseRpm) onClips(setClipRpm(i, rpm)); return; }
    input.value = String(clips[i].baseRpm);
    setError(`Base rpm must be between ${RPM_MIN} and ${RPM_MAX.toLocaleString('en-US')}.`);
  };
  // the whole panel takes drops: a near miss would make the browser open the file instead of the app
  const drag = {
    onDragOver: (ev: DragEvent) => { ev.preventDefault(); setOver(true); },
    onDragLeave: (ev: DragEvent) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setOver(false); },
    onDrop: (ev: DragEvent) => { ev.preventDefault(); setOver(false); void add([...ev.dataTransfer.files]); },
  };

  return (
    <div className="tool-body" {...(source === 'clip' ? drag : {})}>
      <Seg<AudioSource> label="Audio source" value={source} onChange={setSource} options={[['synth', 'Synth v3'], ['clip', 'Audio Clip (BYO)']]} />
      {source === 'clip' && <>
        <div className={`drop ${over ? 'on' : ''}`}>
          <p>{busy ? 'Decoding…' : full ? `${MAX_CLIPS} clips loaded` : 'Drop WAV or MP3 engine recordings here'}</p>
          <button className="btn" disabled={busy || full} onClick={() => picker.current?.click()}>Choose files</button>
          <input ref={picker} type="file" hidden multiple accept=".wav,.mp3,audio/wav,audio/mpeg" onChange={ev => { void add([...ev.target.files ?? []]); ev.target.value = ''; }} />
        </div>
        {clips.length > 0 && (
          <ul className="clips">
            {clips.map((c, i) => (
              <li key={`${i}-${c.name}`}>
                <span className="clip-name" title={c.name}>{c.name} <small className="muted">{c.seconds.toFixed(1)} s</small></span>
                <label><input type="number" min={RPM_MIN} max={RPM_MAX} step={50} defaultValue={c.baseRpm} disabled={busy} aria-label={`Base rpm of ${c.name}`}
                  onBlur={ev => setRpm(i, ev.currentTarget)} onKeyDown={ev => { if (ev.key === 'Enter') setRpm(i, ev.currentTarget); }} /> rpm</label>
                <button className="btn icon-only ghost" disabled={busy} aria-label={`Remove ${c.name}`} onClick={() => { setError(''); onClips(removeClip(i)); }}><IconClose /></button>
              </li>
            ))}
          </ul>
        )}
        <p className="clip-error" role="alert">{error}</p>
        <p className="lab-note">Add 1 to {MAX_CLIPS} clips of steady running and set the rpm each was recorded at. Files stay in this browser: nothing is uploaded, and they are gone after a reload.</p>
      </>}
    </div>
  );
}
