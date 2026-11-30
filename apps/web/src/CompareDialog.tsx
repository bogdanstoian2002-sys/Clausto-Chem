import { useEffect, useMemo, useState } from 'react';
import { GitCompareArrowsIcon } from 'lucide-react';
import { HOW_MATCHED_LABEL, atomLabel, compareStructures, formula, isBiomolecule, type Comparison, type Molecule } from '@clausto/core';
import { divergingColor, tabMolecule, useAnnotations, useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { useSplit } from './SplitView';
import { copy } from './clipboard';

/** Open the structure comparison from anywhere (the right-click menu, search). */
export const openCompare = () => window.dispatchEvent(new Event('clausto:compare'));

const nameOf = (f: string) => f.replace(/\.[^.]+$/, '');

/**
 * Compare the structure in this tab with the one in another: pair the atoms up (by residue and atom name for a
 * protein, otherwise in file order), put one on the other, and give the RMSD, the atoms that moved most and, for a
 * protein, the residues that moved most. An optimized geometry against the X-ray one, a docked pose against the
 * crystal pose, one conformer against the next.
 */
export function CompareDialog() {
  const [open, setOpen] = useState(false);
  const mol = useEditor((s) => s.mol);
  const tabs = useEditor((s) => s.tabs);
  const active = useEditor((s) => s.activeTab);
  const selection = useEditor((s) => s.selection);
  const others = tabs.filter((t) => t.id !== active);
  const [against, setAgainst] = useState<number | null>(null);
  const [withHydrogens, setWithHydrogens] = useState(false);
  const [backboneOnly, setBackboneOnly] = useState(false);
  const [onlySelection, setOnlySelection] = useState(false);
  const [coloured, setColoured] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('clausto:compare', show);
    return () => window.removeEventListener('clausto:compare', show);
  }, []);
  // the first other tab to start with, and never a tab that has been closed
  useEffect(() => {
    if (!open) return;
    if (against === null || !others.some((t) => t.id === against)) setAgainst(others[0]?.id ?? null);
  }, [open, others, against]);

  // the deviation colours belong to the tab they were worked out in: switching tabs takes them off
  useEffect(() => {
    if (!coloured) return;
    useAnnotations.getState().show(null);
    setColoured(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const other = against === null ? null : tabMolecule(against);
  const bio = isBiomolecule(mol) && !!other && isBiomolecule(other);
  const result = useMemo(() => {
    if (!other || !mol.atoms.length) return null;
    return compareStructures(mol, other, { withHydrogens, backboneOnly: bio && backboneOnly, only: onlySelection ? selection : null });
  }, [mol, other, withHydrogens, backboneOnly, bio, onlySelection, selection]);

  const s = useEditor.getState;
  const superimpose = () => {
    if (!result) return;
    const atoms = mol.atoms.map((a, i) => ({ ...a, position: result.positions[i] }));
    s().commit({ ...mol, atoms }, `Put this structure on ${nameOf(tabs.find((t) => t.id === against)?.fileName ?? 'the other one')}: RMSD ${result.rmsd.toFixed(3)} Å over ${result.pairs.length} atoms (Ctrl+Z takes it back)`);
  };
  /** Colour the atoms by how far they ended from their partner (white at zero, blue at the worst). */
  const colour = () => {
    if (!result) return;
    if (coloured) {
      useAnnotations.getState().show(null);
      setColoured(false);
      return;
    }
    const top = Math.max(0.2, result.worst[0]?.deviation ?? 0);
    useAnnotations.getState().show({
      title: `Deviation from ${nameOf(tabs.find((t) => t.id === against)?.fileName ?? '')} (Å)`,
      log: s().log,
      text: mol.atoms.map((_, i) => (result.deviation.has(i) && result.deviation.get(i)! >= 0.05 ? result.deviation.get(i)!.toFixed(2) : null)),
      colors: mol.atoms.map((_, i) => (result.deviation.has(i) ? divergingColor(result.deviation.get(i)!, top) : null)),
    });
    setColoured(true);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(90vh,720px)] max-w-2xl flex-col gap-0 overflow-hidden p-0" aria-describedby="compare-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <GitCompareArrowsIcon className="size-4 text-primary" /> Compare two structures
          </DialogTitle>
          <DialogDescription id="compare-desc" className="mt-1 text-xs">
            How far one geometry is from another, once the two are put on top of each other: an optimization against the crystal structure, a fitted pose against the measured one, one conformer against the next.
          </DialogDescription>
        </div>
        {/* `panel` gives the plain selects, checkboxes and chip buttons in here the same look as the side panel */}
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="compare-body">
          {!others.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Open the other structure first: every file opens in its own tab, and this compares the one you are looking at with any other tab.</p>
          ) : (
            <>
              <label className="row-inline">
                <span>Compare with</span>
                <select id="compare-with" value={against ?? ''} onChange={(e) => setAgainst(Number(e.target.value))}>
                  {others.map((t) => (
                    <option key={t.id} value={t.id}>
                      {nameOf(t.fileName)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <label className="flex! items-center gap-2">
                  <input type="checkbox" id="compare-h" checked={withHydrogens} onChange={(e) => setWithHydrogens(e.target.checked)} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
                  Hydrogens too
                </label>
                {bio && (
                  <label className="flex! items-center gap-2">
                    <input type="checkbox" id="compare-backbone" checked={backboneOnly} onChange={(e) => setBackboneOnly(e.target.checked)} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
                    The backbone only (the fold, not the side chains)
                  </label>
                )}
                {selection.length > 1 && (
                  <label className="flex! items-center gap-2">
                    <input type="checkbox" id="compare-selection" checked={onlySelection} onChange={(e) => setOnlySelection(e.target.checked)} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
                    Only the selection ({selection.length} atoms)
                  </label>
                )}
              </div>
              {!result ? (
                <p className="small text-amber-500" id="compare-none">
                  These two cannot be matched up. {other ? `This one is ${formula(mol, mol.atoms.map((_, i) => i))} and the other is ${formula(other, other.atoms.map((_, i) => i))}.` : ''} Clausto pairs atoms by residue and atom name, or in file order when the
                  elements line up, so two different molecules (or the same one written in another order) have nothing to compare.
                </p>
              ) : (
                <Result result={result} mol={mol} coloured={coloured} onSuperimpose={superimpose} onColour={colour} onSide={() => against !== null && useSplit.getState().show(against)} />
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Result({
  result,
  mol,
  coloured,
  onSuperimpose,
  onColour,
  onSide,
}: {
  result: Comparison;
  mol: Molecule;
  coloured: boolean;
  onSuperimpose: () => void;
  onColour: () => void;
  onSide: () => void;
}) {
  const s = useEditor.getState;
  const pick = (atoms: number[]) => {
    s().setSelection(atoms);
    s().requestFrame(atoms);
  };
  return (
    <>
      <div className="rounded-lg border border-border bg-muted/40 p-3">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums" id="compare-rmsd">
            {result.rmsd.toFixed(3)}
          </span>
          <span className="muted small">Å RMSD over {result.pairs.length} atoms, matched {HOW_MATCHED_LABEL[result.how]}</span>
        </div>
        <p className="muted small mt-1">
          {result.rmsd < 0.1
            ? 'The same geometry: anything under about 0.1 Å is the two structures agreeing.'
            : result.rmsd < 0.5
              ? 'Close: the shape is the same, with small shifts. For a protein this is what two structures of the same fold look like.'
              : 'They differ: look at what moved most below.'}
        </p>
      </div>
      <div className="chips">
        <button type="button" id="compare-superimpose" onClick={onSuperimpose} title="Move and turn this structure onto the other one (one undo step)">
          Put this one on it
        </button>
        <button type="button" id="compare-colour" className={coloured ? 'on' : ''} onClick={onColour} title="Colour the atoms by how far each one ended from its partner">
          {coloured ? 'Deviation colours on' : 'Colour by deviation'}
        </button>
        <button type="button" id="compare-side" onClick={onSide} title="Show the other structure beside this one">
          Side by side
        </button>
        <button
          type="button"
          id="compare-copy"
          onClick={() =>
            copy(
              [
                `RMSD\t${result.rmsd.toFixed(4)}\tÅ over ${result.pairs.length} atoms, matched ${HOW_MATCHED_LABEL[result.how]}`,
                '',
                ...(result.byResidue.length ? ['Residue\tRMSD (Å)', ...result.byResidue.map((r) => `${r.label}\t${r.rmsd.toFixed(3)}`), ''] : []),
                'Atom\tDeviation (Å)',
                ...result.pairs.map((p) => `${atomLabel(mol, p.from)}\t${result.deviation.get(p.from)!.toFixed(3)}`),
              ].join('\n'),
              'the comparison (paste into Excel)',
            )
          }
          title="Copy the RMSD and every deviation as a table"
        >
          Copy the table
        </button>
      </div>
      {result.byResidue.length > 0 && (
        <div>
          <div className="muted small">Residues that moved most (RMSD, Å)</div>
          <div className="chips max-h-24 overflow-y-auto" id="compare-residues">
            {result.byResidue.slice(0, 20).map((r) => (
              <button key={r.label} type="button" onClick={() => pick(r.atoms)} title="Click to select and frame it">
                {r.label} <span className="muted">{r.rmsd.toFixed(2)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <div className="muted small">Atoms that moved most</div>
        <div className="chips max-h-24 overflow-y-auto" id="compare-worst">
          {result.worst.slice(0, 16).map((w) => (
            <button key={w.from} type="button" onClick={() => pick([w.from])} title="Click to select and frame it">
              {atomLabel(mol, w.from)} <span className="muted">{w.deviation.toFixed(2)}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
