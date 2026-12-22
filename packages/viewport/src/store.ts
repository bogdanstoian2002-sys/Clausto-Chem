import { create } from 'zustand';
import { type GaussianLog, moleculeFromLog } from '@clausto/io';
import {
  type Molecule,
  type GaussianJob,
  History,
  emptyMolecule,
  deleteAtoms,
  addAtom,
  attachAtomType,
  joinAtoms as joinAtomsCore,
  placeAtomType,
  atomType,
  atomTypesFor,
  suggestBondedPosition,
  type Vec3,
  type Keyframe,
  type AtomAnimation,
  type BondOrder,
  addDummyAtCenter,
  setBond,
  cycleBond,
  bondOrderName,
  createGroup,
  removeGroup,
  renameGroup,
  expandToGroups,
  FRAGMENTS,
  placeFragment,
  attachFragment,
  freeSpot,
  neighbors,
  addHydrogens,
  removeHydrogens,
  sameApartFromHidden,
  setInternalCoordinate,
  endAtoms,
  moveAtomsToGroup,
  appendMolecule,
  extractAtoms,
  pasteOffset,
  mirrorAtoms,
  symmetrize as symmetrizeCore,
  centroid,
  cross,
  normalize,
  sub,
  type AtomLook,
} from '@clausto/core';
import { useMoveOptions } from './moveOptions';
import { broomPlan, useZone, withBioDefaults } from './bio';

export type RenderStyle = 'ballstick' | 'spacefill' | 'tube' | 'wireframe';
export type Tool = 'select' | 'add' | 'bond';
/** Object mode picks whole groups; Edit mode picks single atoms (Tab toggles, like Blender). */
export type EditMode = 'object' | 'edit';

export interface TransformStatus {
  mode: 'grab' | 'rotate' | 'scale';
  text: string;
  /** Keys that do something right now (shown dimmed after the text). */
  hint?: string;
}

export interface EditorState {
  mol: Molecule;
  /** Selected atom indices, in the order they were picked (used for measurements). */
  selection: number[];
  style: RenderStyle;
  tool: Tool;
  editMode: EditMode;
  addElement: string;
  /** GaussView-style atom type for the Add tool, e.g. 'C:tetrahedral'. */
  addType: string;
  /** Live preview while dragging a new bonded atom out of an existing one. */
  ghost: { from: Vec3; to: Vec3; element: string; target?: number } | null;
  /** Drag-and-drop one atom onto another: bond them (an H at either end is replaced). */
  joinAtoms: (from: number, to: number) => void;
  setAddType: (id: string) => void;
  dragAtom: (from: number, to: Vec3) => void;
  /** Fragment mode of the Add tool: replace end atom `target` with the fragment (or insert a whole molecule). */
  fragmentAt: (name: string, target: number) => void;
  boxSelecting: boolean;
  transform: TransformStatus | null;
  canUndo: boolean;
  canRedo: boolean;
  /** Bumped to ask the viewport to frame the molecule. */
  frameRequest: number;
  /** Direction to look from on the next framing (camera sits at target + dir), then cleared. */
  viewDir: Vec3 | null;
  fileName: string;
  /** The molecule changed since it was opened or last saved as a structure file. */
  unsaved: boolean;
  /** Call after writing `mol` (default: the current molecule) to a structure file. */
  markSaved: (mol?: Molecule) => void;
  /** Open molecules, one per tab, in tab order. The shown tab's entry can be stale: read tabs through openTabs(). */
  tabs: TabInfo[];
  /** Id of the tab that is shown. */
  activeTab: number;
  /** Open an empty molecule in a new tab. */
  newTab: () => void;
  /**
   * Open a 2D drawing in a new tab (empty, or this drawing document). The drawing itself lives in the web app's
   * drawing store; this store only keeps it while its tab is set aside, through `drawingBridge`.
   */
  newDrawing: (drawing?: unknown, fileName?: string) => void;
  /** The shown tab's drawing as it was when the tab was shown (null: the shown tab is a 3D molecule). Read the live drawing through drawingBridge. */
  drawing: unknown | null;
  /** The shown drawing has edits that are not saved (kept up to date by the drawing store). */
  drawingUnsaved: boolean;
  /** Show another tab (each keeps its own molecule, undo history, selection, keyframes, output and view). */
  switchTab: (id: number) => void;
  /** Close a tab without asking (the app asks first when it has unsaved edits). Closing the last one leaves an empty tab. */
  closeTab: (id: number) => void;
  /** Move a tab to position `to` in the tab bar. */
  moveTab: (id: number, to: number) => void;
  /**
   * Reopen the tabs of a saved session, before the open ones. An empty tab or the untouched startup sample is
   * replaced; a tab with work in it stays shown. Returns the ids of the reopened tabs.
   */
  restoreSession: (session: Session) => number[];
  message: string;
  /** Box-select rectangle in canvas pixels while dragging. */
  box: { x0: number; y0: number; x1: number; y1: number } | null;

