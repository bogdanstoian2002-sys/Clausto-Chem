import {
  type BondOrder,
  type BondStyle,
  type DAtom,
  type DBond,
  type DText,
  type Drawing,
  type Pt,
  adjacency,
  angleOf,
  atomById,
  anchorOf,
  component,
  deg,
  dist,
  other,
  polar,
  rad,
  wrapAngle,
} from './model';

/**
 * Edits on a drawing. Each takes a drawing and gives back a new one (the old one is kept for undo); `Ed` is the
 * scratch copy an edit works on.
 */

/** Atoms closer than this (in bond lengths) are the same atom: a new bond or ring ending there joins it. */
export const MERGE = 0.22;

export class Ed {
  d: Drawing;
  constructor(d: Drawing) {
    this.d = { ...d, atoms: [...d.atoms], bonds: [...d.bonds], texts: [...d.texts], arrows: [...d.arrows], shapes: [...d.shapes], legend: [...d.legend], style: { ...d.style } };
  }
  id() {
    return this.d.nextId++;
  }
  atom(id: number) {
    return this.d.atoms.find((a) => a.id === id);
  }
  updateAtom(id: number, patch: Partial<DAtom>) {
    this.d.atoms = this.d.atoms.map((a) => (a.id === id ? { ...a, ...patch } : a));
  }
  updateBond(id: number, patch: Partial<DBond>) {
    this.d.bonds = this.d.bonds.map((b) => (b.id === id ? { ...b, ...patch } : b));
  }
  updateText(id: number, patch: Partial<DText>) {
    this.d.texts = this.d.texts.map((t) => (t.id === id ? { ...t, ...patch } : t));
  }
  addAtom(x: number, y: number, el = 'C', extra: Partial<DAtom> = {}): number {
    const id = this.id();
    this.d.atoms.push({ id, x, y, el, ...extra });
    return id;
  }
  bondBetween(a: number, b: number) {
    return this.d.bonds.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  }
  addBond(a: number, b: number, order: BondOrder = 1, style: BondStyle = 'plain'): number {
    const old = this.bondBetween(a, b);
    if (old) {
      this.updateBond(old.id, { order, style, ...(old.a !== a && style !== 'plain' && { a, b }) });
      return old.id;
    }
    const id = this.id();
    this.d.bonds.push({ id, a, b, order, style });
    return id;
  }
  /** The atom at a point (within MERGE), or a new carbon (or `el`) there. */
  atomAt(p: Pt, el = 'C', exclude?: Set<number>): number {
    const near = nearestAtom(this.d, p, MERGE, exclude);
    return near ? near.id : this.addAtom(p.x, p.y, el);
  }
}

export function nearestAtom(d: Drawing, p: Pt, within: number, exclude?: Set<number>): DAtom | undefined {
  let best: DAtom | undefined;
  let bd = within;
  for (const a of d.atoms) {
    if (exclude?.has(a.id)) continue;
    const r = dist(a, p);
    if (r < bd) {
      bd = r;
      best = a;
    }
  }
  return best;
}

// ---------------------------------------------------------------- where a new bond goes

