import { useEffect, useMemo, useState } from 'react';
import { InfoIcon, ListTreeIcon } from 'lucide-react';
import { writeGaussianInput } from '@clausto/io';
import { useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { baseName } from './modeTools';
import { copy } from './clipboard';
import { saveFile } from './save';

/** Open the Z-matrix view from anywhere (the job panel, search). */
export const openZMatrix = () => window.dispatchEvent(new Event('clausto:zmatrix'));

/**
 * The structure written as lengths, angles and dihedrals instead of coordinates.
 *
 * Clausto reads a Z-matrix; this is the other direction, and it is the harder one. A Z-matrix needs, for every
 * atom, three atoms already written down that are *not* in a straight line, and choosing them is the whole job:
 * bonded atoms first, so that the numbers in the file are the bond lengths and angles a chemist would name, and
 * among those the ones furthest from a straight line, because an angle measured on three nearly collinear atoms
 * has no meaningful digits left.
 *
 * Why anybody wants one: to change a single coordinate by hand (a dihedral by ten degrees, a bond by a tenth of
 * an angstrom) without touching the rest of the molecule, which is exactly what the named form is for; and
 * because plenty of workflows, inputs and supervisors still expect one.
 *
 * A linear molecule cannot be written without a dummy atom, and Clausto does not invent atoms, so it says so
 * and names the atom it got stuck on.
 */
export function ZMatrixDialog() {
  const [open, setOpen] = useState(false);
  const [named, setNamed] = useState(true);
  const mol = useEditor((s) => s.mol);
  const fileName = useEditor((s) => s.fileName);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('clausto:zmatrix', show);
    return () => window.removeEventListener('clausto:zmatrix', show);
  }, []);

  // JSX children are evaluated while the dialog is closed, so this always has to come out a string
  const { text, problem } = useMemo(() => {
    if (!mol.atoms.length) return { text: '', problem: '' };
    try {
      return { text: writeGaussianInput(mol, { zmatrix: named ? 'variables' : 'numbers' }), problem: '' };
    } catch (e) {
      return { text: '', problem: e instanceof Error ? e.message : String(e) };
    }
  }, [mol, named]);

  const n = mol.atoms.length;
  const name = `${baseName(fileName)}-zmat.gjf`;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(90vh,780px)] max-w-2xl flex-col gap-0 overflow-hidden p-0" aria-describedby="zmat-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <ListTreeIcon className="size-4 text-primary" /> The same molecule as a Z-matrix
          </DialogTitle>
          <DialogDescription id="zmat-desc" className="mt-1 text-xs">
            Each atom placed from three atoms above it by a bond length, an angle and a dihedral &mdash; the form an input from a textbook or an old paper is written in, and the one to hand somebody who is going to change a
            single coordinate by hand.
          </DialogDescription>
        </div>
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="zmat-body">
          {!n ? (
            <p className="small text-amber-500" id="zmat-none">
              There is nothing to write yet. Build or open a structure first.
            </p>
          ) : problem ? (
            <p className="small text-amber-500" id="zmat-problem">
              {problem}
            </p>
          ) : (
            <>
              <div className="chips">
                <button type="button" id="zmat-named" className={named ? 'chip-primary' : undefined} aria-pressed={named} onClick={() => setNamed(true)} title="Every value named, with the numbers in a block below">
                  Named values
                </button>
                <button type="button" id="zmat-numbers" className={named ? undefined : 'chip-primary'} aria-pressed={!named} onClick={() => setNamed(false)} title="The numbers written in the rows themselves">
                  Plain numbers
                </button>
                <span className="muted small ml-1 self-center">
                  {n} atoms: {n - 1} length{n - 1 === 1 ? '' : 's'}
                  {n > 2 ? `, ${n - 2} angle${n - 2 === 1 ? '' : 's'}` : ''}
                  {n > 3 ? `, ${n - 3} dihedral${n - 3 === 1 ? '' : 's'}` : ''}
                </span>
              </div>
              <pre className="max-h-80 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed" id="zmat-text">
                {text}
              </pre>
              <div className="chips">
                <button type="button" id="zmat-copy" onClick={() => copy(text, 'the Z-matrix input')} title="Copy the whole input, to paste into a .gjf on the cluster">
                  Copy the input
                </button>
                <button
                  type="button"
                  id="zmat-save"
                  onClick={() => {
                    void saveFile(name, text).then((said) => useEditor.getState().say(said));
                    setOpen(false);
                  }}
                  title="Save it as a Gaussian input whose geometry is a Z-matrix"
                >
                  Save {name}
                </button>
              </div>
              <p className="muted small flex gap-1.5">
                <InfoIcon className="mt-px size-3.5 shrink-0" />
                {named
                  ? 'Each value has a name and its number is in the block at the bottom, so changing one coordinate means changing one line. Using the same name twice is how two bond lengths get optimized as one, and moving a line under Constants: is how a coordinate is held fixed.'
                  : 'The numbers are in the rows, which is the shorter form to read. Switch to named values if anyone is going to edit a coordinate, scan one, or hold one fixed.'}
              </p>
              <p className="muted small">
                The references are the atoms each one is bonded to wherever possible, so the numbers are the bond lengths and angles of the molecule and not arbitrary distances. Opening this file again puts the first atom at the
                origin and the second along an axis, so the coordinates will not match the ones here &mdash; the same molecule in its own orientation. Frozen atoms and ONIOM layers cannot be carried into a Z-matrix, and
                Clausto says so rather than dropping them.
              </p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
