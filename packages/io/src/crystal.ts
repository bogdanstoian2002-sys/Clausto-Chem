import { BOND_TOLERANCE, element, idealBondLength, moleculeFromAtoms, normalizeSymbol, type Atom, type Molecule, type UnitCell, type Vec3 } from '@clausto/core';
import { cifTokens } from './pdb';

/**
 * A crystal structure, which is how most compounds are actually known.
 *
 * Every molecule anybody synthesised and sent for X-ray comes back as a `.cif`: a box, a list of symmetry
 * operations, and the few atoms that are not related to the others by one of them. Clausto used to refuse all
 * of them with "Clausto reads the mmCIF files of the Protein Data Bank", which is the one kind of CIF that
 * holds plain coordinates.
 *
 * Four things stand between the file and a molecule on screen:
 *
 * - **Fractional coordinates.** The positions are fractions of the cell edges, so they need the cell's three
 *   lengths and three angles to become positions in angstroms.
 * - **Symmetry.** The file lists only the asymmetric unit. A molecule sitting on an inversion centre is in the
 *   file as *half* a molecule, and no amount of care with the coordinates will make it whole: the symmetry
 *   operations have to be applied.
 * - **The box edges.** A molecule does not care where the box is, so it is usually cut by it: a few atoms are
 *   at x = 0.98 and the rest at x = 0.02, one angstrom away through the wall. Drawn as written, the molecule
 *   is in pieces. The fix is to follow the bonds out of the box and pull the images back in.
 * - **It may not be molecules at all.** A salt, a framework or a coordination polymer never stops connecting;
 *   there is no "one molecule" to find, and saying so is more use than returning a lump of whatever the
 *   growth happened to reach first.
 */

/** One atom as the file lists it: an element, a label, and a position in fractions of the cell edges. */
export interface CrystalSite {
  element: string;
  label: string;
  fract: Vec3;
  occupancy: number;
}

export interface Crystal {
  cell: UnitCell;
  /** The space group as the file names it (`P 21/c`), or empty when it does not say. */
  spaceGroup: string;
  /** The symmetry operations as the file wrote them, with `x,y,z` first. */
  operations: string[];
  /** The asymmetric unit: what the file actually lists. */
  sites: CrystalSite[];
  /** `_cell_formula_units_Z`: how many formula units are in the cell. */
  z?: number;
  /** `_chemical_formula_sum`, as the file wrote it. */
  formula?: string;
  /** The name of the data block, which is usually the structure's name or its deposition code. */
  name: string;
  /** Labels of the sites left out for a partial occupancy, which is how disorder is written. */
  disordered: string[];
  /** Labels whose element could not be read. */
  unknown: string[];
  /** True when the file gave no symmetry operations, so only what it lists can be shown. */
  noOperations: boolean;
}

/** Whether this is a small-molecule crystal file (fractional coordinates) rather than a PDB mmCIF. */
export function looksLikeCrystalCif(text: string): boolean {
  return /_atom_site_fract_[xyz]/i.test(text) && !/_atom_site\.Cartn_x/i.test(text);
}

/** CIF data items, flattened: lower-cased name → its values (one for an item, a column for a loop). */
function cifItems(text: string): Map<string, string[]> {
  const t = cifTokens(text);
  const out = new Map<string, string[]>();
  let i = 0;
  while (i < t.length) {
    const tok = t[i];
    if (tok.toLowerCase() === 'loop_') {
      const names: string[] = [];
      i++;
      while (i < t.length && t[i].startsWith('_')) names.push(t[i++].toLowerCase());
      const cols = names.map((n) => {
        const arr: string[] = [];
        // a name repeated in a second loop keeps the first one's values, which is what a reader should do
        if (!out.has(n)) out.set(n, arr);
        return out.get(n) ?? arr;
      });
      let k = 0;
      while (i < t.length && !t[i].startsWith('_') && t[i].toLowerCase() !== 'loop_' && !/^data_/i.test(t[i])) {
        cols[k % cols.length].push(t[i]);
        k++;
        i++;
      }
    } else if (tok.startsWith('_')) {
      const name = tok.toLowerCase();
      if (!out.has(name)) out.set(name, [t[i + 1] ?? '']);
      i += 2;
    } else i++;
  }
  return out;
}

