import {
  ABBREVIATIONS,
  type DArrow,
  type DAtom,
  type DBond,
  type DShape,
  type DText,
  type Drawing,
  type Measure,
  type Pt,
  type Run,
  SCRIPT_SCALE,
  adjacency,
  atomColor,
  bondSums,
  chargeText,
  curveControl,
  implicitH,
  isCurved,
  measureText,
  other,
  runsWidth,
  smallestRing,
  textRuns,
} from './model';

/**
 * Draws a drawing as SVG, the way journal schemes look: skeletal structures with clipped bonds round the labels,
 * double bonds inside their rings, wedges and hashes, reagents over the arrows. The screen and every export use
 * this one function, so what is on screen is what is saved. Sizes are in points.
 */

const f = (n: number) => (Math.round(n * 100) / 100).toString();
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Arial's capital height as a fraction of the font size: labels are centred on their atom by it. */
const CAP = 0.716;
const SUB_DY = 0.3;
const SUP_DY = -0.45;

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelPiece {
  runs: Run[];
  /** Start of the text (pt) and its baseline. */
  x: number;
  y: number;
  size: number;
}

export interface AtomLabel {
  pieces: LabelPiece[];
  /** The space the label takes, margin included: bonds stop at its edge. */
  box: Box;
  /** Which side its hydrogens (or the rest of an abbreviation) went. */
  left: boolean;
}

export interface Ctx {
  d: Drawing;
  L: number;
  measure: Measure;
  adj: Map<number, DBond[]>;
  sums: Map<number, number>;
  labels: Map<number, AtomLabel>;
  byId: Map<number, DAtom>;
}

export function makeCtx(d: Drawing, measure: Measure = measureText): Ctx {
  const adj = adjacency(d);
  const ctx: Ctx = { d, L: d.style.bondLength, measure, adj, sums: bondSums(d, adj), labels: new Map(), byId: new Map(d.atoms.map((a) => [a.id, a])) };
  for (const a of d.atoms) {
    const l = atomLabel(ctx, a);
    if (l) ctx.labels.set(a.id, l);
  }
  return ctx;
}

export const P = (ctx: Ctx, a: { x: number; y: number }): Pt => ({ x: a.x * ctx.L, y: a.y * ctx.L });

/** Is the atom's symbol written (rather than being a bare vertex of the skeleton)? */
export function showsLabel(ctx: Ctx, a: DAtom): boolean {
  if (a.label || a.el !== 'C') return true;
  if (a.showC || a.isotope) return true;
  const deg = ctx.adj.get(a.id)?.length ?? 0;
  if (deg === 0) return true;
  const carbons = ctx.d.style.carbons;
  return carbons === 'all' || (carbons === 'terminal' && deg === 1);
}

/** Mean direction of the atom's bonds (x part): positive when they go off to the right. */
function bondsLeanRight(ctx: Ctx, a: DAtom): number {
  const bs = ctx.adj.get(a.id) ?? [];
  if (!bs.length) return 0;
  let sx = 0;
  for (const b of bs) {
    const o = ctx.byId.get(other(b, a.id))!;
    const len = Math.hypot(o.x - a.x, o.y - a.y) || 1;
    sx += (o.x - a.x) / len;
  }
  return sx / bs.length;
}

