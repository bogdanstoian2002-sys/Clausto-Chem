/**
 * A minimal MP4 (ISO BMFF) writer for one H.264 video track, as PowerPoint, Keynote, Google Slides and every
 * player expect. Samples come from WebCodecs' VideoEncoder in "avc" format (length-prefixed NAL units) and
 * `avcC` is the encoder's decoderConfig.description. Constant frame rate, no B-frames (Baseline profile).
 */

export interface Mp4Sample {
  data: Uint8Array;
  key: boolean;
}

export interface Mp4Track {
  width: number;
  height: number;
  fps: number;
  avcC: Uint8Array;
  samples: Mp4Sample[];
}

const enc = new TextEncoder();

function u32(n: number) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0);
  return b;
}
function u16(n: number) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n & 0xffff);
  return b;
}
const u8 = (...n: number[]) => new Uint8Array(n);
const zeros = (n: number) => new Uint8Array(n);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(payload);
  return concat([u32(8 + body.length), enc.encode(type), body]);
}
const fullBox = (type: string, version: number, flags: number, ...payload: Uint8Array[]) => box(type, u8(version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff), ...payload);

// unity transformation matrix (16.16 and 2.30 fixed point)
const MATRIX = concat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);

/** Build a complete .mp4 file. */
export function muxMp4(t: Mp4Track): Uint8Array {
  if (!t.samples.length) throw new Error('No video frames to write');
  const fps = Math.max(1, Math.round(t.fps));
  const timescale = fps * 1000;
  const delta = 1000;
  const duration = t.samples.length * delta;
  const n = t.samples.length;

  const stbl = (chunkOffset: number) =>
    box(
      'stbl',
      fullBox(
        'stsd', 0, 0, u32(1),
        box(
          'avc1',
          zeros(6), u16(1), // reserved, data_reference_index
          zeros(16), // pre_defined, reserved, pre_defined[3]
          u16(t.width), u16(t.height),
          u32(0x00480000), u32(0x00480000), // 72 dpi
          u32(0), u16(1), // reserved, frame_count
          zeros(32), // compressorname
          u16(0x0018), u16(0xffff), // depth, pre_defined = -1
          box('avcC', t.avcC),
        ),
      ),
      fullBox('stts', 0, 0, u32(1), u32(n), u32(delta)),
      fullBox('stss', 0, 0, u32(t.samples.filter((s) => s.key).length), ...t.samples.flatMap((s, i) => (s.key ? [u32(i + 1)] : []))),
      fullBox('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1)), // one chunk holding every sample
      fullBox('stsz', 0, 0, u32(0), u32(n), ...t.samples.map((s) => u32(s.data.length))),
      fullBox('stco', 0, 0, u32(1), u32(chunkOffset)),
    );

  const moov = (chunkOffset: number) =>
    box(
      'moov',
      fullBox('mvhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2)),
      box(
        'trak',
        fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(duration), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(t.width << 16), u32(t.height << 16)),
        box(
          'mdia',
          fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0)), // language "und"
          fullBox('hdlr', 0, 0, u32(0), enc.encode('vide'), zeros(12), enc.encode('Clausto video\0')),
          box(
            'minf',
            fullBox('vmhd', 0, 1, zeros(8)),
            box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
            stbl(chunkOffset),
          ),
        ),
      ),
    );

  const ftyp = box('ftyp', enc.encode('isom'), u32(0x200), enc.encode('isomiso2avc1mp41'));
  const moovSize = moov(0).length; // offsets don't change the size
  const mdatData = concat(t.samples.map((s) => s.data));
  const offset = ftyp.length + moovSize + 8;
  return concat([ftyp, moov(offset), u32(8 + mdatData.length), enc.encode('mdat'), mdatData]);
}

/** Top-level and nested boxes as [path, size] pairs (for tests and debugging). */
export function listBoxes(b: Uint8Array, from = 0, to = b.length, prefix = ''): [string, number][] {
  const out: [string, number][] = [];
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl']);
  for (let o = from; o + 8 <= to; ) {
    const size = view.getUint32(o);
    const type = String.fromCharCode(...b.subarray(o + 4, o + 8));
    if (size < 8) break;
    out.push([prefix + type, size]);
    if (containers.has(type)) out.push(...listBoxes(b, o + 8, o + size, `${prefix}${type}/`));
    o += size;
  }
  return out;
}
