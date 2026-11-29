import { describe, expect, it } from 'vitest';
import { HARTREE_TO_KCAL } from '@clausto/io';
import { boltzmann, conformerPopulations } from './boltzmann';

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
});
