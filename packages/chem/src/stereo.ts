import type * as OCLNamespace from 'openchemlib';
import { type Molecule, assignBondOrders, element, isDummySymbol } from '@clausto/core';

type OCLModule = typeof OCLNamespace;

export interface StereoLabels {
  /** Stereocentres with their CIP label (atom index from 0). */
  centers: { atom: number; label: 'R' | 'S' }[];
  /** Stereogenic double bonds with their CIP label (index into mol.bonds). */
  bonds: { bond: number; label: 'E' | 'Z' }[];
}

/**
 * CIP labels from the 3D structure: R / S for stereocentres and E / Z for double bonds, worked out by OpenChemLib
 * from the atom positions (missing hydrogens count as implicit ones). Dummy atoms are left out.
 */
export function stereoLabels(OCL: OCLModule, input: Molecule): StereoLabels {
  const out: StereoLabels = { centers: [], bonds: [] };
  if (input.atoms.length < 4) return out;
  const mol = assignBondOrders(input, { keepAromatic: false }); // Kekulé bonds, so ring double bonds are real ones
  const real = mol.atoms.map((_, i) => i).filter((i) => !isDummySymbol(mol.atoms[i].element) && element(mol.atoms[i].element));
  // heavy atoms first, then hydrogens: OpenChemLib moves hydrogens to the end, so this keeps our order
  const order = [...real.filter((i) => mol.atoms[i].element !== 'H'), ...real.filter((i) => mol.atoms[i].element === 'H')];
  const toOcl = new Map(order.map((i, k) => [i, k]));
  const m = new OCL.Molecule(order.length, mol.bonds.length);
  for (const i of order) {
    const a = mol.atoms[i];
    const k = m.addAtom(element(a.element)!.z);
    m.setAtomX(k, a.position[0]);
    m.setAtomY(k, a.position[1]);
    m.setAtomZ(k, a.position[2]);
  }
  for (const b of mol.bonds) {
    const a = toOcl.get(b.a);
    const c = toOcl.get(b.b);
    if (a === undefined || c === undefined || b.order === 'dative') continue;
    m.setBondOrder(m.addBond(a, c), b.order === 1.5 ? 1 : b.order);
  }
  m.ensureHelperArrays(OCL.Molecule.cHelperCIP);
  const fromOcl = new Map([...toOcl].map(([i, k]) => [k, i]));
  for (let k = 0; k < m.getAtoms(); k++) {
    const p = m.getAtomCIPParity(k);
    const atom = fromOcl.get(k);
    if (atom === undefined) continue;
    if (p === OCL.Molecule.cAtomCIPParityRorM) out.centers.push({ atom, label: 'R' });
    else if (p === OCL.Molecule.cAtomCIPParitySorP) out.centers.push({ atom, label: 'S' });
  }
  const bondOf = new Map(mol.bonds.map((b, i) => [`${Math.min(b.a, b.b)}-${Math.max(b.a, b.b)}`, i]));
  for (let k = 0; k < m.getBonds(); k++) {
    const p = m.getBondCIPParity(k);
    if (p !== OCL.Molecule.cBondCIPParityEorP && p !== OCL.Molecule.cBondCIPParityZorM) continue;
    const a = fromOcl.get(m.getBondAtom(0, k));
    const c = fromOcl.get(m.getBondAtom(1, k));
    const bond = a === undefined || c === undefined ? undefined : bondOf.get(`${Math.min(a, c)}-${Math.max(a, c)}`);
    if (bond !== undefined) out.bonds.push({ bond, label: p === OCL.Molecule.cBondCIPParityEorP ? 'E' : 'Z' });
  }
  out.centers.sort((x, y) => x.atom - y.atom);
  out.bonds.sort((x, y) => x.bond - y.bond);
  return out;
}
