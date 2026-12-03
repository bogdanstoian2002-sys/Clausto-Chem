import { describe, expect, it } from 'vitest';
import type { Atom, Molecule } from '@clausto/core';
import { focusActive, selectedPart, selectionIsFocus, type Focus } from './focus';

const atom = (element: string, x: number, res?: Atom['res'], name?: string): Atom => ({ element, position: [x, 0, 0], ...(res ? { res } : {}), ...(name ? { name } : {}) }) as Atom;
const mol = (atoms: Atom[], bonds: [number, number][] = [], groups: Molecule['groups'] = []): Molecule =>
  ({ atoms, bonds: bonds.map(([a, b]) => ({ a, b, order: 1 })), groups, job: { charge: 0, multiplicity: 1 } }) as unknown as Molecule;

// two chains of two glycines, a ligand filed under chain A, and a water of chain B
const res = (chain: string, seq: number, name = 'GLY', het = false) => ({ chain, seq, name, ...(het ? { het: true } : {}) }) as Atom['res'];
function protein(): Molecule {
  const atoms: Atom[] = [];
  const bonds: [number, number][] = [];
  for (const [c, x0] of [['A', 0], ['B', 50]] as const)
    for (const seq of [1, 2]) {
      const base = atoms.length;
      const x = x0 + seq * 4;
      atoms.push(atom('N', x, res(c, seq), 'N'), atom('C', x + 1.4, res(c, seq), 'CA'), atom('C', x + 2.9, res(c, seq), 'C'), atom('O', x + 3.6, res(c, seq), 'O'));
      bonds.push([base, base + 1], [base + 1, base + 2], [base + 2, base + 3]);
      if (seq === 2) bonds.push([base - 2, base]);
    }
  atoms.push(atom('C', 20, res('A', 101, 'EDO', true), 'C1'), atom('O', 21.4, res('A', 101, 'EDO', true), 'O1'));
  bonds.push([16, 17]);
  atoms.push(atom('O', 70, res('B', 201, 'HOH', true), 'O'));
  return mol(atoms, bonds);
}

const focus = (patch: Partial<Focus>): Focus => ({ tab: 1, name: 'Chain A', atoms: [], hid: [], count: 0, highlight: false, ...patch });

describe('selectedPart', () => {
  it('names a whole chain and keeps what the file files under its letter', () => {
    const m = protein();
    const part = selectedPart(m, [0, 1, 2, 3, 4, 5, 6, 7]);
    expect(part?.name).toBe('Chain A');
    expect(part?.keep.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 16, 17]);
    expect(part?.hides).toBe(9); // chain B and its water
  });
  it('names two chains together', () => {
    const m = protein();
    expect(selectedPart(m, [...Array(16).keys()])?.name).toBe('Chains A and B');
  });
  it('names a ligand', () => {
    expect(selectedPart(protein(), [16, 17])?.name).toMatch(/EDO/);
  });
  it('is nothing for a few atoms, half a chain, one atom or everything shown', () => {
    const m = protein();
    expect(selectedPart(m, [0, 1, 2])).toBeNull();
    expect(selectedPart(m, [0])).toBeNull();
    expect(selectedPart(m, [...Array(m.atoms.length).keys()])).toBeNull();
  });
  it('leaves hidden atoms out of the comparison', () => {
    const m = protein();
    m.atoms[18].hidden = true; // the water
    const part = selectedPart(m, [8, 9, 10, 11, 12, 13, 14, 15]);
    expect(part?.name).toBe('Chain B');
    expect(part?.hides).toBe(10); // chain A and its ligand; the water was hidden already
  });
  it('names one of several molecules, and a group by its own name', () => {
    const water = (x: number) => [atom('O', x), atom('H', x + 0.96), atom('H', x - 0.3)];
    const m = mol([...water(0), ...water(5)], [[0, 1], [0, 2], [3, 4], [3, 5]]);
    expect(selectedPart(m, [3, 4, 5])?.name).toBe('H2O');
    const g = mol(m.atoms, [[0, 1], [0, 2], [3, 4], [3, 5]], [{ name: 'Donor', atoms: [0, 1, 2] }] as Molecule['groups']);
    expect(selectedPart(g, [0, 1, 2])?.name).toBe('Donor');
  });
});

describe('focus', () => {
  it('holds while the rest stays hidden, and the selection goes without its glow only then', () => {
    const m = protein();
    for (const i of [8, 9, 10]) m.atoms[i].hidden = true;
    const f = focus({ atoms: [0, 1], hid: [8, 9, 10], count: m.atoms.length });
    expect(focusActive(f, 1, m, [])).toBe(true);
    expect(selectionIsFocus(f, 1, m, [1, 0])).toBe(true);
    expect(selectionIsFocus(f, 2, m, [1, 0])).toBe(false);
    for (const i of [8, 9, 10]) m.atoms[i].hidden = false; // undo, or Alt+H
    expect(focusActive(f, 1, m, [0, 1])).toBe(false);
    expect(selectionIsFocus(f, 1, m, [0, 1])).toBe(false);
  });
  it('with nothing hidden, holds while the part stays selected', () => {
    const m = protein();
    const f = focus({ atoms: [0, 1], count: m.atoms.length });
    expect(focusActive(f, 1, m, [0, 1])).toBe(true);
    expect(focusActive(f, 1, m, [0])).toBe(false);
  });
  it('ends when atoms were added or deleted', () => {
    const m = protein();
    const f = focus({ atoms: [0, 1], count: m.atoms.length + 1 });
    expect(focusActive(f, 1, m, [0, 1])).toBe(false);
  });
});