/** A CIF number, which carries its standard uncertainty in brackets: `1.2345(7)`. */
function cifNumber(s: string | undefined): number {
  if (s === undefined) return NaN;
  const t = s.replace(/\([^)]*\)/g, '').trim();
  return t === '' || t === '.' || t === '?' ? NaN : Number(t);
}

/** The element from a type symbol or a site label: `Cl`, `O1-`, `C12`, `Ow1`. */
function symbolOf(token: string): string {
  const m = /^([A-Za-z]{1,2})/.exec(token.trim());
  if (!m) return '';
  const two = normalizeSymbol(m[1]);
  if (element(two)) return two;
  const one = normalizeSymbol(m[1][0]);
  return element(one) ? one : '';
}

/** Read a small-molecule crystal file: the cell, the symmetry, and the atoms it lists. */
export function parseCrystalCif(text: string): Crystal {
  const items = cifItems(text);
  const one = (...names: string[]) => names.map((n) => items.get(n)?.[0]).find((v) => v !== undefined && v !== '' && v !== '?' && v !== '.');
  const many = (...names: string[]) => names.map((n) => items.get(n)).find((v) => v && v.length);
  const cell: UnitCell = {
    a: cifNumber(one('_cell_length_a')),
    b: cifNumber(one('_cell_length_b')),
    c: cifNumber(one('_cell_length_c')),
    alpha: cifNumber(one('_cell_angle_alpha')),
    beta: cifNumber(one('_cell_angle_beta')),
    gamma: cifNumber(one('_cell_angle_gamma')),
  };
  if (![cell.a, cell.b, cell.c].every((v) => Number.isFinite(v) && v > 0) || ![cell.alpha, cell.beta, cell.gamma].every((v) => Number.isFinite(v) && v > 0 && v < 180)) {
    throw new Error('This .cif gives fractional coordinates but no unit cell to measure them against (_cell_length_a and the five that go with it), so there is nothing to turn them into positions with.');
  }
  const fx = many('_atom_site_fract_x');
  const fy = many('_atom_site_fract_y');
  const fz = many('_atom_site_fract_z');
  if (!fx || !fy || !fz) throw new Error('This .cif holds no atom positions (_atom_site_fract_x and the two that go with it).');
  const labels = many('_atom_site_label') ?? [];
  const symbols = many('_atom_site_type_symbol') ?? [];
  const occupancies = many('_atom_site_occupancy') ?? [];
  const sites: CrystalSite[] = [];
  const disordered: string[] = [];
  const unknown: string[] = [];
  for (let i = 0; i < fx.length; i++) {
    const label = (labels[i] ?? symbols[i] ?? '').trim();
    const fract: Vec3 = [cifNumber(fx[i]), cifNumber(fy[i]), cifNumber(fz[i])];
    if (!fract.every(Number.isFinite)) continue;
    const occ = occupancies[i] === undefined ? 1 : cifNumber(occupancies[i]);
    // disorder is written as two sites sharing one position; the major one is the structure as refined
    if (Number.isFinite(occ) && occ < 0.5) {
      disordered.push(label);
      continue;
    }
    const sym = symbolOf(symbols[i] ?? label);
    if (!sym) {
      unknown.push(label);
      continue;
    }
    sites.push({ element: sym, label, fract, occupancy: Number.isFinite(occ) ? occ : 1 });
  }
  if (!sites.length) throw new Error('This .cif lists atoms, but none of them could be read (no element symbols and no labels an element can be read from).');

  const given = (many('_symmetry_equiv_pos_as_xyz', '_space_group_symop_operation_xyz') ?? []).map((s) => s.trim()).filter((s) => /[xyz]/i.test(s));
  const operations = given.length ? [...given] : ['x,y,z'];
  const plain = (s: string) => s.replace(/\s+/g, '').toLowerCase();
  const identity = operations.findIndex((s) => plain(s) === 'x,y,z');
  // the identity first, so that the first atom of the cell is the first atom the file lists
  if (identity > 0) operations.unshift(...operations.splice(identity, 1));
  else if (identity < 0) operations.unshift('x,y,z');

  const block = /^\s*data_(\S+)/im.exec(text);
  return {
    cell,
    spaceGroup: (one('_symmetry_space_group_name_h-m', '_space_group_name_h-m_alt', '_symmetry_space_group_name_hall') ?? '').trim(),
    operations,
    sites,
    z: cifNumber(one('_cell_formula_units_z')) || undefined,
    formula: one('_chemical_formula_sum')?.trim(),
    name: (one('_chemical_name_common', '_chemical_name_systematic') ?? block?.[1] ?? '').trim(),
    disordered,
    unknown,
    noOperations: !given.length,
  };
}