/** The direction (radians) a new bond from this atom takes: the zigzag of a chain, the widest gap, straight on after a triple bond. */
export function bondDirection(d: Drawing, atomId: number, adj = adjacency(d)): number {
  const a = atomById(d, atomId)!;
  const bonds = adj.get(atomId) ?? [];
  if (!bonds.length) return rad(-30);
  const angs = bonds.map((b) => angleOf(a, atomById(d, other(b, atomId))!));
  if (bonds.length === 1) {
    const b = bonds[0];
    const n = atomById(d, other(b, atomId))!;
    const theta = angs[0];
    const linear = b.order === 3 || (b.order === 2 && (adj.get(n.id) ?? []).some((x) => x.id !== b.id && x.order === 2));
    if (linear) return wrapAngle(theta + Math.PI);
    const cands = [wrapAngle(theta + rad(120)), wrapAngle(theta - rad(120))];
    // zigzag: run parallel to the bond before the neighbour (its other neighbour → it)
    const before = (adj.get(n.id) ?? []).find((x) => x.id !== b.id);
    if (before) {
      const p = atomById(d, other(before, n.id))!;
      const want = angleOf(p, n);
      return cands.sort((x, y) => Math.cos(y - want) - Math.cos(x - want))[0];
    }
    // otherwise prefer going right, then up
    return cands.sort((x, y) => Math.cos(y) - Math.cos(x) || Math.sin(x) - Math.sin(y))[0];
  }
  const sorted = [...angs].sort((x, y) => x - y);
  let best = 0;
  let gap = -1;
  for (let i = 0; i < sorted.length; i++) {
    const from = sorted[i];
    const to = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + 2 * Math.PI;
    if (to - from > gap + 1e-9) {
      gap = to - from;
      best = from + gap / 2;
    }
  }
  return wrapAngle(best);
}

/** Grow one bond from an atom (in its best direction, or `angle`), joining an atom already there. */
export function growBond(ed: Ed, atomId: number, opts: { angle?: number; el?: string; order?: BondOrder; style?: BondStyle; length?: number } = {}) {
  const a = ed.atom(atomId)!;
  const ang = opts.angle ?? bondDirection(ed.d, atomId);
  const p = polar(a, opts.length ?? 1, ang);
  const b = ed.atomAt(p, opts.el ?? 'C', new Set([atomId]));
  const bond = ed.addBond(atomId, b, opts.order ?? 1, opts.style ?? 'plain');
  return { atom: b, bond };
}

/** Points of a zigzag chain of n bonds from `start` heading along `ang`; `first` picks which way the zigzag starts. */
export function chainPoints(start: Pt, ang: number, n: number, first: 1 | -1 = -1): Pt[] {
  const pts = [start];
  for (let k = 0; k < n; k++) pts.push(polar(pts[k], 1, ang + rad(30) * (k % 2 ? -first : first)));
  return pts;
}

/** How many bonds a chain dragged this far holds. */
export const chainLength = (d: number) => Math.max(1, Math.round(d / Math.cos(rad(30))));

export function addChain(ed: Ed, pts: Pt[], startAtom?: number, style: { order?: BondOrder } = {}) {
  let prev = startAtom ?? ed.atomAt(pts[0]);
  const made: number[] = [prev];
  for (let k = 1; k < pts.length; k++) {
    const next = ed.atomAt(pts[k], 'C', new Set([prev]));
    ed.addBond(prev, next, style.order ?? 1);
    made.push(next);
    prev = next;
  }
  return made;
}

// ---------------------------------------------------------------- rings

export type RingTarget = { kind: 'point'; x: number; y: number } | { kind: 'atom'; id: number } | { kind: 'bond'; id: number };

/** Where an n-membered ring goes: its corners in order, starting at the atom or bond it is built on. */
export function ringPoints(d: Drawing, n: number, target: RingTarget, toward?: Pt): Pt[] {
  const R = 1 / (2 * Math.sin(Math.PI / n));
  const step = (2 * Math.PI) / n;
  if (target.kind === 'point') {
    // flat sides left and right for a hexagon, a point on top (how benzene is usually drawn)
    const c = { x: target.x, y: target.y };
    return Array.from({ length: n }, (_, i) => polar(c, R, -Math.PI / 2 + i * step));
  }
  if (target.kind === 'atom') {
    const a = atomById(d, target.id)!;
    const theta = toward && dist(toward, a) > 0.3 ? angleOf(a, toward) : bondDirection(d, a.id);
    const c = polar(a, R, theta);
    const start = theta + Math.PI;
    return Array.from({ length: n }, (_, i) => polar(c, R, start + i * step));
  }
  const bond = d.bonds.find((b) => b.id === target.id)!;
  const a = atomById(d, bond.a)!;
  const b = atomById(d, bond.b)!;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const len = dist(a, b) || 1;
  // left normal of a→b on screen
  const nrm = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
  let side: number;
  if (toward && Math.abs((toward.x - mid.x) * nrm.x + (toward.y - mid.y) * nrm.y) > 0.05) side = Math.sign((toward.x - mid.x) * nrm.x + (toward.y - mid.y) * nrm.y);
  else {
    // the side with fewer atoms already on it
    let s = 0;
    for (const x of d.atoms) if (x.id !== a.id && x.id !== b.id && dist(x, mid) < 2.5) s += Math.sign((x.x - mid.x) * nrm.x + (x.y - mid.y) * nrm.y);
    side = s > 0 ? -1 : 1;
  }
  const apothem = (len / 2) / Math.tan(Math.PI / n);
  const Rr = (len / 2) / Math.sin(Math.PI / n);
  const c = { x: mid.x + nrm.x * apothem * side, y: mid.y + nrm.y * apothem * side };
  const a0 = angleOf(c, a);
  const dir = wrapAngle(angleOf(c, b) - a0) > 0 ? 1 : -1;
  return Array.from({ length: n }, (_, i) => polar(c, Rr, a0 + dir * i * ((2 * Math.PI) / n)));
}

