import { describe, expect, it } from 'vitest';
import { BOHR_TO_ANGSTROM, isSigned, parseCube, sameGrid, writeCube } from './cube';

const grid = (n: number, f: (i: number, j: number, k: number) => number) => {
  const v: string[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const row: string[] = [];
    for (let k = 0; k < n; k++) row.push(f(i, j, k).toExponential(5));
    for (let s = 0; s < row.length; s += 6) v.push(' ' + row.slice(s, s + 6).join(' '));
  }
  return v;
};

describe('parseCube', () => {
  it('reads atoms, grid and values (Bohr → Å), k fastest', () => {
    const text = [' water density', ' made by hand', '    3   -2.000000   -2.000000   -2.000000', '    4    1.000000    0.000000    0.000000', '    4    0.000000    1.000000    0.000000', '    4    0.000000    0.000000    1.000000',
      '    8    8.000000    0.000000    0.000000    0.221000', '    1    1.000000    0.000000    1.430000   -0.885000', '    1    1.000000    0.000000   -1.430000   -0.885000',
      ...grid(4, (i, j, k) => i * 100 + j * 10 + k)].join('\n');
    const c = parseCube(text);
    expect(c.title).toBe('water density');
    expect(c.atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
    expect(c.atoms[1].position[1]).toBeCloseTo(1.43 * BOHR_TO_ANGSTROM);
    expect(c.origin[0]).toBeCloseTo(-2 * BOHR_TO_ANGSTROM);
    expect(c.axes[2][2]).toBeCloseTo(BOHR_TO_ANGSTROM);
    expect(c.n).toEqual([4, 4, 4]);
    expect(c.fields).toHaveLength(1);
    expect(c.fields[0][(2 * 4 + 3) * 4 + 1]).toBe(231);
    expect(isSigned(c.fields[0])).toBe(false);
  });
  it('reads an orbital cube (negative atom count, orbital list) with two interleaved orbitals', () => {
    const vals: string[] = [];
    for (let p = 0; p < 8; p++) vals.push(` ${p}.0 ${-p}.0`);
    const text = [' MOs', ' cubegen', '   -1    0.0    0.0    0.0', '    2    0.5    0.0    0.0', '    2    0.0    0.5    0.0', '    2    0.0    0.0    0.5', '    1    1.0    0.0    0.0    0.0', '    2    5    6', ...vals].join('\n');
    const c = parseCube(text);
    expect(c.orbitals).toEqual([5, 6]);
    expect(Array.from(c.fields[0])).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(Array.from(c.fields[1])).toEqual([0, -1, -2, -3, -4, -5, -6, -7]);
    expect(isSigned(c.fields[1])).toBe(true);
  });
  it('refuses text that is not a cube file', () => {
    expect(() => parseCube('hello\nworld\nnot numbers\n1\n2\n3\n4')).toThrow(/Not a cube file/);
  });
});

describe('writeCube', () => {
  const cube = {
    title: 'test',
    comment: 'MO 5',
    atoms: [
      { element: 'O', position: [0, 0, 0.1] as [number, number, number] },
      { element: 'H', position: [0.76, 0, -0.5] as [number, number, number] },
    ],
    origin: [-1, -1.2, -0.9] as [number, number, number],
    axes: [[0.2, 0, 0], [0, 0.25, 0], [0, 0, 0.3]] as [[number, number, number], [number, number, number], [number, number, number]],
    n: [4, 5, 7] as [number, number, number],
    fields: [Float32Array.from({ length: 140 }, (_, i) => Math.sin(i) * 10 ** -(i % 5))],
    orbitals: [5],
  };

  it('round-trips through parseCube', () => {
    const back = parseCube(writeCube(cube));
    expect(back.n).toEqual(cube.n);
    expect(back.orbitals).toEqual([5]);
    expect(back.atoms.map((a) => a.element)).toEqual(['O', 'H']);
    back.origin.forEach((v, d) => expect(v).toBeCloseTo(cube.origin[d], 5));
    back.axes.forEach((a, d) => a.forEach((v, e) => expect(v).toBeCloseTo(cube.axes[d][e], 5)));
    back.fields[0].forEach((v, i) => expect(v).toBeCloseTo(cube.fields[0][i], 5 + (i % 5)));
    expect(sameGrid(back, cube)).toBe(true);
  });

  it('writes six values to a line with E exponents, like cubegen', () => {
    const text = writeCube({ ...cube, orbitals: undefined });
    const lines = text.trim().split('\n');
    expect(lines[2].trim().split(/\s+/)[0]).toBe('2');
    expect(lines[6]).toMatch(/^ {4}8 {4}8\.000000/);
    // first value row: 6 of the 7 values in a k row
    expect(lines[8].trim().split(/\s+/)).toHaveLength(6);
    expect(lines[8]).toMatch(/E[+-]\d\d/);
    expect(sameGrid(cube, { ...cube, n: [4, 5, 8] })).toBe(false);
  });
});
