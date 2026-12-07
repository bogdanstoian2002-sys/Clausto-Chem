import { type Molecule, neighbors } from './molecule';
import { type Vec3, add, cross, dot, length, normalize, perpendicular, rotateAbout, scale, sub } from './vec';

export type Axis = 'x' | 'y' | 'z';
export const AXIS_VECTORS: Record<Axis, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

function mapSelected(mol: Molecule, indices: number[], f: (p: Vec3) => Vec3): Molecule {
  const set = new Set(indices);
  return { ...mol, atoms: mol.atoms.map((a, i) => (set.has(i) ? { ...a, position: f(a.position) } : a)) };
}

export function translateAtoms(mol: Molecule, indices: number[], delta: Vec3): Molecule {
  return mapSelected(mol, indices, (p) => add(p, delta));
}

export function rotateAtoms(mol: Molecule, indices: number[], center: Vec3, axis: Vec3, angleRad: number): Molecule {
  return mapSelected(mol, indices, (p) => rotateAbout(p, center, axis, angleRad));
}

/**
 * Reflect positions through the plane through `center` with normal `normal`. For the whole molecule this is
 * its mirror image: the other enantiomer of a chiral molecule (bonds and everything else stay as they are).
 */
export function mirrorAtoms(mol: Molecule, indices: number[], center: Vec3, normal: Vec3): Molecule {
  const n = normalize(normal);
  if (!Number.isFinite(n[0]) || length(n) < 0.5) throw new Error('The mirror plane needs a non-zero normal');
  return mapSelected(mol, indices, (p) => sub(p, scale(n, 2 * dot(sub(p, center), n))));
}

/** Scale positions about `center`. With an axis, only the component along that axis is scaled. */
export function scaleAtoms(mol: Molecule, indices: number[], center: Vec3, factor: number, axis?: Vec3): Molecule {
  return mapSelected(mol, indices, (p) => {
    const v = sub(p, center);
    if (!axis) return add(center, scale(v, factor));
    const along = dot(v, axis);
    return add(add(center, v), scale(axis, along * (factor - 1)));
  });
}

/** Eigenvectors of a symmetric 3x3 matrix (Jacobi), sorted by eigenvalue, largest first. */
export function symmetricEigen(m: number[][]): { values: number[]; vectors: Vec3[] } {
  const a = m.map((r) => [...r]);
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-20) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(a[p][q]) < 1e-15) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const sn = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p];
        const akq = a[k][q];
        a[k][p] = c * akp - sn * akq;
        a[k][q] = sn * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k];
        const aqk = a[q][k];
        a[p][k] = c * apk - sn * aqk;
        a[q][k] = sn * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p];
        const vkq = v[k][q];
        v[k][p] = c * vkp - sn * vkq;
        v[k][q] = sn * vkp + c * vkq;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  return { values: order.map((i) => a[i][i]), vectors: order.map((i) => [v[0][i], v[1][i], v[2][i]] as Vec3) };
}

/** A right-handed frame whose X is `x`. */
function frameFromX(x: Vec3): Record<Axis, Vec3> {
  const X = normalize(x);
  const Y = normalize(perpendicular(X));
  return { x: X, y: Y, z: cross(X, Y) };
}

/**
 * Local axes for a selection, used when an axis key is pressed twice (Blender's "local" orientation):
 * - one atom: X along its bond (from its first bonded neighbour), so G X X moves it along the bond;
 * - two atoms: X from the first to the second;
 * - more: principal axes, X along the longest spread and Z the normal of a flat selection (a ring's normal).
 * Falls back to the global axes when there is no direction to use.
 */
export function localAxes(mol: Molecule, indices: number[]): Record<Axis, Vec3> {
  const P = indices.map((i) => mol.atoms[i].position);
  if (P.length === 1) {
    const nb = neighbors(mol, indices[0]);
    const d = nb.length ? sub(P[0], mol.atoms[nb[0]].position) : null;
    return d && length(d) > 1e-6 ? frameFromX(d) : AXIS_VECTORS;
  }
  if (P.length === 2) {
    const d = sub(P[1], P[0]);
    return length(d) > 1e-6 ? frameFromX(d) : AXIS_VECTORS;
  }
  const c = scale(P.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / P.length);
  const m = [0, 1, 2].map((r) => [0, 1, 2].map((k) => P.reduce((s, p) => s + (p[r] - c[r]) * (p[k] - c[k]), 0) / P.length));
  const { values, vectors } = symmetricEigen(m);
  if (values[0] < 1e-10) return AXIS_VECTORS;
  // collinear: only the first direction is meaningful
  if (values[1] < 1e-8 * values[0]) return frameFromX(vectors[0]);
  const X = normalize(vectors[0]);
  const Y = normalize(sub(vectors[1], scale(X, dot(vectors[1], X))));
  return { x: X, y: Y, z: cross(X, Y) };
}
