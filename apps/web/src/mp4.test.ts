import { describe, expect, it } from 'vitest';
import { listBoxes, muxMp4 } from './mp4';

describe('mp4 writer', () => {
  const samples = [
    { data: new Uint8Array([0, 0, 0, 2, 0x65, 1]), key: true },
    { data: new Uint8Array([0, 0, 0, 1, 0x41]), key: false },
    { data: new Uint8Array([0, 0, 0, 1, 0x41, 9, 9]), key: false },
  ];
  const file = muxMp4({ width: 640, height: 360, fps: 30, avcC: new Uint8Array([1, 0x42, 0, 0x1f, 0xff, 0xe0, 0]), samples });
  const boxes = listBoxes(file);
  const names = boxes.map(([n]) => n);

  it('lays out ftyp, moov and mdat with a full sample table', () => {
    expect(names.filter((n) => !n.includes('/'))).toEqual(['ftyp', 'moov', 'mdat']);
    for (const b of ['moov/mvhd', 'moov/trak/tkhd', 'moov/trak/mdia/mdhd', 'moov/trak/mdia/minf/stbl/stsd', 'moov/trak/mdia/minf/stbl/stsz', 'moov/trak/mdia/minf/stbl/stco', 'moov/trak/mdia/minf/stbl/stss'])
      expect(names).toContain(b);
    // box sizes add up to the file
    expect(boxes.filter(([n]) => !n.includes('/')).reduce((s, [, size]) => s + size, 0)).toBe(file.length);
  });

  it('points the chunk offset at the first sample in mdat', () => {
    const view = new DataView(file.buffer);
    const at = (needle: string) => {
      for (let i = 0; i < file.length - 4; i++) if (String.fromCharCode(...file.subarray(i, i + 4)) === needle) return i;
      return -1;
    };
    const stco = at('stco');
    const offset = view.getUint32(stco + 12);
    expect(Array.from(file.subarray(offset, offset + 6))).toEqual([0, 0, 0, 2, 0x65, 1]);
    // durations: 3 frames at 30 fps = 0.1 s
    const mvhd = at('mvhd');
    expect(view.getUint32(mvhd + 20) / view.getUint32(mvhd + 16)).toBeCloseTo(0.1);
    // sync samples: only the first
    const stss = at('stss');
    expect([view.getUint32(stss + 8), view.getUint32(stss + 12)]).toEqual([1, 1]);
  });

  it('refuses an empty video', () => {
    expect(() => muxMp4({ width: 2, height: 2, fps: 30, avcC: new Uint8Array(), samples: [] })).toThrow(/No video frames/);
  });
});
