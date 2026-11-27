import type * as OCLNamespace from 'openchemlib';
import { type Molecule, type Vec3, assignBondOrders, element, isDummySymbol, neighbors } from '@clausto/core';
import { liteClean } from './liteff';
import { uffClean } from './uff';

type OCLModule = typeof OCLNamespace;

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

const ORGANIC = new Set(['H', 'B', 'C', 'N', 'O', 'F', 'Si', 'P', 'S', 'Cl', 'Br', 'I', 'Se']);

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
  const isMetal = mol.atoms.map((a) => !isDummySymbol(a.element) && !ORGANIC.has(a.element));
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
  // atoms that go into the force field: everything except dummies and metals
  const ff = mol.atoms.map((a, i) => i).filter((i) => !isDummySymbol(mol.atoms[i].element) && !isMetal[i]);
  if (ff.length < 2) return { mol: input, energyBefore: 0, energyAfter: 0, held: [...held], message: 'Nothing to clean: add at least two non-metal atoms' };
  // heavy atoms first, then hydrogens, so OpenChemLib keeps our order
  const order = [...ff.filter((i) => mol.atoms[i].element !== 'H'), ...ff.filter((i) => mol.atoms[i].element === 'H')];
  const toOcl = new Map(order.map((i, k) => [i, k]));

  const build = (pos: Vec3[]) => {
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
    // simple formal charges: ammonium-type N and oxonium-type O
    for (const i of order) {
      const el = mol.atoms[i].element;
      const v = valence.get(i) ?? 0;
      if ((el === 'N' && v === 4) || (el === 'O' && v === 3)) m.setAtomCharge(toOcl.get(i)!, 1);
    }
    m.ensureHelperArrays(OCL.Molecule.cHelperRings);
    return m;
  };

  const variant = opts.variant ?? 'MMFF94s';
  let pos: Vec3[] = mol.atoms.map((a) => [...a.position] as Vec3);
  const read = (m: OCLNamespace.Molecule) => {
    const next = pos.map((p) => [...p] as Vec3);
    for (const i of order) {
      const k = toOcl.get(i)!;
      next[i] = [m.getAtomX(k), m.getAtomY(k), m.getAtomZ(k)];
    }
    return next;
  };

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
  pos = read(m);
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
