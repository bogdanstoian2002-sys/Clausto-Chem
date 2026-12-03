import { useEffect, useMemo, useState } from 'react';
import { AlertTriangleIcon, InfoIcon, LayersIcon } from 'lucide-react';
import { formula, precheck, type Molecule } from '@clausto/core';
import { writeBatch, type BatchItem, type Program, type Scheduler } from '@clausto/io';
import { tabMolecule, useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { copy } from './clipboard';
import { saveZip } from './save';

/** Open the batch writer from anywhere (the job panel, search). */
export const openBatch = () => window.dispatchEvent(new Event('clausto:batch'));

/**
 * The same calculation on every structure you have open.
 *
 * A conformer search gives twelve shapes and all of them want the same job. By hand that is twelve files to
 * save, twelve `%chk` lines to rename, and twelve `sbatch` commands — and the two mistakes are always the
 * same: one checkpoint name shared between all of them, and resources asked for the whole set when an array
 * task is scheduled on its own.
 *
 * It also runs the pre-run checks on each structure first, because finding out that four of the twelve had no
 * hydrogens is worth knowing before the queue tells you, two days later.
 */
const SCHEDULERS: [Scheduler, string][] = [
  ['slurm', 'SLURM (sbatch)'],
  ['pbs', 'PBS / Torque (qsub)'],
  ['sge', 'SGE / UGE (qsub)'],
];

interface Row {
  id: number;
  fileName: string;
  mol: Molecule;
  /** The worst thing the pre-run checks found, if anything. */
  stops: number;
  warns: number;
  worst: string | null;
}

export function BatchDialog() {
  const [open, setOpen] = useState(false);
  const [scheduler, setScheduler] = useState<Scheduler>('slurm');
  const [program, setProgram] = useState<Program>('gaussian');
  const [hours, setHours] = useState(24);
  const [maxRunning, setMaxRunning] = useState(0);
  const [partition, setPartition] = useState('');
  const [jobName, setJobName] = useState('batch');
  const [chosen, setChosen] = useState<number[] | null>(null);
  const tabs = useEditor((s) => s.tabs);
  const active = useEditor((s) => s.activeTab);
  const mol = useEditor((s) => s.mol);
  const fileName = useEditor((s) => s.fileName);

  useEffect(() => {
    const show = () => {
      setChosen(null);
      setOpen(true);
    };
    window.addEventListener('clausto:batch', show);
    return () => window.removeEventListener('clausto:batch', show);
  }, []);

  // every open tab, with the shown one taken from the live state rather than from its stored copy
  const rows: Row[] = useMemo(() => {
    if (!open) return [];
    return tabs
      .map((t) => {
        const m = t.id === active ? mol : tabMolecule(t.id);
        if (!m || !m.atoms.length) return null;
        const checks = precheck(m);
        const stops = checks.filter((c) => c.severity === 'stop').length;
        const warns = checks.filter((c) => c.severity === 'warn').length;
        return { id: t.id, fileName: t.id === active ? fileName : t.fileName, mol: m, stops, warns, worst: checks.find((c) => c.severity !== 'note')?.say ?? null };
      })
      .filter((r): r is Row => r !== null);
  }, [open, tabs, active, mol, fileName]);

  const picked = chosen ?? rows.map((r) => r.id);
  const pickedRows = rows.filter((r) => picked.includes(r.id));
  const items: BatchItem[] = pickedRows.map((r) => ({ name: r.fileName, mol: r.mol }));
  const toggle = (id: number) => setChosen(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);

  const batch = useMemo(() => {
    if (!items.length) return null;
    try {
      return writeBatch(items, { scheduler, program, hours, partition: partition.trim() || undefined, maxRunning: maxRunning || undefined, jobName: jobName.trim() || 'batch' });
    } catch {
      return null;
    }
    // items is rebuilt each render; the ids and the molecules are what matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, picked.join(','), scheduler, program, hours, partition, maxRunning, jobName]);

  const stopping = rows.filter((r) => picked.includes(r.id) && r.stops > 0);
  const script = batch?.files.find((f) => f.what === 'script');

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(92vh,820px)] max-w-2xl flex-col gap-0 overflow-hidden p-0" aria-describedby="batch-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <LayersIcon className="size-4 text-primary" /> Run this job on all of them
          </DialogTitle>
          <DialogDescription id="batch-desc" className="mt-1 text-xs">
            One input per open structure, each with its own checkpoint, and one array script that runs the lot. The resources are what each job gets, not what the set gets.
          </DialogDescription>
        </div>
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="batch-body">
          {!rows.length ? (
            <p className="small text-amber-500" id="batch-none">
              There is nothing to submit yet. Open or build the structures you want to run, each in its own tab — the conformer search&rsquo;s &ldquo;Open all&rdquo; does that for you.
            </p>
          ) : (
            <>
              <table className="conf-table" id="batch-table">
                <thead>
                  <tr>
                    <th />
                    <th>Structure</th>
                    <th>Formula</th>
                    <th>Will be</th>
                    <th>Pre-run check</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const on = picked.includes(r.id);
                    // the file each one becomes: its place among the ticked rows is its line in the list
                    const willBe = on && batch ? batch.jobs[pickedRows.indexOf(r)] : null;
                    return (
                      <tr key={r.id} data-batch-row={r.id} className={on ? '' : 'opacity-45'}>
                        <td>
                          <input type="checkbox" aria-label={`Include ${r.fileName}`} data-batch-pick={r.id} checked={on} onChange={() => toggle(r.id)} />
                        </td>
                        <td className="font-mono text-xs">{r.fileName}</td>
                        <td>{formula(r.mol, r.mol.atoms.map((_, j) => j))}</td>
                        <td className="font-mono text-xs">{willBe ?? '—'}</td>
                        <td className={r.stops ? 'text-amber-500' : ''}>
                          {r.stops ? `${r.stops} will stop the job` : r.warns ? `${r.warns} to look at` : 'clear'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {stopping.length > 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3" id="batch-stops">
                  <p className="small flex items-center gap-1.5 font-medium text-amber-500">
                    <AlertTriangleIcon className="size-3.5" /> {stopping.length} of these will not run as they are
                  </p>
                  <ul className="small muted mt-1.5 list-disc space-y-1 pl-4">
                    {stopping.slice(0, 4).map((r) => (
                      <li key={r.id}>
                        <span className="font-mono text-xs">{r.fileName}</span>: {r.worst}
                      </li>
                    ))}
                  </ul>
                  <p className="muted small mt-1.5">Fix them in their own tabs, or untick them. Finding this out from the queue takes two days.</p>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <label className="small space-y-1">
                  <span className="muted block">Scheduler</span>
                  <select id="batch-scheduler" className="w-full" value={scheduler} onChange={(e) => setScheduler(e.target.value as Scheduler)}>
                    {SCHEDULERS.map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="small space-y-1">
                  <span className="muted block">Program</span>
                  <select id="batch-program" className="w-full" value={program} onChange={(e) => setProgram(e.target.value as Program)}>
                    <option value="gaussian">Gaussian 16</option>
                    <option value="orca">ORCA</option>
                  </select>
                </label>
                <label className="small space-y-1">
                  <span className="muted block">Name for the set</span>
                  <input id="batch-name" className="w-full" spellCheck={false} value={jobName} onChange={(e) => setJobName(e.target.value)} />
                </label>
                <label className="small space-y-1">
                  <span className="muted block">Hours per job</span>
                  <input id="batch-hours" type="number" className="w-full" min={1} max={720} step={1} value={hours} onChange={(e) => setHours(Math.max(0, Math.min(720, +e.target.value || 0)))} />
                </label>
                <label className="small space-y-1">
                  <span className="muted block">At most running</span>
                  <input
                    id="batch-max"
                    type="number"
                    className="w-full"
                    min={0}
                    max={999}
                    step={1}
                    placeholder="scheduler decides"
                    value={maxRunning || ''}
                    onChange={(e) => setMaxRunning(Math.max(0, Math.min(999, +e.target.value || 0)))}
                  />
                </label>
                <label className="small space-y-1">
                  <span className="muted block">Queue or partition</span>
                  <input id="batch-partition" className="w-full" spellCheck={false} placeholder="fill in later" value={partition} onChange={(e) => setPartition(e.target.value)} />
                </label>
              </div>

              {!batch ? (
                <p className="small text-amber-500" id="batch-empty">
                  Nothing is ticked, so there is nothing to write.
                </p>
              ) : (
                <>
                  <p className="muted small" id="batch-summary">
                    {batch.files.length} files: {items.length} {items.length === 1 ? 'input' : 'inputs'}, the list the array reads, and one script. Submit the lot with <code id="batch-submit">{batch.submit}</code>.
                  </p>
                  <pre className="max-h-60 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed" id="batch-script">
                    {script?.text}
                  </pre>
                  <div className="rounded-md border border-border bg-muted/30 p-3" id="batch-notes">
                    <p className="small mb-1.5 flex items-center gap-1.5 font-medium">
                      <InfoIcon className="size-3.5" /> What to check before you submit it
                    </p>
                    <ul className="small muted list-disc space-y-1 pl-4">
                      {batch.notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="chips">
                    <button
                      type="button"
                      id="batch-save"
                      className="chip-primary"
                      onClick={() => {
                        void saveZip(`${jobName.trim() || 'batch'}.zip`, batch.files).then((said) => useEditor.getState().say(said));
                        setOpen(false);
                      }}
                      title="One .zip with every input, the list and the script"
                    >
                      Save all {batch.files.length} files
                    </button>
                    <button type="button" id="batch-copy-script" onClick={() => copy(script?.text ?? '', 'the array script')}>
                      Copy the script
                    </button>
                    <button type="button" id="batch-copy-list" onClick={() => copy(batch.jobs.join('\n'), 'the list of inputs')}>
                      Copy the list
                    </button>
                  </div>
                  <p className="muted small">
                    Unzip it on the cluster, keep the files in one folder, and submit once. Each task reads its own line of the list, so the order in that file is the order of the array.
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
