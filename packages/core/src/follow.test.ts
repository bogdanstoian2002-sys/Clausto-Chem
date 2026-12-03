import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms } from './molecule';
import { measureIn, pathChanges, trackKind, trackSeries, bondedWithin } from './follow';
import { rotateAbout, type Vec3 } from './vec';

const build = (spec: [string, number, number, number][]) => moleculeFromAtoms(spec.map(([element, x, y, z]) => ({ element, position: [x, y, z] as Vec3 })));

/** The SN2 of the transition-state tests, as a path: chloride comes in as bromide leaves. */
const sn2 = (cBr: number, cCl: number) =>
  build([
    ['C', 0, 0, 0],
    ['H', 0, 1.03, 0],
    ['H', 0.89, -0.51, 0],
    ['H', -0.89, -0.51, 0],
    ['Br', 0, 0, cBr],
    ['Cl', 0, 0, -cCl],
  ]);

/** A path from the reactant to the product in `n` frames, each distance moving by equal steps. */
const sn2Path = (n: number) => Array.from({ length: n }, (_, k) => sn2(1.97 + (3.1 - 1.97) * (k / (n - 1)), 3.2 + (1.81 - 3.2) * (k / (n - 1))));

describe('what a set of atoms measures', () => {
  it('is a distance, an angle or a dihedral, and nothing for any other count', () => {
    expect(trackKind([0, 1])).toBe('distance');
    expect(trackKind([0, 1, 2])).toBe('angle');
    expect(trackKind([0, 1, 2, 3])).toBe('dihedral');
    expect(trackKind([0])).toBeNull();
    expect(trackKind([0, 1, 2, 3, 4])).toBeNull();
  });

  it('reads the geometry the view would show', () => {
    const m = build([
      ['C', 0, 0, 0],
      ['C', 1.5, 0, 0],
      ['O', 1.5, 1.2, 0],
      ['H', 1.5, 1.2, 1],
    ]);
    expect(measureIn(m.atoms, [0, 1])).toBeCloseTo(1.5, 10);
    expect(measureIn(m.atoms, [0, 1, 2])).toBeCloseTo(90, 10);
    expect(Math.abs(measureIn(m.atoms, [0, 1, 2, 3])!)).toBeCloseTo(90, 10);
  });

  it('gives nothing when an atom is not in the frame', () => {
    const m = build([['C', 0, 0, 0]]);
    expect(measureIn(m.atoms, [0, 7])).toBeUndefined();
    expect(measureIn(m.atoms, [0])).toBeUndefined();
  });
});

describe('a measurement across the frames', () => {
  it('is one value per frame, in frame order', () => {
    const path = sn2Path(5);
    const cBr = trackSeries(path, [0, 4]);
    expect(cBr).toHaveLength(5);
    expect(cBr[0]).toBeCloseTo(1.97, 6);
    expect(cBr[4]).toBeCloseTo(3.1, 6);
    expect(cBr[2]).toBeCloseTo((1.97 + 3.1) / 2, 6);
    // and the other bond goes the other way, which is the reaction
    const cCl = trackSeries(path, [0, 5]);
    expect(cCl[0]).toBeCloseTo(3.2, 6);
    expect(cCl[4]).toBeCloseTo(1.81, 6);
  });

  it('unwinds a dihedral that turns past 180°, instead of plotting a cliff in a smooth rotation', () => {
    // a butane-like chain whose fourth atom is turned about the 2-3 axis, 10° at a time, all the way round
    const base: [string, number, number, number][] = [
      ['C', 1.2, 0, 1.2],
      ['C', 0, 0, 0.75],
      ['C', 0, 0, -0.75],
      ['C', 1.2, 0, -1.2],
    ];
    const frames = Array.from({ length: 36 }, (_, k) => {
      const m = build(base);
      m.atoms[3].position = rotateAbout(m.atoms[3].position, [0, 0, -0.75], [0, 0, 1], (k * 10 * Math.PI) / 180);
      return m;
    });
    const wound = frames.map((f) => measureIn(f.atoms, [0, 1, 2, 3])!);
    // the raw values do fall back over the ±180 edge, which is what has to be undone
    expect(Math.min(...wound)).toBeLessThan(-100);
    expect(Math.max(...wound)).toBeGreaterThan(100);
    const series = trackSeries(frames, [0, 1, 2, 3]) as number[];
    // every step the same size and the same way: a torsion drive reads as the rotation it is. Turning the far atom
    // the positive way about the bond axis takes the dihedral negative, which is the IUPAC sign convention.
    for (let k = 1; k < series.length; k++) expect(series[k] - series[k - 1]).toBeCloseTo(-10, 6);
    expect(series[0]).toBeCloseTo(0, 6);
    expect(series[35]).toBeCloseTo(-350, 6);
  });

  it('leaves a distance alone, however far it moves', () => {
    const frames = [build([['C', 0, 0, 0], ['C', 1.5, 0, 0]]), build([['C', 0, 0, 0], ['C', 9, 0, 0]])];
    expect(trackSeries(frames, [0, 1])).toEqual([1.5, 9]);
  });
});

