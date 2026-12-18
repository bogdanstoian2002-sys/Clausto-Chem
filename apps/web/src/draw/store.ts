import { create } from 'zustand';
import { drawingBridge, useEditor } from '@clausto/viewport';
import { type ArrowKind, type BondOrder, type BondStyle, type Drawing, type ShapeKind, emptyDrawing, isEmptyDrawing, normalizeDrawing } from './model';

/**
 * The shown 2D drawing: its document, undo history, selection, tool and view. One drawing is live at a time; when
 * its tab is set aside the 3D editor store keeps it (through drawingBridge) and gives it back on return.
 */

export type Tool = 'select' | 'bond' | 'chain' | 'ring' | 'atom' | 'charge' | 'text' | 'arrow' | 'shape' | 'erase' | 'number';

export interface ToolOptions {
  order: BondOrder;
  bondStyle: BondStyle;
  ringSize: number;
  aromatic: boolean;
  /** What the atom tool writes: an element symbol, or a label (placeholder or abbreviation). */
  element: string;
  label: string | null;
  charge: 1 | -1;
  arrow: ArrowKind;
  shape: ShapeKind;
}

/** What a drawing tab keeps while another tab is shown. */
export interface DrawPayload {
  doc: Drawing;
  past: Drawing[];
  future: Drawing[];
  /** The drawing as last saved (unsaved compares against it). */
  saved: Drawing;
}

export interface DrawState extends DrawPayload {
  /** A drag in progress, drawn instead of `doc` until it is let go. */
  preview: Drawing | null;
  selection: number[];
  tool: Tool;
  opts: ToolOptions;
  /** Screen pixels per point, and where the drawing's origin sits on screen. */
  zoom: number;
  panX: number;
  panY: number;
  grid: boolean;
  /** The text being typed into (its id), or null. */
  editing: number | null;
  commit: (doc: Drawing, message?: string, select?: number[]) => void;
  undo: () => void;
  redo: () => void;
  select: (ids: number[]) => void;
  setTool: (tool: Tool, opts?: Partial<ToolOptions>) => void;
  setOpts: (opts: Partial<ToolOptions>) => void;
  setView: (v: Partial<Pick<DrawState, 'zoom' | 'panX' | 'panY'>>) => void;
  markSaved: () => void;
  load: (p: unknown) => void;
}

const LIMIT = 200;

export const DEFAULT_OPTS: ToolOptions = { order: 1, bondStyle: 'plain', ringSize: 6, aromatic: true, element: 'C', label: null, charge: 1, arrow: 'forward', shape: 'plus' };

function payloadOf(raw: unknown): DrawPayload {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<DrawPayload> & { drawing?: unknown };
  // a session keeps {doc, saved}; a fresh tab is {}; a file read in is the drawing itself
  const doc = p.doc ? normalizeDrawing(p.doc) : 'atoms' in (p as object) ? normalizeDrawing(p) : emptyDrawing();
  const saved = p.saved ? (p.saved === p.doc ? doc : normalizeDrawing(p.saved)) : doc;
  return { doc, saved, past: Array.isArray(p.past) ? p.past : [], future: Array.isArray(p.future) ? p.future : [] };
}

const unsaved = (p: DrawPayload) => p.doc !== p.saved && !isEmptyDrawing(p.doc);

/** Rewrites what follows from the structures (the stereo labels) on every change; set once OpenChemLib is loaded. */
let decorate: ((d: Drawing) => Drawing) | null = null;
export const setDecorator = (f: ((d: Drawing) => Drawing) | null) => {
  decorate = f;
};

export const useDraw = create<DrawState>((set, get) => {
  /** Tell the tab bar whether the shown drawing has unsaved edits. */
  const flag = () => {
    const u = unsaved(get());
    if (useEditor.getState().drawingUnsaved !== u) useEditor.setState({ drawingUnsaved: u });
  };
  return {
    doc: emptyDrawing(),
    past: [],
    future: [],
    saved: emptyDrawing(),
    preview: null,
    selection: [],
    tool: 'bond',
    opts: DEFAULT_OPTS,
    zoom: 2.6,
    panX: 0,
    panY: 0,
    grid: false,
    editing: null,
    commit: (doc, message, select) => {
      const s = get();
      if (doc === s.doc) return set({ preview: null });
      if (decorate) doc = decorate(doc);
      set({ doc, past: [...s.past.slice(-LIMIT), s.doc], future: [], preview: null, ...(select && { selection: select }) });
      flag();
      if (message) useEditor.getState().say(message);
    },
    undo: () => {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return;
      set({ doc: prev, past: s.past.slice(0, -1), future: [s.doc, ...s.future], preview: null, selection: [], editing: null });
      flag();
    },
    redo: () => {
      const s = get();
      const next = s.future[0];
      if (!next) return;
      set({ doc: next, past: [...s.past, s.doc], future: s.future.slice(1), preview: null, selection: [], editing: null });
      flag();
    },
    select: (selection) => set({ selection }),
    setTool: (tool, opts) => set({ tool, opts: { ...get().opts, ...opts }, ...(tool !== 'select' && { selection: [] }), editing: null }),
    setOpts: (opts) => set({ opts: { ...get().opts, ...opts } }),
    setView: (v) => set(v),
    markSaved: () => {
      set({ saved: get().doc });
      flag();
    },
    load: (raw) => {
      const p = payloadOf(raw);
      set({ ...p, preview: null, selection: [], editing: null });
      // centre the drawing in the view next time the canvas measures itself
      window.dispatchEvent?.(new CustomEvent('clausto:draw-fit'));
    },
  };
});

/** The drawing on screen (the drag preview while there is one). */
export const shownDoc = (s: DrawState) => s.preview ?? s.doc;

drawingBridge.get = () => {
  const s = useDraw.getState();
  return { doc: s.doc, past: s.past, future: s.future, saved: s.saved } satisfies DrawPayload;
};
drawingBridge.set = (raw) => useDraw.getState().load(raw);
drawingBridge.forSession = (raw) => {
  const p = payloadOf(raw);
  // undo history is not kept between visits, like the 3D tabs
  return { doc: p.doc, saved: p.saved === p.doc ? p.doc : p.saved };
};
drawingBridge.unsavedOf = (raw) => unsaved(payloadOf(raw));
drawingBridge.isEmpty = (raw) => isEmptyDrawing(payloadOf(raw).doc);

/** Open a new drawing tab (empty, or with this drawing in it). */
export function newDrawingTab(doc?: Drawing, fileName?: string) {
  useEditor.getState().newDrawing(doc ? { doc, saved: doc } : {}, fileName);
}