function atomLabel(ctx: Ctx, a: DAtom): AtomLabel | null {
  if (!showsLabel(ctx, a)) return null;
  const st = ctx.d.style;
  const size = st.fontSize;
  const font = st.font;
  const bold = st.labelBold;
  const m = (r: Run[]) => runsWidth(r, size, font, ctx.measure);
  const deg = ctx.adj.get(a.id)?.length ?? 0;
  const lean = bondsLeanRight(ctx, a);
  const h = implicitH(a, ctx.sums.get(a.id) ?? 0);

  let left: boolean;
  let main: string;
  // which characters of the main text sit on the atom
  let anchorFrom: number;
  let anchorTo: number;
  if (a.label) {
    const ab = ABBREVIATIONS[a.label];
    left = lean > 0.35;
    main = left && ab?.reversed ? ab.reversed : a.label;
    const runsOf = textRuns(main, true);
    const chars = runsOf.map((r) => r.text).join('');
    if (left) {
      // the last element symbol sits on the atom (MeO: the O)
      const last = /[A-Z][a-z]?[^A-Z]*$/.exec(chars);
      anchorFrom = last ? last.index : chars.length - 1;
      anchorTo = last ? last.index + (/^[A-Z][a-z]?/.exec(last[0])?.[0].length ?? 1) : chars.length;
    } else {
      anchorFrom = 0;
      anchorTo = /^[A-Z][a-z]?/.exec(chars)?.[0].length ?? 1;
    }
  } else {
    main = a.el;
    // hydrogens go away from the bonds: H₂N– on the left, –OH on the right; alone: CH₄, NH₃ but H₂O, HCl
    left = deg === 0 ? !['C', 'N', 'P', 'Si', 'B'].includes(a.el) : lean > 0.35;
    anchorFrom = 0;
    anchorTo = main.length;
  }
  const mainRuns: Run[] = a.label ? textRuns(main, true) : [{ text: main, shift: 0 }];
  if (bold) mainRuns.forEach((r) => (r.bold = true));
  const plain = mainRuns.map((r) => r.text).join('');
  const hRuns: Run[] = h ? [{ text: 'H', shift: 0, ...(bold && { bold }) }, ...(h > 1 ? [{ text: String(h), shift: -1 as const }] : [])] : [];
  const isoRuns: Run[] = a.isotope ? [{ text: String(a.isotope), shift: 1 }] : [];
  const qRuns: Run[] = a.charge ? [{ text: chargeText(a.charge), shift: 1 }] : [];

  const seq: Run[] = left ? [...hRuns, ...isoRuns, ...mainRuns, ...qRuns] : [...isoRuns, ...mainRuns, ...hRuns, ...qRuns];
  // where the anchor characters start, measured from the start of the line
  const before = left ? [...hRuns, ...isoRuns] : isoRuns;
  const anchorStart = m(before) + ctx.measure(plain.slice(0, anchorFrom), size, font, bold);
  const anchorW = ctx.measure(plain.slice(anchorFrom, anchorTo), size, font, bold);
  const p = P(ctx, a);
  const x = p.x - anchorStart - anchorW / 2;
  const total = m(seq);
  const y = p.y + (CAP * size) / 2;
  const mg = st.margin;
  const box: Box = { x0: x - mg, x1: x + total + mg, y0: p.y - (CAP * size) / 2 - mg, y1: p.y + (CAP * size) / 2 + mg + (h > 1 ? 0.15 * size : 0) };
  return { pieces: [{ runs: seq, x, y, size }], box, left };
}

/** Where a segment from inside a box leaves it (t along p→q), 0 if p is not inside. */
function exitT(box: Box, p: Pt, q: Pt): number {
  if (p.x < box.x0 || p.x > box.x1 || p.y < box.y0 || p.y > box.y1) return 0;
  let t = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  if (dx > 1e-9) t = Math.min(t, (box.x1 - p.x) / dx);
  if (dx < -1e-9) t = Math.min(t, (box.x0 - p.x) / dx);
  if (dy > 1e-9) t = Math.min(t, (box.y1 - p.y) / dy);
  if (dy < -1e-9) t = Math.min(t, (box.y0 - p.y) / dy);
  return Math.max(0, t);
}

