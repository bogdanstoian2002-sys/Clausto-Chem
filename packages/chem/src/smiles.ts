import { moleculeFromAtoms, type Atom, type Molecule, type Vec3 } from '@clausto/core';
import { broom } from './broom';
import type { OCLModule } from './ocl';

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
