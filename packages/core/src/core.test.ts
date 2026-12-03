import { describe, expect, it } from 'vitest';
import { History, angleDeg, dihedralDeg, rotateAbout, perceiveBonds, deleteAtoms, addAtom, emptyMolecule, suggestBondedPosition, distance, element, mirrorAtoms, centroid, cross, dot, sub, type Molecule } from './index';

describe('geometry', () => {
  it('angle and dihedral', () => {
    expect(angleDeg([1, 0, 0], [0, 0, 0], [0, 1, 0])).toBeCloseTo(90);
    expect(dihedralDeg([1, 0, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1])).toBeCloseTo(90);
    expect(dihedralDeg([1, 0, 0], [0, 0, 0], [0, 0, 1], [1, 0, 1])).toBeCloseTo(0);
  });
  it('rotates about an axis', () => {
    const p = rotateAbout([1, 0, 0], [0, 0, 0], [0, 0, 1], Math.PI / 2);
    expect(p[0]).toBeCloseTo(0);
    expect(p[1]).toBeCloseTo(1);
  });
});

describe('molecule editing', () => {
  it('deletes atoms and renumbers bonds', () => {
    const atoms = [
      { element: 'H', position: [0, 0, 0] as [number, number, number] },
      { element: 'O', position: [0.96, 0, 0] as [number, number, number] },
      { element: 'H', position: [1.2, 0.93, 0] as [number, number, number] },
    ];
    const m = { ...emptyMolecule(), atoms, bonds: perceiveBonds(atoms) };
    expect(m.bonds).toHaveLength(2);
    const d = deleteAtoms(m, [0]);
    expect(d.atoms).toHaveLength(2);
    expect(d.bonds).toEqual([{ a: 0, b: 1, order: 1 }]);
  });
  it('adds a bonded atom at a sensible distance', () => {
    let m = addAtom(emptyMolecule(), { element: 'C', position: [0, 0, 0] });
    const p = suggestBondedPosition(m, 0, 'H');
    m = addAtom(m, { element: 'H', position: p }, 0);
    expect(distance(m.atoms[0].position, m.atoms[1].position)).toBeCloseTo(1.07, 2);
    const p2 = suggestBondedPosition(m, 0, 'H');
    expect(angleDeg(m.atoms[1].position, [0, 0, 0], p2)).toBeGreaterThan(100);
  });
  it('knows dummies', () => {
    expect(element('X')?.z).toBe(0);
    expect(element('bq')?.symbol).toBe('Bq');
    expect(element(26)?.symbol).toBe('Fe');
  });
});

describe('history', () => {
  it('undoes and redoes', () => {
    const h = new History(1);
    h.push(2);
    h.push(3);
    expect(h.undo()).toBe(2);
    expect(h.undo()).toBe(1);
    expect(h.redo()).toBe(2);
    h.push(5);
    expect(h.canRedo).toBe(false);
  });
});

import { translateAtoms, rotateAtoms, scaleAtoms } from './index';
describe('transforms', () => {
  const m = { ...emptyMolecule(), atoms: [{ element: 'C', position: [1, 0, 0] as [number, number, number] }, { element: 'C', position: [2, 0, 0] as [number, number, number] }] };
  it('translates only selected atoms', () => {
    const t = translateAtoms(m, [1], [0, 0, 1.5]);
    expect(t.atoms[0].position).toEqual([1, 0, 0]);
    expect(t.atoms[1].position).toEqual([2, 0, 1.5]);
  });
  it('rotates about a centre', () => {
    const r = rotateAtoms(m, [0, 1], [0, 0, 0], [0, 0, 1], Math.PI);
    expect(r.atoms[1].position[0]).toBeCloseTo(-2);
  });
  it('scales along one axis', () => {
    const s = scaleAtoms(m, [0, 1], [0, 0, 0], 2, [1, 0, 0]);
    expect(s.atoms[1].position).toEqual([4, 0, 0]);
  });
});

import { components, formula, moleculeFromAtoms } from './index';
describe('components and formula', () => {
  it('splits separate molecules and writes Hill formulas', () => {
    const m = moleculeFromAtoms([
      { element: 'O', position: [0, 0, 0] },
      { element: 'H', position: [0.96, 0, 0] },
      { element: 'H', position: [-0.24, 0.93, 0] },
      { element: 'Na', position: [5, 0, 0] },
    ]);
    const c = components(m);
    expect(c).toEqual([[0, 1, 2], [3]]);
    expect(formula(m, c[0])).toBe('H2O');
    expect(formula(m, [0, 1, 2, 3])).toBe('H2NaO');
  });
});

