import { useEffect, useMemo, useState } from 'react';
import { useEditor } from '@clausto/viewport';
import { BookOpenIcon, CheckIcon, ClockIcon, CopyIcon, CpuIcon, FlaskConicalIcon, SparklesIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/button';
import { cn } from '../lib/utils';
import { copy } from '../clipboard';
import { baseName } from '../save';
import {
  CALC_TYPES,
  COORD_NAME,
  COORD_UNIT,
  type CalcChoice,
  type CalcKind,
  LEVELS,
  SOLVENTS,
  costLevel,
  defaultScan,
  estimateTime,
  formatEstimate,
  guessChoice,
  keepGeom,
  link0For,
  modRedundantLine,
  routeLine,
  scanEnd,
  suggestMemory,
  trailingFor,
  typeOf,
} from './calcData';

/** Open the calculation guide from anywhere (job panel, search, help). */
export const openCalcGuide = () => window.dispatchEvent(new Event('clausto:calc-guide'));

const CORES = [1, 2, 4, 8, 16, 32, 64];
/** Job types whose results depend on a particular level (the guide switches to it). */
const OWN_LEVEL = new Set<CalcKind>(['td', 'nmr', 'sp']);
const MEMORY = [2, 4, 8, 16, 32, 64, 128];

/** The choice behind the job that is set now, so the guide opens on it. */
function initialChoice(): CalcChoice {
  const { mol, selection } = useEditor.getState();
  const g = guessChoice(mol.job.route);
  const kind = g.kind ?? 'optfreq';
  const cores = Number(/^%nproc(?:shared)?\s*=\s*(\d+)/im.exec(mol.job.link0.join('\n'))?.[1]) || 4;
  const mem = /^%mem\s*=\s*(\d+)\s*(gb|mb|gw|mw)?/im.exec(mol.job.link0.join('\n'));
  const memoryGB = mem ? Math.max(1, Math.round(Number(mem[1]) / (/mb/i.test(mem[2] ?? '') ? 1024 : /gw/i.test(mem[2] ?? '') ? 1 / 8 : 1))) : 4;
  const scan = defaultScan(Math.min(4, Math.max(2, selection.length)));
  return {
    kind,
    option: g.option ?? 'std',
    level: g.level ?? typeOf(kind).level,
    solvent: g.solvent ?? '',
    cores,
    memoryGB,
    checkpoint: /^%chk\s*=/im.test(mol.job.link0.join('\n')),
    ...scan,
  };
}

function CostMeter({ level }: { level: number }) {
  return (
    <span className="inline-flex gap-0.5" aria-hidden>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={cn('h-2.5 w-1.5 rounded-sm', i <= level ? (level >= 4 ? 'bg-destructive' : level === 3 ? 'bg-warning' : 'bg-success') : 'bg-muted-foreground/25')} />
      ))}
    </span>
  );
}

function Choice({ on, onClick, title, chip, children, aside }: { on: boolean; onClick: () => void; title: string; chip?: string; children?: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        'flex w-full cursor-pointer gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors',
        on ? 'border-primary/60 bg-primary/10' : 'border-border bg-background/40 hover:border-ring/40 hover:bg-accent/40',
      )}
    >
      <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border', on ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/50')}>
        {on && <CheckIcon className="size-3" strokeWidth={3} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[13px] font-medium text-foreground">{title}</span>
          {chip && <code className="rounded bg-muted px-1.5 py-px font-mono text-[11px] text-foreground/85">{chip}</code>}
        </span>
        {children && <span className="mt-0.5 block text-xs text-muted-foreground">{children}</span>}
      </span>
      {aside && <span className="shrink-0 pt-0.5 text-right text-[11px] text-muted-foreground">{aside}</span>}
    </button>
  );
}

/**
 * A small manual for Gaussian jobs: pick what to compute and how, read what it does and roughly how long
 * it takes, and put the route line (plus scan lines, cores and memory) into this molecule's .gjf.
 */
