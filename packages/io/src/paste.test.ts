import { describe, expect, it } from 'vitest';
import { looksLikeSmiles, parseAtomsText } from './paste';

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
  it('reads a bare Z-matrix, with its variables under it', () => {
    const m = parseAtomsText('O\nH 1 r1\nH 1 r1 2 a1\n\nr1 0.96\na1 104.5\n');
    expect(m?.atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
    expect(m?.atoms[1].position[2]).toBeCloseTo(0.96, 10);
  });
  it('reads a bare Z-matrix written with plain numbers, rather than reading its angles as coordinates', () => {
    const m = parseAtomsText('O\nH 1 0.96\nH 1 0.96 2 104.5\n');
    expect(m?.atoms).toHaveLength(3);
    // the trap: "H 1 0.96 2 104.5" is also a line with a freeze flag and three numbers on it
    expect(m?.atoms.every((a) => a.position.every((v) => Math.abs(v) < 2))).toBe(true);
  });
  it('ignores text without atoms', () => {
    expect(parseAtomsText('hello world')).toBeNull();
    expect(parseAtomsText('Cat 1 2 3\nTotal 1 2 3')).toBeNull();
  });

  it('knows a line of text worth trying as a SMILES from one that is not', () => {
    expect(looksLikeSmiles('CC(=O)Oc1ccccc1C(=O)O')).toBe(true);
    expect(looksLikeSmiles('CCO')).toBe(true);
    expect(looksLikeSmiles('[NH4+]')).toBe(true);
    // prose, coordinates and file contents must never be mistaken for a structure
    expect(looksLikeSmiles('aspirin')).toBe(false);
    expect(looksLikeSmiles('C 0.0 0.0 0.0')).toBe(false);
    expect(looksLikeSmiles('#p B3LYP/6-31G(d) opt')).toBe(false);
    expect(looksLikeSmiles('')).toBe(false);
    expect(looksLikeSmiles('  ')).toBe(false);
    expect(looksLikeSmiles('C'.repeat(500))).toBe(false);
  });
});