  /** Replace the molecule and record an undo step. */
  commit: (mol: Molecule, message?: string) => void;
  /** Replace the molecule without recording (live transform preview). */
  preview: (mol: Molecule) => void;
  /** Restore the last committed molecule (cancel a preview). */
  revert: () => void;
  /** Open a molecule: in a new tab, or in the shown tab when that one is empty or the untouched sample Clausto started with. */
  load: (mol: Molecule, fileName: string, opts?: OpenOptions) => void;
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
  /** The view's style; it applies to the whole molecule, so parts with their own look go back to it. */
  setStyle: (s: RenderStyle) => void;
  /** Draw these atoms their own way (null: like the rest), e.g. the pocket as balls and sticks in a cartoon protein. */
  setLook: (indices: number[], look: AtomLook | null) => void;
  setTool: (t: Tool) => void;
  toggleEditMode: () => void;
  addDummy: (kind: 'centroid' | 'mass') => void;
  /** Bond the two selected atoms with this order (null removes the bond). */
  bondSelected: (order: BondOrder | null) => void;
  cycleSelectedBond: () => void;
  /** Bond tool: first click picks an atom, second click cycles the bond between them. */
  bondClick: (i: number) => void;
  groupSelected: (name?: string) => void;
  /** Click on a bond: select its two atoms (Shift adds them to the selection). */
  selectBond: (bond: number, additive?: boolean) => void;
  /** Hide or show atoms in the view (the outliner's eye). */
  setHidden: (indices: number[], hidden: boolean) => void;
  /** H: hide the selected atoms; Shift+H: hide all the others. */
  hideSelected: (others?: boolean) => void;
  /** Alt+H: show every hidden atom again (and select them, like Blender). */
  revealAll: () => void;
  /** Put atoms into a group (outliner drag and drop), or out of every group with -1. */
  moveToGroup: (indices: number[], groupIndex: number) => void;
  /**
   * Add atoms (copied here or in another tab, or read from pasted text) to the shown molecule and select them:
   * where they were, unless that would put them on top of atoms already there.
   */
  pasteAtoms: (piece: Molecule, opts?: { inPlace?: boolean; message?: string }) => number[];
  /** Shift+D: copy the selection on top of itself and select the copy (the viewport then moves it). */
  duplicateSelected: () => boolean;
  /**
   * Ctrl+M: mirror the selection (all atoms when nothing is selected) through a plane through its centre.
   * The plane is upright on screen unless a normal is given, so the molecule flips left to right as you look at it:
   * for the whole molecule, its mirror image (the other enantiomer).
   */
  mirror: (normal?: Vec3) => void;
  /** Make the structure exactly symmetric in the point group it nearly has within `tolerance` Å (GaussView's Symmetrize). */
  symmetrize: (tolerance?: number) => void;
  /** Set the distance (2 atoms), angle (3) or dihedral (4) of the selection, in pick order; each end moves as the move options say. */
  setInternal: (value: number) => void;
  /** Insert a library fragment: replaces a selected terminal atom when it is a substituent, otherwise places it beside the molecule. */
  insertFragment: (name: string) => void;
  /** Freeze (true) or unfreeze the selected atoms for the broom. */
  freezeSelected: (frozen: boolean) => void;
  /** Run the broom (force-field clean-up). Loads the chemistry engine on first use. */
  runBroom: () => Promise<void>;
  /**
   * Fit the selected atoms into the rest of the structure: the selection moves (and turns, and is searched into
   * place when it starts badly), everything else holds still but takes full part. A guest into a host, a ligand into
   * a pocket, a molecule onto a surface.
   */
  fitSelection: () => Promise<void>;
  /**
   * Show other coordinates for the same atoms without counting it as an edit, the way stepping through the frames of
   * an optimization does. Used to look through conformers: only the one kept becomes an undo step.
   */
  showGeometry: (positions: Vec3[], message?: string) => void;
  /** Fill missing valences with H (the selected atoms, or all). */
  addHydrogens: () => void;
  /** Delete hydrogens (on the selected atoms, or all). */
  removeHydrogens: () => void;
  busy: boolean;
  /** Parsed Gaussian output, when a .log/.out file is open. */
  log: GaussianLog | null;
  /** Geometry step of the log that is shown. */
  frame: number;
  /** Vibrational mode being animated (index into log.modes), or null. */
  mode: number | null;
  modeAmplitude: number;
  loadLog: (log: GaussianLog, fileName: string, opts?: OpenOptions) => void;
  /** Display-only names for groups and molecules, kept in this browser only (never written to files). */
  aliases: Record<string, string>;
  setAlias: (key: string, alias: string | null) => void;
  /** Keyframes for the animator (whole-molecule positions at given times). */
  keyframes: Keyframe[];
  /** True while a video or GIF is being captured (hides the axis gizmo). */
  recording: boolean;
  /** Animation currently previewing in the viewport, or null. */
  playing: AtomAnimation | null;
  addKeyframe: (time?: number) => void;
  removeKeyframe: (i: number) => void;
  setKeyframeTime: (i: number, time: number) => void;
  clearKeyframes: () => void;
  /** Jump the molecule to keyframe i (as an undoable edit), to adjust it. */
  goToKeyframe: (i: number) => void;
  play: (anim: AtomAnimation | null) => void;
  setFrame: (i: number) => void;
  setMode: (i: number | null) => void;
  setModeAmplitude: (a: number) => void;
  ungroup: (groupIndex: number) => void;
  renameGroupAt: (groupIndex: number, name: string) => void;
  selectGroup: (groupIndex: number, additive?: boolean) => void;
  setAddElement: (e: string) => void;
  setBoxSelecting: (b: boolean) => void;
  setTransform: (t: TransformStatus | null) => void;
  /** Fit the view to the molecule (its shown atoms), or to these atoms. */
  requestFrame: (atoms?: number[]) => void;
  /** Atoms the next framing fits (null: the whole shown molecule). */
  frameOn: number[] | null;
  /** Frame the molecule looking from `dir` (e.g. [0, 0, 1] = front). */
  requestView: (dir: Vec3) => void;
  say: (message: string) => void;
}

export interface TabInfo {
  id: number;
  fileName: string;
  /** Has edits that are not saved (an empty molecule never counts). */
  unsaved: boolean;
  /** A Gaussian output is open in it. */
  log: boolean;
  /** A 2D drawing rather than a 3D molecule. */
  drawing?: boolean;
}

/**
 * The web app's 2D drawing store registers here: how to read the live drawing of the shown tab (to set it aside),
 * how to show a drawing, and what of it to keep between visits (the document without its undo history).
 */
export const drawingBridge: {
  get: (() => unknown) | null;
  set: ((drawing: unknown) => void) | null;
  forSession: ((drawing: unknown) => unknown) | null;
  unsavedOf: ((drawing: unknown) => boolean) | null;
  isEmpty: ((drawing: unknown) => boolean) | null;
} = { get: null, set: null, forSession: null, unsavedOf: null, isEmpty: null };

export interface OpenOptions {
  /** true: replace the shown tab; false: always open a new tab. Default: replace only an empty or untouched sample tab. */
  replace?: boolean;
  /** The startup sample: the next file opened replaces it as long as it is untouched. */
  scratch?: boolean;
}

/** Where the camera looks from and at; each tab keeps its own. */
export interface CameraState {
  position: Vec3;
  target: Vec3;
}

