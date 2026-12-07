import { assignBondOrders, superpose, type Molecule, type Vec3 } from '@clausto/core';
import { forceFieldOrder, isMetalFor, positionsFrom, toOclMolecule, type OCLModule } from './ocl';

/**
 * Conformers: the shapes one molecule can fold into by turning its single bonds. A flexible molecule is not one
 * structure but a mixture of them, so a calculation started from the shape you happened to draw answers a question
 * nobody asked. The usual day's work is to generate the conformers with a force field, keep the ones within a few
 * kcal/mol, and send those to Gaussian; Clausto then averages their results by Boltzmann population (see the
 * conformer ensemble). This does the first part, in the browser, with OpenChemLib's torsion-driven generator and
 * its MMFF94 force field.
 */

export interface Conformer {
  /** One position per atom of the input molecule, in its own numbering. */
  positions: Vec3[];
  /** MMFF94s energy, kcal/mol. Only differences mean anything. */
  energy: number;
  /** kcal/mol above the lowest conformer found. */
  relative: number;
  /** Boltzmann population at the temperature asked for, 0 to 1. */
  population: number;
  /** Heavy-atom RMSD to the lowest conformer, Å, after the two are put on top of each other. */
  rmsd: number;
}

export interface ConformerOptions {
  /** How many distinct conformers to keep (default 20). */
  count?: number;
  /** Random seed, so the same molecule gives the same conformers twice (default 1). */
  seed?: number;
  /** Two conformers closer than this in RMSD (Å) and in energy count as the same one (default 0.25). */
  rmsdCutoff?: number;
  /** Conformers more than this far above the lowest are dropped, kcal/mol (default 10). */
  window?: number;
  /** K, for the populations (default 298.15). */
  temperature?: number;
  /** Stop after this many tries, whatever came of them (default 10 × count). */
  maxTries?: number;
}

export interface ConformerResult {
  conformers: Conformer[];
  /** How many shapes the generator thinks the molecule has, from its rotatable bonds. */
  potential: number;
  /** How many it made before the duplicates and the high-energy ones were dropped. */
  tried: number;
  rotatableBonds: number;
  message: string;
}

const R_KCAL = 1.98720425864083e-3; // kcal/(mol K)

/** Boltzmann populations from relative energies in kcal/mol. */
export function populations(relative: number[], temperature = 298.15): number[] {
  const w = relative.map((e) => Math.exp(-e / (R_KCAL * temperature)));
  const total = w.reduce((a, b) => a + b, 0);
  return total > 0 ? w.map((x) => x / total) : relative.map(() => 0);
}

/** Heavy-atom RMSD between two sets of positions of the same molecule, after putting one on the other. */
export function heavyRmsd(mol: Molecule, a: Vec3[], b: Vec3[]): number {
  const heavy = mol.atoms.map((at, i) => (at.element === 'H' ? -1 : i)).filter((i) => i >= 0);
  const pick = (p: Vec3[]) => heavy.map((i) => p[i]);
  return superpose(pick(a), pick(b))?.rmsd ?? Number.POSITIVE_INFINITY;
}

/**
 * Generate conformers of `mol` and rank them by force-field energy. Returns them lowest first, with the duplicates
 * (same shape, same energy) dropped. Metals and frozen atoms are not supported: OpenChemLib's MMFF94 has no
 * parameters for them, and a conformer search holds nothing still anyway.
 */