/** Put a ring in: corners that land on atoms join them; `aromatic` draws alternating double bonds where they fit. */
export function addRing(ed: Ed, pts: Pt[], aromatic = false): number[] {
  const ids = pts.map((p) => ed.atomAt(p));
  const n = ids.length;
  const ringBonds: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = ids[i];
    const b = ids[(i + 1) % n];
    const old = ed.bondBetween(a, b);
    ringBonds.push(old ? old.id : ed.addBond(a, b, 1));
  }
  if (aromatic) {
    const hasDouble = (atom: number) => ed.d.bonds.some((b) => (b.a === atom || b.b === atom) && b.order >= 2);
    // try both ways round and keep the one that clashes with the fewest double bonds already there
    let best: number[] = [];
    for (const phase of [0, 1]) {
      const chosen: number[] = [];
      const busy = new Set<number>();
      for (let i = phase; i < n + phase; i += 2) {
        const k = i % n;
        if (chosen.length >= Math.floor(n / 2)) break;
        const bond = ed.d.bonds.find((b) => b.id === ringBonds[k])!;
        if (bond.order >= 2) {
          busy.add(bond.a).add(bond.b);
          continue;
        }
        if (hasDouble(bond.a) || hasDouble(bond.b) || busy.has(bond.a) || busy.has(bond.b)) continue;
        chosen.push(bond.id);
        busy.add(bond.a).add(bond.b);
      }
      if (chosen.length > best.length) best = chosen;
    }
    for (const id of best) ed.updateBond(id, { order: 2 });
  }
  return ids;
}

// ---------------------------------------------------------------- deleting and moving

/** Delete objects by id (atoms take their bonds; a bond's bare carbons left with nothing go too). */
export function deleteObjects(ed: Ed, ids: Iterable<number>) {
  const del = new Set(ids);
  const d = ed.d;
  const orphanCheck = new Set<number>();
  for (const b of d.bonds) if (del.has(b.id)) orphanCheck.add(b.a).add(b.b);
  d.bonds = d.bonds.filter((b) => !del.has(b.id) && !del.has(b.a) && !del.has(b.b));
  const bonded = new Set(d.bonds.flatMap((b) => [b.a, b.b]));
  d.atoms = d.atoms.filter((a) => !del.has(a.id) && !(orphanCheck.has(a.id) && !bonded.has(a.id) && a.el === 'C' && !a.label && !a.charge));
  const alive = new Set(d.atoms.map((a) => a.id));
  d.texts = d.texts.filter((t) => !del.has(t.id));
  // a compound number follows its structure: to another atom of it, or away with it
  d.texts = d.texts.flatMap((t) => {
    const of = anchorOf(t);
    if (of === undefined || alive.has(of)) return [t];
    return [];
  });
  d.arrows = d.arrows.filter((a) => !del.has(a.id));
  d.shapes = d.shapes.filter((s) => !del.has(s.id));
}

