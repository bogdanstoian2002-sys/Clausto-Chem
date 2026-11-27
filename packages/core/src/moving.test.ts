import { describe, expect, it } from 'vitest';
import {
  angleDeg,
  connectedAtoms,
  createGroup,
  dihedralDeg,
  distance,
  emptyMolecule,
  endAtoms,
  moveAtomsToGroup,
  perceiveBonds,
  scopeAtoms,
  selectedBond,
  setInternalCoordinate,
  slideAtoms,
  slideBonds,
  type Atom,
  type Molecule,
} from './index';

// C0-C1-C2-C3 chain with one H (4) on C3, plus a separate water-like O (5) far away
const chain = (): Molecule => {
  const atoms: Atom[] = [
    { element: 'C', position: [0, 0, 0] },
    { element: 'C', position: [1.54, 0, 0] },
    { element: 'C', position: [2.05, 1.45, 0] },
    { element: 'C', position: [3.59, 1.45, 0.3] },
    { element: 'H', position: [4.0, 2.4, 0.6] },
    { element: 'O', position: [10, 10, 10] },
  ];
  return { ...emptyMolecule(), atoms, bonds: perceiveBonds(atoms) };
};
const pos = (m: Molecule) => m.atoms.map((a) => a.position);

describe('what moves', () => {
  it('scopes a selection to atoms, groups or everything attached', () => {
    const m = createGroup(chain(), [2, 3], 'Tail');
    expect(scopeAtoms(m, [3], 'atoms')).toEqual([3]);
    expect(scopeAtoms(m, [3], 'group').sort()).toEqual([2, 3]);
    expect(scopeAtoms(m, [3], 'attached')).toEqual([0, 1, 2, 3, 4]);
    expect(connectedAtoms(m, [5])).toEqual([5]);
  });

  it('lists the bonds a selection can slide along', () => {
    const m = chain();
    expect(slideBonds(m, [2])).toEqual([
      { fixed: 1, moving: 2 },
      { fixed: 3, moving: 2 },
    ]);
    // a piece (C3 and its H) slides along the one bond joining it to the rest
    expect(slideBonds(m, [3, 4])).toEqual([{ fixed: 2, moving: 3 }]);
    expect(slideAtoms(m, [2], { fixed: 1, moving: 2 }, 'attached').sort()).toEqual([2, 3, 4]);
    expect(slideAtoms(m, [2], { fixed: 1, moving: 2 }, 'atoms')).toEqual([2]);
  });

  it('moves atoms between groups', () => {
    let m = createGroup(chain(), [0, 1], 'Head');
    m = createGroup(m, [2, 3], 'Tail');
    m = moveAtomsToGroup(m, [1], 1);
    expect(m.groups.map((g) => [g.name, g.atoms])).toEqual([
      ['Head', [0]],
      ['Tail', [1, 2, 3]],
    ]);
    m = moveAtomsToGroup(m, [0], -1);
    expect(m.groups.map((g) => g.name)).toEqual(['Tail']);
  });

  it('knows when two selected atoms form a bond', () => {
    expect(selectedBond(chain(), [1, 2])).toEqual([1, 2]);
    expect(selectedBond(chain(), [0, 2])).toBeNull();
  });
});

describe('typing a distance, angle or dihedral', () => {
  it('shrinks a bond towards its middle when both ends move', () => {
    const before = pos(chain());
    const m = setInternalCoordinate(chain(), [1, 2], 1.2, ['attached', 'attached']);
    const p = pos(m);
    expect(distance(p[1], p[2])).toBeCloseTo(1.2, 9);
    const mid = (a: number[], b: number[]) => a.map((v, k) => (v + b[k]) / 2);
    mid(before[1], before[2]).forEach((v, k) => expect(mid(p[1], p[2])[k]).toBeCloseTo(v, 9));
    // each side took its attached atoms along, the far-away O stayed
    expect(distance(p[0], p[1])).toBeCloseTo(1.54, 9);
    expect(distance(p[3], p[4])).toBeCloseTo(distance(before[3], before[4]), 9);
    expect(p[5]).toEqual(before[5]);
  });

  it('keeps one end put, and can move an atom alone', () => {
    const before = pos(chain());
    const m = setInternalCoordinate(chain(), [1, 2], 2, ['fixed', 'atom']);
    const p = pos(m);
    expect(p[1]).toEqual(before[1]);
    expect(distance(p[1], p[2])).toBeCloseTo(2, 9);
    expect(p[3]).toEqual(before[3]);
    expect(setInternalCoordinate(chain(), [1, 2], 2, ['fixed', 'fixed'])).toEqual(chain());
  });

  it('moves a whole group with its end', () => {
    const m0 = createGroup(chain(), [2, 3, 4], 'Tail');
    const [A, B] = endAtoms(m0, [1, 2], ['fixed', 'group']);
    expect(A).toEqual([]);
    expect(B.sort()).toEqual([2, 3, 4]);
  });

  it('opens an angle from both sides', () => {
    const m = setInternalCoordinate(chain(), [0, 1, 2], 120, ['attached', 'attached']);
    const p = pos(m);
    expect(angleDeg(p[0], p[1], p[2])).toBeCloseTo(120, 6);
    expect(p[1]).toEqual(chain().atoms[1].position);
  });

  it('turns a dihedral from both sides', () => {
    for (const t of [60, 180, -60]) {
      for (const modes of [
        ['attached', 'attached'],
        ['attached', 'fixed'],
        ['atom', 'atom'],
      ] as const) {
        const m = setInternalCoordinate(chain(), [0, 1, 2, 3], t, [...modes]);
        const p = pos(m);
        const got = dihedralDeg(p[0], p[1], p[2], p[3]);
        expect(Math.abs(((got - t + 540) % 360) - 180)).toBeLessThan(1e-6);
        expect(distance(p[1], p[2])).toBeCloseTo(distance(chain().atoms[1].position, chain().atoms[2].position), 9);
      }
    }
  });
});
