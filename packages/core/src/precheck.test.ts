import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms, type Molecule } from './molecule';
import { precheck, precheckSummary } from './precheck';
import type { Vec3 } from './vec';

const build = (spec: [string, number, number, number][], job: Partial<Molecule['job']> = {}): Molecule => {
  const mol = moleculeFromAtoms(spec.map(([element, x, y, z]) => ({ element, position: [x, y, z] as Vec3 })));
  return { ...mol, job: { ...mol.job, ...job } };
};

const water = (job: Partial<Molecule['job']> = {}) =>
  build(
    [
      ['O', 0, 0, 0],
      ['H', 0.96, 0, 0],
      ['H', -0.24, 0.93, 0],
    ],
    job,
  );

const ids = (mol: Molecule) => precheck(mol).map((c) => c.id);
const found = (mol: Molecule, id: string) => precheck(mol).find((c) => c.id === id);

describe('looking over the input before it is run', () => {
  it('says nothing about an ordinary job that is fine', () => {
    expect(ids(water({ route: '#p B3LYP/6-31G(d) opt freq' }))).toEqual([]);
    expect(precheckSummary([])).toBe('Nothing to flag in this input.');
  });

  it('catches the same atom twice, which is what a bad paste leaves behind', () => {
    const doubled = build([
      ['O', 0, 0, 0],
      ['H', 0.96, 0, 0],
      ['H', 0.96, 0, 0.05],
    ]);
    const c = found(doubled, 'overlap')!;
    expect(c.severity).toBe('stop');
    expect(c.say).toMatch(/1 pair of atoms is almost on top of each other/);
    expect(c.atoms).toEqual([1, 2]);
    expect(c.fix).toMatch(/small interatomic distances/);
  });

  it('refuses to let a structure with no hydrogens at all go to the queue', () => {
    const fromPdb = build([
      ['C', 0, 0, 0],
      ['O', 1.23, 0, 0],
      ['N', -1.35, 0.6, 0],
    ]);
    expect(found(fromPdb, 'no-hydrogens')?.severity).toBe('stop');
    // a metal complex or an ion with no hydrogens is not the same mistake
    expect(ids(build([['Na', 0, 0, 0]], { charge: 1 }))).not.toContain('no-hydrogens');
  });

  it('spots bonds drawn at lengths no molecule has', () => {
    // a bond this long is never *perceived* from the distance: it comes from a file that carried its own
    // connectivity (a .mol, or a Gaussian connectivity block) and whose coordinates do not match it
    const base = build([
      ['C', 0, 0, 0],
      ['C', 2.4, 0, 0],
    ]);
    const stretched: Molecule = { ...base, bonds: [{ a: 0, b: 1, order: 1 }] };
    const c = found(stretched, 'bond-length');
    expect(c?.severity).toBe('warn');
    expect(c?.fix).toMatch(/broom/);
    expect(c?.atoms).toEqual([0, 1]);
    // and the squashed half, which perception does let through
    const squashed = build([
      ['C', 0, 0, 0],
      ['C', 1.0, 0, 0],
    ]);
    expect(found(squashed, 'bond-length')?.atoms).toEqual([0, 1]);
  });

  it('counts the separate molecules, and says when one has been left behind far away', () => {
    const complex = build([
      ['O', 0, 0, 0],
      ['H', 0.96, 0, 0],
      ['H', -0.24, 0.93, 0],
      ['Na', 4.2, 0, 0],
    ]);
    const near = found(complex, 'fragments')!;
    expect(near.severity).toBe('note');
    expect(near.say).toMatch(/2 separate molecules: H2O \+ Na/);
    const stray = build([
      ['O', 0, 0, 0],
      ['H', 0.96, 0, 0],
      ['H', -0.24, 0.93, 0],
      ['Na', 40, 0, 0],
    ]);
    const far = found(stray, 'fragments')!;
    expect(far.severity).toBe('warn');
    expect(far.say).toMatch(/Na is more than 10 Å from the main one/);
    expect(far.atoms).toEqual([3]);
  });

  it('passes the electron-count check through, because Gaussian refuses it outright', () => {
    const c = found(water({ multiplicity: 2 }), 'spin')!;
    expect(c.severity).toBe('stop');
    expect(c.say).toMatch(/10 electrons cannot be a doublet/);
  });

  it('knows a Pople basis set stops at krypton', () => {
    const iodide = build([['I', 0, 0, 0]], { charge: -1, route: '#p B3LYP/6-31+G(d) opt' });
    const c = found(iodide, 'basis-range')!;
    expect(c.severity).toBe('stop');
    expect(c.say).toMatch(/6-31\+G\(d\) has no parameters for I/);
    expect(c.fix).toMatch(/atomic number out of range/);
    expect(c.atoms).toEqual([0]);
    // the same atom with a basis set that covers the whole table is fine
    expect(ids(build([['I', 0, 0, 0]], { charge: -1, route: '#p B3LYP/def2TZVPD opt' }))).not.toContain('basis-range');
  });

  it('asks for diffuse functions on an anion, and offers the route that adds them', () => {
    const c = found(water({ charge: -1, multiplicity: 2, route: '#p B3LYP/6-31G(d) opt' }), 'anion-diffuse')!;
    expect(c.severity).toBe('warn');
    expect(c.route).toBe('#p B3LYP/6-31+G(d) opt');
    expect(c.fix).toMatch(/too high/);
    // already diffuse, nothing to say
    expect(ids(water({ charge: -1, multiplicity: 2, route: '#p B3LYP/6-31+G(d) opt' }))).not.toContain('anion-diffuse');
    expect(ids(water({ charge: -1, multiplicity: 2, route: '#p MP2/aug-cc-pVDZ' }))).not.toContain('anion-diffuse');
  });

  it('mentions an ion left in vacuum, but only as something to know', () => {
    const c = found(water({ charge: 1, multiplicity: 2, route: '#p B3LYP/6-31+G(d) opt' }), 'ion-gas')!;
    expect(c.severity).toBe('note');
    expect(c.fix).toMatch(/SCRF=\(SMD,Solvent=Water\)/);
    expect(ids(water({ charge: 1, multiplicity: 2, route: '#p B3LYP/6-31+G(d) opt SCRF=(SMD,Solvent=Water)' }))).not.toContain('ion-gas');
  });

  it('catches scan lines that Gaussian would read right past', () => {
    const c = found(water({ route: '#p B3LYP/6-31G(d) opt', trailing: 'B 1 2 S 10 0.1\n' }), 'modredundant-missing')!;
    expect(c.severity).toBe('stop');
    expect(c.say).toMatch(/1 scan or constraint line is at the end of the file/);
    expect(c.route).toBe('#p B3LYP/6-31G(d) opt=modredundant');
    expect(c.atoms).toEqual([0, 1]);
  });

  it('catches the other way round too: asked for a scan, gave no lines', () => {
    expect(found(water({ route: '#p B3LYP/6-31G(d) opt=modredundant' }), 'modredundant-empty')?.severity).toBe('stop');
    // and a line naming an atom that is not there any more
    const gone = found(water({ route: '#p B3LYP/6-31G(d) opt=modredundant', trailing: 'B 1 7 S 10 0.1\n' }), 'modredundant-range')!;
    expect(gone.say).toMatch(/names atom 7, and this structure has only 3/);
  });

  it('tells a transition-state search to work out its force constants first', () => {
    const c = found(water({ route: '#p B3LYP/6-31G(d) opt=ts freq' }), 'ts-nofc')!;
    expect(c.severity).toBe('warn');
    expect(c.route).toBe('#p B3LYP/6-31G(d) opt=(ts,calcfc,noeigentest) freq');
    expect(ids(water({ route: '#p B3LYP/6-31G(d) opt=(ts,calcfc,noeigentest) freq' }))).not.toContain('ts-nofc');
  });

  it('points out frozen atoms in a job where nothing moves', () => {
    const mol = water({ route: '#p B3LYP/6-31G(d) SP' });
    const frozen: Molecule = { ...mol, atoms: mol.atoms.map((a, i) => (i === 0 ? { ...a, frozen: true } : a)) };
    const c = found(frozen, 'frozen-no-opt')!;
    expect(c.severity).toBe('warn');
    expect(c.atoms).toEqual([0]);
    // in an optimization it is exactly what freezing is for
    expect(ids({ ...frozen, job: { ...frozen.job, route: '#p B3LYP/6-31G(d) opt' } })).not.toContain('frozen-no-opt');
  });

  it('catches an ONIOM route with no layers assigned', () => {
    expect(found(water({ route: '#p oniom(B3LYP/6-31G(d):PM6) opt' }), 'oniom-nolayers')?.severity).toBe('stop');
  });

  it('puts what will stop the job first, and counts the rest', () => {
    const bad = water({ charge: -1, multiplicity: 1, route: '#p B3LYP/6-31G(d) opt', trailing: 'B 1 2 S 10 0.1\n' });
    const checks = precheck(bad);
    expect(checks[0].severity).toBe('stop');
    expect(checks.map((c) => c.severity)).toEqual([...checks.map((c) => c.severity)].sort((a, b) => ({ stop: 0, warn: 1, note: 2 })[a] - ({ stop: 0, warn: 1, note: 2 })[b]));
    expect(precheckSummary(checks)).toMatch(/that will stop the job/);
  });
});
