import type { RxTable } from './rxtable';
/**
 * Clausto 2D: the drawing document, the way a journal scheme is drawn.
 *
 * Coordinates are in bond lengths (1 = the standard bond), y pointing down like the screen. The style turns that
 * into points: the ACS 1996 document style that most chemistry journals ask for draws a 14.4 pt bond with 0.6 pt
 * lines and 10 pt Arial labels, so changing the bond length in the style scales the whole drawing at once, and an
 * exact bond length typed for one bond is a multiple of the standard one.
 *
 * Everything here is plain data and pure functions, so the screen, the SVG export and the tests all draw the same.
 */

export type BondStyle = 'plain' | 'wedge' | 'hash' | 'wavy' | 'bold' | 'dashed';
export type BondOrder = 1 | 2 | 3;
/** Where the second line of a double bond goes: worked out from the rings and neighbours, or forced. */
export type DoubleSide = 'auto' | 'left' | 'right' | 'center';

export interface DAtom {
  id: number;
  x: number;
  y: number;
  /** Element symbol; '*' for a placeholder or an abbreviation, whose text is `label`. */
  el: string;
  /** What is written instead of the element: a placeholder (R, R¹, D, X, Nu…) or an abbreviation (OMe, Ph, Boc). */
  label?: string;
  charge?: number;
  /** One unpaired electron (a radical dot). */
  radical?: boolean;
  /** Lone pairs drawn as pairs of dots, for mechanisms. */
  lonePairs?: number;
  /** Mass number, written as a superscript before the symbol (¹³C, ²H). */
  isotope?: number;
  color?: string;
  /** Write the C of this carbon even where skeletal drawing hides it. */
  showC?: boolean;
}

export interface DBond {
  id: number;
  a: number;
  b: number;
  order: BondOrder;
  /** Wedges and hashes start narrow at `a`. */
  style: BondStyle;
  side?: DoubleSide;
  color?: string;
}

export interface DText {
  id: number;
  x: number;
  y: number;
  /** Lines split by \n. `_2` or `_{12}` is a subscript, `^+` or `^{2+}` a superscript, `**bold**`, `*italic*`. */
  text: string;
  size?: number;
  font?: string;
  bold?: boolean;
  italic?: boolean;
  /** How thick the letters are, 100 (thin) to 900 (black); 400 is normal, 700 bold. Fonts draw the weights they have. */
  weight?: number;
  color?: string;
  align?: 'left' | 'center' | 'right';
  /** Write digits after letters as subscripts (CH2Cl2 → CH₂Cl₂). */
  formula?: boolean;
  /** A compound number: bold, kept under the structure that atom belongs to. */
  number?: { of: number };
  /** An (R)/(S) or (E)/(Z) label, rewritten from the structure while the style shows them: next to atom `of` (for E/Z, of the double bond `bond`). */
  stereo?: { of: number; bond?: number };
  /** The legend of the placeholders: rewritten from `legend` whenever that changes. */
  legend?: boolean;
  /** A caption such as "Scheme 1." whose first word is bold. */
  caption?: boolean;
}

export type ArrowKind = 'forward' | 'equilibrium' | 'retro' | 'resonance' | 'dashed' | 'failed' | 'curved' | 'fishhook';

export interface DArrow {
  id: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: ArrowKind;
  /** Curved arrows: how far the middle bows out, as a fraction of the arrow length (sign: which side). */
  bend?: number;
  /** Reagents written over the arrow, conditions under it (lines split by \n). */
  above?: string;
  below?: string;
  color?: string;
  /** The step's reaction table (scale, equivalents, what was isolated), as typed. */
  table?: RxTable;
}

export type ShapeKind = 'plus' | 'square' | 'round' | 'brace' | 'ts' | 'rect' | 'circle';

export interface DShape {
  id: number;
  kind: ShapeKind;
  /** The box the brackets enclose (for a plus: its centre and size). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Written at the bottom right of a bracket (n of a polymer) or its top right (charge, ‡). */
  sub?: string;
  sup?: string;
  color?: string;
}

