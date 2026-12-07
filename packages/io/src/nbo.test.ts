import { describe, expect, it } from 'vitest';
import { parseGaussianLog } from './gaussian-log';
import { parseNboInteractions, parseNboLine } from './nbo';

// A hand-written table in the layout NBO prints (made-up values), with the variants seen across NBO versions:
// with and without "/", wide atom numbers, units, Rydberg acceptors and a second molecule.
const TABLE = [
  ' Second Order Perturbation Theory Analysis of Fock Matrix in NBO Basis',
  '',
  '     Threshold for printing:   0.50 kcal/mol',
  '    (Intermolecular threshold: 0.05 kcal/mol)',
  '                                                                              E(2)  E(j)-E(i) F(i,j)',
  '         Donor NBO (i)                     Acceptor NBO (j)                 kcal/mol   a.u.    a.u. ',
  ' ===================================================================================================',
  '',
  ' within unit  1',
  '   1. BD (   1) C   1 - C   2        /  27. BD*(   1) C   1 - H   7            0.91    1.07    0.028',
  '  11. LP (   2) O   3                /  25. BD*(   1) C   1 - C   2            6.21    0.74    0.061',
  '  11. LP (   2) O   3                /  40. RY*(   1) C   2                    1.10    1.62    0.038',
  '  12. BD (   1) C 101- H 102       /119. BD*(   1) N 103- C 104            3.45    1.10    0.055',
  '',
  ' from unit  1 to unit  2',
  '  11. LP (   2) O   3                    30. BD*(   1) O   8 - H   9           12.80    1.02    0.102',
  '',
  ' from unit  2 to unit  1',
  '     None above threshold',
  '',
  '',
  ' Natural Bond Orbitals (Summary):',
];

describe('NBO second-order perturbation table', () => {
  it('reads donor, acceptor and E(2) from each line, with or without the slash', () => {
    const r = parseNboLine(TABLE[10])!;
    expect(r.donor).toEqual({ index: 11, type: 'LP', n: 2, atoms: [2], elements: ['O'], label: 'LP (2) O3' });
    expect(r.acceptor).toEqual({ index: 25, type: 'BD*', n: 1, atoms: [0, 1], elements: ['C', 'C'], label: 'BD* (1) C1–C2' });
    expect([r.e2, r.gap, r.fock]).toEqual([6.21, 0.74, 0.061]);
    expect(parseNboLine(TABLE[12])!.acceptor.label).toBe('BD* (1) N103–C104');
    expect(parseNboLine(TABLE[15])!.acceptor.atoms).toEqual([7, 8]);
    expect(parseNboLine(TABLE[11])!.acceptor.type).toBe('RY*');
    expect(parseNboLine(' within unit  1')).toBeNull();
    expect(parseNboLine('   1. BD (   1) C   1 - C   2          1.99130    -0.67813  27(g),30(g)')).toBeNull();
  });

  it('reads the whole table across molecules and stops at the summary', () => {
    const t = parseNboInteractions(TABLE);
    expect(t.map((x) => x.e2)).toEqual([0.91, 6.21, 1.1, 3.45, 12.8]);
    expect(t[4].donor.label).toBe('LP (2) O3');
  });

  it('keeps the last analysis, labels spins, and converts kJ/mol', () => {
    const second = TABLE.map((l) => l.replace('6.21', '7.00'));
    expect(parseNboInteractions([...TABLE, ...second]).map((x) => x.e2)).toEqual([0.91, 7, 1.1, 3.45, 12.8]);
    const open = [' *******         Alpha spin orbitals         *******', ...TABLE.slice(0, 11), '', ' *******         Beta  spin orbitals         *******', ...TABLE.slice(0, 10), ''];
    const o = parseNboInteractions(open);
    expect(o.map((x) => `${x.spin} ${x.e2}`)).toEqual(['alpha 0.91', 'alpha 6.21', 'beta 0.91']);
    const kj = parseNboInteractions(TABLE.map((l) => l.replace(/kcal\/mol/g, 'kJ/mol')));
    expect(kj[1].e2).toBeCloseTo(6.21 / 4.184, 6);
  });

  it('comes with the log', () => {
    const log = parseGaussianLog([' #p B3LYP/6-31G(d) pop=nbo', ...TABLE].join('\n'));
    expect(log.nbo).toHaveLength(5);
    expect(parseGaussianLog(' #p B3LYP/6-31G(d)').nbo).toBeUndefined();
  });
});