/* --------------------------------------- the geometry of the box --------------------------------------- */

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * The cell's three edge vectors in angstroms, in the setting everybody uses: **a** along x, **b** in the xy
 * plane, **c** wherever the angles put it. Any orthogonal setting gives the same molecule; this one is the
 * convention, so the coordinates match what other programs print.
 */
export function cellVectors(cell: UnitCell): [Vec3, Vec3, Vec3] {
  const rad = Math.PI / 180;
  const ca = Math.cos(cell.alpha * rad);
  const cb = Math.cos(cell.beta * rad);
  const cg = Math.cos(cell.gamma * rad);
  const sg = Math.sin(cell.gamma * rad);
  const cy = (ca - cb * cg) / sg;
  const cz = 1 - cb * cb - cy * cy;
  if (cz <= 0) {
    throw new Error(`The cell angles in this file (${cell.alpha}, ${cell.beta}, ${cell.gamma}) do not describe a box that can exist, so its atoms cannot be placed.`);
  }
  return [
    [cell.a, 0, 0],
    [cell.b * cg, cell.b * sg, 0],
    [cell.c * cb, cell.c * cy, cell.c * Math.sqrt(cz)],
  ];
}

/** The cell's volume in cubic angstroms. */
export function cellVolume(cell: UnitCell): number {
  const [a, b, c] = cellVectors(cell);
  return Math.abs(dot(a, cross(b, c)));
}

/** A position in angstroms from a position in fractions of the cell edges. */
export function toCartesian(edges: [Vec3, Vec3, Vec3], f: Vec3): Vec3 {
  return [
    f[0] * edges[0][0] + f[1] * edges[1][0] + f[2] * edges[2][0],
    f[0] * edges[0][1] + f[1] * edges[1][1] + f[2] * edges[2][1],
    f[0] * edges[0][2] + f[1] * edges[1][2] + f[2] * edges[2][2],
  ];
}

/* ----------------------------------------- symmetry operations ----------------------------------------- */

export interface SymmetryOperation {
  /** One row per coordinate: what the new x is made of in terms of the old x, y and z. */
  rows: [Vec3, Vec3, Vec3];
  /** The translation part, in fractions of the cell edges. */
  t: Vec3;
  text: string;
}

/** `-x, y+1/2, -z+1/2` as something that can be applied to a position. */
export function parseOperation(text: string): SymmetryOperation {
  const parts = text.split(',');
  if (parts.length !== 3) throw new Error(`"${text}" is not a symmetry operation: three parts separated by commas is what one looks like.`);
  const rows: Vec3[] = [];
  const t: number[] = [];
  for (const part of parts) {
    const s = part.replace(/\s+/g, '').toLowerCase();
    const row: Vec3 = [0, 0, 0];
    let shift = 0;
    let i = 0;
    if (!s) throw new Error(`"${text}" is not a symmetry operation Clausto can read: one of its three parts is empty.`);
    while (i < s.length) {
      let sign = 1;
      if (s[i] === '+') i++;
      else if (s[i] === '-') {
        sign = -1;
        i++;
      }
      const digits = /^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?/.exec(s.slice(i));
      let value = 1;
      if (digits) {
        i += digits[0].length;
        value = digits[2] ? Number(digits[1]) / Number(digits[2]) : Number(digits[1]);
      }
      if (s[i] === '*') i++;
      // not indexOf(s[i] ?? ''), because the empty string is found at 0 and a translation would land on x
      const axis = s[i] ? 'xyz'.indexOf(s[i]) : -1;
      if (axis >= 0) {
        row[axis] += sign * value;
        i++;
      } else if (digits) shift += sign * value;
      else throw new Error(`"${text}" is not a symmetry operation Clausto can read (it stopped at "${s.slice(i)}").`);
    }
    rows.push(row);
    t.push(shift);
  }
  return { rows: rows as [Vec3, Vec3, Vec3], t: t as Vec3, text: text.trim() };
}

