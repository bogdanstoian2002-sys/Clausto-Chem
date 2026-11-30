import { useEffect, useMemo, useState } from 'react';
import { InfoIcon, SquareTerminalIcon } from 'lucide-react';
import { writeOrcaInput } from '@clausto/io';
import { useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { baseName } from './modeTools';
import { copy } from './clipboard';
import { saveFile } from './save';

/** Open the ORCA translation from anywhere (the job panel, search). */
export const openOrca = () => window.dispatchEvent(new Event('clausto:orca'));

/**
 * The same calculation, written for ORCA.
 *
 * Gaussian costs money and ORCA does not, so a great many groups run both, and people spend afternoons
 * translating one input into the other. The chemistry is identical; the file is not. The trap is that ORCA counts
 * atoms from 0 where Gaussian counts from 1, so a frozen atom or a scanned bond copied across by hand ends up on
 * the wrong atom and the job quietly optimizes something else.
 *
 * This writes the ORCA input and, just as importantly, lists what it could not carry over. A translation that
 * silently drops a solvent model is worse than no translation, so the notes are on screen next to the file.
 */
export function OrcaDialog() {
  const [open, setOpen] = useState(false);
  const mol = useEditor((s) => s.mol);
  const fileName = useEditor((s) => s.fileName);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('clausto:orca', show);
    return () => window.removeEventListener('clausto:orca', show);
  }, []);

  const { text, notes } = useMemo(() => (open ? writeOrcaInput(mol) : { text: '', notes: [] }), [open, mol]);
  const name = `${baseName(fileName)}.inp`;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(90vh,760px)] max-w-2xl flex-col gap-0 overflow-hidden p-0" aria-describedby="orca-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <SquareTerminalIcon className="size-4 text-primary" /> Run this in ORCA instead
          </DialogTitle>
          <DialogDescription id="orca-desc" className="mt-1 text-xs">
            The same calculation, written as an ORCA input. ORCA numbers atoms from 0 and Gaussian from 1, so every frozen atom, constraint and scanned bond has been shifted; that one-off is the usual reason a hand-translated job
            optimizes the wrong thing.
          </DialogDescription>
        </div>
        <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto p-4" id="orca-body">
          {!mol.atoms.length ? (
            <p className="small text-amber-500" id="orca-none">
              There is nothing to write yet. Build or open a structure first.
            </p>
          ) : (
            <>
              <pre className="max-h-80 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed" id="orca-text">
                {text}
              </pre>
              {notes.length > 0 && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3" id="orca-notes">
                  <p className="small mb-1.5 flex items-center gap-1.5 font-medium text-amber-500">
                    <InfoIcon className="size-3.5" /> What did not come across, or only roughly
                  </p>
                  <ul className="small muted list-disc space-y-1 pl-4">
                    {notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="chips">
                <button type="button" id="orca-copy" onClick={() => copy(text, 'the ORCA input')} title="Copy the whole .inp, to paste into a file on the cluster">
                  Copy the input
                </button>
                <button
                  type="button"
                  id="orca-save"
                  onClick={() => {
                    void saveFile(name, text).then((said) => useEditor.getState().say(said));
                    setOpen(false);
                  }}
                  title="Save it as an ORCA .inp file"
                >
                  Save {name}
                </button>
              </div>
              <p className="muted small">
                Run it with <code>orca {name} &gt; {baseName(fileName)}.out</code>, giving ORCA its full path, which is how it finds its own parallel binaries. Clausto does not read ORCA&rsquo;s output, but it does read the
                geometry files ORCA leaves beside it: open <code>{baseName(fileName)}.xyz</code> for the final structure, or <code>{baseName(fileName)}_trj.xyz</code> to walk the whole optimization on the step slider.
              </p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
