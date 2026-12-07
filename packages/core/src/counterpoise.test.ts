import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms, type Molecule } from './molecule';
import { clearFragments, counterpoiseCost, counterpoiseCount, fragmentTable, setFragments, suggestFragments, withCounterpoise } from './counterpoise';
import { precheck } from './precheck';

/** A water dimer: two molecules, far enough apart not to be bonded to each other. */
const dimer = (): Molecule =>
  moleculeFromAtoms([
    { element: 'O', position: [0, 0, 0] },
    { element: 'H', position: [0.96, 0, 0] },
    { element: 'H', position: [-0.24, 0.93, 0] },
    { element: 'O', position: [2.8, 0, 0] },
    { element: 'H', position: [3.76, 0, 0] },
    { element: 'H', position: [2.56, 0.93, 0] },
  ]);

const water = (): Molecule =>
  moleculeFromAtoms([
    { element: 'O', position: [0, 0, 0] },
    { element: 'H', position: [0.96, 0, 0] },
    { element: 'H', position: [-0.24, 0.93, 0] },
  ]);

const ids = (mol: Molecule) => precheck(mol).map((c) => c.id);

describe('working out the fragments from the structure', () => {
  it('makes each separate molecule a fragment', () => {
    expect(suggestFragments(dimer())).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it('says there is nothing to split when the structure is one piece', () => {
    // counterpoise on one molecule measures its interaction with nothing
    expect(suggestFragments(water())).toBeNull();
  });

  it('sets them on the atoms and asks the route for the job in one go', () => {
    const mol = setFragments(dimer(), [1, 1, 1, 2, 2, 2]);
    expect(mol.atoms.map((a) => a.fragment)).toEqual([1, 1, 1, 2, 2, 2]);
    expect(mol.job.route).toMatch(/counterpoise=2$/);
    expect(mol.job.fragments).toEqual([
      { charge: 0, multiplicity: 1 },
      { charge: 0, multiplicity: 1 },
    ]);
  });

  it('numbers the fragments from 1 however they were given', () => {
    const mol = setFragments(dimer(), [5, 5, 5, 9, 9, 9]);
    expect(mol.atoms.map((a) => a.fragment)).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it('takes the charges it is given, in fragment order', () => {
    const mol = setFragments(dimer(), [1, 1, 1, 2, 2, 2], [{ charge: -1, multiplicity: 1 }, { charge: 1, multiplicity: 2 }]);
    expect(mol.job.fragments).toEqual([
      { charge: -1, multiplicity: 1 },
      { charge: 1, multiplicity: 2 },
    ]);
  });

  it('lists each fragment with its formula, which is how you check you split it where you meant to', () => {
    const table = fragmentTable(setFragments(dimer(), [1, 1, 1, 2, 2, 2]));
    expect(table).toHaveLength(2);
    expect(table[0]).toMatchObject({ n: 1, formula: 'H2O', atoms: [0, 1, 2], charge: 0, multiplicity: 1 });
    expect(table[1].atoms).toEqual([3, 4, 5]);
  });

  it('takes it all off again', () => {
    const clean = clearFragments(setFragments(dimer(), [1, 1, 1, 2, 2, 2]));
    expect(clean.atoms.every((a) => a.fragment === undefined)).toBe(true);
    expect(clean.job.fragments).toBeUndefined();
    expect(clean.job.route).not.toMatch(/counterpoise/i);
  });
});

describe('counterpoise in the route line', () => {
  it('reads the number of fragments it asks for', () => {
    expect(counterpoiseCount('#p B3LYP/6-31G(d) counterpoise=2')).toBe(2);
    expect(counterpoiseCount('#p counterpoise=(3)')).toBe(3);
    expect(counterpoiseCount('#p Counterpoise = 2 opt')).toBe(2);
    expect(counterpoiseCount('#p B3LYP/6-31G(d) opt freq')).toBeNull();
  });

  it('sets it without leaving the old one behind', () => {
    expect(withCounterpoise('#p B3LYP/6-31G(d) counterpoise=2', 3)).toBe('#p B3LYP/6-31G(d) counterpoise=3');
    expect(withCounterpoise('#p B3LYP/6-31G(d)', 2)).toBe('#p B3LYP/6-31G(d) counterpoise=2');
    expect(withCounterpoise('#p B3LYP/6-31G(d) counterpoise=2 opt', null)).toBe('#p B3LYP/6-31G(d) opt');
  });
});

describe('what the job costs', () => {
  it('counts the energies Gaussian works out: the complex, and each fragment twice', () => {
    // each part once in its own basis and once in the complex's: that second one is the correction
    expect(counterpoiseCost(2)).toEqual({ energies: 5, roughlyTimes: 3 });
    expect(counterpoiseCost(3)).toEqual({ energies: 7, roughlyTimes: 4 });
  });
});

describe('the pre-run checks that keep a counterpoise job honest', () => {
  it('stops a route that asks for counterpoise with no fragments assigned', () => {
    const mol = dimer();
    const asked = { ...mol, job: { ...mol.job, route: '#p B3LYP/6-31G(d) counterpoise=2' } };
    expect(ids(asked)).toContain('counterpoise-nofragments');
  });

  it('stops when the route and the atoms disagree about how many fragments there are', () => {
    const mol = setFragments(dimer(), [1, 1, 1, 2, 2, 2]);
    const wrong = { ...mol, job: { ...mol.job, route: '#p B3LYP/6-31G(d) counterpoise=3' } };
    expect(ids(wrong)).toContain('counterpoise-count');
  });

  it('stops when an atom was left out of every fragment', () => {
    const mol = setFragments(dimer(), [1, 1, 1, 2, 2, 0]);
    // two fragments and one atom in neither: the fragments are no longer the complex
    expect(ids({ ...mol, job: { ...mol.job, route: '#p B3LYP/6-31G(d) counterpoise=2' } })).toContain('counterpoise-left-out');
  });

  it('stops when the fragment charges do not add up to the complex', () => {
    const mol = setFragments(dimer(), [1, 1, 1, 2, 2, 2], [{ charge: -1, multiplicity: 1 }, { charge: 0, multiplicity: 1 }]);
    const checks = precheck(mol);
    const charge = checks.find((c) => c.id === 'counterpoise-charges')!;
    expect(charge.severity).toBe('stop');
    expect(charge.say).toMatch(/add up to -1, but the complex is 0/);
    // and says nothing once they do
    expect(ids(setFragments(dimer(), [1, 1, 1, 2, 2, 2], [{ charge: -1, multiplicity: 1 }, { charge: 1, multiplicity: 1 }]))).not.toContain('counterpoise-charges');
  });

  it('points out fragments that are not going to be used, with the route that would use them', () => {
    const mol = setFragments(dimer(), [1, 1, 1, 2, 2, 2]);
    const unused = { ...mol, job: { ...mol.job, route: '#p B3LYP/6-31G(d)' } };
    const check = precheck(unused).find((c) => c.id === 'counterpoise-notasked')!;
    expect(check.severity).toBe('warn');
    expect(check.route).toMatch(/counterpoise=2$/);
  });

  it('warns when the thing being pulled apart is all one bonded piece', () => {
    const mol = water();
    const cut = setFragments({ ...mol, job: { ...mol.job } }, [1, 1, 2]);
    expect(ids(cut)).toContain('counterpoise-bonded');
    // a real dimer says nothing of the kind
    expect(ids(setFragments(dimer(), [1, 1, 1, 2, 2, 2]))).not.toContain('counterpoise-bonded');
  });

  it('says nothing about counterpoise for an ordinary job', () => {
    expect(ids(dimer()).filter((i) => i.startsWith('counterpoise'))).toEqual([]);
  });
});
