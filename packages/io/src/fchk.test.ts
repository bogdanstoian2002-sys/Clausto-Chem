import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFchk } from './fchk';

const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures', name), 'utf8');

describe('parseFchk', () => {
  it('reads the molecule, basis and orbitals', () => {
    const f = parseFchk(fixture('h2-sto3g-synthetic.fchk'));
    expect(f.method).toBe('RHF');
    expect(f.basisName).toBe('STO-3G');
    expect(f.atoms.map((a) => a.element)).toEqual(['H', 'H']);
    expect(f.atoms[1].position[2]).toBeCloseTo(0.7 * 0.529177, 5);
    expect(f.shells).toHaveLength(2);
    expect(f.shells[0]).toMatchObject({ l: 0, pure: false, center: [0, 0, -0.7] });
    expect(f.nbasis).toBe(2);
    expect(Array.from(f.alpha.energies)).toEqual([-0.578, 0.67]);
    expect(f.alpha.coefficients[2]).toBeCloseTo(1.21146407, 8);
    expect(f.beta).toBeUndefined();
    expect(f.nuclearCharges).toEqual([1, 1]);
    expect(f.alphaElectrons).toBe(1);
    expect(f.energy).toBeCloseTo(-1.116714325063, 10);
  });

  it('splits SP shells and reads pure d shells', () => {
    const text = [
      'title',
      'SP        RB3LYP                                                      6-31G(d)',
      'Number of atoms                            I                1',
      'Number of basis functions                  I                9',
      'Atomic numbers                             I   N=           1',
      '           6',
      'Current cartesian coordinates              R   N=           3',
      '  0.00000000E+00  0.00000000E+00  0.00000000E+00',
      'Shell types                                I   N=           2',
      '          -1          -2',
      'Number of primitives per shell             I   N=           2',
      '           2           1',
      'Shell to atom map                          I   N=           2',
      '           1           1',
      'Primitive exponents                        R   N=           3',
      '  3.66E+00  7.70E-01  8.00E-01',
      'Contraction coefficients                   R   N=           3',
      ' -3.96E-01  1.21E+00  1.00E+00',
      'P(S=P) Contraction coefficients            R   N=           3',
      '  2.36E-01  8.60E-01  0.00E+00',
      'Alpha Orbital Energies                     R   N=           1',
      ' -1.0E+00',
      'Alpha MO coefficients                      R   N=           9',
      '  1.0E+00  0.0E+00  0.0E+00  0.0E+00  0.0E+00',
      '  0.0E+00  0.0E+00  0.0E+00  0.0E+00',
    ].join('\n');
    const f = parseFchk(text);
    expect(f.method).toBe('RB3LYP');
    expect(f.shells.map((s) => [s.l, s.pure])).toEqual([[0, false], [1, false], [2, true]]);
    expect(f.shells[1].coefficients).toEqual([0.236, 0.86]);
    expect(f.shells[2].center).toEqual([0, 0, 0]);
  });

  it('refuses a file that is not a checkpoint', () => {
    expect(() => parseFchk('hello\nworld\n')).toThrow(/fchk/);
  });
});
