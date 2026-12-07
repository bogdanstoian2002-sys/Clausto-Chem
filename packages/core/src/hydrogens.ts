import { type BondOrder, type Molecule, deleteAtoms, idealBondLength, neighbors } from './molecule';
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
export function addHydrogens(mol: Molecule, only?: number[], opts: { valence?: Map<number, number> } = {}): { mol: Molecule; added: number } {
  const scope = only?.length ? new Set(only) : null;
  // bonds of each atom, kept up to date as hydrogens are added (a scan of every bond per atom is slow for proteins)
  const bondsOf = new Map<number, Molecule['bonds']>();
  for (const b of mol.bonds) {
    (bondsOf.get(b.a) ?? bondsOf.set(b.a, []).get(b.a)!).push(b);
    (bondsOf.get(b.b) ?? bondsOf.set(b.b, []).get(b.b)!).push(b);
  }
  const atoms = [...mol.atoms];
  const bonds = [...mol.bonds];
  const named = new Map<number, number>();
  // one atom at a time, so later atoms line up with the hydrogens already placed on their neighbours
  let added = 0;
  const n0 = mol.atoms.length;
  for (let i = 0; i < n0; i++) {
    const a = atoms[i];
    if (scope && !scope.has(i)) continue;
    const valence = opts.valence?.get(i) ?? VALENCE[a.element];
    if (!valence) continue;
    const own = bondsOf.get(i) ?? [];
    if (!own.length && valence === 1) continue;
    const used = Math.round(own.reduce((s, b) => s + bondWeight(b.order), 0));
    if (used >= valence) continue;
    const triple = own.some((b) => b.order === 3);
    const doubles = own.filter((b) => b.order === 2).length;
    const aromatic = own.some((b) => b.order === 1.5);
    const nb = own.map((b) => (b.a === i ? b.b : b.a));
    // an amide or aniline N is flat: next to a C=O, C=N or an aromatic ring
    const conjugatedN =
      a.element === 'N' && valence === 3 && nb.length >= 1 && nb.some((j) => (bondsOf.get(j) ?? []).some((b) => (b.order === 2 || b.order === 1.5) && b.a !== i && b.b !== i));
    const geom: Geometry = triple || doubles >= 2 ? 'linear' : doubles || aromatic || conjugatedN ? 'trigonal' : 'tetrahedral';
    const k = Math.min(valence - used, siteVectors(geom).length - nb.length);
    if (k <= 0) continue;
    const p = a.position;
    const u = nb.map((j) => normalize(sub(atoms[j].position, p)));
    let hint: Vec3 | undefined;
    if (nb.length === 1) {
      const j = nb[0];
      const other = (bondsOf.get(j) ?? []).map((b) => (b.a === j ? b.b : b.a)).find((x) => x !== i);
      if (other !== undefined) hint = sub(atoms[j].position, atoms[other].position);
    }
    const len = idealBondLength(a.element, 'H');
    for (const d of newBondDirections(u, k, geom, hint)) {
      const h: Molecule['atoms'][number] = { element: 'H', position: add(p, scale(d, len)) };
      if (a.res) {
        // PDB-style name: H on N is H, on CA HA, on OG HG…, numbered when there are several
        const count = (named.get(i) ?? 0) + 1;
        named.set(i, count);
        const base = a.name === 'N' ? 'H' : `H${(a.name ?? a.element).slice(1)}`;
        h.res = a.res;
        h.name = k > 1 ? `${base}${count}` : base;
      }
      const hi = atoms.length;
      atoms.push(h);
      const b = { a: i, b: hi, order: 1 as BondOrder };
      bonds.push(b);
      (bondsOf.get(i) ?? bondsOf.set(i, []).get(i)!).push(b);
      bondsOf.set(hi, [b]);
      added++;
    }
  }
  return { mol: added ? { ...mol, atoms, bonds } : mol, added };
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
