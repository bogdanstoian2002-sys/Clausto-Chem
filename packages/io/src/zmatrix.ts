import type { Atom, Vec3 } from '@clausto/core';

/**
 * A molecule written the way it was written before anybody had a mouse.
 *
 * A Z-matrix says where each atom is relative to three atoms already placed: a bond length, an angle, and a
 * dihedral. It is how every input in a textbook, a 1990s supplementary table and half the Gaussian examples on
 * the internet is written, and Clausto used to refuse all of them with "Z-matrix is planned".
 *
 * Three things make a real one awkward:
 *
 * - **Variables.** The geometry is usually written as names (`r1`, `a1`, `d1`) with their values in a block
 *   after the coordinates, so the same bond length can be used twice and optimized as one. A leading minus
 *   negates: `-d1`.
 * - **Dummy atoms.** `X` has no element and no electrons; it is there to hang an angle on, usually to keep a
 *   linear fragment from needing a 180 degree angle, which a Z-matrix cannot express. They stay in the
 *   structure, where Clausto already knows to draw them faintly and leave them out of the chemistry.
 * - **The first three atoms.** They have nothing to refer to, so the first sits at the origin, the second along
 *   an axis, and the third in a plane. The molecule therefore comes out in a different orientation than a
 *   Cartesian file of the same structure, which matters not at all to the energy and a great deal to anyone
 *   comparing two files by their coordinates.
 */

/** Whether the molecule specification is a Z-matrix rather than a list of coordinates. */
export function looksLikeZMatrix(lines: string[]): boolean {
  const rows = lines.map((l) => l.trim()).filter(Boolean);
  if (!rows.length) return false;
  // the first atom of a Z-matrix has nothing to refer to, so its line is the element on its own
  if (tokens(rows[0]).length === 1) return true;
  // otherwise every line has to be a reference-and-value line, or this is a list of coordinates
  return rows.length > 1 && rows.every(isReferenceRow);
}

/** Whether the geometry is written as variable names, so the block after it is where their values are. */
export function usesVariables(lines: string[]): boolean {
  return lines.some((line) => {
    const p = tokens(line.trim());
    for (let j = 2; j < p.length; j += 2) if (/^-?[A-Za-z]/.test(p[j])) return true;
    return false;
  });
}

const tokens = (row: string) => row.split(/[\s,]+/).filter(Boolean);

/** `H 1 0.96 2 104.5`: an element, then an atom number and a value, in pairs. */
function isReferenceRow(row: string): boolean {
  const p = tokens(row);
  if (p.length < 3 || p.length > 8 || p.length % 2 === 0) return false;
  for (let j = 1; j + 1 < p.length; j += 2) if (!/^\d+$/.test(p[j]) || Number(p[j]) < 1) return false;
  for (let j = 2; j < p.length; j += 2) if (!/^[-+]?(\d|\.\d)/.test(p[j]) && !/^-?[A-Za-z]\w*$/.test(p[j])) return false;
  return true;
}

export interface ZMatrixOptions {
  /** The file line the first row came from, so that a message points at the right one. */
  firstLine?: number;
  /** How an element token becomes a symbol. Gaussian's own parser passes one that knows atomic numbers and Bq. */
  element?: (token: string, line: number) => string;
}

interface Row {
  element: string;
  refs: number[];
  values: string[];
  line: number;
}

const deg = Math.PI / 180;

/**
 * The Cartesian atoms a Z-matrix describes. `lines` is the molecule specification; `variables` is the block
 * after it, which may be empty when the geometry is written as plain numbers.
 */
