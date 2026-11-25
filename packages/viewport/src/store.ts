import { create } from 'zustand';
import {
  type Molecule,
  type GaussianJob,
  History,
  emptyMolecule,
  deleteAtoms,
  addAtom,
  suggestBondedPosition,
  type Vec3,
} from '@clausto/core';

export type RenderStyle = 'ballstick' | 'spacefill';
export type Tool = 'select' | 'add';

export interface TransformStatus {
  mode: 'grab' | 'rotate' | 'scale';
  text: string;
}

export interface EditorState {
  mol: Molecule;
  /** Selected atom indices, in the order they were picked (used for measurements). */
  selection: number[];
  style: RenderStyle;
  tool: Tool;
  addElement: string;
  boxSelecting: boolean;
  transform: TransformStatus | null;
  canUndo: boolean;
  canRedo: boolean;
  /** Bumped to ask the viewport to frame the molecule. */
  frameRequest: number;
  fileName: string;
  message: string;
  /** Box-select rectangle in canvas pixels while dragging. */
  box: { x0: number; y0: number; x1: number; y1: number } | null;

  /** Replace the molecule and record an undo step. */
  commit: (mol: Molecule, message?: string) => void;
  /** Replace the molecule without recording (live transform preview). */
  preview: (mol: Molecule) => void;
  /** Restore the last committed molecule (cancel a preview). */
  revert: () => void;
  load: (mol: Molecule, fileName: string) => void;
  undo: () => void;
  redo: () => void;
  select: (i: number, additive: boolean) => void;
  setSelection: (indices: number[], additive?: boolean) => void;
  selectAll: () => void;
  clearSelection: () => void;
  deleteSelected: () => void;
  addAtomNear: (bondTo: number) => void;
  addAtomAt: (position: Vec3) => void;
  setJob: (job: Partial<GaussianJob>) => void;
  setStyle: (s: RenderStyle) => void;
  setTool: (t: Tool) => void;
  setAddElement: (e: string) => void;
  setBoxSelecting: (b: boolean) => void;
  setTransform: (t: TransformStatus | null) => void;
  requestFrame: () => void;
  say: (message: string) => void;
}

let history = new History<Molecule>(emptyMolecule());

export const useEditor = create<EditorState>((set, get) => {
  const sync = (mol: Molecule, extra: Partial<EditorState> = {}) =>
    set({ mol, canUndo: history.canUndo, canRedo: history.canRedo, ...extra });
  const validSelection = (sel: number[], mol: Molecule) => sel.filter((i) => i < mol.atoms.length);

  return {
    mol: history.present,
    selection: [],
    style: 'ballstick',
    tool: 'select',
    addElement: 'C',
    boxSelecting: false,
    transform: null,
    canUndo: false,
    canRedo: false,
    frameRequest: 0,
    fileName: 'untitled.gjf',
    message: '',
    box: null,

    commit: (mol, message) => sync(history.push(mol), message ? { message } : {}),
    preview: (mol) => set({ mol }),
    revert: () => set({ mol: history.present }),
    load: (mol, fileName) => {
      history = new History(mol);
      sync(mol, { selection: [], fileName, frameRequest: get().frameRequest + 1, message: `Opened ${fileName}: ${mol.atoms.length} atoms` });
    },
    undo: () => {
      const mol = history.undo();
      sync(mol, { selection: validSelection(get().selection, mol) });
    },
    redo: () => {
      const mol = history.redo();
      sync(mol, { selection: validSelection(get().selection, mol) });
    },
    select: (i, additive) => {
      const sel = get().selection;
      if (!additive) return set({ selection: [i] });
      set({ selection: sel.includes(i) ? sel.filter((j) => j !== i) : [...sel, i] });
    },
    setSelection: (indices, additive) => {
      const base = additive ? get().selection : [];
      set({ selection: [...base, ...indices.filter((i) => !base.includes(i))] });
    },
    selectAll: () => set({ selection: get().mol.atoms.map((_, i) => i) }),
    clearSelection: () => set({ selection: [] }),
    deleteSelected: () => {
      const { selection, mol } = get();
      if (!selection.length) return;
      sync(history.push(deleteAtoms(mol, selection)), { selection: [], message: `Deleted ${selection.length} atom(s)` });
    },
    addAtomNear: (bondTo) => {
      const { mol, addElement } = get();
      const position = suggestBondedPosition(mol, bondTo, addElement);
      const next = addAtom(mol, { element: addElement, position }, bondTo);
      sync(history.push(next), { selection: [next.atoms.length - 1] });
    },
    addAtomAt: (position) => {
      const { mol, addElement } = get();
      const next = addAtom(mol, { element: addElement, position });
      sync(history.push(next), { selection: [next.atoms.length - 1] });
    },
    setJob: (job) => {
      const { mol } = get();
      sync(history.push({ ...mol, job: { ...mol.job, ...job } }));
    },
    setStyle: (style) => set({ style }),
    setTool: (tool) => set({ tool }),
    setAddElement: (addElement) => set({ addElement, tool: 'add' }),
    setBoxSelecting: (boxSelecting) => set({ boxSelecting }),
    setTransform: (transform) => set({ transform }),
    requestFrame: () => set({ frameRequest: get().frameRequest + 1 }),
    say: (message) => set({ message }),
  };
});
