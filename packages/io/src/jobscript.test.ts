import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms, type Molecule } from '@clausto/core';
import { resourcesOf, writeJobScript, type JobScriptOptions } from './jobscript';

const water = (): Molecule =>
  moleculeFromAtoms([
    { element: 'O', position: [0, 0, 0] },
    { element: 'H', position: [0.96, 0, 0] },
    { element: 'H', position: [-0.24, 0.93, 0] },
  ]);

const withLink0 = (...link0: string[]): Molecule => {
  const mol = water();
  return { ...mol, job: { ...mol.job, link0 } };
};

const opts = (over: Partial<JobScriptOptions> = {}): JobScriptOptions => ({
  scheduler: 'slurm',
  program: 'gaussian',
  inputFile: 'aspirin.gjf',
  hours: 24,
  ...over,
});

describe('reading the resources the job itself asks for', () => {
  it('takes the cores and memory straight out of Link 0', () => {
    expect(resourcesOf(withLink0('%nprocshared=16', '%mem=32GB'))).toEqual({ cores: 16, memoryMb: 32768 });
  });

  it('understands the older %nproc, and megabytes', () => {
    expect(resourcesOf(withLink0('%nproc=4', '%mem=1600MB'))).toEqual({ cores: 4, memoryMb: 1600 });
  });

  it('understands words, which Gaussian measures in eight bytes each', () => {
    // 100 MW is 800 MB, and a job told 100MW but given 100MB of node is killed
    expect(resourcesOf(withLink0('%mem=100MW')).memoryMb).toBe(800);
  });

  it('falls back to one core and no memory when Link 0 says nothing', () => {
    expect(resourcesOf(withLink0())).toEqual({ cores: 1, memoryMb: 0 });
  });
});

