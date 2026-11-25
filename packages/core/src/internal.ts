import type { Molecule } from './molecule';
import { neighbors } from './molecule';
import { type Vec3, angleDeg, cross, dihedralDeg, distance, normalize, perpendicular, scale, sub, length } from './vec';
import { rotateAtoms, translateAtoms } from './transform';

/**
 * Atoms that move with `moving` when the `fixed`–`moving` connection is edited: everything reachable from
 * `moving` without passing through `fixed`. If that reaches `fixed` anyway (a ring), only `moving` moves.
 */
export function sideOf(mol: Molecule, fixed: number, moving: number): number[] {
  const seen = new Set([moving]);
  const stack = [moving];
  while (stack.length) {
    const i = stack.pop()!;
    for (const j of neighbors(mol, i)) {
      if (i === moving && j === fixed) continue;
      if (j === fixed) return [moving];
      if (!seen.has(j)) {
        seen.add(j);
        stack.push(j);
      }
    }
  }
  return [...seen];
}

/** Set the a–b distance by moving b and everything attached to it. */
export function setDistance(mol: Molecule, a: number, b: number, target: number): Molecule {
  const pa = mol.atoms[a].position;
  const pb = mol.atoms[b].position;
  const cur = distance(pa, pb);
  if (cur < 1e-9 || target <= 0) return mol;
  return translateAtoms(mol, sideOf(mol, a, b), scale(normalize(sub(pb, pa)), target - cur));
}

/** Set the a–b–c angle (degrees) by rotating c and everything attached to it about b. */
export function setAngle(mol: Molecule, a: number, b: number, c: number, targetDeg: number): Molecule {
  const [pa, pb, pc] = [a, b, c].map((i) => mol.atoms[i].position);
  const u = sub(pa, pb);
  const v = sub(pc, pb);
  let axis: Vec3 = cross(u, v);
  if (length(axis) < 1e-8) axis = perpendicular(u);
  const delta = ((targetDeg - angleDeg(pa, pb, pc)) * Math.PI) / 180;
  return rotateAtoms(mol, sideOf(mol, b, c), pb, axis, delta);
}

/** Set the a–b–c–d dihedral (degrees) by rotating d's side of the b–c bond. */
export function setDihedral(mol: Molecule, a: number, b: number, c: number, d: number, targetDeg: number): Molecule {
  const [pa, pb, pc, pd] = [a, b, c, d].map((i) => mol.atoms[i].position);
  let delta = targetDeg - dihedralDeg(pa, pb, pc, pd);
  delta = ((((delta + 180) % 360) + 360) % 360) - 180;
  const side = sideOf(mol, b, c).filter((i) => i !== c);
  return rotateAtoms(mol, side.includes(d) ? side : [d], pc, sub(pc, pb), (delta * Math.PI) / 180);
}
