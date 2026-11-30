import { describe, expect, it } from 'vitest';
import { parseXyz } from '@clausto/io';
import type { Molecule } from '@clausto/core';
import { type Zone, broomPlan, partsOf, regionAtoms, zoneAtoms, zoneMode } from './bio';

/** A water, then a methane 5 Å away: one methane hydrogen reaches into 3 Å of one water hydrogen, nothing else does. */
const WATER = 'O 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0';
const methane = (x: number) =>
  [`C ${x} 0 0`, `H ${x - 1.09} 0 0`, `H ${x + 0.363} 1.028 0`, `H ${x + 0.363} -0.514 0.89`, `H ${x + 0.363} -0.514 -0.89`].join('\n');
const xyz = (body: string) => parseXyz(`${body.split('\n').length}\ntest\n${body}\n`);
const waterAndMethane = () => xyz(`${WATER}\n${methane(5)}`);
const zone = (patch: Partial<Zone> = {}): Zone => ({ tab: 0, center: [], radius: 6, on: false, keepCartoon: true, flexible: false, search: false, point: null, grain: 'auto', ...patch });
const methaneAtoms = (mol: Molecule) => mol.atoms.flatMap((a, i) => (i >= 3 ? [i] : []));

describe('a region of an ordinary structure', () => {
  it('names the molecules by formula, largest first, and leaves the waters to their own switch', () => {
    expect(partsOf(waterAndMethane()).map((p) => p.label)).toEqual(['CH4']);
    const two = xyz(`${WATER}\n${methane(5)}\n${methane(14)}`);
    expect(partsOf(two).map((p) => p.label)).toEqual(['CH4 (1)', 'CH4 (2)']);
    expect(partsOf(two)[0].atoms).toHaveLength(5);
    // a protein's parts are its ligands, not every component: partsOf is only for the Region panel
    expect(partsOf(xyz(WATER))).toEqual([]);
  });

  it('grows the region to whole molecules, or cuts it at the radius', () => {
    const mol = waterAndMethane();
    const center = methaneAtoms(mol);
    expect(zoneMode(mol, 'auto')).toBe('molecule');
    expect(zoneMode(mol, 'atom')).toBe('atom');
    // the whole water comes along...
    expect(regionAtoms(mol, center, 3, 'auto')).toHaveLength(8);
    // ...or only the one hydrogen that is really within 3 Å of the methane
    const cut = regionAtoms(mol, center, 3, 'atom');
    expect(cut).toHaveLength(6);
    expect(cut.filter((i) => i < 3)).toEqual([1]);
    // and a radius that reaches nothing leaves the centre alone
    expect(regionAtoms(mol, center, 1, 'auto')).toEqual(center);
  });

  it('redraws the shown region when the grain changes (the cache must not hold the old one)', () => {
    const mol = waterAndMethane();
    const center = methaneAtoms(mol);
    const whole = zoneAtoms(mol, zone({ center, radius: 3, on: true }), 0);
    const atomsOnly = zoneAtoms(mol, zone({ center, radius: 3, on: true, grain: 'atom' }), 0);
    expect(whole?.size).toBe(8);
    expect(atomsOnly?.size).toBe(6);
    expect(zoneAtoms(mol, zone({ center, radius: 3 }), 0)).toBeNull(); // off
    expect(zoneAtoms(mol, zone({ center, radius: 3, on: true, tab: 1 }), 0)).toBeNull(); // another tab
  });
});

describe('the broom on a structure that is not a protein', () => {
  const small = waterAndMethane();
  const big = xyz(
    Array.from({ length: 350 }, (_, i) => `Ne ${(i % 7) * 4} ${(Math.floor(i / 7) % 7) * 4} ${Math.floor(i / 49) * 4}`).join('\n'),
  );

  it('cleans the whole thing when it is small enough', () => {
    expect(broomPlan(small, [], zone(), 0)).toEqual({ kind: 'whole' });
    expect(broomPlan(small, [3, 4, 5, 6, 7], zone(), 0)).toEqual({ kind: 'whole' });
  });

  it('fits the selection into the rest when cleaning every atom would be hopeless', () => {
    expect(big.atoms).toHaveLength(350);
    const plan = broomPlan(big, [0, 1, 2], zone(), 0);
    expect(plan).toEqual({ kind: 'pocket', moving: [0, 1, 2], flexibleSideChains: false, search: undefined });
    // nothing selected, or everything: there is nothing to hold still, so it is the ordinary clean-up
    expect(broomPlan(big, [], zone(), 0)).toEqual({ kind: 'whole' });
    expect(broomPlan(big, big.atoms.map((_, i) => i), zone(), 0)).toEqual({ kind: 'whole' });
    // hidden atoms are not moved
    const half: Molecule = { ...big, atoms: big.atoms.map((a, i) => (i === 1 ? { ...a, hidden: true } : a)) };
    expect(broomPlan(half, [0, 1, 2], zone(), 0)).toMatchObject({ kind: 'pocket', moving: [0, 2] });
  });
});
