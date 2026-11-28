import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms, type Atom } from './index';
import { pointGroup, symmetrize } from './symmetry';

const mk = (list: [string, number, number, number][]) => moleculeFromAtoms(list.map(([element, x, y, z]): Atom => ({ element, position: [x, y, z] })));
const ring = (el: string, n: number, r: number, z = 0, phase = 0): [string, number, number, number][] =>
  Array.from({ length: n }, (_, k) => [el, r * Math.cos(phase + (2 * Math.PI * k) / n), r * Math.sin(phase + (2 * Math.PI * k) / n), z]);
const t = 0.629;

const molecules: Record<string, ReturnType<typeof mk>> = {
  C1: mk([['C', 0, 0, 0], ['H', 0, 0, 1.09], ['F', 1.3, 0, -0.45], ['Cl', -0.9, 1.5, -0.6], ['Br', -0.9, -1.6, -0.65]]),
  Cs: mk([['O', 0, 0, 0], ['H', 0.96, 0, 0], ['F', -0.3, 1.35, 0]]),
  C2v: mk([['O', 0, 0, 0.12], ['H', 0, 0.76, -0.47], ['H', 0, -0.76, -0.47]]),
  C3v: mk([['N', 0, 0, 0.11], ...ring('H', 3, 0.94, -0.26)]),
  Td: mk([['C', 0, 0, 0], ['H', t, t, t], ['H', -t, -t, t], ['H', -t, t, -t], ['H', t, -t, -t]]),
  D6h: mk([...ring('C', 6, 1.39), ...ring('H', 6, 2.47)]),
  D3h: mk([['B', 0, 0, 0], ...ring('F', 3, 1.31)]),
  Oh: mk([['S', 0, 0, 0], ['F', 1.56, 0, 0], ['F', -1.56, 0, 0], ['F', 0, 1.56, 0], ['F', 0, -1.56, 0], ['F', 0, 0, 1.56], ['F', 0, 0, -1.56]]),
  'D∞h': mk([['C', 0, 0, 0], ['O', 0, 0, 1.16], ['O', 0, 0, -1.16]]),
  'C∞v': mk([['H', 0, 0, -1.06], ['C', 0, 0, 0], ['N', 0, 0, 1.15]]),
  C2h: mk([['C', 0.67, 0, 0], ['C', -0.67, 0, 0], ['Cl', 1.5, 1.45, 0], ['Cl', -1.5, -1.45, 0], ['H', 1.2, -0.95, 0], ['H', -1.2, 0.95, 0]]),
  // staggered ethane
  D3d: mk([['C', 0, 0, 0.765], ['C', 0, 0, -0.765], ...ring('H', 3, 1.02, 1.16), ...ring('H', 3, 1.02, -1.16, Math.PI / 3)]),
  // allene: H2C=C=CH2 with the two CH2 planes at 90°
  D2d: mk([['C', 0, 0, 0], ['C', 0, 0, 1.31], ['C', 0, 0, -1.31], ['H', 0.93, 0, 1.87], ['H', -0.93, 0, 1.87], ['H', 0, 0.93, -1.87], ['H', 0, -0.93, -1.87]]),
};

describe('pointGroup', () => {
  for (const [name, mol] of Object.entries(molecules)) {
    it(`finds ${name}`, () => expect(pointGroup(mol).name).toBe(name));
  }
  it('finds C2 for a twisted H2O2 (a C2 axis only)', () => {
    const h2o2 = mk([['O', 0.7, 0, 0], ['O', -0.7, 0, 0], ['H', 0.95, 0.9, 0.2], ['H', -0.95, -0.9, 0.2]]);
    expect(pointGroup(h2o2).name).toBe('C2');
  });
  it('lists the operations of the group (C2v: E, C2, two mirrors)', () => {
    const g = pointGroup(molecules.C2v);
    expect(g.operations.map((o) => o.kind).sort()).toEqual(['C', 'E', 'sigma', 'sigma']);
    expect(pointGroup(molecules.Td).operations.length).toBe(24);
    expect(pointGroup(molecules.D6h).operations.length).toBe(24);
    expect(pointGroup(molecules.Oh).operations.length).toBe(48);
  });
});

describe('symmetrize', () => {
  it('makes a slightly bent water exactly C2v', () => {
    const w = mk([['O', 0.01, 0, 0.12], ['H', 0, 0.77, -0.46], ['H', 0.02, -0.75, -0.48]]);
    expect(pointGroup(w, 0.01).name).toBe('Cs'); // three atoms are always in a plane
    const r = symmetrize(w, 0.05);
    expect(r.group.name).toBe('C2v');
    const [o, h1, h2] = r.mol.atoms.map((a) => a.position);
    const d = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    expect(d(o, h1)).toBeCloseTo(d(o, h2), 6);
  });
  it('straightens a nearly linear CO2', () => {
    const r = symmetrize(mk([['C', 0, 0.01, 0], ['O', 0, 0, 1.17], ['O', 0.02, 0, -1.15]]), 0.05);
    expect(r.group.name).toBe('D∞h');
    expect(Math.abs(r.mol.atoms[1].position[2] - r.mol.atoms[0].position[2])).toBeCloseTo(Math.abs(r.mol.atoms[2].position[2] - r.mol.atoms[0].position[2]), 6);
  });
});
