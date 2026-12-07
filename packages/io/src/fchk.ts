import { type Atom, type BasisShell, type Vec3, element } from '@clausto/core';
import { BOHR_TO_ANGSTROM } from './cube';

/** One set of molecular orbitals: energies (hartree) and coefficients, orbital after orbital, nbasis each. */
export interface OrbitalSet {
  energies: Float64Array;
  coefficients: Float64Array;
}

/** A Gaussian formatted checkpoint (.fchk / .fch, from formchk): the molecule, the basis set and the orbitals. */
export interface FchkFile {
  title: string;
  /** From the second line, e.g. "SP", "RB3LYP", "6-31G(d)". */
  jobType: string;
  method: string;
  basisName: string;
  /** Atoms, positions in Å. */
  atoms: Atom[];
  /** Nuclear charges (smaller than the atomic number where an ECP replaces core electrons). */
  nuclearCharges: number[];
  charge: number;
  multiplicity: number;
  alphaElectrons: number;
  betaElectrons: number;
  /** Shells in bohr; Gaussian's SP shells come as an s shell followed by a p shell. */
  shells: BasisShell[];
  nbasis: number;
  alpha: OrbitalSet;
  /** Only for unrestricted (UHF, UB3LYP…) runs. */
  beta?: OrbitalSet;
  energy?: number;
}

/** Read a .fchk file. Throws on a file that is not one, or one without orbitals. */
export function parseFchk(text: string): FchkFile {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const scalars = new Map<string, number>();
  const arrays = new Map<string, number[]>();
  for (let i = 2; i < lines.length; i++) {
    const line = lines[i];
    // "Name (40 columns)   T   N=  count" or "Name   T   value"
    const m = /^(\S.{0,39}?)\s{2,}([IRCLH])\s+(N=)?\s*(\S+)\s*$/.exec(line);
    if (!m) continue;
    const name = m[1].trim();
    if (!m[3]) {
      scalars.set(name, Number(m[4]));
      continue;
    }
    const count = Number(m[4]);
    if (m[2] !== 'I' && m[2] !== 'R') {
      // text arrays (C, H) and logicals: skip their lines
      while (i + 1 < lines.length && !/^\S/.test(lines[i + 1])) i++;
      continue;
    }
    const values: number[] = [];
    while (values.length < count && i + 1 < lines.length && !/^\S/.test(lines[i + 1])) {
      for (const t of lines[++i].trim().split(/\s+/)) if (t) values.push(Number(t.replace(/D/i, 'E')));
    }
    arrays.set(name, values);
  }
  const need = (name: string) => {
    const a = arrays.get(name);
    if (!a) throw new Error(`Not a usable .fchk file: no "${name}"`);
    return a;
  };
  if (!scalars.has('Number of atoms')) throw new Error('Not a .fchk file: no "Number of atoms"');
  const numbers = need('Atomic numbers');
  const coords = need('Current cartesian coordinates');
  const atoms: Atom[] = numbers.map((z, k) => ({
    element: element(z)?.symbol ?? 'X',
    position: [coords[3 * k] * BOHR_TO_ANGSTROM, coords[3 * k + 1] * BOHR_TO_ANGSTROM, coords[3 * k + 2] * BOHR_TO_ANGSTROM],
  }));

  const types = need('Shell types');
  const prims = need('Number of primitives per shell');
  const map = need('Shell to atom map');
  const exps = need('Primitive exponents');
  const coefs = need('Contraction coefficients');
  const spCoefs = arrays.get('P(S=P) Contraction coefficients');
  const shellCoords = arrays.get('Coordinates of each shell');
  const shells: BasisShell[] = [];
  let p = 0;
  types.forEach((type, s) => {
    const np = prims[s];
    const center: Vec3 = shellCoords ? [shellCoords[3 * s], shellCoords[3 * s + 1], shellCoords[3 * s + 2]] : [coords[3 * (map[s] - 1)], coords[3 * (map[s] - 1) + 1], coords[3 * (map[s] - 1) + 2]];
    const e = exps.slice(p, p + np);
    if (type === -1) {
      // SP: an s shell, then a p shell with the same exponents
      shells.push({ l: 0, pure: false, center, exponents: e, coefficients: coefs.slice(p, p + np) });
      shells.push({ l: 1, pure: false, center, exponents: e, coefficients: (spCoefs ?? coefs).slice(p, p + np) });
    } else shells.push({ l: Math.abs(type), pure: type < -1, center, exponents: e, coefficients: coefs.slice(p, p + np) });
    p += np;
  });

  const nbasis = scalars.get('Number of basis functions') ?? 0;
  const set = (spin: 'Alpha' | 'Beta'): OrbitalSet | undefined => {
    const e = arrays.get(`${spin} Orbital Energies`);
    const c = arrays.get(`${spin} MO coefficients`);
    return e && c ? { energies: Float64Array.from(e), coefficients: Float64Array.from(c) } : undefined;
  };
  const alpha = set('Alpha');
  if (!alpha) throw new Error('This .fchk file has no orbitals (Alpha MO coefficients)');
  const [jobType = '', method = '', basisName = ''] = (lines[1] ?? '').trim().split(/\s+/);
  return {
    title: lines[0].trim(),
    jobType,
    method,
    basisName,
    atoms,
    nuclearCharges: arrays.get('Nuclear charges') ?? numbers,
    charge: scalars.get('Charge') ?? 0,
    multiplicity: scalars.get('Multiplicity') ?? 1,
    alphaElectrons: scalars.get('Number of alpha electrons') ?? 0,
    betaElectrons: scalars.get('Number of beta electrons') ?? 0,
    shells,
    nbasis,
    alpha,
    beta: set('Beta'),
    energy: scalars.get('Total Energy') ?? scalars.get('SCF Energy'),
  };
}
