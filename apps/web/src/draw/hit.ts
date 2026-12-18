import { type Drawing, type Pt, curvePoint, distToSegment, isCurved } from './model';
import { type Box, type Ctx, P, arrowHeadSize, textBox } from './render';
import { anchorOf, component } from './model';

/** What is under the pointer. */
export type Hit = { kind: 'atom' | 'bond' | 'text' | 'arrow' | 'shape'; id: number } | null;

/** Box of an arrow's labels (pt), so clicking the reagents picks the arrow. */
function arrowLabelBoxes(ctx: Ctx, id: number): Box[] {
  const ar = ctx.d.arrows.find((a) => a.id === id)!;
  const L = ctx.L;
  const size = ctx.d.style.fontSize;
  const mx = ((ar.x1 + ar.x2) / 2) * L;
  const my = ((ar.y1 + ar.y2) / 2) * L;
  const out: Box[] = [];
  const width = (s: string) => Math.max(...s.split('\n').map((l) => ctx.measure(l, size, ctx.d.style.font)));
  if (ar.above) {
    const n = ar.above.split('\n').length;
    const w = width(ar.above);
    out.push({ x0: mx - w / 2, x1: mx + w / 2, y0: my - size * (1.4 + 1.25 * (n - 1)), y1: my });
  }
  if (ar.below) {
    const n = ar.below.split('\n').length;
    const w = width(ar.below);
    out.push({ x0: mx - w / 2, x1: mx + w / 2, y0: my, y1: my + size * (1.4 + 1.25 * (n - 1)) });
  }
  return out;
}

const inBox = (b: Box, p: Pt, pad = 0) => p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad;

/** The object under a point (pt), within `tol` points; atoms win over bonds, bonds over the rest. */
export function hitTest(ctx: Ctx, p: Pt, tol: number, skip?: Set<number>): Hit {
  const d = ctx.d;
  let best: Hit = null;
  let bd = Infinity;
  for (const a of d.atoms) {
    if (skip?.has(a.id)) continue;
    const q = P(ctx, a);
    const label = ctx.labels.get(a.id);
    let r = Math.hypot(p.x - q.x, p.y - q.y);
    if (label && inBox(label.box, p)) r = Math.min(r, tol * 0.5);
    if (r < Math.max(tol, ctx.L * 0.22) && r < bd) {
      bd = r;
      best = { kind: 'atom', id: a.id };
    }
  }
  if (best) return best;
  for (const b of d.bonds) {
    if (skip?.has(b.id)) continue;
    const A = ctx.byId.get(b.a);
    const B = ctx.byId.get(b.b);
    if (!A || !B) continue;
    const r = distToSegment(p, P(ctx, A), P(ctx, B));
    if (r < Math.max(tol, ctx.L * 0.15) && r < bd) {
      bd = r;
      best = { kind: 'bond', id: b.id };
    }
  }
  if (best) return best;
  for (const t of d.texts) {
    if (skip?.has(t.id)) continue;
    if (inBox(textBox(t, d, ctx.measure), p, tol * 0.5)) return { kind: 'text', id: t.id };
  }
  for (const ar of d.arrows) {
    if (skip?.has(ar.id)) continue;
    let r: number;
    if (isCurved(ar.kind)) {
      r = Infinity;
      for (let i = 0; i < 24; i++) {
        const u = curvePoint(ar, i / 24);
        const v = curvePoint(ar, (i + 1) / 24);
        r = Math.min(r, distToSegment(p, P(ctx, u), P(ctx, v)));
      }
    } else r = distToSegment(p, { x: ar.x1 * ctx.L, y: ar.y1 * ctx.L }, { x: ar.x2 * ctx.L, y: ar.y2 * ctx.L });
    if (r < Math.max(tol, arrowHeadSize(d).half * 2) || arrowLabelBoxes(ctx, ar.id).some((b) => inBox(b, p))) return { kind: 'arrow', id: ar.id };
  }
  for (const sh of d.shapes) {
    if (skip?.has(sh.id)) continue;
    const L = ctx.L;
    if (sh.kind === 'plus') {
      if (Math.hypot(p.x - sh.x * L, p.y - sh.y * L) < Math.max(tol, (sh.w * L) / 2 + 2)) return { kind: 'shape', id: sh.id };
      continue;
    }
    const b: Box = { x0: sh.x * L, y0: sh.y * L, x1: (sh.x + sh.w) * L, y1: (sh.y + sh.h) * L };
    // brackets are picked by their edges (clicking inside them picks what they hold)
    const nearEdge = inBox(b, p, tol) && (Math.abs(p.x - b.x0) < tol * 1.5 || Math.abs(p.x - b.x1) < tol * 1.5 || Math.abs(p.y - b.y0) < tol || Math.abs(p.y - b.y1) < tol);
    if (nearEdge) return { kind: 'shape', id: sh.id };
  }
  return null;
}