/** The viewport registers how to read and set its camera, so switching tabs brings each view back. */
export const cameraBridge: { get: (() => CameraState) | null; set: ((c: CameraState) => void) | null } = { get: null, set: null };

/** Everything that belongs to one open molecule, kept while another tab is shown. */
interface Doc {
  id: number;
  history: History<Molecule>;
  saved: Molecule;
  scratch: boolean;
  log: GaussianLog | null;
  frame: number;
  keyframes: Keyframe[];
  fileName: string;
  selection: number[];
  camera: CameraState | null;
  /** A 2D drawing tab: its drawing (null for a 3D molecule). */
  drawing: unknown | null;
}

/** One tab as saved between visits: what is on screen and what was last saved, without the undo history. */
export interface SessionTab {
  fileName: string;
  mol: Molecule;
  /** The molecule as last opened or saved; null when it is `mol` (nothing unsaved). */
  saved: Molecule | null;
  log: GaussianLog | null;
  frame: number;
  keyframes: Keyframe[];
  selection: number[];
  camera: CameraState | null;
  /** A 2D drawing tab (absent or null for a 3D molecule). */
  drawing?: unknown | null;
}

export interface Session {
  version: 1;
  /** Index of the shown tab. */
  active: number;
  tabs: SessionTab[];
}

/** The tabs in the order shown, with the live name and unsaved flag of the shown one. */
export function openTabs(s: Pick<EditorState, 'tabs' | 'activeTab' | 'fileName' | 'unsaved' | 'mol' | 'log'>): TabInfo[] {
  const st = s as Partial<EditorState>;
  return s.tabs.map((t) =>
    t.id === s.activeTab
      ? st.drawing != null
        ? { id: t.id, fileName: s.fileName, unsaved: !!st.drawingUnsaved, log: false, drawing: true }
        : { id: t.id, fileName: s.fileName, unsaved: s.unsaved && s.mol.atoms.length > 0, log: !!s.log }
      : t,
  );
}

/** The molecule of a tab as it is now (the shown one or one set aside), or null for a closed tab. */
export function tabMolecule(id: number): Molecule | null {
  if (id === activeId) return useEditor.getState().mol;
  return docs.get(id)?.history.present ?? null;
}

/** The Gaussian output open in a tab (the shown one or one set aside), or null. */
export function tabLog(id: number): GaussianLog | null {
  if (id === activeId) return useEditor.getState().log;
  return docs.get(id)?.log ?? null;
}

let history = new History<Molecule>(emptyMolecule());
/** The molecule as it was last opened or saved; `unsaved` compares against it. */
let saved = history.present;
/** The shown tab holds the startup sample (replaced by the next file while untouched). */
let scratch = false;
let activeId = 1;
let nextId = 2;
/** The tabs that are not shown. */
const docs = new Map<number, Doc>();

/** Hiding or showing atoms is not an edit worth a "save your changes?" prompt. */
const isUnsaved = () => history.present !== saved && !sameApartFromHidden(history.present, saved);
const docUnsaved = (d: Doc) =>
  d.drawing != null ? !!drawingBridge.unsavedOf?.(d.drawing) : d.history.present.atoms.length > 0 && d.history.present !== d.saved && !sameApartFromHidden(d.history.present, d.saved);

