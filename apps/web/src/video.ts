import { useEditor } from '@clausto/viewport';
import { animationDuration, type AtomAnimation } from '@clausto/core';

/** Seconds the preview player holds at the end of each loop (kept in step with AnimationPlayer). */
const LOOP_HOLD = 0.4;

export function canRecordVideo(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
}

function pickMime(): string {
  for (const m of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) if (MediaRecorder.isTypeSupported(m)) return m;
  return '';
}

/**
 * Record the viewport while the animation plays, as WebM (what browsers can encode natively).
 * Real-time: it takes as long as the clip. PowerPoint plays WebM on current Windows and Mac versions.
 */
export async function recordAnimation(anim: AtomAnimation, opts: { loops?: number; fps?: number; bitsPerSecond?: number } = {}): Promise<Blob> {
  const canvas = document.querySelector<HTMLCanvasElement>('.stage canvas');
  if (!canvas) throw new Error('No viewport to record');
  if (!canRecordVideo()) throw new Error('This browser cannot record video');
  const loops = Math.max(1, opts.loops ?? 2);
  const seconds = (animationDuration(anim) + LOOP_HOLD) * loops;
  const stream = canvas.captureStream(opts.fps ?? 30);
  const rec = new MediaRecorder(stream, { mimeType: pickMime() || undefined, videoBitsPerSecond: opts.bitsPerSecond ?? 8_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
  const st = useEditor.getState();
  st.play(null);
  rec.start(250);
  const t0 = performance.now();
  st.play(anim);
  await new Promise((r) => setTimeout(r, seconds * 1000));
  rec.stop();
  await done;
  const ms = performance.now() - t0;
  stream.getTracks().forEach((t) => t.stop());
  useEditor.getState().play(null);
  const raw = new Uint8Array(await new Blob(chunks).arrayBuffer());
  return new Blob([withWebmDuration(raw, ms) as BlobPart], { type: 'video/webm' });
}

// ---- WebM duration fix ----
// Browser MediaRecorder writes WebM without a Duration, so some players (PowerPoint among them) can't seek
// or show the length. Chrome's stream has an unknown-size Segment and no SeekHead/Cues, so we can insert
// a Duration element into the Segment Info without fixing any offsets.

function readVint(b: Uint8Array, at: number): { len: number; value: number; unknown: boolean } {
  const first = b[at];
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  let value = first & (0xff >> len);
  let allOnes = value === 0xff >> len;
  for (let i = 1; i < len; i++) {
    value = value * 256 + b[at + i];
    if (b[at + i] !== 0xff) allOnes = false;
  }
  return { len, value, unknown: allOnes };
}

function readId(b: Uint8Array, at: number): { id: number; len: number } {
  const first = b[at];
  let len = 1;
  while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++;
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + b[at + i];
  return { id, len };
}

const sizeVint8 = (n: number) => {
  const out = new Uint8Array(8);
  out[0] = 0x01;
  for (let i = 7, v = n; i >= 1; i--, v = Math.floor(v / 256)) out[i] = v & 0xff;
  return out;
};

/** Return a copy of the WebM with a Duration (in ms, at the default 1 ms timecode scale) in its Info, or the input unchanged if it can't. */
export function withWebmDuration(input: Uint8Array, durationMs: number): Uint8Array {
  try {
    let p = 0;
    const ebml = readId(input, p);
    if (ebml.id !== 0x1a45dfa3) return input;
    p += ebml.len;
    const ebmlSize = readVint(input, p);
    p += ebmlSize.len + ebmlSize.value;
    const seg = readId(input, p);
    if (seg.id !== 0x18538067) return input;
    p += seg.len;
    const segSize = readVint(input, p);
    p += segSize.len;
    // walk the segment's children to Info
    while (p < input.length) {
      const el = readId(input, p);
      const size = readVint(input, p + el.len);
      const body = p + el.len + size.len;
      if (el.id === 0x1549a966) {
        const end = body + size.value;
        // already has a Duration?
        for (let q = body; q < end; ) {
          const c = readId(input, q);
          const cs = readVint(input, q + c.len);
          if (c.id === 0x4489) return input;
          q += c.len + cs.len + cs.value;
        }
        const dur = new Uint8Array(11);
        dur.set([0x44, 0x89, 0x88]);
        new DataView(dur.buffer).setFloat64(3, durationMs);
        const newBodyLen = size.value + dur.length;
        const head = input.subarray(0, p);
        const id = input.subarray(p, p + el.len);
        const out = new Uint8Array(input.length - size.len + 8 + dur.length);
        let o = 0;
        for (const part of [head, id, sizeVint8(newBodyLen), input.subarray(body, end), dur, input.subarray(end)]) {
          out.set(part, o);
          o += part.length;
        }
        return out;
      }
      if (size.unknown) return input;
      p = body + size.value;
    }
  } catch {
    /* fall through */
  }
  return input;
}
