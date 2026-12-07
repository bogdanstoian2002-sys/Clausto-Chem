import { describe, expect, it } from 'vitest';
import { angleDeg, distance, type Vec3 } from '@clausto/core';
import { applyOperation, cellEdges, cellSites, cellVectors, cellVolume, looksLikeCrystalCif, packedAtomCount, packedCells, parseCrystalCif, parseOperation, readCrystal, toCartesian } from './crystal';
import { parseByName } from './index';

/**
 * The files here are written for these tests, not taken from a database: each one is the smallest thing that
 * exercises one of the four hard parts (fractional coordinates, symmetry, the walls of the box, and structures
 * that are not molecules at all). The chemistry in them is real -- ethane's geometry, Cl2's bond length -- so
 * that the answers can be checked against something other than this code.
 */
const cif = (body: string) => `data_written_for_a_test\n${body}\n`;

const CUBIC = (a: number) => `_cell_length_a ${a}\n_cell_length_b ${a}\n_cell_length_c ${a}\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90`;

const loop = (rows: string[]) =>
  ['loop_', '_atom_site_label', '_atom_site_type_symbol', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', ...rows].join('\n');

/**
 * Ethane sitting on an inversion centre: the file holds one carbon and three hydrogens, which is half a
 * molecule, and the other half exists only as a symmetry operation. This is the ordinary case, not a corner one
 * -- a great many structures are refined this way, and drawing the file as written gives you half a molecule.
 */
const HALF_ETHANE = cif(
  [
    CUBIC(10),
    "_symmetry_space_group_name_H-M 'P -1'",
    "_chemical_formula_sum 'C1 H3'",
    '_cell_formula_units_Z 2',
    'loop_',
    '_symmetry_equiv_pos_as_xyz',
    "'x, y, z'",
    "'-x, -y, -z'",
    loop([
      'C1 C 0.0770 0.0000 0.0000',
      'H1 H 0.1133 0.0000 0.1028',
      'H2 H 0.1133 0.9110 0.9486',
      'H3 H 0.1133 0.0890 0.9486',
    ]),
  ].join('\n'),
);

/** Chlorine, placed across a wall of the box: 1.98 Å apart through it, 18 Å apart the way the file reads. */
const SPLIT_CL2 = cif([CUBIC(20), "_symmetry_space_group_name_H-M 'P 1'", loop(['Cl1 Cl 0.9500 0.5000 0.5000', 'Cl2 Cl 0.0490 0.5000 0.5000'])].join('\n'));

/** A simple cubic lattice of silicon: every atom bonded to its six neighbours, for ever. Not a molecule. */
const FRAMEWORK = cif([CUBIC(2.3), "_symmetry_space_group_name_H-M 'P m -3 m'", loop(['Si1 Si 0.0000 0.0000 0.0000'])].join('\n'));

describe('the box', () => {
  it('turns fractions of the cell edges into angstroms', () => {
    const edges = cellVectors({ a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 });
    expect(toCartesian(edges, [0.5, 0.5, 0.5])).toEqual([2.5, 2.5, 2.5]);
    expect(cellVolume({ a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 })).toBeCloseTo(125, 10);
  });

  it('gets a triclinic cell right, which is the only case worth checking', () => {
    // the edges it returns must have the lengths and the angles between them that went in, whatever setting
    // they are written in, and the volume must be the one the crystallographic formula gives
    const cell = { a: 5, b: 6, c: 7, alpha: 80, beta: 85, gamma: 95 };
    const [a, b, c] = cellVectors(cell);
    const zero: Vec3 = [0, 0, 0];
    expect(distance(a, zero)).toBeCloseTo(5, 10);
    expect(distance(b, zero)).toBeCloseTo(6, 10);
    expect(distance(c, zero)).toBeCloseTo(7, 10);
    expect(angleDeg(b, zero, c)).toBeCloseTo(80, 10);
    expect(angleDeg(a, zero, c)).toBeCloseTo(85, 10);
    expect(angleDeg(a, zero, b)).toBeCloseTo(95, 10);
    const rad = Math.PI / 180;
    const [ca, cb, cg] = [Math.cos(80 * rad), Math.cos(85 * rad), Math.cos(95 * rad)];
    expect(cellVolume(cell)).toBeCloseTo(5 * 6 * 7 * Math.sqrt(1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg), 8);
  });

  it('refuses angles that no box can have', () => {
    expect(() => cellVectors({ a: 5, b: 5, c: 5, alpha: 10, beta: 10, gamma: 170 })).toThrow(/do not describe a box that can exist/);
  });
});

describe('symmetry operations', () => {
  const at: Vec3 = [0.1, 0.2, 0.3];

  it('reads the forms a crystal file writes them in', () => {
    expect(applyOperation(parseOperation('x, y, z'), at)).toEqual([0.1, 0.2, 0.3]);
    expect(applyOperation(parseOperation('-x, y+1/2, -z+1/2'), at).map((v) => +v.toFixed(6))).toEqual([-0.1, 0.7, 0.2]);
    expect(applyOperation(parseOperation('1/2-x, 1/2+y, -z'), at).map((v) => +v.toFixed(6))).toEqual([0.4, 0.7, -0.3]);
    expect(applyOperation(parseOperation('y, x, z+1/4'), at).map((v) => +v.toFixed(6))).toEqual([0.2, 0.1, 0.55]);
    // a centring translation, written as a decimal
    expect(applyOperation(parseOperation('x+0.5, y+0.5, z'), at).map((v) => +v.toFixed(6))).toEqual([0.6, 0.7, 0.3]);
    // the rhombohedral ones, where two axes combine
    expect(applyOperation(parseOperation('-y, x-y, z'), at).map((v) => +v.toFixed(6))).toEqual([-0.2, -0.1, 0.3]);
  });

  it('says so rather than placing an atom somewhere arbitrary', () => {
    expect(() => parseOperation('x, y')).toThrow(/three parts separated by commas/);
    expect(() => parseOperation('q, y, z')).toThrow(/is not a symmetry operation/);
    expect(() => parseOperation('x, , z')).toThrow(/empty/);
  });

  it('counts an atom on a symmetry element once', () => {
    // the inversion sends an atom at the origin to itself, and two atoms in one place is both a wrong picture
    // and a doubled formula
    const onCentre = cif([CUBIC(10), 'loop_', '_symmetry_equiv_pos_as_xyz', "'x, y, z'", "'-x, -y, -z'", loop(['C1 C 0.0 0.0 0.0', 'C2 C 0.3 0.1 0.2'])].join('\n'));
    const sites = cellSites(parseCrystalCif(onCentre));
    expect(sites).toHaveLength(3);
    expect(sites.filter((s) => s.label === 'C1')).toHaveLength(1);
  });
});

describe('what the file says, and what the molecule is', () => {
  it('reads the cell, the space group, the operations and the atoms', () => {
    const c = parseCrystalCif(HALF_ETHANE);
    expect(c.cell).toEqual({ a: 10, b: 10, c: 10, alpha: 90, beta: 90, gamma: 90 });
    expect(c.spaceGroup).toBe('P -1');
    expect(c.operations).toEqual(['x, y, z', '-x, -y, -z']);
    expect(c.sites.map((s) => s.element)).toEqual(['C', 'H', 'H', 'H']);
    expect(c.z).toBe(2);
  });

  it('completes a molecule that the file only holds half of', () => {
    const r = readCrystal(HALF_ETHANE);
    expect(r.asymmetric.atoms).toHaveLength(4);
    // the inversion makes the other half, and the two halves are bonded to each other
    expect(r.molecule.atoms).toHaveLength(8);
    expect(r.molecule.atoms.filter((a) => a.element === 'C')).toHaveLength(2);
    const [c1, c2] = r.molecule.atoms.filter((a) => a.element === 'C');
    expect(distance(c1.position, c2.position)).toBeCloseTo(1.54, 2);
    expect(r.molecule.bonds).toHaveLength(7);
    expect(r.extended).toBe(false);
  });

  it('checks the cell it built against the formula the file states', () => {
    const r = readCrystal(HALF_ETHANE);
    expect(r.check).toMatchObject({ molecules: 1, atoms: 8, formula: 'C2H6', expected: 'C2H6', agrees: true });
    expect(r.notes.filter((n) => /read differently/.test(n))).toEqual([]);
  });

  it('says so when what it built is not what the file says it should be', () => {
    const wrongZ = HALF_ETHANE.replace('_cell_formula_units_Z 2', '_cell_formula_units_Z 3');
    const r = readCrystal(wrongZ);
    expect(r.check.agrees).toBe(false);
    expect(r.notes.join(' ')).toMatch(/came out as C2H6, and the file says it holds 3/);
  });

  it('pulls a molecule back together through the wall of the box', () => {
    const r = readCrystal(SPLIT_CL2);
    // as the file reads, the two atoms are 18 Å apart and nothing is bonded
    expect(r.asymmetric.bonds).toHaveLength(0);
    expect(r.molecule.atoms).toHaveLength(2);
    expect(r.molecule.bonds).toHaveLength(1);
    expect(distance(r.molecule.atoms[0].position, r.molecule.atoms[1].position)).toBeCloseTo(1.98, 2);
  });

  it('knows a framework from a molecule, and says which it is', () => {
    const r = readCrystal(FRAMEWORK);
    expect(r.extended).toBe(true);
    expect(r.notes.join(' ')).toMatch(/salt, a framework or a coordination polymer/);
    // there is no one molecule in it, so the molecule it offers is the cell
    expect(r.molecule.atoms).toEqual(r.cell.atoms);
  });

  it('leaves out the half-occupied sites disorder is written as, and says it did', () => {
    const disordered = cif(
      [
        CUBIC(10),
        'loop_',
        '_atom_site_label',
        '_atom_site_type_symbol',
        '_atom_site_fract_x',
        '_atom_site_fract_y',
        '_atom_site_fract_z',
        '_atom_site_occupancy',
        'C1 C 0.1 0.1 0.1 1.000',
        'C2A C 0.2 0.1 0.1 0.550',
        'C2B C 0.21 0.12 0.1 0.450',
      ].join('\n'),
    );
    const r = readCrystal(disordered);
    expect(r.crystal.disordered).toEqual(['C2B']);
    expect(r.crystal.sites.map((s) => s.label)).toEqual(['C1', 'C2A']);
    expect(r.notes.join(' ')).toMatch(/partly occupied site left out.*C2B/);
  });

  it('says when a structure has no hydrogens, which is the normal state of an X-ray structure', () => {
    expect(readCrystal(SPLIT_CL2).notes.join(' ')).toMatch(/No hydrogens anywhere/);
    expect(readCrystal(HALF_ETHANE).notes.join(' ')).not.toMatch(/No hydrogens/);
  });

  it('says when the file gave no symmetry at all, so that half a molecule is explained', () => {
    const noSym = cif([CUBIC(10), loop(['C1 C 0.1 0.1 0.1'])].join('\n'));
    const r = readCrystal(noSym);
    expect(r.crystal.operations).toEqual(['x,y,z']);
    expect(r.notes.join(' ')).toMatch(/does not list its symmetry operations/);
  });

  it('reads a label when the file gives no element symbol, and says which ones it could not', () => {
    const labelled = cif([CUBIC(10), 'loop_', '_atom_site_label', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', 'C12 0.1 0.1 0.1', 'Ow1 0.2 0.2 0.2', 'Q1 0.3 0.3 0.3'].join('\n'));
    const r = readCrystal(labelled);
    expect(r.crystal.sites.map((s) => s.element)).toEqual(['C', 'O']);
    expect(r.crystal.unknown).toEqual(['Q1']);
  });

  it('drops the standard uncertainty a crystal file writes every number with', () => {
    const measured = cif([`_cell_length_a 10.1234(7)\n_cell_length_b 10.0(1)\n_cell_length_c 10\n_cell_angle_alpha 90.00(2)\n_cell_angle_beta 90\n_cell_angle_gamma 90`, loop(['C1 C 0.1234(5) 0.1 0.1'])].join('\n'));
    const c = parseCrystalCif(measured);
    expect(c.cell.a).toBeCloseTo(10.1234, 6);
    expect(c.cell.alpha).toBeCloseTo(90, 6);
    expect(c.sites[0].fract[0]).toBeCloseTo(0.1234, 6);
  });
});

describe('telling the two kinds of .cif apart', () => {
  it('knows a crystal file from the mmCIF of the Protein Data Bank', () => {
    expect(looksLikeCrystalCif(HALF_ETHANE)).toBe(true);
    expect(looksLikeCrystalCif('loop_\n_atom_site.Cartn_x\n_atom_site.Cartn_y\n1.0 2.0\n')).toBe(false);
  });

  it('opens a crystal file by its name, as the molecule it holds', () => {
    const mol = parseByName('ethane.cif', HALF_ETHANE);
    expect(mol.atoms).toHaveLength(8);
    expect(mol.job.title).toMatch(/P -1/);
  });

  it('says what is missing rather than drawing something wrong', () => {
    expect(() => parseCrystalCif(cif(loop(['C1 C 0.1 0.1 0.1'])))).toThrow(/no unit cell to measure them against/);
    expect(() => parseCrystalCif(cif(CUBIC(10)))).toThrow(/holds no atom positions/);
  });
});

describe('seeing the packing', () => {
  it('gives the box twelve edges, four of each length', () => {
    const edges = cellEdges({ a: 5, b: 6, c: 7, alpha: 90, beta: 90, gamma: 90 });
    expect(edges).toHaveLength(12);
    const lengths = edges.map(([p, q]) => +distance(p, q).toFixed(6)).sort((x, y) => x - y);
    expect(lengths).toEqual([5, 5, 5, 5, 6, 6, 6, 6, 7, 7, 7, 7]);
    // one corner at the origin, and the far corner at a + b + c
    expect(edges.some(([p]) => p.every((v) => v === 0))).toBe(true);
  });

  it('keeps the shape of the box when the cell is not a cuboid', () => {
    const cell = { a: 5, b: 6, c: 7, alpha: 80, beta: 85, gamma: 95 };
    const edges = cellEdges(cell);
    const lengths = edges.map(([p, q]) => +distance(p, q).toFixed(6)).sort((x, y) => x - y);
    expect(lengths).toEqual([5, 5, 5, 5, 6, 6, 6, 6, 7, 7, 7, 7]);
  });

  it('repeats the cell to show how the molecules pack', () => {
    const r = readCrystal(HALF_ETHANE);
    const packed = packedCells(r, 2);
    expect(packed.atoms).toHaveLength(r.cell.atoms.length * 8);
    expect(packedAtomCount(r, 3)).toBe(r.cell.atoms.length * 27);
    // every copy is the cell moved by whole cell edges, so the molecules are the same shape in each one
    const first = packed.atoms.slice(0, r.cell.atoms.length);
    const moved = packed.atoms.slice(r.cell.atoms.length, 2 * r.cell.atoms.length);
    expect(moved.map((a) => a.element)).toEqual(first.map((a) => a.element));
    first.forEach((a, i) => expect(distance(a.position, moved[i].position)).toBeCloseTo(10, 10));
    // 8 molecules of 8 atoms, and the bonds inside each are kept
    expect(packed.bonds).toHaveLength(7 * 8);
    expect(packed.cell).toEqual(r.crystal.cell);
    expect(packed.job.title).toMatch(/2×2×2 cells/);
  });

  it('carries the cell on the molecule, which is what lets the view draw the box', () => {
    const r = readCrystal(HALF_ETHANE);
    expect(r.molecule.cell).toEqual({ a: 10, b: 10, c: 10, alpha: 90, beta: 90, gamma: 90 });
    expect(r.cell.cell).toEqual(r.molecule.cell);
    expect(r.asymmetric.cell).toEqual(r.molecule.cell);
  });
});