export function moveObjects(ed: Ed, ids: Iterable<number>, dx: number, dy: number) {
  const m = new Set(ids);
  const d = ed.d;
  d.atoms = d.atoms.map((a) => (m.has(a.id) ? { ...a, x: a.x + dx, y: a.y + dy } : a));
  d.texts = d.texts.map((t) => (m.has(t.id) ? { ...t, x: t.x + dx, y: t.y + dy } : t));
  d.arrows = d.arrows.map((a) => (m.has(a.id) ? { ...a, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy } : a));
  d.shapes = d.shapes.map((s) => (m.has(s.id) ? { ...s, x: s.x + dx, y: s.y + dy } : s));
}

/** After a move: moved atoms that landed on another atom become that atom. */
export function mergeLanded(ed: Ed, moved: Iterable<number>) {
  const m = new Set(moved);
  for (const id of [...m]) {
    const a = ed.atom(id);
    if (!a) continue;
    const onto = nearestAtom(ed.d, a, MERGE * 0.7, m);
    if (!onto) continue;
    ed.d.bonds = ed.d.bonds.map((b) => (b.a === id ? { ...b, a: onto.id } : b.b === id ? { ...b, b: onto.id } : b)).filter((b) => b.a !== b.b);
    // two bonds between the same pair: keep the higher order
    const seen = new Map<string, DBond>();
    for (const b of ed.d.bonds) {
      const k = b.a < b.b ? `${b.a}-${b.b}` : `${b.b}-${b.a}`;
      const old = seen.get(k);
      if (!old || b.order > old.order) seen.set(k, b);
    }
    ed.d.bonds = [...seen.values()];
    ed.d.atoms = ed.d.atoms.filter((x) => x.id !== id);
    ed.d.texts = ed.d.texts.map((t) => (t.number?.of === id ? { ...t, number: { of: onto.id } } : t));
  }
}

function transformObjects(ed: Ed, ids: Iterable<number>, fn: (p: Pt) => Pt) {
  const m = new Set(ids);
  const d = ed.d;
  d.atoms = d.atoms.map((a) => (m.has(a.id) ? { ...a, ...fn(a) } : a));
  d.texts = d.texts.map((t) => (m.has(t.id) ? { ...t, ...fn(t) } : t));
  d.arrows = d.arrows.map((a) => {
    if (!m.has(a.id)) return a;
    const p = fn({ x: a.x1, y: a.y1 });
    const q = fn({ x: a.x2, y: a.y2 });
    return { ...a, x1: p.x, y1: p.y, x2: q.x, y2: q.y };
  });
  d.shapes = d.shapes.map((s) => {
    if (!m.has(s.id)) return s;
    if (s.kind === 'plus') return { ...s, ...fn(s) };
    const c = fn({ x: s.x + s.w / 2, y: s.y + s.h / 2 });
    return { ...s, x: c.x - s.w / 2, y: c.y - s.h / 2 };
  });
}

export function rotateObjects(ed: Ed, ids: Iterable<number>, angle: number, c: Pt) {
  const cs = Math.cos(angle);
  const sn = Math.sin(angle);
  transformObjects(ed, ids, (p) => ({ x: c.x + (p.x - c.x) * cs - (p.y - c.y) * sn, y: c.y + (p.x - c.x) * sn + (p.y - c.y) * cs }));
}

export function flipObjects(ed: Ed, ids: Iterable<number>, axis: 'h' | 'v', c: Pt) {
  const list = [...ids];
  transformObjects(ed, list, (p) => (axis === 'h' ? { x: 2 * c.x - p.x, y: p.y } : { x: p.x, y: 2 * c.y - p.y }));
  // a flipped curved arrow bows the other way
  const m = new Set(list);
  ed.d.arrows = ed.d.arrows.map((a) => (m.has(a.id) && a.bend ? { ...a, bend: -a.bend } : a));
}

// ---------------------------------------------------------------- exact geometry