/** A segment p→q with each end cut back where it runs into the label at that end. */
function clip(ctx: Ctx, p: Pt, q: Pt, la?: AtomLabel, lb?: AtomLabel): [Pt, Pt] | null {
  const t0 = la ? exitT(la.box, p, q) : 0;
  const t1 = lb ? 1 - exitT(lb.box, q, p) : 1;
  if (t1 - t0 < 0.02) return null;
  const at = (t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  return [at(t0), at(t1)];
}

type Out = { parts: string[]; box: Box };
function grow(o: Out, x: number, y: number, pad = 0) {
  o.box.x0 = Math.min(o.box.x0, x - pad);
  o.box.y0 = Math.min(o.box.y0, y - pad);
  o.box.x1 = Math.max(o.box.x1, x + pad);
  o.box.y1 = Math.max(o.box.y1, y + pad);
}

function line(o: Out, p: Pt, q: Pt, color: string, width: number, extra = '') {
  o.parts.push(`<line x1="${f(p.x)}" y1="${f(p.y)}" x2="${f(q.x)}" y2="${f(q.y)}" stroke="${color}" stroke-width="${f(width)}"${extra}/>`);
  grow(o, p.x, p.y, width);
  grow(o, q.x, q.y, width);
}

/** A line in two colours, half each (bonds coloured by element). */
function line2(o: Out, p: Pt, q: Pt, ca: string, cb: string, width: number, extra = '') {
  if (ca === cb) return line(o, p, q, ca, width, extra);
  const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  line(o, p, m, ca, width, extra);
  line(o, m, q, cb, width, extra);
}

function runsSvg(runs: Run[], size: number): string {
  let shift = 0;
  return runs
    .map((r) => {
      const target = r.shift === -1 ? SUB_DY * size : r.shift === 1 ? SUP_DY * size : 0;
      const dy = target - shift;
      shift = target;
      const attrs = [dy ? `dy="${f(dy)}"` : '', r.shift ? `font-size="${f(size * SCRIPT_SCALE)}"` : '', r.bold ? 'font-weight="bold"' : '', r.italic ? 'font-style="italic"' : ''].filter(Boolean).join(' ');
      return `<tspan${attrs ? ' ' + attrs : ''}>${esc(r.text)}</tspan>`;
    })
    .join('');
}

function textLine(o: Out, runs: Run[], x: number, y: number, size: number, font: string, color: string, measure: Measure, anchor: 'left' | 'center' | 'right' = 'left', extra = '') {
  const w = runsWidth(runs, size, font, measure);
  const x0 = anchor === 'center' ? x - w / 2 : anchor === 'right' ? x - w : x;
  o.parts.push(`<text x="${f(x0)}" y="${f(y)}" font-size="${f(size)}" fill="${color}"${extra}>${runsSvg(runs, size)}</text>`);
  grow(o, x0, y - CAP * size - 0.25 * size);
  grow(o, x0 + w, y + 0.3 * size);
  return w;
}

// ---------------------------------------------------------------- bonds

/** Which side of a→b the second line of a double bond goes: +1 / -1 (left/right of the direction), 0 centred. */
export function doubleSide(ctx: Ctx, bond: DBond): number {
  if (bond.side === 'center') return 0;
  if (bond.side === 'left') return 1;
  if (bond.side === 'right') return -1;
  const a = ctx.byId.get(bond.a)!;
  const b = ctx.byId.get(bond.b)!;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const sideOf = (p: Pt) => Math.sign(dx * (p.y - a.y) - dy * (p.x - a.x));
  const ring = smallestRing(ctx.d, bond, ctx.adj);
  if (ring) {
    const n = ring.length;
    const c = ring.reduce((s, id) => ({ x: s.x + ctx.byId.get(id)!.x / n, y: s.y + ctx.byId.get(id)!.y / n }), { x: 0, y: 0 });
    return sideOf(c) || 1;
  }
  const others = (id: number, not: number) => (ctx.adj.get(id) ?? []).filter((x) => x.id !== bond.id).map((x) => ctx.byId.get(other(x, id))!).filter((x) => x.id !== not);
  const na = others(a.id, b.id);
  const nb = others(b.id, a.id);
  // C=O, C=N: a double bond to a written terminal atom is centred; so is one with nothing either side
  if ((!na.length && ctx.labels.has(a.id)) || (!nb.length && ctx.labels.has(b.id))) return 0;
  if (!na.length && !nb.length) return 0;
  let s = 0;
  for (const p of [...na, ...nb]) s += sideOf(p);
  return s >= 0 ? 1 : -1;
}

function drawBond(o: Out, ctx: Ctx, bond: DBond) {
  const st = ctx.d.style;
  const A = ctx.byId.get(bond.a);
  const B = ctx.byId.get(bond.b);
  if (!A || !B) return;
  const pa = P(ctx, A);
  const pb = P(ctx, B);
  const la = ctx.labels.get(A.id);
  const lb = ctx.labels.get(B.id);
  const ca = bond.color ?? (st.atomColors === 'element' ? atomColor(A, st) : st.color);
  const cb = bond.color ?? (st.atomColors === 'element' ? atomColor(B, st) : st.color);
  const lw = st.lineWidth;
  const len = Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1;
  const ux = (pb.x - pa.x) / len;
  const uy = (pb.y - pa.y) / len;
  // the normal on the side doubleSide() calls +1
  const nx = -uy;
  const ny = ux;
  const off = (p: Pt, s: number): Pt => ({ x: p.x + nx * s, y: p.y + ny * s });
  const round = ' stroke-linecap="round"';
  const main = clip(ctx, pa, pb, la, lb);
  if (!main) return;
  const [p, q] = main;
  const wedgeW = Math.max(st.boldWidth * 1.5, lw * 3);

  if (bond.order === 1 && bond.style === 'wedge') {
    const w = wedgeW / 2;
    o.parts.push(`<polygon points="${f(p.x + nx * lw * 0.4)},${f(p.y + ny * lw * 0.4)} ${f(p.x - nx * lw * 0.4)},${f(p.y - ny * lw * 0.4)} ${f(q.x - nx * w)},${f(q.y - ny * w)} ${f(q.x + nx * w)},${f(q.y + ny * w)}" fill="${ca}" stroke="${ca}" stroke-width="${f(lw * 0.3)}" stroke-linejoin="round"/>`);
    grow(o, p.x, p.y, w);
    grow(o, q.x, q.y, w);
    return;
  }
  if (bond.order === 1 && bond.style === 'hash') {
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    const n = Math.max(3, Math.floor(l / st.hashSpacing));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const w = (lw * 1.2 + (wedgeW - lw * 1.2) * t) / 2;
      const c = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      line(o, off(c, w), off(c, -w), t < 0.5 ? ca : cb, lw);
    }
    return;
  }
  if (bond.order === 1 && bond.style === 'wavy') {
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    const n = Math.max(3, Math.round(l / (ctx.L * 0.14)));
    const step = l / n;
    const amp = ctx.L * 0.07;
    let d = `M${f(p.x)} ${f(p.y)}`;
    for (let i = 0; i < n; i++) {
      const c = { x: p.x + ux * step * (i + 0.5), y: p.y + uy * step * (i + 0.5) };
      const e = { x: p.x + ux * step * (i + 1), y: p.y + uy * step * (i + 1) };
      const s = i % 2 ? -1 : 1;
      d += ` Q${f(c.x + nx * amp * 2 * s)} ${f(c.y + ny * amp * 2 * s)} ${f(e.x)} ${f(e.y)}`;
    }
    o.parts.push(`<path d="${d}" fill="none" stroke="${ca}" stroke-width="${f(lw)}"${round}/>`);
    grow(o, p.x, p.y, amp * 2);
    grow(o, q.x, q.y, amp * 2);
    return;
  }
  if (bond.order === 1 && bond.style === 'bold') return line2(o, p, q, ca, cb, st.boldWidth, ' stroke-linecap="butt"');
  const dash = ` stroke-dasharray="${f(ctx.L * 0.1)} ${f(ctx.L * 0.08)}"`;
  if (bond.order === 1) return line2(o, p, q, ca, cb, lw, round + (bond.style === 'dashed' ? dash : ''));

  const s = st.bondSpacing * ctx.L;
  const second = bond.style === 'dashed' ? dash : '';
  if (bond.order === 3) {
    line2(o, p, q, ca, cb, lw, round);
    for (const k of [1, -1]) {
      const m = clip(ctx, off(pa, s * k), off(pb, s * k), la, lb);
      if (m) line2(o, m[0], m[1], ca, cb, lw, round);
    }
    return;
  }
  // double
  const side = doubleSide(ctx, bond);
  if (side === 0) {
    for (const k of [0.5, -0.5]) {
      const m = clip(ctx, off(pa, s * k), off(pb, s * k), la, lb);
      if (m) line2(o, m[0], m[1], ca, cb, lw, round + (k < 0 ? second : ''));
    }
    return;
  }
  line2(o, p, q, ca, cb, lw, round);
  // the inner line is shorter at each end that is a bare vertex joined to something else
  const trim = s * 0.95;
  let a2 = off(pa, s * side);
  let b2 = off(pb, s * side);
  if (!la && (ctx.adj.get(A.id)?.length ?? 0) > 1) a2 = { x: a2.x + ux * trim, y: a2.y + uy * trim };
  if (!lb && (ctx.adj.get(B.id)?.length ?? 0) > 1) b2 = { x: b2.x - ux * trim, y: b2.y - uy * trim };
  const m = clip(ctx, a2, b2, la, lb);
  if (m) line2(o, m[0], m[1], ca, cb, lw, round + second);
}

