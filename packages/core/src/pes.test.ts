import { describe, expect, it } from 'vitest';
import { buildSurface, contourSegments, detectScanAxes, lowestPath, relative, surfaceTable, type PesFrame } from './pes';
import type { Atom } from './molecule';

const H = (z: number, x = 0): Atom => ({ element: 'H', position: [x, 0, z] });

/**
 * Three atoms in a line, r1 between the first two and r2 between the last two, with a surface of two valleys and
 * a pass between them: E = (u² − 0.25)² + v², u = r1 − r2, v = r1 + r2 − 3. Minima at u = ±0.5 (r1, r2 = 1.75,
 * 1.25 and 1.25, 1.75), the saddle at r1 = r2 = 1.5 with E = 0.0625.
 */
const valleys = (r1: number, r2: number) => {
  const u = r1 - r2;
  const v = r1 + r2 - 3;
  return (u * u - 0.25) ** 2 + v * v;
};

function grid(start: number, step: number, count: number, energy = valleys): PesFrame[] {
  const frames: PesFrame[] = [];
  for (let i = 0; i < count; i++)
    for (let j = 0; j < count; j++) {
      const r1 = start + step * i;
      const r2 = start + step * j;
      frames.push({ atoms: [H(0), H(r1), H(r1 + r2)], energy: energy(r1, r2) });
    }
  return frames;
}

