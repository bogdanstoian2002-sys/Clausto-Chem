import { describe, expect, it } from 'vitest';
import { angleDeg, dihedralDeg, distance, moleculeFromAtoms, rmsd, type Molecule, type Vec3 } from '@clausto/core';
import { atomsFromZMatrix, looksLikeZMatrix, toZMatrix, usesVariables } from './zmatrix';
import { parseGaussianInput, writeGaussianInput } from './gaussian-input';

/**
 * A Z-matrix is lengths and angles, and what comes out is coordinates, so every test here measures the
 * coordinates and asks for the number that went in. That is the only check worth making: a construction that
 * gets the dihedral's sign wrong produces the mirror image of the molecule, which has the same bond lengths,
 * the same angles, and the wrong stereochemistry.
 */
// measured with Clausto's own measuring functions, the ones the Measure tool and the internal-coordinate
// editor use, so that what the Z-matrix says and what the app then reports are the same number
const bond = distance;
const angle = angleDeg;
const torsion = dihedralDeg;

const WATER = ['O', 'H 1 0.96', 'H 1 0.96 2 104.5'];

/** Hydrogen peroxide: the smallest molecule whose shape is a dihedral and nothing else. */
const PEROXIDE = ['O', 'O 1 1.452', 'H 1 0.965 2 100.0', 'H 2 0.965 1 100.0 3 119.5'];

describe('telling a Z-matrix from a list of coordinates', () => {
  it('knows one by its first line, which is an element with nothing to refer to', () => {
    expect(looksLikeZMatrix(WATER)).toBe(true);
    expect(looksLikeZMatrix(['O', 'H 1 r1', 'H 1 r1 2 a1'])).toBe(true);
  });

  it('leaves coordinates alone, including the ones that look like atom numbers', () => {
    expect(looksLikeZMatrix(['O 0.0 0.0 0.0', 'H 0.96 0.0 0.0'])).toBe(false);
    // integers are coordinates too
    expect(looksLikeZMatrix(['O 0 0 0', 'H 1 0 0'])).toBe(false);
    // a freeze flag in front of them
    expect(looksLikeZMatrix(['C -1 0.0 0.0 0.0', 'H 0 1.09 0.0 0.0'])).toBe(false);
    expect(looksLikeZMatrix(['C 0 0.0 0.0 0.0'])).toBe(false);
    expect(looksLikeZMatrix([])).toBe(false);
  });

  it('says whether the values are names, which is what sends it looking for a variables block', () => {
    expect(usesVariables(WATER)).toBe(false);
    expect(usesVariables(['O', 'H 1 r1', 'H 1 r1 2 a1'])).toBe(true);
    expect(usesVariables(['O', 'H 1 0.96', 'H 1 0.96 2 -d1'])).toBe(true);
  });
});

