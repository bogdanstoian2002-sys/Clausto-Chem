import { describe, expect, it } from 'vitest';
import { animationDuration, grownPoints, orbitalShowAnimation, stageAt, surfaceAnchors, type Vec3 } from './index';

const atoms: Vec3[] = [
  [0, 0, 0],
  [1.4, 0, 0],
  [0.7, 1.2, 0],
];

describe('orbital show', () => {
  it('turns once, grows the surface, then turns again', () => {
    const a = orbitalShowAnimation(atoms, { spinSeconds: 2, growSeconds: 1, hold: 0.5, fps: 20 });
    const T = animationDuration(a);
    expect(T).toBeCloseTo(0.5 + 2 + 0.3 + 1 + 0.5 + 2 + 0.5, 9);
    expect(a.frames.every((f) => f === a.frames[0])).toBe(true);
    expect(a.stage!.center[0]).toBeCloseTo(0.7, 9);
    // before: still, no surface; after the first turn: one full turn, still no surface
    expect(stageAt(a, 0)).toMatchObject({ spin: 0, grow: 0 });
    const afterTurn = stageAt(a, 2.6)!;
    expect(afterTurn.spin).toBeCloseTo(2 * Math.PI, 6);
    expect(afterTurn.grow).toBe(0);
    // the surface grows only while the molecule stands still
    const mid = stageAt(a, 2.8 + 0.5)!;
    expect(mid.spin).toBeCloseTo(2 * Math.PI, 6);
    expect(mid.grow).toBeGreaterThan(0.5);
    expect(mid.grow).toBeLessThan(1);
    const end = stageAt(a, T)!;
    expect(end.spin).toBeCloseTo(4 * Math.PI, 6);
    expect(end.grow).toBe(1);
    // growth never goes back, the turn never reverses
    for (let k = 1; k < a.times.length; k++) {
      expect(a.stage!.grow[k]).toBeGreaterThanOrEqual(a.stage!.grow[k - 1]);
      expect(a.stage!.spin[k]).toBeGreaterThanOrEqual(a.stage!.spin[k - 1] - 1e-12);
    }
  });

  it('shrinks a surface smoothly into its atoms', () => {
    const pts = new Float32Array([0, 0, 0.8, 1.4, 0, -0.8, 0.7, 2, 0, 0.7, 0.4, 0]);
    const anchors = surfaceAnchors(pts, atoms);
    for (let v = 0; v < 4; v++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += anchors.weights[4 * v + k];
      expect(sum).toBeCloseTo(1, 6);
    }
    // the nearest atom weighs most
    expect(anchors.joints[0]).toBe(0);
    expect(anchors.joints[4]).toBe(1);
    expect(anchors.joints[8]).toBe(2);
    // full size at 1, at the anchors at 0, in between halfway
    expect([...grownPoints(pts, atoms, anchors, 1)]).toEqual([...pts]);
    const zero = grownPoints(pts, atoms, anchors, 0);
    const half = grownPoints(pts, atoms, anchors, 0.5);
    for (let i = 0; i < pts.length; i++) expect(half[i]).toBeCloseTo((zero[i] + pts[i]) / 2, 6);
    // a point right above atom 0 collapses next to atom 0
    expect(Math.hypot(zero[0], zero[1], zero[2])).toBeLessThan(0.6);
  });
});