/** The atoms that move when one end of a bond is moved: the smaller side, or just that atom inside a ring. */
function movingSide(d: Drawing, fixed: number, moving: number, bondId: number | undefined, adj = adjacency(d)): Set<number> {
  const side = component(d, moving, bondId, adj);
  if (side.has(fixed)) return new Set([moving]);
  return side;
}

/** Set a bond's length (in standard bond lengths), moving the smaller side along it. */
export function setBondLength(ed: Ed, bondId: number, length: number): boolean {
  const b = ed.d.bonds.find((x) => x.id === bondId);
  if (!b || !(length > 0.05)) return false;
  const adj = adjacency(ed.d);
  const sa = component(ed.d, b.a, b.id, adj);
  const sb = component(ed.d, b.b, b.id, adj);
  const [fixed, moving] = sa.has(b.b) || sb.size <= sa.size ? [b.a, b.b] : [b.b, b.a];
  const A = ed.atom(fixed)!;
  const B = ed.atom(moving)!;
  const cur = dist(A, B) || 1;
  const k = length / cur - 1;
  const dx = (B.x - A.x) * k;
  const dy = (B.y - A.y) * k;
  moveObjects(ed, movingSide(ed.d, fixed, moving, b.id, adj), dx, dy);
  return true;
}

/** Angle a–c–b in degrees (0…180). */
export function angleAt(d: Drawing, a: number, c: number, b: number): number {
  const A = atomById(d, a)!;
  const C = atomById(d, c)!;
  const B = atomById(d, b)!;
  return Math.abs(deg(wrapAngle(angleOf(C, B) - angleOf(C, A))));
}

/** Set the angle a–c–b, turning b's side about c (in a ring only b moves). */
export function setAngle(ed: Ed, a: number, c: number, b: number, degrees: number): boolean {
  const d = ed.d;
  const bond = ed.bondBetween(c, b);
  const A = ed.atom(a);
  const C = ed.atom(c);
  const B = ed.atom(b);
  if (!A || !C || !B || !(degrees > 0 && degrees <= 180)) return false;
  const ta = angleOf(C, A);
  const tb = angleOf(C, B);
  const s = Math.sign(wrapAngle(tb - ta)) || 1;
  const turn = wrapAngle(ta + s * rad(degrees) - tb);
  const moving = movingSide(d, c, b, bond?.id);
  moving.delete(c);
  moving.delete(a);
  rotateObjects(ed, moving, turn, C);
  return true;
}

/**
 * The "dihedral" a–b–c–e of a flat drawing: 0° when a and e are on the same side of b–c (cis), 180° when on
 * opposite sides (trans), null when one of them lies on the line.
 */
export function dihedral2d(d: Drawing, a: number, b: number, c: number, e: number): 0 | 180 | null {
  const [A, B, C, E] = [a, b, c, e].map((i) => atomById(d, i)!);
  const side = (p: Pt) => (C.x - B.x) * (p.y - B.y) - (C.y - B.y) * (p.x - B.x);
  const sa = side(A);
  const se = side(E);
  if (Math.abs(sa) < 1e-6 || Math.abs(se) < 1e-6) return null;
  return Math.sign(sa) === Math.sign(se) ? 0 : 180;
}

/** Make a–b–c–e cis (0) or trans (180) by mirroring e's side across the b–c line. False in a ring (it can't). */
export function setDihedral2d(ed: Ed, a: number, b: number, c: number, e: number, target: 0 | 180): boolean {
  const now = dihedral2d(ed.d, a, b, c, e);
  if (now === null) return false;
  if (now === target) return true;
  const bc = ed.bondBetween(b, c);
  const side = component(ed.d, c, bc?.id);
  if (side.has(b) || side.has(a)) return false;
  const B = ed.atom(b)!;
  const C = ed.atom(c)!;
  const len = dist(B, C) || 1;
  const ux = (C.x - B.x) / len;
  const uy = (C.y - B.y) / len;
  transformObjects(ed, side, (p) => {
    const t = (p.x - B.x) * ux + (p.y - B.y) * uy;
    const fx = B.x + ux * t;
    const fy = B.y + uy * t;
    return { x: 2 * fx - p.x, y: 2 * fy - p.y };
  });
  return true;
}

