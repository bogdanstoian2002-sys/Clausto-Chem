import { type Atom, type Molecule, type Vec3, moleculeFromAtoms } from '@clausto/core';
import { parseXyz, symbolFromToken } from './xyz';
import { parseGaussianInput } from './gaussian-input';
import { parseMolfile } from './molfile';
import { atomsFromZMatrix, isVariableHeader, looksLikeZMatrix } from './zmatrix';

const ELEMENT_TOKEN = /^(?:\d{1,3}|[A-Za-z]{1,2}\d*(?:\([^)]*\))?(?:-[\w.-]+)?)$/;

/** Bare "element x y z" lines, as GaussView, Avogadro, a spreadsheet or a Gaussian orientation table give them. */
function coordinateLines(text: string): Molecule {
  const atoms: Atom[] = [];
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/[\s,;]+/).filter(Boolean);
    if (parts.length < 4) continue;
    let el: string;
    let xyz: string[];
    if (parts.length >= 6 && parts.slice(0, 3).every((p) => /^\d+$/.test(p))) {
      // Gaussian "Standard orientation" row: center, atomic number, type, x, y, z
      el = parts[1];
      xyz = parts.slice(3, 6);
    } else if (parts.length >= 5 && /^-?\d+$/.test(parts[1])) {
      // Gaussian input with a freeze flag: C  0  x y z
      el = parts[0];
      xyz = parts.slice(2, 5);
    } else {
      el = parts[0];
      xyz = parts.slice(1, 4);
    }
    const position = xyz.map(Number) as Vec3;
    if (!ELEMENT_TOKEN.test(el) || position.some((v) => !Number.isFinite(v))) continue;
    try {
      atoms.push({ element: symbolFromToken(el), position });
    } catch {
      /* not an element: skip the line */
    }
  }
  if (!atoms.length) throw new Error('no atoms');
  return moleculeFromAtoms(atoms, { title: 'Pasted' });
}

/**
 * A Z-matrix on its own, the way a paper or a textbook prints one: the rows, then the variables under them.
 * Strict about what it will accept, because `coordinateLines` below would happily read "H 1 0.96 2 104.5" as
 * an atom at (0.96, 2, 104.5), and a molecule that is wrong is worse than a paste that did nothing.
 */
function zmatrixLines(text: string): Molecule {
  const lines = text.split('\n');
  const end = lines.findIndex((l, k) => k > 0 && (l.trim() === '' || isVariableHeader(l)));
  const rows = (end < 0 ? lines : lines.slice(0, end)).filter((l) => l.trim());
  const variables = end < 0 ? [] : lines.slice(end);
  if (rows.length < 2 || !/^[A-Za-z]/.test(rows[0].trim()) || !looksLikeZMatrix(rows)) throw new Error('not a Z-matrix');
  return moleculeFromAtoms(atomsFromZMatrix(rows, variables), { title: 'Pasted' });
}

/**
 * Atoms from pasted text: an .xyz file, a Gaussian input, a MOL/SDF block, a bare Z-matrix, or bare coordinate
 * lines. Returns null when the text holds no atoms.
 */
export function parseAtomsText(text: string): Molecule | null {
  const t = text.replace(/\r\n?/g, '\n');
  if (!t.trim()) return null;
  const tries: (() => Molecule)[] = [];
  if (/V2000|V3000|^M {2}END/m.test(t)) tries.push(() => parseMolfile(t));
  if (/^\s*#/m.test(t)) tries.push(() => parseGaussianInput(t));
  tries.push(() => parseXyz(t), () => zmatrixLines(t), () => coordinateLines(t));
  for (const attempt of tries) {
    try {
      const mol = attempt();
      if (mol.atoms.length) return mol;
    } catch {
      /* try the next format */
    }
  }
  return null;
}

/** Characters that only ever appear in a SMILES, so a line holding one is not prose or a column of numbers. */
const SMILES_ONLY = /[=#@+\-[\]()\\/]|\d/;

/**
 * Whether a line of text is worth *trying* as a SMILES. Deliberately strict: this is used when deciding what a
 * person pasted, and turning a stray word into a molecule is worse than not noticing one.
 */
export function looksLikeSmiles(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 400 || /\s/.test(t)) return false;
  // every character a SMILES may contain
  if (!/^[A-Za-z0-9@+\-[\]()=#$:./\\%*]+$/.test(t)) return false;
  // a bare word of lower-case letters is prose far more often than it is an aromatic chain
  if (/^[a-z]+$/.test(t)) return false;
  return SMILES_ONLY.test(t) || /^[A-Z]/.test(t);
}
