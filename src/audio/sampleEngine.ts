/**
 * The user's own engine recordings (WAV / MP3 …). Files never leave the browser: they are decoded here with
 * decodeAudioData, mixed to mono, levelled, and handed to the audio worklet, whose granular player follows the engine.
 */
export interface ClipInfo { name: string; baseRpm: number; seconds: number }
/** What the worklet plays: samples, their rate, and the rpm the recording was made at. */
export interface ClipData { rpm: number; fs: number; data: Float32Array }

export const MAX_CLIPS = 3;
const MAX_SECONDS = 30;       // shortcut: longer recordings use their first 30 s, raise it if anyone needs a whole lap
const RATE = 48000;

const checkRpm = (rpm: number) => { if (!Number.isFinite(rpm) || rpm <= 0) throw new Error('Base rpm must be a number above 0.'); };

export class ClipBank {
  private clips: (ClipInfo & { data: Float32Array })[] = [];

  get infos(): ClipInfo[] { return this.clips.map(({ name, baseRpm, seconds }) => ({ name, baseRpm, seconds })); }
  /** Sorted by rpm, as the worklet expects. */
  get forWorklet(): ClipData[] { return this.clips.map(c => ({ rpm: c.baseRpm, fs: RATE, data: c.data })).sort((a, b) => a.rpm - b.rpm); }

  async add(file: File, baseRpm: number) {
    checkRpm(baseRpm); this.checkRoom();
    let buf: AudioBuffer;
    // an offline context decodes before the user has turned the sound on
    try { buf = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer()); }
    catch { throw new Error(`Could not read "${file.name}" as audio. Use a WAV or MP3 file.`); }
    if (buf.duration < 0.3) throw new Error(`"${file.name}" is too short. Use at least 0.3 seconds of steady engine sound.`);
    this.checkRoom();                                  // another file may have finished decoding meanwhile
    this.clips.push({ name: file.name, baseRpm, seconds: buf.duration, data: level(buf) });
  }
  remove(i: number) { this.clips = this.clips.filter((_, k) => k !== i); }
  setRpm(i: number, rpm: number) {
    checkRpm(rpm);
    this.clips = this.clips.map((c, k) => (k === i ? { ...c, baseRpm: rpm } : c));
  }
  private checkRoom() { if (this.clips.length >= MAX_CLIPS) throw new Error(`Up to ${MAX_CLIPS} clips. Remove one first.`); }
}

/** Mono mix at a fixed loudness, so quiet and loud recordings cross-fade evenly. */
function level(buf: AudioBuffer) {
  const n = Math.min(buf.length, MAX_SECONDS * buf.sampleRate), out = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels; }
  let sum = 0; for (const x of out) sum += x * x;
  const gain = Math.min(20, 0.2 / Math.max(1e-6, Math.sqrt(sum / n)));
  for (let i = 0; i < n; i++) out[i] *= gain;
  return out;
}
