import { describe, expect, it } from 'vitest';
import { assignBondOrders, perceiveBonds, emptyMolecule, type Atom, type Molecule } from './index';

const mk = (spec: [string, number, number, number][]): Molecule => {
  const atoms: Atom[] = spec.map(([e, x, y, z]) => ({ element: e, position: [x, y, z] }));
  return { ...emptyMolecule(), atoms, bonds: perceiveBonds(atoms) };
};
const orders = (m: Molecule) => m.bonds.map((b) => b.order).filter((o) => o !== 1).sort();

describe('bond order guessing', () => {
  it('benzene gets three alternating double bonds', () => {
    const ring: [string, number, number, number][] = [];
    for (let k = 0; k < 6; k++) {
      const t = (k * Math.PI) / 3;
      ring.push(['C', 1.39 * Math.cos(t), 1.39 * Math.sin(t), 0]);
      ring.push(['H', 2.47 * Math.cos(t), 2.47 * Math.sin(t), 0]);
    }
    const m = assignBondOrders(mk(ring));
    expect(orders(m)).toEqual([2, 2, 2]);
    // every carbon has exactly one double bond
    for (let i = 0; i < 12; i += 2) expect(m.bonds.filter((b) => (b.a === i || b.b === i) && b.order === 2)).toHaveLength(1);
  });
  it('formaldehyde C=O and HCN triple', () => {
    expect(orders(assignBondOrders(mk([['C', 0, 0, 0], ['O', 1.21, 0, 0], ['H', -0.55, 0.94, 0], ['H', -0.55, -0.94, 0]])))).toEqual([2]);
    expect(orders(assignBondOrders(mk([['H', -1.07, 0, 0], ['C', 0, 0, 0], ['N', 1.16, 0, 0]])))).toEqual([3]);
  });
  it('leaves saturated molecules single', () => {
    expect(orders(assignBondOrders(mk([['O', 0, 0, 0.12], ['H', 0, 0.76, -0.47], ['H', 0, -0.76, -0.47]])))).toEqual([]);
  });
});
