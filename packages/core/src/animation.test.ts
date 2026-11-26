import { describe, expect, it } from 'vitest';
import { keyframeAnimation, sampleAnimation, trajectoryAnimation, vibrationAnimation } from './animation';
import type { Vec3 } from './vec';

const base: Vec3[] = [
  [0, 0, 0],
  [1, 0, 0],
];

describe('animation', () => {
  it('vibration loops and peaks at the amplitude', () => {
    const a = vibrationAnimation(base, [[0, 1, 0], [0, -1, 0]], 0.5, { steps: 4 });
    expect(a.times).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(a.frames[1][0][1]).toBeCloseTo(0.5);
    expect(a.frames[3][1][1]).toBeCloseTo(0.5);
    expect(a.frames[4][0][1]).toBeCloseTo(a.frames[0][0][1]);
  });
  it('keyframes sort by time and interpolate', () => {
    const a = keyframeAnimation([
      { time: 2, positions: [[2, 0, 0], [3, 0, 0]] },
      { time: 0, positions: base },
    ]);
    expect(a.times).toEqual([0, 2]);
    expect(sampleAnimation(a, 1)[0]).toEqual([1, 0, 0]);
    expect(sampleAnimation(a, 5)[1]).toEqual([3, 0, 0]);
  });
  it('rejects mismatched atom counts', () => {
    expect(() => keyframeAnimation([{ time: 0, positions: base }, { time: 1, positions: [[0, 0, 0]] }])).toThrow();
    expect(() => trajectoryAnimation([base, [[0, 0, 0]]])).toThrow();
    expect(() => keyframeAnimation([{ time: 0, positions: base }])).toThrow();
  });
});
