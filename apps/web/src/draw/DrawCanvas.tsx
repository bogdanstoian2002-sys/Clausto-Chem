import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '@clausto/viewport';
import { element } from '@clausto/core';
import { type DAtom, type Drawing, type Pt, angleOf, chargeText, deg, dist, isCurved, polar, rad, snapAngle, valenceProblems } from './model';
import { Ed, MERGE, addChain, addNumber, addRing, chainLength, chainPoints, deleteObjects, growBond, mergeLanded, moveObjects, nearestAtom, ringPoints, rotateObjects, bondDirection, type RingTarget } from './ops';
import { type Hit, boxOf, hitTest, movingIds, objectsInBox, wholeStructure } from './hit';
import { makeCtx, renderDrawing, textBox, textSize } from './render';
import { shownDoc, useDraw } from './store';
import { copySelection, deleteSelection, duplicate, edit, pasteInto, preloadChemistry, say, selectAll, saveDrawing, copyPicture, exportPng } from './actions';
import { cn } from '../lib/utils';
import { FormatBar, markKey } from './FormatBar';
import { ArrowTextEditor } from './Conditions';

/**
 * The paper of the 2D workspace: draws the drawing (the same SVG the exports write) on a white page, and turns
 * clicks and drags into edits according to the tool in hand.
 */

type Drag =
  | { kind: 'pan'; sx: number; sy: number; px: number; py: number }
  | { kind: 'move'; start: Pt; ids: Set<number>; moved: boolean }
  | { kind: 'box'; start: Pt; now: Pt; add: boolean }
  | { kind: 'bond'; from: number | null; start: Pt; moved: boolean }
  | { kind: 'chain'; from: number | null; start: Pt; moved: boolean }
  | { kind: 'arrow'; start: Pt; moved: boolean }
  | { kind: 'shape'; start: Pt; moved: boolean }
  | { kind: 'rotate'; c: Pt; a0: number; ids: Set<number>; base: Drawing }
  | { kind: 'arrowEnd'; id: number; end: 1 | 2 }
  | { kind: 'bend'; id: number }
  | { kind: 'resize'; id: number }
  | { kind: 'erase' };

const HELP: Record<string, string> = {
  select: 'Click to pick, Shift+click to add, drag a box round things · drag to move · double-click a structure to pick all of it · drag the round handle to turn',
  bond: 'Click an atom to add a bond, drag to aim it (30° steps, Shift: free) · click a bond to change it · on the paper: a new bond · hover an atom and press N, O, S, Cl (L), Br (B)…',
  chain: 'Drag from an atom or the paper: the chain grows with the drag (the count shows as you go)',
  ring: 'Click the paper for a ring, an atom to hang it there, a bond to fuse it',
  atom: 'Click an atom to change it, the paper for a new one, drag from an atom to bond a new one · double-click any atom to type a label',
  charge: 'Click an atom to add the charge (click again for more)',
  text: 'Click the paper to write, click a text to edit it · _2 subscript, ^+ superscript, **bold**',
  arrow: 'Drag to draw an arrow (15° steps, Shift: free) · then type reagents and conditions in the panel',
  shape: 'Click for a plus sign; drag a box (or click a structure) for brackets',
  erase: 'Click or drag over things to remove them',
  number: 'Click a structure to give it the next bold number',
};

const GRID = 0.5;

