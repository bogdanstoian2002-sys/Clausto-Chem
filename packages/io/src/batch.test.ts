import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms, type Molecule } from '@clausto/core';
import { safeStem, writeBatch, type BatchItem, type BatchOptions } from './batch';

const mol = (z = 0): Molecule => {
  const m = moleculeFromAtoms([
    { element: 'O', position: [0, 0, 0] },
    { element: 'H', position: [0.96, 0, z] },
    { element: 'H', position: [-0.24, 0.93, z] },
  ]);
  return { ...m, job: { ...m.job, link0: ['%chk=conf.chk', '%nprocshared=8', '%mem=16GB'], route: '#p B3LYP/6-31G(d) opt freq' } };
};

const three = (): BatchItem[] => [
  { name: 'conformer-1.gjf', mol: mol(0) },
  { name: 'conformer-2.gjf', mol: mol(0.2) },
  { name: 'conformer-3.gjf', mol: mol(0.4) },
];

const opts = (over: Partial<BatchOptions> = {}): BatchOptions => ({ scheduler: 'slurm', program: 'gaussian', hours: 6, ...over });

const named = (b: { files: { name: string }[] }) => b.files.map((f) => f.name);
const file = (b: { files: { name: string; text: string }[] }, name: string) => b.files.find((f) => f.name === name)!.text;

