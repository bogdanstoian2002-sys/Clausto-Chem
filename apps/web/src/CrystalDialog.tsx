import { useEffect, useState } from 'react';
import { BoxIcon, InfoIcon } from 'lucide-react';
import { cellVolume, packedAtomCount, packedCells, type CrystalReading } from '@clausto/io';
import { useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';

let held: { name: string; read: CrystalReading } | null = null;

/** Hold the crystal a file was read as, and show what it holds. Called when a .cif is opened. */
export function showCrystal(name: string, read: CrystalReading) {
  held = { name, read };
  window.dispatchEvent(new Event('clausto:crystal'));
}

/** Open the panel again for the crystal file that is open (the job panel, search). */
export const openCrystal = () => window.dispatchEvent(new Event('clausto:crystal'));

export const haveCrystal = () => !!held;

type Which = 'molecule' | 'cell' | 'asymmetric' | 2 | 3;

/** Past this many atoms the view crawls, and a packing diagram nobody can turn is no use. */
const TOO_MANY = 12000;

/**
 * What a crystal file holds, and which part of it you wanted.
 *
 * A `.cif` is not a molecule. It is a box, a list of symmetry operations, and the few atoms the rest are
 * generated from, and three different things can reasonably be taken out of it: the molecule (to calculate
 * on), the unit cell (to look at how the molecules pack), or exactly what the file lists (to see what was
 * deposited). Clausto opens the molecule, because that is what somebody opening their own crystal structure in
 * a modelling program is after, and this panel offers the other two.
 *
 * It also says what it had to do to get there, because a structure that was quietly changed is worse than one
 * that refused to open: sites left out for disorder, missing hydrogens, a structure that turned out to be a
 * framework rather than molecules, and whether the cell it built adds up to the formula the file states.
 */
export function CrystalDialog() {
  const [open, setOpen] = useState(false);
  const [which, setWhich] = useState<Which>('molecule');
  const [, setTick] = useState(0);

  useEffect(() => {
    const show = () => {
      setWhich('molecule');
      setTick((t) => t + 1);
      setOpen(true);
    };
    window.addEventListener('clausto:crystal', show);
    return () => window.removeEventListener('clausto:crystal', show);
  }, []);

  const name = held?.name ?? '';
  const read = held?.read;
  const crystal = read?.crystal;
  const cell = crystal?.cell;
  const volume = cell ? cellVolume(cell) : 0;
  const noHydrogens = !!read && !read.cell.atoms.some((a) => a.element === 'H');

  const choose = (w: Which) => {
    if (!read) return;
    setWhich(w);
    const mol = typeof w === 'number' ? packedCells(read, w) : w === 'cell' ? read.cell : w === 'asymmetric' ? read.asymmetric : read.molecule;
    useEditor.getState().load(mol, name);
  };

  const num = (v: number) => v.toFixed(4).replace(/\.?0+$/, '');

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(90vh,800px)] max-w-xl flex-col gap-0 overflow-hidden p-0" aria-describedby="crystal-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <BoxIcon className="size-4 text-primary" /> {crystal?.name ? `${crystal.name}: a crystal structure` : 'A crystal structure'}
          </DialogTitle>
          <DialogDescription id="crystal-desc" className="mt-1 text-xs">
            A crystal file is a box, its symmetry, and the few atoms the rest are generated from. Clausto has taken one whole molecule out of it, following the bonds through the walls of the box where the molecule crosses
            them; the unit cell and the atoms as the file lists them are here too.
          </DialogDescription>
        </div>
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="crystal-body">
          {!read || !cell ? (
            <p className="small muted" id="crystal-none">
              No crystal file is open. Open a <code>.cif</code> from a structure determination and this is where it lands.
            </p>
          ) : (
            <>
              <table className="conf-table" id="crystal-cell">
                <tbody>
                  <tr>
                    <th>Space group</th>
                    <td>{crystal?.spaceGroup || 'not stated'}</td>
                    <th>Operations</th>
                    <td>{crystal?.operations.length}</td>
                  </tr>
                  <tr>
                    <th>a, b, c (&Aring;)</th>
                    <td>
                      {num(cell.a)}, {num(cell.b)}, {num(cell.c)}
                    </td>
                    <th>Volume (&Aring;&sup3;)</th>
                    <td>{volume.toFixed(1)}</td>
                  </tr>
                  <tr>
                    <th>&alpha;, &beta;, &gamma; (&deg;)</th>
                    <td>
                      {num(cell.alpha)}, {num(cell.beta)}, {num(cell.gamma)}
                    </td>
                    <th>Z</th>
                    <td>{crystal?.z ?? 'not stated'}</td>
                  </tr>
                </tbody>
              </table>

              <div className="chips" id="crystal-choices">
                <button type="button" id="crystal-molecule" className={which === 'molecule' ? 'chip-primary' : undefined} disabled={read.extended} onClick={() => choose('molecule')} title="One whole molecule, grown across the walls of the box">
                  {read.extended ? 'No single molecule' : `One molecule (${read.molecule.atoms.length} atoms)`}
                </button>
                <button type="button" id="crystal-cell-btn" className={which === 'cell' ? 'chip-primary' : undefined} onClick={() => choose('cell')} title="Everything in one unit cell, each molecule whole">
                  The unit cell ({read.check.molecules ? `${read.check.molecules} molecule${read.check.molecules === 1 ? '' : 's'}, ` : ''}
                  {read.cell.atoms.length} atoms)
                </button>
                <button type="button" id="crystal-asymmetric" className={which === 'asymmetric' ? 'chip-primary' : undefined} onClick={() => choose('asymmetric')} title="Exactly the atoms the file lists, with no symmetry applied">
                  What the file lists ({read.asymmetric.atoms.length} atoms)
                </button>
              </div>

              <div className="chips" id="crystal-packing">
                <span className="muted small self-center">How they pack:</span>
                {([2, 3] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    id={`crystal-pack-${k}`}
                    className={which === k ? 'chip-primary' : undefined}
                    disabled={packedAtomCount(read, k) > TOO_MANY}
                    onClick={() => choose(k)}
                    title={`${k} × ${k} × ${k} unit cells side by side, which is where stacking, chains and layers become visible`}
                  >
                    {k} × {k} × {k} cells ({packedAtomCount(read, k).toLocaleString()} atoms)
                  </button>
                ))}
              </div>

              <p className="muted small" id="crystal-check">
                {read.check.agrees === true ? (
                  <>
                    The cell came out as <strong>{read.check.formula}</strong>, which is {crystal?.z} &times; {crystal?.formula} &mdash; what the file says it holds. That is the check that the symmetry was applied the way the
                    file meant it.
                  </>
                ) : read.check.agrees === false ? (
                  <>
                    The cell came out as <strong>{read.check.formula}</strong>, and the file says it should hold {read.check.expected}. Check the structure before you trust it.
                  </>
                ) : (
                  <>
                    The cell came out as <strong>{read.check.formula}</strong>. The file does not state both a formula and a Z, so there is nothing to check that against.
                  </>
                )}
              </p>

              {read.notes.length > 0 && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3" id="crystal-notes">
                  <p className="small mb-1.5 flex items-center gap-1.5 font-medium text-amber-500">
                    <InfoIcon className="size-3.5" /> What had to be done to read it
                  </p>
                  <ul className="small muted list-disc space-y-1 pl-4">
                    {read.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}

              {noHydrogens && (
                <div className="chips">
                  <button
                    type="button"
                    id="crystal-hydrogens"
                    onClick={() => {
                      useEditor.getState().addHydrogens();
                      setOpen(false);
                    }}
                    title="Add the hydrogens the structure determination could not see"
                  >
                    Add the missing hydrogens
                  </button>
                </div>
              )}

              <p className="muted small flex gap-1.5">
                <InfoIcon className="mt-px size-3.5 shrink-0" />
                The box is drawn around the structure, with a, b and c labelled (View &rsaquo; Unit cell turns it off). A crystal geometry is the molecule as it sits in the crystal, which is not quite the molecule on its
                own: the packing bends it, and X-ray hydrogen positions are placed rather than measured. It is the best starting point there is for an optimization, and not an answer by itself.
              </p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
