import { applyStage, resetStage, useDisplay, useEditor } from '@clausto/viewport';
import { animationDuration, poseAt, type AtomAnimation } from '@clausto/core';
import { encodeGif, type GifFrame } from './gif';
import { muxMp4, type Mp4Sample } from './mp4';
import { nextFrame } from './frames';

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
  useEditor.setState({ recording: true });
  await nextFrame();
  rec.start(250);
  const t0 = performance.now();
  st.play(anim);
  await new Promise((r) => setTimeout(r, seconds * 1000));
  rec.stop();
  await done;
  const ms = performance.now() - t0;
  stream.getTracks().forEach((t) => t.stop());
  useEditor.setState({ recording: false });
  useEditor.getState().play(null);
  resetStage();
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


/** Render the viewport at enough pixels for `width` (temporarily raising the pixel ratio), then put it back. */
async function atResolution<T>(width: number | undefined, job: (canvas: HTMLCanvasElement) => Promise<T>): Promise<T> {
  const canvas = document.querySelector<HTMLCanvasElement>('.stage canvas');
  if (!canvas) throw new Error('No viewport to record');
  const css = canvas.clientWidth || canvas.width;
  const need = width ? Math.min(4, Math.max(1, width / css)) : null;
  if (!need || canvas.width >= (width ?? 0)) return job(canvas);
  useDisplay.setState({ renderDpr: need });
  try {
    for (let k = 0; k < 4; k++) await nextFrame();
    return await job(canvas);
  } finally {
    useDisplay.setState({ renderDpr: null });
  }
}

/**
 * Render the animation frame by frame (not real time) into an animated GIF.
 * Frames are sampled at `fps`; non-looping animations hold the last pose for half a second.
 */
export function renderGif(anim: AtomAnimation, opts: { width?: number; fps?: number; onProgress?: (f: number) => void } = {}): Promise<Uint8Array> {
  return atResolution(opts.width, (canvas) => gifFrom(canvas, anim, opts));
}

async function gifFrom(canvas: HTMLCanvasElement, anim: AtomAnimation, opts: { width?: number; fps?: number; onProgress?: (f: number) => void }): Promise<Uint8Array> {
  const fps = opts.fps ?? 20;
  const scale = Math.min(1, (opts.width ?? 560) / canvas.width);
  const w = Math.max(16, Math.round(canvas.width * scale));
  const h = Math.max(16, Math.round(canvas.height * scale));
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { willReadFrequently: true })!;
  const st = useEditor.getState();
  st.play(null);
  const base = useEditor.getState().mol;
  const loops = anim.name.startsWith('Vibration');
  const n = Math.max(2, Math.round(animationDuration(anim) * fps) + (loops ? 0 : 1));
  const frames: GifFrame[] = [];
  useEditor.setState({ recording: true });
  try {
    for (let k = 0; k < n; k++) {
      useEditor.setState({ mol: poseAt(base, anim, anim.times[0] + k / fps) });
      applyStage(anim, anim.times[0] + k / fps);
      await nextFrame();
      await nextFrame();
      ctx.drawImage(canvas, 0, 0, w, h);
      frames.push({ data: ctx.getImageData(0, 0, w, h).data });
      opts.onProgress?.((k + 1) / n);
    }
    if (!loops) for (let k = 0; k < Math.round(fps / 2); k++) frames.push(frames[frames.length - 1]);
  } finally {
    useEditor.setState({ recording: false });
    useEditor.getState().play(null);
    resetStage();
  }
  return encodeGif(frames, w, h, Math.round(100 / fps));
}

// ---- MP4 (H.264) ----
// PowerPoint, Keynote and Google Slides all play H.264 MP4. WebCodecs encodes it in Chrome, Edge (also inside the
// Windows desktop app) and Safari; frames are rendered one by one, so the result is smooth whatever the machine.

const H264 = ['avc1.420028', 'avc1.42001f', 'avc1.420032', 'avc1.420033', 'avc1.420034']; // Baseline: level 4.0, 3.1, then 5.0-5.2 for 1440p/4K

