import type { Vec3 } from './vec';

/** Eigenvalues of a small symmetric matrix (Jacobi rotations). */
function symmetricEigenvalues(m: number[][]): number[] {
  const a = m.map((r) => [...r]);
  const n = a.length;
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
      }
    }
  }
  return a.map((r, i) => r[i]);
}

/**
 * Root-mean-square deviation (Å) of two geometries with the same atom order, after the best superposition
 * (translation and proper rotation, no mirror image). Horn's quaternion method: the best rotation's overlap is the
 * largest eigenvalue of a 4×4 matrix built from the cross-covariance.
 */
export function rmsd(a: Vec3[], b: Vec3[]): number {
  const n = a.length;
  if (!n || n !== b.length) return NaN;
  const ca = [0, 1, 2].map((k) => a.reduce((s, p) => s + p[k], 0) / n);
  const cb = [0, 1, 2].map((k) => b.reduce((s, p) => s + p[k], 0) / n);
  let ga = 0;
  let gb = 0;
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const x = [a[i][0] - ca[0], a[i][1] - ca[1], a[i][2] - ca[2]];
    const y = [b[i][0] - cb[0], b[i][1] - cb[1], b[i][2] - cb[2]];
    ga += x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
    gb += y[0] * y[0] + y[1] * y[1] + y[2] * y[2];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += x[r] * y[c];
  }
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const K = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  const lambda = Math.max(...symmetricEigenvalues(K));
  return Math.sqrt(Math.max(0, (ga + gb - 2 * lambda) / n));
}
