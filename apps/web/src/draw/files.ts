import { type Drawing, type DText, ABBREVIATIONS, adjacency, bondSums, fontName, implicitH, normalizeDrawing, textRuns } from './model';
import { drawingSvg, textObjectRuns } from './render';

/**
 * Saving a drawing: Clausto's own .c2d (everything, to edit again), SVG and PNG for papers and slides, and CDXML
 * for ChemDraw, which most journals' templates and co-authors use.
 */

export const C2D_FORMAT = 'clausto-drawing';

export function toC2d(d: Drawing): string {
  return JSON.stringify({ format: C2D_FORMAT, version: 1, drawing: d });
}

export function looksLikeC2d(text: string) {
  return /^\s*\{/.test(text) && text.includes(`"${C2D_FORMAT}"`);
}

export function fromC2d(text: string): Drawing {
  const j = JSON.parse(text);
  if (j?.format !== C2D_FORMAT) throw new Error('this is not a Clausto drawing (.c2d)');
  return normalizeDrawing(j.drawing);
}

/** A PNG of the drawing at `dpi` (300 is what journals ask for), white behind it unless `transparent`. */
export async function drawingPng(d: Drawing, dpi = 300, transparent = false): Promise<Blob> {
  const svg = drawingSvg(d, { background: transparent ? 'transparent' : d.style.background === 'transparent' ? '#ffffff' : d.style.background });
  const w = Number(/width="([\d.]+)pt"/.exec(svg)![1]);
  const h = Number(/height="([\d.]+)pt"/.exec(svg)![1]);
  const k = dpi / 72;
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error('the picture could not be drawn'));
      img.src = url;
    });
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('no PNG'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------------------------------------------------------------- CDXML

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n2 = (v: number) => (Math.round(v * 100) / 100).toString();

const Z: Record<string, number> = { H: 1, He: 2, Li: 3, Be: 4, B: 5, C: 6, N: 7, O: 8, F: 9, Ne: 10, Na: 11, Mg: 12, Al: 13, Si: 14, P: 15, S: 16, Cl: 17, Ar: 18, K: 19, Ca: 20, Ti: 22, Cr: 24, Mn: 25, Fe: 26, Co: 27, Ni: 28, Cu: 29, Zn: 30, Ga: 31, Ge: 32, As: 33, Se: 34, Br: 35, Rb: 37, Sr: 38, Zr: 40, Mo: 42, Ru: 44, Rh: 45, Pd: 46, Ag: 47, Cd: 48, In: 49, Sn: 50, Sb: 51, Te: 52, I: 53, Cs: 55, Ba: 56, W: 74, Re: 75, Os: 76, Ir: 77, Pt: 78, Au: 79, Hg: 80, Tl: 81, Pb: 82, Bi: 83 };

/** CDXML text: runs with ChemDraw's face codes (1 bold, 2 italic, 32 subscript, 64 superscript). */
function cdxmlRuns(lines: ReturnType<typeof textRuns>[], size: number): string {
  return lines
    .map((runs, i) =>
      runs
        .map((r, k) => {
          const face = (r.bold ? 1 : 0) + (r.italic ? 2 : 0) + (r.shift === -1 ? 32 : r.shift === 1 ? 64 : 0);
          const text = r.text + (k === runs.length - 1 && i < lines.length - 1 ? '\n' : '');
          return `<s font="3" size="${n2(size)}" face="${face}">${xml(text)}</s>`;
        })
        .join(''),
    )
    .join('');
}

/**
 * The drawing as ChemDraw XML. Structures, labels, wedges, text, straight arrows, plus signs and brackets carry
 * across; a curved arrow is written as a straight one (ChemDraw's arcs need more than this file keeps).
 */
export function toCdxml(d: Drawing): string {
  const st = d.style;
  const L = st.bondLength;
  const adj = adjacency(d);
  const sums = bondSums(d, adj);
  let next = 1000;
  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8" ?>');
  out.push('<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd" >');
  out.push(
    `<CDXML CreationProgram="Clausto" BondLength="${n2(L)}" LineWidth="${n2(st.lineWidth)}" BoldWidth="${n2(st.boldWidth)}" HashSpacing="${n2(st.hashSpacing)}" BondSpacing="${n2(st.bondSpacing * 100)}" MarginWidth="${n2(st.margin)}" LabelFont="3" LabelSize="${n2(st.fontSize)}" CaptionFont="3" CaptionSize="${n2(st.fontSize)}" ChainAngle="120">`,
  );
  out.push(`<fonttable><font id="3" charset="iso-8859-1" name="${xml(fontName(st.font))}"/></fonttable>`);
  out.push('<page id="1">');
  // one fragment per structure keeps ChemDraw's selection the same as Clausto's
  const done = new Set<number>();
  for (const a0 of d.atoms) {
    if (done.has(a0.id)) continue;
    const stack = [a0.id];
    const ids = new Set<number>([a0.id]);
    while (stack.length) {
      const id = stack.pop()!;
      for (const b of adj.get(id) ?? []) {
        const o = b.a === id ? b.b : b.a;
        if (!ids.has(o)) {
          ids.add(o);
          stack.push(o);
        }
      }
    }
    ids.forEach((i) => done.add(i));
    out.push(`<fragment id="${next++}">`);
    for (const a of d.atoms.filter((x) => ids.has(x.id))) {
      const attrs = [`id="${a.id}"`, `p="${n2(a.x * L)} ${n2(a.y * L)}"`];
      const label = a.label;
      if (label) {
        const ab = ABBREVIATIONS[label];
        attrs.push(`NodeType="${ab ? 'Nickname' : 'GenericNickname'}"`, `GenericNickname="${xml(label)}"`);
      } else if (a.el !== 'C') attrs.push(`Element="${Z[a.el] ?? 6}"`);
      if (!label) attrs.push(`NumHydrogens="${implicitH(a, sums.get(a.id) ?? 0)}"`);
      if (a.charge) attrs.push(`Charge="${a.charge}"`);
      if (a.isotope) attrs.push(`Isotope="${a.isotope}"`);
      if (a.radical) attrs.push('Radical="Doublet"');
      const shown = label ?? (a.el !== 'C' || a.showC ? a.el : '');
      if (shown) out.push(`<n ${attrs.join(' ')}><t p="${n2(a.x * L - st.fontSize * 0.35)} ${n2(a.y * L + st.fontSize * 0.36)}" LabelJustification="Left">${cdxmlRuns([textRuns(shown, true)], st.fontSize)}</t></n>`);
      else out.push(`<n ${attrs.join(' ')}/>`);
    }
    for (const b of d.bonds.filter((x) => ids.has(x.a))) {
      const attrs = [`id="${b.id}"`, `B="${b.a}"`, `E="${b.b}"`];
      if (b.order > 1) attrs.push(`Order="${b.order}"`);
      const display: Record<string, string> = { wedge: 'WedgeBegin', hash: 'WedgedHashBegin', wavy: 'Wavy', bold: 'Bold', dashed: 'Dash' };
      if (b.style !== 'plain') attrs.push(b.order === 2 && b.style === 'dashed' ? 'Display2="Dash"' : `Display="${display[b.style]}"`);
      if (b.order === 2 && b.side && b.side !== 'auto') attrs.push(`DoublePosition="${b.side === 'center' ? 'Center' : b.side === 'left' ? 'Left' : 'Right'}"`);
      out.push(`<b ${attrs.join(' ')}/>`);
    }
    out.push('</fragment>');
  }
  for (const t of d.texts) {
    const size = t.size ?? st.fontSize;
    const just = t.align === 'center' ? 'Center' : t.align === 'right' ? 'Right' : 'Left';
    out.push(`<t id="${t.id}" p="${n2(t.x * L)} ${n2(t.y * L)}" Justification="${just}">${cdxmlRuns(textObjectRuns(t as DText), size)}</t>`);
  }
  for (const ar of d.arrows) {
    const type: Record<string, string> = { forward: 'FullHead', dashed: 'FullHead', failed: 'FullHead', equilibrium: 'Equilibrium', retro: 'RetroSynthetic', resonance: 'Resonance', curved: 'FullHead', fishhook: 'HalfHead' };
    const dash = ar.kind === 'dashed' ? ' LineType="Dashed"' : '';
    out.push(`<graphic id="${ar.id}" BoundingBox="${n2(ar.x2 * L)} ${n2(ar.y2 * L)} ${n2(ar.x1 * L)} ${n2(ar.y1 * L)}" GraphicType="Line" ArrowType="${type[ar.kind]}"${dash}/>`);
    const mx = ((ar.x1 + ar.x2) / 2) * L;
    const my = ((ar.y1 + ar.y2) / 2) * L;
    if (ar.above) out.push(`<t id="${next++}" p="${n2(mx)} ${n2(my - st.fontSize * (0.45 + 1.25 * (ar.above.split('\n').length - 1)))}" Justification="Center">${cdxmlRuns(ar.above.split('\n').map((l) => textRuns(l, true)), st.fontSize)}</t>`);
    if (ar.below) out.push(`<t id="${next++}" p="${n2(mx)} ${n2(my + st.fontSize * 1.15)}" Justification="Center">${cdxmlRuns(ar.below.split('\n').map((l) => textRuns(l, true)), st.fontSize)}</t>`);
  }
  for (const sh of d.shapes) {
    if (sh.kind === 'plus') {
      out.push(`<graphic id="${sh.id}" BoundingBox="${n2(sh.x * L)} ${n2(sh.y * L)} ${n2(sh.x * L)} ${n2((sh.y + sh.w / 2) * L)}" GraphicType="Symbol" SymbolType="Plus"/>`);
      continue;
    }
    const box = `${n2(sh.x * L)} ${n2(sh.y * L)} ${n2((sh.x + sh.w) * L)} ${n2((sh.y + sh.h) * L)}`;
    if (sh.kind === 'rect') out.push(`<graphic id="${sh.id}" BoundingBox="${box}" GraphicType="Rectangle"/>`);
    else if (sh.kind === 'circle') out.push(`<graphic id="${sh.id}" BoundingBox="${box}" GraphicType="Oval"/>`);
    else {
      const kind = sh.kind === 'round' ? 'RoundPair' : sh.kind === 'brace' ? 'CurlyPair' : 'SquarePair';
      out.push(`<graphic id="${sh.id}" BoundingBox="${box}" GraphicType="Bracket" BracketType="${kind}"/>`);
      const sup = sh.kind === 'ts' ? (sh.sup ?? '‡') : sh.sup;
      if (sup) out.push(`<t id="${next++}" p="${n2((sh.x + sh.w) * L + 2)} ${n2(sh.y * L + st.fontSize * 0.7)}">${cdxmlRuns([textRuns(sup)], st.fontSize * 0.9)}</t>`);
      if (sh.sub) out.push(`<t id="${next++}" p="${n2((sh.x + sh.w) * L + 2)} ${n2((sh.y + sh.h) * L + st.fontSize * 0.3)}">${cdxmlRuns([textRuns(sh.sub)], st.fontSize * 0.9)}</t>`);
    }
  }
  out.push('</page>', '</CDXML>');
  return out.join('\n');
}
