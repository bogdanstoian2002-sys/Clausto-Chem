import { describe, expect, it } from 'vitest';
import { isosurface, sampleGrid } from './isosurface';

/** A field on an n³ grid of step h centred on the origin. */
function field(n: number, h: number, f: (x: number, y: number, z: number) => number) {
  const v = new Float32Array(n * n * n);
  const o = (-(n - 1) * h) / 2;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) v[(i * n + j) * n + k] = f(o + i * h, o + j * h, o + k * h);
  return { v, origin: [o, o, o] as [number, number, number], axes: [[h, 0, 0], [0, h, 0], [0, 0, h]] as [[number, number, number], [number, number, number], [number, number, number]] };
}

describe('isosurface', () => {
  const { v, origin, axes } = field(40, 0.1, (x, y, z) => 1 - Math.hypot(x, y, z)); // a ball of radius 1
  const mesh = isosurface(v, [40, 40, 40], 0, origin, axes);
  it('puts the vertices on the surface', () => {
    const n = mesh.positions.length / 3;
    expect(n).toBeGreaterThan(500);
    for (let k = 0; k < n; k++) expect(Math.hypot(mesh.positions[3 * k], mesh.positions[3 * k + 1], mesh.positions[3 * k + 2])).toBeCloseTo(1, 1);
  });
  it('is closed (Euler characteristic 2) with normals pointing outwards', () => {
    const edges = new Set<string>();
    const tri = mesh.indices;
    let outward = 0;
    for (let t = 0; t < tri.length; t += 3) {
      const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]];
      for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.add(p < q ? `${p}-${q}` : `${q}-${p}`);
      const P = (i: number) => [mesh.positions[3 * i], mesh.positions[3 * i + 1], mesh.positions[3 * i + 2]];
      const [A, B, C] = [P(a), P(b), P(c)];
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      const nrm = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      if (nrm[0] * A[0] + nrm[1] * A[1] + nrm[2] * A[2] > 0) outward++;
    }
    const V = mesh.positions.length / 3;
    const F = tri.length / 3;
    expect(V - edges.size + F).toBe(2);
    expect(outward / F).toBeGreaterThan(0.99);
  });
  it('gives the negative lobe with sign −1, and nothing when the value is never reached', () => {
    const lobe = field(30, 0.1, (x, y, z) => -Math.max(0, 0.5 - Math.hypot(x - 0.3, y, z))); // only negative
    const neg = isosurface(lobe.v, [30, 30, 30], 0.1, lobe.origin, lobe.axes, -1);
    expect(neg.indices.length).toBeGreaterThan(0);
    expect(isosurface(lobe.v, [30, 30, 30], 0.1, lobe.origin, lobe.axes, 1).indices.length).toBe(0);
  });
});

describe('sampleGrid', () => {
  it('reproduces a linear field exactly, on a skewed grid too', () => {
    const n: [number, number, number] = [6, 7, 8];
    const origin: [number, number, number] = [-1, 0.5, 2];
    const axes: [[number, number, number], [number, number, number], [number, number, number]] = [[0.3, 0.05, 0], [0, 0.25, 0.02], [0.01, 0, 0.2]];
    const f = (x: number, y: number, z: number) => 2 * x - y + 3 * z;
    const values = new Float32Array(n[0] * n[1] * n[2]);
    for (let i = 0; i < n[0]; i++)
      for (let j = 0; j < n[1]; j++)
        for (let k = 0; k < n[2]; k++) {
          const p = [0, 1, 2].map((d) => origin[d] + i * axes[0][d] + j * axes[1][d] + k * axes[2][d]);
          values[(i * n[1] + j) * n[2] + k] = f(p[0], p[1], p[2]);
        }
    // points inside the grid
    const pts = [[-0.5, 1.2, 2.6], [0.1, 1.9, 3.1], [-0.9, 0.6, 2.05]];
    const out = sampleGrid(values, n, origin, axes, Float32Array.from(pts.flat()));
    pts.forEach((p, q) => expect(out[q]).toBeCloseTo(f(p[0], p[1], p[2]), 4));
  });
});