async function h264Config(width: number, height: number, fps: number): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const codec of H264) {
    const config: VideoEncoderConfig = { codec, width, height, framerate: fps, bitrate: Math.round(width * height * fps * 0.25), avc: { format: 'avc' } };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** Whether this browser can write MP4 (checked once). */
let mp4Support: Promise<boolean> | null = null;
export function canSaveMp4(): Promise<boolean> {
  mp4Support ??= h264Config(1280, 720, 30).then((c) => c !== null);
  return mp4Support;
}

/**
 * Render the animation frame by frame into an H.264 .mp4. Vibrations repeat `loops` times (they loop
 * seamlessly); other animations play once and hold the last frame for half a second.
 */
export function renderMp4(anim: AtomAnimation, opts: { width?: number; fps?: number; loops?: number; onProgress?: (f: number) => void } = {}): Promise<Uint8Array> {
  return atResolution(opts.width, (canvas) => mp4From(canvas, anim, opts));
}

async function mp4From(canvas: HTMLCanvasElement, anim: AtomAnimation, opts: { width?: number; fps?: number; loops?: number; onProgress?: (f: number) => void }): Promise<Uint8Array> {
  const fps = opts.fps ?? 30;
  const scale = Math.min(1, (opts.width ?? 1280) / canvas.width);
  const even = (v: number) => Math.max(16, 2 * Math.round((v * scale) / 2));
  const w = even(canvas.width);
  const h = even(canvas.height);
  const config = await h264Config(w, h, fps);
  if (!config) throw new Error('This browser cannot write MP4 video; use the GIF or .webm instead');
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d')!;

  const samples: Mp4Sample[] = [];
  let avcC: Uint8Array | null = null;
  let failure: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
      const d = meta?.decoderConfig?.description;
      if (d && !avcC) avcC = new Uint8Array(d instanceof ArrayBuffer ? d : (d as ArrayBufferView).buffer.slice((d as ArrayBufferView).byteOffset, (d as ArrayBufferView).byteOffset + (d as ArrayBufferView).byteLength));
    },
    error: (e) => (failure = e as Error),
  });
  encoder.configure(config);

  const loops = anim.name.startsWith('Vibration') ? Math.max(1, opts.loops ?? 4) : 1;
  const span = animationDuration(anim);
  const n = loops > 1 ? Math.max(2, Math.round(span * fps)) * loops : Math.max(2, Math.round(span * fps) + 1) + Math.round(fps / 2);
  const st = useEditor.getState();
  st.play(null);
  const base = useEditor.getState().mol;
  useEditor.setState({ recording: true });
  try {
    for (let k = 0; k < n; k++) {
      if (failure) throw failure;
      const t = loops > 1 ? (k / fps) % span : Math.min(span, k / fps);
      useEditor.setState({ mol: poseAt(base, anim, anim.times[0] + t) });
      applyStage(anim, anim.times[0] + t);
      await nextFrame();
      await nextFrame();
      ctx.drawImage(canvas, 0, 0, w, h);
      const frame = new VideoFrame(off, { timestamp: Math.round((k * 1e6) / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: k % (fps * 2) === 0 });
      frame.close();
      // don't let the encoder queue run away on slow machines
      while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
      opts.onProgress?.((k + 1) / n);
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
    useEditor.setState({ recording: false });
    useEditor.getState().play(null);
    resetStage();
  }
  if (!avcC) throw new Error('The video encoder gave no H.264 settings');
  return muxMp4({ width: w, height: h, fps, avcC, samples });
}

/**
 * A still picture of the view as PNG, `width` pixels wide (rendered at that size, not scaled up),
 * optionally with a transparent background for slides and papers. Selection halos and the gizmo are left out.
 */
export async function renderPicture(opts: { width?: number; transparent?: boolean } = {}): Promise<Blob> {
  useEditor.setState({ recording: true });
  if (opts.transparent) useDisplay.setState({ transparent: true });
  try {
    return await atResolution(opts.width ?? 2560, async (canvas) => {
      await nextFrame();
      await nextFrame();
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('The browser could not make a PNG');
      return blob;
    });
  } finally {
    useDisplay.setState({ transparent: false });
    useEditor.setState({ recording: false });
  }
}
