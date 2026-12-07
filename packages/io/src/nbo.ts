/**
 * NBO's second-order perturbation analysis (pop=nbo, NBO 3.1 inside Gaussian and NBO 5-7): each donor → acceptor
 * interaction between filled and empty natural bond orbitals with its stabilisation energy E(2). Big E(2) values are
 * hyperconjugation, conjugation, anomeric effects and hydrogen bonds.
 */

export interface NboOrbital {
  /** NBO number in the NBO list. */
  index: number;
  /** BD (bond), BD* (antibond), LP (lone pair), LV (empty valence), CR (core), RY* (Rydberg), 3C... */
  type: string;
  /** Which orbital of that kind on these atoms (the number in parentheses). */
  n: number;
  /** Atoms, 0-based. */
  atoms: number[];
  elements: string[];
  /** As printed, tidied: "LP (1) O3", "BD* (1) C1–H7". */
  label: string;
}

export interface NboInteraction {
  donor: NboOrbital;
  acceptor: NboOrbital;
  /** Stabilisation energy, kcal/mol. */
  e2: number;
  /** E(j) − E(i), Hartree. */
  gap: number;
  /** Fock matrix element F(i,j), Hartree. */
  fock: number;
  /** For open-shell runs NBO analyses each spin apart. */
  spin?: 'alpha' | 'beta';
}

const ORBITAL = /(\d+)\.\s*(BD\*|BD|LP\*|LP|LV|CR|RY\*|RY|3C\*|3Cn|3C)\s*\(\s*(\d+)\s*\)/g;
const NUMBERS = /\s(-?\d+\.\d+)\s+(-?\d+\.\d+)\s+(-?\d+\.\d+)\s*$/;
const KJ_PER_KCAL = 4.184;

function orbital(m: RegExpExecArray, atomsText: string): NboOrbital {
  const atoms: number[] = [];
  const elements: string[] = [];
  for (const a of atomsText.matchAll(/([A-Z][a-z]?)\s*(\d+)/g)) {
    elements.push(a[1]);
    atoms.push(Number(a[2]) - 1);
  }
  const type = m[2];
  return { index: Number(m[1]), type, n: Number(m[3]), atoms, elements, label: `${type} (${m[3]}) ${elements.map((e, k) => `${e}${atoms[k] + 1}`).join('–')}` };
}

/** One line of the table, or null when the line is something else. */
export function parseNboLine(line: string): Omit<NboInteraction, 'spin'> | null {
  const nums = NUMBERS.exec(line);
  if (!nums) return null;
  const body = line.slice(0, nums.index);
  const found = [...body.matchAll(ORBITAL)];
  if (found.length !== 2) return null;
  const [d, a] = found;
  const donorAtoms = body.slice(d.index! + d[0].length, a.index).replace(/\/\s*$/, '');
  const acceptorAtoms = body.slice(a.index! + a[0].length);
  return { donor: orbital(d as RegExpExecArray, donorAtoms), acceptor: orbital(a as RegExpExecArray, acceptorAtoms), e2: Number(nums[1]), gap: Number(nums[2]), fock: Number(nums[3]) };
}

/** The donor → acceptor table of the last NBO analysis in the file (both spins for an open-shell run). */
export function parseNboInteractions(lines: string[]): NboInteraction[] {
  let out: NboInteraction[] = [];
  let spin: 'alpha' | 'beta' | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*\*+\s+Alpha spin orbitals\s+\*+/i.test(line)) spin = 'alpha';
    else if (/^\s*\*+\s+Beta\s+spin orbitals\s+\*+/i.test(line)) spin = 'beta';
    if (!/Second Order Perturbation Theory Analysis of Fock Matrix in NBO Basis/i.test(line)) continue;
    // a new analysis replaces the earlier one, except the beta half of the same open-shell run
    if (spin !== 'beta') out = [];
    let kj = false;
    let j = i + 1;
    for (; j < lines.length && j < i + 12; j++) {
      if (/kJ\/mol/.test(lines[j])) kj = true;
      if (/^\s*=+\s*$/.test(lines[j])) break;
    }
    let seen = false;
    for (j++; j < lines.length; j++) {
      const l = lines[j];
      const r = parseNboLine(l);
      if (r) {
        out.push({ ...r, e2: kj ? r.e2 / KJ_PER_KCAL : r.e2, ...(spin ? { spin } : {}) });
        seen = true;
        continue;
      }
      if (!l.trim() || /^\s*(within unit|from unit|none above threshold)/i.test(l)) continue;
      if (seen || /Natural Bond Orbitals|NBO|Summary/i.test(l)) break;
    }
    i = j - 1;
  }
  return out;
}
