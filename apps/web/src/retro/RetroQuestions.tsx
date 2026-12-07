import { FlaskConicalIcon, InfoIcon } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { LEVELS, SOLVENTS } from '../calc/calcData';
import { useRetro } from './retroStore';
import type { RetroOutput } from './files';

const OUTPUTS: { id: RetroOutput; label: string; what: string }[] = [
  { id: 'scheme', label: 'Reaction scheme only', what: 'The route drawn as in a paper: structures, bold numbers, reagents over the arrows, conditions under them.' },
  { id: 'xyz', label: 'XYZ files only', what: 'A 3D structure of every reactant, intermediate and product, to calculate with.' },
  { id: 'both', label: 'Both', what: 'The scheme, and the files to check each step with.' },
];

/** A choice shown as a card with a sentence under it (a radio button). */
function Choice({ name, id, checked, onPick, label, what }: { name: string; id: string; checked: boolean; onPick: () => void; label: string; what: string }) {
  return (
    <label htmlFor={id} className={`flex cursor-pointer gap-2.5 rounded-md border p-2.5 transition-colors ${checked ? 'border-primary bg-primary/8' : 'border-border hover:bg-muted/60'}`}>
      <input type="radio" name={name} id={id} checked={checked} onChange={onPick} className="mt-0.5 accent-[var(--primary)]" />
      <span className="grid gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{what}</span>
      </span>
    </label>
  );
}

/** The choices themselves: scheme, files or both, ready to run, the level of theory, tabs. Shared with the start window. */
export function RetroChoices() {
  const o = useRetro((s) => s.options);
  const set = useRetro((s) => s.setOptions);
  const files = o.output !== 'scheme';
  return (
    <>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">What do you need?</legend>
        {OUTPUTS.map((x) => (
          <Choice key={x.id} name="retro-output" id={`retro-output-${x.id}`} checked={o.output === x.id} onPick={() => set({ output: x.id })} label={x.label} what={x.what} />
        ))}
      </fieldset>

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">How careful?</legend>
        <Choice
          name="retro-literature"
          id="retro-literature-yes"
          checked={o.literature}
          onPick={() => set({ literature: true })}
          label="Check the literature (slower)"
          what="Claude searches the papers for every step and picks the reaction with the best precedent. A step with nothing in the literature is still its best option, marked † in the scheme."
        />
        <Choice name="retro-literature" id="retro-literature-no" checked={!o.literature} onPick={() => set({ literature: false })} label="Quick estimate" what="No search: a rough route from what Claude knows, faster. The scheme says the literature was not checked." />
      </fieldset>

      {files && (
        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Ready to calculate?</legend>
          <Choice
            name="retro-ready"
            id="retro-ready-yes"
            checked={o.ready}
            onPick={() => set({ ready: true })}
            label="Yes, with every line ready to run"
            what="An optimisation + frequency input for every compound (Link 0, route, charge and multiplicity), a transition-state search for each step, and a script that turns the outputs into ΔG and ΔG‡."
          />
          <Choice name="retro-ready" id="retro-ready-no" checked={!o.ready} onPick={() => set({ ready: false })} label="No, coordinates only" what="The .xyz files, and a README that says what to run." />
        </fieldset>
      )}

      {files && o.ready && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-md border border-border p-3 max-sm:grid-cols-1" id="retro-level-box">
          <label className="grid gap-1 text-xs">
            Program
            <select id="retro-program" value={o.program} onChange={(e) => set({ program: e.target.value as 'gaussian' | 'orca' })}>
              <option value="gaussian">Gaussian (.gjf)</option>
              <option value="orca">ORCA (.inp)</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs">
            Method
            <select id="retro-level" value={o.level} onChange={(e) => set({ level: e.target.value })}>
              {LEVELS.filter((l) => l.method !== 'ccsdt').map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs">
            Solvent
            <select id="retro-solvent" value={o.solvent} onChange={(e) => set({ solvent: e.target.value })}>
              {SOLVENTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-xs">
              Cores
              <input id="retro-cores" type="number" min={1} max={256} value={o.cores} onChange={(e) => set({ cores: Math.max(1, Math.min(256, Math.round(+e.target.value || 1))) })} />
            </label>
            <label className="grid gap-1 text-xs">
              Memory (GB)
              <input id="retro-mem" type="number" min={1} max={2048} value={o.memoryGB} onChange={(e) => set({ memoryGB: Math.max(1, Math.min(2048, Math.round(+e.target.value || 1))) })} />
            </label>
          </div>
          <label className="col-span-2 flex items-start gap-2 text-xs max-sm:col-span-1">
            <input type="checkbox" id="retro-ts" checked={o.ts} onChange={(e) => set({ ts: e.target.checked })} className="mt-0.5" />
            <span>
              A transition-state search for each step ({o.program === 'orca' ? 'NEB-TS' : 'opt=QST2'}), with the reactants placed where they meet
            </span>
          </label>
        </div>
      )}

      {files && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" id="retro-open" checked={o.open} onChange={(e) => set({ open: e.target.checked })} />
          Open every compound and every step in its own tab
        </label>
      )}
    </>
  );
}

/**
 * What Claude asks before it draws a retrosynthesis: the scheme, the XYZ files or both, and whether the files should
 * already have every line a calculation needs. The same window changes what an open route comes with.
 */
export function RetroQuestions() {
  const asking = useRetro((s) => s.asking);
  const answer = useRetro((s) => s.answer);
  const byClaude = asking?.by === 'claude';

  return (
    <Dialog open={!!asking} onOpenChange={(v) => !v && answer({ kind: 'cancelled' })}>
      <DialogContent className="max-h-[92vh] max-w-xl gap-0 overflow-y-auto p-0" aria-describedby="retro-ask-desc" id="retro-ask">
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <FlaskConicalIcon className="size-4 text-primary" /> {byClaude ? `Claude is planning a synthesis${asking?.target ? ` of ${asking.target}` : ''}` : 'What the route comes with'}
          </DialogTitle>
          <DialogDescription id="retro-ask-desc" className="mt-1 text-xs">
            {byClaude ? 'Tell it what you need, and it draws the route and writes the files to match.' : 'Change it, and the files are written again.'}
          </DialogDescription>
        </div>
        <div className="panel space-y-4 p-4">
          <RetroChoices />

          <p className="muted small flex gap-1.5">
            <InfoIcon className="mt-px size-3.5 shrink-0" />A route Claude proposes is a hypothesis to check against the literature. The calculations tell you whether each step is downhill and how high its barrier is; they do not replace the lab.
          </p>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" id="retro-cancel" onClick={() => answer({ kind: 'cancelled' })}>
              Cancel
            </Button>
            <Button type="button" variant="default" id="retro-go" onClick={() => answer({ kind: 'chosen', options: useRetro.getState().options })}>
              {byClaude ? 'Go on' : 'Apply'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
