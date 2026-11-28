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
  rigidPieces,
  scalePieces,
  scopeAtoms,
  separatePair,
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

describe('spreading pieces apart (S on two molecules)', () => {
  // the chain plus a separate water (5 O, 6 H, 7 H)
  const two = (): Molecule => {
    const atoms: Atom[] = [
      ...chain().atoms.slice(0, 5),
      { element: 'O', position: [8, 0, 0] },
      { element: 'H', position: [8.96, 0, 0] },
      { element: 'H', position: [7.76, 0.93, 0] },
    ];
    return { ...emptyMolecule(), atoms, bonds: perceiveBonds(atoms) };
  };
  const shapeKept = (a: Molecule, b: Molecule, piece: number[]) => {
    for (const i of piece) for (const j of piece) expect(distance(a.atoms[i].position, a.atoms[j].position)).toBeCloseTo(distance(b.atoms[i].position, b.atoms[j].position), 9);
  };

  it('splits a selected pair into its two sides, whatever the groups', () => {
    const m = createGroup(two(), [3, 4], 'Tail');
    // two atoms in separate molecules: each whole molecule
    const apart = rigidPieces(m, [3, 5], 'group')!;
    expect(apart.kind).toBe('sides');
    expect(apart.pieces.map((p) => [...p].sort())).toEqual([
      [0, 1, 2, 3, 4],
      [5, 6, 7],
    ]);
    // a bond: its two halves
    const bond = rigidPieces(m, [1, 2], 'atoms')!;
    expect(bond.kind).toBe('sides');
    expect(bond.pieces.map((p) => [...p].sort())).toEqual([
      [0, 1],
      [2, 3, 4],
    ]);
    // two atoms of one molecule that are not bonded: no clean split
    expect(rigidPieces(m, [0, 3], 'atoms')).toBeNull();
    expect(separatePair(m, [3, 5])).toEqual([3, 5]);
    expect(separatePair(m, [0, 3])).toBeNull();
    expect(separatePair(m, [1, 2])).toBeNull();
  });

  it('uses groups when what moves is their group, else the molecules touched', () => {
    let m = createGroup(two(), [0, 1], 'Head');
    m = createGroup(m, [2, 3, 4], 'Tail');
    expect(rigidPieces(m, [0, 1, 3], 'group')).toEqual({ kind: 'groups', pieces: [[0, 1], [2, 3, 4]] });
    expect(rigidPieces(m, [0, 1, 3], 'atoms')).toBeNull();
    expect(rigidPieces(m, [0, 1, 5], 'atoms')).toEqual({ kind: 'molecules', pieces: [[0, 1, 2, 3, 4], [5, 6, 7]] });
  });

  it('moves each piece whole so the gap scales and the shapes stay', () => {
    const m = two();
    const { pieces } = rigidPieces(m, [3, 5], 'atoms')!;
    const center: [number, number, number] = [(m.atoms[3].position[0] + 8) / 2, (m.atoms[3].position[1] + 0) / 2, (m.atoms[3].position[2] + 0) / 2];
    const d0 = distance(m.atoms[3].position, m.atoms[5].position);
    const out = scalePieces(m, pieces, [3, 5], center, 1.5);
    expect(distance(out.atoms[3].position, out.atoms[5].position)).toBeCloseTo(d0 * 1.5, 9);
    pieces.forEach((p) => shapeKept(m, out, p));
    // along an axis only the x part of the gap grows
    const ax = scalePieces(m, pieces, [3, 5], center, 2, [1, 0, 0]);
    expect(ax.atoms[5].position[1]).toBeCloseTo(0, 9);
    expect(ax.atoms[5].position[0] - ax.atoms[3].position[0]).toBeCloseTo(2 * (8 - m.atoms[3].position[0]), 9);
    pieces.forEach((p) => shapeKept(m, ax, p));
  });
});
