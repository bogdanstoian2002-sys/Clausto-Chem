import { useState } from 'react';
import { CircleAlertIcon, ChevronDownIcon, ChevronRightIcon, TriangleAlertIcon, InfoIcon } from 'lucide-react';
import { useEditor } from '@clausto/viewport';
import { applyRouteFix, diagnose, type Diagnosis, type GaussianLog } from '@clausto/io';
import { canFix, fixedInput } from './fixInput';
import { openInputs } from './newInputs';
import { copy } from './clipboard';

/**
 * Why the job failed, and what to do, under the termination line in Results. Gaussian's own message is one line of
 * Fortran ("FormBX had a problem.") and the manual does not explain it; this says what it means, what to change, and
 * writes the fixed input from the last geometry in the file. It also catches the failures that print no error at all:
 * a minimization that stopped on a saddle point, a transition state with no imaginary mode, a contaminated spin.
 */

const ICON = { error: CircleAlertIcon, warning: TriangleAlertIcon, note: InfoIcon };
const COLOUR = { error: 'var(--bad)', warning: 'var(--warning)', note: 'var(--muted-foreground)' };

/** Play this vibration, so it animates in the view and the push buttons come up under the vibration list. */
function playMode(index: number) {
  useEditor.getState().setMode(index);
  document.getElementById(`mode-row-${index}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function Card({ d, log }: { d: Diagnosis; log: GaussianLog }) {
  const [open, setOpen] = useState(d.severity === 'error');
  const fileName = useEditor((s) => s.fileName);
  const Icon = ICON[d.severity];
  const fixable = canFix(d, log);
  const write = () => {
    try {
      openInputs([fixedInput(log, fileName, d)]);
    } catch (e) {
      useEditor.getState().say(`Could not write the input: ${(e as Error).message}`);
    }
  };
  const asText = () =>
    [d.title, '', d.what, '', `What to do: ${d.fix}`, d.evidence ? `\nGaussian said: ${d.evidence}` : '', d.route ? `\nRoute: ${applyRouteFix(log.routes[0] ?? '#p', d.route)}` : '']
      .join('\n')
      .trim();
  return (
    <div className="diag" data-severity={d.severity} data-id={d.id}>
      <button type="button" className="diag-head" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Hide the explanation' : 'What this means and what to do'}>
        <Icon className="size-3.5 shrink-0" style={{ color: COLOUR[d.severity] }} aria-hidden />
        <span className="diag-title" style={{ color: COLOUR[d.severity] }}>
          {d.title}
        </span>
        {open ? <ChevronDownIcon className="size-3.5 shrink-0 opacity-60" aria-hidden /> : <ChevronRightIcon className="size-3.5 shrink-0 opacity-60" aria-hidden />}
      </button>
      {open && (
        <div className="diag-body">
          <p>{d.what}</p>
          <p>
            <strong>What to do: </strong>
            {d.fix}
          </p>
          {d.evidence && <p className="mono muted diag-evidence">{d.evidence}</p>}
          {d.route && <p className="mono diag-route">{applyRouteFix(log.routes[0] ?? '#p', d.route)}</p>}
          <div className="chips">
            {fixable && (
              <button type="button" className="diag-fix" onClick={write} title="Open a new tab with the last geometry from this output and the route line fixed, ready to check and save">
                Write the fixed input
              </button>
            )}
            {d.followMode !== undefined && log.modes[d.followMode] && (
              <button type="button" onClick={() => playMode(d.followMode!)} title="Play this vibration, then push the geometry along it from the vibration panel">
                Show mode {d.followMode + 1} ({log.modes[d.followMode].frequency < 0 ? `${Math.abs(log.modes[d.followMode].frequency).toFixed(0)}i` : log.modes[d.followMode].frequency.toFixed(0)} cm⁻¹)
              </button>
            )}
            <button type="button" onClick={() => copy(asText(), 'the diagnosis')} title="Copy this explanation (to paste into an email or a group chat)">
              Copy
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The whole block. Nothing is drawn for an output that finished cleanly and holds no surprises. */
export function WhatWentWrong({ log }: { log: GaussianLog }) {
  const found = diagnose(log);
  if (!found.length) return null;
  return (
    <div id="what-went-wrong" className="diags" data-tour="diagnosis">
      {found.map((d) => (
        <Card key={d.id} d={d} log={log} />
      ))}
    </div>
  );
}