// ---------------------------------------------------------------- aligning

export interface Group {
  ids: number[];
  /** Its box in bond lengths. */
  box: { x0: number; y0: number; x1: number; y1: number };
}
export type AlignHow = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom' | 'hspace' | 'vspace';

/** Line up groups (structures, arrows, texts) by their boxes, or space them evenly. */
export function alignGroups(ed: Ed, groups: Group[], how: AlignHow) {
  if (groups.length < 2) return;
  const bx = groups.map((g) => g.box);
  const minX = Math.min(...bx.map((b) => b.x0));
  const maxX = Math.max(...bx.map((b) => b.x1));
  const minY = Math.min(...bx.map((b) => b.y0));
  const maxY = Math.max(...bx.map((b) => b.y1));
  if (how === 'hspace' || how === 'vspace') {
    const h = how === 'hspace';
    const order = [...groups].sort((p, q) => (h ? p.box.x0 - q.box.x0 : p.box.y0 - q.box.y0));
    const total = order.reduce((s, g) => s + (h ? g.box.x1 - g.box.x0 : g.box.y1 - g.box.y0), 0);
    const gap = ((h ? maxX - minX : maxY - minY) - total) / (order.length - 1);
    let at = h ? minX : minY;
    for (const g of order) {
      const from = h ? g.box.x0 : g.box.y0;
      moveObjects(ed, g.ids, h ? at - from : 0, h ? 0 : at - from);
      at += (h ? g.box.x1 - g.box.x0 : g.box.y1 - g.box.y0) + gap;
    }
    return;
  }
  // the reference is the first group's line for centres (what ChemDraw does with the key object), the extremes otherwise
  const ref = groups[0].box;
  for (const g of groups) {
    const b = g.box;
    let dx = 0;
    let dy = 0;
    if (how === 'left') dx = minX - b.x0;
    if (how === 'right') dx = maxX - b.x1;
    if (how === 'hcenter') dx = (ref.x0 + ref.x1) / 2 - (b.x0 + b.x1) / 2;
    if (how === 'top') dy = minY - b.y0;
    if (how === 'bottom') dy = maxY - b.y1;
    if (how === 'vcenter') dy = (ref.y0 + ref.y1) / 2 - (b.y0 + b.y1) / 2;
    moveObjects(ed, g.ids, dx, dy);
  }
}

// ---------------------------------------------------------------- compound numbers, legend

/** The structure (atom ids) an atom belongs to. */
export const structureOf = (d: Drawing, atomId: number) => component(d, atomId);

/** Put a bold compound number under a structure (the next free number unless given). */
export function addNumber(ed: Ed, atomId: number, value?: string): number {
  const d = ed.d;
  const ids = structureOf(d, atomId);
  const old = d.texts.find((t) => t.number && ids.has(t.number.of));
  const atoms = d.atoms.filter((a) => ids.has(a.id));
  const x = (Math.min(...atoms.map((a) => a.x)) + Math.max(...atoms.map((a) => a.x))) / 2;
  const y = Math.max(...atoms.map((a) => a.y)) + 1.1;
  const used = d.texts.filter((t) => t.number).map((t) => parseInt(t.text, 10)).filter((n) => Number.isFinite(n));
  const text = value ?? String((used.length ? Math.max(...used) : 0) + 1);
  if (old) {
    ed.updateText(old.id, { text });
    return old.id;
  }
  const id = ed.id();
  d.texts.push({ id, x, y, text, align: 'center', number: { of: atomId } });
  return id;
}

/** Number the compounds 1, 2, 3… in reading order (rows top to bottom, then left to right). */
export function renumber(ed: Ed) {
  const nums = ed.d.texts.filter((t) => t.number);
  const rowOf = (t: DText) => Math.round(t.y / 4);
  const order = [...nums].sort((p, q) => rowOf(p) - rowOf(q) || p.x - q.x);
  order.forEach((t, i) => ed.updateText(t.id, { text: String(i + 1) }));
}

