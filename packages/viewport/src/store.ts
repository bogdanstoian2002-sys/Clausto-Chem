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
  type BondOrder,
  addDummyAtCenter,
  setBond,
  cycleBond,
  bondOrderName,
  createGroup,
  removeGroup,
  renameGroup,
  expandToGroups,
} from '@clausto/core';

export type RenderStyle = 'ballstick' | 'spacefill';
export type Tool = 'select' | 'add' | 'bond';
/** Object mode picks whole groups; Edit mode picks single atoms (Tab toggles, like Blender). */
export type EditMode = 'object' | 'edit';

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
  editMode: EditMode;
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
  toggleEditMode: () => void;
  addDummy: (kind: 'centroid' | 'mass') => void;
  /** Bond the two selected atoms with this order (null removes the bond). */
  bondSelected: (order: BondOrder | null) => void;
  cycleSelectedBond: () => void;
  /** Bond tool: first click picks an atom, second click cycles the bond between them. */
  bondClick: (i: number) => void;
  groupSelected: (name?: string) => void;
  ungroup: (groupIndex: number) => void;
  renameGroupAt: (groupIndex: number, name: string) => void;
  selectGroup: (groupIndex: number, additive?: boolean) => void;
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
    editMode: 'object',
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
      const { selection: sel, editMode, mol } = get();
      const picked = editMode === 'object' ? expandToGroups(mol, [i]) : [i];
      if (!additive) return set({ selection: picked });
      if (sel.includes(i)) return set({ selection: sel.filter((j) => !picked.includes(j)) });
      set({ selection: [...sel, ...picked.filter((j) => !sel.includes(j))] });
    },
    setSelection: (indices, additive) => {
      const { editMode, mol } = get();
      if (editMode === 'object') indices = expandToGroups(mol, indices);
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
    toggleEditMode: () => {
      const editMode = get().editMode === 'object' ? 'edit' : 'object';
      set({ editMode, message: editMode === 'edit' ? 'Edit mode: click picks single atoms, even inside groups' : 'Object mode: click picks whole groups' });
    },
    addDummy: (kind) => {
      const { mol, selection } = get();
      if (!selection.length) return set({ message: 'Select the atoms to centre the dummy atom on' });
      const next = addDummyAtCenter(mol, selection, kind);
      sync(history.push(next), { selection: [next.atoms.length - 1], message: `Dummy atom X added at the ${kind === 'mass' ? 'centre of mass' : 'centroid'} of ${selection.length} atoms` });
    },
    bondSelected: (order) => {
      const { mol, selection } = get();
      if (selection.length !== 2) return set({ message: 'Select exactly 2 atoms to set a bond' });
      sync(history.push(setBond(mol, selection[0], selection[1], order)), { message: `Bond set to ${bondOrderName(order)}` });
    },
    cycleSelectedBond: () => {
      const { mol, selection } = get();
      if (selection.length !== 2) return set({ message: 'Select exactly 2 atoms, then press F to cycle the bond' });
      const r = cycleBond(mol, selection[0], selection[1]);
      sync(history.push(r.mol), { message: `Bond: ${bondOrderName(r.order)} (F again to cycle)` });
    },
    bondClick: (i) => {
      const { mol, selection } = get();
      if (selection.length !== 1 || selection[0] === i) return set({ selection: [i], message: 'Bond tool: now click the second atom' });
      const r = cycleBond(mol, selection[0], i);
      sync(history.push(r.mol), { selection: [selection[0], i], message: `Bond: ${bondOrderName(r.order)}. Press F to change the type, or click a new atom to start another bond` });
    },
    groupSelected: (name) => {
      const { mol, selection } = get();
      if (!selection.length) return set({ message: 'Select atoms to group first' });
      const next = createGroup(mol, selection, name);
      sync(history.push(next), { message: `Grouped ${selection.length} atoms as ${next.groups[next.groups.length - 1].name}` });
    },
    ungroup: (g) => sync(history.push(removeGroup(get().mol, g)), { message: 'Group removed (atoms kept)' }),
    renameGroupAt: (g, name) => {
      const mol = get().mol;
      if (mol.groups[g]?.name === name.trim() || !name.trim()) return;
      sync(history.push(renameGroup(mol, g, name)));
    },
    selectGroup: (g, additive) => {
      const atoms = get().mol.groups[g]?.atoms ?? [];
      const base = additive ? get().selection : [];
      set({ selection: [...base, ...atoms.filter((i) => !base.includes(i))] });
    },
    setAddElement: (addElement) => set({ addElement, tool: 'add' }),
    setBoxSelecting: (boxSelecting) => set({ boxSelecting }),
    setTransform: (transform) => set({ transform }),
    requestFrame: () => set({ frameRequest: get().frameRequest + 1 }),
    say: (message) => set({ message }),
  };
});
