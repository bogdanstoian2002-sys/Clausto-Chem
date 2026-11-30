import { useEffect, useMemo, useState } from 'react';
import { InfoIcon, ServerIcon } from 'lucide-react';
import { resourcesOf, writeJobScript, type Program, type Scheduler } from '@clausto/io';
import { useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { baseName } from './modeTools';
import { copy } from './clipboard';
import { saveFile } from './save';

/** Open the submission-script writer from anywhere (the job panel, search). */
export const openJobScript = () => window.dispatchEvent(new Event('clausto:jobscript'));

/**
 * The script that actually puts the job on the cluster.
 *
 * Writing the input is only half of starting a calculation. The other half is a shell script full of `#SBATCH`
 * lines whose syntax nobody remembers, and which has to agree with the input it runs. When the two disagree the
 * failure is quiet and expensive: ask the scheduler for 4 cores and Gaussian for 8 and the job runs at half speed,
 * or ask for exactly as much memory as `%mem` and the job is killed part-way through for using a little more than
 * it said it would.
 *
 * The cores and memory here come from the molecule's own Link 0, so the script and the input cannot disagree.
 */
const SCHEDULERS: [Scheduler, string][] = [
  ['slurm', 'SLURM (sbatch)'],
  ['pbs', 'PBS / Torque (qsub)'],
  ['sge', 'SGE / UGE (qsub)'],
];

export function JobScriptDialog() {
  const [open, setOpen] = useState(false);
  const [scheduler, setScheduler] = useState<Scheduler>('slurm');
  const [program, setProgram] = useState<Program>('gaussian');
  const [hours, setHours] = useState(24);
  const [partition, setPartition] = useState('');
  const mol = useEditor((s) => s.mol);
  const fileName = useEditor((s) => s.fileName);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('clausto:jobscript', show);
    return () => window.removeEventListener('clausto:jobscript', show);
  }, []);

  const stem = baseName(fileName);
  const inputFile = `${stem}.${program === 'orca' ? 'inp' : 'gjf'}`;
  // JSX children are evaluated even while the dialog is closed, so this must always be a real script
  const script = useMemo(
    () => writeJobScript(mol, { scheduler, program, inputFile, hours, partition: partition.trim() || undefined }),
    [mol, scheduler, program, inputFile, hours, partition],
  );
  const asked = resourcesOf(mol);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(90vh,780px)] max-w-2xl flex-col gap-0 overflow-hidden p-0" aria-describedby="jobscript-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <ServerIcon className="size-4 text-primary" /> Submit it to a cluster
          </DialogTitle>
          <DialogDescription id="jobscript-desc" className="mt-1 text-xs">
            A submission script that asks the scheduler for what the input asks the program for, so the two cannot disagree. Queue and module names differ at every site: this is a template to edit once and keep.
          </DialogDescription>
        </div>
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="jobscript-body">
          {!mol.atoms.length ? (
            <p className="small text-amber-500" id="jobscript-none">
              There is nothing to submit yet. Build or open a structure first.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="small space-y-1">
                  <span className="muted block">Scheduler</span>
                  <select id="js-scheduler" className="w-full" value={scheduler} onChange={(e) => setScheduler(e.target.value as Scheduler)}>
                    {SCHEDULERS.map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="small space-y-1">
                  <span className="muted block">Program</span>
                  <select id="js-program" className="w-full" value={program} onChange={(e) => setProgram(e.target.value as Program)}>
                    <option value="gaussian">Gaussian 16</option>
                    <option value="orca">ORCA</option>
                  </select>
                </label>
                <label className="small space-y-1">
                  <span className="muted block">Wall-clock hours</span>
                  <input id="js-hours" type="number" className="w-full" min={1} max={720} step={1} value={hours} onChange={(e) => setHours(Math.max(0, Math.min(720, +e.target.value || 0)))} />
                </label>
                <label className="small space-y-1">
                  <span className="muted block">Queue or partition</span>
                  <input id="js-partition" className="w-full" spellCheck={false} placeholder="leave blank to fill in later" value={partition} onChange={(e) => setPartition(e.target.value)} />
                </label>
              </div>

              <p className="muted small" id="js-asked">
                The input asks for {asked.cores} {asked.cores === 1 ? 'core' : 'cores'}
                {asked.memoryMb ? ` and ${(asked.memoryMb / 1024).toFixed(1)} GB` : ' and sets no %mem'}, read from its Link 0 lines, and the script asks the scheduler for the same.
              </p>

              <pre className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed" id="js-text">
                {script.text}
              </pre>

              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3" id="js-notes">
                <p className="small mb-1.5 flex items-center gap-1.5 font-medium text-amber-500">
                  <InfoIcon className="size-3.5" /> What to check before you submit it
                </p>
                <ul className="small muted list-disc space-y-1 pl-4">
                  {script.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>

              <div className="chips">
                <button type="button" id="js-copy" onClick={() => copy(script.text, 'the submission script')} title="Copy the whole script, to paste into a file on the cluster">
                  Copy the script
                </button>
                <button
                  type="button"
                  id="js-save"
                  onClick={() => {
                    void saveFile(script.fileName, script.text).then((said) => useEditor.getState().say(said));
                    setOpen(false);
                  }}
                  title="Save it next to the input file"
                >
                  Save {script.fileName}
                </button>
              </div>
              <p className="muted small">
                Put it next to <code>{inputFile}</code> and submit with <code id="js-submit">{script.submit}</code>.
              </p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
