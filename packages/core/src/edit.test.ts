import { describe, expect, it } from 'vitest';
import { addDummyAtCenter, centerOfMass, cycleBond, setBond, createGroup, expandToGroups, groupOf, deleteAtoms, emptyMolecule, renameGroup, removeGroup, type Molecule } from './index';

const co = (): Molecule => ({
  ...emptyMolecule(),
  atoms: [
    { element: 'C', position: [0, 0, 0] },
    { element: 'O', position: [1.2, 0, 0] },
    { element: 'H', position: [5, 0, 0] },
  ],
});

describe('dummy atoms', () => {
  it('adds X at the geometric centre', () => {
    const m = addDummyAtCenter(co(), [0, 1]);
    expect(m.atoms[3]).toEqual({ element: 'X', position: [0.6, 0, 0] });
  });
  it('centre of mass is pulled toward oxygen', () => {
    const c = centerOfMass(co(), [0, 1]);
    expect(c[0]).toBeCloseTo((1.2 * 15.999) / (12.011 + 15.999), 6);
  });
});

describe('bonds', () => {
  it('cycles single → double → triple → aromatic → dative → none', () => {
    let m = co();
    const seen: unknown[] = [];
    for (let k = 0; k < 6; k++) {
      const r = cycleBond(m, 0, 1);
      m = r.mol;
      seen.push(r.order);
    }
    expect(seen).toEqual([1, 2, 3, 1.5, 'dative', null]);
    expect(m.bonds).toHaveLength(0);
  });
  it('sets and removes a bond in either atom order', () => {
    let m = setBond(co(), 0, 1, 2);
    m = setBond(m, 1, 0, 3);
    expect(m.bonds).toEqual([{ a: 0, b: 1, order: 3 }]);
    expect(setBond(m, 1, 0, null).bonds).toHaveLength(0);
  });
});

describe('groups', () => {
  it('creates, expands, renames and removes groups', () => {
    let m = createGroup(co(), [1, 0]);
    expect(m.groups).toEqual([{ name: 'Group_1', atoms: [0, 1] }]);
    expect(groupOf(m, 1)).toBe(0);
    expect(expandToGroups(m, [0]).sort()).toEqual([0, 1]);
    expect(expandToGroups(m, [2])).toEqual([2]);
    m = renameGroup(m, 0, 'Carbonyl');
    expect(m.groups[0].name).toBe('Carbonyl');
    expect(removeGroup(m, 0).groups).toHaveLength(0);
  });
  it('moves atoms out of their old group', () => {
    let m = createGroup(co(), [0, 1]);
    m = createGroup(m, [1, 2], 'B');
    expect(m.groups).toEqual([
      { name: 'Group_1', atoms: [0] },
      { name: 'B', atoms: [1, 2] },
    ]);
  });
  it('keeps groups consistent when atoms are deleted', () => {
    let m = createGroup(co(), [1, 2], 'tail');
    m = deleteAtoms(m, [0]);
    expect(m.groups).toEqual([{ name: 'tail', atoms: [0, 1] }]);
    expect(deleteAtoms(m, [0, 1]).groups).toEqual([]);
  });
});