describe('the script and the input cannot disagree about cores and memory', () => {
  it('asks the scheduler for the cores the input asks Gaussian for', () => {
    const { text } = writeJobScript(withLink0('%nprocshared=8', '%mem=16GB'), opts());
    expect(text).toMatch(/#SBATCH --cpus-per-task=8/);
  });

  it('asks the scheduler for more memory than the job, because the job always uses more than it says', () => {
    const { text, notes } = writeJobScript(withLink0('%nprocshared=4', '%mem=8GB'), opts());
    expect(text).toMatch(/#SBATCH --mem=10240M/); // 8 GB × 1.25
    expect(notes.join(' ')).toMatch(/10\.0 GB, a quarter more than the 8\.0 GB/);
  });

  it('says so, and picks a sane default, when the job has no %mem at all', () => {
    const { text, notes } = writeJobScript(withLink0('%nprocshared=2'), opts());
    expect(notes.join(' ')).toMatch(/no %mem line/);
    expect(text).toMatch(/#SBATCH --mem=5120M/); // 4 GB default × 1.25
  });

  it('lets the caller override both', () => {
    const { text } = writeJobScript(withLink0('%nprocshared=2', '%mem=1GB'), opts({ cores: 12, memoryMb: 24576 }));
    expect(text).toMatch(/--cpus-per-task=12/);
    expect(text).toMatch(/--mem=30720M/);
  });
});

describe('shared memory is not MPI', () => {
  it('gives Gaussian one task with every core, because %nprocshared is threads in one process', () => {
    const { text, notes } = writeJobScript(withLink0('%nprocshared=8', '%mem=16GB'), opts({ program: 'gaussian' }));
    expect(text).toMatch(/#SBATCH --ntasks=1\n#SBATCH --cpus-per-task=8/);
    expect(notes.join(' ')).toMatch(/%nprocshared is shared memory/);
  });

  it('gives ORCA one core per task, because %pal starts that many processes', () => {
    const { text, notes } = writeJobScript(withLink0('%nprocshared=8', '%mem=16GB'), opts({ program: 'orca', inputFile: 'aspirin.inp' }));
    expect(text).toMatch(/#SBATCH --ntasks=8\n#SBATCH --cpus-per-task=1/);
    expect(notes.join(' ')).toMatch(/copies of a serial job/);
  });
});

describe('every cluster has its own scheduler', () => {
  it('writes SLURM, and says how to submit it', () => {
    const s = writeJobScript(withLink0('%nprocshared=4', '%mem=8GB'), opts({ inputFile: 'run1.gjf' }));
    expect(s.fileName).toBe('run1.sh');
    expect(s.submit).toBe('sbatch run1.sh');
    expect(s.text.split('\n')[0]).toBe('#!/bin/bash');
    expect(s.text).toMatch(/#SBATCH --job-name=run1/);
  });

  it('writes PBS, with ppn and a cd back to where it was submitted', () => {
    const s = writeJobScript(withLink0('%nprocshared=4', '%mem=8GB'), opts({ scheduler: 'pbs' }));
    expect(s.fileName).toBe('aspirin.pbs');
    expect(s.submit).toBe('qsub aspirin.pbs');
    expect(s.text).toMatch(/#PBS -l nodes=1:ppn=4/);
    expect(s.text).toMatch(/#PBS -l mem=10240mb/);
    // PBS starts in your home directory, not where you ran qsub
    expect(s.text).toMatch(/cd "\$PBS_O_WORKDIR"/);
  });

  it('writes SGE, where the memory limit is per slot and not for the job', () => {
    const s = writeJobScript(withLink0('%nprocshared=4', '%mem=8GB'), opts({ scheduler: 'sge' }));
    expect(s.fileName).toBe('aspirin.sge');
    expect(s.text).toMatch(/#\$ -pe smp 4/);
    expect(s.text).toMatch(/#\$ -l h_vmem=2560M/); // 10240 / 4
    expect(s.notes.join(' ')).toMatch(/h_vmem is per slot/);
  });

  it('leaves the queue as something to fill in, and says it is a template', () => {
    const s = writeJobScript(withLink0('%nprocshared=4', '%mem=8GB'), opts());
    expect(s.text).toMatch(/--partition=CHANGE_ME/);
    expect(s.notes.join(' ')).toMatch(/template to edit once and keep, not something to submit unread/);
    expect(writeJobScript(withLink0('%nprocshared=4'), opts({ partition: 'long' })).text).toMatch(/--partition=long/);
  });
});

describe('the wall clock', () => {
  it('writes hours as the hh:mm:ss every scheduler wants', () => {
    expect(writeJobScript(withLink0('%nprocshared=1'), opts({ hours: 24 })).text).toMatch(/--time=24:00:00/);
    expect(writeJobScript(withLink0('%nprocshared=1'), opts({ hours: 1.5 })).text).toMatch(/--time=01:30:00/);
    expect(writeJobScript(withLink0('%nprocshared=1'), opts({ hours: 0.25 })).text).toMatch(/--time=00:15:00/);
    expect(writeJobScript(withLink0('%nprocshared=1'), opts({ hours: 168 })).text).toMatch(/--time=168:00:00/);
  });

  it('never writes a zero limit, which most schedulers read as "no time at all"', () => {
    expect(writeJobScript(withLink0('%nprocshared=1'), opts({ hours: 0 })).text).toMatch(/--time=00:00:00/);
  });
});

describe('scratch space, which is where the large files go', () => {
  it('points Gaussian at a per-job scratch directory and clears it however the job ends', () => {
    const { text } = writeJobScript(withLink0('%nprocshared=4', '%mem=8GB'), opts());
    expect(text).toMatch(/export GAUSS_SCRDIR=/);
    expect(text).toMatch(/trap 'rm -rf "\$GAUSS_SCRDIR"' EXIT/);
    expect(text).toMatch(/g16 < aspirin\.gjf > aspirin\.log/);
    // the checkpoint is what Clausto reads orbitals out of
    expect(text).toMatch(/formchk aspirin\.chk aspirin\.fchk/);
  });

  it('runs ORCA in a directory of its own and brings the useful files back', () => {
    const { text } = writeJobScript(withLink0('%nprocshared=8', '%mem=16GB'), opts({ program: 'orca', inputFile: 'aspirin.inp' }));
    // the full path matters: the MPI children cannot find orca on PATH
    expect(text).toMatch(/ORCA=\$\(which orca\)/);
    expect(text).toMatch(/cd "\$SCRATCH" && "\$ORCA" aspirin\.inp > "\$HERE"\/aspirin\.out/);
    expect(text).toMatch(/aspirin\.gbw/);
    expect(text).toMatch(/aspirin_trj\.xyz/);
    // nothing SLURM-only in a script that may be PBS or SGE
    expect(writeJobScript(withLink0('%nprocshared=8'), opts({ scheduler: 'pbs', program: 'orca', inputFile: 'a.inp' })).text).not.toMatch(/SLURM_SUBMIT_DIR/);
  });

  it('loads a module, and says that the name is the site\'s own', () => {
    expect(writeJobScript(withLink0('%nprocshared=4'), opts()).text).toMatch(/module load gaussian\/g16/);
    expect(writeJobScript(withLink0('%nprocshared=4'), opts({ program: 'orca', inputFile: 'a.inp' })).text).toMatch(/module load orca openmpi/);
  });
});

describe('an array job, where one script runs many inputs', () => {
  const arrayOf = (over: Partial<JobScriptOptions> = {}) =>
    writeJobScript(withLink0('%nprocshared=8', '%mem=16GB'), opts({ inputFile: 'batch', hours: 6, array: { count: 12, maxRunning: 4 }, ...over }));

  it('asks for one task per input and throttles how many run at once', () => {
    const { text } = arrayOf();
    expect(text).toMatch(/#SBATCH --array=1-12%4/);
    // one output file per task, so twelve jobs do not write over one log
    expect(text).toMatch(/#SBATCH --output=batch\.%A_%a\.log/);
  });

  it('asks for what one job needs, not for the whole set, and says so', () => {
    const { text, notes } = arrayOf();
    expect(text).toMatch(/--cpus-per-task=8/);
    expect(text).toMatch(/--mem=20480M/);
    expect(notes.join(' ')).toMatch(/asks for what one of the 12 jobs needs, not for the whole set/);
  });

  it('uses the index variable the scheduler actually sets, which is a different name in each', () => {
    expect(arrayOf().text).toMatch(/IDX="\$\{SLURM_ARRAY_TASK_ID\}"/);
    // Torque calls it one thing and PBS Pro another, so take whichever is set
    expect(arrayOf({ scheduler: 'pbs' }).text).toMatch(/IDX="\$\{PBS_ARRAYID:-\$PBS_ARRAY_INDEX\}"/);
    expect(arrayOf({ scheduler: 'sge' }).text).toMatch(/IDX="\$\{SGE_TASK_ID\}"/);
    expect(arrayOf({ scheduler: 'pbs' }).text).toMatch(/#PBS -t 1-12%4/);
    expect(arrayOf({ scheduler: 'sge' }).text).toMatch(/#\$ -t 1-12\n#\$ -tc 4/);
  });

  it('stops when the index is empty rather than running the wrong input', () => {
    const { text, notes } = arrayOf();
    // sed -n "p" with no number prints every line, so carrying on would run something unintended
    expect(text).toMatch(/IN=\$\(sed -n "\$\{IDX\}p" jobs\.txt\)/);
    expect(text).toMatch(/test -n "\$IN" \|\| \{ echo "No input on line \$IDX of jobs\.txt" >&2; exit 1; \}/);
    expect(notes.join(' ')).toMatch(/would run the same input 12 times without saying so, so this one stops/);
  });

  it('runs the input the list named, and names its output after it', () => {
    expect(arrayOf().text).toMatch(/g16 < "\$IN" > "\$NAME\.log"/);
    expect(arrayOf().text).toMatch(/test -f "\$NAME\.chk" && formchk "\$NAME\.chk" "\$NAME\.fchk"/);
    const orcaText = arrayOf({ program: 'orca' }).text;
    expect(orcaText).toMatch(/cd "\$SCRATCH" && "\$ORCA" "\$IN" > "\$HERE\/\$NAME\.out"/);
    // ${NAME} and not $NAME, because "$NAME_trj.xyz" would read a variable nothing sets
    expect(orcaText).toMatch(/"\$SCRATCH\/\$\{NAME\}_trj\.xyz"/);
    expect(orcaText).toMatch(/"\$SCRATCH\/\$\{NAME\}\.gbw"/);
  });

  it('reads the list file it was given', () => {
    const { text } = arrayOf({ array: { count: 3, listFile: 'conformers.txt' } });
    expect(text).toMatch(/sed -n "\$\{IDX\}p" conformers\.txt/);
    expect(text).toMatch(/#SBATCH --array=1-3$/m);
  });

  it('names $SLURM_SCRATCH only in a SLURM script', () => {
    expect(writeJobScript(withLink0('%nprocshared=4'), opts()).text).toMatch(/SLURM_SCRATCH/);
    expect(writeJobScript(withLink0('%nprocshared=4'), opts({ scheduler: 'pbs' })).text).not.toMatch(/SLURM_SCRATCH/);
    expect(writeJobScript(withLink0('%nprocshared=4'), opts({ scheduler: 'sge' })).text).toMatch(/GAUSS_SCRDIR="\$\{TMPDIR:-\/tmp\}/);
  });
});
