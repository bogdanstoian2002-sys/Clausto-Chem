import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms, type Molecule, type Vec3 } from '@clausto/core';
import { writeOrcaInput } from './orca-input';

const water = (job: Partial<Molecule['job']> = {}): Molecule => {
  const mol = moleculeFromAtoms([
    { element: 'O', position: [0, 0, 0] as Vec3 },
    { element: 'H', position: [0.96, 0, 0] as Vec3 },
    { element: 'H', position: [-0.24, 0.93, 0] as Vec3 },
  ]);
  return { ...mol, job: { ...mol.job, ...job } };
};

/** The `! …` keyword line, which is where almost all of an ORCA job is said. */
const keywordLine = (text: string) => text.split('\n').find((l) => l.startsWith('! ')) ?? '';

describe('writing the same job for ORCA', () => {
  it('turns a Gaussian opt freq into ORCA keywords, cores and a coordinate block', () => {
    const { text } = writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) opt freq', title: 'Water', link0: ['%nprocshared=4', '%mem=4GB'] }));
    expect(keywordLine(text)).toBe('! B3LYP 6-31G(d) Opt Freq');
    expect(text).toMatch(/^# Water$/m);
    expect(text).toMatch(/^%pal nprocs 4 end$/m);
    // ORCA's maxcore is per core: 4 GB over 4 cores, a quarter held back
    expect(text).toMatch(/^%maxcore 768$/m);
    expect(text).toMatch(/\* xyz 0 1\n {2}O {9}0\.00000000 {6}0\.00000000 {6}0\.00000000\n {2}H {9}0\.96000000/);
    expect(text.trimEnd().endsWith('*')).toBe(true);
  });

  it('says that %maxcore is per core, because that is the mistake that kills the job', () => {
    const { notes } = writeOrcaInput(water({ link0: ['%nprocshared=8', '%mem=16GB'] }));
    expect(notes.join(' ')).toMatch(/memory per core.*16384 MB over 8 cores is 1536 MB each/);
  });

  it('hyphenates the Ahlrichs basis sets and carries the dispersion correction over', () => {
    expect(keywordLine(writeOrcaInput(water({ route: '#p B3LYP/def2SVP EmpiricalDispersion=GD3BJ opt' })).text)).toBe('! B3LYP def2-SVP D3BJ Opt');
    expect(keywordLine(writeOrcaInput(water({ route: '#p B3LYP/def2TZVPP EmpiricalDispersion=GD3 opt' })).text)).toBe('! B3LYP def2-TZVPP D3ZERO Opt');
    expect(keywordLine(writeOrcaInput(water({ route: '#p MP2/aug-cc-pVDZ' })).text)).toBe('! MP2 aug-cc-pVDZ');
    expect(keywordLine(writeOrcaInput(water({ route: '#p CAM-B3LYP/6-311+G(2d,p) SP' })).text)).toBe('! CAM-B3LYP 6-311+G(2d,p)');
  });

  it('asks for a Hessian first when it is a transition-state search', () => {
    const { text } = writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) opt=(ts,calcfc,noeigentest) freq' }));
    expect(keywordLine(text)).toBe('! B3LYP 6-31G(d) OptTS Freq');
    expect(text).toMatch(/%geom\n {2}Calc_Hess true\nend/);
  });

  it('writes the solvent as CPCM, with the SMD block when the route asked for SMD', () => {
    const smd = writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) opt SCRF=(SMD,Solvent=DiMethylSulfoxide)' }));
    expect(keywordLine(smd.text)).toMatch(/CPCM\(dmso\)/);
    expect(smd.text).toMatch(/%cpcm\n {2}smd true\n {2}SMDsolvent "dmso"\nend/);
    // plain PCM needs no block of its own
    const pcm = writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) SCRF=(PCM,Solvent=Water)' }));
    expect(keywordLine(pcm.text)).toMatch(/CPCM\(water\)/);
    expect(pcm.text).not.toMatch(/%cpcm/);
    // a solvent ORCA does not know is said, not silently dropped
    expect(writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) SCRF=(SMD,Solvent=Formamide)' })).notes.join(' ')).toMatch(/no solvent called "Formamide"/);
  });

  it('turns a TD-DFT job into a %tddft block with the same number of states', () => {
    const { text } = writeOrcaInput(water({ route: '#p TD=(NStates=6,Triplets) CAM-B3LYP/6-31+G(d,p)' }));
    expect(text).toMatch(/%tddft\n {2}NRoots 6\n {2}Triplets true\nend/);
  });

  it('shifts frozen atoms down by one, because ORCA counts from 0 and Gaussian from 1', () => {
    const mol = water();
    const frozen: Molecule = { ...mol, atoms: mol.atoms.map((a, i) => (i === 0 || i === 2 ? { ...a, frozen: true } : a)) };
    const { text, notes } = writeOrcaInput(frozen);
    expect(text).toMatch(/%geom\n {2}Constraints\n {4}\{C 0 C\}\n {4}\{C 2 C\}\n {2}end\nend/);
    expect(notes.join(' ')).toMatch(/numbers atoms from 0 and Gaussian from 1/);
  });

  it('turns a Gaussian scan (from here, by this much, this many times) into ORCA’s first, last and how many', () => {
    // O-H is 0.96 Å; ten steps of 0.1 Å reach 1.96 Å, in eleven points counting the start
    const { text, notes } = writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) opt=modredundant', trailing: 'B 1 2 S 10 0.1\n' }));
    expect(text).toMatch(/%geom\n {2}Scan\n {4}B 0 1 = 0\.9600, 1\.9600, 11\n {2}end\nend/);
    expect(notes.join(' ')).toMatch(/Gaussian scans from where the structure is/);
    // a scanned bond on the wrong pair of atoms is as quiet a mistake as a frozen atom on the wrong one
    expect(notes.join(' ')).toMatch(/every scanned coordinate above has been shifted down by one/);
  });

  it('keeps a frozen internal coordinate as a constraint, with its atoms shifted too', () => {
    const { text } = writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) opt=modredundant', trailing: 'A 2 1 3 F\n' }));
    expect(text).toMatch(/\{A 1 0 2 C\}/);
  });

  it('says what it cannot do rather than writing something that looks right', () => {
    expect(writeOrcaInput(water({ route: '#p PM6 opt' })).notes.join(' ')).toMatch(/ORCA has no PM6 or PM7/);
    expect(keywordLine(writeOrcaInput(water({ route: '#p PM6 opt' })).text)).toBe('! XTB2 Opt');
    expect(writeOrcaInput(water({ route: '#p wB97XD/def2TZVP opt' })).notes.join(' ')).toMatch(/older D2 dispersion damping/);
    expect(writeOrcaInput(water({ route: '#p B3LYP/gen opt' })).notes.join(' ')).toMatch(/Gen\/GenECP/);
    expect(writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) freq=raman' })).notes.join(' ')).toMatch(/%elprop Polar 1 end/);
    expect(writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) pop=nbo' })).notes.join(' ')).toMatch(/writes a \.47 file/);
    expect(writeOrcaInput(water({ route: '#p B3LYP/6-31G(d) irc' })).notes.join(' ')).toMatch(/needs its Hessian/);
    expect(writeOrcaInput(water({ route: '#p opt freq' })).notes.join(' ')).toMatch(/named no basis set/);
  });

  it('leaves dummy atoms out and says so, since ORCA has none', () => {
    const mol = water();
    const withX: Molecule = { ...mol, atoms: [...mol.atoms, { element: 'X', position: [0, 0, 1] as Vec3 }] };
    const { text, notes } = writeOrcaInput(withX);
    expect(text.split('\n').filter((l) => /^ {2}[A-Z]/.test(l))).toHaveLength(3);
    expect(notes.join(' ')).toMatch(/1 dummy atom \(X\) was left out/);
  });

  it('carries the charge and multiplicity, and does not mark an open shell as restricted', () => {
    const { text } = writeOrcaInput(water({ route: '#p UB3LYP/6-31G(d) opt', charge: -1, multiplicity: 2 }));
    expect(text).toMatch(/\* xyz -1 2/);
    expect(keywordLine(text)).toBe('! B3LYP 6-31G(d) Opt');
  });
});