/** Where a symmetry operation sends a position. */
export function applyOperation(op: SymmetryOperation, f: Vec3): Vec3 {
  return [dot(op.rows[0], f) + op.t[0], dot(op.rows[1], f) + op.t[1], dot(op.rows[2], f) + op.t[2]];
}

/** Into the box: every coordinate brought to 0 ≤ f < 1. */
const wrap = (f: number) => {
  const v = f - Math.floor(f);
  return v > 1 - 1e-6 ? 0 : v;
};

/**
 * Every atom in one unit cell: the asymmetric unit put through each symmetry operation and wrapped into the
 * box, with the duplicates thrown away. An atom on a symmetry element is sent to its own position by several
 * operations, and counting it twice would both look wrong and double the formula.
 */
export function cellSites(crystal: Crystal): CrystalSite[] {
  const edges = cellVectors(crystal.cell);
  const ops = crystal.operations.map(parseOperation);
  const out: CrystalSite[] = [];
  for (const site of crystal.sites) {
    for (const op of ops) {
      const f = applyOperation(op, site.fract).map(wrap) as Vec3;
      // the same atom, in the same place, reached by two operations
      if (out.some((have) => have.element === site.element && apart(edges, have.fract, f) < 0.15)) continue;
      out.push({ ...site, fract: f });
    }
  }
  return out;
}

/** How far apart two fractional positions are in angstroms, through the walls of the box if that is shorter. */
function apart(edges: [Vec3, Vec3, Vec3], p: Vec3, q: Vec3): number {
  const d = [0, 1, 2].map((k) => {
    const v = p[k] - q[k];
    return v - Math.round(v);
  }) as Vec3;
  const c = toCartesian(edges, d);
  return Math.hypot(c[0], c[1], c[2]);
}

/* ------------------------------------- molecules, not box contents ------------------------------------- */

/** One atom of the cell, in the box or in one of its images. */
interface Image {
  site: number;
  shift: Vec3;
}

/** Where to stop following bonds: past this, the structure is not molecules and no amount of growing will help. */
const MAX_ATOMS = 800;

/** Bonded, by the same rule the rest of Clausto uses, and not an atom sitting on top of its own image. */
const areBonded = (e1: string, e2: string, d: number) => d > 0.4 && d < BOND_TOLERANCE * idealBondLength(e1, e2);

const keyOf = (im: Image) => `${im.site},${im.shift[0]},${im.shift[1]},${im.shift[2]}`;

const positionOf = (sites: CrystalSite[], edges: [Vec3, Vec3, Vec3], im: Image): Vec3 =>
  toCartesian(edges, [sites[im.site].fract[0] + im.shift[0], sites[im.site].fract[1] + im.shift[1], sites[im.site].fract[2] + im.shift[2]]);

/**
 * One whole molecule, grown from an atom of the cell: follow every bond, and where a bond leads out through a
 * wall of the box, take the atom from the next image along instead of leaving a dangling end. This is what
 * turns the contents of a box into molecules.
 */
function grow(sites: CrystalSite[], edges: [Vec3, Vec3, Vec3], start: number, max = MAX_ATOMS): { items: Image[]; truncated: boolean } {
  const items: Image[] = [{ site: start, shift: [0, 0, 0] }];
  const seen = new Set([keyOf(items[0])]);
  for (let head = 0; head < items.length; head++) {
    if (items.length > max) return { items, truncated: true };
    const me = items[head];
    const p = positionOf(sites, edges, me);
    for (let j = 0; j < sites.length; j++) {
      // a bond can only reach the next image along, whatever the cell's size, because each step starts afresh
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const next: Image = { site: j, shift: [me.shift[0] + dx, me.shift[1] + dy, me.shift[2] + dz] };
            const k = keyOf(next);
            if (seen.has(k)) continue;
            const q = positionOf(sites, edges, next);
            if (!areBonded(sites[me.site].element, sites[j].element, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]))) continue;
            seen.add(k);
            items.push(next);
          }
        }
      }
    }
  }
  return { items, truncated: false };
}

/**
 * Every molecule the cell holds, each one whole: grown from each atom no molecule has claimed yet.
 *
 * Claimed by *site*, not by site and image. A molecule that crosses a wall holds the atom on the other side as
 * an image of a site of this cell, and starting again from that site would build the same molecule shifted one
 * cell along -- the same molecule, counted twice, and the cell's formula wrong by a factor.
 */