describe('localAxes', () => {
  it('one atom: X along its bond; flat ring: Z is the ring normal', async () => {
    const { localAxes, moleculeFromAtoms } = await import('./index');
    const water = moleculeFromAtoms([
      { element: 'O', position: [0, 0, 0] },
      { element: 'H', position: [0.96, 0, 0] },
      { element: 'H', position: [-0.24, 0.93, 0] },
    ]);
    const f = localAxes(water, [2]);
    const r = Math.hypot(-0.24, 0.93);
    expect(f.x[0]).toBeCloseTo(-0.24 / r, 9);
    expect(f.x[1]).toBeCloseTo(0.93 / r, 9);
    const ring = moleculeFromAtoms(
      Array.from({ length: 6 }, (_, k) => ({ element: 'C', position: [1.4 * Math.cos((k * Math.PI) / 3), 1.4 * Math.sin((k * Math.PI) / 3) * Math.SQRT1_2, 1.4 * Math.sin((k * Math.PI) / 3) * Math.SQRT1_2] as [number, number, number] })),
    );
    const g = localAxes(ring, [0, 1, 2, 3, 4, 5]);
    // the ring lies in the plane spanned by (1,0,0) and (0,1,1)/√2, so its normal is ±(0,-1,1)/√2
    expect(Math.abs(g.z[1] * -Math.SQRT1_2 + g.z[2] * Math.SQRT1_2)).toBeCloseTo(1, 9);
    // right-handed and orthonormal
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(dot(g.x, g.y)).toBeCloseTo(0, 9);
    expect(dot(g.x, g.x)).toBeCloseTo(1, 9);
  });
});

describe('mass, electrons and spin', () => {
  it('weighs water and checks the multiplicity against the electron count', async () => {
    const { massAndElectrons, spinMismatch } = await import('./molecule');
    const w = parseWaterLike();
    expect(massAndElectrons(w).mass).toBeCloseTo(18.015, 2);
    expect(massAndElectrons(w).electrons).toBe(10);
    expect(spinMismatch(w)).toBeNull();
    expect(spinMismatch({ ...w, job: { ...w.job, multiplicity: 2 } })).toMatch(/10 electrons cannot be a doublet/);
    expect(spinMismatch({ ...w, job: { ...w.job, charge: 1, multiplicity: 2 } })).toBeNull();
  });
});

function parseWaterLike() {
  const m = emptyMolecule();
  return { ...m, atoms: [{ element: 'O', position: [0, 0, 0] as [number, number, number] }, { element: 'H', position: [0.96, 0, 0] as [number, number, number] }, { element: 'H', position: [-0.24, 0.93, 0] as [number, number, number] }] };
}

describe('mirrorAtoms', () => {
  // a chiral centre: C with four different neighbours
  const chiral = (): Molecule => {
    let m = emptyMolecule();
    for (const [el, p] of [['C', [0, 0, 0]], ['H', [0, 0, 1.09]], ['F', [1.3, 0, -0.45]], ['Cl', [-0.9, 1.5, -0.6]], ['Br', [-0.9, -1.6, -0.65]]] as const) m = addAtom(m, { element: el, position: [...p] });
    return m;
  };
  const volume = (m: Molecule) => {
    const [c, a, b, d] = [0, 2, 3, 4].map((i) => m.atoms[i].position);
    const u = sub(a, c), v = sub(b, c), w = sub(d, c);
    return dot(u, cross(v, w));
  };
  it('turns a chiral molecule into its other enantiomer, keeping every distance', () => {
    const m = chiral();
    const all = m.atoms.map((_, i) => i);
    const r = mirrorAtoms(m, all, centroid(m.atoms, all), [1, 0, 0]);
    expect(Math.sign(volume(r))).toBe(-Math.sign(volume(m)));
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) expect(distance(r.atoms[i].position, r.atoms[j].position)).toBeCloseTo(distance(m.atoms[i].position, m.atoms[j].position));
    // the centre stays where it was, and mirroring twice gives the molecule back
    expect(centroid(r.atoms, all)).toEqual(centroid(m.atoms, all).map((x) => expect.closeTo(x)));
    const back = mirrorAtoms(r, all, centroid(r.atoms, all), [1, 0, 0]);
    back.atoms.forEach((a, i) => a.position.forEach((x, k) => expect(x).toBeCloseTo(m.atoms[i].position[k])));
  });
  it('mirrors only the atoms given, and refuses a zero normal', () => {
    const m = chiral();
    const r = mirrorAtoms(m, [2], [0, 0, 0], [2, 0, 0]);
    expect(r.atoms[2].position[0]).toBeCloseTo(-1.3);
    expect(r.atoms[3]).toBe(m.atoms[3]);
    expect(() => mirrorAtoms(m, [2], [0, 0, 0], [0, 0, 0])).toThrow();
  });
});
