import type { Molecule } from '@clausto/core';

/**
 * The submission script that actually puts the job on the cluster.
 *
 * Writing the input is only half of starting a calculation; the other half is a shell script full of `#SBATCH`
 * lines that nobody remembers the syntax of, and that has to agree with the input. When it does not agree, the
 * failure is quiet and expensive: ask the scheduler for 4 cores and Gaussian for 8 and the job runs at half speed
 * on an oversubscribed node, or ask for exactly as much memory as `%mem` and the job is killed part-way through
 * for using a little more than it said.
 *
 * The one that catches almost everybody: **Gaussian's `%nprocshared` is shared memory and ORCA's `%pal` is MPI**.
 * One wants a single task with N cores; the other wants N tasks. Write it the wrong way round and ORCA silently
 * runs N copies of the same serial job, each believing it is alone, and the answer is right but took N times
 * longer than it should.
 *
 * Every cluster names its queues and modules differently, so what comes out is a template to edit once, not
 * something to submit unread — and it says so.
 */

export type Scheduler = 'slurm' | 'pbs' | 'sge';
export type Program = 'gaussian' | 'orca';

export interface JobScriptOptions {
  scheduler: Scheduler;
  program: Program;
  /** The input file the script runs, e.g. `aspirin.gjf` or `aspirin.inp`. */
  inputFile: string;
  /** Wall-clock limit in hours. */
  hours: number;
  /** Overridden from the molecule's Link 0 when not given. */
  cores?: number;
  memoryMb?: number;
  /** The queue or partition to submit to; left as a placeholder to edit when not given. */
  partition?: string;
  /**
   * Submit one task per line of a list file instead of one named input: a scheduler array job.
   * `inputFile` then names the file the script is built around (the stem of the script's own name).
   */
  array?: {
    count: number;
    /** How many of the tasks may run at once; left to the scheduler when not given. */
    maxRunning?: number;
    /** The file listing the inputs, one per line. Default `jobs.txt`. */
    listFile?: string;
  };
}

export interface JobScript {
  text: string;
  /** The file name the script would be saved as. */
  fileName: string;
  /** The command that submits it. */
  submit: string;
  notes: string[];
}

/** Cores and memory as the Gaussian Link 0 lines ask for them. */
export function resourcesOf(mol: Molecule): { cores: number; memoryMb: number } {
  const link0 = mol.job.link0.join(' ');
  const cores = Number(/%nprocshared?=(\d+)/i.exec(link0)?.[1] ?? /%nproc=(\d+)/i.exec(link0)?.[1]) || 1;
  const m = /%mem=(\d+)\s*(kb|mb|gb|tb|kw|mw|gw)?/i.exec(link0);
  const unit: Record<string, number> = { kb: 1 / 1024, mb: 1, gb: 1024, tb: 1024 * 1024, kw: 8 / 1024, mw: 8, gw: 8 * 1024 };
  const memoryMb = m ? Math.round(Number(m[1]) * (unit[(m[2] ?? 'mb').toLowerCase()] ?? 1)) : 0;
  return { cores, memoryMb };
}

const hhmmss = (hours: number) => {
  const total = Math.max(1, Math.round(hours * 3600));
  const h = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
};

const base = (file: string) => file.replace(/\.[^.]+$/, '') || 'job';

/**
 * A submission script for this job. `mol` supplies the cores and memory, so the script and the input cannot
 * disagree about them, which is the point.
 */
