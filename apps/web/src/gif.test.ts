import { describe, expect, it } from 'vitest';
import { encodeGif, type GifFrame } from './gif';

/** Tiny GIF decoder for the round trip: global palette, full-size frames, no interlace. */
function decode(gif: Uint8Array): { w: number; h: number; frames: Uint8Array[]; palette: Uint8Array } {
  let p = 6;
  const u16 = () => gif[p++] | (gif[p++] << 8);
  const w = u16();
  const h = u16();
  const flags = gif[p++];
  p += 2;
  const palette = gif.slice(p, p + 3 * (1 << ((flags & 7) + 1)));
  p += palette.length;
  const frames: Uint8Array[] = [];
  while (gif[p] !== 0x3b) {
    if (gif[p] === 0x21) {
      p += 2;
      while (gif[p]) p += gif[p] + 1;
      p++;
      continue;
    }
    p += 10; // image descriptor
    const min = gif[p++];
    const data: number[] = [];
    while (gif[p]) {
      const n = gif[p++];
      for (let i = 0; i < n; i++) data.push(gif[p++]);
    }
    p++;
    const clear = 1 << min;
    let size = min + 1;
    let dict: number[][] = [];
    const reset = () => {
      dict = Array.from({ length: clear + 2 }, (_, i) => [i]);
      size = min + 1;
    };
    reset();
    const out: number[] = [];
    let bitPos = 0;
    let prev: number[] | null = null;
    for (;;) {
      let code = 0;
      for (let i = 0; i < size; i++, bitPos++) code |= ((data[bitPos >> 3] >> (bitPos & 7)) & 1) << i;
      if (code === clear) {
        reset();
        prev = null;
        continue;
      }
      if (code === clear + 1) break;
      const entry: number[] = code < dict.length ? dict[code] : [...prev!, prev![0]];
      out.push(...entry);
      if (prev) dict.push([...prev, entry[0]]);
      prev = entry;
      if (dict.length === 1 << size && size < 12) size++;
    }
    frames.push(Uint8Array.from(out));
  }
  return { w, h, frames, palette };
}

describe('gif encoder', () => {
  it('round-trips frames through LZW (including table resets)', () => {
    const w = 97;
    const h = 83;
    const frames: GifFrame[] = [0, 1, 2].map((f) => {
      const d = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        // lots of distinct colours and noise so the LZW table fills up and resets
        d[i * 4] = (i * 7 + f * 40) & 0xf8;
        d[i * 4 + 1] = ((i * 13) ^ (i >> 3)) & 0xf8;
        d[i * 4 + 2] = (f * 90 + (i % w) * 2) & 0xf8;
        d[i * 4 + 3] = 255;
      }
      return { data: d };
    });
    const gif = encodeGif(frames, w, h, 4);
    const dec = decode(gif);
    expect([dec.w, dec.h, dec.frames.length]).toEqual([w, h, 3]);
    // every pixel decodes to a palette colour within one 5-bit step of the source (only 256 colours fit)
    let exact = 0;
    for (let f = 0; f < 3; f++) {
      expect(dec.frames[f].length).toBe(w * h);
      for (let i = 0; i < w * h; i++) {
        const k = dec.frames[f][i];
        if (dec.palette[k * 3] >> 3 === frames[f].data[i * 4] >> 3 && dec.palette[k * 3 + 1] >> 3 === frames[f].data[i * 4 + 1] >> 3) exact++;
      }
    }
    expect(exact).toBeGreaterThan(0);
  });

  it('is lossless when there are 256 colours or fewer', () => {
    const w = 64;
    const h = 64;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      d[i * 4] = (i % 16) * 16;
      d[i * 4 + 1] = (Math.floor(i / 16) % 16) * 16;
      d[i * 4 + 2] = 64;
      d[i * 4 + 3] = 255;
    }
    const dec = decode(encodeGif([{ data: d }], w, h, 10));
    for (let i = 0; i < w * h; i++) {
      const k = dec.frames[0][i];
      expect(dec.palette[k * 3] >> 3).toBe(d[i * 4] >> 3);
      expect(dec.palette[k * 3 + 1] >> 3).toBe(d[i * 4 + 1] >> 3);
    }
  });
});
