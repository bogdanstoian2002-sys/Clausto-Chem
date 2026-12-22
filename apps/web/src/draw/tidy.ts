import { type Drawing, type Measure, isCaptionLike, isCurved } from './model';
import { Ed, moveObjects } from './ops';
import { type Box, makeCtx } from './render';
import { boxOf, groupsOf } from './hit';

/**
 * The broom of the 2D side: lay the page out the way a journal scheme reads. Reaction rows are found from where
 * things already are (what sits side by side is one row), then each row is put on one straight line: structures,
 * plus signs and arrows centred on it, even gaps between them, each arrow long enough for the reagents over it
 * and the conditions under it. Rows are stacked with even spacing, all starting at the same left edge, and the
 * caption and the legend go underneath. Curved (mechanism) arrows and brackets travel with the structure they belong
 * to, compound numbers with theirs. The structures themselves are redrawn by the caller (cleanStructures) first.
 */

/** A thing the layout moves as one: a structure (with its number, its brackets and its curved arrows), an arrow, a plus, a text. */
interface Unit {
  ids: number[];
  /** Its box without the compound number (what is centred on the row), in bond lengths. */
  core: Box;
  /** With the number, labels and all (what takes room), in bond lengths. */
  full: Box;
  kind: 'structure' | 'arrow' | 'plus' | 'text' | 'other';
  arrow?: number;
}

const GAP = 0.55;
const ARROW_MIN = 2.6;
const ROW_GAP = 1.4;

const cx = (b: Box) => (b.x0 + b.x1) / 2;
const cy = (b: Box) => (b.y0 + b.y1) / 2;
const inside = (b: Box, x: number, y: number) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;

