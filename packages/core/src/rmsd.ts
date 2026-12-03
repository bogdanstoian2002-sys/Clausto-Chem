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

export interface Superposition {
  /** Rotation matrix (row major) applied to a point already moved to `from`'s centre. */
  rotation: number[][];
  /** Centre of the moving geometry, and of the one it was put on. */
  fromCenter: Vec3;
  ontoCenter: Vec3;
  /** RMSD after the superposition, in Å. */
  rmsd: number;
  /** Where a point of the moving structure ends up. */
  apply: (p: Vec3) => Vec3;
}

/** The quaternion of the largest eigenvalue of a 4×4 symmetric matrix, by shifted power iteration. */
function topEigenvector(K: number[][], lambda: number): number[] {
  const n = 4;
  // shift so the wanted eigenvalue is the one with the largest magnitude, then iterate
  const shift = lambda + 1 + Math.max(...K.map((r) => r.reduce((s, v) => s + Math.abs(v), 0)));
  const M = K.map((r, i) => r.map((v, j) => (i === j ? v + shift : v)));
  let q = [1, 0.3, -0.2, 0.1];
  for (let it = 0; it < 200; it++) {
    const next = M.map((r) => r.reduce((s, v, j) => s + v * q[j], 0));
    const norm = Math.hypot(...next);
    if (!norm || !Number.isFinite(norm)) break;
    const unit = next.map((v) => v / norm);
    let change = 0;
    for (let i = 0; i < n; i++) change += Math.abs(unit[i] - q[i]);
    q = unit;
    if (change < 1e-12) break;
  }
  return q;
}

/**
 * The rotation and translation that put `from` on `onto` as closely as possible (Horn's quaternion method, a proper
 * rotation only, so a mirror image is never produced). The two lists are atom for atom, in the same order.
 *
 * Used to compare one structure with another: a docked pose against the crystal pose, an optimized geometry against
 * the X-ray one, one conformer against the next.
 */
export function superpose(from: Vec3[], onto: Vec3[]): Superposition | null {
  const n = from.length;
  if (n < 2 || n !== onto.length) return null;
  const ca = [0, 1, 2].map((k) => from.reduce((s, p) => s + p[k], 0) / n) as Vec3;
  const cb = [0, 1, 2].map((k) => onto.reduce((s, p) => s + p[k], 0) / n) as Vec3;
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const x = [from[i][0] - ca[0], from[i][1] - ca[1], from[i][2] - ca[2]];
    const y = [onto[i][0] - cb[0], onto[i][1] - cb[1], onto[i][2] - cb[2]];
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
  const [w, x, y, z] = topEigenvector(K, lambda);
  // the quaternion as a rotation matrix (it turns `from` onto `onto`)
  const rotation = [
    [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z],
  ];
  const apply = (p: Vec3): Vec3 => {
    const d = [p[0] - ca[0], p[1] - ca[1], p[2] - ca[2]];
    return [0, 1, 2].map((k) => cb[k] + rotation[k][0] * d[0] + rotation[k][1] * d[1] + rotation[k][2] * d[2]) as Vec3;
  };
  const moved = from.map(apply);
  let s = 0;
  for (let i = 0; i < n; i++) s += (moved[i][0] - onto[i][0]) ** 2 + (moved[i][1] - onto[i][1]) ** 2 + (moved[i][2] - onto[i][2]) ** 2;
  return { rotation, fromCenter: ca, ontoCenter: cb, rmsd: Math.sqrt(s / n), apply };
}
