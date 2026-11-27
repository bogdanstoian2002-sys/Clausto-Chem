import { type BondOrder, type Molecule, addAtom, deleteAtoms, idealBondLength, neighbors } from './molecule';
import { type Geometry, siteVectors } from './atomtypes';
import { type Vec3, add, cross, dot, normalize, perpendicular, scale, sub } from './vec';

/** Usual number of bonds for main-group atoms that get hydrogens. Metals, noble gases and dummy atoms are left alone. */
const VALENCE: Record<string, number> = { B: 3, C: 4, Si: 4, Ge: 4, N: 3, P: 3, As: 3, O: 2, S: 2, Se: 2, F: 1, Cl: 1, Br: 1, I: 1 };

// A dative bond still uses up a site (a CO ligand's carbon must not get an H).
const bondWeight = (o: BondOrder) => (o === 'dative' ? 1 : o);

type Frame = [Vec3, Vec3, Vec3];

/** Right-handed frame from a direction and a second, non-parallel one. */
function frame(x: Vec3, y: Vec3): Frame {
  const e1 = normalize(x);
  let e2 = sub(y, scale(e1, dot(y, e1)));
  if (Math.hypot(...e2) < 1e-6) e2 = perpendicular(e1);
  e2 = normalize(e2);
  return [e1, e2, cross(e1, e2)];
}

/** The rotation that takes frame A onto frame B, applied to v. */
function remap(v: Vec3, A: Frame, B: Frame): Vec3 {
  return add(add(scale(B[0], dot(v, A[0])), scale(B[1], dot(v, A[1]))), scale(B[2], dot(v, A[2])));
}

/**
 * Directions for `k` new bonds on an atom whose existing bonds point along the unit vectors `u`,
 * keeping a `geom` arrangement. `hint` (one existing bond only) sets the twist: new bonds are staggered
 * against it (sp³) or in its plane (sp²).
 */
function newBondDirections(u: Vec3[], k: number, geom: Geometry, hint?: Vec3): Vec3[] {
  const ideal = siteVectors(geom);
  if (!u.length) return ideal.slice(0, k);
  if (k === 1 && u.length + 1 === ideal.length) {
    // the last free site: straight away from the other bonds (or out of their plane when they cancel)
    const s = u.reduce<Vec3>((acc, v) => add(acc, v), [0, 0, 0]);
    if (Math.hypot(...s) > 0.15) return [normalize(scale(s, -1))];
    return [normalize(u.length > 1 ? cross(u[0], u[1]) : perpendicular(u[0]))];
  }
  if (u.length === 1) {
    const A = frame(ideal[0], ideal[1]);
    const B = frame(u[0], hint ?? perpendicular(u[0]));
    return ideal.slice(1, 1 + k).map((v) => normalize(remap(v, A, B)));
  }
  // two or more bonds: line up the bisector and the plane of the first two, the rest follow
  const A = frame(add(ideal[0], ideal[1]), sub(ideal[0], ideal[1]));
  const B = frame(add(u[0], u[1]), sub(u[0], u[1]));
  return ideal.slice(2, 2 + k).map((v) => normalize(remap(v, A, B)));
}

/**
 * Fill each atom's usual valence with hydrogens (C gets 4 bonds, N 3, O 2, ...), counting double, triple and
 * aromatic bonds. Geometry follows the bonds: sp³ (tetrahedral), sp² with a double or aromatic bond, sp with a
 * triple bond or two doubles. Only the atoms in `only` are filled when it is given. Metals are left alone, and so
 * is a halogen with no bonds (likely a halide ion). New H atoms are added at the end, so existing indices stay.
 */
export function addHydrogens(mol: Molecule, only?: number[]): { mol: Molecule; added: number } {
  const scope = only?.length ? new Set(only) : null;
  // one atom at a time, so later atoms line up with the hydrogens already placed on their neighbours
  let next = mol;
  let added = 0;
  for (let i = 0; i < mol.atoms.length; i++) {
    const a = mol.atoms[i];
    if (scope && !scope.has(i)) continue;
    const valence = VALENCE[a.element];
    if (!valence) continue;
    const bonds = next.bonds.filter((b) => b.a === i || b.b === i);
    if (!bonds.length && valence === 1) continue;
    const used = Math.round(bonds.reduce((s, b) => s + bondWeight(b.order), 0));
    if (used >= valence) continue;
    const triple = bonds.some((b) => b.order === 3);
    const doubles = bonds.filter((b) => b.order === 2).length;
    const aromatic = bonds.some((b) => b.order === 1.5);
    const geom: Geometry = triple || doubles >= 2 ? 'linear' : doubles || aromatic ? 'trigonal' : 'tetrahedral';
    const nb = bonds.map((b) => (b.a === i ? b.b : b.a));
    const k = Math.min(valence - used, siteVectors(geom).length - nb.length);
    if (k <= 0) continue;
    const p = a.position;
    const u = nb.map((j) => normalize(sub(next.atoms[j].position, p)));
    let hint: Vec3 | undefined;
    if (nb.length === 1) {
      const j = nb[0];
      const q = neighbors(next, j).find((x) => x !== i);
      if (q !== undefined) hint = sub(next.atoms[j].position, next.atoms[q].position);
    }
    const len = idealBondLength(a.element, 'H');
    for (const d of newBondDirections(u, k, geom, hint)) {
      next = addAtom(next, { element: 'H', position: add(p, scale(d, len)) }, i);
      added++;
    }
  }
  return { mol: next, added };
}

/** Delete hydrogens: all of them, or (with `only`) the selected ones and those bonded to selected atoms. */
export function removeHydrogens(mol: Molecule, only?: number[]): { mol: Molecule; removed: number } {
  const scope = only?.length ? new Set(only) : null;
  const del = mol.atoms.flatMap((a, i) => {
    if (a.element !== 'H') return [];
    if (!scope || scope.has(i) || neighbors(mol, i).some((j) => scope.has(j))) return [i];
    return [];
  });
  return { mol: del.length ? deleteAtoms(mol, del) : mol, removed: del.length };
}
