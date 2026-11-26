import type { Molecule } from './molecule';
import { type Vec3, add, dot, rotateAbout, scale, sub } from './vec';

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

/** Scale positions about `center`. With an axis, only the component along that axis is scaled. */
export function scaleAtoms(mol: Molecule, indices: number[], center: Vec3, factor: number, axis?: Vec3): Molecule {
  return mapSelected(mol, indices, (p) => {
    const v = sub(p, center);
    if (!axis) return add(center, scale(v, factor));
    const along = dot(v, axis);
    return add(add(center, v), scale(axis, along * (factor - 1)));
  });
}