/** Box of one object (pt). */
export function objectBox(ctx: Ctx, id: number): Box | null {
  const d = ctx.d;
  const L = ctx.L;
  const a = ctx.byId.get(id);
  if (a) {
    const l = ctx.labels.get(id);
    const q = P(ctx, a);
    return l ? l.box : { x0: q.x, y0: q.y, x1: q.x, y1: q.y };
  }
  const b = d.bonds.find((x) => x.id === id);
  if (b) {
    const A = P(ctx, ctx.byId.get(b.a)!);
    const B = P(ctx, ctx.byId.get(b.b)!);
    return { x0: Math.min(A.x, B.x), y0: Math.min(A.y, B.y), x1: Math.max(A.x, B.x), y1: Math.max(A.y, B.y) };
  }
  const t = d.texts.find((x) => x.id === id);
  if (t) return textBox(t, d, ctx.measure);
  const ar = d.arrows.find((x) => x.id === id);
  if (ar) {
    const pts = isCurved(ar.kind) ? [0, 0.25, 0.5, 0.75, 1].map((u) => curvePoint(ar, u)) : [{ x: ar.x1, y: ar.y1 }, { x: ar.x2, y: ar.y2 }];
    const bx = { x0: Math.min(...pts.map((q) => q.x * L)), y0: Math.min(...pts.map((q) => q.y * L)), x1: Math.max(...pts.map((q) => q.x * L)), y1: Math.max(...pts.map((q) => q.y * L)) };
    for (const lb of arrowLabelBoxes(ctx, id)) union(bx, lb);
    return bx;
  }
  const sh = d.shapes.find((x) => x.id === id);
  if (sh) {
    if (sh.kind === 'plus') return { x0: (sh.x - sh.w / 2) * L, y0: (sh.y - sh.w / 2) * L, x1: (sh.x + sh.w / 2) * L, y1: (sh.y + sh.w / 2) * L };
    return { x0: sh.x * L, y0: sh.y * L, x1: (sh.x + sh.w) * L, y1: (sh.y + sh.h) * L };
  }
  return null;
}

function union(a: Box, b: Box) {
  a.x0 = Math.min(a.x0, b.x0);
  a.y0 = Math.min(a.y0, b.y0);
  a.x1 = Math.max(a.x1, b.x1);
  a.y1 = Math.max(a.y1, b.y1);
}

export function boxOf(ctx: Ctx, ids: Iterable<number>): Box | null {
  let out: Box | null = null;
  for (const id of ids) {
    const b = objectBox(ctx, id);
    if (!b) continue;
    if (!out) out = { ...b };
    else union(out, b);
  }
  return out;
}

/** Everything inside a box (pt): atoms by their centre, bonds with both atoms, other objects wholly inside. */
export function objectsInBox(ctx: Ctx, box: Box): number[] {
  const d = ctx.d;
  const inside = (b: Box | null) => !!b && b.x0 >= box.x0 && b.x1 <= box.x1 && b.y0 >= box.y0 && b.y1 <= box.y1;
  const atoms = d.atoms.filter((a) => inBox(box, P(ctx, a))).map((a) => a.id);
  const have = new Set(atoms);
  return [
    ...atoms,
    ...d.bonds.filter((b) => have.has(b.a) && have.has(b.b)).map((b) => b.id),
    ...[...d.texts, ...d.arrows, ...d.shapes].filter((o) => inside(objectBox(ctx, o.id))).map((o) => o.id),
  ];
}

/**
 * What moves when the selection moves: the atoms of selected bonds, and the compound numbers of structures that
 * move whole.
 */
export function movingIds(d: Drawing, selection: Iterable<number>): Set<number> {
  const out = new Set(selection);
  for (const b of d.bonds) if (out.has(b.id)) out.add(b.a).add(b.b);
  for (const t of d.texts) {
    const of = anchorOf(t);
    if (of === undefined || out.has(t.id) || !out.has(of)) continue;
    const whole = [...component(d, of)].every((i) => out.has(i));
    if (whole) out.add(t.id);
  }
  return out;
}

/** A whole structure (atoms, bonds and its number) from one of its atoms. */
export function wholeStructure(d: Drawing, atomId: number): number[] {
  const atoms = component(d, atomId);
  return [...atoms, ...d.bonds.filter((b) => atoms.has(b.a)).map((b) => b.id), ...d.texts.filter((t) => atoms.has(anchorOf(t) ?? -1)).map((t) => t.id)];
}

/**
 * The selection as separate groups for aligning: each structure, each arrow, text and shape on its own (numbers go
 * with their structure).
 */
export function groupsOf(ctx: Ctx, selection: number[]): { ids: number[]; box: Box }[] {
  const d = ctx.d;
  const sel = movingIds(d, selection);
  const done = new Set<number>();
  const out: { ids: number[]; box: Box }[] = [];
  for (const id of sel) {
    if (done.has(id)) continue;
    let ids: number[];
    if (ctx.byId.has(id)) {
      const atoms = [...component(d, id)].filter((i) => sel.has(i));
      ids = [...atoms, ...d.texts.filter((t) => atoms.includes(anchorOf(t) ?? -1) && sel.has(t.id)).map((t) => t.id)];
    } else if (d.bonds.some((b) => b.id === id)) continue;
    else ids = [id];
    ids.forEach((i) => done.add(i));
    const box = boxOf(ctx, ids.filter((i) => !d.texts.some((t) => t.id === i && anchorOf(t) !== undefined)));
    if (box) out.push({ ids, box: { x0: box.x0 / ctx.L, y0: box.y0 / ctx.L, x1: box.x1 / ctx.L, y1: box.y1 / ctx.L } });
  }
  return out;
}
