import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { MoleculePreview, chemistryModules, moleculeFromSmilesText, smilesOfMolecule, useEditor } from '@clausto/viewport';
import { formula as formula3d, type Molecule } from '@clausto/core';
import { BoxIcon, PenToolIcon, XIcon } from 'lucide-react';
import { useDraw } from './store';
import { structures, formulaOf } from './model';
import { movingIds } from './hit';
import { drawingFromSmiles, smilesOfDrawing } from './ocl';
import { drawingSvg } from './render';
import { drawFromThreeD, toThreeD } from './actions';

/**
 * 2D and 3D in the same space. In a drawing tab, a 3D view beside the paper shows the structure being drawn as a
 * molecule, rebuilt as you draw. In a molecule tab, a 2D view beside the 3D one shows the molecule as a journal
 * structure, redrawn as you build. Either one opens in a tab of its own with one press.
 */
export const useSideViews = create<{ draw3d: boolean; flat2d: boolean; set: (p: Partial<{ draw3d: boolean; flat2d: boolean }>) => void }>((set) => ({
  draw3d: false,
  flat2d: false,
  set: (p) => {
    set(p);
    // the 3D view just got narrower or wider: fit the molecule again once it has its new size
    if ('flat2d' in p) setTimeout(() => useEditor.getState().requestFrame(), 150);
  },
}));

/** Wait until `value` has stood still for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** The 3D view beside the paper (drawing tabs). */
export function Draw3dPane() {
  const doc = useDraw((s) => s.doc);
  const selection = useDraw((s) => s.selection);
  const style = useEditor((s) => s.style);
  const list = useMemo(() => structures(doc), [doc]);
  const [pick, setPick] = useState(0);
  // the selected structure if there is one, else the one picked in the list
  const fromSelection = useMemo(() => {
    if (!selection.length) return null;
    const sel = movingIds(doc, selection);
    const hit = list.filter((s) => s.some((i) => sel.has(i)));
    return hit.length ? hit.flat() : null;
  }, [doc, selection, list]);
  const ids = fromSelection ?? list[Math.min(pick, list.length - 1)] ?? [];
  const key = useSettled(JSON.stringify([ids, doc.atoms.length, doc.bonds.length, ids.length ? doc : 0]), 450);
  const [mol, setMol] = useState<Molecule | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    let alive = true;
    if (!ids.length) {
      setMol(null);
      setNote('Draw a structure: it shows up here in 3D as you draw.');
      return;
    }
    void (async () => {
      try {
        const { OCL } = await chemistryModules();
        const r = smilesOfDrawing(OCL, useDraw.getState().doc, ids);
        if (!r.smiles.length) {
          if (alive) {
            setMol(null);
            setNote(r.problems.length ? `${r.problems.join(', ')} ${r.problems.length === 1 ? 'is a placeholder' : 'are placeholders'}: swap it for an element or a group to see it in 3D.` : 'Nothing to build yet.');
          }
          return;
        }
        const built = await moleculeFromSmilesText(r.smiles.join('.'));
        if (alive) {
          setMol(built.mol);
          setNote('');
        }
      } catch (e) {
        if (alive) setNote(`Can't build this in 3D yet: ${(e as Error).message}`);
      }
    })();
    return () => {
      alive = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="split-pane draw-3d-pane" id="draw-3d-pane" aria-label="The drawing in 3D">
      <div className="split-head">
        <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {list.length > 1 && !fromSelection ? (
          <select aria-label="Structure shown in 3D" value={Math.min(pick, list.length - 1)} onChange={(e) => setPick(+e.target.value)}>
            {list.map((s, i) => (
              <option key={i} value={i}>
                {numberOf(doc, s) ?? `Structure ${i + 1}`} · {formulaOf(doc, s).formula}
              </option>
            ))}
          </select>
        ) : (
          <b className="truncate">{mol ? formula3d(mol, mol.atoms.map((_, i) => i)) : 'In 3D'}</b>
        )}
        <span className="muted truncate">{fromSelection ? 'the selection' : 'live'}</span>
        <button type="button" className="split-btn ml-auto" onClick={() => void toThreeD()} title="Open it in a 3D tab of its own, to edit and calculate" aria-label="Open in a 3D tab" id="draw-3d-pane-open">
          <BoxIcon className="size-3.5" />
        </button>
        <button type="button" className="split-btn" onClick={() => useSideViews.getState().set({ draw3d: false })} title="Close the 3D view" aria-label="Close the 3D view">
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="split-canvas">
        {mol ? <MoleculePreview mol={mol} style={style} frameKey={key} /> : <p className="muted grid h-full place-items-center p-6 text-center text-sm">{note || 'Building it in 3D…'}</p>}
      </div>
      {mol && <span className="split-hint">A force-field shape · turn and zoom with the mouse</span>}
    </section>
  );
}

const numberOf = (d: ReturnType<typeof useDraw.getState>['doc'], ids: number[]) => {
  const t = d.texts.find((x) => x.number && ids.includes(x.number.of));
  return t ? `Compound ${t.text}` : null;
};

/** The 2D structure beside the 3D view (molecule tabs). */
export function Flat2dPane() {
  const mol = useEditor((s) => s.mol);
  const settled = useSettled(mol, 400);
  const [svg, setSvg] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    let alive = true;
    if (!settled.atoms.length) {
      setSvg('');
      setNote('Build a molecule: its 2D structure shows up here.');
      return;
    }
    if (settled.atoms.length > 400) {
      setSvg('');
      setNote('Too big to draw as one structure (over 400 atoms).');
      return;
    }
    void (async () => {
      try {
        const smiles = await smilesOfMolecule(settled);
        if (!smiles) throw new Error('the bonds could not be worked out');
        const { OCL } = await chemistryModules();
        const out = drawingSvg(drawingFromSmiles(OCL, smiles), { margin: 8 });
        if (alive) {
          setSvg(out);
          setNote('');
        }
      } catch (e) {
        if (alive) {
          setSvg('');
          setNote(`Can't draw it in 2D: ${(e as Error).message}`);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [settled]);
  return (
    <section className="split-pane flat-2d-pane" id="flat-2d-pane" aria-label="The molecule in 2D">
      <div className="split-head">
        <PenToolIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <b className="truncate">In 2D</b>
        <span className="muted truncate">{mol.atoms.length ? formula3d(mol, mol.atoms.map((_, i) => i)) : 'empty'}</span>
        <button type="button" className="split-btn ml-auto" onClick={() => void drawFromThreeD()} title="Open it as a drawing, to edit and put in a scheme" aria-label="Edit as a drawing" id="flat-2d-edit">
          <PenToolIcon className="size-3.5" />
        </button>
        <button type="button" className="split-btn" onClick={() => useSideViews.getState().set({ flat2d: false })} title="Close the 2D view" aria-label="Close the 2D view" id="flat-2d-close">
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="split-canvas flat-2d-paper">{svg ? <div className="flat-2d-svg" dangerouslySetInnerHTML={{ __html: svg }} /> : <p className="muted p-6 text-center text-sm">{note || 'Drawing it…'}</p>}</div>
      {svg && <span className="split-hint">Redrawn as you build · the pen edits it as a drawing</span>}
    </section>
  );
}
