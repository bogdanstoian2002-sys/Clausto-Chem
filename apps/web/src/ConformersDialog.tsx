import { useEffect, useMemo, useRef, useState } from 'react';
import { ShuffleIcon } from 'lucide-react';
import { conformersOf, useEditor } from '@clausto/viewport';
import type { ConformerResult } from '@clausto/chem';
import type { Vec3 } from '@clausto/core';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { copy } from './clipboard';

/** Open the conformer search from anywhere (the Build panel, the right-click menu, search). */
export const openConformers = () => window.dispatchEvent(new Event('clausto:conformers'));

const nameOf = (f: string) => f.replace(/\.[^.]+$/, '') || 'molecule';

/**
 * The shapes one molecule folds into. A flexible molecule is a mixture of conformers, not a single structure, so a
 * calculation started from the shape you happened to draw answers a question nobody asked: the usual day's work is
 * to generate the conformers with a force field, keep the ones within a few kcal/mol, and send those to Gaussian.
 * Clausto then averages their results by Boltzmann population in the conformer ensemble, so this closes that loop.
 */
export function ConformersDialog() {
  const [open, setOpen] = useState(false);
  const mol = useEditor((s) => s.mol);
  const fileName = useEditor((s) => s.fileName);
  const [count, setCount] = useState(20);
  const [result, setResult] = useState<ConformerResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<number | null>(null);
  const [kept, setKept] = useState(false);
  /**
   * The geometry the dialog opened on, to put back when it closes without one being kept. The position arrays are
   * kept by reference, not copied: "has this file been edited?" compares them that way, so putting these very arrays
   * back is what makes the tab count as unchanged again.
   */
  const original = useRef<Vec3[] | null>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('clausto:conformers', show);
    return () => window.removeEventListener('clausto:conformers', show);
  }, []);

  useEffect(() => {
    if (!open) return;
    original.current = useEditor.getState().mol.atoms.map((a) => a.position);
    setResult(null);
    setShown(null);
    setKept(false);
  }, [open]);

  const close = (next: boolean) => {
    // looking through the shapes was never an edit: whatever is on screen goes back unless one was kept
    if (!next && !kept && original.current && shown !== null) useEditor.getState().showGeometry(original.current, 'Back to the shape you started from');
    setOpen(next);
  };

  const search = async () => {
    setBusy(true);
    setResult(null);
    setShown(null);
    try {
      // search from the shape the dialog opened on, so Search again after looking at a row gives the same list
      const was = original.current;
      const from = was ? { ...mol, atoms: mol.atoms.map((a, k) => ({ ...a, position: was[k] })) } : mol;
      const r = await conformersOf(from, { count });
      setResult(r);
      useEditor.getState().say(r.message);
    } catch (e) {
      setResult({ conformers: [], potential: 0, tried: 0, rotatableBonds: 0, message: `The conformer search failed: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  const show = (i: number) => {
    const c = result?.conformers[i];
    if (!c) return;
    setShown(i);
    useEditor.getState().showGeometry(c.positions, `Conformer ${i + 1} of ${result!.conformers.length}: ${c.relative.toFixed(2)} kcal/mol above the lowest, ${(c.population * 100).toFixed(1)}% of the mixture`);
  };

  const keep = () => {
    const i = shown;
    const c = i !== null && result ? result.conformers[i] : null;
    const was = original.current;
    if (i === null || !c || !was) return;
    // put the shape the dialog opened on back first: looking through the list was never an edit, so the one undo
    // step this makes has to lead back to that shape rather than to whichever row happened to be shown
    useEditor.getState().showGeometry(was);
    const base = useEditor.getState().mol;
    useEditor.getState().commit(
      { ...base, atoms: base.atoms.map((a, k) => ({ ...a, position: c.positions[k] })) },
      `Kept conformer ${i + 1}: ${c.relative.toFixed(2)} kcal/mol above the lowest (Ctrl+Z takes it back)`,
    );
    setKept(true);
    setOpen(false);
  };

  /** Each conformer in its own tab, ready to save as a .gjf and run. */
  const openAll = () => {
    if (!result?.conformers.length) return;
    const s = useEditor.getState();
    const base = nameOf(fileName);
    result.conformers.forEach((c, i) => {
      const name = `${base}-conf${String(i + 1).padStart(2, '0')}`;
      s.load(
        {
          ...mol,
          atoms: mol.atoms.map((a, k) => ({ ...a, position: c.positions[k] })),
          job: { ...mol.job, title: `${base}, conformer ${i + 1} of ${result.conformers.length}: MMFF94s +${c.relative.toFixed(2)} kcal/mol`, link0: (mol.job.link0 ?? []).map((l) => (l.startsWith('%chk=') ? `%chk=${name}.chk` : l)) },
        },
        `${name}.gjf`,
        { replace: false },
      );
    });
    setKept(true);
    s.say(`${result.conformers.length} conformers opened, one per tab. Save each (Ctrl+S) and run them, then File › Open folder on the outputs gives you the ensemble average.`);
    setOpen(false);
  };

  const table = useMemo(
    () =>
      result?.conformers
        .map((c, i) => `${i + 1}\t${c.relative.toFixed(3)}\t${(c.population * 100).toFixed(2)}\t${c.rmsd.toFixed(2)}\t${c.energy.toFixed(3)}`)
        .join('\n'),
    [result],
  );

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[min(90vh,720px)] max-w-xl flex-col gap-0 overflow-hidden p-0" aria-describedby="conf-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <ShuffleIcon className="size-4 text-primary" /> Find the conformers
          </DialogTitle>
          <DialogDescription id="conf-desc" className="mt-1 text-xs">
            A flexible molecule is not one structure but a mixture of shapes. This turns its single bonds, cleans each shape with MMFF94s and ranks them, so you optimize the ones that are actually there instead of the one you happened to draw.
          </DialogDescription>
        </div>
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="conformers-body">
          <div className="row-inline">
            <label htmlFor="conf-count">How many to keep</label>
            <input id="conf-count" type="number" min={2} max={100} step={1} value={count} onChange={(e) => setCount(Math.max(2, Math.min(100, +e.target.value || 20)))} className="w-16" />
            <button type="button" id="conf-search" className="chip-primary ml-auto" disabled={busy || !mol.atoms.length} onClick={search}>
              {busy ? 'Searching…' : result ? 'Search again' : 'Search'}
            </button>
          </div>
          {!result && !busy && <p className="muted small">Nothing is changed until you keep a shape or open them as tabs. Clicking a row only shows it in the view.</p>}
          {busy && <p className="small" id="conf-busy">Turning the bonds and cleaning each shape…</p>}
          {result && !result.conformers.length && (
            <p className="small text-amber-500" id="conf-none">
              {result.message}
            </p>
          )}
          {result && result.conformers.length > 0 && (
            <>
              <p className="muted small" id="conf-summary">
                {result.message} The generator reckons about {result.potential} shapes are possible; {result.tried} were tried.
              </p>
              <table className="conf-table" id="conf-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th title="Energy above the lowest conformer, MMFF94s">ΔE</th>
                    <th title="Share of the mixture at 25 °C, from the force-field energies">%</th>
                    <th title="Heavy-atom RMSD to the lowest conformer, after putting the two on top of each other">RMSD</th>
                  </tr>
                </thead>
                <tbody>
                  {result.conformers.map((c, i) => (
                    <tr key={i} id={`conf-row-${i}`} className={shown === i ? 'on' : ''} onClick={() => show(i)} title="Click to see this shape in the view">
                      <td>{i + 1}</td>
                      <td>{c.relative.toFixed(2)}</td>
                      <td>{(c.population * 100).toFixed(1)}</td>
                      <td>{c.rmsd.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="chips">
                <button type="button" id="conf-keep" disabled={shown === null} onClick={keep} title="Make the shape you are looking at the structure in this tab (one undo step)">
                  {shown === null ? 'Click a row, then keep it' : `Keep conformer ${shown + 1}`}
                </button>
                <button type="button" id="conf-open-all" onClick={openAll} title="One tab per conformer, each ready to save as a .gjf and run">
                  Open all {result.conformers.length} as tabs
                </button>
                <button type="button" id="conf-copy" onClick={() => copy(`Conformer\tΔE (kcal/mol)\tPopulation (%)\tRMSD (Å)\tMMFF94s energy (kcal/mol)\n${table}`, 'the conformers (paste into Excel)')}>
                  Copy the table
                </button>
              </div>
              <p className="muted small">
                These are force-field energies: good enough to pick which shapes to run and which to leave out, not good enough to quote. Optimize the ones you keep, then File › Open folder on the outputs and the conformer ensemble averages
                their spectra and NMR shifts by Boltzmann population.
              </p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