const ALIAS_KEY = 'clausto.aliases';
function readAliases(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(ALIAS_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

type Chem = typeof import('@clausto/chem');
type ChemEngine = { broom: Chem['broom']; pocketFit: Chem['pocketFit']; pocketFitMessage: Chem['pocketFitMessage']; stereo: Chem['stereoLabels']; conformers: Chem['generateConformers']; smiles: Chem['moleculeFromSmiles']; OCL: typeof import('openchemlib') };
let chemistry: Promise<ChemEngine> | null = null;
let resourcesUrl = 'openchemlib-resources.json';
/** Where the app serves OpenChemLib's resources.json (the web app sets this from its bundler). */
export function setChemResourcesUrl(url: string) {
  resourcesUrl = url;
}
let pocketEngine: Promise<Pick<Chem, 'pocketFit' | 'pocketFitMessage'>> | null = null;
/**
 * Fitting a ligand into a pocket needs none of OpenChemLib, so it loads the chemistry package on its own rather
 * than the engine above: pressing the broom on a protein does not wait for 2.3 MB it will never use.
 */
function loadPocketFit() {
  pocketEngine ??= import('@clausto/chem').then((m) => ({ pocketFit: m.pocketFit, pocketFitMessage: m.pocketFitMessage }));
  pocketEngine.catch(() => (pocketEngine = null));
  return pocketEngine;
}

/** The chemistry engine (~1 MB plus 1.3 MB of force-field tables) loads only when first needed. */
function loadChemistry(): Promise<ChemEngine> {
  chemistry ??= (async () => {
    const [OCL, chem] = await Promise.all([import('openchemlib'), import('@clausto/chem')]);
    await OCL.Resources.registerFromUrl(resourcesUrl);
    return { OCL, broom: chem.broom, pocketFit: chem.pocketFit, pocketFitMessage: chem.pocketFitMessage, stereo: chem.stereoLabels, conformers: chem.generateConformers, smiles: chem.moleculeFromSmiles };
  })();
  chemistry.catch(() => (chemistry = null));
  return chemistry;
}

/**
 * The conformers of a molecule: the shapes it folds into by turning its single bonds, ranked by force-field energy
 * (loads the chemistry engine). See `generateConformers` for what it does and does not handle.
 */
export async function conformersOf(mol: Molecule, opts?: import('@clausto/chem').ConformerOptions): Promise<import('@clausto/chem').ConformerResult> {
  const engine = await loadChemistry();
  return engine.conformers(engine.OCL, mol, opts);
}

/**
 * The molecule a SMILES describes, with hydrogens, a 3D shape and a force-field clean-up (loads the chemistry
 * engine). SMILES is a graph and says nothing about geometry, so what comes back is a starting structure.
 */
export async function moleculeFromSmilesText(smiles: string): Promise<import('@clausto/chem').BuiltFromSmiles> {
  const engine = await loadChemistry();
  return engine.smiles(engine.OCL, smiles);
}

/** R / S stereocentres and E / Z double bonds of a molecule, from its 3D structure (loads the chemistry engine). */
export async function stereoOf(mol: Molecule): Promise<import('@clausto/chem').StereoLabels> {
  const engine = await loadChemistry();
  return engine.stereo(engine.OCL, mol);
}

/** The SMILES of a molecule as it stands in 3D (loads the chemistry engine). Null when there is nothing to write. */
export async function smilesOfMolecule(mol: Molecule): Promise<string | null> {
  const engine = await loadChemistry();
  return (await import('@clausto/chem')).smilesOf(engine.OCL, mol);
}

/** OpenChemLib with its resources registered, and the chemistry package, for the panels that draw or build from SMILES. */
export async function chemistryModules(): Promise<{ OCL: typeof import('openchemlib'); chem: typeof import('@clausto/chem') }> {
  const engine = await loadChemistry();
  return { OCL: engine.OCL, chem: await import('@clausto/chem') };
}

export const useEditor = create<EditorState>((set, get) => {
  const sync = (mol: Molecule, extra: Partial<EditorState> = {}) =>
    set({ mol, canUndo: history.canUndo, canRedo: history.canRedo, unsaved: isUnsaved(), playing: null, ...extra });
  const validSelection = (sel: number[], mol: Molecule) => sel.filter((i) => i < mol.atoms.length);

  // ---------- tabs ----------
  const blank = (mol: Molecule, fileName: string): Doc => ({ id: nextId++, history: new History(mol), saved: mol, scratch: false, log: null, frame: 0, keyframes: [], fileName, selection: [], camera: null, drawing: null });
  const infoOf = (d: Doc): TabInfo => ({ id: d.id, fileName: d.fileName, unsaved: docUnsaved(d), log: !!d.log, ...(d.drawing != null && { drawing: true }) });
  /** The shown tab, packed up to be set aside. */
  const pack = (): Doc => {
    const s = get();
    return { id: activeId, history, saved, scratch, log: s.log, frame: s.frame, keyframes: s.keyframes, fileName: s.fileName, selection: s.selection, camera: s.drawing != null ? null : (cameraBridge.get?.() ?? null), drawing: s.drawing != null ? (drawingBridge.get?.() ?? s.drawing) : null };
  };
  /** Set the shown tab aside: returns the tab list with its entry up to date. */
  const setAside = (): TabInfo[] => {
    const d = pack();
    docs.set(d.id, d);
    return get().tabs.map((t) => (t.id === d.id ? infoOf(d) : t));
  };
  /** Show a tab: its molecule, history and view. */
  const show = (d: Doc, extra: Partial<EditorState>) => {
    docs.delete(d.id);
    history = d.history;
    saved = d.saved;
    scratch = d.scratch;
    activeId = d.id;
    sync(history.present, {
      log: d.log,
      frame: d.frame,
      keyframes: d.keyframes,
      fileName: d.fileName,
      selection: validSelection(d.selection, history.present),
      mode: null,
      ghost: null,
      box: null,
      transform: null,
      activeTab: d.id,
      drawing: d.drawing,
      drawingUnsaved: d.drawing != null && !!drawingBridge.unsavedOf?.(d.drawing),
      ...extra,
    });
    if (d.drawing != null) drawingBridge.set?.(d.drawing);
    else if (d.camera && cameraBridge.set) cameraBridge.set(d.camera);
    else set({ frameRequest: get().frameRequest + 1 });
  };
  /** Nothing would be lost by reusing the shown tab: it is empty, or the untouched startup sample. */
  const reusable = () => get().drawing == null && !get().log && !history.canUndo && !history.canRedo && (scratch || !history.present.atoms.length);
  /** Open a new document: in the shown tab (replace) or in a new tab at the end. */
  const open = (d: Doc, opts: OpenOptions | undefined, extra: Partial<EditorState>) => {
    d.scratch = !!opts?.scratch;
    if (opts?.replace ?? reusable()) {
      d.id = activeId;
      const tabs = get().tabs.map((t) => (t.id === activeId ? infoOf(d) : t));
      return show(d, { tabs, ...extra });
    }
    show(d, { tabs: [...setAside(), infoOf(d)], ...extra });
  };

  return {
    mol: history.present,
    selection: [],
    style: 'ballstick',
    tool: 'select',
    busy: false,
    log: null,
    frame: 0,
    mode: null,
    modeAmplitude: 0.6,
    aliases: readAliases(),
    keyframes: [],
    playing: null,
    recording: false,
    addKeyframe: (time) => {
      const { keyframes } = get();
      const mol = history.present;
      const t = time ?? (keyframes.length ? Math.max(...keyframes.map((k) => k.time)) + 1 : 0);
      const key = { time: t, positions: mol.atoms.map((a) => [...a.position] as Vec3), bonds: mol.bonds.map(({ a, b, order }) => ({ a, b, order })) };
      const next = [...keyframes.filter((k) => Math.abs(k.time - t) > 1e-9), key].sort((a, b) => a.time - b.time);
      set({ keyframes: next, message: `Keyframe at ${t} s (${next.length} in total). Move atoms, then add the next one.` });
    },
    removeKeyframe: (i) => set({ keyframes: get().keyframes.filter((_, k) => k !== i) }),
    setKeyframeTime: (i, time) => {
      if (!Number.isFinite(time) || time < 0) return;
      set({ keyframes: get().keyframes.map((k, j) => (j === i ? { ...k, time } : k)).sort((a, b) => a.time - b.time) });
    },
    clearKeyframes: () => set({ keyframes: [], message: 'Keyframes cleared' }),
    goToKeyframe: (i) => {
      const k = get().keyframes[i];
      const mol = history.present;
      if (!k) return;
      if (k.positions.length !== mol.atoms.length) return get().say('This keyframe has a different number of atoms than the molecule now');
      get().play(null);
      const atoms = mol.atoms.map((a, j) => ({ ...a, position: [...k.positions[j]] as Vec3 }));
      sync(history.push({ ...mol, atoms, ...(k.bonds && { bonds: k.bonds.map((b) => ({ ...b })) }) }), { message: `Moved to keyframe at ${k.time} s` });
    },
    play: (anim) => {
      if (anim) set({ mode: null, playing: anim, mol: history.present });
      else set({ playing: null, mol: history.present });
    },
    setAlias: (key, alias) => {
      const aliases = { ...get().aliases };
      if (alias && alias.trim()) aliases[key] = alias.trim();
      else delete aliases[key];
      set({ aliases });
      try {
        localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases));
      } catch {
        /* storage blocked: aliases last for this session only */
      }
    },
    editMode: 'object',
    addElement: 'C',
    addType: 'C:tetrahedral',
    ghost: null,
    boxSelecting: false,
    transform: null,
    canUndo: false,
    canRedo: false,
    frameRequest: 0,
    frameOn: null,
    viewDir: null,
    fileName: 'untitled.gjf',
    unsaved: false,
    tabs: [{ id: 1, fileName: 'untitled.gjf', unsaved: false, log: false }],
    activeTab: 1,
    drawing: null,
    drawingUnsaved: false,
    newDrawing: (drawing, fileName) => {
      const names = new Set(openTabs(get()).map((t) => t.fileName));
      let name = fileName ?? 'drawing.c2d';
      const [stem, ext] = name.includes('.') ? [name.slice(0, name.lastIndexOf('.')), name.slice(name.lastIndexOf('.'))] : [name, ''];
      for (let n = 2; names.has(name); n++) name = `${stem}-${n}${ext}`;
      const d = blank(emptyMolecule(), name);
      d.drawing = drawing ?? {};
      open(d, { replace: false }, { message: `New drawing: ${name}` });
    },
    newTab: () => {
      const names = new Set(openTabs(get()).map((t) => t.fileName));
      let name = 'untitled.gjf';
      for (let n = 2; names.has(name); n++) name = `untitled-${n}.gjf`;
      open(blank(emptyMolecule(), name), { replace: false }, { message: `New tab: ${name}` });
    },
    switchTab: (id) => {
      const d = docs.get(id);
      if (id === activeId || !d) return;
      show(d, { tabs: setAside(), message: '' });
    },
    closeTab: (id) => {
      const tabs = get().tabs;
      const at = tabs.findIndex((t) => t.id === id);
      if (at < 0) return;
      const rest = tabs.filter((t) => t.id !== id);
      const name = id === activeId ? get().fileName : tabs[at].fileName;
      if (id !== activeId) {
        docs.delete(id);
        return set({ tabs: rest, message: `Closed ${name}` });
      }
      const next = rest[at] ?? rest[at - 1];
      const d = next ? docs.get(next.id) : undefined;
      if (d) return show(d, { tabs: rest, message: `Closed ${name}` });
      const fresh = blank(emptyMolecule(), 'untitled.gjf');
      show(fresh, { tabs: [infoOf(fresh)], message: `Closed ${name}` });
    },
    restoreSession: (session) => {
      const restored = (session?.tabs ?? [])
        .filter((t) => t?.mol?.atoms?.length || t?.log || t?.drawing)
        .map((t) => {
          const d = blank(t.mol, t.fileName || 'untitled.gjf');
          d.saved = t.saved ?? t.mol;
          d.log = t.log ?? null;
          d.frame = t.frame ?? 0;
          d.keyframes = t.keyframes ?? [];
          d.selection = t.selection ?? [];
          d.camera = t.camera ?? null;
          d.drawing = t.drawing ?? null;
          return d;
        });
      if (!restored.length) return [];
      for (const d of restored) docs.set(d.id, d);
      const infos = restored.map(infoOf);
      const n = restored.length;
      const message = `Reopened ${n} tab${n === 1 ? '' : 's'} from last time`;
      if (reusable()) {
        const others = get().tabs.filter((t) => t.id !== activeId);
        show(restored[Math.min(Math.max(0, session.active | 0), n - 1)], { tabs: [...infos, ...others], message });
      } else set({ tabs: [...infos, ...get().tabs], message });
      return restored.map((d) => d.id);
    },
    moveTab: (id, to) => {
      const tabs = [...get().tabs];
      const from = tabs.findIndex((t) => t.id === id);
      if (from < 0) return;
      const [t] = tabs.splice(from, 1);
      tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, t);
      set({ tabs });
    },
    markSaved: (mol) => {
      saved = mol ?? history.present;
      set({ unsaved: isUnsaved() });
    },
    message: '',
    box: null,

    commit: (mol, message) => sync(history.push(mol), message ? { message } : {}),
    preview: (mol) => set({ mol }),
    revert: () => set({ mol: history.present }),
    load: (mol, fileName, opts) => open(blank(withBioDefaults(mol), fileName), opts, { message: `Opened ${fileName}: ${mol.atoms.length} atoms` }),
    loadLog: (log, fileName, opts) => {
      const frame = log.frames.length - 1;
      const d = blank(moleculeFromLog(log, frame), fileName);
      d.log = log;
      d.frame = frame;
      const jobs = log.terminations.length;
      const ok = jobs > 0 && log.terminations.every(Boolean);
      open(d, opts, {
        message: `Opened ${fileName}: ${log.frames.length} geometries, ${log.modes.length} vibrational modes, ${ok ? 'normal termination' : jobs ? 'ERROR termination' : 'no termination line (still running?)'}`,
      });
    },
    setFrame: (i) => {
      const { log, mol } = get();
      if (!log || !log.frames[i]) return;
      const fresh = moleculeFromLog(log, i);
      // keep the user's job settings and groups when stepping through the geometries
      const next = { ...fresh, job: mol.job, groups: mol.atoms.length === fresh.atoms.length ? mol.groups : [] };
      // looking at another step is not an edit
      if (history.present === saved) saved = next;
      history.replace(next);
      sync(next, { frame: i, mode: null });
    },
    setMode: (mode) => {
      const { log, frame } = get();
      if (mode !== null && log && frame !== log.frames.length - 1) get().setFrame(log.frames.length - 1);
      if (mode === null) set({ mol: history.present });
      set({ mode, playing: null });
    },
    setModeAmplitude: (modeAmplitude) => set({ modeAmplitude }),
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
    selectAll: () => set({ selection: get().mol.atoms.flatMap((a, i) => (a.hidden ? [] : [i])) }),
    clearSelection: () => set({ selection: [] }),
    deleteSelected: () => {
      const { selection, mol } = get();
      if (!selection.length) return;
      sync(history.push(deleteAtoms(mol, selection)), { selection: [], message: `Deleted ${selection.length} atom${selection.length === 1 ? '' : 's'}` });
    },
    addAtomNear: (bondTo) => {
      const { mol, addType } = get();
      if (addType.startsWith('frag:')) return get().fragmentAt(addType.slice(5), bondTo);
      const r = attachAtomType(mol, addType, bondTo);
      sync(history.push(r.mol), { selection: [r.index] });
    },
    dragAtom: (from, to) => {
      const { mol, addType } = get();
      if (addType.startsWith('frag:')) return set({ ghost: null }), get().fragmentAt(addType.slice(5), from);
      const r = attachAtomType(mol, addType, from, to);
      sync(history.push(r.mol), { selection: [r.index], ghost: null });
    },
    addAtomAt: (position) => {
      const { mol, addType } = get();
      if (addType.startsWith('frag:')) {
        const frag = FRAGMENTS.find((f) => f.name === addType.slice(5));
        if (!frag) return;
        const r = placeFragment(mol, frag, position);
        return sync(history.push(r.mol), { selection: r.indices, message: `Placed ${frag.name}${frag.capDir ? '. Click one of its H atoms or any H in the molecule to grow from there' : ''}` });
      }
      const r = placeAtomType(mol, addType, position);
      sync(history.push(r.mol), { selection: [r.index] });
    },
    joinAtoms: (from, to) => {
      const { mol } = get();
      const r = joinAtomsCore(mol, from, to);
      if ('error' in r) return set({ ghost: null, message: r.error });
      const label = (i: number) => `${r.mol.atoms[i].element}${i + 1}`;
      sync(history.push(r.mol), { ghost: null, selection: [r.a, r.b], message: `Bonded ${label(r.a)}–${label(r.b)}. Press the broom to tidy the new ring or chain` });
    },
    fragmentAt: (name, target) => {
      const frag = FRAGMENTS.find((f) => f.name === name);
      if (!frag) return;
      const { mol } = get();
      if (frag.capDir && neighbors(mol, target).length === 1) {
        const r = attachFragment(mol, frag, target);
        return sync(history.push(r.mol), { selection: r.indices, message: `Replaced ${mol.atoms[target].element}${target + 1} with ${frag.name}` });
      }
      if (frag.capDir) return set({ message: `${frag.name} replaces an end atom: click an H (or other atom with one bond)` });
      const r = placeFragment(mol, frag, freeSpot(mol));
      sync(history.push(r.mol), { selection: r.indices, message: `Inserted ${frag.name} as a group` });
    },
    setAddType: (id) => set({ addType: id, addElement: id.startsWith('frag:') ? get().addElement : atomType(id).element, tool: 'add' }),
    setJob: (job) => {
      const { mol } = get();
      const next = { ...mol.job, ...job };
      // leaving a field unchanged (e.g. tabbing through the form) adds no undo step
      if (JSON.stringify(next) === JSON.stringify(mol.job)) return;
      sync(history.push({ ...mol, job: next }));
    },
    setStyle: (style) => {
      const { mol } = get();
      if (!mol.atoms.some((a) => a.look)) return set({ style });
      const atoms = mol.atoms.map((a) => (a.look ? (({ look: _l, ...rest }) => rest)(a) : a));
      sync(history.push({ ...mol, atoms }), { style });
    },
    setLook: (indices, look) => {
      const { mol } = get();
      const want = new Set(indices);
      if (!indices.some((i) => mol.atoms[i] && (mol.atoms[i].look ?? null) !== look)) return;
      const atoms = mol.atoms.map((a, i) => {
        if (!want.has(i) || (a.look ?? null) === look) return a;
        if (look) return { ...a, look };
        const { look: _l, ...rest } = a;
        return rest;
      });
      const n = indices.length;
      const name = look === 'cartoon' ? 'cartoon' : look === 'ballstick' ? 'balls and sticks' : look === 'spacefill' ? 'space filling' : look === 'tube' ? 'tubes' : look === 'wireframe' ? 'wires' : 'the view\'s style';
      sync(history.push({ ...mol, atoms }), { message: `${n} atom${n === 1 ? '' : 's'} now drawn as ${name}` });
    },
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
    setInternal: (value) => {
      const { mol, selection: s } = get();
      if (!Number.isFinite(value) || s.length < 2 || s.length > 4) return;
      const ends = useMoveOptions.getState().ends;
      const [A, B] = endAtoms(mol, s, ends);
      const what = ['', '', 'Distance', 'Angle', 'Dihedral'][s.length];
      if (!A.length && !B.length) return set({ message: `Both ends are set to stay put: choose which side moves under the ${what.toLowerCase()}` });
      if (s.length === 2 && value <= 0) return set({ message: 'A distance must be more than 0 Å' });
      const next = setInternalCoordinate(mol, s, value, ends);
      const name = (i: number) => `${mol.atoms[i].element}${i + 1}`;
      const how =
        A.length && B.length
          ? 'both ends moved, half each'
          : `${name(A.length ? s[0] : s[s.length - 1])} moved${(A.length || B.length) > 1 ? ` with ${(A.length || B.length) - 1} more atom${(A.length || B.length) === 2 ? '' : 's'}` : ''}, ${name(A.length ? s[s.length - 1] : s[0])} stayed put`;
      sync(history.push(next), { message: `${what} set to ${value}${s.length === 2 ? ' Å' : '°'}: ${how}` });
    },
    selectBond: (k, additive) => {
      const { mol, selection } = get();
      const b = mol.bonds[k];
      if (!b) return;
      const pair = [b.a, b.b];
      const base = additive ? selection.filter((i) => !pair.includes(i)) : [];
      const name = (i: number) => `${mol.atoms[i].element}${i + 1}`;
      const d = Math.hypot(...mol.atoms[b.a].position.map((v, j) => v - mol.atoms[b.b].position[j]));
      set({ selection: [...base, ...pair], message: `Bond ${name(b.a)}–${name(b.b)}: ${d.toFixed(3)} Å. Type a new length under Selection, or press G then B to slide along it` });
    },
    setHidden: (indices, hidden) => {
      const { mol, selection } = get();
      const set_ = new Set(indices);
      if (!indices.some((i) => mol.atoms[i] && !!mol.atoms[i].hidden !== hidden)) return;
      const atoms = mol.atoms.map((a, i) => (set_.has(i) && !!a.hidden !== hidden ? (hidden ? { ...a, hidden: true } : (({ hidden: _h, ...rest }) => rest)(a)) : a));
      sync(history.push({ ...mol, atoms }), {
        selection: hidden ? selection.filter((i) => !set_.has(i)) : selection,
        message: `${hidden ? 'Hid' : 'Showing'} ${indices.length} atom${indices.length === 1 ? '' : 's'}${hidden ? ' (Alt+H shows everything again)' : ''}`,
      });
    },
    hideSelected: (others) => {
      const { mol, selection } = get();
      if (!selection.length) return set({ message: others ? 'Select the atoms to keep, then Shift+H hides the rest' : 'Select atoms to hide first' });
      const keep = new Set(selection);
      get().setHidden(others ? mol.atoms.flatMap((_, i) => (keep.has(i) ? [] : [i])) : selection, true);
    },
    revealAll: () => {
      const { mol } = get();
      const hidden = mol.atoms.flatMap((a, i) => (a.hidden ? [i] : []));
      if (!hidden.length) return set({ message: 'Nothing is hidden' });
      get().setHidden(hidden, false);
      set({ selection: hidden });
    },
    moveToGroup: (indices, g) => {
      const { mol } = get();
      if (!indices.length) return;
      const next = moveAtomsToGroup(mol, indices, g);
      if (next === mol) return;
      const n = `${indices.length} atom${indices.length === 1 ? '' : 's'}`;
      sync(history.push(next), { message: g >= 0 ? `Moved ${n} into ${mol.groups[g].name}` : `Took ${n} out of their groups` });
    },
    insertFragment: (name) => {
      const frag = FRAGMENTS.find((f) => f.name === name);
      if (!frag) return;
      const { mol, selection } = get();
      try {
        const canAttach = frag.capDir && selection.length === 1 && neighbors(mol, selection[0]).length === 1;
        if (frag.capDir && !canAttach && mol.atoms.length) {
          return set({ message: `To add ${frag.name}, first select one H (or other end atom) to replace` });
        }
        const r = canAttach ? attachFragment(mol, frag, selection[0]) : placeFragment(mol, frag, freeSpot(mol));
        sync(history.push(r.mol), {
          selection: r.indices,
          message: canAttach ? `Replaced the selected atom with ${frag.name}` : `Inserted ${frag.name} as a group${frag.charge ? ` (job charge now ${r.mol.job.charge})` : ''}`,
        });
      } catch (e) {
        set({ message: (e as Error).message });
      }
    },
    freezeSelected: (frozen) => {
      const { mol, selection } = get();
      if (!selection.length) return set({ message: 'Select atoms to freeze first' });
      const sel = new Set(selection);
      const atoms = mol.atoms.map((a, i) => (sel.has(i) ? (frozen ? { ...a, frozen: true } : (({ frozen: _f, ...rest }) => rest)(a)) : a));
      sync(history.push({ ...mol, atoms }), { message: `${frozen ? 'Froze' : 'Unfroze'} ${selection.length} atom${selection.length === 1 ? '' : 's'}${frozen ? '; the broom will not move them' : ''}` });
    },
    addHydrogens: () => {
      const { mol, selection } = get();
      const r = addHydrogens(mol, selection);
      if (!r.added) return set({ message: selection.length ? 'The selected atoms already have all their bonds' : 'No hydrogens missing: every atom already has its usual number of bonds' });
      sync(history.push(r.mol), { message: `Added ${r.added} hydrogen${r.added === 1 ? '' : 's'}${selection.length ? ' to the selected atoms' : ''}. The broom tidies the geometry.` });
    },
    removeHydrogens: () => {
      const { mol, selection } = get();
      const r = removeHydrogens(mol, selection);
      if (!r.removed) return set({ message: 'No hydrogens to remove' });
      sync(history.push(r.mol), { selection: [], message: `Removed ${r.removed} hydrogen${r.removed === 1 ? '' : 's'}${selection.length ? ' around the selection' : ''}` });
    },
    runBroom: async () => {
      if (get().busy) return;
      const start = get();
      const plan = broomPlan(start.mol, start.selection, useZone.getState(), start.activeTab);
      if (plan.kind === 'error') return set({ message: plan.message });
      set({ busy: true, message: plan.kind === 'pocket' ? 'Fitting into the pocket (the rest of the protein holds still)…' : 'Cleaning…' });
      try {
        if (plan.kind === 'pocket') {
          const fit = await loadPocketFit();
          await new Promise((r) => setTimeout(r, 30)); // let the message show before the work starts
          const mol = get().mol;
          if (mol !== start.mol) return;
          const r = fit.pocketFit(mol, plan);
          if (!r) return set({ message: 'Nothing to fit' });
          const moved = new Set([...r.ligand, ...r.sideChainAtoms]);
          const atoms = mol.atoms.map((a, i) => (moved.has(i) ? { ...a, position: r.positions[i] } : a));
          sync(history.push({ ...mol, atoms }));
          set({ message: fit.pocketFitMessage(mol, r) });
          return;
        }
        const engine = await loadChemistry();
        const r = engine.broom(engine.OCL, get().mol);
        if (r.mol !== get().mol) sync(history.push(r.mol));
        set({ message: r.message });
      } catch (e) {
        set({ message: `Broom failed: ${(e as Error).message}` });
      } finally {
        set({ busy: false });
      }
    },
    showGeometry: (positions, message) => {
      const mol = get().mol;
      if (positions.length !== mol.atoms.length) return;
      const next = { ...mol, atoms: mol.atoms.map((a, i) => (a.position === positions[i] ? a : { ...a, position: positions[i] })) };
      // looking at another shape adds no undo step, but the shape on screen is not the one in the file, so it does
      // count as unsaved: putting the geometry back (as the conformer list does when it closes) clears that again
      history.replace(next);
      sync(next, message ? { message } : {});
    },
    fitSelection: async () => {
      if (get().busy) return;
      const start = get();
      const mol0 = start.mol;
      const moving = start.selection.filter((i) => i < mol0.atoms.length && !mol0.atoms[i].hidden);
      if (!moving.length) return set({ message: 'Select the atoms that should move first; the rest of the structure holds still' });
      if (moving.length === mol0.atoms.filter((a) => !a.hidden).length) return set({ message: 'Everything is selected: leave out the part that should hold still (or use the broom to clean it all)' });
      set({ busy: true, message: 'Fitting the selection into the rest (it holds still)…' });
      try {
        const fit = await loadPocketFit();
        await new Promise((r) => setTimeout(r, 30)); // let the message show before the work starts
        const mol = get().mol;
        if (mol !== mol0) return;
        const r = fit.pocketFit(mol, { moving, search: useZone.getState().search || undefined });
        if (!r) return set({ message: 'Nothing to fit' });
        const moved = new Set(r.ligand);
        const atoms = mol.atoms.map((a, i) => (moved.has(i) ? { ...a, position: r.positions[i] } : a));
        sync(history.push({ ...mol, atoms }));
        set({ message: fit.pocketFitMessage(mol, r) });
      } catch (e) {
        set({ message: `Fit failed: ${(e as Error).message}` });
      } finally {
        set({ busy: false });
      }
    },
    pasteAtoms: (piece, opts) => {
      if (!piece.atoms.length) return [];
      const mol = history.present;
      const r = appendMolecule(mol, piece, opts?.inPlace ? [0, 0, 0] : pasteOffset(mol, piece));
      const n = r.indices.length;
      sync(history.push(r.mol), { selection: r.indices, message: opts?.message ?? `Pasted ${n} atom${n === 1 ? '' : 's'} (selected: G moves them)` });
      return r.indices;
    },
    duplicateSelected: () => {
      const { selection } = get();
      if (!selection.length) {
        get().say('Select atoms to duplicate first');
        return false;
      }
      const n = selection.length;
      get().pasteAtoms(extractAtoms(history.present, selection), { inPlace: true, message: `Duplicated ${n} atom${n === 1 ? '' : 's'}: move the copy (Esc takes it back)` });
      return true;
    },
    mirror: (normal) => {
      const { mol, selection } = get();
      const indices = selection.length ? selection : mol.atoms.map((_, i) => i);
      if (!indices.length) return set({ message: 'Nothing to mirror yet' });
      let n = normal;
      if (!n) {
        // left to right on screen: the camera's right-hand direction (its up is +Y)
        const cam = cameraBridge.get?.();
        const right = cam ? normalize(cross(sub(cam.target, cam.position), [0, 1, 0])) : null;
        n = right && right.every(Number.isFinite) && Math.hypot(...right) > 0.5 ? right : [1, 0, 0];
      }
      const inSel = new Set(indices);
      const tied = selection.length > 0 && mol.bonds.some((b) => inSel.has(b.a) !== inSel.has(b.b));
      const whole = indices.length === mol.atoms.length;
      sync(history.push(mirrorAtoms(mol, indices, centroid(mol.atoms, indices), n)), {
        message: whole
          ? 'Mirrored the molecule left to right: its mirror image (for a chiral molecule, the other enantiomer). Ctrl+Z undoes'
          : `Mirrored ${indices.length} selected atom${indices.length === 1 ? '' : 's'}${tied ? ': their bonds to the rest are now stretched (the broom tidies them)' : ''}`,
      });
    },
    symmetrize: (tolerance = 0.1) => {
      const { mol } = get();
      if (mol.atoms.length < 2) return set({ message: 'Nothing to symmetrize yet' });
      const r = symmetrizeCore(mol, tolerance);
      const moved = Math.max(0, ...mol.atoms.map((a, i) => Math.hypot(...a.position.map((v, k) => v - r.mol.atoms[i].position[k]))));
      if (moved < 1e-6) return set({ message: `Already exactly ${r.group.name}` });
      sync(history.push(r.mol), { message: `Symmetrized to ${r.group.name}: atoms moved at most ${moved.toFixed(3)} Å. Ctrl+Z undoes` });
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
    setAddElement: (addElement) => set({ addElement, addType: atomTypesFor(addElement)[0].id, tool: 'add' }),
    setBoxSelecting: (boxSelecting) => set({ boxSelecting }),
    setTransform: (transform) => set({ transform }),
    requestFrame: (atoms) => set({ frameRequest: get().frameRequest + 1, frameOn: atoms?.length ? atoms : null }),
    requestView: (dir) => set({ viewDir: dir, frameRequest: get().frameRequest + 1 }),
    say: (message) => set({ message }),
  };
});