export function generateConformers(OCL: OCLModule, input: Molecule, opts: ConformerOptions = {}): ConformerResult {
  const count = opts.count ?? 20;
  const rmsdCutoff = opts.rmsdCutoff ?? 0.25;
  const window = opts.window ?? 10;
  const temperature = opts.temperature ?? 298.15;
  const maxTries = opts.maxTries ?? count * 10;
  const empty = (message: string): ConformerResult => ({ conformers: [], potential: 0, tried: 0, rotatableBonds: 0, message });

  const mol = assignBondOrders(input, { keepAromatic: false }); // MMFF wants a Kekulé structure
  if (isMetalFor(mol).some(Boolean)) return empty('A conformer search needs MMFF94, which has no parameters for metals. Turn the bonds by hand instead, or cut the metal out.');
  const order = forceFieldOrder(mol);
  if (order.length < 4) return empty('Too small to have conformers: there is nothing to turn.');

  const pos = mol.atoms.map((a) => [...a.position] as Vec3);
  const start = toOclMolecule(OCL, mol, order, pos);
  let rotatableBonds = 0;
  try {
    rotatableBonds = start.getRotatableBondCount();
  } catch {
    rotatableBonds = 0;
  }
  if (rotatableBonds === 0) return { ...empty('No rotatable bonds: this molecule has only one shape, so there is nothing to search.'), rotatableBonds };

  const generator = new OCL.ConformerGenerator(opts.seed ?? 1);
  // LIKELY_RANDOM walks the torsions that real structures use (from the CSD), rather than every combination
  if (!generator.initializeConformers(start, { strategy: OCL.ConformerGenerator.STRATEGY_LIKELY_RANDOM, maxTorsionSets: Math.max(100, maxTries) }))
    return { ...empty('The conformer generator could not take this molecule apart into rotatable bonds.'), rotatableBonds };
  const potential = generator.getPotentialConformerCount();

  const kept: Conformer[] = [];
  let tried = 0;
  for (let n = 0; n < maxTries && kept.length < count; n++) {
    let candidate;
    try {
      candidate = generator.getNextConformerAsMolecule();
    } catch {
      break;
    }
    if (!candidate) break;
    tried++;
    let energy: number;
    try {
      candidate.ensureHelperArrays(OCL.Molecule.cHelperRings);
      const ff = new OCL.ForceFieldMMFF94(candidate, 'MMFF94s');
      ff.minimise({ maxIts: 2000 });
      energy = ff.getTotalEnergy();
    } catch {
      continue; // a shape the force field cannot type: skip it rather than lose the whole search
    }
    if (!Number.isFinite(energy)) continue;
    const positions = positionsFrom(candidate, order, pos);
    // the same shape at the same energy, however it was reached, is one conformer
    if (kept.some((k) => Math.abs(k.energy - energy) < 0.1 && heavyRmsd(mol, k.positions, positions) < rmsdCutoff)) continue;
    kept.push({ positions, energy, relative: 0, population: 0, rmsd: 0 });
  }
  if (!kept.length) return { ...empty('No conformer came out of the search. The structure may have a bond the force field cannot type: clean it with the broom first.'), potential, tried, rotatableBonds };

  kept.sort((a, b) => a.energy - b.energy);
  const lowest = kept[0];
  const within = kept.filter((c) => c.energy - lowest.energy <= window);
  const relative = within.map((c) => c.energy - lowest.energy);
  const pop = populations(relative, temperature);
  const conformers = within.map((c, i) => ({ ...c, relative: relative[i], population: pop[i], rmsd: heavyRmsd(mol, lowest.positions, c.positions) }));
  const dropped = kept.length - within.length;
  const meaningful = conformers.filter((c) => c.population >= 0.01).length;
  return {
    conformers,
    potential,
    tried,
    rotatableBonds,
    message:
      `${conformers.length} conformer${conformers.length === 1 ? '' : 's'} from ${rotatableBonds} rotatable bond${rotatableBonds === 1 ? '' : 's'}` +
      `, spread ${relative.at(-1)!.toFixed(1)} kcal/mol (MMFF94s)` +
      `${meaningful > 1 ? `, ${meaningful} above 1% at ${temperature.toFixed(0)} K` : ', one shape holds almost all of it'}` +
      `${dropped ? `, ${dropped} over ${window} kcal/mol left out` : ''}.`,
  };
}
