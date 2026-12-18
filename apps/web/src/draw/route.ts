import type * as OCLNamespace from 'openchemlib';
import type { CheckedRoute } from '@clausto/chem';
import { type Drawing, approxMeasure, emptyDrawing } from './model';
import { Ed, addNumber, insertDrawing } from './ops';
import { drawingFromSmiles } from './ocl';
import { renderDrawing } from './render';

/**
 * A synthesis route from Claude as an editable drawing: each compound a structure with its bold number, the
 * reagents over each arrow and the conditions and yield under it, rows wrapping like a journal scheme. From here
 * it is an ordinary drawing: restyle it, move things, add a caption.
 */
type OCL = typeof OCLNamespace;

/** How wide a row may grow (bond lengths) before the scheme wraps. */
const ROW = 34;

export function routeDrawing(OCL: OCL, checked: CheckedRoute, unprecedented: (i: number) => boolean = () => false): Drawing {
  const ed = new Ed(emptyDrawing());
  const L = ed.d.style.bondLength;
  const size = ed.d.style.fontSize;
  const gap = 0.5;
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let shown = -1;

  /** A compound's structure and how much room it takes (labels included), in bond lengths. */
  const parts = new Map<number, { part: Drawing; w: number; h: number; x0: number; cy: number }>();
  const partOf = (compound: number) => {
    let p = parts.get(compound);
    if (!p) {
      const part = drawingFromSmiles(OCL, checked.compounds[compound].smiles);
      const b = renderDrawing(part, approxMeasure).box;
      p = { part, w: (b.x1 - b.x0) / L, h: (b.y1 - b.y0) / L, x0: b.x0 / L, cy: (b.y0 + b.y1) / 2 / L };
      parts.set(compound, p);
    }
    return p;
  };
  const place = (compound: number) => {
    const c = checked.compounds[compound];
    const p = partOf(compound);
    if (!p.part.atoms.length) return;
    const ids = insertDrawing(ed, p.part, x - p.x0, y - p.cy);
    if (c.number !== null) addNumber(ed, ids[0], String(c.number));
    x += p.w + gap;
    rowHeight = Math.max(rowHeight, p.h);
  };
  const plus = () => {
    ed.d.shapes.push({ id: ed.id(), kind: 'plus', x: x + 0.35, y, w: 0.55, h: 0.55 });
    x += 0.7 + gap;
  };
  const wrap = () => {
    y += Math.max(rowHeight, 2) + 3.2;
    x = 0;
    rowHeight = 0;
  };

  checked.steps.forEach((s, i) => {
    const drawn = s.reactants.filter((p) => p.draw && p.compound !== shown);
    const above = [s.step.reagents ?? '', unprecedented(i) ? '†' : ''].filter(Boolean).join(' ');
    const below = [s.step.conditions, s.step.yield].filter(Boolean).join('\n');
    const labelW = Math.max(...[above, ...below.split('\n')].map((l) => approxMeasure(l, size, '') / L), 2);
    const len = Math.max(3, labelW + 0.8);
    // the whole step must fit on the row: else a new row, starting again from the compound carried over
    const need = drawn.reduce((t, p) => t + partOf(p.compound).w + 1.2 + gap, 0) + len + partOf(s.main).w;
    if (x > 0 && x + need > ROW) {
      wrap();
      if (shown >= 0) place(shown);
    }
    drawn.forEach((p, k) => {
      if (k > 0 || x > 0) plus();
      place(p.compound);
    });
    ed.d.arrows.push({ id: ed.id(), x1: x, y1: y, x2: x + len, y2: y, kind: 'forward', ...(above && { above }), ...(below && { below }) });
    x += len + gap;
    place(s.main);
    shown = s.main;
  });
  if (checked.route.title) {
    const ys = ed.d.atoms.map((a) => a.y);
    ed.d.texts.push({ id: ed.id(), x: 0, y: (ys.length ? Math.max(...ys) : 0) + 3, text: `Scheme 1. ${checked.route.title}`, caption: true });
  }
  return ed.d;
}
