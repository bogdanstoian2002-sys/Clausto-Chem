/**
 * Minimal animated GIF encoder (no dependencies): one shared 256-colour palette picked from the most common
 * colours across all frames, then LZW. GIF plays everywhere, including every PowerPoint and Google Slides.
 */

export interface GifFrame {
  /** RGBA pixels, width * height * 4. */
  data: Uint8ClampedArray;
}

/** Popularity palette on a 5-bit-per-channel histogram, plus a lookup from that histogram to palette index. */
export function buildPalette(frames: GifFrame[], maxColors = 256): { palette: Uint8Array; lookup: Uint8Array } {
  const hist = new Uint32Array(32 * 32 * 32);
  for (const f of frames) {
    const d = f.data;
    for (let i = 0; i < d.length; i += 4) hist[((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3)]++;
  }
  const used: number[] = [];
  for (let i = 0; i < hist.length; i++) if (hist[i]) used.push(i);
  used.sort((a, b) => hist[b] - hist[a]);
  const chosen = used.slice(0, maxColors);
  const palette = new Uint8Array(256 * 3);
  chosen.forEach((c, k) => {
    palette[k * 3] = ((c >> 10) << 3) | 4;
    palette[k * 3 + 1] = (((c >> 5) & 31) << 3) | 4;
    palette[k * 3 + 2] = ((c & 31) << 3) | 4;
  });
  const lookup = new Uint8Array(hist.length);
  for (const c of used) {
    const r = (c >> 10) << 3;
    const g = ((c >> 5) & 31) << 3;
    const b = (c & 31) << 3;
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < chosen.length; k++) {
      const dr = palette[k * 3] - r;
      const dg = palette[k * 3 + 1] - g;
      const db = palette[k * 3 + 2] - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    lookup[c] = best;
  }
  return { palette, lookup };
}

class ByteWriter {
  buf = new Uint8Array(1 << 16);
  n = 0;
  byte(b: number) {
    if (this.n === this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.n++] = b;
  }
  bytes(a: ArrayLike<number>) {
    for (let i = 0; i < a.length; i++) this.byte(a[i]);
  }
  u16(v: number) {
    this.byte(v & 0xff);
    this.byte((v >> 8) & 0xff);
  }
  result() {
    return this.buf.slice(0, this.n);
  }
}

/** GIF LZW with 8-bit minimum code size, written as data sub-blocks. */
export function lzwEncode(indices: Uint8Array, out: ByteWriter) {
  const minSize = 8;
  const clear = 1 << minSize;
  const eoi = clear + 1;
  let size = minSize + 1;
  let next = eoi + 1;
  let table = new Map<number, number>();
  const block: number[] = [];
  let bits = 0;
  let nbits = 0;
  const flushBlock = () => {
    out.byte(block.length);
    out.bytes(block);
    block.length = 0;
  };
  const emit = (code: number) => {
    bits |= code << nbits;
    nbits += size;
    while (nbits >= 8) {
      block.push(bits & 0xff);
      if (block.length === 255) flushBlock();
      bits >>>= 8;
      nbits -= 8;
    }
  };
  out.byte(minSize);
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const found = table.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      table = new Map();
      size = minSize + 1;
      next = eoi + 1;
    } else {
      if (next >= 1 << size) size++;
      table.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (nbits > 0) block.push(bits & 0xff);
  if (block.length) flushBlock();
  out.byte(0);
}

/** Encode frames (all width x height) as a looping GIF; delay is in hundredths of a second. */
export function encodeGif(frames: GifFrame[], width: number, height: number, delayCs: number): Uint8Array {
  const { palette, lookup } = buildPalette(frames);
  const out = new ByteWriter();
  out.bytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // GIF89a
  out.u16(width);
  out.u16(height);
  out.byte(0xf7); // global colour table, 8 bits, 256 entries
  out.byte(0);
  out.byte(0);
  out.bytes(palette);
  out.bytes([0x21, 0xff, 0x0b, ...Array.from('NETSCAPE2.0', (c) => c.charCodeAt(0)), 0x03, 0x01, 0x00, 0x00, 0x00]); // loop forever
  const idx = new Uint8Array(width * height);
  for (const f of frames) {
    const d = f.data;
    for (let p = 0, i = 0; p < idx.length; p++, i += 4) idx[p] = lookup[((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3)];
    out.bytes([0x21, 0xf9, 0x04, 0x04]); // graphic control: dispose = leave in place
    out.u16(delayCs);
    out.bytes([0x00, 0x00]);
    out.byte(0x2c);
    out.u16(0);
    out.u16(0);
    out.u16(width);
    out.u16(height);
    out.byte(0);
    lzwEncode(idx, out);
  }
  out.byte(0x3b);
  return out.result();
}

export { ByteWriter };