// ---------------------------------------------------------------- atoms

/** Directions round an atom free of bonds (radians), best first. */
function freeDirections(ctx: Ctx, a: DAtom): number[] {
  const angs = (ctx.adj.get(a.id) ?? []).map((b) => {
    const o = ctx.byId.get(other(b, a.id))!;
    return Math.atan2(o.y - a.y, o.x - a.x);
  });
  const label = ctx.labels.get(a.id);
  // the hydrogens of a label take up one side too
  if (label && implicitH(a, ctx.sums.get(a.id) ?? 0)) angs.push(label.left ? Math.PI : 0);
  const cands = [-Math.PI / 2, 0, Math.PI / 2, Math.PI, -Math.PI / 4, (-3 * Math.PI) / 4, Math.PI / 4, (3 * Math.PI) / 4];
  const gap = (t: number) => Math.min(Math.PI, ...angs.map((x) => Math.abs(Math.atan2(Math.sin(t - x), Math.cos(t - x)))));
  return cands.map((t, i) => ({ t, g: gap(t) - i * 1e-3 })).sort((p, q) => q.g - p.g).map((c) => c.t);
}

function drawAtom(o: Out, ctx: Ctx, a: DAtom) {
  const st = ctx.d.style;
  const color = atomColor(a, st);
  const label = ctx.labels.get(a.id);
  const p = P(ctx, a);
  if (label) {
    for (const pc of label.pieces) {
      o.parts.push(`<text x="${f(pc.x)}" y="${f(pc.y)}" font-size="${f(pc.size)}" fill="${color}">${runsSvg(pc.runs, pc.size)}</text>`);
    }
    grow(o, label.box.x0, label.box.y0);
    grow(o, label.box.x1, label.box.y1);
  }
  const dirs = freeDirections(ctx, a);
  let used = 0;
  // a charge on a bare carbon sits beside the vertex
  if (!label && a.charge) {
    const t = dirs[used++];
    const r = ctx.L * 0.32;
    const size = st.fontSize * 0.85;
    textLine(o, [{ text: chargeText(a.charge), shift: 0 }], p.x + Math.cos(t) * r, p.y + Math.sin(t) * r + size * 0.35, size, st.font, color, ctx.measure, 'center');
  }
  const dot = Math.max(st.lineWidth * 1.1, 0.7);
  const reach = (t: number) => {
    if (!label) return ctx.L * 0.22;
    // just outside the label box in that direction
    const bx = Math.max(Math.abs(label.box.x1 - p.x), Math.abs(p.x - label.box.x0));
    const by = (label.box.y1 - label.box.y0) / 2;
    return Math.min(Math.abs(Math.cos(t)) > 1e-3 ? bx / Math.abs(Math.cos(t)) : 1e9, Math.abs(Math.sin(t)) > 1e-3 ? by / Math.abs(Math.sin(t)) : 1e9) + dot * 1.5;
  };
  if (a.radical) {
    const t = dirs[used++];
    const r = reach(t);
    o.parts.push(`<circle cx="${f(p.x + Math.cos(t) * r)}" cy="${f(p.y + Math.sin(t) * r)}" r="${f(dot)}" fill="${color}"/>`);
  }
  for (let k = 0; k < (a.lonePairs ?? 0) && used < dirs.length; k++) {
    const t = dirs[used++];
    const r = reach(t);
    const c = { x: p.x + Math.cos(t) * r, y: p.y + Math.sin(t) * r };
    const sep = st.fontSize * 0.2;
    for (const s of [1, -1]) {
      const x = c.x - Math.sin(t) * sep * s;
      const y = c.y + Math.cos(t) * sep * s;
      o.parts.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(dot)}" fill="${color}"/>`);
      grow(o, x, y, dot);
    }
  }
}

