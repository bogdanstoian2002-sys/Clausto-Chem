import { useEffect, useMemo, useRef, useState } from 'react';
import { MountainIcon } from 'lucide-react';
import { atomLabel, changingBonds, endsApart, interpolate, matchOrder, qstPairing, reorder, type Molecule, type Vec3 } from '@clausto/core';
import { tabMolecule, useEditor } from '@clausto/viewport';
import { writeGaussianInputs } from '@clausto/io';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { baseName, retargetRoute } from './modeTools';
import { openInputs } from './newInputs';
import { copy } from './clipboard';
import { saveFile } from './save';

/** Open the transition-state setup from anywhere (the right-click menu, search). */
export const openTsGuess = () => window.dispatchEvent(new Event('clausto:tsguess'));

/**
 * Setting up a transition-state search from the two ends of a reaction.
 *
 * Guessing a transition state by hand is the step people give up on. Gaussian's **QST2** does it for you: give it
 * the reactant and the product and it looks for the saddle point between them. The catch is that it reads the two
 * lists of atoms position by position, so they must hold the same atoms in the same order — and nothing tells you
 * when they do not, except a job that runs for an hour and dies.
 *
 * So this checks the pairing first, puts the second structure into the first one's order when it can, shows the
 * bonds that break and form, and writes the input. The slider walks between the two ends; the midpoint is the
 * third structure a **QST3** takes, and is usually a better starting point than anything drawn by hand.
 */
