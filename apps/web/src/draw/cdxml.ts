import { element } from '@clausto/core';
import { type ArrowKind, type BondStyle, type DArrow, type DAtom, type DBond, type DShape, type DText, type Drawing, ABBREVIATIONS, approxMeasure, emptyDrawing, normalizeDrawing, structures } from './model';

/**
 * Opening a ChemDraw .cdxml in a drawing, so schemes people already have (their own, a co-author's, a journal
 * template) can be edited here. CDXML is XML: fragments of nodes and bonds in points with y down, text as runs with
 * ChemDraw's face codes, arrows as <arrow> (ChemDraw 9 and later) or as the older line <graphic>.
 *
 * What comes across: atoms (element, charge, isotope, radical, labels such as OMe or R¹), bonds (order, wedges,
 * hashes, wavy, bold, dashed), text with bold/italic/sub/superscripts, every arrow kind Clausto draws, plus signs,
 * brackets, boxes and circles. Text that sits right over or under a reaction arrow becomes that arrow's reagents and
 * conditions, and a bold number under a structure becomes its compound number, so the arrow box and renumbering work
 * on an opened file as on a drawn one. Anything else (orbitals, TLC plates, colours of single runs) is left out and
 * counted in the note.
 */

// ---------------------------------------------------------------- a small XML reader

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Text directly inside, entities decoded. */
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });

/** Parse XML into a tree. Comments, the declaration, processing instructions and the DOCTYPE are skipped. */
export function parseXml(src: string): XmlNode {
  const root: XmlNode = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) stack[stack.length - 1].text += decode(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end < 0 ? src.length : end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      stack[stack.length - 1].text += src.slice(lt + 9, end < 0 ? src.length : end);
      i = end < 0 ? src.length : end + 3;
      continue;
    }
    if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      const end = src.indexOf('>', lt);
      i = end < 0 ? src.length : end + 1;
      continue;
    }
    const gt = findTagEnd(src, lt);
    const body = src.slice(lt + 1, gt);
    i = gt + 1;
    if (body[0] === '/') {
      const tag = body.slice(1).trim();
      // close up to the matching tag (forgiving of a missing close)
      for (let k = stack.length - 1; k > 0; k--)
        if (stack[k].tag === tag) {
          stack.length = k;
          break;
        }
      continue;
    }
    const selfClose = body.endsWith('/');
    const inner = selfClose ? body.slice(0, -1) : body;
    const m = /^([^\s/>]+)/.exec(inner);
    if (!m) continue;
    const node: XmlNode = { tag: m[1], attrs: {}, children: [], text: '' };
    const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let a: RegExpExecArray | null;
    while ((a = re.exec(inner.slice(m[1].length)))) node.attrs[a[1]] = decode(a[3] ?? a[4] ?? '');
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root;
}

function findTagEnd(src: string, from: number) {
  let q: string | null = null;
  for (let k = from + 1; k < src.length; k++) {
    const c = src[k];
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === '>') return k;
  }
  return src.length;
}

const child = (n: XmlNode, tag: string) => n.children.find((c) => c.tag === tag);
const nums = (s: string | undefined) => (s ?? '').trim().split(/[\s,]+/).map(Number).filter((v) => Number.isFinite(v));

// ---------------------------------------------------------------- text

/** ChemDraw face bits. 96 (sub + super together) means "formula": digits after letters go down. */
const BOLD = 1;
const ITALIC = 2;
const SUB = 32;
const SUP = 64;

interface Styled {
  lines: string[];
  size?: number;
  font?: string;
  bold: boolean;
}