export interface LegendEntry {
  key: string;
  meaning: string;
}

export interface DrawStyle {
  /** Points. */
  bondLength: number;
  lineWidth: number;
  boldWidth: number;
  /** Distance between the lines of a hashed wedge. */
  hashSpacing: number;
  /** Distance between the lines of a double bond, as a fraction of the bond length. */
  bondSpacing: number;
  /** Gap left between a bond and a label. */
  margin: number;
  font: string;
  fontSize: number;
  labelBold: boolean;
  /** Bonds, labels and text that have no colour of their own. */
  color: string;
  /** 'mono': every atom in `color` (journal style); 'element': N blue, O red… */
  atomColors: 'mono' | 'element';
  /** Which carbons get their C written. */
  carbons: 'none' | 'terminal' | 'all';
  background: string;
  /** Name of the preset this style came from, if unchanged. */
  /** Write (R)/(S) at stereocentres and (E)/(Z) at stereo double bonds, kept up to date as the structures change. */
  stereoLabels?: boolean;
  preset?: string;
}

export interface Drawing {
  version: 1;
  atoms: DAtom[];
  bonds: DBond[];
  texts: DText[];
  arrows: DArrow[];
  shapes: DShape[];
  legend: LegendEntry[];
  style: DrawStyle;
  nextId: number;
}

export const ACS_1996: DrawStyle = {
  bondLength: 14.4,
  lineWidth: 0.6,
  boldWidth: 2,
  hashSpacing: 2.5,
  bondSpacing: 0.18,
  margin: 1.6,
  font: 'Arial, Helvetica, sans-serif',
  fontSize: 10,
  labelBold: false,
  color: '#000000',
  atomColors: 'mono',
  carbons: 'none',
  background: 'transparent',
  preset: 'ACS 1996',
};

export const STYLE_PRESETS: Record<string, DrawStyle> = {
  'ACS 1996': ACS_1996,
  /** Twice the ACS sizes with thicker lines: readable on a projected slide. */
  Slides: { ...ACS_1996, bondLength: 28.8, lineWidth: 1.6, boldWidth: 4.5, hashSpacing: 4, margin: 3, fontSize: 20, preset: 'Slides' },
  /** Colour by element on a white background, for posters and teaching. */
  Colour: { ...ACS_1996, bondLength: 20, lineWidth: 1, boldWidth: 3, hashSpacing: 3, margin: 2, fontSize: 13, atomColors: 'element', preset: 'Colour' },
};

