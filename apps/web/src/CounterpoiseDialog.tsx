import { useEffect, useMemo, useState } from 'react';
import { InfoIcon, LinkIcon } from 'lucide-react';
import { clearFragments, counterpoiseCost, counterpoiseCount, formula, fragmentTable, suggestFragments } from '@clausto/core';
import { useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';

/** Open the interaction-energy setup from anywhere (the job panel, search). */
export const openCounterpoise = () => window.dispatchEvent(new Event('clausto:counterpoise'));

/**
 * The energy of an interaction, without the error that spoils most of them.
 *
 * Subtracting the parts from the whole looks like the obvious way to measure a hydrogen bond. It is wrong in a
 * knowable direction: the whole has more basis functions than either part, so each part is described better
 * inside the complex than alone, and some of the binding you just measured is that and nothing else. With
 * 6-31G(d) it is worth a few kcal/mol on a hydrogen bond, which is most of the hydrogen bond.
 *
 * `counterpoise=2` makes Gaussian do it properly in one job: the complex, then each part in its own basis, then
 * each part again in the whole complex's basis. This sets the fragments up from the structure, keeps the
 * charges adding up, and says what the job costs.
 */
export function CounterpoiseDialog() {
  const [open, setOpen] = useState(false);
  const mol = useEditor((s) => s.mol);
  const [charges, setCharges] = useState<{ charge: number; multiplicity: number }[]>([]);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('clausto:counterpoise', show);
    return () => window.removeEventListener('clausto:counterpoise', show);
  }, []);

  const table = useMemo(() => (open ? fragmentTable(mol) : []), [open, mol]);
  const suggestion = useMemo(() => (open ? suggestFragments(mol) : null), [open, mol]);
  const pieces = useMemo(() => {
    if (!suggestion) return [];
    const n = Math.max(0, ...suggestion);
    return Array.from({ length: n }, (_, k) => suggestion.map((f, i) => (f === k + 1 ? i : -1)).filter((i) => i >= 0));
  }, [suggestion]);

  useEffect(() => {
    if (open) setCharges(table.length ? table.map((f) => ({ charge: f.charge, multiplicity: f.multiplicity })) : pieces.map(() => ({ charge: 0, multiplicity: 1 })));
    // only when the dialog opens: afterwards these are what the person is editing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const asked = counterpoiseCount(mol.job.route);
  const set = table.length > 0;
  const n = set ? table.length : pieces.length;
  const sum = charges.slice(0, n).reduce((t, c) => t + (c?.charge ?? 0), 0);
  const cost = counterpoiseCost(n || 2);

  const apply = () => {
    const perAtom = set ? mol.atoms.map((a) => a.fragment ?? 0) : (suggestion ?? []);
    const s = useEditor.getState();
    s.commit(
      { ...s.mol, atoms: s.mol.atoms.map((a, i) => (perAtom[i] ? { ...a, fragment: perAtom[i] } : a)), job: { ...s.mol.job, fragments: charges.slice(0, n), route: route(s.mol.job.route, n) } },
      `Counterpoise job over ${n} fragments: ${cost.energies} energies, so about ${cost.roughlyTimes}× the complex on its own.`,
    );
    setOpen(false);
  };

  const route = (r: string, k: number) => `${r.replace(/\bcounterpoise\s*=\s*\(?\s*\d+\s*\)?/gi, ' ').replace(/\s{2,}/g, ' ').trim()} counterpoise=${k}`;

  const clear = () => {
    const s = useEditor.getState();
    s.commit(clearFragments(s.mol), 'Fragments and counterpoise taken off the job');
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(90vh,780px)] max-w-xl flex-col gap-0 overflow-hidden p-0" aria-describedby="cp-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <LinkIcon className="size-4 text-primary" /> How strong is this interaction?
          </DialogTitle>
          <DialogDescription id="cp-desc" className="mt-1 text-xs">
            Subtracting the parts from the whole overestimates every interaction, because the whole has more basis functions than the parts. A counterpoise job measures it without that error.
          </DialogDescription>
        </div>
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="counterpoise-body">
          {!n ? (
            <p className="small text-amber-500" id="cp-none">
              There is only one molecule here, so there is no interaction to measure. Open or build the complex &mdash; two molecules close together, not bonded &mdash; and come back.
            </p>
          ) : (
            <>
              <p className="muted small" id="cp-found">
                {set ? `This job is already split into ${n} fragments.` : `${n} separate ${n === 2 ? 'molecules' : 'pieces'} here, so ${n} fragments.`} Their charges have to add up to the complex&rsquo;s charge of{' '}
                {mol.job.charge > 0 ? '+' : ''}
                {mol.job.charge}.
              </p>
              <table className="conf-table" id="cp-table">
                <thead>
                  <tr>
                    <th>Fragment</th>
                    <th>What it is</th>
                    <th>Atoms</th>
                    <th>Charge</th>
                    <th>Multiplicity</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: n }, (_, k) => {
                    const atoms = set ? table[k].atoms : pieces[k];
                    return (
                      <tr key={k} data-cp-row={k + 1} onClick={() => useEditor.getState().setSelection(atoms)} title="Click to select this fragment in the view">
                        <td>{k + 1}</td>
                        <td>{set ? table[k].formula : formula(mol, atoms)}</td>
                        <td>{atoms.length}</td>
                        <td>
                          <input
                            type="number"
                            className="w-14"
                            aria-label={`Charge of fragment ${k + 1}`}
                            data-cp-charge={k + 1}
                            value={charges[k]?.charge ?? 0}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setCharges((c) => c.map((x, j) => (j === k ? { ...x, charge: Math.round(+e.target.value || 0) } : x)))}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            className="w-14"
                            min={1}
                            aria-label={`Multiplicity of fragment ${k + 1}`}
                            data-cp-mult={k + 1}
                            value={charges[k]?.multiplicity ?? 1}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setCharges((c) => c.map((x, j) => (j === k ? { ...x, multiplicity: Math.max(1, Math.round(+e.target.value || 1)) } : x)))}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {sum !== mol.job.charge && (
                <p className="small text-amber-500" id="cp-charge-error">
                  The fragment charges add up to {sum > 0 ? '+' : ''}
                  {sum}, but the complex is {mol.job.charge > 0 ? '+' : ''}
                  {mol.job.charge}. The fragments are the complex taken apart, so Gaussian refuses this.
                </p>
              )}

              <p className="muted small" id="cp-cost">
                Gaussian works out {cost.energies} energies for this: the complex, each fragment in its own basis, and each fragment again in the complex&rsquo;s basis. Expect roughly {cost.roughlyTimes}× the time the
                complex alone would take.
              </p>

              <div className="chips">
                <button type="button" id="cp-apply" className="chip-primary" disabled={sum !== mol.job.charge} onClick={apply} title="Put the fragments on the atoms and counterpoise in the route">
                  {asked === n && set ? 'Update the fragments' : `Set up counterpoise=${n}`}
                </button>
                {(set || asked !== null) && (
                  <button type="button" id="cp-clear" onClick={clear} title="Remove the fragments and the counterpoise keyword">
                    Take it off again
                  </button>
                )}
              </div>

              <p className="muted small flex gap-1.5">
                <InfoIcon className="mt-px size-3.5 shrink-0" />
                The output gives you the complexation energy both ways: raw, and counterpoise corrected. The corrected one is the number to quote, and the difference between them is the superposition error you would
                otherwise have reported as binding. It does not make a small basis set adequate: it corrects the error a small basis set causes here, not the rest of what it gets wrong.
              </p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
