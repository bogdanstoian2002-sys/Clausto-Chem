// Names and occupations of a checkpoint's orbitals (HOMO, LUMO+1…), and reading what someone asks for.
import { type FchkFile, HARTREE_TO_EV } from '@clausto/io';

/** Whether the checkpoint has separate beta orbitals (UHF, UB3LYP…). */
export const isUnrestricted = (f: FchkFile) => !!f.beta;
/** Whether there are unpaired electrons, so a spin density means something. */
export const isOpenShell = (f: FchkFile) => f.alphaElectrons !== f.betaElectrons;

export type Spin = 'alpha' | 'beta';

/** "HOMO", "HOMO−2", "LUMO+1" for orbital index (from 0) of a spin. */
export function orbitalLabel(f: FchkFile, spin: Spin, index: number): string {
  const occ = spin === 'beta' ? f.betaElectrons : f.alphaElectrons;
  if (index < occ) return index === occ - 1 ? 'HOMO' : `HOMO−${occ - 1 - index}`;
  return index === occ ? 'LUMO' : `LUMO+${index - occ}`;
}

/** Electrons in an orbital: 2, 1 or 0 (restricted), 1 or 0 (unrestricted). */
export function occupation(f: FchkFile, spin: Spin, index: number): number {
  if (f.beta) return index < (spin === 'beta' ? f.betaElectrons : f.alphaElectrons) ? 1 : 0;
  return (index < f.alphaElectrons ? 1 : 0) + (index < f.betaElectrons ? 1 : 0);
}

/** What a selection key shows, for the panel and messages. */
export function selectionLabel(f: FchkFile, key: string): string {
  if (key === 'density') return 'Electron density';
  if (key === 'spin') return 'Spin density';
  if (key === 'nci') return 'Non-covalent interactions';
  const [, spin, i] = key.split(':');
  return `${orbitalLabel(f, spin as Spin, +i)} (MO ${+i + 1}${f.beta ? `, ${spin === 'alpha' ? 'α' : 'β'}` : ''})`;
}

export const moKey = (spin: Spin, index: number) => `mo:${spin}:${index}`;

/** "HOMO", "lumo+1", "HOMO-2", "12" (MO number), "density", "spin" → a selection key. Throws when there is no such orbital. */
export function parseSelection(f: FchkFile, text: string, spin: Spin = 'alpha'): string {
  const t = text.trim().toLowerCase().replace(/[−–]/g, '-').replace(/\s+/g, '');
  if (/^(total|electron)?density$/.test(t)) return 'density';
  if (/^spin(density)?$/.test(t)) {
    if (!isOpenShell(f)) throw new Error('This is a closed-shell calculation: the spin density is zero everywhere');
    return 'spin';
  }
  const s: Spin = spin === 'beta' && f.beta ? 'beta' : 'alpha';
  const occ = s === 'beta' ? f.betaElectrons : f.alphaElectrons;
  const nmo = (s === 'beta' && f.beta ? f.beta : f.alpha).energies.length;
  let index: number | undefined;
  const m = /^(homo|lumo)(?:([+-])(\d+))?$/.exec(t);
  if (m) index = (m[1] === 'homo' ? occ - 1 : occ) + (m[2] ? (m[2] === '+' ? 1 : -1) * +m[3] : 0);
  else if (/^(mo)?\d+$/.test(t)) index = +t.replace('mo', '') - 1;
  if (index === undefined) throw new Error(`"${text}" is not an orbital: use HOMO, LUMO, HOMO-1, LUMO+2, an MO number, density or spin`);
  if (index < 0 || index >= nmo) throw new Error(`There is no such orbital: MOs go from 1 to ${nmo} (HOMO is ${occ})`);
  return moKey(s, index);
}

/** The orbitals around the gap, for Claude: "HOMO−1 (MO 4) −14.96 eV, 2 e". */
export function frontierList(f: FchkFile, spin: Spin = 'alpha', around = 4): string {
  const set = spin === 'beta' && f.beta ? f.beta : f.alpha;
  const occ = spin === 'beta' ? f.betaElectrons : f.alphaElectrons;
  const out: string[] = [];
  for (let i = Math.min(set.energies.length, occ + around) - 1; i >= Math.max(0, occ - around); i--)
    out.push(`${orbitalLabel(f, spin, i)} (MO ${i + 1}) ${(set.energies[i] * HARTREE_TO_EV).toFixed(2)} eV, ${occupation(f, spin, i)} e`);
  return out.join('; ');
}
