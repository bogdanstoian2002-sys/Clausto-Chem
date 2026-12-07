import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms, type Molecule } from './molecule';
import { changingBonds, endsApart, interpolate, matchOrder, qstPairing, reorder } from './tsguess';
import type { Vec3 } from './vec';

const build = (spec: [string, number, number, number][]): Molecule => moleculeFromAtoms(spec.map(([element, x, y, z]) => ({ element, position: [x, y, z] as Vec3 })));

/**
 * An SN2: a chloride comes in on one side of a methyl and a bromide leaves on the other. The reactant has C–Br
 * short and C···Cl long; the product has them the other way round, which is the whole reaction.
 */
const sn2 = (cBr: number, cCl: number): Molecule =>
  build([
    ['C', 0, 0, 0],
    ['H', 0, 1.03, 0.36],
    ['H', 0.89, -0.51, 0.36],
    ['H', -0.89, -0.51, 0.36],
    ['Br', 0, 0, cBr],
    ['Cl', 0, 0, -cCl],
  ]);

describe('pairing the two ends of a reaction', () => {
  it('says when they are ready for a QST2, and when the atom counts or the elements do not agree', () => {
    expect(qstPairing(sn2(1.97, 3.2), sn2(3.1, 1.81)).problem).toBeNull();
    expect(qstPairing(sn2(1.97, 3.2), sn2(3.1, 1.81)).say).toMatch(/6 atoms, in the same order in both/);
    const short = build([['C', 0, 0, 0]]);
    expect(qstPairing(sn2(1.97, 3.2), short)).toMatchObject({ problem: 'count' });
    expect(qstPairing(sn2(1.97, 3.2), short).say).toMatch(/different numbers of atoms \(6 and 1\)/);
    const swapped = build([
      ['C', 0, 0, 0],
      ['H', 0, 1.03, 0.36],
      ['H', 0.89, -0.51, 0.36],
      ['H', -0.89, -0.51, 0.36],
      ['I', 0, 0, 3.1],
      ['Cl', 0, 0, -1.81],
    ]);
    expect(qstPairing(sn2(1.97, 3.2), swapped)).toMatchObject({ problem: 'formula' });
    expect(qstPairing(sn2(1.97, 3.2), swapped).say).toMatch(/1 Br in the first and 0 in the second/);
  });

  it('spots the same atoms written in a different order, and names how many', () => {
    const product = sn2(3.1, 1.81);
    const shuffled = reorder(product, [0, 4, 1, 2, 3, 5]); // the leaving group moved up the list
    const pairing = qstPairing(sn2(1.97, 3.2), shuffled);
    expect(pairing.problem).toBe('order');
    expect(pairing.mismatched).toEqual([1, 4]);
    expect(pairing.say).toMatch(/2 of 6 do not line up/);
  });

  it('puts the second structure back into the first one’s order', () => {
    const reactant = sn2(1.97, 3.2);
    const product = sn2(3.1, 1.81);
    const shuffled = reorder(product, [0, 4, 1, 2, 3, 5]);
    const matched = matchOrder(reactant, shuffled)!;
    expect(reorder(shuffled, matched.order).atoms.map((a) => a.element)).toEqual(reactant.atoms.map((a) => a.element));
    expect(qstPairing(reactant, reorder(shuffled, matched.order)).problem).toBeNull();
    // the hydrogens are told apart by where they are, so each one keeps its own identity through the reaction
    expect(reorder(shuffled, matched.order).atoms.map((a) => a.position)).toEqual(product.atoms.map((a) => a.position));
  });

  it('gives nothing back when the two are not the same molecule at all', () => {
    expect(matchOrder(sn2(1.97, 3.2), build([['C', 0, 0, 0]]))).toBeNull();
  });

  it('keeps the bonds and groups pointing at the right atoms when it reorders', () => {
    const mol = sn2(1.97, 3.2);
    const withGroup: Molecule = { ...mol, groups: [{ name: 'leaving', atoms: [4] }] };
    const moved = reorder(withGroup, [4, 0, 1, 2, 3, 5]);
    expect(moved.atoms[0].element).toBe('Br');
    expect(moved.groups[0].atoms).toEqual([0]);
    // C-Br was a bond before and must still be one, between whatever indices those atoms now have
    const cBr = moved.bonds.find((b) => [moved.atoms[b.a].element, moved.atoms[b.b].element].sort().join('') === 'BrC');
    expect(cBr).toBeDefined();
  });
});

describe('between the two ends', () => {
  const reactant = sn2(1.97, 3.2);
  const product = sn2(3.1, 1.81);

  it('interpolates to a midpoint that is halfway along every bond being made and broken', () => {
    const mid = interpolate(reactant, product, 0.5)!;
    const span = (p: Vec3[], i: number, j: number) => Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1], p[i][2] - p[j][2]);
    expect(span(mid, 0, 4)).toBeCloseTo((1.97 + 3.1) / 2, 6);
    expect(span(mid, 0, 5)).toBeCloseTo((3.2 + 1.81) / 2, 6);
    // the ends themselves come back unchanged (up to the superposition that puts them in one frame)
    expect(interpolate(reactant, product, 0)!.map((p) => p.map((v) => +v.toFixed(9)))).toEqual(reactant.atoms.map((a) => a.position.map((v) => +v.toFixed(9))));
  });

  it('is not fooled by the product sitting somewhere else in space', () => {
    const movedAway: Molecule = { ...product, atoms: product.atoms.map((a) => ({ ...a, position: [a.position[0] + 25, a.position[1] - 10, a.position[2] + 3] as Vec3 })) };
    const mid = interpolate(reactant, movedAway, 0.5)!;
    const near = interpolate(reactant, product, 0.5)!;
    mid.forEach((p, i) => p.forEach((v, k) => expect(v).toBeCloseTo(near[i][k], 6)));
    expect(endsApart(reactant, movedAway)).toBeCloseTo(endsApart(reactant, product), 6);
  });

  it('names the bond that breaks and the bond that forms, biggest change first', () => {
    const changed = changingBonds(reactant, product);
    expect(changed.map((c) => [reactant.atoms[c.i].element, reactant.atoms[c.j].element, c.kind])).toEqual([
      ['C', 'Cl', 'forms'],
      ['C', 'Br', 'breaks'],
    ]);
    expect(changed[0]).toMatchObject({ from: 3.2, to: 1.81, bondedBefore: false, bondedAfter: true });
    expect(changed[1]).toMatchObject({ from: 1.97, to: 3.1, bondedBefore: true, bondedAfter: false });
    // the C-H bonds barely move, so they are not part of the reaction
    expect(changingBonds(reactant, product, { minChange: 0.01 }).some((c) => reactant.atoms[c.j].element === 'H')).toBe(false);
  });

  it('leaves out a pair that is far apart at both ends, however much it moves', () => {
    const far = build([
      ['C', 0, 0, 0],
      ['C', 9, 0, 0],
    ]);
    const farther = build([
      ['C', 0, 0, 0],
      ['C', 14, 0, 0],
    ]);
    expect(changingBonds(far, farther)).toEqual([]);
  });
});