export const FONTS = ['Arial, Helvetica, sans-serif', 'Helvetica, Arial, sans-serif', '"Times New Roman", Times, serif', 'Calibri, Carlito, sans-serif', '"Segoe UI", sans-serif', 'Geist Variable, sans-serif', 'Georgia, serif', '"Courier New", monospace'];
export const fontName = (f: string) => f.split(',')[0].replace(/"/g, '').replace(' Variable', '');

export function emptyDrawing(style: DrawStyle = ACS_1996): Drawing {
  return { version: 1, atoms: [], bonds: [], texts: [], arrows: [], shapes: [], legend: [], style: { ...style }, nextId: 1 };
}

/** The atom a text belongs to and moves with: a compound number's structure, a stereo label's atom. */
export const anchorOf = (t: DText) => t.number?.of ?? t.stereo?.of;

/** Anything at all to draw. */
export const isEmptyDrawing = (d: Drawing) => !d.atoms.length && !d.texts.length && !d.arrows.length && !d.shapes.length;

/** A drawing read from a file or an old session: missing parts filled in, so the rest of the code can trust it. */
export function normalizeDrawing(raw: unknown): Drawing {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Partial<Drawing>;
  const out: Drawing = {
    version: 1,
    atoms: Array.isArray(d.atoms) ? d.atoms.filter((a) => a && Number.isFinite(a.x) && Number.isFinite(a.y)) : [],
    bonds: Array.isArray(d.bonds) ? d.bonds.filter((b) => b && b.a !== b.b) : [],
    texts: Array.isArray(d.texts) ? d.texts : [],
    arrows: Array.isArray(d.arrows) ? d.arrows : [],
    shapes: Array.isArray(d.shapes) ? d.shapes : [],
    legend: Array.isArray(d.legend) ? d.legend : [],
    style: { ...ACS_1996, ...(d.style ?? {}) },
    nextId: 1,
  };
  const ids = new Set(out.atoms.map((a) => a.id));
  out.bonds = out.bonds.filter((b) => ids.has(b.a) && ids.has(b.b)).map((b) => ({ ...b, order: ([1, 2, 3].includes(b.order) ? b.order : 1) as BondOrder, style: b.style ?? 'plain' }));
  const all = [...out.atoms, ...out.bonds, ...out.texts, ...out.arrows, ...out.shapes].map((o) => o.id);
  out.nextId = Math.max(d.nextId ?? 1, ...all.map((i) => i + 1), 1);
  return out;
}

// ---------------------------------------------------------------- geometry

export type Pt = { x: number; y: number };
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export const angleOf = (from: Pt, to: Pt) => Math.atan2(to.y - from.y, to.x - from.x);
export const deg = (r: number) => (r * 180) / Math.PI;
export const rad = (d: number) => (d * Math.PI) / 180;
export const polar = (o: Pt, len: number, ang: number): Pt => ({ x: o.x + len * Math.cos(ang), y: o.y + len * Math.sin(ang) });
/** An angle brought into (-π, π]. */
export const wrapAngle = (a: number) => {
  let x = a % (2 * Math.PI);
  if (x <= -Math.PI) x += 2 * Math.PI;
  if (x > Math.PI) x -= 2 * Math.PI;
  return x;
};
/** Snap an angle to steps of `step` degrees. */
export const snapAngle = (a: number, step = 30) => rad(Math.round(deg(a) / step) * step);

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Point on the quadratic curve of a curved arrow, and the curve's control point. */
export function curveControl(ar: DArrow): Pt {
  const mx = (ar.x1 + ar.x2) / 2;
  const my = (ar.y1 + ar.y2) / 2;
  const len = Math.hypot(ar.x2 - ar.x1, ar.y2 - ar.y1) || 1;
  const bend = ar.bend ?? 0.35;
  // the curve's middle bows out by bend × length, so the control point sits twice as far
  return { x: mx + ((ar.y2 - ar.y1) / len) * bend * len * 2, y: my - ((ar.x2 - ar.x1) / len) * bend * len * 2 };
}
export function curvePoint(ar: DArrow, t: number): Pt {
  const c = curveControl(ar);
  const u = 1 - t;
  return { x: u * u * ar.x1 + 2 * u * t * c.x + t * t * ar.x2, y: u * u * ar.y1 + 2 * u * t * c.y + t * t * ar.y2 };
}
export const isCurved = (k: ArrowKind) => k === 'curved' || k === 'fishhook';

/** A caption or the legend: ticked as one, or written like one ("Scheme 1.", "Figure 2:", "Table 1"). They go under the scheme. */
export const isCaptionLike = (t: DText) => !!t.caption || !!t.legend || /^[\s*_]*(scheme|figure|fig\.|table)\s+\d+/i.test(t.text);

// ---------------------------------------------------------------- lookup

export function atomById(d: Drawing, id: number): DAtom | undefined {
  return d.atoms.find((a) => a.id === id);
}

/** Bonds of every atom, by atom id. */
export function adjacency(d: Drawing): Map<number, DBond[]> {
  const m = new Map<number, DBond[]>();
  for (const a of d.atoms) m.set(a.id, []);
  for (const b of d.bonds) {
    m.get(b.a)?.push(b);
    m.get(b.b)?.push(b);
  }
  return m;
}

export const other = (b: DBond, id: number) => (b.a === id ? b.b : b.a);

/** The atoms joined to `start` (itself included), optionally not crossing one bond. */
export function component(d: Drawing, start: number, notThrough?: number, adj = adjacency(d)): Set<number> {
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length) {
    const id = stack.pop()!;
    for (const b of adj.get(id) ?? []) {
      if (b.id === notThrough) continue;
      const o = other(b, id);
      if (!seen.has(o)) {
        seen.add(o);
        stack.push(o);
      }
    }
  }
  return seen;
}