describe('the scanned coordinates', () => {
  it('finds the two distances of a 2D scan from the geometries alone, not the third that follows from them', () => {
    const axes = detectScanAxes(grid(1, 0.05, 21));
    expect(axes?.map((a) => a.atoms)).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it('finds the one coordinate of a 1D scan, and not a spectator that wanders', () => {
    const frames: PesFrame[] = [];
    for (let k = 0; k < 15; k++) {
      const r = 1.2 + 0.05 * k;
      frames.push({ atoms: [H(0), H(r), H(5 + Math.sin(k * 7) * 0.3, 3)], energy: ((r - 1.5) ** 2 - 0.04) ** 2 });
    }
    expect(detectScanAxes(frames)?.map((a) => a.atoms)).toEqual([[0, 1]]);
  });

  it('says nothing for frames that are not a scan', () => {
    const frames: PesFrame[] = Array.from({ length: 12 }, (_, k) => ({ atoms: [H(0), H(1 + Math.sin(k) * 0.2), H(2.4 + Math.cos(k * 3) * 0.3)], energy: -k }));
    expect(detectScanAxes(frames)).toBeNull();
  });
});

describe('the surface of a 2D scan', () => {
  const frames = grid(1, 0.05, 21);
  const axes = detectScanAxes(frames)!;
  const s = buildSurface(frames, axes)!;

  it('puts every frame on its grid point, in whatever order the program ran them', () => {
    expect(s.dims).toBe(2);
    expect(s.xs.length).toBe(21);
    expect(s.ys.length).toBe(21);
    const shuffled = [...frames].reverse();
    const t = buildSurface(shuffled, axes)!;
    expect(t.energy).toEqual(s.energy);
  });

  it('finds the two valleys and the pass between them', () => {
    const minima = s.stationary.filter((p) => p.kind === 'minimum');
    const saddles = s.stationary.filter((p) => p.kind === 'saddle');
    expect(minima.length).toBe(2);
    // the two are equally deep, so which is A is a coin toss
    expect(minima.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).sort()).toEqual(['1.25,1.75', '1.75,1.25']);
    expect(minima.map((p) => p.label).sort()).toEqual(['A', 'B']);
    expect(saddles.length).toBe(1);
    expect(saddles[0].label).toBe('TS1');
    expect(saddles[0].x).toBeCloseTo(1.5, 3);
    expect(saddles[0].energy).toBeCloseTo(0.0625, 4);
  });

  it('places a saddle point that falls between the grid points where it is, from the points around it', () => {
    // the same surface on a grid shifted by half a step: no grid point at r1 = r2 = 1.5
    const off = buildSurface(grid(1.025, 0.05, 20), axes)!;
    const ts = off.stationary.find((p) => p.kind === 'saddle')!;
    expect(ts).toBeDefined();
    expect(ts.x).toBeCloseTo(1.5, 2);
    expect(ts.y).toBeCloseTo(1.5, 2);
    expect(ts.energy).toBeCloseTo(0.0625, 3);
  });

  it('the lowest path from one valley to the other goes over the pass', () => {
    const [a, b] = s.stationary.filter((p) => p.kind === 'minimum');
    const path = lowestPath(s, [a.ix, a.iy], [b.ix, b.iy])!;
    expect(path.steps[0].ix).toBe(a.ix);
    expect(path.steps[path.steps.length - 1].ix).toBe(b.ix);
    expect(path.top.energy).toBeCloseTo(0.0625, 6);
    expect([path.top.x, path.top.y].map((v) => +v.toFixed(2))).toEqual([1.5, 1.5]);
    expect(relative(s, path.top.energy, 'kcal')).toBeCloseTo(0.0625 * 627.5094740631, 3);
  });

  it('draws contour lines, leaves holes where the scan has none, and copies as a matrix', () => {
    const seg = contourSegments(s, 0.1);
    expect(seg.length).toBeGreaterThan(20);
    expect(seg.every((q) => q.every((v) => v >= 0 && v <= 20))).toBe(true);
    const holed = buildSurface(
      frames.filter((_, k) => k !== 30),
      axes,
    )!;
    expect(holed.energy.flat().filter((v) => v === null).length).toBe(1);
    const table = surfaceTable(s, 'kcal').split('\n');
    expect(table.length).toBe(22);
    expect(table[1].split('\t').length).toBe(22);
  });
});

describe('noise in a scan', () => {
  it('makes no minima or saddle points of its own: dents a few tenths of a kcal/mol deep are not valleys', () => {
    // the same two valleys, with every point jittered by up to ±0.1 kcal/mol, as an SCF landing in a slightly
    // different place from step to step does
    let seed = 7;
    const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * (0.2 / 627.5);
    const s = buildSurface(
      grid(1, 0.05, 21, (r1, r2) => valleys(r1, r2) * 0.05 + jitter()),
      [
        { atoms: [0, 1], kind: 'distance' },
        { atoms: [1, 2], kind: 'distance' },
      ],
    )!;
    expect(s.stationary.filter((p) => p.kind === 'minimum').length).toBe(2);
    expect(s.stationary.filter((p) => p.kind === 'saddle').length).toBe(1);
  });
});

describe('the curve of a 1D scan', () => {
  it('marks the two minima and the top between them, refined between the points, and the frame of each', () => {
    const frames: PesFrame[] = [];
    for (let k = 0; k < 17; k++) {
      const r = 1.1 + 0.05 * k;
      // a step that is not the end of an optimisation does not count
      frames.push({ atoms: [H(0), H(r + 0.3)], energy: 5, optimized: false });
      frames.push({ atoms: [H(0), H(r)], energy: ((r - 1.52) ** 2 - 0.04) ** 2, optimized: true });
    }
    const s = buildSurface(frames, [{ atoms: [0, 1], kind: 'distance' }])!;
    expect(s.dims).toBe(1);
    expect(s.xs.length).toBe(17);
    const top = s.stationary.find((p) => p.kind === 'maximum')!;
    expect(top.label).toBe('TS1');
    expect(top.x).toBeCloseTo(1.52, 2);
    expect(top.energy).toBeCloseTo(0.0016, 4);
    expect(frames[top.frame].optimized).toBe(true);
    const minima = s.stationary.filter((p) => p.kind === 'minimum').sort((a, b) => a.x - b.x);
    expect(minima.length).toBe(2);
    expect(minima[0].x).toBeCloseTo(1.32, 1);
    expect(minima[1].x).toBeCloseTo(1.72, 1);
  });
});