describe('the same job on many structures', () => {
  it('writes one input per structure, a list of them, and one script', () => {
    const b = writeBatch(three(), opts());
    expect(named(b)).toEqual(['conformer-1.gjf', 'conformer-2.gjf', 'conformer-3.gjf', 'batch.jobs.txt', 'batch.sh']);
    expect(b.submit).toBe('sbatch batch.sh');
    expect(b.jobs).toEqual(['conformer-1.gjf', 'conformer-2.gjf', 'conformer-3.gjf']);
  });

  it('puts the inputs in the list in the order the array runs them', () => {
    const b = writeBatch(three(), opts());
    // line N of this file is what array task N runs, so the order is not cosmetic
    expect(file(b, 'batch.jobs.txt')).toBe('conformer-1.gjf\nconformer-2.gjf\nconformer-3.gjf\n');
    expect(file(b, 'batch.sh')).toMatch(/sed -n "\$\{IDX\}p" batch\.jobs\.txt/);
    expect(file(b, 'batch.sh')).toMatch(/#SBATCH --array=1-3/);
  });

  it('gives every job its own %chk, because one shared name means one surviving checkpoint', () => {
    const b = writeBatch(three(), opts());
    expect(file(b, 'conformer-1.gjf')).toMatch(/^%chk=conformer-1\.chk$/m);
    expect(file(b, 'conformer-2.gjf')).toMatch(/^%chk=conformer-2\.chk$/m);
    // the one they all came in with is gone, not kept alongside
    expect(file(b, 'conformer-2.gjf')).not.toMatch(/%chk=conf\.chk/);
    expect(b.notes.join(' ')).toMatch(/Sharing one %chk name is the classic batch mistake/);
  });

  it('adds a %chk when there was none, so the script has something to run formchk on', () => {
    const bare = three().map((it) => ({ ...it, mol: { ...it.mol, job: { ...it.mol.job, link0: ['%nprocshared=4', '%mem=8GB'] } } }));
    const b = writeBatch(bare, opts());
    expect(file(b, 'conformer-1.gjf')).toMatch(/^%chk=conformer-1\.chk$/m);
    expect(b.notes.join(' ')).toMatch(/given its own %chk/);
  });

  it('titles each input after its own file, so twelve logs are not twelve identical titles', () => {
    const b = writeBatch(three(), opts());
    expect(file(b, 'conformer-2.gjf')).toMatch(/^conformer-2$/m);
    // a title the chemist actually wrote is left alone
    const titled = [{ name: 'a.gjf', mol: { ...mol(), job: { ...mol().job, title: 'anti rotamer' } } }];
    expect(file(writeBatch(titled, opts()), 'a.gjf')).toMatch(/^anti rotamer$/m);
  });

  it('makes the file names safe for a shell, and unique when two tabs share a name', () => {
    const b = writeBatch(
      [
        { name: 'my structure (2).gjf', mol: mol() },
        { name: 'my structure (2).gjf', mol: mol(0.2) },
        { name: '!!!.gjf', mol: mol(0.4) },
      ],
      opts(),
    );
    expect(b.jobs).toEqual(['my-structure-2.gjf', 'my-structure-2-2.gjf', 'job.gjf']);
    expect(b.jobs.every((j) => !/[\s'"$]/.test(j))).toBe(true);
  });

  it('writes ORCA inputs when asked, and says each job keeps its own output files', () => {
    const b = writeBatch(three(), opts({ program: 'orca' }));
    expect(b.jobs).toEqual(['conformer-1.inp', 'conformer-2.inp', 'conformer-3.inp']);
    expect(file(b, 'conformer-1.inp')).toMatch(/^\! /m);
    expect(file(b, 'conformer-1.inp')).toMatch(/\* xyz 0 1/);
    expect(b.notes.join(' ')).toMatch(/ORCA names its own output files after the input/);
    // and the translation caveat does not go missing just because there are many of them
    expect(b.notes.join(' ')).toMatch(/Clausto reads Gaussian output|ORCA/);
  });

  it('says the resources are per job, and where they came from', () => {
    const b = writeBatch(three(), opts({ maxRunning: 4 }));
    expect(b.notes[0]).toMatch(/3 jobs as one array: the resources above are what each one gets, and at most 4 run at a time/);
    expect(b.notes.join(' ')).toMatch(/came from the first structure/);
    expect(b.notes.join(' ')).toMatch(/asks for what one of the 3 jobs needs, not for the whole set/);
    expect(writeBatch(three(), opts()).notes[0]).toMatch(/the scheduler decides how many run at a time/);
  });

  it('writes PBS and SGE arrays too', () => {
    expect(named(writeBatch(three(), opts({ scheduler: 'pbs' }))).at(-1)).toBe('batch.pbs');
    expect(file(writeBatch(three(), opts({ scheduler: 'pbs' })), 'batch.pbs')).toMatch(/#PBS -t 1-3/);
    expect(file(writeBatch(three(), opts({ scheduler: 'sge' })), 'batch.sge')).toMatch(/#\$ -t 1-3/);
  });

  it('takes a name for the set, so two batches in one folder do not collide', () => {
    const b = writeBatch(three(), opts({ jobName: 'rotamers' }));
    expect(named(b).slice(-2)).toEqual(['rotamers.jobs.txt', 'rotamers.sh']);
    expect(file(b, 'rotamers.sh')).toMatch(/rotamers\.jobs\.txt/);
    expect(b.submit).toBe('sbatch rotamers.sh');
  });

  it('refuses an empty batch with something a reader can act on', () => {
    expect(() => writeBatch([], opts())).toThrow(/open the structures you want to run first/);
  });

  it('keeps one structure working as a batch of one', () => {
    const b = writeBatch([{ name: 'only.gjf', mol: mol() }], opts());
    expect(b.jobs).toEqual(['only.gjf']);
    expect(file(b, 'batch.sh')).toMatch(/#SBATCH --array=1-1/);
    expect(b.notes[0]).toMatch(/^1 job as one array/);
  });
});

describe('file names a shell will not misread', () => {
  it('drops the extension, the spaces and the punctuation', () => {
    expect(safeStem('conformer 3.gjf')).toBe('conformer-3');
    expect(safeStem('p-NO2 (anti).xyz')).toBe('p-NO2-anti');
    expect(safeStem("it's mine.gjf")).toBe('it-s-mine');
    expect(safeStem('.gjf')).toBe('job');
    expect(safeStem('')).toBe('job');
    // a name that is already fine is left as it is
    expect(safeStem('aspirin.gjf')).toBe('aspirin');
  });
});