/** Every separate structure, as sets of atom ids, left to right. */
export function structures(d: Drawing): number[][] {
  const adj = adjacency(d);
  const done = new Set<number>();
  const out: number[][] = [];
  for (const a of d.atoms) {
    if (done.has(a.id)) continue;
    const c = component(d, a.id, undefined, adj);
    c.forEach((i) => done.add(i));
    out.push([...c]);
  }
  const minX = (ids: number[]) => Math.min(...ids.map((i) => atomById(d, i)!.x));
  return out.sort((p, q) => minX(p) - minX(q));
}

/** The smallest ring (atom ids in order) that a bond is part of, up to 8 atoms; null if it is in none. */
export function smallestRing(d: Drawing, bond: DBond, adj = adjacency(d)): number[] | null {
  // breadth-first from b to a without using the bond itself
  const prev = new Map<number, number>([[bond.b, -1]]);
  let frontier = [bond.b];
  for (let depth = 0; depth < 7 && frontier.length; depth++) {
    const next: number[] = [];
    for (const id of frontier) {
      for (const b of adj.get(id) ?? []) {
        if (b.id === bond.id) continue;
        const o = other(b, id);
        if (prev.has(o)) continue;
        prev.set(o, id);
        if (o === bond.a) {
          const ring = [o];
          let cur = id;
          while (cur !== -1) {
            ring.push(cur);
            cur = prev.get(cur)!;
          }
          return ring;
        }
        next.push(o);
      }
    }
    frontier = next;
  }
  return null;
}

// ---------------------------------------------------------------- chemistry of the labels

/** The usual valences, smallest first: implicit hydrogens fill up to the first one the bonds fit. */
const VALENCE: Record<string, number[]> = {
  H: [1], B: [3], C: [4], N: [3, 5], O: [2], F: [1], Si: [4], P: [3, 5], S: [2, 4, 6], Cl: [1, 3, 5, 7], Se: [2, 4, 6], Br: [1, 3, 5, 7], I: [1, 3, 5, 7], As: [3, 5], Ge: [4], Te: [2, 4, 6],
};

/** Implicit hydrogens of an atom from its bonds and charge (none for metals, placeholders and abbreviations). */
export function implicitH(atom: DAtom, bondOrderSum: number): number {
  if (atom.label || atom.el === '*') return 0;
  const vals = VALENCE[atom.el];
  if (!vals) return 0;
  const q = atom.charge ?? 0;
  const shift = (v: number) => {
    if (atom.el === 'C' || atom.el === 'Si' || atom.el === 'Ge') return v - Math.abs(q);
    if (atom.el === 'B') return v - q;
    if (atom.el === 'H') return v - Math.abs(q);
    return v + q; // N⁺ makes four bonds, O⁻ one
  };
  const used = bondOrderSum + (atom.radical ? 1 : 0);
  for (const v of vals) {
    const cap = shift(v);
    if (cap >= used) return Math.max(0, cap - used);
  }
  return 0;
}

/**
 * Atoms that make more bonds than their element can, as ChemDraw's red box shows them: a carbon with five bonds, a
 * neutral oxygen with three, a neutral nitrogen with four. Labels, placeholders and metals are never flagged.
 */