export function DrawCanvas() {
  const s = useDraw();
  const doc = shownDoc(s);
  const L = doc.style.bondLength;
  const rendered = useMemo(() => renderDrawing(doc), [doc]);
  const ctx = rendered.ctx;
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [hover, setHover] = useState<Hit>(null);
  const [pointer, setPointer] = useState<Pt | null>(null);
  const [boxRect, setBoxRect] = useState<{ a: Pt; b: Pt } | null>(null);
  const [label, setLabel] = useState<{ atom: number; value: string } | null>(null);
  /** The arrow whose reagents and conditions are being typed on the paper. */
  const [arrowEdit, setArrowEdit] = useState<number | null>(null);
  const [chainCount, setChainCount] = useState<number | null>(null);
  const [rotateText, setRotateText] = useState<string | null>(null);
  const space = useRef(false);
  /** When the last clicks of the bond and atom tools changed the drawing: a double-click takes them back. */
  const clickEdits = useRef<{ t: number; atom: number | null }[]>([]);
  const hoverRef = useRef<Hit>(null);
  hoverRef.current = hover;
  const pointerRef = useRef<Pt | null>(null);
  pointerRef.current = pointer;

  useEffect(() => preloadChemistry(), []);

  // ---------------- view
  const toPt = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const r = host.current!.getBoundingClientRect();
    const v = useDraw.getState();
    return { x: (e.clientX - r.left - v.panX) / v.zoom, y: (e.clientY - r.top - v.panY) / v.zoom };
  }, []);
  const fit = useCallback(() => {
    const el = host.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    if (!width || !height) return;
    const st = useDraw.getState();
    const r = renderDrawing(st.doc);
    const b = r.box;
    if (b.x1 - b.x0 < 1) return st.setView({ zoom: 2.6, panX: width * 0.4, panY: height * 0.42 });
    const zoom = Math.max(0.4, Math.min(4, Math.min((width - 120) / (b.x1 - b.x0), (height - 120) / (b.y1 - b.y0))));
    st.setView({ zoom, panX: width / 2 - ((b.x0 + b.x1) / 2) * zoom, panY: height / 2 - ((b.y0 + b.y1) / 2) * zoom });
  }, []);
  useEffect(() => {
    const go = () => requestAnimationFrame(fit);
    go();
    window.addEventListener('clausto:draw-fit', go);
    return () => window.removeEventListener('clausto:draw-fit', go);
  }, [fit]);
  const zoomAt = (factor: number, sx: number, sy: number) => {
    const v = useDraw.getState();
    const zoom = Math.max(0.3, Math.min(12, v.zoom * factor));
    const k = zoom / v.zoom;
    v.setView({ zoom, panX: sx - (sx - v.panX) * k, panY: sy - (sy - v.panY) * k });
  };
  useEffect(() => {
    const el = host.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else {
        const v = useDraw.getState();
        v.setView({ panX: v.panX - (e.shiftKey ? e.deltaY : e.deltaX), panY: v.panY - (e.shiftKey ? 0 : e.deltaY) });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const onZoom = (e: Event) => {
      const r = el.getBoundingClientRect();
      const f = (e as CustomEvent<number | 'fit'>).detail;
      if (f === 'fit') fit();
      else zoomAt(f, r.width / 2, r.height / 2);
    };
    window.addEventListener('clausto:draw-zoom', onZoom);
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('clausto:draw-zoom', onZoom);
    };
  }, [fit]);

  // ---------------- helpers
  const units = (p: Pt): Pt => ({ x: p.x / L, y: p.y / L });
  const snap = (u: Pt): Pt => (useDraw.getState().grid ? { x: Math.round(u.x / GRID) * GRID, y: Math.round(u.y / GRID) * GRID } : u);
  const tol = () => 6 / useDraw.getState().zoom;
  const hitAt = (p: Pt, skip?: Set<number>) => hitTest(makeCtx(useDraw.getState().doc), p, tol(), skip);
  const selection = s.selection;
  const selBox = useMemo(() => (selection.length ? boxOf(ctx, movingIds(doc, selection)) : null), [ctx, doc, selection]);
  const singleArrow = selection.length === 1 ? doc.arrows.find((a) => a.id === selection[0]) : undefined;
  const singleShape = selection.length === 1 ? doc.shapes.find((x) => x.id === selection[0] && x.kind !== 'plus') : undefined;
  const handleR = 7 / s.zoom;
  const rotHandle = selBox && !singleArrow ? { x: (selBox.x0 + selBox.x1) / 2, y: selBox.y0 - 22 / s.zoom } : null;

  const ringPlan = (p: Pt, hit: Hit) => {
    const st = useDraw.getState();
    const t: RingTarget = hit?.kind === 'atom' ? { kind: 'atom', id: hit.id } : hit?.kind === 'bond' ? { kind: 'bond', id: hit.id } : { kind: 'point', ...snap(units(p)) };
    return ringPoints(st.doc, st.opts.ringSize, t, units(p));
  };

  // ---------------- pointer
  const onDown = (e: React.PointerEvent) => {
    if (label) return;
    const st = useDraw.getState();
    if (st.editing !== null) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    // finish typing in a panel field first, and keep the browser from moving focus (a new text box takes it)
    (document.activeElement as HTMLElement | null)?.blur?.();
    e.preventDefault();
    const p = toPt(e);
    if (e.button === 1 || (e.button === 0 && space.current)) {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, px: st.panX, py: st.panY };
      return;
    }
    if (e.button !== 0) return;
    const u = units(p);
    // handles of the selection come first
    if (rotHandle && Math.hypot(p.x - rotHandle.x, p.y - rotHandle.y) < handleR * 1.6 && selBox) {
      const ids = movingIds(st.doc, st.selection);
      const c = { x: (selBox.x0 + selBox.x1) / 2 / L, y: (selBox.y0 + selBox.y1) / 2 / L };
      drag.current = { kind: 'rotate', c, a0: angleOf(c, u), ids, base: st.doc };
      return;
    }
    if (singleArrow) {
      for (const end of [1, 2] as const) {
        const q = end === 1 ? { x: singleArrow.x1 * L, y: singleArrow.y1 * L } : { x: singleArrow.x2 * L, y: singleArrow.y2 * L };
        if (Math.hypot(p.x - q.x, p.y - q.y) < handleR * 1.4) return void (drag.current = { kind: 'arrowEnd', id: singleArrow.id, end });
      }
      if (isCurved(singleArrow.kind)) {
        const m = curveMid(singleArrow);
        if (Math.hypot(p.x - m.x * L, p.y - m.y * L) < handleR * 1.4) return void (drag.current = { kind: 'bend', id: singleArrow.id });
      }
    }
    if (singleShape && Math.hypot(p.x - (singleShape.x + singleShape.w) * L, p.y - (singleShape.y + singleShape.h) * L) < handleR * 1.4) return void (drag.current = { kind: 'resize', id: singleShape.id });

    const hit = hitAt(p);
    const tool = st.tool;
    if (tool === 'select') {
      if (hit) {
        let sel = st.selection;
        if (e.shiftKey) sel = sel.includes(hit.id) ? sel.filter((i) => i !== hit.id) : [...sel, hit.id];
        else if (!sel.includes(hit.id)) sel = [hit.id];
        st.select(sel);
        drag.current = { kind: 'move', start: u, ids: movingIds(st.doc, sel), moved: false };
      } else {
        if (!e.shiftKey) st.select([]);
        drag.current = { kind: 'box', start: p, now: p, add: e.shiftKey };
      }
      return;
    }
    if (tool === 'erase') {
      if (hit) edit((ed) => deleteObjects(ed, [hit.id]));
      drag.current = { kind: 'erase' };
      return;
    }
    if (tool === 'bond' || tool === 'atom') {
      if (tool === 'bond' && hit?.kind === 'bond') return changeBond(hit.id);
      if (hit?.kind === 'atom') return void (drag.current = { kind: 'bond', from: hit.id, start: u, moved: false });
      if (tool === 'atom' && hit) return;
      return void (drag.current = { kind: 'bond', from: null, start: snap(u), moved: false });
    }
    if (tool === 'chain') return void (drag.current = { kind: 'chain', from: hit?.kind === 'atom' ? hit.id : null, start: hit?.kind === 'atom' ? u : snap(u), moved: false });
    if (tool === 'ring') {
      const pts = ringPlan(p, hit);
      edit((ed) => void addRing(ed, pts, st.opts.ringSize === 6 && st.opts.aromatic), st.opts.ringSize === 6 && st.opts.aromatic ? 'Added a benzene ring' : `Added a ${st.opts.ringSize}-membered ring`);
      return;
    }
    if (tool === 'charge') {
      if (hit?.kind !== 'atom') return say('Click an atom to charge it');
      const a = st.doc.atoms.find((x) => x.id === hit.id)!;
      const q = Math.max(-4, Math.min(4, (a.charge ?? 0) + st.opts.charge));
      edit((ed) => ed.updateAtom(hit.id, { charge: q || undefined }), q ? `Charge ${chargeText(q)}` : 'No charge');
      return;
    }
    if (tool === 'text') {
      if (hit?.kind === 'text') return st.setTool('text'), useDraw.setState({ editing: hit.id, selection: [hit.id] });
      const at = snap(u);
      let id = 0;
      edit((ed) => void ed.d.texts.push({ id: (id = ed.id()), x: at.x, y: at.y + 0.3, text: '' }));
      useDraw.setState({ editing: id, selection: [id] });
      return;
    }
    if (tool === 'arrow') return void (drag.current = { kind: 'arrow', start: snap(u), moved: false });
    if (tool === 'shape') return void (drag.current = { kind: 'shape', start: snap(u), moved: false });
    if (tool === 'number') {
      const atom = hit?.kind === 'atom' ? hit.id : hit?.kind === 'bond' ? st.doc.bonds.find((b) => b.id === hit.id)!.a : null;
      if (hit?.kind === 'text' && st.doc.texts.find((t) => t.id === hit.id)?.number) return useDraw.setState({ editing: hit.id, selection: [hit.id] });
      if (atom === null) return say('Click a structure to number it');
      edit((ed) => void addNumber(ed, atom), 'Numbered the compound');
    }
  };

  /** Bond tool on a bond: single ↔ double ↔ triple, a wedge flips, a different style replaces. */
  const changeBond = (id: number) => {
    const st = useDraw.getState();
    const b = st.doc.bonds.find((x) => x.id === id)!;
    const { order, bondStyle } = st.opts;
    edit((ed) => {
      if (bondStyle === 'wedge' || bondStyle === 'hash') {
        if (b.style === bondStyle) ed.updateBond(id, { a: b.b, b: b.a });
        else ed.updateBond(id, { style: bondStyle, order: 1 });
      } else if (bondStyle !== 'plain') ed.updateBond(id, { style: b.style === bondStyle ? 'plain' : bondStyle, order: bondStyle === 'dashed' ? b.order : 1 });
      else if (b.style !== 'plain' && b.style !== 'dashed') ed.updateBond(id, { style: 'plain', order });
      else if (order === 1) ed.updateBond(id, { order: ((b.order % 3) + 1) as 1 | 2 | 3 });
      else if (b.order === order && order === 2) {
        const sides = ['auto', 'center', 'left', 'right'] as const;
        ed.updateBond(id, { side: sides[(sides.indexOf(b.side ?? 'auto') + 1) % sides.length] });
      } else ed.updateBond(id, { order });
    });
  };

  const onMove = (e: React.PointerEvent) => {
    const p = toPt(e);
    setPointer(p);
    const g = drag.current;
    const st = useDraw.getState();
    const u = units(p);
    if (!g) {
      const h = hitAt(p);
      if (h?.kind !== hover?.kind || h?.id !== hover?.id) setHover(h);
      return;
    }
    if (g.kind === 'pan') return st.setView({ panX: g.px + e.clientX - g.sx, panY: g.py + e.clientY - g.sy });
    if (g.kind === 'box') {
      g.now = p;
      setBoxRect({ a: g.start, b: p });
      return;
    }
    if (g.kind === 'erase') {
      if (e.buttons !== 1) return;
      const h = hitAt(p);
      if (h) edit((ed) => deleteObjects(ed, [h.id]));
      return;
    }
    if (g.kind === 'move') {
      const dx = u.x - g.start.x;
      const dy = u.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * L * st.zoom < 3) return;
      g.moved = true;
      const ed = new Ed(st.doc);
      let ddx = dx;
      let ddy = dy;
      if (st.grid) {
        ddx = Math.round(dx / GRID) * GRID;
        ddy = Math.round(dy / GRID) * GRID;
      }
      moveObjects(ed, g.ids, ddx, ddy);
      useDraw.setState({ preview: ed.d });
      return;
    }
    if (g.kind === 'rotate') {
      let a = angleOf(g.c, u) - g.a0;
      if (!e.shiftKey) a = snapAngle(a, 15);
      const ed = new Ed(g.base);
      rotateObjects(ed, g.ids, a, g.c);
      useDraw.setState({ preview: ed.d });
      setRotateText(`${Math.round(((deg(a) % 360) + 540) % 360) - 180}°`);
      return;
    }
    if (g.kind === 'arrowEnd' || g.kind === 'bend' || g.kind === 'resize') {
      const ed = new Ed(st.doc);
      const w = snap(u);
      if (g.kind === 'arrowEnd') {
        ed.d.arrows = ed.d.arrows.map((a) => {
          if (a.id !== g.id) return a;
          const fixed = g.end === 1 ? { x: a.x2, y: a.y2 } : { x: a.x1, y: a.y1 };
          const ang = e.shiftKey ? angleOf(fixed, u) : snapAngle(angleOf(fixed, u), 15);
          const q = polar(fixed, Math.max(0.5, dist(fixed, u)), ang);
          return g.end === 1 ? { ...a, x1: q.x, y1: q.y } : { ...a, x2: q.x, y2: q.y };
        });
      } else if (g.kind === 'bend') {
        ed.d.arrows = ed.d.arrows.map((a) => {
          if (a.id !== g.id) return a;
          const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) || 1;
          const mx = (a.x1 + a.x2) / 2;
          const my = (a.y1 + a.y2) / 2;
          // signed distance of the pointer from the chord, along the normal the bend uses
          const off = ((u.x - mx) * (a.y2 - a.y1) - (u.y - my) * (a.x2 - a.x1)) / len;
          return { ...a, bend: Math.max(-1.2, Math.min(1.2, off / len)) };
        });
      } else {
        ed.d.shapes = ed.d.shapes.map((x) => (x.id === g.id ? { ...x, w: Math.max(0.4, w.x - x.x), h: Math.max(0.4, w.y - x.y) } : x));
      }
      useDraw.setState({ preview: ed.d });
      return;
    }
    if (g.kind === 'bond') {
      const from = g.from !== null ? st.doc.atoms.find((a) => a.id === g.from)! : g.start;
      if (!g.moved && dist(from, u) < 0.3) return;
      g.moved = true;
      useDraw.setState({ preview: bondPreview(st.doc, g, u, e.shiftKey) });
      return;
    }
    if (g.kind === 'chain') {
      const from = g.from !== null ? st.doc.atoms.find((a) => a.id === g.from)! : g.start;
      const d0 = dist(from, u);
      if (!g.moved && d0 < 0.3) return;
      g.moved = true;
      const n = chainLength(d0);
      const ang = e.shiftKey ? angleOf(from, u) : snapAngle(angleOf(from, u), 30);
      const ed = new Ed(st.doc);
      addChain(ed, chainPoints(from, ang, n, chainSide(st.doc, g.from, ang)), g.from ?? undefined);
      useDraw.setState({ preview: ed.d });
      setChainCount(n);
      return;
    }
    if (g.kind === 'arrow') {
      const end = snap(u);
      if (!g.moved && dist(g.start, end) < 0.4) return;
      g.moved = true;
      const ang = e.shiftKey ? angleOf(g.start, u) : snapAngle(angleOf(g.start, u), 15);
      const q = polar(g.start, Math.max(0.5, dist(g.start, u)), ang);
      const ed = new Ed(st.doc);
      ed.d.arrows.push({ id: ed.id(), x1: g.start.x, y1: g.start.y, x2: q.x, y2: q.y, kind: st.opts.arrow, ...(isCurved(st.opts.arrow) && { bend: 0.35 }) });
      useDraw.setState({ preview: ed.d });
      return;
    }
    if (g.kind === 'shape') {
      const end = snap(u);
      if (!g.moved && dist(g.start, end) < 0.3) return;
      g.moved = true;
      if (st.opts.shape === 'plus') return;
      const ed = new Ed(st.doc);
      ed.d.shapes.push({ id: ed.id(), kind: st.opts.shape, x: Math.min(g.start.x, end.x), y: Math.min(g.start.y, end.y), w: Math.abs(end.x - g.start.x), h: Math.abs(end.y - g.start.y) });
      useDraw.setState({ preview: ed.d });
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const g = drag.current;
    drag.current = null;
    setChainCount(null);
    setRotateText(null);
    const st = useDraw.getState();
    if (!g) return;
    const u = units(toPt(e));
    if (g.kind === 'pan' || g.kind === 'erase') return;
    if (g.kind === 'box') {
      setBoxRect(null);
      const a = g.start;
      const b = g.now;
      if (Math.hypot(a.x - b.x, a.y - b.y) * st.zoom < 3) return;
      const ids = objectsInBox(makeCtx(st.doc), { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });
      st.select(g.add ? [...new Set([...st.selection, ...ids])] : ids);
      return;
    }
    if (g.kind === 'move') {
      if (!g.moved || !st.preview) return useDraw.setState({ preview: null });
      const ed = new Ed(st.preview);
      mergeLanded(ed, g.ids);
      st.commit(ed.d);
      return;
    }
    if (g.kind === 'rotate' || g.kind === 'arrowEnd' || g.kind === 'bend' || g.kind === 'resize' || g.kind === 'chain' || g.kind === 'arrow') {
      // a new reaction arrow opens its reagents and conditions right away
      const ask = (id: number) => !isCurved(st.opts.arrow) && setArrowEdit(id);
      if (st.preview) {
        const added = g.kind === 'arrow' ? st.preview.arrows.at(-1)?.id : undefined;
        st.commit(st.preview, g.kind === 'chain' ? 'Added a chain' : undefined);
        if (added !== undefined) ask(added);
        return;
      }
      if (g.kind === 'chain') return clickBond(g, st.doc);
      if (g.kind === 'arrow') {
        const kind = st.opts.arrow;
        let id = 0;
        edit((ed) => void ed.d.arrows.push({ id: (id = ed.id()), x1: g.start.x, y1: g.start.y, x2: g.start.x + (isCurved(kind) ? 2 : 3), y2: g.start.y, kind, ...(isCurved(kind) && { bend: 0.35 }) }), 'Added an arrow: type what goes over and under it', () => [id]);
        ask(id);
      }
      return;
    }
    if (g.kind === 'bond') {
      if (st.preview) {
        const ed = new Ed(st.preview);
        st.commit(ed.d);
        return;
      }
      return clickBond(g, st.doc);
    }
    if (g.kind === 'shape') {
      if (st.preview) {
        const id = st.preview.shapes[st.preview.shapes.length - 1]?.id;
        return st.commit(st.preview, undefined, id ? [id] : undefined);
      }
      const kind = st.opts.shape;
      const hit = hitAt({ x: u.x * L, y: u.y * L });
      edit((ed) => {
        if (kind === 'plus') return void ed.d.shapes.push({ id: ed.id(), kind, x: g.start.x, y: g.start.y, w: 0.55, h: 0.55 });
        // brackets round the structure clicked, or a square to resize
        let box = { x0: g.start.x - 1.5, y0: g.start.y - 1.5, x1: g.start.x + 1.5, y1: g.start.y + 1.5 };
        if (hit?.kind === 'atom' || hit?.kind === 'bond') {
          const ids = wholeStructure(ed.d, hit.kind === 'atom' ? hit.id : ed.d.bonds.find((b) => b.id === hit.id)!.a);
          const bx = boxOf(makeCtx(ed.d), ids.filter((i) => !ed.d.texts.some((t) => t.id === i)));
          if (bx) box = { x0: bx.x0 / L - 0.4, y0: bx.y0 / L - 0.4, x1: bx.x1 / L + 0.4, y1: bx.y1 / L + 0.4 };
        }
        ed.d.shapes.push({ id: ed.id(), kind, x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0 });
      });
    }
  };

  /** A click (no drag) with the bond or atom tool. */
  const clickBond = (g: { from: number | null; start: Pt }, d: Drawing) => {
    const st = useDraw.getState();
    clickEdits.current = [...clickEdits.current.filter((c) => Date.now() - c.t < 700), { t: Date.now(), atom: g.from }];
    const { order, bondStyle, element: el, label: lab } = st.opts;
    const atomPatch = (): Partial<DAtom> => (lab ? { el: '*', label: lab } : { el, label: undefined });
    if (st.tool === 'atom') {
      if (g.from !== null) return edit((ed) => ed.updateAtom(g.from!, atomPatch()), `Changed the atom to ${lab ?? el}`);
      return edit((ed) => void ed.addAtom(g.start.x, g.start.y, lab ? '*' : el, lab ? { label: lab } : {}), `Placed ${lab ?? el}`);
    }
    if (g.from !== null)
      return edit((ed) => {
        const r = growBond(ed, g.from!, { order: bondStyle === 'plain' ? order : 1, style: bondStyle });
        return r.bond > 0;
      });
    edit((ed) => {
      const a = ed.addAtom(g.start.x, g.start.y);
      growBond(ed, a, { angle: rad(-30), order: bondStyle === 'plain' ? order : 1, style: bondStyle });
    });
    void d;
  };

  const onDouble = (e: React.MouseEvent) => {
    const st = useDraw.getState();
    const p = toPt(e);
    const hit = hitAt(p);
    if (!hit) return;
    if (hit.kind === 'text') return useDraw.setState({ editing: hit.id, selection: [hit.id] });
    if (hit.kind === 'arrow') {
      const ar = st.doc.arrows.find((x) => x.id === hit.id);
      if (ar && !isCurved(ar.kind)) return st.select([ar.id]), setArrowEdit(ar.id);
    }
    if (hit.kind === 'atom' && st.tool !== 'select') {
      const a = st.doc.atoms.find((x) => x.id === hit.id)!;
      // the clicks of this double-click already grew bonds from here: take them back before typing the label
      for (const c of clickEdits.current) if (Date.now() - c.t < 700 && c.atom === hit.id) useDraw.getState().undo();
      clickEdits.current = [];
      return setLabel({ atom: hit.id, value: a.label ?? (a.el === 'C' ? '' : a.el) });
    }
    if (hit.kind === 'atom' || hit.kind === 'bond') {
      const atom = hit.kind === 'atom' ? hit.id : st.doc.bonds.find((b) => b.id === hit.id)!.a;
      st.select(wholeStructure(st.doc, atom));
    }
  };

  // ---------------- keys
  useEffect(() => {
    const typing = () => !!(document.activeElement as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable=true],[cmdk-input]');
    const dialogOpen = () => !!document.querySelector('[role=dialog][data-state=open]');
    const onKey = (e: KeyboardEvent) => {
      if (useEditor.getState().drawing == null || typing() || dialogOpen()) return;
      const st = useDraw.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const stop = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (e.key === ' ') {
        space.current = true;
        return stop();
      }
      if (mod && k === 'z') return stop(), e.shiftKey ? st.redo() : st.undo();
      if (mod && k === 'y') return stop(), st.redo();
      if (mod && k === 'a') return stop(), selectAll();
      if (mod && k === 'd') return stop(), duplicate();
      if (mod && k === 's') return stop(), void saveDrawing();
      if (mod && k === 'p') return stop(), void exportPng();
      if (mod && e.shiftKey && k === 'c') return stop(), void copyPicture();
      if (mod) return; // copy, cut and paste come as their own events; Ctrl+F and the rest are the app's
      if (e.key === 'Delete' || e.key === 'Backspace') {
        stop();
        if (st.selection.length) return deleteSelection();
        const h = hoverRef.current;
        if (h) edit((ed) => deleteObjects(ed, [h.id]));
        return;
      }
      if (e.key === 'Escape') {
        stop();
        if (st.selection.length) return st.select([]);
        return st.setTool('select');
      }
      if (e.key.startsWith('Arrow') && st.selection.length) {
        stop();
        const step = e.shiftKey ? 0.5 : 0.05;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        return edit((ed) => moveObjects(ed, movingIds(ed.d, st.selection), dx, dy));
      }
      const h = hoverRef.current;
      // hover an atom and type its element, like ChemDraw
      if (h?.kind === 'atom') {
        const map: Record<string, string> = { c: 'C', n: 'N', o: 'O', s: 'S', p: 'P', f: 'F', h: 'H', i: 'I', l: 'Cl', b: 'Br', k: 'Si' };
        if (map[k] && !e.altKey) {
          stop();
          return edit((ed) => ed.updateAtom(h.id, { el: map[k], label: undefined }), `Changed the atom to ${map[k]}`);
        }
        if (e.key === '+' || e.key === '-' || e.key === '=') {
          stop();
          const a = st.doc.atoms.find((x) => x.id === h.id)!;
          const q = (a.charge ?? 0) + (e.key === '-' ? -1 : 1);
          return edit((ed) => ed.updateAtom(h.id, { charge: q || undefined }));
        }
        if (e.key === 'Enter') {
          stop();
          const a = st.doc.atoms.find((x) => x.id === h.id)!;
          return setLabel({ atom: h.id, value: a.label ?? (a.el === 'C' ? '' : a.el) });
        }
      }
      if (h?.kind === 'bond' && ['1', '2', '3'].includes(e.key)) {
        stop();
        return edit((ed) => ed.updateBond(h.id, { order: Number(e.key) as 1 | 2 | 3, style: 'plain' }));
      }
      if (h?.kind === 'bond' && (k === 'w' || k === 'h')) {
        stop();
        return edit((ed) => ed.updateBond(h.id, { order: 1, style: k === 'w' ? 'wedge' : 'hash' }));
      }
      const tools: Record<string, Parameters<typeof st.setTool>> = { v: ['select'], b: ['bond', { order: 1, bondStyle: 'plain' }], k: ['chain'], r: ['ring'], a: ['atom'], t: ['text'], w: ['arrow'], e: ['erase'] };
      if (tools[k] && !h) {
        stop();
        return st.setTool(...tools[k]);
      }
      if (k === 'g' && !h) {
        stop();
        return useDraw.setState({ grid: !st.grid });
      }
      if (e.key === '0' && !h) return stop(), fit();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') space.current = false;
    };
    const onCopy = (cut: boolean) => (e: ClipboardEvent) => {
      if (useEditor.getState().drawing == null || typing() || dialogOpen()) return;
      if (!useDraw.getState().selection.length) return;
      e.stopImmediatePropagation();
      copySelection(e, cut);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (useEditor.getState().drawing == null || typing() || dialogOpen()) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const p = pointerRef.current;
      void pasteInto(e.clipboardData?.getData('text/plain') ?? null, e.clipboardData?.getData('application/x-clausto-drawing') || null, p ? { x: p.x / useDraw.getState().doc.style.bondLength, y: p.y / useDraw.getState().doc.style.bondLength } : undefined);
    };
    const copy = onCopy(false);
    const cut = onCopy(true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('copy', copy, true);
    window.addEventListener('cut', cut, true);
    window.addEventListener('paste', onPaste, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('copy', copy, true);
      window.removeEventListener('cut', cut, true);
      window.removeEventListener('paste', onPaste, true);
    };
  }, [fit]);

  // ---------------- overlays
  const zoom = s.zoom;
  const px = (n: number) => n / zoom;
  const hl = 'var(--primary)';
  const overlay: React.ReactNode[] = [];
  const mark = (id: number, color: string, key: string, fill = 0.18) => {
    const a = ctx.byId.get(id);
    if (a) {
      const label = ctx.labels.get(id);
      if (label) overlay.push(<rect key={key} x={label.box.x0} y={label.box.y0} width={label.box.x1 - label.box.x0} height={label.box.y1 - label.box.y0} rx={px(3)} fill={color} fillOpacity={fill} stroke={color} strokeWidth={px(1)} />);
      else overlay.push(<circle key={key} cx={a.x * L} cy={a.y * L} r={Math.max(px(5), L * 0.2)} fill={color} fillOpacity={fill} stroke={color} strokeWidth={px(1)} />);
      return;
    }
    const b = doc.bonds.find((x) => x.id === id);
    if (b) {
      const A = ctx.byId.get(b.a);
      const B = ctx.byId.get(b.b);
      if (A && B) overlay.push(<line key={key} x1={A.x * L} y1={A.y * L} x2={B.x * L} y2={B.y * L} stroke={color} strokeOpacity={0.35} strokeWidth={Math.max(px(8), L * 0.25)} strokeLinecap="round" />);
      return;
    }
    const bx = boxOf(ctx, [id]);
    if (bx) overlay.push(<rect key={key} x={bx.x0 - px(3)} y={bx.y0 - px(3)} width={bx.x1 - bx.x0 + px(6)} height={bx.y1 - bx.y0 + px(6)} fill={color} fillOpacity={fill * 0.5} stroke={color} strokeWidth={px(1)} strokeDasharray={`${px(4)} ${px(3)}`} />);
  };
  const moving = drag.current?.kind === 'move' || drag.current?.kind === 'rotate';
  if (!moving) for (const id of selection) mark(id, hl, `sel-${id}`);
  if (hover && !drag.current && !selection.includes(hover.id)) mark(hover.id, s.tool === 'erase' ? '#ef4444' : hl, 'hover', 0.1);
  if (selBox && !moving && selection.length > 1)
    overlay.push(<rect key="selbox" x={selBox.x0 - px(6)} y={selBox.y0 - px(6)} width={selBox.x1 - selBox.x0 + px(12)} height={selBox.y1 - selBox.y0 + px(12)} fill="none" stroke={hl} strokeWidth={px(1)} strokeDasharray={`${px(5)} ${px(4)}`} />);
  if (rotHandle && !moving) {
    overlay.push(<line key="rotline" x1={rotHandle.x} y1={rotHandle.y + handleR} x2={rotHandle.x} y2={selBox!.y0 - px(6)} stroke={hl} strokeWidth={px(1)} />);
    overlay.push(<circle key="rot" data-handle="rotate" cx={rotHandle.x} cy={rotHandle.y} r={handleR} fill="white" stroke={hl} strokeWidth={px(1.5)} style={{ cursor: 'grab' }} />);
  }
  if (singleArrow && !moving) {
    for (const [x, y, k] of [[singleArrow.x1, singleArrow.y1, 'e1'], [singleArrow.x2, singleArrow.y2, 'e2']] as const) overlay.push(<circle key={k} cx={x * L} cy={y * L} r={handleR * 0.8} fill="white" stroke={hl} strokeWidth={px(1.5)} />);
    if (isCurved(singleArrow.kind)) {
      const m = curveMid(singleArrow);
      overlay.push(<rect key="bend" x={m.x * L - handleR * 0.7} y={m.y * L - handleR * 0.7} width={handleR * 1.4} height={handleR * 1.4} fill="white" stroke={hl} strokeWidth={px(1.5)} />);
    }
  }
  if (singleShape && !moving) overlay.push(<rect key="resize" x={(singleShape.x + singleShape.w) * L - handleR * 0.7} y={(singleShape.y + singleShape.h) * L - handleR * 0.7} width={handleR * 1.4} height={handleR * 1.4} fill="white" stroke={hl} strokeWidth={px(1.5)} />);
  if (boxRect) {
    const { a, b } = boxRect;
    overlay.push(<rect key="box" x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(a.x - b.x)} height={Math.abs(a.y - b.y)} fill={hl} fillOpacity={0.06} stroke={hl} strokeWidth={px(1)} />);
  }
  // atoms with more bonds than they can make: a red box, as ChemDraw draws it (never in the exports)
  if (!moving)
    for (const [id, why] of valenceProblems(doc, ctx.adj, ctx.sums)) {
      const a = ctx.byId.get(id);
      if (!a) continue;
      const lb = ctx.labels.get(id)?.box;
      const r = Math.max(px(6), L * 0.22);
      const bx = lb ?? { x0: a.x * L - r, y0: a.y * L - r, x1: a.x * L + r, y1: a.y * L + r };
      overlay.push(
        <rect key={`val-${id}`} data-valence={id} x={bx.x0 - px(2)} y={bx.y0 - px(2)} width={bx.x1 - bx.x0 + px(4)} height={bx.y1 - bx.y0 + px(4)} fill="none" stroke="#dc2626" strokeWidth={px(1.2)} style={{ pointerEvents: 'all' }}>
          <title>{why}</title>
        </rect>,
      );
    }
  // the ring the ring tool would put down
  if (s.tool === 'ring' && pointer && !drag.current) {
    const pts = ringPlan(pointer, hover);
    overlay.push(<polygon key="ghost" points={pts.map((q) => `${q.x * L},${q.y * L}`).join(' ')} fill="none" stroke={hl} strokeOpacity={0.6} strokeWidth={px(1.5)} strokeDasharray={`${px(4)} ${px(3)}`} />);
  }
  // where a click of the bond tool on an atom would put the bond
  if ((s.tool === 'bond' || s.tool === 'chain') && hover?.kind === 'atom' && !drag.current) {
    const a = ctx.byId.get(hover.id)!;
    const q = polar(a, 1, bondDirection(doc, a.id, ctx.adj));
    overlay.push(<line key="bghost" x1={a.x * L} y1={a.y * L} x2={q.x * L} y2={q.y * L} stroke={hl} strokeOpacity={0.55} strokeWidth={px(1.5)} strokeDasharray={`${px(4)} ${px(3)}`} />);
  }

  // grid dots
  const gridPattern = s.grid ? (
    <defs>
      <pattern id="draw-grid" width={GRID * L} height={GRID * L} patternUnits="userSpaceOnUse">
        <circle cx={0} cy={0} r={px(1.1)} fill="#94a3b8" />
      </pattern>
    </defs>
  ) : null;

  const editingText = s.editing !== null ? doc.texts.find((t) => t.id === s.editing) : undefined;
  const editArrow = arrowEdit !== null ? doc.arrows.find((a) => a.id === arrowEdit) : undefined;
  const labelAtom = label ? doc.atoms.find((a) => a.id === label.atom) : undefined;
  const cursor = s.tool === 'select' ? (hover ? 'move' : 'default') : s.tool === 'text' ? 'text' : s.tool === 'erase' ? 'not-allowed' : 'crosshair';

  return (
    <div ref={host} className="draw-canvas absolute inset-0 overflow-hidden bg-[#eef0f3] dark:bg-[#1b1d22]" data-tour="draw-canvas">
      <svg
        className="absolute inset-0 size-full touch-none select-none"
        style={{ cursor }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={() => {
          setPointer(null);
          if (!drag.current) setHover(null);
        }}
        onDoubleClick={onDouble}
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Drawing"
        role="img"
      >
        {gridPattern}
        <g transform={`translate(${s.panX} ${s.panY}) scale(${zoom})`}>
          {/* the paper: white like a page, whatever the theme */}
          <rect x={-5000} y={-5000} width={10000} height={10000} fill={doc.style.background === 'transparent' ? '#ffffff' : doc.style.background} />
          {s.grid && <rect x={-5000} y={-5000} width={10000} height={10000} fill="url(#draw-grid)" />}
          <g dangerouslySetInnerHTML={{ __html: rendered.body }} />
          {overlay}
        </g>
      </svg>
      {chainCount !== null && pointer && (
        <div className="draw-badge" style={{ left: pointer.x * zoom + s.panX + 14, top: pointer.y * zoom + s.panY + 10 }}>
          {chainCount} bond{chainCount === 1 ? '' : 's'}
        </div>
      )}
      {rotateText && pointer && (
        <div className="draw-badge" style={{ left: pointer.x * zoom + s.panX + 14, top: pointer.y * zoom + s.panY + 10 }}>
          {rotateText}
        </div>
      )}
      {editingText && <TextEditor key={editingText.id} id={editingText.id} />}
      {editArrow && (
        <ArrowTextEditor
          key={editArrow.id}
          arrow={editArrow}
          left={Math.max(8, Math.min(((editArrow.x1 + editArrow.x2) / 2) * L * zoom + s.panX - 200, (host.current?.clientWidth ?? 800) - 410))}
          top={(() => {
            // under the arrow if it fits, else over it, else as high as it goes
            const H = host.current?.clientHeight ?? 700;
            const tall = Math.min(440, H - 16);
            const under = Math.max(editArrow.y1, editArrow.y2) * L * zoom + s.panY + 34;
            const over = Math.min(editArrow.y1, editArrow.y2) * L * zoom + s.panY - 34 - tall;
            return under + tall <= H - 8 ? under : over >= 8 ? over : Math.max(8, H - 8 - tall);
          })()}
          onClose={() => setArrowEdit(null)}
        />
      )}
      {labelAtom && label && (
        <input
          autoFocus
          id="draw-label-input"
          className="draw-label-input"
          style={{ left: labelAtom.x * L * zoom + s.panX - 40, top: labelAtom.y * L * zoom + s.panY - 14 }}
          value={label.value}
          placeholder="N, OMe, R¹…"
          onChange={(e) => setLabel({ ...label, value: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setLabel(null);
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={() => {
            applyLabel(label.atom, label.value);
            setLabel(null);
          }}
        />
      )}
      <div className={cn('draw-help', (s.editing !== null || label) && 'opacity-0')} aria-live="polite">
        {HELP[s.tool]}
      </div>
    </div>
  );
}

/** Which way a dragged chain's zigzag starts: away from the bond already on the atom. */
function chainSide(d: Drawing, from: number | null, ang: number): 1 | -1 {
  if (from === null) return -1;
  const a = d.atoms.find((x) => x.id === from)!;
  const n = d.bonds.find((b) => b.a === from || b.b === from);
  if (!n) return -1;
  const o = d.atoms.find((x) => x.id === (n.a === from ? n.b : n.a))!;
  const back = angleOf(a, o);
  const up = Math.cos(ang + rad(30) - back);
  const down = Math.cos(ang - rad(30) - back);
  return up < down ? 1 : -1;
}

function curveMid(ar: { x1: number; y1: number; x2: number; y2: number; bend?: number }) {
  const len = Math.hypot(ar.x2 - ar.x1, ar.y2 - ar.y1) || 1;
  const b = ar.bend ?? 0.35;
  return { x: (ar.x1 + ar.x2) / 2 + ((ar.y2 - ar.y1) / len) * b * len, y: (ar.y1 + ar.y2) / 2 - ((ar.x2 - ar.x1) / len) * b * len };
}

/** The bond (or labelled atom) being dragged out from an atom or a point. */
function bondPreview(d: Drawing, g: { from: number | null; start: Pt }, u: Pt, free: boolean): Drawing {
  const st = useDraw.getState();
  const ed = new Ed(d);
  const from = g.from ?? ed.addAtom(g.start.x, g.start.y);
  const A = ed.atom(from)!;
  const onto = nearestAtom(ed.d, u, MERGE * 1.6, new Set([from]));
  const ang = free ? angleOf(A, u) : snapAngle(angleOf(A, u), 30);
  const end = onto ?? polar(A, free ? Math.max(0.3, dist(A, u)) : 1, ang);
  const atomTool = st.tool === 'atom';
  const el = atomTool && !st.opts.label ? st.opts.element : 'C';
  const b = onto ? onto.id : ed.addAtom(end.x, end.y, atomTool && st.opts.label ? '*' : el, atomTool && st.opts.label ? { label: st.opts.label } : {});
  const order = atomTool ? 1 : st.opts.bondStyle === 'plain' ? st.opts.order : 1;
  ed.addBond(from, b, order, atomTool ? 'plain' : st.opts.bondStyle);
  return ed.d;
}

/** What was typed on an atom: an element (n → N, cl → Cl) or else a label (OMe, R¹, D). */
function applyLabel(atom: number, raw: string) {
  const v = raw.trim();
  const sym = v ? v[0].toUpperCase() + v.slice(1).toLowerCase() : 'C';
  const isEl = !!element(sym) && sym !== 'X' && /^[A-Za-z]{1,2}$/.test(v);
  edit((ed) => ed.updateAtom(atom, isEl ? { el: sym, label: undefined } : { el: '*', label: v.replace(/(R|X|Y)(\d)$/, (_, a, n) => a + '¹²³⁴⁵⁶⁷⁸⁹'[Number(n) - 1]) }), isEl ? `Changed the atom to ${sym}` : `Labelled the atom ${v}`);
}

/** Typing into a text box, right on the paper. */
function TextEditor({ id }: { id: number }) {
  const s = useDraw();
  const t = s.doc.texts.find((x) => x.id === id);
  const [value, setValue] = useState(t?.text ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  if (!t) return null;
  const d = s.doc;
  const L = d.style.bondLength;
  const size = textSize(t, d) * s.zoom;
  const b = textBox(t, d);
  const done = () => {
    const v = value.replace(/\s+$/, '');
    useDraw.setState({ editing: null });
    if (!v) return edit((ed) => deleteObjects(ed, [id]), undefined, () => []);
    if (v !== t.text) edit((ed) => ed.updateText(id, { text: v }));
  };
  const box = { left: b.x0 * s.zoom + s.panX - 4, top: (t.y * L - textSize(t, d) * 0.95) * s.zoom + s.panY - 4 };
  return (
    <div className="absolute z-20" style={box} onPointerDown={(e) => e.stopPropagation()}>
      <FormatBar target={ref} onChange={setValue} className={cn('draw-fmt-float absolute left-0 w-max rounded-md border border-border bg-popover p-0.5 shadow-md', box.top < 44 ? 'top-full mt-1' : 'bottom-full mb-1')} />
      <textarea
        ref={ref}
        id="draw-text-input"
        className="draw-text-input"
        style={{ position: 'static', fontSize: size, fontFamily: t.font ?? d.style.font, fontWeight: t.weight, minWidth: Math.max(80, (b.x1 - b.x0) * s.zoom + 24), textAlign: t.align ?? 'left' }}
        value={value}
        rows={Math.max(1, value.split('\n').length)}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (markKey(e, setValue)) return;
          if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) e.currentTarget.blur();
        }}
        onBlur={done}
        aria-label="Text"
      />
    </div>
  );
}