describe('the geometry a Z-matrix describes', () => {
  it('gives back the bond length and the angle that were written', () => {
    const atoms = atomsFromZMatrix(WATER);
    expect(atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
    expect(bond(atoms[0].position, atoms[1].position)).toBeCloseTo(0.96, 10);
    expect(bond(atoms[0].position, atoms[2].position)).toBeCloseTo(0.96, 10);
    expect(angle(atoms[1].position, atoms[0].position, atoms[2].position)).toBeCloseTo(104.5, 10);
  });

  it('puts the first atom at the origin and the second along an axis, which is where its orientation comes from', () => {
    const atoms = atomsFromZMatrix(WATER);
    expect(atoms[0].position).toEqual([0, 0, 0]);
    expect(atoms[1].position).toEqual([0, 0, 0.96]);
  });

  it('gives back the dihedral, with its sign', () => {
    const atoms = atomsFromZMatrix(PEROXIDE).map((a) => a.position);
    expect(bond(atoms[0], atoms[1])).toBeCloseTo(1.452, 10);
    expect(bond(atoms[1], atoms[3])).toBeCloseTo(0.965, 10);
    expect(angle(atoms[3], atoms[1], atoms[0])).toBeCloseTo(100.0, 10);
    expect(torsion(atoms[3], atoms[1], atoms[0], atoms[2])).toBeCloseTo(119.5, 10);
  });

  it('gives back the other hand of it when the dihedral is negative', () => {
    const atoms = atomsFromZMatrix(['O', 'O 1 1.452', 'H 1 0.965 2 100.0', 'H 2 0.965 1 100.0 3 -119.5']).map((a) => a.position);
    expect(torsion(atoms[3], atoms[1], atoms[0], atoms[2])).toBeCloseTo(-119.5, 10);
  });

  it('holds a ring together: six carbons at 120 degrees and alternating dihedrals close back on themselves', () => {
    // cyclohexane in the chair: the sixth carbon has to land next to the first, and does only if every
    // angle and dihedral was applied in the right frame
    const ring = ['C', 'C 1 1.53', 'C 2 1.53 1 111.0', 'C 3 1.53 2 111.0 1 55.0', 'C 4 1.53 3 111.0 2 -55.0', 'C 5 1.53 4 111.0 3 55.0'];
    const atoms = atomsFromZMatrix(ring).map((a) => a.position);
    expect(bond(atoms[5], atoms[0])).toBeCloseTo(1.53, 1);
  });
});

describe('the handedness of what comes out', () => {
  /** Bromochlorofluoromethane, as coordinates: a molecule that is not the same as its mirror image. */
  const chiral: Vec3[] = [
    [0, 0, 0],
    [0, 0, 1.94],
    [1.67, 0, -0.56],
    [-0.74, 1.14, -0.47],
    [-0.61, -0.96, -0.39],
  ];

  it('is the same molecule as the coordinates it was measured from, and not the other enantiomer', () => {
    // every value below is measured from those coordinates, so a construction that turned the dihedrals the
    // wrong way would give the mirror image: the same lengths, the same angles, and a different molecule
    const rows = [
      'C',
      `Br 1 ${bond(chiral[1], chiral[0])}`,
      `Cl 1 ${bond(chiral[2], chiral[0])} 2 ${angle(chiral[2], chiral[0], chiral[1])}`,
      `F 1 ${bond(chiral[3], chiral[0])} 2 ${angle(chiral[3], chiral[0], chiral[1])} 3 ${torsion(chiral[3], chiral[0], chiral[1], chiral[2])}`,
      `H 1 ${bond(chiral[4], chiral[0])} 2 ${angle(chiral[4], chiral[0], chiral[1])} 3 ${torsion(chiral[4], chiral[0], chiral[1], chiral[2])}`,
    ];
    const back = atomsFromZMatrix(rows).map((a) => a.position);
    // rmsd superposes with a rotation and no reflection, which is the whole point of using it here
    expect(rmsd(back, chiral)).toBeCloseTo(0, 6);
    const mirror = chiral.map((p): Vec3 => [p[0], p[1], -p[2]]);
    expect(rmsd(back, mirror)).toBeGreaterThan(0.5);
  });
});

describe('variables, which is how a real Z-matrix is written', () => {
  const rows = ['O', 'H 1 r1', 'H 1 r1 2 a1'];

  it('reads the values from the block below, with or without an equals sign', () => {
    const a = atomsFromZMatrix(rows, ['r1 0.96', 'a1= 104.5']);
    expect(bond(a[0].position, a[1].position)).toBeCloseTo(0.96, 10);
    expect(angle(a[1].position, a[0].position, a[2].position)).toBeCloseTo(104.5, 10);
  });

  it('ignores the headers Gaussian lets you put above them, and reads Constants as well', () => {
    const a = atomsFromZMatrix(rows, ['Variables:', 'r1 = 0.96', '', 'Constants:', 'a1 = 104.5']);
    expect(angle(a[1].position, a[0].position, a[2].position)).toBeCloseTo(104.5, 10);
  });

  it('is not case sensitive, and reads a Fortran exponent', () => {
    const a = atomsFromZMatrix(['O', 'H 1 R1'], ['r1 9.6D-01']);
    expect(bond(a[0].position, a[1].position)).toBeCloseTo(0.96, 10);
  });

  it('negates a value written with a leading minus, which is how one dihedral serves both sides', () => {
    const plus = atomsFromZMatrix(PEROXIDE.slice(0, 3).concat('H 2 0.965 1 100.0 3 d1'), ['d1 119.5']).map((a) => a.position);
    const minus = atomsFromZMatrix(PEROXIDE.slice(0, 3).concat('H 2 0.965 1 100.0 3 -d1'), ['d1 119.5']).map((a) => a.position);
    expect(torsion(plus[3], plus[1], plus[0], plus[2])).toBeCloseTo(119.5, 10);
    expect(torsion(minus[3], minus[1], minus[0], minus[2])).toBeCloseTo(-119.5, 10);
  });

  it('says which name it could not find, rather than placing the atom somewhere arbitrary', () => {
    expect(() => atomsFromZMatrix(rows, ['r1 0.96'])).toThrow(/"a1", which is not among its variables/);
  });
});

describe('dummy atoms', () => {
  it('keeps X in the structure, where the rest of Clausto already knows what to do with it', () => {
    // the usual reason for one: an angle of 180 degrees cannot be written, so the angle is hung on a dummy
    const atoms = atomsFromZMatrix(['N', 'X 1 1.0', 'C 1 1.16 2 90.0', 'H 3 1.06 1 180.0 2 0.0']);
    expect(atoms.map((a) => a.element)).toEqual(['N', 'X', 'C', 'H']);
    expect(angle(atoms[0].position, atoms[2].position, atoms[3].position)).toBeCloseTo(180, 6);
  });
});

describe('what it says when a line is wrong', () => {
  it('refuses a reference to an atom further down, which has no coordinates yet', () => {
    expect(() => atomsFromZMatrix(['O', 'H 3 0.96', 'H 1 0.96 2 104.5'])).toThrow(/can only refer to atoms above it/);
  });

  it('refuses a line with a reference and no value', () => {
    expect(() => atomsFromZMatrix(['O', 'H 1 0.96 2'])).toThrow(/an atom number and a value in pairs/);
  });

  it('asks for the references an atom needs', () => {
    expect(() => atomsFromZMatrix(['O', 'H 1 0.96', 'H 1 0.96'])).toThrow(/atom 3 needs 2 references/);
    expect(() => atomsFromZMatrix(['O', 'H 1 0.96', 'H 1 0.96 2 104.5', 'H 1 0.96 2 104.5'])).toThrow(/atom 4 needs 3 references \(a length, an angle and a dihedral\)/);
  });

  it('refuses a bond length of zero, which would put two atoms in the same place', () => {
    expect(() => atomsFromZMatrix(['O', 'H 1 0.0'])).toThrow(/bond length/);
  });

  it('says what a dummy atom is for when the three reference atoms are in a straight line', () => {
    expect(() => atomsFromZMatrix(['C', 'C 1 1.2', 'C 2 1.2 1 180.0', 'H 3 1.06 2 90.0 1 0.0'])).toThrow(/straight line.*dummy atom \(X\)/s);
  });

  it('says plainly that it cannot read the two-bond-angle form', () => {
    expect(() => atomsFromZMatrix(['O', 'O 1 1.452', 'H 1 0.965 2 100.0', 'H 2 0.965 1 100.0 3 119.5 1'])).toThrow(/two bond angles/);
    // and reads the usual form, where the same trailing flag is a zero
    expect(atomsFromZMatrix(['O', 'O 1 1.452', 'H 1 0.965 2 100.0', 'H 2 0.965 1 100.0 3 119.5 0'])).toHaveLength(4);
  });

  it('points at the line in the file, not the line in the Z-matrix', () => {
    expect(() => atomsFromZMatrix(['O', 'H 1 nope'], [], { firstLine: 41 })).toThrow(/line 42/);
  });
});

describe('a Gaussian input written as a Z-matrix', () => {
  const file = [
    '%nprocshared=4',
    '#p B3LYP/6-31G(d) opt freq',
    '',
    'water, the way it was written in 1994',
    '',
    '0 1',
    'O',
    'H 1 r1',
    'H 1 r1 2 a1',
    '',
    'r1 0.96',
    'a1 104.5',
    '',
    '',
  ].join('\n');

  it('opens, which it did not before', () => {
    const mol = parseGaussianInput(file);
    expect(mol.atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
    expect(bond(mol.atoms[0].position, mol.atoms[1].position)).toBeCloseTo(0.96, 10);
    expect(angle(mol.atoms[1].position, mol.atoms[0].position, mol.atoms[2].position)).toBeCloseTo(104.5, 10);
    expect(mol.job.route).toBe('#p B3LYP/6-31G(d) opt freq');
    expect(mol.job.title).toBe('water, the way it was written in 1994');
  });

  it('bonds it like any other structure', () => {
    const mol = parseGaussianInput(file);
    expect(mol.bonds).toHaveLength(2);
  });

  it('does not keep the variables as a trailing section, because they are the geometry and it has them', () => {
    const mol = parseGaussianInput(file);
    expect(mol.job.trailing).toBe('');
    // written out again, the file is Cartesian and the variables are gone rather than left to contradict it
    const again = writeGaussianInput(mol);
    expect(again).not.toMatch(/r1/);
    expect(parseGaussianInput(again).atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
  });

  it('keeps a section that is not the variables, such as a basis set', () => {
    const withBasis = file.trimEnd() + '\n\nO 0\nS   1 1.00\n      0.1 1.0\n****\n\n';
    const mol = parseGaussianInput(withBasis);
    expect(mol.atoms).toHaveLength(3);
    expect(mol.job.trailing).toMatch(/\*\*\*\*/);
    expect(mol.job.trailing).not.toMatch(/r1/);
  });

  it('keeps a basis set when the Z-matrix was written with plain numbers and has no variables', () => {
    const plain = ['#p hf/gen', '', 't', '', '0 1', 'O', 'H 1 0.96', 'H 1 0.96 2 104.5', '', 'O 0', 'S   1 1.00', '      0.1 1.0', '****', '', ''].join('\n');
    const mol = parseGaussianInput(plain);
    expect(mol.atoms).toHaveLength(3);
    expect(mol.job.trailing).toMatch(/O 0/);
  });

  it('reads a Z-matrix headed by Variables: with no blank line before it', () => {
    const inline = ['#p hf', '', 't', '', '0 1', 'O', 'H 1 r1', 'H 1 r1 2 a1', 'Variables:', 'r1 0.96', 'a1 104.5', '', ''].join('\n');
    const mol = parseGaussianInput(inline);
    expect(mol.atoms).toHaveLength(3);
    expect(bond(mol.atoms[0].position, mol.atoms[1].position)).toBeCloseTo(0.96, 10);
  });

  it('still says something useful about a line that is neither coordinates nor a numbered Z-matrix', () => {
    expect(() => parseGaussianInput('#p hf\n\nt\n\n0 1\nO O1 0.96 0 0 0 0\nH O1 0.96\n\n')).toThrow(/refer to the other atoms by name/);
  });
});

/* ---------------------------------------------------------------------------------------------------- *
 * Writing one out: the test that matters is that the molecule survives the trip. rmsd superposes with a
 * rotation and no reflection, so a Z-matrix that came out mirrored, or with one dihedral turned, fails it.
 * ---------------------------------------------------------------------------------------------------- */
const structure = (xyz: string): Molecule =>
  moleculeFromAtoms(
    xyz
      .trim()
      .split('\n')
      .map((l) => {
        const p = l.trim().split(/\s+/);
        return { element: p[0], position: [+p[1], +p[2], +p[3]] as Vec3 };
      }),
    { route: '#p hf/sto-3g', title: 'written as a Z-matrix' },
  );

const ETHANOL = structure(`
C -0.5014 0.2939 0.8441
C 0.4158 -0.2572 -0.2265
O -0.0938 0.1021 -1.5020
H -0.1370 0.0345 1.8420
H -0.5739 1.3838 0.7666
H -1.5156 -0.1014 0.7244
H 1.4228 0.1571 -0.1199
H 0.4685 -1.3482 -0.1627
H 0.5145 -0.2647 -2.1660
`);

const BENZENE = structure(`
C 0.1439 0.5270 -1.2834
C 0.2410 1.3631 -0.1712
C 0.0971 0.8362 1.1122
C -0.1439 -0.5270 1.2834
C -0.2410 -1.3631 0.1712
C -0.0971 -0.8362 -1.1122
H 0.2560 0.9375 -2.2833
H 0.4288 2.4252 -0.3046
H 0.1728 1.4876 1.9787
H -0.2560 -0.9375 2.2833
H -0.4288 -2.4252 0.3046
H -0.1728 -1.4876 -1.9787
`);

/** Two waters not bonded to each other: every atom of the second has to be hung off the first. */
const DIMER = structure(`
O 0.000 0.000 0.000
H 0.960 0.000 0.000
H -0.240 0.930 0.000
O 2.800 0.300 0.100
H 3.760 0.300 0.100
H 2.560 1.230 0.100
`);

const WATER3D = structure(`
O -0.0073 -0.2794 0.2831
H 0.7622 0.1906 -0.0717
H -0.7549 0.0888 -0.2114
`);

const roundTrip = (m: Molecule, zmatrix: 'numbers' | 'variables') => {
  const text = writeGaussianInput(m, { zmatrix });
  const back = parseGaussianInput(text);
  return { text, back, off: rmsd(back.atoms.map((a) => a.position), m.atoms.map((a) => a.position)) };
};

describe('writing a structure out as a Z-matrix', () => {
  for (const [name, m] of [['water', WATER3D], ['ethanol', ETHANOL], ['benzene, where the ring has to close', BENZENE], ['two molecules that are not bonded to each other', DIMER]] as [string, Molecule][]) {
    it(`gives back ${name} unchanged, as numbers and as variables`, () => {
      for (const form of ['numbers', 'variables'] as const) {
        const { back, off } = roundTrip(m, form);
        expect(back.atoms.map((a) => a.element)).toEqual(m.atoms.map((a) => a.element));
        expect(off).toBeLessThan(1e-5);
      }
    });
  }

  it('measures each atom from one it is bonded to, so the numbers in the file are bond lengths', () => {
    const { text } = roundTrip(BENZENE, 'numbers');
    const rows = text.split('\n').filter((l) => /^ [A-Z]/.test(l));
    expect(rows).toHaveLength(12);
    const bonded = new Set(BENZENE.bonds.map((b) => `${Math.min(b.a, b.b)}-${Math.max(b.a, b.b)}`));
    rows.slice(1).forEach((row, k) => {
      const i = k + 1;
      const ref = Number(row.trim().split(/\s+/)[1]) - 1;
      expect(bonded.has(`${Math.min(i, ref)}-${Math.max(i, ref)}`)).toBe(true);
      expect(Number(row.trim().split(/\s+/)[2])).toBeCloseTo(distance(BENZENE.atoms[i].position, BENZENE.atoms[ref].position), 5);
    });
  });

  it('names every value once and lists it once, which is what makes one editable', () => {
    const { text } = roundTrip(ETHANOL, 'variables');
    expect(text).toMatch(/\nVariables:\n/);
    // 9 atoms: 8 lengths, 7 angles, 6 dihedrals
    const block = text.split('Variables:')[1].trim().split('\n').map((l) => l.trim().split(/\s+/)[0]);
    expect(block).toHaveLength(21);
    expect(new Set(block).size).toBe(21);
    for (const name of block) expect(text.split(new RegExp(`\\b${name}\\b`)).length - 1).toBe(2);
    expect(text).not.toMatch(/Variables:[\s\S]*\n\n[\s\S]*\S/);
  });

  it('writes the numbers as numbers when that is what was asked for', () => {
    const { text } = roundTrip(WATER3D, 'numbers');
    expect(text).not.toMatch(/Variables|r2|a3/);
    expect(text).toMatch(/\n H\s+1\s+0\.9/);
  });

  it('keeps the fragment numbers a counterpoise job needs', () => {
    const fragmented = { ...DIMER, atoms: DIMER.atoms.map((a, i) => ({ ...a, fragment: i < 3 ? 1 : 2 })) };
    const { text, back } = roundTrip(fragmented, 'numbers');
    expect(text).toMatch(/O\(Fragment=1\)/);
    expect(back.atoms.map((a) => a.fragment)).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it('refuses a straight line, and says what a dummy atom is for', () => {
    const co2 = structure('C 0 0 0\nO 1.16 0 0\nO -1.16 0 0');
    expect(() => toZMatrix(co2)).toThrow(/straight line[\s\S]*dummy atom \(X\)/);
    const acetylene = structure('C 0 0 0\nC 1.2 0 0\nH -1.06 0 0\nH 2.26 0 0');
    expect(() => toZMatrix(acetylene)).toThrow(/dummy atom/);
    // and the same molecule bent a little is written without complaint
    const bent = structure('C 0 0 0\nO 1.16 0 0\nO -1.15 0.15 0');
    expect(toZMatrix(bent).rows).toHaveLength(3);
  });

  it('says what it cannot carry rather than dropping it: frozen atoms and ONIOM layers', () => {
    expect(() => toZMatrix({ ...WATER3D, atoms: WATER3D.atoms.map((a, i) => (i ? a : { ...a, frozen: true })) })).toThrow(/1 frozen atom/);
    expect(() => toZMatrix({ ...WATER3D, atoms: WATER3D.atoms.map((a) => ({ ...a, layer: 'H' as const })) })).toThrow(/ONIOM/);
  });

  it('refuses an empty structure rather than writing an empty file', () => {
    expect(() => toZMatrix({ ...WATER3D, atoms: [], bonds: [] })).toThrow(/no atoms/);
  });
});
