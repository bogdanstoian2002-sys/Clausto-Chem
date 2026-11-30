import type * as OCLNamespace from 'openchemlib';
import { element, isDummySymbol, type Molecule, type Vec3 } from '@clausto/core';

/** The OpenChemLib module, passed in rather than imported so the app can load it only when it is needed. */
export type OCLModule = typeof OCLNamespace;

/** Elements OpenChemLib's MMFF94 has parameters for. Anything else (a metal) goes to UFF instead. */
export const ORGANIC = new Set(['H', 'B', 'C', 'N', 'O', 'F', 'Si', 'P', 'S', 'Cl', 'Br', 'I', 'Se']);

export const isMetalFor = (mol: Molecule) => mol.atoms.map((a) => !isDummySymbol(a.element) && !ORGANIC.has(a.element));

/**
 * The atoms that can go into an OpenChemLib force field, heavy atoms first. Dummy atoms and metals are left out,
 * and the order matters: OpenChemLib renumbers a molecule whose hydrogens come before its heavy atoms, and then the
 * coordinates it gives back no longer line up with ours.
 */
export function forceFieldOrder(mol: Molecule): number[] {
  const metal = isMetalFor(mol);
  const ff = mol.atoms.map((_, i) => i).filter((i) => !isDummySymbol(mol.atoms[i].element) && !metal[i]);
  return [...ff.filter((i) => mol.atoms[i].element !== 'H'), ...ff.filter((i) => mol.atoms[i].element === 'H')];
}

/**
 * An OpenChemLib molecule built from ours: the atoms of `order` at `pos`, the bonds between them, and the obvious
 * formal charges (ammonium N, oxonium O) so MMFF types them right. Aromatic bonds go in as single, so give it a
 * Kekulé structure (`assignBondOrders(mol, { keepAromatic: false })`) when the force field needs one.
 */
export function toOclMolecule(OCL: OCLModule, mol: Molecule, order: number[], pos: Vec3[]): OCLNamespace.Molecule {
  const toOcl = new Map(order.map((i, k) => [i, k]));
  const m = new OCL.Molecule(order.length, mol.bonds.length);
  for (const i of order) {
    const k = m.addAtom(element(mol.atoms[i].element)!.z);
    m.setAtomX(k, pos[i][0]);
    m.setAtomY(k, pos[i][1]);
    m.setAtomZ(k, pos[i][2]);
  }
  const valence = new Map<number, number>();
  for (const b of mol.bonds) {
    const a = toOcl.get(b.a);
    const c = toOcl.get(b.b);
    if (a === undefined || c === undefined || b.order === 'dative') continue;
    const k = m.addBond(a, c);
    const o = b.order === 1.5 ? 1 : b.order;
    m.setBondOrder(k, o);
    valence.set(b.a, (valence.get(b.a) ?? 0) + o);
    valence.set(b.b, (valence.get(b.b) ?? 0) + o);
  }
  for (const i of order) {
    const el = mol.atoms[i].element;
    const v = valence.get(i) ?? 0;
    if ((el === 'N' && v === 4) || (el === 'O' && v === 3)) m.setAtomCharge(toOcl.get(i)!, 1);
  }
  m.ensureHelperArrays(OCL.Molecule.cHelperRings);
  return m;
}

/** Read the coordinates back into our atom numbering, leaving the atoms the force field never saw where they were. */
export function positionsFrom(m: OCLNamespace.Molecule, order: number[], pos: Vec3[]): Vec3[] {
  const next = pos.map((p) => [...p] as Vec3);
  order.forEach((i, k) => (next[i] = [m.getAtomX(k), m.getAtomY(k), m.getAtomZ(k)]));
  return next;
}