/** Rewrite the legend box from the legend entries (made under the drawing the first time, removed when empty). */
export function syncLegend(ed: Ed) {
  const d = ed.d;
  const entries = d.legend.filter((e) => e.key.trim());
  const box = d.texts.find((t) => t.legend);
  if (!entries.length) {
    if (box) d.texts = d.texts.filter((t) => t !== box);
    return;
  }
  const text = entries.map((e) => `${e.key} = ${e.meaning || '…'}`).join('\n');
  if (box) return ed.updateText(box.id, { text });
  const ys = [...d.atoms.map((a) => a.y), ...d.texts.map((t) => t.y), ...d.arrows.flatMap((a) => [a.y1, a.y2])];
  const xs = [...d.atoms.map((a) => a.x), ...d.texts.map((t) => t.x)];
  d.texts.push({ id: ed.id(), x: xs.length ? Math.min(...xs) : 0, y: (ys.length ? Math.max(...ys) : 0) + 2, text, legend: true });
}

// ---------------------------------------------------------------- copy and paste

/** The objects with these ids as a drawing of their own (bonds come along when both their atoms do). */
export function subset(d: Drawing, ids: Iterable<number>): Drawing {
  const m = new Set(ids);
  const atoms = d.atoms.filter((a) => m.has(a.id));
  const have = new Set(atoms.map((a) => a.id));
  return {
    ...d,
    atoms,
    bonds: d.bonds.filter((b) => have.has(b.a) && have.has(b.b)),
    texts: d.texts.filter((t) => m.has(t.id) && (anchorOf(t) === undefined || have.has(anchorOf(t)!))),
    arrows: d.arrows.filter((a) => m.has(a.id)),
    shapes: d.shapes.filter((s) => m.has(s.id)),
    legend: [],
  };
}

/** Put a drawing's objects into this one, moved by (dx, dy), with new ids. Returns the new ids. */
export function insertDrawing(ed: Ed, src: Drawing, dx = 0, dy = 0): number[] {
  const map = new Map<number, number>();
  const nid = (old: number) => {
    let v = map.get(old);
    if (v === undefined) {
      v = ed.id();
      map.set(old, v);
    }
    return v;
  };
  const made: number[] = [];
  for (const a of src.atoms) {
    const id = nid(a.id);
    ed.d.atoms.push({ ...a, id, x: a.x + dx, y: a.y + dy });
    made.push(id);
  }
  for (const b of src.bonds) {
    const id = nid(b.id);
    ed.d.bonds.push({ ...b, id, a: nid(b.a), b: nid(b.b) });
    made.push(id);
  }
  for (const t of src.texts) {
    const id = nid(t.id);
    ed.d.texts.push({ ...t, id, x: t.x + dx, y: t.y + dy, ...(t.number && { number: { of: nid(t.number.of) } }), ...(t.stereo && { stereo: { of: nid(t.stereo.of), ...(t.stereo.bond !== undefined && { bond: nid(t.stereo.bond) }) } }) });
    made.push(id);
  }
  for (const a of src.arrows) {
    const id = nid(a.id);
    ed.d.arrows.push({ ...a, id, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy });
    made.push(id);
  }
  for (const s of src.shapes) {
    const id = nid(s.id);
    ed.d.shapes.push({ ...s, id, x: s.x + dx, y: s.y + dy });
    made.push(id);
  }
  return made;
}

/** Bounds of some atoms (bond lengths). */
export function atomsBox(d: Drawing, ids?: Iterable<number>) {
  const m = ids ? new Set(ids) : null;
  const atoms = d.atoms.filter((a) => !m || m.has(a.id));
  if (!atoms.length) return null;
  return { x0: Math.min(...atoms.map((a) => a.x)), y0: Math.min(...atoms.map((a) => a.y)), x1: Math.max(...atoms.map((a) => a.x)), y1: Math.max(...atoms.map((a) => a.y)) };
}