/** A <t> as Clausto markup (`**bold**`, `*italic*`, `_{2}`, `^{+}`), split into lines. */
function textMarkup(t: XmlNode, fonts: Map<string, string>): Styled {
  const runs = t.children.filter((c) => c.tag === 's');
  if (!runs.length && t.text.trim()) runs.push({ tag: 's', attrs: {}, children: [], text: t.text });
  let out = '';
  const sizes = new Set<number>();
  const faces = new Set<string>();
  let allBold = runs.length > 0;
  for (const s of runs) {
    const face = Number(s.attrs.face ?? 0) | 0;
    if (s.attrs.size) sizes.add(Number(s.attrs.size));
    if (s.attrs.font) faces.add(s.attrs.font);
    const raw = s.text.replace(/\r\n?/g, '\n');
    if (!raw) continue;
    const bold = !!(face & BOLD);
    if (!bold && raw.trim()) allBold = false;
    const pieces = raw.split('\n').map((line) => {
      if (!line) return line;
      let p = line;
      if ((face & (SUB | SUP)) === SUB + SUP) p = p.replace(/([A-Za-z)\]])(\d+)/g, '$1_{$2}');
      else if (face & SUB) p = `_{${p}}`;
      else if (face & SUP) p = `^{${p}}`;
      if (face & ITALIC) p = `*${p}*`;
      if (bold) p = `**${p}**`;
      return p;
    });
    out += pieces.join('\n');
  }
  // adjacent runs with the same mark close and reopen it: tidy those seams away
  out = out.replace(/\*\*\*\*/g, '').replace(/\}_\{/g, '').replace(/\}\^\{/g, '');
  const font = faces.size === 1 ? fonts.get([...faces][0]) : undefined;
  return { lines: out.split('\n'), size: sizes.size === 1 ? [...sizes][0] : undefined, font, bold: allBold };
}

/** A label's plain characters, with digits that were superscripts written as ¹²³ (R¹, R²). */
function labelText(t: XmlNode | undefined): string {
  if (!t) return '';
  const SUPD: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', "'": '′' };
  const runs = t.children.filter((c) => c.tag === 's');
  if (!runs.length) return t.text.trim();
  return runs
    .map((s) => {
      const face = Number(s.attrs.face ?? 0) | 0;
      const sup = (face & SUP) && !(face & SUB);
      return sup ? [...s.text].map((c) => SUPD[c] ?? c).join('') : s.text;
    })
    .join('')
    .replace(/\s+/g, '');
}

// ---------------------------------------------------------------- the reader

export interface CdxmlResult {
  drawing: Drawing;
  /** What could not be brought across, for the status line. */
  skipped: string[];
}

const BOND_STYLE: Record<string, { style: BondStyle; reverse?: boolean }> = {
  WedgeBegin: { style: 'wedge' },
  WedgeEnd: { style: 'wedge', reverse: true },
  WedgedHashBegin: { style: 'hash' },
  WedgedHashEnd: { style: 'hash', reverse: true },
  Bold: { style: 'bold' },
  Wavy: { style: 'wavy' },
  Dash: { style: 'dashed' },
  Hash: { style: 'dashed' },
  HollowWedgeBegin: { style: 'wedge' },
  HollowWedgeEnd: { style: 'wedge', reverse: true },
};

const ELEMENT_NODE = new Set(['', 'Element', 'ElementList']);

export function looksLikeCdxml(text: string) {
  return /<CDXML[\s>]/.test(text.slice(0, 4000));
}