export function TsGuessDialog() {
  const [open, setOpen] = useState(false);
  const mol = useEditor((s) => s.mol);
  const fileName = useEditor((s) => s.fileName);
  const tabs = useEditor((s) => s.tabs);
  const active = useEditor((s) => s.activeTab);
  const others = tabs.filter((t) => t.id !== active);
  const [against, setAgainst] = useState<number | null>(null);
  const [reordered, setReordered] = useState(false);
  const [t, setT] = useState(0);
  /** The geometry this tab held when the dialog opened, kept by reference so putting it back counts as no edit. */
  const original = useRef<Vec3[] | null>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('clausto:tsguess', show);
    return () => window.removeEventListener('clausto:tsguess', show);
  }, []);
  useEffect(() => {
    if (!open) return;
    original.current = useEditor.getState().mol.atoms.map((a) => a.position);
    setT(0);
    setReordered(false);
  }, [open]);
  useEffect(() => {
    if (open && (against === null || !others.some((x) => x.id === against))) setAgainst(others[0]?.id ?? null);
  }, [open, others, against]);
  useEffect(() => setReordered(false), [against]);

  const raw = against === null ? null : tabMolecule(against);
  const matched = useMemo(() => (raw && reordered ? matchOrder(mol, raw) : null), [mol, raw, reordered]);
  const product = useMemo(() => (raw && matched ? reorder(raw, matched.order) : raw), [raw, matched]);
  const pairing = useMemo(() => (product ? qstPairing(mol, product) : null), [mol, product]);
  const ready = pairing?.problem === null;
  const bonds = useMemo(() => (ready && product ? changingBonds(mol, product, { limit: 8 }) : []), [ready, mol, product]);
  const apart = useMemo(() => (ready && product ? endsApart(mol, product) : Number.NaN), [ready, mol, product]);
  const productName = others.find((x) => x.id === against)?.fileName ?? '';

  // walking the slider only shows a geometry: it adds no undo step, and closing puts the original back
  const showAt = (next: number) => {
    setT(next);
    if (!product) return;
    const path = interpolate(mol, product, next);
    if (path) useEditor.getState().showGeometry(path, next === 0 ? 'Back at the reactant' : `${(next * 100).toFixed(0)}% of the way to the product`);
  };
  const close = (next: boolean) => {
    if (!next && original.current && t !== 0) useEditor.getState().showGeometry(original.current, 'Back to the structure you started from');
    setOpen(next);
  };

  /** The reactant as it was when the dialog opened: the slider must not feed its own preview back into the input. */
  const reactant = (): Molecule => {
    const was = original.current;
    return was && was.length === mol.atoms.length ? { ...mol, atoms: mol.atoms.map((a, i) => ({ ...a, position: was[i] })) } : mol;
  };

  const withJob = (m: Molecule, route: string, title: string): Molecule => ({ ...m, job: { ...m.job, route, title } });

  /** The structure `t` of the way across, built on the geometry the dialog opened with rather than on the preview. */
  const guessAt = (start: Molecule, at: number): Molecule | null => {
    if (!product) return null;
    const path = interpolate(start, product, at);
    return path && { ...start, atoms: start.atoms.map((a, i) => ({ ...a, position: path[i] })) };
  };

  const write = (kind: 'qst2' | 'qst3' | 'ts') => {
    if (!product) return;
    const start = reactant();
    const name = `${baseName(fileName)}-${kind}`;
    const base = baseName(fileName);
    const other = baseName(productName) || 'product';
    const at = t || 0.5;
    const pct = (at * 100).toFixed(0);
    if (kind === 'ts') {
      // one structure, so it goes into a tab like any other new input and can be saved from there
      const guess = guessAt(start, at);
      if (!guess) return;
      const route = retargetRoute(start.job.route, 'opt=(ts,calcfc,noeigentest) freq');
      const title = `${base} to ${other}: transition state from the ${pct}% geometry`;
      // put the view back first: opening a tab moves away from this one, and the preview must not be left on it
      if (original.current && t !== 0) useEditor.getState().showGeometry(original.current);
      setT(0);
      setOpen(false);
      useEditor.getState().say(openInputs([{ mol: withJob(guess, route, title), fileName: `${name}.gjf`, what: `a transition-state search from the geometry ${pct}% of the way across` }]));
      return;
    }
    const route = retargetRoute(start.job.route, `opt=${kind} freq`);
    const blocks: Molecule[] = [withJob({ ...start, job: { ...start.job, trailing: '' } }, route, `${base}: reactant`), withJob({ ...product, job: { ...start.job, trailing: '' } }, route, `${other}: product`)];
    if (kind === 'qst3') {
      const guess = guessAt(start, at);
      if (guess) blocks.push(withJob({ ...guess, job: { ...start.job, trailing: '' } }, route, `${base} to ${other}: transition-state guess (${pct}% of the way across)`));
    }
    const text = writeGaussianInputs(blocks);
    // a QST input holds more than one structure, which a tab cannot, so it is saved straight out and copied as well
    copy(text, `the ${kind.toUpperCase()} input`);
    void saveFile(`${name}.gjf`, text).then((said) => useEditor.getState().say(`${said}. ${blocks.length} structures under one ${kind.toUpperCase()} route line, and the same text is on the clipboard.`));
  };

  const fix = () => {
    const m = raw && matchOrder(mol, raw);
    if (!m) {
      useEditor.getState().say('These two cannot be paired up: they are not the same atoms.');
      return;
    }
    setReordered(true);
    useEditor.getState().say(`Put ${productName} into this tab's atom order; the furthest an atom had to travel to find its partner was ${m.worst.toFixed(2)} Å. Check the pairing before you run it.`);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[min(90vh,720px)] max-w-xl flex-col gap-0 overflow-hidden p-0" aria-describedby="ts-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <MountainIcon className="size-4 text-primary" /> Guess a transition state
          </DialogTitle>
          <DialogDescription id="ts-desc" className="mt-1 text-xs">
            Give Gaussian the two ends of the reaction and let it find the saddle point between them. It reads the two lists of atoms position by position, so they have to hold the same atoms in the same order; this checks that first.
          </DialogDescription>
        </div>
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="tsguess-body">
          {!others.length ? (
            <p className="small text-amber-500" id="ts-none">
              Open the other end of the reaction in a second tab, then come back. This tab is the reactant.
            </p>
          ) : (
            <>
              <div className="row-inline">
                <label htmlFor="ts-against">Product</label>
                <select id="ts-against" value={against ?? ''} onChange={(e) => setAgainst(+e.target.value)}>
                  {others.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.fileName}
                    </option>
                  ))}
                </select>
              </div>
              <p className={`small ${ready ? 'muted' : 'text-amber-500'}`} id="ts-pairing">
                {pairing?.say ?? 'Nothing to compare with.'}
                {ready && Number.isFinite(apart) && ` The two ends are ${apart.toFixed(2)} Å apart (RMSD).`}
              </p>
              {pairing?.problem === 'order' && (
                <button type="button" id="ts-fix-order" className="chip-primary" onClick={fix}>
                  Put {productName} into this tab&rsquo;s order
                </button>
              )}
              {reordered && (
                <p className="muted small" id="ts-reordered">
                  Reordered by pairing each atom with the nearest free one of the same element. That is a guess: two atoms of the same element that swap places over the reaction can be paired the wrong way round, so look at the bonds below
                  and make sure they are the ones you expect to change.
                </p>
              )}
              {ready && (
                <>
                  <div className="row-inline">
                    <label htmlFor="ts-t">Along the path</label>
                    <input id="ts-t" type="range" min={0} max={1} step={0.05} value={t} onChange={(e) => showAt(+e.target.value)} />
                    <span className="small tabular-nums" id="ts-t-value">
                      {(t * 100).toFixed(0)}%
                    </span>
                  </div>
                  <p className="muted small">Only shown in the view, never saved: the slider adds no undo step, and closing this puts your structure back. 50% is the guess a QST3 takes.</p>
                  {bonds.length > 0 ? (
                    <table className="conf-table" id="ts-bonds">
                      <thead>
                        <tr>
                          <th>Bond</th>
                          <th title="Length in the reactant">Before</th>
                          <th title="Length in the product">After</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {bonds.map((b) => (
                          <tr key={`${b.i}-${b.j}`} onClick={() => useEditor.getState().setSelection([b.i, b.j])} title="Click to select these two atoms">
                            <td>
                              {atomLabel(mol, b.i)}&ndash;{atomLabel(mol, b.j)}
                            </td>
                            <td>{b.from.toFixed(2)}</td>
                            <td>{b.to.toFixed(2)}</td>
                            <td className={b.kind === 'breaks' ? 'text-amber-500' : b.kind === 'forms' ? 'good-text' : 'muted'}>{b.kind}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="small text-amber-500" id="ts-nobonds">
                      No bond breaks or forms between these two. Either they are the same structure, or the difference is only a conformational change, which has no transition state worth searching for this way.
                    </p>
                  )}
                  <div className="chips">
                    <button type="button" id="ts-qst2" onClick={() => write('qst2')} title="Reactant and product under one opt=qst2 route line: Gaussian builds its own guess and optimizes to the saddle point between them">
                      Write the QST2 input
                    </button>
                    <button type="button" id="ts-qst3" onClick={() => write('qst3')} title="Reactant, product and the geometry on the slider: QST3 starts from your guess instead of its own, which usually converges faster">
                      QST3, with this guess
                    </button>
                    <button type="button" id="ts-ts" onClick={() => write('ts')} title="Just the geometry on the slider, set to opt=(ts,calcfc): use this when you already trust the guess">
                      opt=ts from this geometry
                    </button>
                  </div>
                  <p className="muted small">
                    Whichever you run, check the result has exactly one imaginary frequency and that it moves the bonds listed above. If it moves something else, the search found a different saddle point, and an IRC from it will say which
                    minima it actually joins.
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
