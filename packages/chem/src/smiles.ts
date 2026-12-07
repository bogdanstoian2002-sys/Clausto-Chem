import { assignBondOrders, element, isDummySymbol, moleculeFromAtoms, type Atom, type Molecule, type Vec3 } from '@clausto/core';
import { broom } from './broom';
import { toOclMolecule, type OCLModule } from './ocl';

/**
 * Building a molecule from its SMILES.
 *
 * Drawing a molecule atom by atom is the slowest way to start, and most of the time the structure already exists
 * as a line of text: in a paper, in a supplementary table, in the catalogue entry for the compound. `CC(=O)Oc1ccccc1C(=O)O`
 * is aspirin, and typing it should be the whole of building aspirin.
 *
 * SMILES says nothing about where the atoms are in space — it is a graph, not a geometry — so this adds the
 * hydrogens, generates a first conformer, and then cleans it with the same force field the broom uses. What comes
 * out is a reasonable starting structure, not an optimized one: it is where a calculation begins, not what it
 * answers.
 */

export interface BuiltFromSmiles {
  mol: Molecule;
  /** Anything the reader should know: a charge that was picked up, stereochemistry that SMILES did not pin down. */
  notes: string[];
}

/**
 * The molecule a SMILES describes, with hydrogens, a 3D geometry and a force-field clean-up. Throws with a
 * readable message when the string is not a SMILES OpenChemLib can read.
 */
export function moleculeFromSmiles(OCL: OCLModule, smiles: string, opts: { clean?: boolean } = {}): BuiltFromSmiles {
  const text = smiles.trim();
  if (!text) throw new Error('Nothing to build: type a SMILES such as CCO for ethanol.');
  let m;
  try {
    m = OCL.Molecule.fromSmiles(text);
  } catch (e) {
    throw new Error(`That is not a SMILES OpenChemLib can read: ${(e as Error).message}`);
  }
  if (!m.getAllAtoms()) throw new Error('That SMILES holds no atoms.');

  const notes: string[] = [];
  const charge = m.getAtoms() ? sumCharges(m) : 0;
  m.addImplicitHydrogens();
  // SMILES is a graph: it says what is bonded to what, and nothing about where anything is
  try {
    new OCL.ConformerGenerator(1).getOneConformerAsMolecule(m);
  } catch (e) {
    throw new Error(`Could not find a 3D shape for that molecule: ${(e as Error).message}`);
  }
  const atoms: Atom[] = Array.from({ length: m.getAllAtoms() }, (_, i) => ({ element: m.getAtomLabel(i), position: [m.getAtomX(i), m.getAtomY(i), m.getAtomZ(i)] as Vec3 }));
  if (!atoms.length || atoms.some((a) => a.position.some((v) => !Number.isFinite(v)))) throw new Error('Could not find a 3D shape for that molecule.');

  const built = moleculeFromAtoms(atoms, { title: text, charge });
  const cleaned = opts.clean === false ? built : broom(OCL, built).mol;
  // the broom returns a Kekulé structure and may reorder nothing, but it does drop the job we set
  const mol: Molecule = { ...cleaned, job: { ...built.job } };

  if (charge) notes.push(`The SMILES carries a charge of ${charge > 0 ? '+' : ''}${charge}, so the job charge is set to ${charge}. Check the multiplicity.`);
  const stereo = /[@/\\]/.test(text);
  const centres = countStereoCentres(m);
  if (centres && !stereo) notes.push(`This molecule has ${centres === 1 ? 'a stereocentre' : `${centres} stereocentres`} and the SMILES does not say which way ${centres === 1 ? 'it goes' : 'they go'}, so one was chosen. Use @ and @@ in the SMILES, or Ctrl+M for the mirror image.`);
  notes.push('A force-field shape to start from, not an optimized geometry: run an optimization before you trust any number from it.');
  return { mol, notes };
}

function sumCharges(m: { getAllAtoms(): number; getAtomCharge(i: number): number }): number {
  let q = 0;
  for (let i = 0; i < m.getAllAtoms(); i++) q += m.getAtomCharge(i);
  return q;
}

/** How many atoms OpenChemLib considers stereocentres, however they are drawn. */
function countStereoCentres(m: { getAllAtoms(): number; isAtomStereoCenter(i: number): boolean }): number {
  let n = 0;
  for (let i = 0; i < m.getAllAtoms(); i++) {
    try {
      if (m.isAtomStereoCenter(i)) n++;
    } catch {
      /* older builds do not have it; the note is a nicety, not the feature */
    }
  }
  return n;
}

/**
 * The SMILES of a molecule as it stands in 3D: its bonds and their orders as Clausto sees them, and its
 * stereochemistry read from the positions. Formal charges are guessed from the bonding (four bonds on N or three on
 * O is +1; a lone O with one bond and no hydrogen is −1, as in a nitro group or a carboxylate), since the atoms carry
 * only the job's total charge. Dummy atoms are left out. Returns null when there is nothing to write.
 */
export function smilesOf(OCL: OCLModule, input: Molecule): string | null {
  const mol = assignBondOrders(input, { keepAromatic: false });
  const real = mol.atoms.map((_, i) => i).filter((i) => !isDummySymbol(mol.atoms[i].element) && element(mol.atoms[i].element));
  if (!real.length) return null;
  const order = [...real.filter((i) => mol.atoms[i].element !== 'H'), ...real.filter((i) => mol.atoms[i].element === 'H')];
  const m = toOclMolecule(OCL, mol, order, mol.atoms.map((a) => a.position));
  const lone = (o: number) => m.getAtomicNo(o) === 8 && m.getAllConnAtoms(o) === 1;
  // a nitro group (or N-oxide) can come out of the bond perception as N(–O)(–O): make it N⁺(=O)O⁻
  for (let k = 0; k < m.getAllAtoms(); k++) {
    if (m.getAtomicNo(k) !== 7 || m.getAtomCharge(k) || m.getAllConnAtoms(k) !== 3) continue;
    const bonds = Array.from({ length: 3 }, (_, j) => m.getConnBond(k, j));
    if (bonds.some((b) => m.getBondOrder(b) !== 1)) continue;
    const os = Array.from({ length: 3 }, (_, j) => j).filter((j) => lone(m.getConnAtom(k, j)));
    if (os.length < 2) continue;
    m.setBondOrder(m.getConnBond(k, os[0]), 2);
    m.setAtomCharge(k, 1);
  }
  m.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  for (let k = 0; k < m.getAllAtoms(); k++) {
    if (m.getAtomicNo(k) !== 8 || m.getAtomCharge(k)) continue;
    let valence = 0;
    for (let j = 0; j < m.getAllConnAtoms(k); j++) valence += m.getConnBondOrder(k, j);
    if (valence === 1 && m.getAllConnAtoms(k) === 1 && m.getAtomicNo(m.getConnAtom(k, 0)) !== 1) m.setAtomCharge(k, -1);
  }
  m.ensureHelperArrays(OCL.Molecule.cHelperParities);
  return m.toIsomericSmiles();
}