export function writeJobScript(mol: Molecule, opts: JobScriptOptions): JobScript {
  const notes: string[] = [];
  const { cores: linkCores, memoryMb: linkMem } = resourcesOf(mol);
  const cores = opts.cores ?? linkCores;
  const programMem = opts.memoryMb ?? linkMem;
  const name = base(opts.inputFile);
  const orca = opts.program === 'orca';
  const queue = opts.partition ?? 'CHANGE_ME';

  if (!programMem) notes.push('The job has no %mem line, so the script asks the scheduler for 4 GB. Set %mem in Link 0 and the two will agree.');
  // the program must be told to use less than the scheduler reserves, or it is killed for using what it asked for
  const askMem = Math.max(2048, Math.round((programMem || 4096) * 1.25));
  notes.push(`The scheduler is asked for ${(askMem / 1024).toFixed(1)} GB, a quarter more than the ${((programMem || 4096) / 1024).toFixed(1)} GB the job itself asks for. A job given exactly what it asks for is usually killed part-way through: the program's own count never includes everything the process really uses.`);

  // Gaussian's %nprocshared is threads inside one process; ORCA's %pal starts that many MPI processes
  if (orca) notes.push(`ORCA's %pal nprocs is MPI, so the scheduler is asked for ${cores} tasks on one node. Asking instead for one task with ${cores} cores leaves ORCA running ${cores} copies of a serial job: the answer comes out right and takes ${cores} times longer than it should.`);
  else notes.push(`Gaussian's %nprocshared is shared memory inside one process, so the scheduler is asked for one task with ${cores} cores. Asking for ${cores} separate tasks would start ${cores} Gaussians, all writing to the same files.`);

  const arr = opts.array;
  const list = arr?.listFile ?? 'jobs.txt';
  if (arr) {
    notes.push(
      `Every #SBATCH, #PBS or #$ line below asks for what one of the ${arr.count} jobs needs, not for the whole set: an array task is scheduled on its own. Multiplying the cores or the memory by ${arr.count} is the usual reason an array job sits in the queue for days.`,
    );
  }

  const head: string[] = ['#!/bin/bash'];
  let submit: string;
  let ext: string;
  if (opts.scheduler === 'slurm') {
    ext = 'sh';
    submit = `sbatch ${name}.sh`;
    head.push(
      `#SBATCH --job-name=${name}`,
      `#SBATCH --partition=${queue}`,
      '#SBATCH --nodes=1',
      ...(orca ? [`#SBATCH --ntasks=${cores}`, '#SBATCH --cpus-per-task=1'] : ['#SBATCH --ntasks=1', `#SBATCH --cpus-per-task=${cores}`]),
      `#SBATCH --mem=${askMem}M`,
      `#SBATCH --time=${hhmmss(opts.hours)}`,
      ...(arr ? [`#SBATCH --array=1-${arr.count}${arr.maxRunning ? `%${arr.maxRunning}` : ''}`, `#SBATCH --output=${name}.%A_%a.log`] : [`#SBATCH --output=${name}.slurm.log`]),
    );
  } else if (opts.scheduler === 'pbs') {
    ext = 'pbs';
    submit = `qsub ${name}.pbs`;
    head.push(
      `#PBS -N ${name}`,
      `#PBS -q ${queue}`,
      `#PBS -l nodes=1:ppn=${cores}`,
      `#PBS -l mem=${askMem}mb`,
      `#PBS -l walltime=${hhmmss(opts.hours)}`,
      '#PBS -j oe',
      ...(arr ? [`#PBS -t 1-${arr.count}${arr.maxRunning ? `%${arr.maxRunning}` : ''}`] : []),
    );
  } else {
    ext = 'sge';
    submit = `qsub ${name}.sge`;
    head.push(
      `#$ -N ${name}`,
      `#$ -q ${queue}`,
      '#$ -cwd',
      '#$ -j y',
      `#$ -pe smp ${cores}`,
      `#$ -l h_rt=${hhmmss(opts.hours)}`,
      `#$ -l h_vmem=${Math.round(askMem / cores)}M`,
      ...(arr ? [`#$ -t 1-${arr.count}`, ...(arr.maxRunning ? [`#$ -tc ${arr.maxRunning}`] : [])] : []),
    );
    notes.push('On SGE, h_vmem is per slot, so the memory above is the total divided by the cores. Some sites use a different parallel environment than "smp"; ask yours which.');
  }

  const body: string[] = [''];
  if (opts.scheduler === 'pbs') body.push('cd "$PBS_O_WORKDIR"', '');
  body.push('# Your cluster names its modules its own way: this is the line to change.', `module load ${orca ? 'orca openmpi' : 'gaussian/g16'}`, '');

  if (arr) {
    // every scheduler calls the array index something else, and an unset one silently runs the wrong input
    const idx =
      opts.scheduler === 'slurm'
        ? '"${SLURM_ARRAY_TASK_ID}"'
        : opts.scheduler === 'pbs'
          ? '"${PBS_ARRAYID:-$PBS_ARRAY_INDEX}"' // Torque calls it one thing, PBS Pro the other
          : '"${SGE_TASK_ID}"';
    body.push(
      `# This task runs line N of ${list}, where N is the array index. Each scheduler names that`,
      '# index differently, and an empty one would run the wrong input, so stop instead.',
      `IDX=${idx}`,
      `IN=$(sed -n "\${IDX}p" ${list})`,
      `test -n "$IN" || { echo "No input on line $IDX of ${list}" >&2; exit 1; }`,
      'NAME="${IN%.*}"',
      '',
    );
    notes.push(
      `The array index is \${SLURM_ARRAY_TASK_ID} on SLURM, \${PBS_ARRAYID} on Torque (\${PBS_ARRAY_INDEX} on PBS Pro) and \${SGE_TASK_ID} on SGE. Using the wrong one leaves it empty, and a script that carried on would run the same input ${arr.count} times without saying so, so this one stops.`,
    );
    notes.push(`${list} is the list of inputs, one per line, and the order in it is the order of the array. Edit it and you have changed which jobs run; delete a line and the indices shift, so rerun the whole array rather than one task.`);
  }

  const IN = arr ? '"$IN"' : opts.inputFile;
  const LOG = arr ? '"$NAME.log"' : `${name}.log`;
  const OUT = arr ? '"$HERE/$NAME.out"' : `"$HERE"/${name}.out`;
  const chk = arr ? '"$NAME.chk"' : `${name}.chk`;
  const fchk = arr ? '"$NAME.fchk"' : `${name}.fchk`;
  // ${NAME} and not $NAME: in "$NAME_trj.xyz" the shell looks for a variable called NAME_trj, which nothing sets
  const keep = (ext2: string) => (arr ? `"$SCRATCH/\${NAME}${ext2}"` : `"$SCRATCH"/${name}${ext2}`);
  // $SLURM_SCRATCH is a SLURM name, so only a SLURM script should mention it
  const scratchRoot = opts.scheduler === 'slurm' ? '${SLURM_SCRATCH:-${TMPDIR:-/tmp}}' : '${TMPDIR:-/tmp}';

  if (orca) {
    body.push(
      '# ORCA must be started with its full path, or the MPI processes it launches cannot find it and it',
      '# silently falls back to running on one core.',
      'ORCA=$(which orca)',
      '',
      '# where the job was submitted from, whichever scheduler this is',
      'HERE=$(pwd)',
      `SCRATCH="${scratchRoot}/orca.$$"`,
      'mkdir -p "$SCRATCH"',
      `cp ${IN} "$SCRATCH"/`,
      '# .gbw, .hess and .xyz are the files you want back; the rest is working space',
      `cd "$SCRATCH" && "$ORCA" ${IN} > ${OUT} 2>&1`,
      '# the optimization trajectory ends in _trj.xyz, with an underscore, not a second dot',
      `cp -f ${keep('.gbw')} ${keep('.hess')} ${keep('.xyz')} ${keep('_trj.xyz')} ${keep('.property.txt')} "$HERE"/ 2>/dev/null`,
      'rm -rf "$SCRATCH"',
    );
    notes.push('ORCA writes a great many working files and expects to run in a directory of its own, so the script copies the input to scratch, runs there, and brings back the .gbw, .hess and .xyz. Keep the .gbw: it is the converged orbitals, and the next job starts from it instead of from scratch.');
  } else {
    body.push(
      '# Gaussian needs somewhere fast to put its scratch files, and they can be very large.',
      `export GAUSS_SCRDIR="${scratchRoot}/gauss.$$"`,
      'mkdir -p "$GAUSS_SCRDIR"',
      'trap \'rm -rf "$GAUSS_SCRDIR"\' EXIT',
      '',
      `g16 < ${IN} > ${LOG}`,
      '',
      '# The checkpoint is worth keeping: formchk turns it into the .fchk Clausto opens for orbitals.',
      `test -f ${chk} && formchk ${chk} ${fchk}`,
    );
    notes.push('The scratch directory is removed when the job ends, however it ends. If a job dies and you want to restart it from where it got to, keep the scratch and the .chk instead.');
  }

  if (opts.scheduler !== 'slurm') {
    notes.push('The scratch path uses $TMPDIR, which most schedulers set to a per-job directory. If yours does not, point it at your own fast disk.');
  }
  notes.push('Partitions, queues and module names differ at every site, so this is a template to edit once and keep, not something to submit unread.');

  return { text: [...head, ...body, ''].join('\n'), fileName: `${name}.${ext}`, submit, notes };
}