// ---------------------------------------------------------------- text

/** Lines of a text object as runs (captions get their first words in bold). */
export function textObjectRuns(t: DText, _d?: Drawing): Run[][] {
  let src = t.text;
  if (t.caption) src = src.replace(/^(\s*\S+(?:\s+\S+)?\.)/, '**$1**');
  return src.split('\n').map((l) => {
    const runs = textRuns(l, t.formula ?? !!t.number);
    if (t.bold || t.number || (t.weight ?? 400) >= 600) runs.forEach((r) => (r.bold = true));
    if (t.italic) runs.forEach((r) => (r.italic = true));
    return runs;
  });
}

export const textSize = (t: DText, d: Drawing) => t.size ?? d.style.fontSize;
export const lineHeight = 1.25;

/** The box a text object takes (pt). */
export function textBox(t: DText, d: Drawing, measure: Measure = measureText): Box {
  const L = d.style.bondLength;
  const size = textSize(t, d);
  const font = t.font ?? d.style.font;
  const lines = textObjectRuns(t, d);
  const w = Math.max(size * 0.3, ...lines.map((r) => runsWidth(r, size, font, measure)));
  const x = t.x * L;
  const x0 = t.align === 'center' ? x - w / 2 : t.align === 'right' ? x - w : x;
  const y = t.y * L;
  return { x0, x1: x0 + w, y0: y - size * 0.95, y1: y + size * (lineHeight * (lines.length - 1) + 0.3) };
}

