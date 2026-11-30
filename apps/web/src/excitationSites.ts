import { BOHR_TO_ANGSTROM, type ExcitedState, type FchkFile } from '@clausto/io';

/**
 * Where an excited state moves an electron, from the orbitals of a checkpoint: each orbital's share on every atom
 * (its squared coefficients, gathered per atom and summed to 1: a quick picture, not a population analysis),
 * then the hole (where the electron leaves) and the electron (where it arrives) weighted by each excitation's share.
 */

/** Atom (from 0) of every basis function, in the checkpoint's order. */
export function basisAtoms(f: FchkFile): number[] {
  const out: number[] = [];
  for (const sh of f.shells) {
    const c = sh.center.map((v) => v * BOHR_TO_ANGSTROM);
    let best = 0;
    let bd = Infinity;
    f.atoms.forEach((a, i) => {
      const d = (a.position[0] - c[0]) ** 2 + (a.position[1] - c[1]) ** 2 + (a.position[2] - c[2]) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    const n = sh.pure ? 2 * sh.l + 1 : ((sh.l + 1) * (sh.l + 2)) / 2;
    for (let k = 0; k < n; k++) out.push(best);
  }
  return out;
}

/** Share of orbital `mo` (from 0) on each atom; they add up to 1. */
export function orbitalShares(f: FchkFile, mo: number, beta = false, owners = basisAtoms(f)): number[] {
  const set = beta && f.beta ? f.beta : f.alpha;
  const w = new Array<number>(f.atoms.length).fill(0);
  let total = 0;
  for (let k = 0; k < f.nbasis; k++) {
    const c = set.coefficients[mo * f.nbasis + k] ?? 0;
    w[owners[k] ?? 0] += c * c;
    total += c * c;
  }
  return w.map((x) => x / (total || 1));
}

export interface ExcitationSites {
  /** Per atom: share of the electron that leaves from there (adds up to 1). */
  hole: number[];
  /** Per atom: share of the electron that arrives there (adds up to 1). */
  electron: number[];
  /** electron − hole per atom: + gains, − loses (adds up to 0). */
  delta: number[];
  /** How much of one electron changes place: half the sum of |delta|, 0 … 1. */
  moved: number;
}

/** The hole and the electron of an excited state; null when its orbitals are not in the checkpoint. */
export function excitationSites(f: FchkFile, state: ExcitedState): ExcitationSites | null {
  const forward = state.transitions.filter((t) => !t.back);
  const nmo = (f.alpha.energies ?? []).length;
  if (!forward.length || forward.some((t) => t.from < 1 || t.to < 1 || t.from > nmo || t.to > nmo)) return null;
  const owners = basisAtoms(f);
  const n = f.atoms.length;
  const hole = new Array<number>(n).fill(0);
  const electron = new Array<number>(n).fill(0);
  const weight = forward.reduce((s, t) => s + t.coefficient ** 2, 0) || 1;
  for (const t of forward) {
    const w = t.coefficient ** 2 / weight;
    const from = orbitalShares(f, t.from - 1, t.beta, owners);
    const to = orbitalShares(f, t.to - 1, t.beta, owners);
    for (let i = 0; i < n; i++) {
      hole[i] += w * from[i];
      electron[i] += w * to[i];
    }
  }
  const delta = electron.map((e, i) => e - hole[i]);
  const moved = delta.reduce((s, d) => s + Math.abs(d), 0) / 2;
  return { hole, electron, delta, moved };
}

/** Hydrogens counted with the heavy atom they sit on, so a CH3 or NH2 reads as one place. */
export function onHeavyAtoms(values: number[], atoms: { element: string; position: number[] }[]): number[] {
  const out = values.slice();
  atoms.forEach((a, i) => {
    if (a.element !== 'H') return;
    let best = -1;
    let bd = Infinity;
    atoms.forEach((b, j) => {
      if (b.element === 'H') return;
      const d = (a.position[0] - b.position[0]) ** 2 + (a.position[1] - b.position[1]) ** 2 + (a.position[2] - b.position[2]) ** 2;
      if (d < bd) {
        bd = d;
        best = j;
      }
    });
    if (best >= 0 && bd < 1.6 ** 2) {
      out[best] += out[i];
      out[i] = 0;
    }
  });
  return out;
}

/** The atoms holding most of a per-atom share, biggest first, until `cover` of it (at most `max` atoms). */
export function mainAtoms(share: number[], cover = 0.6, max = 4): { atom: number; share: number }[] {
  const order = share.map((s, atom) => ({ atom, share: s })).sort((a, b) => b.share - a.share);
  const out: { atom: number; share: number }[] = [];
  let sum = 0;
  for (const x of order) {
    if (out.length >= max || (sum >= cover && out.length)) break;
    if (x.share <= 0.02) break;
    out.push(x);
    sum += x.share;
  }
  return out;
}