function moleculesInCell(sites: CrystalSite[], edges: [Vec3, Vec3, Vec3]): { items: Image[]; truncated: boolean }[] {
  const claimed = new Set<number>();
  const out: { items: Image[]; truncated: boolean }[] = [];
  for (let s = 0; s < sites.length; s++) {
    if (claimed.has(s)) continue;
    const got = grow(sites, edges, s);
    for (const im of got.items) claimed.add(im.site);
    out.push(got);
    if (got.truncated) break;
  }
  return out;
}

const atomsOf = (sites: CrystalSite[], edges: [Vec3, Vec3, Vec3], items: Image[]): Atom[] =>
  items.map((im) => ({ element: sites[im.site].element, position: positionOf(sites, edges, im), ...(sites[im.site].label ? { name: sites[im.site].label } : {}) }));

/** Element counts, and the formula they add up to, written the way a chemist writes one (C, then H, then the rest). */
function countElements(atoms: { element: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of atoms) out.set(a.element, (out.get(a.element) ?? 0) + 1);
  return out;
}

function hillFormula(counts: Map<string, number>): string {
  const rank = (e: string) => (e === 'C' ? 0 : e === 'H' ? 1 : 2);
  return [...counts.keys()]
    .sort((x, y) => rank(x) - rank(y) || x.localeCompare(y))
    .map((e) => {
      const n = counts.get(e) ?? 0;
      const shown = Math.abs(n - Math.round(n)) < 1e-6 ? String(Math.round(n)) : n.toFixed(2);
      return `${e}${shown === '1' ? '' : shown}`;
    })
    .join('');
}

/** `C8 H10 N4 O2` or `C8H10N4O2`, as `_chemical_formula_sum` writes it. */
function parseFormulaSum(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of text.matchAll(/([A-Z][a-z]?)\s*(\d*\.?\d*)/g)) {
    const el = normalizeSymbol(m[1]);
    if (!element(el)) continue;
    out.set(el, (out.get(el) ?? 0) + (m[2] ? Number(m[2]) : 1));
  }
  return out;
}

export interface CrystalReading {
  crystal: Crystal;
  /** One whole molecule, grown across the walls of the box: what a chemist opens a crystal file for. */
  molecule: Molecule;
  /** Everything in one unit cell, each molecule whole (or the box's contents, for an extended structure). */
  cell: Molecule;
  /** Exactly the atoms the file lists, placed in the cell's frame and nothing else done to them. */
  asymmetric: Molecule;
  /** What the cell came out as, against what the file says it should hold. */
  check: { molecules: number; atoms: number; formula: string; expected: string; agrees: boolean | null };
  /** The atoms never stopped connecting: a salt, a framework or a coordination polymer, not molecules. */
  extended: boolean;
  notes: string[];
}

/**
 * A crystal file read three ways, because which one is wanted depends on the question: the molecule (to
 * calculate on), the unit cell (to look at the packing), or the asymmetric unit (to see what the file says).
 */