function drawText(o: Out, t: DText, d: Drawing, measure: Measure) {
  const L = d.style.bondLength;
  const size = textSize(t, d);
  const font = t.font ?? d.style.font;
  const color = t.color ?? d.style.color;
  const lines = textObjectRuns(t, d);
  const thin = t.weight && t.weight < 600 && !t.bold && !t.number ? ` font-weight="${t.weight}"` : '';
  const extra = (t.font ? ` font-family="${esc(t.font)}"` : '') + thin;
  const from = o.parts.length;
  lines.forEach((runs, i) => {
    if (!runs.length) return;
    textLine(o, runs, t.x * L, t.y * L + i * size * lineHeight, size, font, color, measure, t.align ?? 'left', extra);
  });
  // a weight other than plain bold: the bold runs take it
  if (t.weight && t.weight >= 600 && t.weight !== 700) for (let k = from; k < o.parts.length; k++) o.parts[k] = o.parts[k].replaceAll('font-weight="bold"', `font-weight="${t.weight}"`);
}

// ---------------------------------------------------------------- arrows

function head(o: Out, tip: Pt, ux: number, uy: number, len: number, half: number, color: string, which: 'both' | 'left' | 'right' = 'both') {
  const nx = uy;
  const ny = -ux;
  const back = { x: tip.x - ux * len, y: tip.y - uy * len };
  const notch = { x: tip.x - ux * len * 0.78, y: tip.y - uy * len * 0.78 };
  const L1 = { x: back.x + nx * half, y: back.y + ny * half };
  const R1 = { x: back.x - nx * half, y: back.y - ny * half };
  const pts = which === 'both' ? [tip, L1, notch, R1] : which === 'left' ? [tip, L1, notch] : [tip, notch, R1];
  o.parts.push(`<polygon points="${pts.map((p) => `${f(p.x)},${f(p.y)}`).join(' ')}" fill="${color}" stroke="${color}" stroke-width="0.2" stroke-linejoin="round"/>`);
  for (const p of pts) grow(o, p.x, p.y);
}

export function arrowHeadSize(d: Drawing) {
  const len = Math.max(d.style.bondLength * 0.42, d.style.lineWidth * 7);
  return { len, half: len * 0.3 };
}

