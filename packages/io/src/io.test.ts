import { describe, expect, it } from 'vitest';
import { setFragments } from '@clausto/core';
import { parseXyz, parseXyzFrames, writeXyz, parseGaussianInput, writeGaussianInput, writeGaussianInputs, parseByName } from './index';

const WATER_XYZ = `3
water
O   0.000000   0.000000   0.117300
H   0.000000   0.757200  -0.469200
H   0.000000  -0.757200  -0.469200
`;

const GJF = `%chk=ts.chk
%mem=8GB
#p B3LYP/6-31G(d)
 opt=(calcfc,ts) freq

Transition state guess
second title line

-1 2
C       0.0   0.0   0.0
O1      1.2   0.0   0.0
H      -0.6   0.9   0.0
X       0.0   0.0   2.0
Cl-Bq   5.0   5.0   5.0

C 0 1.0 2.0 3.0 F
`;

describe('xyz', () => {
  it('parses atoms and perceives bonds', () => {
    const m = parseXyz(WATER_XYZ);
    expect(m.atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
    expect(m.bonds).toHaveLength(2);
    expect(m.job.title).toBe('water');
  });
  it('round-trips', () => {
    const m = parseXyz(WATER_XYZ);
    const again = parseXyz(writeXyz(m));
    expect(again.atoms).toEqual(m.atoms);
  });
  it('reads multiple frames', () => {
    expect(parseXyzFrames(WATER_XYZ + WATER_XYZ)).toHaveLength(2);
  });
  it('reads an ORCA .allxyz, which puts a ">" line between the frames', () => {
    const frames = parseXyzFrames(`${WATER_XYZ}>\n${WATER_XYZ}>\n${WATER_XYZ}`);
    expect(frames).toHaveLength(3);
    expect(frames.every((f) => f.atoms.length === 3)).toBe(true);
    expect(parseByName('scan.allxyz', `${WATER_XYZ}>\n${WATER_XYZ}`).atoms).toHaveLength(3);
  });
  it('accepts atomic numbers and labels', () => {
    const m = parseXyz('2\n\n6 0 0 0\nC2 1.5 0 0\n');
    expect(m.atoms.map((a) => a.element)).toEqual(['C', 'C']);
  });
  it('reports a helpful error', () => {
    expect(() => parseXyz('abc')).toThrow(/atom count/);
  });
});

describe('gaussian input', () => {
  it('reads link0, multi-line route, title, charge/multiplicity, dummies and trailing sections', () => {
    const m = parseGaussianInput(GJF);
    expect(m.job.link0).toEqual(['%chk=ts.chk', '%mem=8GB']);
    expect(m.job.route).toBe('#p B3LYP/6-31G(d) opt=(calcfc,ts) freq');
    expect(m.job.title).toBe('Transition state guess second title line');
    expect([m.job.charge, m.job.multiplicity]).toEqual([-1, 2]);
    expect(m.atoms.map((a) => a.element)).toEqual(['C', 'O', 'H', 'X', 'Bq']);
    expect(m.job.trailing).toBe('C 0 1.0 2.0 3.0 F');
    // dummy atoms never bond
    expect(m.bonds.some((b) => b.a >= 3 || b.b >= 3)).toBe(false);
  });
  it('round-trips through the writer', () => {
    const m = parseGaussianInput(GJF);
    const text = writeGaussianInput(m);
    const again = parseGaussianInput(text);
    expect(again.atoms).toEqual(m.atoms);
    expect(again.job).toEqual(m.job);
    expect(text.endsWith('\n\n')).toBe(true);
  });
  it('reads freeze flags', () => {
    const m = parseGaussianInput('#p hf\n\nt\n\n0 1\nC -1 0.0 0.0 0.0\nH 0 1.09 0 0\n\n');
    expect(m.atoms[1].position).toEqual([1.09, 0, 0]);
  });
  it('round-trips frozen atoms as freeze code -1', () => {
    const m = parseGaussianInput('#p hf\n\nt\n\n0 1\nC -1 0.0 0.0 0.0\nH 0 1.09 0 0\n\n');
    expect(m.atoms[0].frozen).toBe(true);
    expect(m.atoms[1].frozen).toBeUndefined();
    const text = writeGaussianInput(m);
    expect(text).toMatch(/ C\s+-1\s+0\.0+/);
    expect(parseGaussianInput(text).atoms.map((a) => !!a.frozen)).toEqual([true, false]);
  });
  it('reads a Z-matrix, which is what most old inputs are written as', () => {
    const m = parseGaussianInput('#p hf\n\nt\n\n0 1\nO\nH 1 0.96\nH 1 0.96 2 104.5\n\n');
    expect(m.atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
    expect(m.atoms[1].position).toEqual([0, 0, 0.96]);
    // the lengths and angles are zmatrix.test.ts's business; this is only that the parser routes it there
    expect(m.bonds).toHaveLength(2);
  });
  it('uses connectivity when geom=connectivity', () => {
    const m = parseGaussianInput('#p hf geom=connectivity\n\nt\n\n0 1\nC 0 0 0\nO 1.2 0 0\n\n1 2 2.0\n2\n\n');
    expect(m.bonds).toEqual([{ a: 0, b: 1, order: 2 }]);
  });
});

describe('parseByName', () => {
  it('dispatches by extension', () => {
    expect(parseByName('a.XYZ', WATER_XYZ).atoms).toHaveLength(3);
    expect(() => parseByName('a.abc', '')).toThrow(/Unsupported/);
  });

  it('reads a .trj, which is a concatenation of XYZ frames', () => {
    expect(parseByName('path.trj', WATER_XYZ).atoms).toHaveLength(3);
    expect(parseByName('path.TRJ', `${WATER_XYZ}\n${WATER_XYZ}`).atoms).toHaveLength(3);
  });
});

describe('several structures in one input (QST2, QST3)', () => {
  const methyl = (brZ: number, clZ: number, title: string) =>
    parseGaussianInput(
      [
        '#p opt=qst2 B3LYP/6-31G(d) freq',
        '',
        title,
        '',
        '-1 1',
        ' C   0.000000  0.000000  0.000000',
        ' H   0.000000  1.030000  0.360000',
        ' H   0.890000 -0.510000  0.360000',
        ' H  -0.890000 -0.510000  0.360000',
        ` Br  0.000000  0.000000  ${brZ.toFixed(6)}`,
        ` Cl  0.000000  0.000000 -${clZ.toFixed(6)}`,
        '',
        '',
      ].join('\n'),
    );

  it('writes one route line and a block for each structure, in order', () => {
    const text = writeGaussianInputs([methyl(1.97, 3.2, 'SN2 reactant'), methyl(3.1, 1.81, 'SN2 product')]);
    expect(text.match(/opt=qst2/g)).toHaveLength(1);
    expect(text.match(/^-1 1$/gm)).toHaveLength(2);
    expect(text.match(/^ Br /gm)).toHaveLength(2);
    expect(text).toMatch(/\n\nSN2 product\n\n-1 1\n/);
    expect(text.indexOf('SN2 reactant')).toBeLessThan(text.indexOf('SN2 product'));
    // Gaussian reads the blocks position by position, so the atom lists must stay in the order they were given
    const elements = [...text.matchAll(/^ ([A-Z][a-z]?) /gm)].map((m) => m[1]);
    expect(elements).toEqual(['C', 'H', 'H', 'H', 'Br', 'Cl', 'C', 'H', 'H', 'H', 'Br', 'Cl']);
  });

  it('reads its own QST2 back, and one structure goes through unchanged', () => {
    const one = methyl(1.97, 3.2, 'SN2 reactant');
    expect(writeGaussianInputs([one])).toBe(writeGaussianInput(one));
    // the reader takes the first block, which is the reactant
    const back = parseGaussianInput(writeGaussianInputs([one, methyl(3.1, 1.81, 'SN2 product')]));
    expect(back.atoms).toHaveLength(6);
    expect(back.job.title).toBe('SN2 reactant');
    expect(back.atoms[4].position[2]).toBeCloseTo(1.97, 6);
  });
});

describe('a counterpoise input, where every atom says which fragment it is in', () => {
  const dimer = () => {
    const mol = parseXyz('6\nwater dimer\nO 0.000 0.000 0.000\nH 0.960 0.000 0.000\nH -0.240 0.930 0.000\nO 2.800 0.000 0.000\nH 3.760 0.000 0.000\nH 2.560 0.930 0.000\n');
    return setFragments(mol, [1, 1, 1, 2, 2, 2]);
  };

  it('writes Fragment=n on the element, and a charge pair for each fragment after the complex’s', () => {
    const text = writeGaussianInput(dimer());
    expect(text).toMatch(/^ O\(Fragment=1\)/m);
    expect(text).toMatch(/^ O\(Fragment=2\)/m);
    // the complex, then fragment 1, then fragment 2
    expect(text).toMatch(/^0 1 0 1 0 1$/m);
    expect(text).toMatch(/counterpoise=2/);
  });

  it('writes the fragment charges it was given, which must add up to the complex', () => {
    const mol = setFragments(dimer(), [1, 1, 1, 2, 2, 2], [{ charge: -1, multiplicity: 1 }, { charge: 1, multiplicity: 3 }]);
    expect(writeGaussianInput({ ...mol, job: { ...mol.job, charge: 0 } })).toMatch(/^0 1 -1 1 1 3$/m);
  });

  it('reads back everything it wrote', () => {
    const again = parseGaussianInput(writeGaussianInput(dimer()));
    expect(again.atoms.map((a) => a.fragment)).toEqual([1, 1, 1, 2, 2, 2]);
    expect(again.job.fragments).toEqual([
      { charge: 0, multiplicity: 1 },
      { charge: 0, multiplicity: 1 },
    ]);
    expect(again.job.charge).toBe(0);
    expect(again.job.multiplicity).toBe(1);
  });

  it('reads a fragment written by hand, with the PDB names a protein input also carries', () => {
    const mol = parseGaussianInput(
      ['#p B3LYP/6-31G(d) counterpoise=2', '', 'by hand', '', '0 1 0 1 0 1', ' O(Fragment=1,PDBName=O,ResName=HOH,ResNum=1)  0.0 0.0 0.0', ' O(Fragment=2)  2.8 0.0 0.0', ''].join('\n'),
    );
    expect(mol.atoms.map((a) => a.fragment)).toEqual([1, 2]);
    expect(mol.atoms[0].res?.name).toBe('HOH');
  });

  it('leaves an ordinary input exactly as it was', () => {
    const plain = parseXyz(WATER_XYZ);
    const text = writeGaussianInput(plain);
    expect(text).not.toMatch(/Fragment=/);
    expect(text).toMatch(/^0 1$/m);
    expect(text).toMatch(/^ O {15}/m);
  });
});