export function valenceProblems(d: Drawing, adj = adjacency(d), sums = bondSums(d, adj)): Map<number, string> {
  const out = new Map<number, string>();
  for (const a of d.atoms) {
    if (a.label || a.el === '*') continue;
    const vals = VALENCE[a.el];
    if (!vals) continue;
    const q = a.charge ?? 0;
    const used = (sums.get(a.id) ?? 0) + (a.radical ? 1 : 0);
    const cap = Math.max(...vals) + (a.el === 'C' || a.el === 'Si' || a.el === 'Ge' || a.el === 'H' ? -Math.abs(q) : a.el === 'B' ? -q : q);
    const bonds = `${used} bond${used === 1 ? '' : 's'}`;
    if (used > cap) {
      const usual = Math.min(...vals) + (a.el === 'C' || a.el === 'Si' || a.el === 'Ge' || a.el === 'H' ? -Math.abs(q) : a.el === 'B' ? -q : q);
      const plus = (a.el === 'N' || a.el === 'O' || a.el === 'S' || a.el === 'P') && used === usual + 1 && q === 0;
      out.set(a.id, `${a.el} with ${bonds}: it makes ${usual}${plus ? ', or give it a + charge' : ''}`);
    } else if (a.el === 'N' && q === 0 && used === 4) out.set(a.id, 'N with 4 bonds needs a + charge');
  }
  return out;
}

/** Bond order sum of every atom. */
export function bondSums(d: Drawing, adj = adjacency(d)): Map<number, number> {
  const m = new Map<number, number>();
  for (const a of d.atoms) m.set(a.id, (adj.get(a.id) ?? []).reduce((s, b) => s + b.order, 0));
  return m;
}

/**
 * Abbreviations a label can stand for, as SMILES whose first atom is the one bonded to the structure. They count in
 * the formula and go to 3D as real atoms; the reversed spelling is how the label reads when its bond comes from the
 * right (OMe → MeO).
 */
export const ABBREVIATIONS: Record<string, { smiles: string; reversed?: string }> = {
  Me: { smiles: 'C' },
  Et: { smiles: 'CC' },
  Pr: { smiles: 'CCC' },
  iPr: { smiles: 'C(C)C' },
  Bu: { smiles: 'CCCC' },
  tBu: { smiles: 'C(C)(C)C' },
  Ph: { smiles: 'c1ccccc1' },
  Bn: { smiles: 'Cc1ccccc1' },
  Ar: { smiles: 'c1ccccc1' },
  OMe: { smiles: 'OC', reversed: 'MeO' },
  OEt: { smiles: 'OCC', reversed: 'EtO' },
  OAc: { smiles: 'OC(C)=O', reversed: 'AcO' },
  OBn: { smiles: 'OCc1ccccc1', reversed: 'BnO' },
  OTs: { smiles: 'OS(=O)(=O)c1ccc(C)cc1', reversed: 'TsO' },
  OTf: { smiles: 'OS(=O)(=O)C(F)(F)F', reversed: 'TfO' },
  OMs: { smiles: 'OS(C)(=O)=O', reversed: 'MsO' },
  OTBS: { smiles: 'O[Si](C)(C)C(C)(C)C', reversed: 'TBSO' },
  OH: { smiles: 'O', reversed: 'HO' },
  SH: { smiles: 'S', reversed: 'HS' },
  NH2: { smiles: 'N', reversed: 'H2N' },
  NHBoc: { smiles: 'NC(=O)OC(C)(C)C', reversed: 'BocHN' },
  NO2: { smiles: '[N+](=O)[O-]', reversed: 'O2N' },
  CN: { smiles: 'C#N', reversed: 'NC' },
  CF3: { smiles: 'C(F)(F)F', reversed: 'F3C' },
  CO2H: { smiles: 'C(=O)O', reversed: 'HO2C' },
  COOH: { smiles: 'C(=O)O', reversed: 'HOOC' },
  CO2Me: { smiles: 'C(=O)OC', reversed: 'MeO2C' },
  CO2Et: { smiles: 'C(=O)OCC', reversed: 'EtO2C' },
  CHO: { smiles: 'C=O', reversed: 'OHC' },
  Ac: { smiles: 'C(C)=O' },
  Boc: { smiles: 'C(=O)OC(C)(C)C' },
  Cbz: { smiles: 'C(=O)OCc1ccccc1' },
  Ts: { smiles: 'S(=O)(=O)c1ccc(C)cc1' },
  Ms: { smiles: 'S(C)(=O)=O' },
  Tf: { smiles: 'S(=O)(=O)C(F)(F)F' },
  TMS: { smiles: '[Si](C)(C)C' },
  TBS: { smiles: '[Si](C)(C)C(C)(C)C' },
  SO3H: { smiles: 'S(=O)(=O)O', reversed: 'HO3S' },
  Bpin: { smiles: 'B1OC(C)(C)C(C)(C)O1', reversed: 'pinB' },
};