function drawArrow(o: Out, ar: DArrow, d: Drawing, measure: Measure) {
  const st = d.style;
  const L = st.bondLength;
  const color = ar.color ?? st.color;
  const lw = st.lineWidth;
  const a = { x: ar.x1 * L, y: ar.y1 * L };
  const b = { x: ar.x2 * L, y: ar.y2 * L };
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const nx = uy;
  const ny = -ux;
  const { len: hl, half } = arrowHeadSize(d);
  const at = (p: Pt, along: number, side = 0): Pt => ({ x: p.x + ux * along + nx * side, y: p.y + uy * along + ny * side });
  const cap = ' stroke-linecap="butt"';

  if (isCurved(ar.kind)) {
    const c0 = curveControl(ar);
    const c = { x: c0.x * L, y: c0.y * L };
    // the line stops inside the head; the head follows the curve's direction at its end
    const tx = b.x - c.x;
    const ty = b.y - c.y;
    const tl = Math.hypot(tx, ty) || 1;
    const end = { x: b.x - (tx / tl) * hl * 0.7, y: b.y - (ty / tl) * hl * 0.7 };
    o.parts.push(`<path d="M${f(a.x)} ${f(a.y)} Q${f(c.x)} ${f(c.y)} ${f(end.x)} ${f(end.y)}" fill="none" stroke="${color}" stroke-width="${f(lw)}"/>`);
    grow(o, a.x, a.y);
    grow(o, b.x, b.y);
    grow(o, (a.x + 2 * c.x + b.x) / 4, (a.y + 2 * c.y + b.y) / 4, lw);
    // a fishhook's single barb goes on the outside of the curve
    const outside = (ar.bend ?? 0.35) >= 0 ? 'left' : 'right';
    head(o, b, tx / tl, ty / tl, hl, half, color, ar.kind === 'fishhook' ? outside : 'both');
  } else if (ar.kind === 'equilibrium') {
    const g = Math.max(L * 0.1, lw * 3);
    line(o, at(a, 0, g), at(b, -hl * 0.1, g), color, lw, cap);
    head(o, at(b, 0, g), ux, uy, hl, half, color, 'left');
    line(o, at(a, hl * 0.1, -g), at(b, 0, -g), color, lw, cap);
    head(o, at(a, 0, -g), -ux, -uy, hl, half, color, 'left');
  } else if (ar.kind === 'retro') {
    const g = Math.max(L * 0.09, lw * 2.5);
    const w = g * 2.6;
    for (const s of [1, -1]) line(o, at(a, 0, g * s), at(b, -g * 1.6, g * s), color, lw, cap);
    o.parts.push(`<polyline points="${f(at(b, -w, w).x)},${f(at(b, -w, w).y)} ${f(b.x)},${f(b.y)} ${f(at(b, -w, -w).x)},${f(at(b, -w, -w).y)}" fill="none" stroke="${color}" stroke-width="${f(lw)}" stroke-linejoin="miter"/>`);
    grow(o, a.x, a.y, w);
    grow(o, b.x, b.y, w);
  } else {
    const startCut = ar.kind === 'resonance' ? hl * 0.7 : 0;
    line(o, at(a, startCut), at(b, -hl * 0.7), color, lw, cap + (ar.kind === 'dashed' ? ` stroke-dasharray="${f(L * 0.18)} ${f(L * 0.12)}"` : ''));
    head(o, b, ux, uy, hl, half, color);
    if (ar.kind === 'resonance') head(o, a, -ux, -uy, hl, half, color);
    if (ar.kind === 'failed') {
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const r = L * 0.22;
      line(o, { x: m.x - r, y: m.y - r }, { x: m.x + r, y: m.y + r }, color, lw);
      line(o, { x: m.x - r, y: m.y + r }, { x: m.x + r, y: m.y - r }, color, lw);
    }
  }

  // reagents over the arrow, conditions under it
  const size = st.fontSize;
  const mid = isCurved(ar.kind) ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const gap = ar.kind === 'equilibrium' || ar.kind === 'retro' ? L * 0.12 : 0;
  if (ar.above) {
    const lines = ar.above.split('\n');
    lines.forEach((l, i) => textLine(o, textRuns(l, true), mid.x, mid.y - gap - size * 0.45 - (lines.length - 1 - i) * size * lineHeight, size, st.font, color, measure, 'center'));
  }
  if (ar.below) {
    ar.below.split('\n').forEach((l, i) => textLine(o, textRuns(l, true), mid.x, mid.y + gap + size * 1.15 + i * size * lineHeight, size, st.font, color, measure, 'center'));
  }
}

// ---------------------------------------------------------------- shapes

