import type * as OCLNamespace from 'openchemlib';
import { type Molecule, type Vec3, assignBondOrders, isDummySymbol, neighbors } from '@clausto/core';
import { liteClean } from './liteff';
import { uffClean } from './uff';
import { forceFieldOrder, isMetalFor, positionsFrom, toOclMolecule, type OCLModule } from './ocl';

export interface BroomOptions {
  /** Atom indices held in place. Dummy atoms are always held. */
  frozen?: number[];
  /** 'MMFF94s' (default, better for planar conjugated N) or 'MMFF94'. */
  variant?: 'MMFF94' | 'MMFF94s';
}

export interface BroomResult {
  mol: Molecule;
  /** MMFF energies in kcal/mol for the cleaned atoms. */
  energyBefore: number;
  energyAfter: number;
  /** Atoms that did not move (frozen and dummy atoms). */
  held: number[];
  message: string;
}

/**
 * The "broom": a fast MMFF94 force-field clean-up of a hand-built structure, using OpenChemLib.
 *
 * Plain organic structures use MMFF94s. With frozen atoms or metals (which OpenChemLib's MMFF cannot handle)
 * the broom switches to UFF (see uff.ts), and to a small built-in clean-up force field (liteff.ts) only for
 * elements UFF has no type for. Dummy atoms never move.
 */
export function broom(OCL: OCLModule, input: Molecule, opts: BroomOptions = {}): BroomResult {
  const mol = assignBondOrders(input, { keepAromatic: false }); // MMFF wants a Kekulé structure
  const n = mol.atoms.length;
  const isMetal = isMetalFor(mol);
  const held = new Set<number>([...(opts.frozen ?? []), ...input.atoms.flatMap((a, i) => (a.frozen ? [i] : []))]);
  mol.atoms.forEach((a, i) => isDummySymbol(a.element) && held.add(i));
  const frozenCount = [...held].filter((i) => !isDummySymbol(mol.atoms[i].element)).length;
  // Frozen atoms or metals: MMFF in OpenChemLib can do neither, so use UFF instead.
  if (frozenCount > 0 || isMetal.some(Boolean)) {
    const guessedLite = assignBondOrders(input);
    const why = isMetal.some(Boolean) ? 'metal atoms' : 'frozen atoms';
    const frozenNote = frozenCount ? `, ${frozenCount} atom${frozenCount === 1 ? '' : 's'} frozen` : '';
    const u = uffClean({ ...input, bonds: guessedLite.bonds }, held);
    const r = u ?? liteClean(mol, held);
    return {
      mol: { ...input, bonds: guessedLite.bonds, atoms: input.atoms.map((a, i) => ({ ...a, position: r.positions[i] })) },
      energyBefore: r.energyBefore,
      energyAfter: r.energyAfter,
      held: [...held],
      message: u
        ? `Cleaned with UFF (used for ${why})${frozenNote}: ${r.energyBefore.toFixed(1)} → ${r.energyAfter.toFixed(1)} kcal/mol`
        : `Cleaned with the quick clean-up force field (no UFF type for some atoms)${frozenNote}. Strain ${r.energyBefore.toFixed(1)} → ${r.energyAfter.toFixed(1)}`,
    };
  }
  void neighbors;
  const order = forceFieldOrder(mol);
  if (order.length < 2) return { mol: input, energyBefore: 0, energyAfter: 0, held: [...held], message: 'Nothing to clean: add at least two non-metal atoms' };

  const variant = opts.variant ?? 'MMFF94s';
  let pos: Vec3[] = mol.atoms.map((a) => [...a.position] as Vec3);
  const build = (p: Vec3[]) => toOclMolecule(OCL, mol, order, p);

  let energyBefore: number;
  try {
    energyBefore = new OCL.ForceFieldMMFF94(build(pos), variant).getTotalEnergy();
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    const at = /atom (\d+) \(([A-Za-z]+)\)/.exec(msg);
    return {
      mol: input,
      energyBefore: NaN,
      energyAfter: NaN,
      held: [...held],
      message: at ? `The broom has no MMFF94 parameters for ${at[2]} in this bonding situation. Check bonds and charges around it.` : `The broom could not set up the force field: ${msg}`,
    };
  }

  const m = build(pos);
  new OCL.ForceFieldMMFF94(m, variant).minimise({ maxIts: 4000 });
  pos = positionsFrom(m, order, pos);
  const energyAfter = new OCL.ForceFieldMMFF94(build(pos), variant).getTotalEnergy();
  // keep the user's bond orders; only fill in guessed double/triple bonds where they had singles
  const guessed = assignBondOrders(input);
  const out: Molecule = { ...input, bonds: guessed.bonds, atoms: input.atoms.map((a, i) => ({ ...a, position: pos[i] })) };
  const heldNote = held.size ? `, ${held.size} dummy atom${held.size === 1 ? '' : 's'} left in place` : '';
  return {
    mol: out,
    energyBefore,
    energyAfter,
    held: [...held],
    message: `Cleaned with ${variant}: ${energyBefore.toFixed(1)} → ${energyAfter.toFixed(1)} kcal/mol${heldNote}`,
  };
}