/** Placeholders offered in the atom menu: they stand for something the legend explains. */
export const PLACEHOLDERS = ['R', 'R¹', 'R²', 'R³', "R'", 'X', 'Y', 'D', 'A', 'Nu', 'E', 'LG', 'PG', 'M', 'L', 'Ar'];

/** Is a label a placeholder (stands for anything) rather than a known abbreviation? */
export const isPlaceholder = (label: string) => !ABBREVIATIONS[label];

const CPK: Record<string, string> = { N: '#2b4bd8', O: '#e0201b', S: '#c19a00', P: '#e07a00', F: '#3e9b1e', Cl: '#1f9c35', Br: '#a52a2a', I: '#7b1fa2', B: '#d4736b', Si: '#8c7b5a', Se: '#b8860b' };
export function atomColor(atom: DAtom, style: DrawStyle): string {
  if (atom.color) return atom.color;
  if (style.atomColors === 'element') return CPK[atom.el] ?? style.color;
  return style.color;
}

/** Superscript digits, for isotopes and labels such as R¹. */
const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻' };
export const superscript = (s: string) => [...s].map((c) => SUP[c] ?? c).join('');

/** Charge as written: +, −, 2+, 3− (a real minus sign, as journals print it). */
export function chargeText(q: number): string {
  if (!q) return '';
  const n = Math.abs(q);
  return `${n > 1 ? n : ''}${q > 0 ? '+' : '−'}`;
}

// ---------------------------------------------------------------- molecular formula

const ELEMENT_MASS: Record<string, number> = { H: 1.008, B: 10.81, C: 12.011, N: 14.007, O: 15.999, F: 18.998, Si: 28.085, P: 30.974, S: 32.06, Cl: 35.45, Br: 79.904, I: 126.9, Li: 6.94, Na: 22.99, K: 39.098, Mg: 24.305, Ca: 40.078, Fe: 55.845, Cu: 63.546, Zn: 65.38, Pd: 106.42, Pt: 195.08, Se: 78.971, Sn: 118.71, Al: 26.982, Ni: 58.693, Co: 58.933, Mn: 54.938, Cr: 51.996, Ti: 47.867, Ru: 101.07, Rh: 102.91, Ag: 107.87, Au: 196.97, Hg: 200.59, As: 74.922, Ge: 72.63, Te: 127.6, Cs: 132.91, Ba: 137.33, Ir: 192.22, Os: 190.23 };

