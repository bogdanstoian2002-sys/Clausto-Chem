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

import { bestFitRotation, rigidBlend, rigidKeyframeAnimation, rotateByQuat } from './animation';

describe('rigid keyframes', () => {
  const water: Vec3[] = [
    [0, 0, 0],
    [0.76, 0.59, 0],
    [-0.76, 0.59, 0],
  ];
  // the same water turned 180° about z and moved 3 Å along x
  const turned: Vec3[] = water.map(([x, y, z]) => [-x + 3, -y, z]);
  const d = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

  it('finds the rotation between two poses', () => {
    const c = (pts: Vec3[]) => pts.map((p) => p.map((v, k) => v - pts.reduce((s, q) => s + q[k], 0) / pts.length) as Vec3);
    const q = bestFitRotation(c(water), c(turned));
    const r = rotateByQuat(q, [1, 0, 0]);
    expect(r[0]).toBeCloseTo(-1, 6);
    expect(r[1]).toBeCloseTo(0, 6);
  });

  it('keeps bond lengths while turning, unlike straight lines', () => {
    const mid = rigidBlend(water, turned, [[0, 1, 2]], 0.5);
    expect(d(mid[0], mid[1])).toBeCloseTo(d(water[0], water[1]), 6);
    expect(d(mid[1], mid[2])).toBeCloseTo(d(water[1], water[2]), 6);
    const linear = rigidBlend(water, turned, [], 0.5);
    expect(d(linear[1], linear[2])).toBeLessThan(0.01); // the two H collapse onto each other
  });

  it('hits both keyframes exactly, including internal changes', () => {
    const stretched: Vec3[] = turned.map((p, i) => (i === 1 ? [p[0] - 0.2, p[1] - 0.1, p[2]] : p));
    const end = rigidBlend(water, stretched, [[0, 1, 2]], 1);
    end.forEach((p, i) => p.forEach((v, k) => expect(v).toBeCloseTo(stretched[i][k], 9)));
    const anim = rigidKeyframeAnimation([{ time: 0, positions: water }, { time: 1, positions: stretched }], [[0, 1, 2]], { fps: 10 });
    expect(anim.times).toHaveLength(11);
    expect(anim.frames[10]).toEqual(stretched);
    expect(anim.frames[0]).toEqual(water);
  });
});

import { bondVisibilityAt, keyframeBonds, poseAt } from './animation';
import { moleculeFromAtoms } from './molecule';

describe('bonds forming and breaking', () => {
  // A-B bonded at t=0; B moves away and bonds to C at t=1
  const p0: Vec3[] = [[0, 0, 0], [1.5, 0, 0], [5, 0, 0]];
  const p1: Vec3[] = [[0, 0, 0], [3.5, 0, 0], [5, 0, 0]];
  const keys = [
    { time: 0, positions: p0, bonds: [{ a: 0, b: 1, order: 1 as const }] },
    { time: 1, positions: p1, bonds: [{ a: 2, b: 1, order: 1 as const }] },
  ];
  it('lists every bond with its visibility per keyframe', () => {
    expect(keyframeBonds(keys)).toEqual([
      { a: 0, b: 1, order: 1, visibility: [1, 0] },
      { a: 1, b: 2, order: 1, visibility: [0, 1] },
    ]);
    // unchanged bonds, or keyframes recorded without bonds: nothing to animate
    expect(keyframeBonds([keys[0], { ...keys[1], bonds: keys[0].bonds }])).toBeUndefined();
    expect(keyframeBonds([keys[0], { time: 1, positions: p1 }])).toBeUndefined();
  });
  it('fades bonds in and out through the sampled animation', () => {
    const anim = rigidKeyframeAnimation(keys, [], { fps: 4 });
    expect(anim.bonds!.map((b) => b.visibility)).toEqual([
      [1, 0.75, 0.5, 0.25, 0],
      [0, 0.25, 0.5, 0.75, 1],
    ]);
    expect(bondVisibilityAt(anim, 0.125)).toEqual([0.875, 0.125]);
    const mol = moleculeFromAtoms(p0.map((position) => ({ element: 'C', position })));
    const mid = poseAt(mol, anim, 0.5);
    expect(mid.atoms[1].position[0]).toBeCloseTo(2.5);
    expect(mid.bonds).toEqual([
      { a: 0, b: 1, order: 1, fade: 0.5 },
      { a: 1, b: 2, order: 1, fade: 0.5 },
    ]);
    expect(poseAt(mol, anim, 1).bonds).toEqual([{ a: 1, b: 2, order: 1 }]);
  });
  it('cross-fades a bond whose order changes', () => {
    const b = keyframeBonds([
      { time: 0, positions: p0, bonds: [{ a: 0, b: 1, order: 1 }] },
      { time: 1, positions: p0, bonds: [{ a: 1, b: 0, order: 2 }] },
    ]);
    expect(b?.map((x) => [x.order, x.visibility])).toEqual([[1, [1, 0]], [2, [0, 1]]]);
  });
});
