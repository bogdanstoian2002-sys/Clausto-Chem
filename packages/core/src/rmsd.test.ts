import { describe, expect, it } from 'vitest';
import { rmsd } from './rmsd';
import { rotateAbout, type Vec3 } from './vec';

// a chiral, irregular set of points (no symmetry to hide mistakes)
const A: Vec3[] = [
  [0, 0, 0],
  [1.52, 0, 0],
  [2.1, 1.4, 0.1],
  [-0.5, -0.9, 0.8],
  [1.9, -0.7, -1.2],
  [3.5, 1.6, 0.4],
];

describe('rmsd', () => {
  it('is zero for a moved and turned copy', () => {
    const B = A.map((p) => rotateAbout(p, [0.3, -0.2, 0.5], [0.2, 0.9, -0.4], 1.234)).map((p): Vec3 => [p[0] + 5, p[1] - 3, p[2] + 2]);
    expect(rmsd(A, B)).toBeLessThan(1e-6);
    expect(rmsd(B, A)).toBeLessThan(1e-6);
  });

  it('gives the deviation left after the best fit', () => {
    // one atom moved by 0.6 Å along z, the rest in place: the fit can only spread it out, never make it worse
    const B = A.map((p, i): Vec3 => (i === 5 ? [p[0], p[1], p[2] + 0.6] : p));
    const plain = 0.6 / Math.sqrt(A.length);
    const r = rmsd(A, B);
    expect(r).toBeGreaterThan(0.05);
    expect(r).toBeLessThanOrEqual(plain + 1e-12);
    // the same after turning B
    const C = B.map((p) => rotateAbout(p, [0, 0, 0], [1, 1, 0], 2));
    expect(rmsd(A, C)).toBeCloseTo(r, 9);
  });

  it('does not match a mirror image', () => {
    const M = A.map((p): Vec3 => [-p[0], p[1], p[2]]);
    expect(rmsd(A, M)).toBeGreaterThan(0.1);
    expect(rmsd(A, A.slice(1))).toBeNaN();
  });
});