export function tidyLayout(d: Drawing, measure?: Measure, only?: Set<number>): Drawing {
  const ed = new Ed(d);
  const ctx = makeCtx(d, measure);
  const L = ctx.L;
  const scaled = (b: Box): Box => ({ x0: b.x0 / L, y0: b.y0 / L, x1: b.x1 / L, y1: b.y1 / L });
  const all = [...d.atoms, ...d.texts, ...d.arrows, ...d.shapes].map((o) => o.id).filter((id) => !only || only.has(id));
  const groups = groupsOf(ctx, all);
  const arrows = new Map(d.arrows.map((a) => [a.id, a]));
  const shapes = new Map(d.shapes.map((s) => [s.id, s]));
  const texts = new Map(d.texts.map((t) => [t.id, t]));

  let units: Unit[] = groups.map((g) => {
    const id = g.ids[0];
    const full = boxOf(ctx, g.ids);
    const kind: Unit['kind'] = ctx.byId.has(id) ? 'structure' : arrows.has(id) ? 'arrow' : shapes.get(id)?.kind === 'plus' ? 'plus' : texts.has(id) ? 'text' : 'other';
    return { ids: [...g.ids], core: g.box, full: full ? scaled(full) : g.box, kind, arrow: arrows.has(id) ? id : undefined };
  });
  const structuresU = units.filter((u) => u.kind === 'structure');
  // curved arrows go with the structure they start on; brackets with what they enclose
  const joinTo = (u: Unit, into: Unit) => {
    into.ids.push(...u.ids);
    into.full = { x0: Math.min(into.full.x0, u.full.x0), y0: Math.min(into.full.y0, u.full.y0), x1: Math.max(into.full.x1, u.full.x1), y1: Math.max(into.full.y1, u.full.y1) };
    into.core = { x0: Math.min(into.core.x0, u.core.x0), y0: Math.min(into.core.y0, u.core.y0), x1: Math.max(into.core.x1, u.core.x1), y1: Math.max(into.core.y1, u.core.y1) };
    units = units.filter((x) => x !== u);
  };
  for (const u of [...units]) {
    if (u.kind === 'arrow' && isCurved(arrows.get(u.arrow!)!.kind)) {
      const a = arrows.get(u.arrow!)!;
      const host = structuresU.find((s) => inside(pad(s.core, 0.6), a.x1, a.y1)) ?? structuresU.find((s) => inside(pad(s.core, 0.6), a.x2, a.y2));
      if (host) joinTo(u, host);
      else u.kind = 'other';
    } else if (u.kind === 'other' && shapes.has(u.ids[0])) {
      const host = structuresU.find((s) => inside(u.core, cx(s.core), cy(s.core)));
      if (host) joinTo(u, host);
    }
  }
  // captions and the legend go under everything; other texts take part in their row
  const below = units.filter((u) => u.kind === 'text' && isCaptionLike(texts.get(u.ids[0])!));
  const flow = units.filter((u) => !below.includes(u) && u.kind !== 'other');
  if (!flow.length) return d;

  // rows: sorted top to bottom, a unit joins the row it overlaps vertically
  const rows: Unit[][] = [];
  const band = (r: Unit[]) => ({ y0: Math.min(...r.map((u) => u.core.y0)), y1: Math.max(...r.map((u) => u.core.y1)) });
  for (const u of [...flow].sort((a, b) => cy(a.core) - cy(b.core))) {
    // same row when they overlap top to bottom (rows of a scheme are a few bond lengths apart)
    const row = rows.find((r) => {
      const b = band(r);
      return u.core.y0 < b.y1 - 0.1 && u.core.y1 > b.y0 + 0.1;
    });
    if (row) row.push(u);
    else rows.push([u]);
  }
  rows.sort((a, b) => band(a).y0 - band(b).y0);

  const left = Math.min(...flow.map((u) => u.full.x0));
  let top = Math.min(...flow.map((u) => u.full.y0));
  const size = d.style.fontSize;
  const font = d.style.font;
  const labelWidth = (s?: string) => (s ? Math.max(...s.split('\n').map((l) => ctx.measure(l, size, font))) / L : 0);

  for (const row of rows) {
    row.sort((a, b) => cx(a.core) - cx(b.core));
    // arrows first take their length, so the row's extent is known
    for (const u of row) {
      if (u.kind !== 'arrow') continue;
      const a = ed.d.arrows.find((x) => x.id === u.arrow)!;
      const len = Math.max(ARROW_MIN, labelWidth(a.above) + 0.8, labelWidth(a.below) + 0.8);
      const dir = a.x2 >= a.x1 ? 1 : -1;
      ed.d.arrows = ed.d.arrows.map((x) => (x.id === a.id ? { ...x, y2: x.y1, x2: x.x1 + dir * len } : x));
      const midY = a.y1;
      const up = midY - u.full.y0;
      const down = u.full.y1 - midY;
      u.core = { x0: Math.min(a.x1, a.x1 + dir * len), x1: Math.max(a.x1, a.x1 + dir * len), y0: midY, y1: midY };
      const lw = Math.max(len, labelWidth(a.above), labelWidth(a.below));
      u.full = { x0: (u.core.x0 + u.core.x1) / 2 - lw / 2, x1: (u.core.x0 + u.core.x1) / 2 + lw / 2, y0: midY - up, y1: midY + down };
    }
    // the line the row sits on: its arrows if it has any, else the middle of its structures
    const lineOf = row.filter((u) => u.kind === 'arrow');
    const line = lineOf.length ? lineOf.reduce((t, u) => t + cy(u.core), 0) / lineOf.length : row.reduce((t, u) => t + cy(u.core), 0) / row.length;
    const rowTop = Math.min(...row.map((u) => u.full.y0 - cy(u.core) + line));
    const shift = top - rowTop;
    let x = left;
    for (const u of row) {
      const w = u.full.x1 - u.full.x0;
      const dx = x - u.full.x0;
      const dy = line + shift - cy(u.core);
      moveObjects(ed, u.ids, dx, dy);
      x += w + (u.kind === 'plus' ? GAP * 0.6 : GAP);
    }
    const rowBottom = Math.max(...row.map((u) => u.full.y1 - cy(u.core) + line + shift));
    top = rowBottom + ROW_GAP;
  }
  // the caption, then the legend, under the scheme
  below.sort((a, b) => Number(!!texts.get(a.ids[0])?.legend) - Number(!!texts.get(b.ids[0])?.legend));
  top += 0.2;
  for (const u of below) {
    moveObjects(ed, u.ids, left - u.full.x0, top - u.full.y0);
    top += u.full.y1 - u.full.y0 + 0.5;
  }
  return ed.d;
}

const pad = (b: Box, p: number): Box => ({ x0: b.x0 - p, y0: b.y0 - p, x1: b.x1 + p, y1: b.y1 + p });
