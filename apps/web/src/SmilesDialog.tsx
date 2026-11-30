import { useEffect, useState } from 'react';
import { InfoIcon, TypeIcon } from 'lucide-react';
import { formula } from '@clausto/core';
import { moleculeFromSmilesText, useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';

/** Open the SMILES builder from anywhere (the File menu, search, a pasted SMILES). */
export const openSmiles = (text = '') => window.dispatchEvent(new CustomEvent('clausto:smiles', { detail: text }));

/**
 * Building a molecule by typing what it is.
 *
 * Drawing a molecule atom by atom is the slowest way to start, and most of the time the structure is already a
 * line of text somewhere: in the paper, in the supplementary information, in the catalogue entry. Typing
 * `CC(=O)Oc1ccccc1C(=O)O` should be the whole of building aspirin.
 *
 * What comes back is a force-field shape, not an optimized geometry, and the dialog says so every time: it is
 * where a calculation starts, not something to quote a number from.
 */
const EXAMPLES: [string, string][] = [
  ['CCO', 'ethanol'],
  ['CC(=O)Oc1ccccc1C(=O)O', 'aspirin'],
  ['c1ccc2c(c1)cccc2', 'naphthalene'],
  ['C[C@@H](N)C(=O)O', 'L-alanine'],
  ['CN1C=NC2=C1C(=O)N(C(=O)N2C)C', 'caffeine'],
];

export function SmilesDialog() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);

  useEffect(() => {
    const show = (e: Event) => {
      const given = (e as CustomEvent<string>).detail ?? '';
      if (given) setText(given);
      setError(null);
      setNotes([]);
      setOpen(true);
    };
    window.addEventListener('clausto:smiles', show);
    return () => window.removeEventListener('clausto:smiles', show);
  }, []);

  const build = async () => {
    const smiles = text.trim();
    if (!smiles || busy) return;
    setBusy(true);
    setError(null);
    setNotes([]);
    try {
      const { mol, notes: said } = await moleculeFromSmilesText(smiles);
      const name = formula(mol, mol.atoms.map((_, i) => i));
      const s = useEditor.getState();
      s.setMode(null);
      s.load(mol, `${name}.gjf`, { replace: false });
      s.say(`Built ${name} from ${smiles}. A force-field shape to start from: optimize it before trusting any number.`);
      setNotes(said);
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg gap-0 p-0" aria-describedby="smiles-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <TypeIcon className="size-4 text-primary" /> Build from a SMILES
          </DialogTitle>
          <DialogDescription id="smiles-desc" className="mt-1 text-xs">
            Paste the line of text the structure already exists as, and Clausto adds the hydrogens, finds a 3D shape and cleans it with MMFF94s. It opens in a new tab.
          </DialogDescription>
        </div>
        <div className="panel space-y-3 p-4" id="smiles-body">
          <label htmlFor="smiles-input" className="sr-only">
            SMILES
          </label>
          <input
            id="smiles-input"
            value={text}
            autoFocus
            spellCheck={false}
            placeholder="CC(=O)Oc1ccccc1C(=O)O"
            className="w-full font-mono"
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && void build()}
          />
          {error && (
            <p className="small text-amber-500" id="smiles-error">
              {error}
            </p>
          )}
          {notes.length > 0 && (
            <ul className="muted small list-disc space-y-1 pl-4" id="smiles-notes">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <div className="chips">
            <button type="button" id="smiles-build" className="chip-primary" disabled={!text.trim() || busy} onClick={() => void build()}>
              {busy ? 'Building…' : 'Build it'}
            </button>
          </div>
          <div>
            <p className="muted small mb-1.5">Or try one of these:</p>
            <div className="chips" id="smiles-examples">
              {EXAMPLES.map(([s, name]) => (
                <button key={s} type="button" className="small" title={s} onClick={() => (setText(s), setError(null))}>
                  {name}
                </button>
              ))}
            </div>
          </div>
          <p className="muted small flex gap-1.5">
            <InfoIcon className="mt-px size-3.5 shrink-0" />
            SMILES is a graph: it says what is bonded to what and nothing about where anything is. The shape you get is a reasonable starting point for an optimization, never an answer in itself.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