/** Atoms by element in a SMILES-free way, for the few abbreviation fragments (heavy atoms + hydrogens). */
function fragmentCounts(smiles: string): Record<string, number> {
  // counts atoms of a simple SMILES (no charges except nitro) and fills hydrogens by valence
  const atoms: { el: string; aromatic: boolean; bonds: number; q: number }[] = [];
  const stack: number[] = [];
  let prev = -1;
  let order = 1;
  const ring = new Map<string, number>();
  const re = /\[([A-Z][a-z]?)([+-]?)\]|Cl|Br|[BCNOSPFI]|[cnos]|\(|\)|=|#|\d/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(smiles))) {
    const t = m[0];
    if (t === '(') stack.push(prev);
    else if (t === ')') prev = stack.pop() ?? -1;
    else if (t === '=') order = 2;
    else if (t === '#') order = 3;
    else if (/\d/.test(t)) {
      if (ring.has(t)) {
        const o = ring.get(t)!;
        atoms[o].bonds += order;
        atoms[prev].bonds += order;
        ring.delete(t);
      } else ring.set(t, prev);
      order = 1;
    } else {
      const el = m[1] ?? (t.length === 1 && t === t.toLowerCase() ? t.toUpperCase() : t);
      const q = m[2] === '+' ? 1 : m[2] === '-' ? -1 : 0;
      atoms.push({ el, aromatic: t === t.toLowerCase() && !m[1], bonds: 0, q });
      const i = atoms.length - 1;
      if (prev >= 0) {
        atoms[prev].bonds += order;
        atoms[i].bonds += order;
      }
      prev = i;
      order = 1;
    }
  }
  const out: Record<string, number> = {};
  atoms.forEach((a, i) => {
    out[a.el] = (out[a.el] ?? 0) + 1;
    // aromatic atoms carry one extra bond's worth; the attachment atom gives one bond to the structure
    const used = a.bonds + (a.aromatic ? 1 : 0) + (i === 0 ? 1 : 0);
    const h = a.q ? 0 : implicitH({ id: 0, x: 0, y: 0, el: a.el }, used);
    if (h) out.H = (out.H ?? 0) + h;
  });
  return out;
}

export interface FormulaInfo {
  formula: string;
  /** Average molar mass (g/mol); null when a placeholder or an unknown element makes it meaningless. */
  mass: number | null;
  /** Labels that are not elements or known abbreviations (R, D…). */
  placeholders: string[];
}

/** Molecular formula (Hill order) and molar mass of some atoms, implicit hydrogens and abbreviations included. */
export function formulaOf(d: Drawing, ids?: Iterable<number>): FormulaInfo {
  const want = ids ? new Set(ids) : null;
  const adj = adjacency(d);
  const sums = bondSums(d, adj);
  const counts: Record<string, number> = {};
  const placeholders: string[] = [];
  let charge = 0;
  const add = (el: string, n: number) => (counts[el] = (counts[el] ?? 0) + n);
  for (const a of d.atoms) {
    if (want && !want.has(a.id)) continue;
    charge += a.charge ?? 0;
    if (a.label || a.el === '*') {
      const ab = a.label ? ABBREVIATIONS[a.label] : undefined;
      if (ab) for (const [el, n] of Object.entries(fragmentCounts(ab.smiles))) add(el, n);
      else placeholders.push(a.label ?? '*');
      continue;
    }
    add(a.el, 1);
    const h = implicitH(a, sums.get(a.id) ?? 0);
    if (h) add('H', h);
  }
  const els = Object.keys(counts).filter((e) => counts[e] > 0);
  const order = counts.C ? ['C', 'H', ...els.filter((e) => e !== 'C' && e !== 'H').sort()] : els.sort();
  let formula = order
    .filter((e) => counts[e])
    .map((e) => `${e}${counts[e] > 1 ? counts[e] : ''}`)
    .join('');
  if (charge) formula += chargeText(charge);
  let mass: number | null = placeholders.length ? null : 0;
  if (mass !== null)
    for (const [el, n] of Object.entries(counts)) {
      const m = ELEMENT_MASS[el];
      if (m === undefined) {
        mass = null;
        break;
      }
      mass += m * n;
    }
  return { formula, mass, placeholders: [...new Set(placeholders)] };
}

// ---------------------------------------------------------------- text runs

export interface Run {
  text: string;
  /** 0 normal, -1 subscript, 1 superscript. */
  shift: -1 | 0 | 1;
  bold?: boolean;
  italic?: boolean;
}

