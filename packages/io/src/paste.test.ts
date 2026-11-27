import { describe, expect, it } from 'vitest';
import { parseAtomsText } from './paste';

describe('pasted atoms', () => {
  it('reads an xyz file', () => {
    expect(parseAtomsText('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n')?.atoms.length).toBe(3);
  });
  it('reads bare coordinate lines, with tabs, commas or a freeze flag', () => {
    const m = parseAtomsText('  C   0.0  0.0  0.0\n O\t1.2\t0\t0\nCl, 0, 1.8, 0\nN  0  0 0 1.4\n');
    expect(m?.atoms.map((a) => a.element)).toEqual(['C', 'O', 'Cl', 'N']);
    expect(m?.atoms[3].position).toEqual([0, 0, 1.4]);
  });
  it('reads a Gaussian orientation table', () => {
    const m = parseAtomsText('      1          8           0        0.000000    0.000000    0.119262\n      2          1           0        0.000000    0.763239   -0.477047\n');
    expect(m?.atoms.map((a) => a.element)).toEqual(['O', 'H']);
  });
  it('reads a Gaussian input', () => {
    const m = parseAtomsText('%mem=1GB\n#p opt b3lyp/6-31g(d)\n\nTitle\n\n-1 1\n Cl 0 0 0\n\n');
    expect(m?.atoms[0].element).toBe('Cl');
    expect(m?.job.charge).toBe(-1);
  });
  it('ignores text without atoms', () => {
    expect(parseAtomsText('hello world')).toBeNull();
    expect(parseAtomsText('Cat 1 2 3\nTotal 1 2 3')).toBeNull();
  });
});