export function readCrystal(text: string): CrystalReading {
  const crystal = parseCrystalCif(text);
  const edges = cellVectors(crystal.cell);
  const sites = cellSites(crystal);
  const grown = moleculesInCell(sites, edges);
  const extended = grown.some((g) => g.truncated);
  const name = crystal.name || 'Crystal structure';
  const job = { title: [name, crystal.spaceGroup].filter(Boolean).join(', ') };

  const withCell = (m: Molecule): Molecule => ({ ...m, cell: crystal.cell });
  const asymmetric = withCell(
    moleculeFromAtoms(
      crystal.sites.map((s) => ({ element: s.element, position: toCartesian(edges, s.fract), ...(s.label ? { name: s.label } : {}) })),
      job,
    ),
  );
  const cellAtoms = extended ? atomsOf(sites, edges, sites.map((_, s) => ({ site: s, shift: [0, 0, 0] as Vec3 }))) : grown.flatMap((g) => atomsOf(sites, edges, g.items));
  const cell = withCell(moleculeFromAtoms(cellAtoms, job));
  const molecule = extended ? cell : withCell(moleculeFromAtoms(atomsOf(sites, edges, grown[0].items), job));

  const got = countElements(cellAtoms);
  const said = crystal.formula ? parseFormulaSum(crystal.formula) : null;
  const z = crystal.z;
  const expected = said && z ? new Map([...said].map(([e, n]) => [e, n * z] as [string, number])) : null;
  const agrees = expected ? [...new Set([...expected.keys(), ...got.keys()])].every((e) => Math.abs((expected.get(e) ?? 0) - (got.get(e) ?? 0)) < 0.01) : null;

  const notes: string[] = [];
  if (crystal.noOperations) {
    notes.push('This file does not list its symmetry operations, so what you see is only the atoms written in it. If the molecule looks like half a molecule, that is why.');
  }
  if (crystal.disordered.length) {
    notes.push(
      `${crystal.disordered.length} partly occupied site${crystal.disordered.length === 1 ? '' : 's'} left out, which is how disorder is written in a crystal file: ${crystal.disordered.slice(0, 8).join(', ')}${crystal.disordered.length > 8 ? '…' : ''}.`,
    );
  }
  if (crystal.unknown.length) {
    notes.push(`${crystal.unknown.length} site${crystal.unknown.length === 1 ? '' : 's'} whose element could not be read: ${crystal.unknown.slice(0, 8).join(', ')}.`);
  }
  if (!got.get('H')) {
    notes.push('No hydrogens anywhere in this structure. X-rays barely see hydrogen, so plenty of crystal files have none; they have to be added before the geometry means anything to a calculation.');
  }
  if (extended) {
    notes.push('The atoms never stop connecting: this is a salt, a framework or a coordination polymer rather than separate molecules, so there is no one molecule to take out of it. The unit cell is the thing to look at.');
  }
  if (agrees === false) {
    notes.push(`The cell came out as ${hillFormula(got)}, and the file says it holds ${z} × ${crystal.formula} = ${hillFormula(expected ?? new Map())}. Something here was read differently than the file meant it, so check the structure before you trust it.`);
  }

  return {
    crystal,
    molecule,
    cell,
    asymmetric,
    check: { molecules: extended ? 0 : grown.length, atoms: cellAtoms.length, formula: hillFormula(got), expected: expected ? hillFormula(expected) : '', agrees },
    extended,
    notes,
  };
}

/* ------------------------------------------ seeing the packing ----------------------------------------- */

/**
 * The twelve edges of the box, as pairs of points, for drawing it. The box is where the molecules sit, and
 * without it a unit cell is a pile of molecules with no telling how they are arranged in the crystal.
 */
export function cellEdges(cell: UnitCell): [Vec3, Vec3][] {
  const [a, b, c] = cellVectors(cell);
  const at = (i: number, j: number, k: number): Vec3 => [a[0] * i + b[0] * j + c[0] * k, a[1] * i + b[1] * j + c[1] * k, a[2] * i + b[2] * j + c[2] * k];
  const out: [Vec3, Vec3][] = [];
  for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) out.push([at(0, j, k), at(1, j, k)]);
  for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) out.push([at(i, 0, k), at(i, 1, k)]);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) out.push([at(i, j, 0), at(i, j, 1)]);
  return out;
}

/**
 * The cell repeated `n` times along each edge: how the molecules actually pack, which is the question a crystal
 * structure is usually opened to answer. Stacking, hydrogen-bonded chains and layers are invisible in one cell
 * and obvious in eight.
 */
export function packedCells(reading: CrystalReading, n: number): Molecule {
  const cell = reading.crystal.cell;
  const [a, b, c] = cellVectors(cell);
  const base = reading.cell.atoms;
  const atoms: Atom[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < n; k++) {
        const t: Vec3 = [a[0] * i + b[0] * j + c[0] * k, a[1] * i + b[1] * j + c[1] * k, a[2] * i + b[2] * j + c[2] * k];
        for (const atom of base) atoms.push({ ...atom, position: [atom.position[0] + t[0], atom.position[1] + t[1], atom.position[2] + t[2]] });
      }
    }
  }
  const title = [reading.crystal.name || 'Crystal structure', `${n}×${n}×${n} cells`].join(', ');
  return { ...moleculeFromAtoms(atoms, { ...reading.cell.job, title }), cell };
}

/** How many atoms `packedCells` would make, for deciding whether to offer it. */
export const packedAtomCount = (reading: CrystalReading, n: number) => reading.cell.atoms.length * n ** 3;