/**
 * One line of text as runs. Markup: `_2` / `_{12}` subscript, `^+` / `^{2+}` superscript, `**bold**`, `*italic*`.
 * With `formula`, digits that follow a letter or a closing bracket are subscripts too (CH2Cl2, Ca(OH)2), but not a
 * number at the start or after a space (2 NaOH, 85%).
 */
export function textRuns(line: string, formula = false): Run[] {
  const runs: Run[] = [];
  let bold = false;
  let italic = false;
  const push = (text: string, shift: -1 | 0 | 1) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && last.shift === shift && !!last.bold === bold && !!last.italic === italic) last.text += text;
    else runs.push({ text, shift, ...(bold && { bold }), ...(italic && { italic }) });
  };
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === '*' && line[i + 1] === '*') {
      bold = !bold;
      i += 2;
      continue;
    }
    if (c === '*' && line.indexOf('*', i + 1) > i + 1) {
      italic = !italic;
      i += 1;
      continue;
    }
    if (c === '*' && italic) {
      italic = false;
      i += 1;
      continue;
    }
    if ((c === '_' || c === '^') && i + 1 < line.length) {
      const shift = c === '_' ? -1 : 1;
      if (line[i + 1] === '{') {
        const end = line.indexOf('}', i + 2);
        if (end > 0) {
          push(line.slice(i + 2, end), shift);
          i = end + 1;
          continue;
        }
      }
      // a superscript charge takes its sign with it (^2+), a subscript takes the digits
      const m = (shift === 1 ? /^(\d*[+\-−]|\d+|.)/ : /^(\d+|.)/).exec(line.slice(i + 1))!;
      push(m[1], shift);
      i += 1 + m[1].length;
      continue;
    }
    if (formula && /\d/.test(c) && i > 0 && /[A-Za-z)\]]/.test(line[i - 1])) {
      const m = /^\d+/.exec(line.slice(i))!;
      push(m[0], -1);
      i += m[0].length;
      continue;
    }
    push(c, 0);
    i += 1;
  }
  return runs;
}

/** Plain text of some markup (no _ ^ * marks), for searching and file names. */
export const plainText = (s: string) => s.split('\n').map((l) => textRuns(l).map((r) => r.text).join('')).join('\n');

// ---------------------------------------------------------------- text measuring

/** Advance widths of Arial in 1/1000 em, for measuring where no canvas can (tests, the first frame). */
const ARIAL: Record<string, number> = {
  ' ': 278, '!': 278, '"': 355, '#': 556, $: 556, '%': 889, '&': 667, "'": 191, '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556, ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  '[': 278, ']': 278, _: 556, a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500, '−': 584, '‡': 556, '→': 1000, '°': 400,
};
export type Measure = (text: string, sizePt: number, font: string, bold?: boolean, italic?: boolean) => number;
export const approxMeasure: Measure = (text, size, _font, bold) => {
  let w = 0;
  for (const ch of text) w += ARIAL[ch] ?? (ch.charCodeAt(0) > 0x2000 ? 600 : 556);
  return (w / 1000) * size * (bold ? 1.06 : 1);
};

let canvasCtx: CanvasRenderingContext2D | null | undefined;
/** Real text widths from a canvas in the browser (the same fonts the SVG will use), the Arial table elsewhere. */
export const measureText: Measure = (text, size, font, bold, italic) => {
  if (canvasCtx === undefined) {
    try {
      canvasCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    } catch {
      canvasCtx = null;
    }
  }
  if (!canvasCtx) return approxMeasure(text, size, font, bold, italic);
  canvasCtx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size * 10}px ${font}`;
  return canvasCtx.measureText(text).width / 10;
};

/** Subscripts and superscripts are this much of the font size, and move this far. */
export const SCRIPT_SCALE = 0.7;
export const runsWidth = (runs: Run[], size: number, font: string, measure: Measure) =>
  runs.reduce((w, r) => w + measure(r.text, r.shift ? size * SCRIPT_SCALE : size, font, r.bold, r.italic), 0);
