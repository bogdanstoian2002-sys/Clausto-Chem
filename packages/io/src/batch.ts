import { defaultJob, type Molecule } from '@clausto/core';
import { writeGaussianInput } from './gaussian-input';
import { writeOrcaInput } from './orca-input';
import { writeJobScript, type Program, type Scheduler } from './jobscript';

/**
 * The same calculation on many structures at once.
 *
 * A conformer search gives you twelve shapes, a substituent scan gives you eight analogues, and all of them
 * want the same job run on them. Done by hand that is twelve files to save, twelve `%chk` lines to rename and
 * twelve `sbatch` commands, and the mistakes are always the same two:
 *
 * - **One `%chk` name for all of them.** Gaussian happily writes every job's checkpoint over the last one, and
 *   at the end you have twelve logs and one checkpoint belonging to whichever finished last. So each input here
 *   gets its own `%chk`, named after its own file.
 * - **Asking for the whole set's resources per task.** An array task is scheduled on its own, so the `#SBATCH`
 *   lines are what *one* job needs. Multiplying by twelve is why the array never starts.
 *
 * What comes out is a folder: one input per structure, `jobs.txt` listing them in order, and one array script
 * that runs line N of that list. Twelve jobs become one `sbatch`.
 */

export interface BatchItem {
  /** The name to build this structure's file name from, usually its tab name. */
  name: string;
  mol: Molecule;
}

export interface BatchOptions {
  scheduler: Scheduler;
  program: Program;
  /** Wall-clock hours **per job**, not for the set. */
  hours: number;
  cores?: number;
  memoryMb?: number;
  partition?: string;
  /** How many may run at once. Clusters with a fair-share policy prefer a small number. */
  maxRunning?: number;
  /** The base name of the script and the list file. Default `batch`. */
  jobName?: string;
}

export interface BatchFile {
  name: string;
  text: string;
  /** What this file is, for a list on screen. */
  what: 'input' | 'list' | 'script';
}

export interface Batch {
  files: BatchFile[];
  /** The command that submits the whole array. */
  submit: string;
  notes: string[];
  /** The input file names, in the order the array runs them. */
  jobs: string[];
}

/** A file name a shell will not misread: no spaces, no quotes, nothing clever. */
export function safeStem(name: string): string {
  const stem = name
    .replace(/\.[^.]+$/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return stem || 'job';
}

/** Unique, shell-safe stems in the order given; duplicates get -2, -3 and so on. */
function stems(items: BatchItem[]): string[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    const base = safeStem(it.name);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  });
}

/**
 * A title that tells this job apart from the others in the array: twelve logs all titled "Created with Clausto"
 * are twelve logs you have to open to identify.
 */
function titleFor(mol: Molecule, stem: string): string {
  const title = mol.job.title.trim();
  return !title || title === defaultJob().title ? stem : title;
}

/** The molecule with its checkpoint named after its own file, so one job cannot overwrite another's. */
function withOwnCheckpoint(mol: Molecule, stem: string): { mol: Molecule; renamed: boolean } {
  const link0 = mol.job.link0;
  const had = link0.some((l) => /^\s*%chk=/i.test(l));
  const next = had ? link0.map((l) => (/^\s*%chk=/i.test(l) ? `%chk=${stem}.chk` : l)) : [...link0, `%chk=${stem}.chk`];
  return { mol: { ...mol, job: { ...mol.job, link0: next, title: titleFor(mol, stem) } }, renamed: had };
}

/**
 * One input per structure, a list of them, and one array script that runs the lot. `items` keeps its order:
 * line N of the list is the Nth structure, which is what the array index selects.
 */
export function writeBatch(items: BatchItem[], opts: BatchOptions): Batch {
  if (!items.length) throw new Error('Nothing to submit: open the structures you want to run first.');
  const orca = opts.program === 'orca';
  const ext = orca ? 'inp' : 'gjf';
  const names = stems(items);
  const jobs = names.map((n) => `${n}.${ext}`);
  const notes: string[] = [];
  const list = `${opts.jobName ?? 'batch'}.jobs.txt`;

  const inputs: BatchFile[] = [];
  let renamedAny = false;
  let orcaNotes: string[] = [];
  items.forEach((it, i) => {
    if (orca) {
      const written = writeOrcaInput({ ...it.mol, job: { ...it.mol.job, title: titleFor(it.mol, names[i]) } });
      inputs.push({ name: jobs[i], text: written.text, what: 'input' });
      if (i === 0) orcaNotes = written.notes;
    } else {
      const { mol, renamed } = withOwnCheckpoint(it.mol, names[i]);
      renamedAny = renamedAny || renamed;
      inputs.push({ name: jobs[i], text: writeGaussianInput(mol), what: 'input' });
    }
  });

  // the array reads this file, so its order is the order the jobs run in
  const listFile: BatchFile = { name: list, text: `${jobs.join('\n')}\n`, what: 'list' };

  const script = writeJobScript(items[0].mol, {
    scheduler: opts.scheduler,
    program: opts.program,
    inputFile: opts.jobName ?? 'batch',
    hours: opts.hours,
    cores: opts.cores,
    memoryMb: opts.memoryMb,
    partition: opts.partition,
    array: { count: items.length, maxRunning: opts.maxRunning, listFile: list },
  });

  notes.push(
    `${items.length} ${items.length === 1 ? 'job' : 'jobs'} as one array: the resources above are what each one gets, and ${
      opts.maxRunning ? `at most ${opts.maxRunning} run at a time` : 'the scheduler decides how many run at a time'
    }.`,
  );
  if (orca) {
    notes.push('ORCA names its own output files after the input, so each job writes its own .out, .gbw and .hess and nothing is overwritten.');
    if (orcaNotes.length) notes.push(`Each input carries the same translation caveats as a single ORCA job: ${orcaNotes[orcaNotes.length - 1]}`);
  } else {
    notes.push(
      renamedAny
        ? 'Each input has had its %chk renamed to match its own file. Sharing one %chk name is the classic batch mistake: Gaussian writes every checkpoint over the last, and at the end you have one checkpoint belonging to whichever job finished last.'
        : 'Each input has been given its own %chk, named after its own file, so no job overwrites another job’s checkpoint.',
    );
  }
  notes.push(`The resources came from the first structure’s Link 0. If one of these molecules is much larger than the rest, it needs its own job rather than a place in the array.`);
  notes.push(...script.notes);

  return { files: [...inputs, listFile, { name: script.fileName, text: script.text, what: 'script' }], submit: script.submit, notes, jobs };
}
