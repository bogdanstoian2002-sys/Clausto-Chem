import { describe, expect, it } from 'vitest';
import { HARTREE_TO_KCAL } from '@clausto/io';
import { boltzmann, conformerPopulations, findDuplicates, type PopulationInput } from './boltzmann';
import { rotateAbout, type Vec3 } from '@clausto/core';

const kcal = (x: number) => x / HARTREE_TO_KCAL;

describe('Boltzmann populations', () => {
  it('weighs states by exp(-ΔE/kT)', () => {
    // 1 kcal/mol at room temperature: about 84 : 16
    const [a, b] = boltzmann([-100, -100 + kcal(1)]) as number[];
    expect(a).toBeCloseTo(0.844, 3);
    expect(a + b).toBeCloseTo(1, 12);
    expect(boltzmann([-5, -5])).toEqual([0.5, 0.5]);
    expect(boltzmann([undefined, -1, undefined])).toEqual([undefined, 1, undefined]);
    expect(boltzmann([])).toEqual([]);
    // hotter means flatter
    expect(boltzmann([0, kcal(1)], 1000)[0]!).toBeLessThan(a);
  });

  it('groups conformers by formula, keeps transition states apart and prefers G', () => {
    const p = conformerPopulations([
      { formula: 'C4H10', energy: -158.0, gibbs: -157.9, ok: true },
      { formula: 'C4H10', energy: -158.0 + kcal(0.5), gibbs: -157.9 + kcal(1), ok: true },
      { formula: 'H2O', energy: -76.4, ok: true },
      { formula: 'C4H10', energy: -157.9, ts: true, ok: true },
      { formula: 'C4H10', energy: -159, ok: false },
      { formula: 'CH4', energy: -40.5, ok: true },
      { formula: 'CH4', energy: -40.5 + kcal(2), gibbs: -40.4, ok: true },
      { formula: 'CH4', method: 'MP2', energy: -40.3, ok: true },
    ]);
    expect(p[0].from).toBe('G');
    expect(p[0].fraction).toBeCloseTo(0.844, 3);
    expect(p[0].group).toBe(2);
    expect(p[2]).toEqual({ group: 1 });
    expect(p[3]).toEqual({ group: 1 });
    expect(p[4]).toEqual({ group: 0 });
    // one CH4 lacks G, so the pair is weighed by E
    expect(p[5].from).toBe('E');
    expect(p[5].fraction! + p[6].fraction!).toBeCloseTo(1, 12);
    expect(p[6].fraction).toBeCloseTo(0.033, 3);
    // another method is not a conformer of these
    expect(p[7]).toEqual({ group: 1 });
  });

  it('finds the same conformer computed twice and leaves it out', () => {
    // butane-like zigzag; a turned copy is the same conformer, a twisted one is not
    const anti: Vec3[] = [[0, 0, 0], [1.53, 0, 0], [2.04, 1.44, 0], [3.57, 1.44, 0], [-0.4, -1, 0], [4, 2.4, 0.2]];
    const elements = ['C', 'C', 'C', 'C', 'H', 'H'];
    const turned = anti.map((p) => rotateAbout(p, [1, 1, 1], [0.3, 0.1, 1], 2.2));
    const gauche: Vec3[] = anti.map((p, i): Vec3 => (i === 3 ? [2.55, 2.0, 1.3] : p));
    // the hydrogens may differ (a methyl turned): only heavy atoms count
    const otherH = turned.map((p, i): Vec3 => (i === 5 ? [p[0] + 0.8, p[1], p[2]] : p));
    const items: PopulationInput[] = [
      { formula: 'C4H2', energy: -1, ok: true, geometry: { elements, positions: anti } },
      { formula: 'C4H2', energy: -1 + kcal(0.02), ok: true, geometry: { elements, positions: otherH } },
      { formula: 'C4H2', energy: -1 + kcal(0.5), ok: true, geometry: { elements, positions: gauche } },
      // same shape but 0.3 kcal/mol higher: a different minimum (e.g. an OH turned), not a duplicate
      { formula: 'C4H2', energy: -1 + kcal(0.3), ok: true, geometry: { elements, positions: turned } },
    ];
    const d = findDuplicates(items);
    expect(d[0]).toBeUndefined();
    expect(d[1]?.of).toBe(0);
    expect(d[1]!.rmsd).toBeLessThan(1e-6);
    expect(d[1]!.dE).toBeCloseTo(0.02, 6);
    expect(d[2]).toBeUndefined();
    expect(d[3]).toBeUndefined();
    const p = conformerPopulations(items);
    expect(p[1].duplicate?.of).toBe(0);
    expect(p[1].fraction).toBeUndefined();
    expect(p[0].group).toBe(3);
    expect(p[0].fraction! + p[2].fraction! + p[3].fraction!).toBeCloseTo(1, 12);
  });
});