describe('the bonds that change along a path', () => {
  it('finds the bond that breaks and the one that forms, longest change first', () => {
    const changes = pathChanges(sn2Path(9));
    expect(changes).toHaveLength(2);
    // C-Cl travels 1.39 A and C-Br 1.13, so the chloride's arrival is the bigger change and comes first
    const [forms, breaks] = changes;
    expect(forms).toMatchObject({ i: 0, j: 5, kind: 'forms', transient: false });
    expect(breaks).toMatchObject({ i: 0, j: 4, kind: 'breaks', transient: false });
    expect(breaks.from).toBeCloseTo(1.97, 6);
    expect(breaks.to).toBeCloseTo(3.1, 6);
    expect(breaks.min).toBeCloseTo(1.97, 6);
    expect(breaks.max).toBeCloseTo(3.1, 6);
    expect(breaks.series).toHaveLength(9);
    expect(forms.max - forms.min).toBeGreaterThan(breaks.max - breaks.min);
  });

  it('is measured against the covalent-radius rule the rest of the app uses', () => {
    expect(bondedWithin('C', 'Br')).toBeCloseTo(1.15 * 1.96, 10);
    expect(bondedWithin('C', 'H')).toBeCloseTo(1.15 * 1.07, 10);
    // a dummy atom is not bonded to anything
    expect(bondedWithin('X', 'C')).toBeLessThan(0);
    const withDummy = [
      build([['C', 0, 0, 0], ['X', 0, 0, 3]]),
      build([['C', 0, 0, 0], ['X', 0, 0, 1.1]]),
    ];
    expect(pathChanges(withDummy)).toEqual([]);
  });

  it('catches a contact that forms and breaks again, which the two ends alone cannot see', () => {
    const at = (d: number) => build([['C', 0, 0, 0], ['H', 0, 0, -1.09], ['H', 0, 0, d]]);
    const path = [at(3), at(1), at(3)];
    const changes = pathChanges(path);
    const got = changes.find((c) => c.i === 0 && c.j === 2);
    expect(got).toBeDefined();
    expect(got).toMatchObject({ kind: 'changes', transient: true, bondedBefore: false, bondedAfter: false });
    expect(got!.min).toBeCloseTo(1, 6);
    expect(got!.max).toBeCloseTo(3, 6);
    // the ends of this path are the same structure, so comparing them says nothing happened
    expect(pathChanges([path[0], path[2]])).toEqual([]);
  });

  it('says nothing about a path that only moves, and nothing about one frame', () => {
    const frames = [0, 1, 2].map((k) => build([['C', k, 0, 0], ['H', k, 0, 1.09], ['H', k, 0, -1.09]]));
    expect(pathChanges(frames)).toEqual([]);
    expect(pathChanges([frames[0]])).toEqual([]);
    expect(pathChanges([])).toEqual([]);
  });

  it('refuses frames that do not hold the same atoms', () => {
    expect(pathChanges([build([['C', 0, 0, 0], ['H', 0, 0, 1.09]]), build([['C', 0, 0, 0]])])).toEqual([]);
  });

  it('finds the bonds that only moved when asked with a smaller threshold, which is every ordinary optimization', () => {
    // a C-O shortening by 0.12 A as an optimization pulls it in: nothing breaks, and 0.4 A finds nothing
    const at = (d: number) => build([['C', 0, 0, 0], ['O', 0, 0, d], ['H', 0, 1.09, 0]]);
    const path = [at(1.49), at(1.43), at(1.37)];
    expect(pathChanges(path)).toEqual([]);
    const soft = pathChanges(path, { minChange: 0.05 });
    expect(soft).toHaveLength(1);
    expect(soft[0]).toMatchObject({ i: 0, j: 1, kind: 'changes', transient: false });
    expect(soft[0].max - soft[0].min).toBeCloseTo(0.12, 6);
  });

  it('keeps only the biggest changes when asked for a few', () => {
    const changes = pathChanges(sn2Path(9), { limit: 1 });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ i: 0, j: 5, kind: 'forms' });
  });
});