function drawShape(o: Out, sh: DShape, d: Drawing, measure: Measure) {
  const st = d.style;
  const L = st.bondLength;
  const color = sh.color ?? st.color;
  const lw = st.lineWidth;
  if (sh.kind === 'plus') {
    const c = { x: sh.x * L, y: sh.y * L };
    const r = (sh.w * L) / 2;
    line(o, { x: c.x - r, y: c.y }, { x: c.x + r, y: c.y }, color, lw * 1.4);
    line(o, { x: c.x, y: c.y - r }, { x: c.x, y: c.y + r }, color, lw * 1.4);
    return;
  }
  const x0 = sh.x * L;
  const y0 = sh.y * L;
  const x1 = (sh.x + sh.w) * L;
  const y1 = (sh.y + sh.h) * L;
  const h = y1 - y0;
  const tick = Math.min(L * 0.25, h * 0.12, (x1 - x0) * 0.25);
  const sw = `stroke="${color}" stroke-width="${f(lw)}" fill="none"`;
  if (sh.kind === 'rect') o.parts.push(`<rect x="${f(x0)}" y="${f(y0)}" width="${f(x1 - x0)}" height="${f(h)}" ${sw}/>`);
  else if (sh.kind === 'circle') o.parts.push(`<ellipse cx="${f((x0 + x1) / 2)}" cy="${f((y0 + y1) / 2)}" rx="${f((x1 - x0) / 2)}" ry="${f(h / 2)}" ${sw}/>`);
  else if (sh.kind === 'square' || sh.kind === 'ts') {
    o.parts.push(`<polyline points="${f(x0 + tick)},${f(y0)} ${f(x0)},${f(y0)} ${f(x0)},${f(y1)} ${f(x0 + tick)},${f(y1)}" ${sw}/>`);
    o.parts.push(`<polyline points="${f(x1 - tick)},${f(y0)} ${f(x1)},${f(y0)} ${f(x1)},${f(y1)} ${f(x1 - tick)},${f(y1)}" ${sw}/>`);
  } else if (sh.kind === 'round') {
    const bow = Math.min(L * 0.3, h * 0.12);
    o.parts.push(`<path d="M${f(x0 + bow)} ${f(y0)} Q${f(x0 - bow)} ${f((y0 + y1) / 2)} ${f(x0 + bow)} ${f(y1)}" ${sw}/>`);
    o.parts.push(`<path d="M${f(x1 - bow)} ${f(y0)} Q${f(x1 + bow)} ${f((y0 + y1) / 2)} ${f(x1 - bow)} ${f(y1)}" ${sw}/>`);
  } else if (sh.kind === 'brace') {
    const b = Math.min(L * 0.3, h * 0.1);
    const ym = (y0 + y1) / 2;
    const brace = (x: number, s: number) =>
      `<path d="M${f(x + b * s)} ${f(y0)} Q${f(x)} ${f(y0)} ${f(x)} ${f(y0 + b)} L${f(x)} ${f(ym - b)} Q${f(x)} ${f(ym)} ${f(x - b * s)} ${f(ym)} Q${f(x)} ${f(ym)} ${f(x)} ${f(ym + b)} L${f(x)} ${f(y1 - b)} Q${f(x)} ${f(y1)} ${f(x + b * s)} ${f(y1)}" ${sw}/>`;
    o.parts.push(brace(x0, 1), brace(x1, -1));
  }
  grow(o, x0, y0, lw);
  grow(o, x1, y1, lw);
  const size = st.fontSize * 0.9;
  const sup = sh.kind === 'ts' ? (sh.sup ?? '‡') : sh.sup;
  if (sup) textLine(o, textRuns(sup, false), x1 + lw * 2, y0 + size * 0.7, size, st.font, color, measure);
  if (sh.sub) textLine(o, textRuns(sh.sub, false), x1 + lw * 2, y1 + size * 0.3, size, st.font, color, measure, 'left', ' font-style="italic"');
}

// ---------------------------------------------------------------- the whole drawing

export interface Rendered {
  /** The SVG elements (no <svg> wrapper), in points. */
  body: string;
  /** What they cover (pt); an empty drawing gives a zero box at the origin. */
  box: Box;
  ctx: Ctx;
}

export function renderDrawing(d: Drawing, measure: Measure = measureText): Rendered {
  const ctx = makeCtx(d, measure);
  const o: Out = { parts: [], box: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity } };
  for (const sh of d.shapes) drawShape(o, sh, d, measure);
  for (const b of d.bonds) drawBond(o, ctx, b);
  for (const a of d.atoms) {
    drawAtom(o, ctx, a);
    const p = P(ctx, a);
    grow(o, p.x, p.y, d.style.lineWidth);
  }
  for (const ar of d.arrows) drawArrow(o, ar, d, measure);
  for (const t of d.texts) drawText(o, t, d, measure);
  if (!Number.isFinite(o.box.x0)) o.box = { x0: 0, y0: 0, x1: 0, y1: 0 };
  const st = d.style;
  const body = `<g font-family="${esc(st.font)}" stroke-linejoin="round">${o.parts.join('')}</g>`;
  return { body, box: o.box, ctx };
}

/** A whole SVG file of the drawing, cropped to it with a small margin, sized in points (what journals ask for). */
export function drawingSvg(d: Drawing, opts: { measure?: Measure; margin?: number; background?: string } = {}): string {
  const r = renderDrawing(d, opts.measure);
  const m = opts.margin ?? 4;
  const x = r.box.x0 - m;
  const y = r.box.y0 - m;
  const w = Math.max(1, r.box.x1 - r.box.x0 + 2 * m);
  const h = Math.max(1, r.box.y1 - r.box.y0 + 2 * m);
  const bg = opts.background ?? d.style.background;
  const back = bg && bg !== 'transparent' ? `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${bg}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}pt" height="${f(h)}pt" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}">${back}${r.body}</svg>`;
}
