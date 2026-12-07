import { useEffect, useState } from 'react';
import { useEditor } from '@clausto/viewport';
import { HARTREE_TO_KCAL } from '@clausto/io';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';

/** Move through the geometries of the open output by `by` steps (stays inside the first … last). */
export function stepFrame(by: number): boolean {
  const s = useEditor.getState();
  const n = s.log?.frames.length ?? 0;
  if (n < 2 || s.transform) return false;
  const next = Math.min(n - 1, Math.max(0, s.frame + by));
  if (next !== s.frame) s.setFrame(next);
  return true;
}

/** Elements whose own arrow keys move between their items (tabs, trees, menus, sliders…): leave the arrows to them. */
const OWN_ARROWS = 'input,textarea,select,[contenteditable=true],[cmdk-input],[role=tablist],[role=tab],[role=tree],[role=treeitem],[role=menu],[role=menuitem],[role=menubar],[role=listbox],[role=option],[role=radiogroup],[role=radio],[role=slider],[role=toolbar],#what-moves,svg[tabindex]';

/** ← / → (Shift: 10 at a time) walk through the optimisation steps or IRC points, wherever the focus is not using them. */
export function arrowStep(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if ((e.target as HTMLElement | null)?.closest?.(OWN_ARROWS)) return;
  const by = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1);
  if (stepFrame(by)) e.preventDefault();
}

/** Top left of the 3D view: which geometry of the output is shown, ◀ ▶ to step, and the number to type a step. */
export function StepCounter() {
  const log = useEditor((s) => s.log);
  const frame = useEditor((s) => s.frame);
  const n = log?.frames.length ?? 0;
  const [text, setText] = useState(String(frame + 1));
  useEffect(() => setText(String(frame + 1)), [frame]);
  if (!log || n < 2) return null;
  const unit = log.irc ? 'Point' : 'Step';
  const f = log.frames[frame];
  const last = log.frames[n - 1]?.energy;
  const dE = f?.energy !== undefined && last !== undefined ? (f.energy - last) * HARTREE_TO_KCAL : undefined;
  const go = () => {
    const v = Math.round(+text);
    if (Number.isFinite(v)) useEditor.getState().setFrame(Math.min(n, Math.max(1, v)) - 1);
    else setText(String(frame + 1));
  };
  return (
    <div className="step-counter pointer-events-auto" id="step-counter" role="group" aria-label={`${unit} ${frame + 1} of ${n}`}>
      <button type="button" className="icon-btn" onClick={() => stepFrame(-1)} disabled={frame === 0} aria-label={`Previous ${unit.toLowerCase()}`} title={`Previous ${unit.toLowerCase()} (←, Shift+← for 10)`}>
        <ChevronLeftIcon className="size-4" />
      </button>
      <span className="step-counter-label">{unit}</span>
      <input
        id="step-counter-input"
        className="mono"
        inputMode="numeric"
        aria-label={`${unit} number`}
        value={text}
        size={Math.max(2, String(n).length)}
        onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={go}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            go();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setText(String(frame + 1));
            e.currentTarget.blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            stepFrame(e.key === 'ArrowUp' ? 1 : -1);
          }
        }}
      />
      <span className="muted mono">/ {n}</span>
      <button type="button" className="icon-btn" onClick={() => stepFrame(1)} disabled={frame === n - 1} aria-label={`Next ${unit.toLowerCase()}`} title={`Next ${unit.toLowerCase()} (→, Shift+→ for 10)`}>
        <ChevronRightIcon className="size-4" />
      </button>
      {f?.optimized ? (
        <span className="tag" title="The converged geometry">optimised</span>
      ) : frame === n - 1 ? (
        <span className="tag" title="The last geometry in the file">last</span>
      ) : (
        dE !== undefined && (
          <span className="muted mono step-counter-de" title="Energy of this geometry relative to the last one">
            {dE >= 0 ? '+' : ''}
            {dE.toFixed(2)} kcal/mol
          </span>
        )
      )}
    </div>
  );
}
