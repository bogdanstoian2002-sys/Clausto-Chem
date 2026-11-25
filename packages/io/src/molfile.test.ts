import { describe, expect, it } from 'vitest';
import { parseMolfile, writeMolfile, writeSdf } from './molfile';
import { parseByName } from './index';

// acetate anion, V2000 with an M  CHG line
const ACETATE = `acetate
  RDKit          3D

  4  3  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.1000    1.0800    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
    2.1000   -1.0800    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0
  2  3  2  0
  2  4  1  0
M  CHG  1   4  -1
M  END
$$$$
`;

describe('molfile', () => {
  it('reads atoms, bond orders and charge', () => {
    const m = parseMolfile(ACETATE);
    expect(m.atoms.map((a) => a.element)).toEqual(['C', 'C', 'O', 'O']);
    expect(m.atoms[2].position).toEqual([2.1, 1.08, 0]);
    expect(m.bonds.map((b) => b.order)).toEqual([1, 2, 1]);
    expect(m.job.charge).toBe(-1);
    expect(m.job.title).toBe('acetate');
    expect(parseByName('x.sdf', ACETATE).atoms).toHaveLength(4);
  });
  it('round-trips through the writer', () => {
    const m = parseMolfile(ACETATE);
    const again = parseMolfile(writeMolfile(m));
    expect(again.atoms).toEqual(m.atoms);
    expect(again.bonds).toEqual(m.bonds);
    expect(writeSdf(m).trimEnd().endsWith('$$$$')).toBe(true);
  });
  it('reads V3000', () => {
    const v3 = `water\n\n\n  0  0  0     0  0            999 V3000\nM  V30 BEGIN CTAB\nM  V30 COUNTS 3 2 0 0 0\nM  V30 BEGIN ATOM\nM  V30 1 O 0 0 0 0\nM  V30 2 H 0.96 0 0 0\nM  V30 3 H -0.24 0.93 0 0\nM  V30 END ATOM\nM  V30 BEGIN BOND\nM  V30 1 1 1 2\nM  V30 2 1 1 3\nM  V30 END BOND\nM  V30 END CTAB\nM  END\n`;
    const m = parseMolfile(v3);
    expect(m.atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
    expect(m.bonds).toHaveLength(2);
  });
});
