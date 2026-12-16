import type { Drawing } from './model';
import { subset } from './ops';
import { renderDrawing } from './render';
import { type AnimOptions, type RevealStep, animLength, revealSteps, stepAt } from './reveal';
import { encodeGif, type GifFrame } from '../gif';
import { muxMp4, type Mp4Sample } from '../mp4';
import { zipFiles } from '../save';

export { DEFAULT_ANIM, animLength, type AnimOptions, type Effect } from './reveal';

/**
 * A scheme that builds itself up, for a talk: the structures, plus signs and arrows (with their reagents and
 * conditions) come in one by one in the order the scheme is read, row by row, left to right, then the caption and
 * the legend. Curved mechanism arrows come in one at a time after the structure they push electrons on. It plays in
 * the Animate window and is written as an .mp4 (PowerPoint, Keynote, Google Slides), a .gif, or one PNG per step
 * for a slide-by-slide build.
 */

/** The pictures of the build: frame k shows the first k steps, all at the size of the whole drawing. */
export interface Frames {
  images: HTMLImageElement[];
  steps: RevealStep[];
  /** Pixels wide and high. */
  w: number;
  h: number;
  /** Pixels per point, and where the picture starts (pt). */
  k: number;
  x0: number;
  y0: number;
  background: string;
}

export async function buildFrames(d: Drawing, width: number, background = '#ffffff'): Promise<Frames> {
  const steps = revealSteps(d);
  const full = renderDrawing(d).box;
  const m = 8;
  const x0 = full.x0 - m;
  const y0 = full.y0 - m;
  const wPt = full.x1 - full.x0 + 2 * m;
  const hPt = full.y1 - full.y0 + 2 * m;
  const even = (v: number) => Math.max(16, 2 * Math.round(v / 2));
  const w = even(width);
  const k = w / wPt;
  const h = even(hPt * k);
  const svgOf = (ids: number[]) => {
    const body = ids.length ? renderDrawing(subset(d, ids)).body : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x0} ${y0} ${wPt} ${hPt}">${body}</svg>`;
  };
  const shown: number[] = [];
  const svgs = [svgOf([])];
  for (const s of steps) {
    shown.push(...s.ids);
    svgs.push(svgOf(shown));
  }
  const images = await Promise.all(svgs.map(loadSvg));
  return { images, steps, w, h, k, x0, y0, background };
}

function loadSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('a frame could not be drawn'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** Paint the build at time t. */
export function paint(g: CanvasRenderingContext2D, f: Frames, t: number, o: AnimOptions) {
  const { k: step, p } = stepAt(t, f.steps.length, o);
  g.save();
  g.clearRect(0, 0, f.w, f.h);
  if (f.background !== 'transparent') {
    g.fillStyle = f.background;
    g.fillRect(0, 0, f.w, f.h);
  }
  g.drawImage(f.images[step], 0, 0, f.w, f.h);
  if (step < f.steps.length && p > 0) {
    const next = f.images[step + 1];
    if (o.effect === 'wipe') {
      const b = f.steps[step].box;
      const pad = 6;
      const x = (b.x0 - pad - f.x0) * f.k;
      const y = (b.y0 - pad - f.y0) * f.k;
      const w = (b.x1 - b.x0 + 2 * pad) * f.k;
      g.beginPath();
      g.rect(x, y, w * p, (b.y1 - b.y0 + 2 * pad) * f.k);
      g.clip();
      g.drawImage(next, 0, 0, f.w, f.h);
    } else {
      g.globalAlpha = p;
      g.drawImage(next, 0, 0, f.w, f.h);
    }
  }
  g.restore();
}

/** Every frame of the build at `fps`, handed to `each` (awaited, so an encoder can keep up). */
async function eachFrame(f: Frames, o: AnimOptions, fps: number, each: (c: HTMLCanvasElement, i: number, n: number) => Promise<void> | void) {
  const c = document.createElement('canvas');
  c.width = f.w;
  c.height = f.h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const n = Math.max(2, Math.round(animLength(f.steps.length, o) * fps));
  for (let i = 0; i < n; i++) {
    paint(g, f, i / fps, o);
    await each(c, i, n);
  }
}

export async function schemeGif(f: Frames, o: AnimOptions, fps = 15, onProgress?: (p: number) => void): Promise<Uint8Array> {
  const frames: GifFrame[] = [];
  await eachFrame(f, o, fps, (c, i, n) => {
    frames.push({ data: c.getContext('2d')!.getImageData(0, 0, f.w, f.h).data });
    onProgress?.((i + 1) / n);
  });
  return encodeGif(frames, f.w, f.h, Math.round(100 / fps));
}

export async function schemeMp4(f: Frames, o: AnimOptions, fps = 30, onProgress?: (p: number) => void): Promise<Uint8Array> {
  if (typeof VideoEncoder === 'undefined') throw new Error('This browser cannot write MP4 video; save the GIF instead');
  let config: VideoEncoderConfig | null = null;
  for (const codec of ['avc1.420028', 'avc1.42001f', 'avc1.420032', 'avc1.420033', 'avc1.420034']) {
    const c: VideoEncoderConfig = { codec, width: f.w, height: f.h, framerate: fps, bitrate: Math.round(f.w * f.h * fps * 0.2), avc: { format: 'avc' } };
    if ((await VideoEncoder.isConfigSupported(c).catch(() => ({ supported: false }))).supported) {
      config = c;
      break;
    }
  }
  if (!config) throw new Error('This browser cannot write MP4 video at this size; save the GIF instead');
  const samples: Mp4Sample[] = [];
  let avcC: Uint8Array | null = null;
  let failure: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
      const desc = meta?.decoderConfig?.description;
      if (desc && !avcC) avcC = new Uint8Array(desc instanceof ArrayBuffer ? desc.slice(0) : (desc as ArrayBufferView).buffer.slice((desc as ArrayBufferView).byteOffset, (desc as ArrayBufferView).byteOffset + (desc as ArrayBufferView).byteLength));
    },
    error: (e) => (failure = e as Error),
  });
  encoder.configure(config);
  try {
    await eachFrame(f, o, fps, async (c, i, n) => {
      if (failure) throw failure;
      const frame = new VideoFrame(c, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
      onProgress?.((i + 1) / n);
    });
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (!avcC) throw new Error('The video encoder gave no H.264 settings');
  return muxMp4({ width: f.w, height: f.h, fps, avcC, samples });
}

/** One PNG per step (step-01.png has the first piece, the last one the whole scheme), zipped: a build for slides. */
export async function schemeSlides(f: Frames): Promise<Uint8Array> {
  const c = document.createElement('canvas');
  c.width = f.w;
  c.height = f.h;
  const g = c.getContext('2d')!;
  const entries = [];
  for (let k = 1; k < f.images.length; k++) {
    g.clearRect(0, 0, f.w, f.h);
    if (f.background !== 'transparent') {
      g.fillStyle = f.background;
      g.fillRect(0, 0, f.w, f.h);
    }
    g.drawImage(f.images[k], 0, 0, f.w, f.h);
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('no PNG'))), 'image/png'));
    entries.push({ name: `step-${String(k).padStart(2, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  return zipFiles(entries);
}