export function CalcGuide() {
  const [open, setOpen] = useState(false);
  const [c, setC] = useState<CalcChoice>(initialChoice);
  /** Atoms to scan or freeze, as typed (1-based); starts from the selection in pick order. */
  const [atomText, setAtomText] = useState('');
  /** The level picked by hand in this visit (then switching the job type keeps it). */
  const [touched, setTouched] = useState(false);
  /** The level of the job that was set when the guide opened. */
  const [baseLevel, setBaseLevel] = useState('');
  const mol = useEditor((s) => s.mol);
  const fileName = useEditor((s) => s.fileName);

  useEffect(() => {
    const show = () => {
      const first = initialChoice();
      setC(first);
      setBaseLevel(first.level);
      setTouched(false);
      setAtomText(
        useEditor
          .getState()
          .selection.slice(0, 4)
          .map((i) => i + 1)
          .join(' '),
      );
      setOpen(true);
    };
    window.addEventListener('clausto:calc-guide', show);
    return () => window.removeEventListener('clausto:calc-guide', show);
  }, []);

  const type = typeOf(c.kind);
  const set = (patch: Partial<CalcChoice>) => setC((x) => ({ ...x, ...patch }));
  const pickType = (kind: CalcKind) =>
    setC((x) => {
      const t = typeOf(kind);
      // UV-Vis, NMR and single points want their own level; other jobs keep the level the molecule was set up with
      // (frequencies must match the optimization), unless a level was picked by hand here
      const level = touched ? x.level : OWN_LEVEL.has(kind) ? t.level : baseLevel;
      return { ...x, kind, option: t.options[0].id, level };
    });

  const typed = [...new Set(atomText.split(/[^\d]+/).filter(Boolean).map((t) => Number(t) - 1))];
  const scanAtoms = c.kind === 'scan' && typed.length >= 2 && typed.length <= 4 && typed.every((i) => i >= 0 && i < mol.atoms.length) ? typed : [];
  // a bond steps in Å, angles and dihedrals in degrees: new defaults when the kind of coordinate changes
  const coordKind = scanAtoms.length;
  useEffect(() => {
    if (coordKind >= 2) setC((x) => ({ ...x, ...defaultScan(coordKind) }));
  }, [coordKind]);
  const modRed = c.kind === 'scan' ? modRedundantLine(scanAtoms, c) : null;
  const scanRange = c.kind === 'scan' && c.option === 'scan' ? scanEnd(mol, scanAtoms, c.steps, c.stepSize) : null;
  const route = keepGeom(mol.job.route, routeLine(c));
  const est = useMemo(() => estimateTime(mol, c), [mol, c]);
  const memHint = suggestMemory(est.basisFunctions, c.level);
  const blocked = !mol.atoms.length ? 'Build or open a molecule first.' : c.kind === 'scan' && !modRed ? 'Give 2, 3 or 4 atom numbers to scan or freeze.' : null;

  const job = () => ({
    route,
    link0: link0For(mol.job.link0, c, baseName(fileName)),
    trailing: trailingFor(mol.job.trailing, modRed),
  });
  const apply = () => {
    const st = useEditor.getState();
    st.setJob(job());
    st.say(`Gaussian job set: ${route}${modRed ? ` with ${modRed}` : ''}. Save it with Ctrl+S.`);
    setOpen(false);
  };
  const next = job();
  const head = [...next.link0, next.route, '', mol.job.title.trim() || 'Title', '', `${mol.job.charge} ${mol.job.multiplicity}`];
  const atomLines = mol.atoms.length;

  const rowEstimate = (patch: Partial<CalcChoice>) => {
    const e = estimateTime(mol, { ...c, ...patch });
    return (
      <span className="inline-flex flex-col items-end gap-1">
        <CostMeter level={costLevel(e)} />
        <span className="whitespace-nowrap">{formatEstimate(e).replace('about ', '~')}</span>
      </span>
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex h-[min(88vh,820px)] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <BookOpenIcon className="size-4 text-primary" /> Calculation guide
          </DialogTitle>
          <DialogDescription id="calc-guide-desc" className="mt-1 text-xs">
            Pick what you want Gaussian to compute. Clausto writes the route line (the line starting with #) and puts it in this molecule&rsquo;s .gjf.
          </DialogDescription>
        </div>

        <div className="grid min-h-0 flex-1 md:grid-cols-[230px_minmax(0,1fr)]">
          <div role="radiogroup" aria-label="Calculation" className="flex gap-1 overflow-x-auto border-b border-border p-2 md:flex-col md:overflow-y-auto md:border-r md:border-b-0">
            {CALC_TYPES.map((t) => (
              <button
                key={t.kind}
                type="button"
                role="radio"
                aria-checked={c.kind === t.kind}
                onClick={() => pickType(t.kind)}
                className={cn(
                  'shrink-0 cursor-pointer rounded-md px-3 py-2 text-left transition-colors',
                  c.kind === t.kind ? 'bg-primary/15 text-foreground ring-1 ring-primary/40 ring-inset' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )}
              >
                <span className="block text-[13px] font-medium">{t.label}</span>
                <span className="block text-[11px] opacity-80 max-md:hidden">{t.short}</span>
              </button>
            ))}
          </div>

          <div className="min-h-0 space-y-5 overflow-y-auto px-5 py-4">
            <div>
              <h3 className="text-sm font-semibold">{type.label}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-foreground/85">{type.what}</p>
              {type.check && (
                <p className="mt-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  <b className="font-medium text-foreground">Afterwards, check: </b>
                  {type.check}
                </p>
              )}
            </div>

            <section aria-label="Options">
              <h4 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Options</h4>
              <div role="radiogroup" aria-label="Options" className="grid gap-1.5">
                {type.options.map((o) => (
                  <Choice key={o.id} on={c.option === o.id} onClick={() => set({ option: o.id })} title={o.label} chip={o.keywords} aside={rowEstimate({ option: o.id })}>
                    {o.what}
                  </Choice>
                ))}
              </div>
              {c.kind === 'scan' && (
                <div className="mt-3 rounded-lg border border-border p-3 text-xs" id="scan-setup">
                  <label className="mb-2 flex flex-wrap items-center gap-2 text-muted-foreground">
                    Atoms
                    <input
                      value={atomText}
                      onChange={(e) => setAtomText(e.target.value)}
                      placeholder="e.g. 1 2 or 4 1 2 3"
                      aria-label="Atom numbers to scan or freeze"
                      className="h-7 w-40 rounded-md border border-input bg-background px-2 font-mono text-foreground"
                    />
                    <span>2 numbers = a bond, 3 = an angle, 4 = a dihedral (the numbers shown on the atoms, in order).</span>
                  </label>
                  {scanAtoms.length >= 2 ? (
                    <>
                      <p className="text-foreground/85">
                        {c.option === 'freeze' ? 'Freezes' : 'Scans'} the {COORD_NAME[scanAtoms.length]} {scanAtoms.map((i) => `${mol.atoms[i]?.element}${i + 1}`).join('–')}
                        {scanRange && (
                          <>
                            {' '}
                            from {scanRange.from.toFixed(scanAtoms.length === 2 ? 2 : 1)}
                            {COORD_UNIT[scanAtoms.length]} to {scanRange.to.toFixed(scanAtoms.length === 2 ? 2 : 1)}
                            {COORD_UNIT[scanAtoms.length]}
                          </>
                        )}
                        . Line added after the geometry: <code className="font-mono text-foreground">{modRed}</code>
                      </p>
                      {c.option === 'scan' && (
                        <div className="mt-2 flex flex-wrap gap-3">
                          <label className="flex items-center gap-2 text-muted-foreground">
                            Steps
                            <input type="number" min={1} max={200} value={c.steps} onChange={(e) => set({ steps: Math.max(1, Number.parseInt(e.target.value || '1', 10)) })} className="h-7 w-20 rounded-md border border-input bg-background px-2 font-mono text-foreground" />
                          </label>
                          <label className="flex items-center gap-2 text-muted-foreground">
                            Step size ({COORD_UNIT[scanAtoms.length]})
                            <input type="number" step={scanAtoms.length === 2 ? 0.05 : 1} value={c.stepSize} onChange={(e) => set({ stepSize: Number.parseFloat(e.target.value) || 0 })} className="h-7 w-24 rounded-md border border-input bg-background px-2 font-mono text-foreground" />
                          </label>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-warning">Type 2, 3 or 4 atom numbers above. Or close the guide, click the atoms in order (Shift+click), and open it again: it starts from the selection.</p>
                  )}
                </div>
              )}
            </section>

            <section aria-label="Method and basis set">
              <h4 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Method and basis set</h4>
              <p className="mb-2 text-xs text-muted-foreground">How accurately the electrons are described. Better levels cost much more time; the bars compare them for this molecule and job.</p>
              <div role="radiogroup" aria-label="Method and basis set" className="grid gap-1.5">
                {LEVELS.map((l) => (
                  <Choice
                    key={l.id}
                    on={c.level === l.id}
                    onClick={() => (setTouched(true), set({ level: l.id, memoryGB: Math.max(c.memoryGB, suggestMemory(estimateTime(mol, { ...c, level: l.id }).basisFunctions, l.id)) }))}
                    title={l.label}
                    chip={l.id === type.level ? 'recommended here' : undefined}
                    aside={rowEstimate({ level: l.id })}
                  >
                    {l.what}
                  </Choice>
                ))}
              </div>
            </section>

            <section aria-label="Solvent and computer" className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5 font-semibold tracking-wide uppercase">
                  <FlaskConicalIcon className="size-3.5" /> Solvent
                </span>
                <select value={c.solvent} onChange={(e) => set({ solvent: e.target.value })} className="h-8 rounded-md border border-input bg-background px-2 text-[13px] text-foreground" aria-label="Solvent">
                  {SOLVENTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <span>{c.solvent ? 'SMD implicit solvent: the molecule feels the solvent around it. About 30% slower.' : 'An isolated molecule. Add a solvent for reactions, charged species and spectra in solution.'}</span>
              </label>
              <div className="grid gap-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5 font-semibold tracking-wide uppercase">
                  <CpuIcon className="size-3.5" /> Computer
                </span>
                <div className="flex gap-2">
                  <select value={c.cores} onChange={(e) => set({ cores: Number(e.target.value) })} className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-[13px] text-foreground" aria-label="CPU cores">
                    {CORES.map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'core' : 'cores'}
                      </option>
                    ))}
                  </select>
                  <select value={c.memoryGB} onChange={(e) => set({ memoryGB: Number(e.target.value) })} className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-[13px] text-foreground" aria-label="Memory">
                    {[...new Set([...MEMORY, c.memoryGB])].sort((a, b) => a - b).map((n) => (
                      <option key={n} value={n}>
                        {n} GB memory
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={c.checkpoint} onChange={(e) => set({ checkpoint: e.target.checked })} className="accent-primary" />
                  Save a checkpoint file (%chk) for restarts and orbital pictures
                </label>
                {c.checkpoint && <span>After the run, formchk job.chk job.fchk and open the .fchk here to see any orbital or the density.</span>}
                <span>
                  Use the cores of one node on a cluster. About {memHint} GB suits {est.basisFunctions} basis functions.
                </span>
              </div>
            </section>

            <details className="rounded-lg border border-border text-xs">
              <summary className="cursor-pointer px-3 py-2 text-muted-foreground hover:text-foreground">Preview the start of the .gjf</summary>
              <pre className="overflow-x-auto border-t border-border px-3 py-2 font-mono text-[11.5px] leading-relaxed text-foreground/90">
                {[...head, ` … ${atomLines} atom lines …`, ...(next.trailing ? ['', next.trailing] : [])].join('\n')}
              </pre>
            </details>
          </div>
        </div>

        <div className="shrink-0 space-y-2 border-t border-border bg-card/80 px-5 py-3">
          <div className="flex items-center gap-2">
            <code id="calc-route" className="min-w-0 flex-1 truncate rounded-md border border-border bg-background px-3 py-2 font-mono text-[12.5px] text-foreground" title={route}>
              {route}
            </code>
            <Button variant="outline" size="icon" onClick={() => copy(route, 'the route line')} aria-label="Copy the route line">
              <CopyIcon />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="flex min-w-0 flex-1 basis-full items-center gap-2 text-xs text-muted-foreground sm:basis-0" id="calc-estimate">
              <ClockIcon className="size-3.5 shrink-0" />
              <span>
                Rough time: <b className="font-medium text-foreground">{formatEstimate(est)}</b> on {c.cores} {c.cores === 1 ? 'core' : 'cores'} ({est.basisFunctions} basis functions).
                <span className="max-sm:hidden"> A guess from the size and the method, not a promise: the computer and convergence change it a lot.</span>
              </span>
            </p>
            <div className="ml-auto flex gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="default" onClick={apply} disabled={!!blocked} title={blocked ?? undefined}>
                <SparklesIcon /> Use for this molecule
              </Button>
            </div>
          </div>
          {blocked && <p className="text-right text-xs text-warning">{blocked}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
