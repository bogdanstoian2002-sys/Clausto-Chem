import { moleculeFromSmilesText, useEditor } from '@clausto/viewport';
import { type Molecule, extractAtoms, formula } from '@clausto/core';
import { looksLikeSmiles, parseAtomsText, writeXyz } from '@clausto/io';
import { copyText } from './clipboard';

/** What was last copied in Clausto: pasting it here keeps bonds, bond orders and groups exactly. */
let clip: { piece: Molecule; text: string } | null = null;

const typing = () => !!(document.activeElement as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable=true],[cmdk-input]');
const textSelected = () => {
  const s = window.getSelection();
  return !!s && !s.isCollapsed && s.toString().trim() !== '';
};
const dialogOpen = () => !!document.querySelector('[role=dialog][data-state=open],[role=alertdialog][data-state=open]');
const plural = (n: number) => `${n} atom${n === 1 ? '' : 's'}`;

/** Copy the selected atoms (all of them when nothing is selected): for Clausto, and as .xyz text for other programs. */
function take(cut: boolean): { piece: Molecule; text: string } | null {
  const st = useEditor.getState();
  if (cut && !st.selection.length) {
    st.say('Select atoms to cut first');
    return null;
  }
  const indices = st.selection.length ? st.selection : st.mol.atoms.map((_, i) => i);
  if (!indices.length) return null;
  const piece = extractAtoms(st.mol, indices);
  clip = { piece, text: writeXyz(piece, `Copied from ${st.fileName} in Clausto`) };
  if (cut) st.deleteSelected();
  st.say(`${cut ? 'Cut' : 'Copied'} ${plural(piece.atoms.length)}: Ctrl+V pastes them here or in another tab (other programs get .xyz text)`);
  return clip;
}

/** Paste: atoms copied in Clausto, or atoms read from text copied elsewhere (.xyz, Gaussian input, MOL, coordinate lines). */
export function pasteText(text: string | null) {
  const st = useEditor.getState();
  if (clip && (!text?.trim() || text.trim() === clip.text.trim())) return st.pasteAtoms(clip.piece);
  const mol = text ? parseAtomsText(text) : null;
  if (mol) return st.pasteAtoms(mol, { message: `Pasted ${plural(mol.atoms.length)} from the clipboard text (selected: G moves them)` });
  // no atoms in the text, but a SMILES is a structure too: copying one out of a paper and pressing Ctrl+V should
  // build it. Only once everything else has failed, and the message always says a SMILES is what it took it for.
  if (text && looksLikeSmiles(text)) {
    void buildPastedSmiles(text.trim());
    return [];
  }
  st.say(text?.trim() ? 'The clipboard holds text without atoms. Copy atoms (Ctrl+C), or .xyz / Gaussian input text from another program.' : 'Nothing to paste: copy atoms first (Ctrl+C)');
  return [];
}

/** Menu and search versions (no keyboard event to carry the clipboard). */
export async function copyAtoms(cut = false) {
  const c = take(cut);
  if (c) await copyText(c.text).catch(() => false);
}
export async function pasteAtoms() {
  let text: string | null = null;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    /* reading the clipboard was refused: paste what was copied in Clausto */
  }
  pasteText(text);
}

/** Ctrl+C / Ctrl+X / Ctrl+V on the 3D view and panels (not while typing in a field or copying page text). */
export function watchCopyPaste(): () => void {
  const onCopy = (cut: boolean) => (e: ClipboardEvent) => {
    if (typing() || textSelected() || dialogOpen() || useEditor.getState().transform || useEditor.getState().drawing != null) return;
    const c = take(cut);
    if (!c) return;
    e.clipboardData?.setData('text/plain', c.text);
    e.preventDefault();
  };
  const onPaste = (e: ClipboardEvent) => {
    if (typing() || dialogOpen() || useEditor.getState().transform || useEditor.getState().drawing != null) return;
    e.preventDefault();
    pasteText(e.clipboardData?.getData('text/plain') ?? null);
  };
  const copy = onCopy(false);
  const cut = onCopy(true);
  document.addEventListener('copy', copy);
  document.addEventListener('cut', cut);
  document.addEventListener('paste', onPaste);
  return () => {
    document.removeEventListener('copy', copy);
    document.removeEventListener('cut', cut);
    document.removeEventListener('paste', onPaste);
  };
}

/**
 * A pasted SMILES, built in the background: finding a 3D shape needs the chemistry engine, which loads on demand,
 * so this cannot happen inside the paste itself. It lands as its own tab, like any other molecule that is opened.
 */
async function buildPastedSmiles(smiles: string) {
  const st = useEditor.getState();
  st.say(`Reading "${smiles}" as a SMILES and building it\u2026`);
  try {
    const { mol } = await moleculeFromSmilesText(smiles);
    const name = formula(mol, mol.atoms.map((_, i) => i));
    useEditor.getState().load(mol, `${name}.gjf`, { replace: false });
    useEditor.getState().say(`Built ${name} from the SMILES on the clipboard. A force-field shape to start from: optimize it before trusting any number.`);
  } catch (e) {
    useEditor.getState().say(`The clipboard holds text without atoms, and it is not a SMILES either: ${(e as Error).message}`);
  }
}