export function fromCdxml(text: string): CdxmlResult {
  if (!looksLikeCdxml(text)) throw new Error('this is not a ChemDraw CDXML file');
  const root = parseXml(text);
  const cdxml = child(root, 'CDXML');
  if (!cdxml) throw new Error('this is not a ChemDraw CDXML file');
  const skipped = new Map<string, number>();
  const skip = (what: string) => skipped.set(what, (skipped.get(what) ?? 0) + 1);

  const fonts = new Map<string, string>();
  for (const f of child(cdxml, 'fonttable')?.children ?? []) if (f.attrs.id && f.attrs.name) fonts.set(f.attrs.id, f.attrs.name);

  // raw objects in points; ids are renumbered at the end
  type RawAtom = DAtom & { key: string };
  const atoms: RawAtom[] = [];
  const bonds: { a: string; b: string; order: 1 | 2 | 3; style: BondStyle; side?: DBond['side'] }[] = [];
  const texts: (DText & { sbold: boolean })[] = [];
  const arrows: DArrow[] = [];
  const shapes: DShape[] = [];
  const superseded = new Set<string>();
  let seq = 0;

  const readFragment = (frag: XmlNode) => {
    const here = new Map<string, string>();
    for (const n of frag.children) {
      if (n.tag !== 'n') continue;
      const [x, y] = nums(n.attrs.p);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const type = n.attrs.NodeType ?? '';
      if (type === 'ExternalConnectionPoint') continue;
      const key = `${n.attrs.id ?? `n${seq}`}#${seq++}`;
      here.set(n.attrs.id ?? key, key);
      const a: RawAtom = { key, id: 0, x, y, el: 'C' };
      if (ELEMENT_NODE.has(type)) {
        const z = Number(n.attrs.Element ?? 6);
        const info = element(z);
        if (info) a.el = info.symbol;
        else {
          a.el = '*';
          a.label = labelText(child(n, 't')) || '?';
        }
      } else {
        // Nickname, Fragment (an abbreviation ChemDraw expands), GenericNickname (R, X), Unspecified, Variable…
        const label = labelText(child(n, 't')) || n.attrs.GenericNickname || '';
        if (label && element(label)?.symbol === label) a.el = label;
        else {
          a.el = '*';
          a.label = label || 'R';
        }
        if (a.label && !ABBREVIATIONS[a.label] && a.label.length > 3) skip('labels Clausto does not know, kept as placeholders');
      }
      const charge = Number(n.attrs.Charge ?? 0);
      if (charge) a.charge = charge;
      const iso = Number(n.attrs.Isotope ?? 0);
      if (iso) a.isotope = iso;
      if (n.attrs.Radical === 'Doublet') a.radical = true;
      if (a.el === 'C' && !a.label && child(n, 't')) a.showC = /^C/.test(labelText(child(n, 't')));
      atoms.push(a);
    }
    for (const b of frag.children) {
      if (b.tag !== 'b') continue;
      const A = here.get(b.attrs.B ?? '');
      const B = here.get(b.attrs.E ?? '');
      if (!A || !B || A === B) continue;
      const ord = Number(b.attrs.Order ?? 1);
      const order = (ord >= 3 ? 3 : ord >= 2 ? 2 : 1) as 1 | 2 | 3;
      const disp = BOND_STYLE[b.attrs.Display ?? ''];
      let style: BondStyle = disp?.style ?? 'plain';
      if (order === 2 && (b.attrs.Display2 === 'Dash' || b.attrs.Display === 'Dash')) style = 'dashed';
      if (ord === 1.5) skip('aromatic bonds drawn as single (redraw the ring)');
      if (ord > 0 && ord < 1) style = 'dashed';
      const pos = b.attrs.DoublePosition;
      const side = pos === 'Center' ? 'center' : pos === 'Left' ? 'left' : pos === 'Right' ? 'right' : undefined;
      bonds.push({ a: disp?.reverse ? B : A, b: disp?.reverse ? A : B, order, style, ...(side && order === 2 && { side }) });
    }
  };

  const readText = (t: XmlNode) => {
    const s = textMarkup(t, fonts);
    if (!s.lines.join('').trim()) return;
    let [x, y] = nums(t.attrs.p);
    const box = nums(t.attrs.BoundingBox);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (box.length < 4) return;
      [x, y] = [box[0], box[3]];
    }
    const j = t.attrs.Justification ?? t.attrs.CaptionJustification;
    const align = j === 'Center' ? 'center' : j === 'Right' ? 'right' : undefined;
    texts.push({ id: 0, x, y, text: s.lines.join('\n'), ...(align && { align }), ...(s.size && { size: s.size }), ...(s.font && { font: s.font }), sbold: s.bold });
  };

  const arrowFrom = (head: number[], tail: number[], kind: ArrowKind, extra: Partial<DArrow> = {}) => {
    arrows.push({ id: 0, x1: tail[0], y1: tail[1], x2: head[0], y2: head[1], kind, ...extra });
  };

  const readArrow = (g: XmlNode) => {
    const head = nums(g.attrs.Head3D);
    const tail = nums(g.attrs.Tail3D);
    if (head.length < 2 || tail.length < 2) return skip('arrows without ends');
    const h = g.attrs.ArrowheadHead ?? '';
    const tl = g.attrs.ArrowheadTail ?? '';
    const spacing = Number(g.attrs.ArrowShaftSpacing ?? 0);
    const angular = Number(g.attrs.AngularSize ?? 0);
    let kind: ArrowKind = 'forward';
    if (g.attrs.NoGo) kind = 'failed';
    else if (angular) kind = /Half/.test(h) ? 'fishhook' : 'curved';
    else if (g.attrs.ArrowheadType === 'Angle' && spacing) kind = 'retro';
    else if (h && tl && spacing) kind = 'equilibrium';
    else if (h && tl) kind = 'resonance';
    else if (g.attrs.LineType === 'Dashed') kind = 'dashed';
    const extra: Partial<DArrow> = {};
    if (kind === 'curved' || kind === 'fishhook') {
      // the bow of an arc of this many degrees, as a fraction of its chord; the side from which way it turns
      const k = Math.tan((Math.abs(angular) * Math.PI) / 720) / 2;
      extra.bend = Math.round((angular > 0 ? k : -k) * 100) / 100;
    }
    if (!h && !tl) return skip('lines');
    if (!h && tl) arrowFrom(tail, head, kind, extra);
    else arrowFrom(head, tail, kind, extra);
  };

  const readGraphic = (g: XmlNode) => {
    if (g.attrs.SupersededBy) return;
    const box = nums(g.attrs.BoundingBox);
    if (box.length < 4) return;
    const [x1, y1, x2, y2] = box;
    const type = g.attrs.GraphicType;
    if (type === 'Line') {
      const at = g.attrs.ArrowType ?? 'NoHead';
      const kinds: Record<string, ArrowKind> = { FullHead: 'forward', HalfHead: 'fishhook', Resonance: 'resonance', Equilibrium: 'equilibrium', RetroSynthetic: 'retro', NoGo: 'failed' };
      if (!kinds[at]) return skip('lines');
      // the first corner of a line's box is the arrowhead
      const kind = kinds[at] === 'forward' && g.attrs.LineType === 'Dashed' ? 'dashed' : kinds[at] === 'fishhook' ? 'forward' : kinds[at];
      arrowFrom([x1, y1], [x2, y2], kind);
    } else if (type === 'Symbol') {
      if (g.attrs.SymbolType === 'Plus') {
        // a symbol's box is its centre and then a point on its edge
        const r = Math.hypot(x2 - x1, y2 - y1) || 4;
        shapes.push({ id: 0, kind: 'plus', x: x1, y: y1, w: 2 * r, h: 2 * r });
      }
      else skip('charge and lone-pair symbols drawn as graphics');
    } else if (type === 'Bracket') {
      const kind = g.attrs.BracketType === 'RoundPair' ? 'round' : g.attrs.BracketType === 'CurlyPair' ? 'brace' : 'square';
      shapes.push({ id: 0, kind, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
    } else if (type === 'Rectangle') shapes.push({ id: 0, kind: 'rect', x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
    else if (type === 'Oval') {
      // an oval's box is centre then a point on its rim
      const rx = Math.abs(x2 - x1) || Math.abs(y2 - y1);
      const ry = Math.abs(y2 - y1) || rx;
      shapes.push({ id: 0, kind: 'circle', x: x1 - rx, y: y1 - ry, w: rx * 2, h: ry * 2 });
    } else skip('other drawings');
  };

  const walk = (n: XmlNode) => {
    for (const c of n.children) {
      if (c.tag === 'fragment') readFragment(c);
      else if (c.tag === 't') readText(c);
      else if (c.tag === 'arrow') {
        readArrow(c);
        superseded.add(c.attrs.id);
      } else if (c.tag === 'graphic') readGraphic(c);
      else if (['group', 'page', 'altgroup', 'bracketedgroup'].includes(c.tag)) walk(c);
      else if (['curve', 'tlcplate', 'spectrum', 'embeddedobject', 'table', 'geometry', 'constraint', 'border'].includes(c.tag)) skip(c.tag === 'curve' ? 'freehand curves' : `${c.tag}s`);
    }
  };
  walk(cdxml);

  // ---------------------------------------------------------------- units: one standard bond = 1

  const pos = new Map(atoms.map((a) => [a.key, a]));
  const lens = bonds.map((b) => Math.hypot(pos.get(b.a)!.x - pos.get(b.b)!.x, pos.get(b.a)!.y - pos.get(b.b)!.y)).filter((v) => v > 0.5).sort((p, q) => p - q);
  const L = lens.length ? lens[lens.length >> 1] : Number(cdxml.attrs.BondLength) || 14.4;
  const xs = [...atoms.map((a) => a.x), ...texts.map((t) => t.x), ...arrows.flatMap((a) => [a.x1, a.x2]), ...shapes.map((s) => s.x)];
  const ys = [...atoms.map((a) => a.y), ...texts.map((t) => t.y), ...arrows.flatMap((a) => [a.y1, a.y2]), ...shapes.map((s) => s.y)];
  if (!xs.length) throw new Error('this CDXML has nothing Clausto can draw in it');
  const ox = Math.min(...xs);
  const oy = Math.min(...ys);
  const u = (v: number) => Math.round(v * 1000) / 1000;

  const d = emptyDrawing();
  const st = d.style;
  st.bondLength = Math.round(L * 100) / 100;
  if (Number(cdxml.attrs.LineWidth)) st.lineWidth = Number(cdxml.attrs.LineWidth);
  if (Number(cdxml.attrs.BoldWidth)) st.boldWidth = Number(cdxml.attrs.BoldWidth);
  if (Number(cdxml.attrs.HashSpacing)) st.hashSpacing = Number(cdxml.attrs.HashSpacing);
  if (Number(cdxml.attrs.BondSpacing)) st.bondSpacing = Number(cdxml.attrs.BondSpacing) / 100;
  if (Number(cdxml.attrs.MarginWidth)) st.margin = Number(cdxml.attrs.MarginWidth);
  if (Number(cdxml.attrs.LabelSize)) st.fontSize = Number(cdxml.attrs.LabelSize);
  const labelFont = fonts.get(cdxml.attrs.LabelFont ?? '');
  if (labelFont) st.font = labelFont;
  delete st.preset;

  let id = 1;
  const keyId = new Map<string, number>();
  for (const a of atoms) {
    const { key, ...rest } = a;
    const nid = id++;
    keyId.set(key, nid);
    d.atoms.push({ ...rest, id: nid, x: u((a.x - ox) / L), y: u((a.y - oy) / L) });
  }
  const seen = new Set<string>();
  for (const b of bonds) {
    const A = keyId.get(b.a)!;
    const B = keyId.get(b.b)!;
    const k = A < B ? `${A}-${B}` : `${B}-${A}`;
    if (seen.has(k)) continue;
    seen.add(k);
    d.bonds.push({ id: id++, a: A, b: B, order: b.order, style: b.style, ...(b.side && { side: b.side }) });
  }
  const tx = texts.map(({ sbold, ...t }) => ({ t: { ...t, id: id++, x: u((t.x - ox) / L), y: u((t.y - oy) / L), ...(t.size === st.fontSize && { size: undefined }) } as DText, bold: sbold }));
  for (const ar of arrows) d.arrows.push({ ...ar, id: id++, x1: u((ar.x1 - ox) / L), y1: u((ar.y1 - oy) / L), x2: u((ar.x2 - ox) / L), y2: u((ar.y2 - oy) / L) });
  for (const s of shapes) d.shapes.push({ ...s, id: id++, x: u((s.x - ox) / L), y: u((s.y - oy) / L), w: u(s.w / L), h: u(s.h / L) });
  for (const { t } of tx) if (t.size === undefined) delete t.size;

  // ---------------------------------------------------------------- text that belongs to an arrow or a structure

  const fs = st.fontSize / L;
  const width = (t: DText) => Math.max(...t.text.split('\n').map((l) => approxMeasure(l.replace(/[*_^{}]/g, ''), t.size ?? st.fontSize, st.font))) / L;
  const left = (t: DText) => (t.align === 'center' ? t.x - width(t) / 2 : t.align === 'right' ? t.x - width(t) : t.x);
  const lineCount = (t: DText) => t.text.split('\n').length;
  const used = new Set<DText>();
  const straight = d.arrows.filter((a) => a.kind !== 'curved' && a.kind !== 'fishhook' && Math.abs(a.y2 - a.y1) < 0.35 * Math.abs(a.x2 - a.x1));
  const above = new Map<DArrow, DText[]>();
  const below = new Map<DArrow, DText[]>();
  for (const { t } of tx) {
    const l = left(t);
    const cx = l + width(t) / 2;
    const top = t.y - fs * ((t.size ?? st.fontSize) / st.fontSize) * 0.8;
    const bottom = t.y + (lineCount(t) - 1) * fs * 1.25;
    for (const ar of straight) {
      const lo = Math.min(ar.x1, ar.x2) - 0.25;
      const hi = Math.max(ar.x1, ar.x2) + 0.25;
      if (cx < lo || cx > hi || l < lo - 0.6 || l + width(t) > hi + 0.6) continue;
      const ay = (ar.y1 + ar.y2) / 2;
      if (bottom <= ay && ay - bottom < 1.3) (above.get(ar) ?? above.set(ar, []).get(ar)!).push(t);
      else if (top >= ay && top - ay < 1.3) (below.get(ar) ?? below.set(ar, []).get(ar)!).push(t);
      else continue;
      used.add(t);
      break;
    }
  }
  for (const [ar, ts] of above) ar.above = ts.sort((p, q) => p.y - q.y).map((t) => t.text).join('\n');
  for (const [ar, ts] of below) ar.below = ts.sort((p, q) => p.y - q.y).map((t) => t.text).join('\n');

  // a lone bold number (1, 2a, 12) just under a structure is its compound number
  const parts = structures(d).map((ids) => {
    const set = new Set(ids);
    const as = d.atoms.filter((a) => set.has(a.id));
    return { first: ids[0], x0: Math.min(...as.map((a) => a.x)), x1: Math.max(...as.map((a) => a.x)), y1: Math.max(...as.map((a) => a.y)) };
  });
  for (const { t, bold } of tx) {
    if (used.has(t)) continue;
    const plain = t.text.replace(/\*\*/g, '').trim();
    if (!bold || !/^\d{1,3}[a-z]?$/.test(plain)) continue;
    const cx = left(t) + width(t) / 2;
    const s = parts.find((p) => cx >= p.x0 - 0.5 && cx <= p.x1 + 0.5 && t.y > p.y1 && t.y - p.y1 < 2.2);
    if (!s || d.texts.some((o) => o.number?.of === s.first)) continue;
    d.texts.push({ ...t, text: plain, align: 'center', x: u(cx), number: { of: s.first } });
    used.add(t);
  }
  for (const { t } of tx) if (!used.has(t)) d.texts.push(t);

  return { drawing: normalizeDrawing(d), skipped: [...skipped.entries()].map(([what, n]) => (n > 1 ? `${n} ${what}` : what)) };
}
