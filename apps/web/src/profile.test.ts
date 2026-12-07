import { describe, expect, it } from 'vitest';
import { PAPER, countsFromFormula, kindsAvailable, profileSvg, profileTable, profileWarnings, relativeEnergies, stepEnergy, type ProfileSource, type ProfileStep } from './profile';

const src = (key: string, E: number, extra: Partial<ProfileSource> = {}): ProfileSource => ({ key, name: `${key}.log`, energies: { E, ZPE: E + 0.1, G: E + 0.05 }, atoms: { C: 1, H: 4 }, ts: false, method: 'RB3LYP', ...extra });

describe('reaction energy profile', () => {
  const sources = [
    src('cat', -100, { atoms: { C: 2 } }),
    src('sub', -50, { atoms: { C: 1, H: 4 } }),
    src('ts', -149.97, { atoms: { C: 3, H: 4 }, ts: true }),
    src('prod', -150.02, { atoms: { C: 3, H: 4 } }),
  ];
  const steps: ProfileStep[] = [
    { label: 'Reactants', parts: ['cat', 'sub'] },
    { label: 'TS', parts: ['ts'] },
    { label: 'Product', parts: ['prod'] },
  ];

  it('adds up the outputs of a state and gives energies relative to the first state', () => {
    expect(stepEnergy(steps[0], sources, 'E')).toBe(-150);
    const rel = relativeEnergies(steps, sources, 'E', 'kcal/mol');
    expect(rel[0]).toBe(0);
    expect(rel[1]).toBeCloseTo(0.03 * 627.5094740631, 6);
    expect(rel[2]).toBeCloseTo(-0.02 * 627.5094740631, 6);
    expect(relativeEnergies(steps, sources, 'E', 'kJ/mol')[1]).toBeCloseTo(0.03 * 2625.4996394799, 6);
  });

  it('offers only the energies every state has', () => {
    expect(kindsAvailable(steps, sources)).toEqual(['G', 'ZPE', 'E']);
    const noThermo = [...sources.slice(0, 3), { ...sources[3], energies: { E: -150.02 } }];
    expect(kindsAvailable(steps, noThermo)).toEqual(['E']);
    expect(kindsAvailable([], sources)).toEqual([]);
  });

  it('warns when states have different atoms or the energies mix methods', () => {
    expect(profileWarnings(steps, sources)).toEqual([]);
    const unbalanced = [{ label: 'Substrate', parts: ['sub'] }, ...steps.slice(1)];
    expect(profileWarnings(unbalanced, sources)[0]).toMatch(/different atoms \(CH4, C3H4\)/);
    const mixed = sources.map((s) => (s.key === 'prod' ? { ...s, method: 'MP2' } : s));
    expect(profileWarnings(steps, mixed)).toEqual(['The energies come from different methods (B3LYP, MP2), so the differences mix methods.']);
  });

  it('reads element counts from a formula', () => {
    expect(countsFromFormula('C14H18N2O3')).toEqual({ C: 14, H: 18, N: 2, O: 3 });
    expect(countsFromFormula('ClCH3')).toEqual({ Cl: 1, C: 1, H: 3 });
  });

  it('draws a level per state with its value, marking transition states', () => {
    const { svg, width } = profileSvg(steps, sources, 'E', 'kcal/mol', PAPER);
    expect(width).toBeGreaterThanOrEqual(420);
    expect(svg.match(/class="profile-step"/g)).toHaveLength(3);
    expect(svg).toContain('>18.8<');
    expect(svg).toContain('>-12.6<');
    expect(svg).toContain('TS ‡');
    expect(svg).toContain('ΔE (kcal/mol)');
    expect(svg).toContain(`stroke="${PAPER.ts}"`);
  });

  it('copies as a table', () => {
    const t = profileTable(steps, sources, 'E', 'kcal/mol').split('\n');
    expect(t[0]).toBe('State\tFiles\tE (Hartree)\tΔE (kcal/mol)');
    expect(t[1]).toBe('Reactants\tcat.log + sub.log\t-150\t0.00');
    expect(t[2]).toBe('TS (TS)\tts.log\t-149.97\t18.83');
  });
});