export function atomsFromZMatrix(lines: string[], variables: string[] = [], opts: ZMatrixOptions = {}): Atom[] {
  const firstLine = opts.firstLine ?? 1;
  const symbol = opts.element ?? ((token: string) => token.replace(/\(.*\)/, '').replace(/^([A-Za-z]{1,2}).*$/, '$1'));
  const rows: Row[] = [];
  lines.forEach((text, k) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const line = firstLine + k;
    const parts = tokens(trimmed);
    const rest = parts.slice(1);
    // "H 1 r 2 a 3 d 0" : the last number says whether the fourth value is a dihedral (0) or a second angle (1)
    if (rest.length === 7) {
      const kind = rest.pop();
      if (kind !== '0') {
        throw new Error(
          `Gaussian input line ${line}: this atom is placed from two bond angles rather than an angle and a dihedral (the "${kind}" at the end of the line), which Clausto cannot read. Rewrite that one atom with a dihedral, or open the structure as coordinates.`,
        );
      }
    }
    if (rest.length % 2 !== 0 || rest.length > 6) {
      throw new Error(`Gaussian input line ${line}: a Z-matrix line is an atom number and a value in pairs ("H 1 0.96 2 104.5"), and this is "${trimmed}"`);
    }
    const refs: number[] = [];
    const values: string[] = [];
    for (let j = 0; j < rest.length; j += 2) {
      const ref = Number(rest[j]);
      if (!Number.isInteger(ref) || ref < 1) throw new Error(`Gaussian input line ${line}: "${rest[j]}" is not an atom number`);
      refs.push(ref - 1);
      values.push(rest[j + 1]);
    }
    rows.push({ element: symbol(parts[0], line), refs, values, line });
  });
  if (!rows.length) throw new Error('Gaussian input: the Z-matrix holds no atoms');

  const vars = readVariables(variables);
  const value = (token: string, line: number): number => {
    const neg = /^-[A-Za-z]/.test(token);
    const name = neg ? token.slice(1) : token;
    if (/^[-+]?(\d|\.\d)/.test(name)) {
      // Fortran still writes an exponent with a D
      const n = Number(name.replace(/[dD]([-+]?\d)/, 'e$1'));
      if (!Number.isFinite(n)) throw new Error(`Gaussian input line ${line}: "${token}" is not a number`);
      return neg ? -n : n;
    }
    const got = vars.get(name.toLowerCase());
    if (got === undefined) throw new Error(`Gaussian input line ${line}: the Z-matrix uses "${token}", which is not among its variables`);
    return neg ? -got : got;
  };

  const pos: Vec3[] = [];
  rows.forEach((row, i) => {
    const ahead = row.refs.filter((r) => r >= i);
    if (ahead.length) throw new Error(`Gaussian input line ${row.line}: a Z-matrix can only refer to atoms above it, and atom ${i + 1} refers to atom ${Math.max(...ahead) + 1}`);
    const want = Math.min(i, 3);
    if (row.refs.length < want) {
      throw new Error(`Gaussian input line ${row.line}: atom ${i + 1} needs ${want} reference${want === 1 ? '' : 's'} (a length${i > 1 ? ', an angle' : ''}${i > 2 ? ' and a dihedral' : ''}), and has ${row.refs.length}`);
    }
    if (i === 0) return pos.push([0, 0, 0]);
    const r = value(row.values[0], row.line);
    if (r <= 0) throw new Error(`Gaussian input line ${row.line}: the bond length is ${r}, and a bond length has to be positive`);
    // the first atom at the origin, the second along z, the third in the xz plane: an orientation of its own,
    // which is why a Z-matrix and a Cartesian file of the same molecule do not have the same coordinates
    if (i === 1) return pos.push(along(pos[row.refs[0]], r));
    const theta = value(row.values[1], row.line) * deg;
    if (i === 2) {
      const a = pos[row.refs[0]];
      const b = pos[row.refs[1]];
      const away = norm(sub(b, a));
      const side = pickPerpendicular(away);
      return pos.push(add(a, add(scale(away, r * Math.cos(theta)), scale(side, r * Math.sin(theta)))));
    }
    const phi = value(row.values[2], row.line) * deg;
    pos.push(place(pos[row.refs[0]], pos[row.refs[1]], pos[row.refs[2]], r, theta, phi, row.line));
  });

  return rows.map((row, i) => ({ element: row.element, position: pos[i] }));
}

/** The second atom: along z from the first, or along z from wherever the first ended up. */
function along(a: Vec3, r: number): Vec3 {
  return [a[0], a[1], a[2] + r];
}

/**
 * Atom D from the lengths and angles to A, B and C: |DA| = r, the angle D-A-B is theta, and the dihedral
 * D-A-B-C is phi. The standard construction, written out rather than borrowed, because getting the sign of the
 * dihedral wrong gives a mirror image of the molecule and nothing complains.
 */
function place(a: Vec3, b: Vec3, c: Vec3, r: number, theta: number, phi: number, line: number): Vec3 {
  const ab = sub(a, b);
  const cb = sub(c, b);
  // this way round and not the other: with cross(cb, ab) the whole molecule comes out with every dihedral
  // turned 180 degrees, which is a different conformer and nothing complains
  const n = cross(ab, cb);
  if (len(n) < 1e-8) {
    throw new Error(
      `Gaussian input line ${line}: the three atoms this one is placed from are in a straight line, so the dihedral has no plane to be measured in. This is what a dummy atom (X) is for.`,
    );
  }
  const u = norm(ab);
  const nn = norm(n);
  const m = cross(nn, u);
  // r and theta from the A-B direction, phi turning about it
  const d: Vec3 = [-r * Math.cos(theta), r * Math.sin(theta) * Math.cos(phi), r * Math.sin(theta) * Math.sin(phi)];
  return [
    a[0] + d[0] * u[0] + d[1] * m[0] + d[2] * nn[0],
    a[1] + d[0] * u[1] + d[1] * m[1] + d[2] * nn[1],
    a[2] + d[0] * u[2] + d[1] * m[2] + d[2] * nn[2],
  ];
}

/** `r1 1.09`, `r1= 1.09`, or a `Variables:` header above them; a blank line or `Constants:` keeps going. */
export function readVariables(lines: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of lines) {
    const text = raw.trim();
    if (!text || isVariableHeader(text)) continue;
    const m = /^([A-Za-z]\w*)\s*[=\s]\s*([-+]?[\d.]+(?:[eEdD][-+]?\d+)?)/.exec(text);
    if (m) out.set(m[1].toLowerCase(), Number(m[2].replace(/[dD]/, 'e')));
  }
  return out;
}

/** `Variables:`, `Constants:` and the rest of the words Gaussian lets you head the block with. */
export function isVariableHeader(text: string): boolean {
  return /^(variables?|constants?|options?)\b[:\s]*$/i.test(text.trim());
}

/** Whether a line belongs to the block of variable values rather than to a section of its own. */
export function isVariableLine(text: string): boolean {
  const t = text.trim();
  return isVariableHeader(t) || /^[A-Za-z]\w*\s*[=\s]\s*[-+]?[\d.]+(?:[eEdD][-+]?\d+)?\s*$/.test(t);
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Any direction at right angles to this one, for the third atom's plane. */
function pickPerpendicular(v: Vec3): Vec3 {
  const guess: Vec3 = Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const p = cross(v, guess);
  return norm(cross(p, v));
}