/** Every open tab worth keeping (not empty, not the untouched startup sample), for saving the session. */
export function sessionSnapshot(): Session {
  const s = useEditor.getState();
  const tabs: SessionTab[] = [];
  let active = 0;
  for (const t of s.tabs) {
    const shown = t.id === s.activeTab;
    const d = shown ? null : docs.get(t.id);
    if (!shown && !d) continue;
    const h = shown ? history : d!.history;
    const log = shown ? s.log : d!.log;
    const drawing = shown ? (s.drawing != null ? (drawingBridge.get?.() ?? s.drawing) : null) : d!.drawing;
    if (drawing != null) {
      if (drawingBridge.isEmpty?.(drawing)) continue;
      if (shown) active = tabs.length;
      tabs.push({ fileName: shown ? s.fileName : d!.fileName, mol: emptyMolecule(), saved: null, log: null, frame: 0, keyframes: [], selection: [], camera: null, drawing: drawingBridge.forSession?.(drawing) ?? drawing });
      continue;
    }
    const keep = !!log || (h.present.atoms.length > 0 && !((shown ? scratch : d!.scratch) && !h.canUndo));
    if (!keep) continue;
    const sv = shown ? saved : d!.saved;
    if (shown) active = tabs.length;
    tabs.push({
      fileName: shown ? s.fileName : d!.fileName,
      mol: h.present,
      saved: sv === h.present ? null : sv,
      log,
      frame: shown ? s.frame : d!.frame,
      keyframes: shown ? s.keyframes : d!.keyframes,
      selection: shown ? s.selection : d!.selection,
      camera: shown ? (cameraBridge.get?.() ?? null) : d!.camera,
    });
  }
  return { version: 1, active, tabs };
}
