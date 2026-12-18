import { chemistryModules, smilesOfMolecule, useEditor } from '@clausto/viewport';
import type { ToolContent } from '@clausto/ai';
import { type ArrowKind, type DArrow, type Drawing, type LegendEntry, STYLE_PRESETS, emptyDrawing, formulaOf, isEmptyDrawing, measureText, valenceProblems, structures } from './model';
import { tableFor, tableTsv } from './rxtable';
import { Ed, addNumber, insertDrawing, syncLegend } from './ops';
import { drawingFromSmiles, molfileOfDrawing, smilesOfDrawing } from './ocl';
import { renderDrawing, drawingSvg, makeCtx } from './render';
import { boxOf } from './hit';
import { tidyLayout } from './tidy';
import { drawingPng, toCdxml } from './files';
import { newDrawingTab, useDraw } from './store';
import { showStereoLabels, toThreeD } from './actions';
import { DEFAULT_ANIM, buildFrames, schemeGif, schemeMp4, schemeSlides } from './animate';
import { baseName, saveFile } from '../save';

/**
 * What Claude does on the 2D side through the connector (draw_scheme, edit_drawing, and get_scene / view_image when
 * a drawing tab is shown). Structures and arrows are numbered for Claude in reading order (rows top to bottom, left
 * to right), the same order get_scene lists them in.
 */
type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const doc = () => useDraw.getState().doc;
export const drawingShown = () => useEditor.getState().drawing != null;

const ARROW_KINDS: ArrowKind[] = ['forward', 'equilibrium', 'retro', 'resonance', 'dashed', 'failed', 'curved', 'fishhook'];

/** The structures, in reading order, with their atom ids. */
export function structuresInOrder(d: Drawing): number[][] {
  const ctx = makeCtx(d);
  const withBox = structures(d).map((ids) => ({ ids, b: boxOf(ctx, ids)! }));
  return readingOrder(withBox, (x) => x.b, ctx.L).map((x) => x.ids);
}

/** The arrows, in reading order. */
export function arrowsInOrder(d: Drawing): DArrow[] {
  const L = d.style.bondLength;
  return readingOrder(
    d.arrows.map((a) => ({ a, b: { x0: Math.min(a.x1, a.x2) * L, x1: Math.max(a.x1, a.x2) * L, y0: Math.min(a.y1, a.y2) * L, y1: Math.max(a.y1, a.y2) * L } })),
    (x) => x.b,
    L,
  ).map((x) => x.a);
}

function readingOrder<T>(list: T[], box: (t: T) => { x0: number; y0: number; x1: number; y1: number }, L: number): T[] {
  const cy = (t: T) => (box(t).y0 + box(t).y1) / 2;
  const cx = (t: T) => (box(t).x0 + box(t).x1) / 2;
  // same row when the middles are within two bond lengths of each other
  return [...list].sort((a, b) => (Math.abs(cy(a) - cy(b)) > 2 * L ? cy(a) - cy(b) : cx(a) - cx(b)));
}

/** get_scene for a drawing tab. */
export async function drawingSceneText(tabsLine: string): Promise<string> {
  const d = doc();
  const out: string[] = [];
  const name = useEditor.getState().fileName;
  out.push(`File: ${name} · a 2D drawing (journal-style structures and scheme; edit it with edit_drawing, add to it with draw_scheme add_to_shown)`);
  out.push(tabsLine);
  const st = d.style;
  out.push(`Style: font ${st.font} ${st.fontSize} pt, bond length ${st.bondLength} pt${st.preset ? ` (${st.preset})` : ''}`);
  const list = structuresInOrder(d);
  if (list.length) {
    let OCL: typeof import('openchemlib') | null = null;
    try {
      OCL = (await chemistryModules()).OCL;
    } catch {
      /* no SMILES then */
    }
    const problems = valenceProblems(d);
    out.push('', 'Structures (reading order):');
    list.forEach((ids, i) => {
      const f = formulaOf(d, ids);
      const num = d.texts.find((t) => t.number && ids.includes(t.number.of))?.text;
      const smiles = OCL ? smilesOfDrawing(OCL, d, ids) : null;
      const bad = ids.map((id) => problems.get(id)).filter(Boolean);
      out.push(`${i + 1}. ${num ? `compound ${num} · ` : ''}${f.formula}${f.placeholders.length ? ` with placeholders ${f.placeholders.join(', ')}` : ''}${smiles?.smiles.length ? ` · SMILES ${smiles.smiles.join('.')}` : ''}${bad.length ? ` · VALENCE PROBLEM: ${bad.join('; ')}` : ''}`);
    });
  } else out.push('', 'Structures: none');
  const arrows = arrowsInOrder(d);
  if (arrows.length) {
    out.push('', 'Arrows (reading order):');
    arrows.forEach((a, i) => out.push(`${i + 1}. ${a.kind}${a.above ? ` · over: ${JSON.stringify(a.above)}` : ''}${a.below ? ` · under: ${JSON.stringify(a.below)}` : ''}`));
  }
  const texts = d.texts.filter((t) => !t.number && !t.legend);
  if (texts.length) out.push('', `Texts: ${texts.map((t) => `${t.caption ? '(caption) ' : ''}${JSON.stringify(t.text)}`).join(' · ')}`);
  if (d.legend.length) out.push(`Legend: ${d.legend.map((e) => `${e.key} = ${e.meaning}`).join('; ')}`);
  const plus = d.shapes.filter((s) => s.kind === 'plus').length;
  const brackets = d.shapes.length - plus;
  if (plus || brackets) out.push(`Also: ${[plus && `${plus} plus sign${plus === 1 ? '' : 's'}`, brackets && `${brackets} bracket${brackets === 1 ? '' : 's'}`].filter(Boolean).join(', ')}`);
  return out.join('\n');
}

/** A PNG of the drawing, about `width` pixels wide, as tool content. */
export async function drawingPicture(width = 900, d = doc()): Promise<ToolContent[]> {
  if (isEmptyDrawing(d)) return [{ type: 'text', text: 'The drawing is empty.' }];
  const box = renderDrawing(d).box;
  const dpi = Math.min(600, Math.max(72, (width / Math.max(1, box.x1 - box.x0 + 8)) * 72));
  const blob = await drawingPng(d, dpi);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return [{ type: 'image', data: btoa(bin), mimeType: 'image/png' }];
}

interface Item {
  type?: string;
  smiles?: string;
  number?: string;
  arrow_kind?: string;
  above?: string;
  below?: string;
  text?: string;
  new_row?: boolean;
}

/** draw_scheme: lay the items out like a paper scheme, then tidy it. */
export async function drawSchemeTool(a: Args): Promise<ToolContent[]> {
  const { OCL } = await chemistryModules();
  const adding = a.add_to_shown === true && drawingShown();
  const preset = str(a.style);
  if (preset && !STYLE_PRESETS[preset]) throw new Error(`style must be one of ${Object.keys(STYLE_PRESETS).join(', ')}`);
  const base = adding ? doc() : emptyDrawing();
  const ed = new Ed(preset ? { ...base, style: { ...STYLE_PRESETS[preset], background: base.style.background } } : base);
  const L = ed.d.style.bondLength;
  const size = ed.d.style.fontSize;
  const measure = (s: string) => Math.max(0, ...s.split('\n').map((l) => measureText(l, size, ed.d.style.font))) / L;
  // start under whatever is already there
  const ys = [...ed.d.atoms.map((x) => x.y), ...ed.d.texts.map((t) => t.y), ...ed.d.arrows.map((x) => x.y1)];
  const x0 = 0;
  let x = x0;
  let y = ys.length ? Math.max(...ys) + 4 : 0;
  let rowH = 0;
  const notes: string[] = [];
  let firstName = '';

  const placeSmiles = (smiles: string, number?: string) => {
    let part: Drawing;
    try {
      part = drawingFromSmiles(OCL, smiles);
    } catch {
      throw new Error(`Could not read the SMILES ${smiles}`);
    }
    if (!part.atoms.length) throw new Error(`The SMILES ${smiles} has no atoms`);
    part = { ...part, style: ed.d.style };
    const b = renderDrawing(part).box;
    const w = (b.x1 - b.x0) / L;
    const h = (b.y1 - b.y0) / L;
    const ids = insertDrawing(ed, part, x - b.x0 / L, y - (b.y0 + b.y1) / 2 / L);
    if (number) addNumber(ed, ids[0], number);
    if (!firstName) firstName = formulaOf(part).formula;
    x += w + 0.6;
    rowH = Math.max(rowH, h + (number ? 1.2 : 0));
  };

  if (a.from_3d === true) {
    const mol = useEditor.getState().mol;
    if (drawingShown() || !mol.atoms.length) throw new Error('from_3d needs a 3D molecule in the shown tab');
    const smiles = await smilesOfMolecule(mol);
    if (!smiles) throw new Error('Could not work out the bonds of the 3D molecule');
    placeSmiles(smiles);
    notes.push(`the 3D molecule (${smiles})`);
  }
  const items = (Array.isArray(a.items) ? a.items : []) as Item[];
  for (const it of items) {
    if (it.new_row && x > x0) {
      y += Math.max(rowH, 2) + 3;
      x = x0;
      rowH = 0;
    }
    switch (it.type) {
      case 'structure':
        if (!it.smiles) throw new Error('A structure item needs smiles');
        placeSmiles(it.smiles, it.number);
        break;
      case 'arrow': {
        const kind = (it.arrow_kind ?? 'forward') as ArrowKind;
        if (!ARROW_KINDS.includes(kind)) throw new Error(`arrow_kind must be one of ${ARROW_KINDS.join(', ')}`);
        const len = Math.max(2.6, measure(it.above ?? '') + 0.8, measure(it.below ?? '') + 0.8);
        ed.d.arrows.push({ id: ed.id(), x1: x, y1: y, x2: x + len, y2: y, kind, ...(it.above && { above: it.above }), ...(it.below && { below: it.below }), ...((kind === 'curved' || kind === 'fishhook') && { bend: 0.35 }) });
        x += len + 0.6;
        break;
      }
      case 'plus':
        ed.d.shapes.push({ id: ed.id(), kind: 'plus', x: x + 0.3, y, w: 0.55, h: 0.55 });
        x += 1.2;
        break;
      case 'text':
        if (!it.text) throw new Error('A text item needs text');
        ed.d.texts.push({ id: ed.id(), x, y: y + 0.15, text: it.text });
        x += measure(it.text) + 0.6;
        break;
      default:
        throw new Error('Each item needs a type: structure, arrow, plus or text');
    }
  }
  const caption = str(a.caption);
  if (caption) ed.d.texts.push({ id: ed.id(), x: x0, y: y + rowH + 3, text: caption, caption: true });
  if (Array.isArray(a.legend)) {
    ed.d.legend = (a.legend as LegendEntry[]).filter((e) => e && typeof e.key === 'string').map((e) => ({ key: e.key, meaning: String(e.meaning ?? '') }));
    syncLegend(ed);
  }
  if (isEmptyDrawing(ed.d)) throw new Error('Nothing to draw: give items, or from_3d');
  const laid = adding ? ed.d : tidyLayout(ed.d);
  if (adding) useDraw.getState().commit(laid, 'Claude added to the drawing');
  else newDrawingTab(laid, `${(str(a.name) || firstName || 'scheme').replace(/[^\w.-]+/g, '-').slice(0, 40)}.c2d`);
  window.dispatchEvent(new Event('clausto:draw-fit'));
  const n = structures(laid).length;
  return [
    { type: 'text', text: `${adding ? 'Added to the drawing' : `Opened ${useEditor.getState().fileName}`}: ${n} structure${n === 1 ? '' : 's'}, ${laid.arrows.length} arrow${laid.arrows.length === 1 ? '' : 's'}${notes.length ? `, from ${notes.join(', ')}` : ''}. The user can move, restyle, animate and export it; edit_drawing does the same from here.` },
    ...(await drawingPicture(900, laid)),
  ];
}

/** edit_drawing. */
export async function editDrawingTool(a: Args): Promise<ToolContent[] | string> {
  if (!drawingShown()) throw new Error('The shown tab is not a drawing: use draw_scheme first, or switch_tab to a drawing');
  const st = useDraw.getState();
  const d = st.doc;
  const action = str(a.action);
  const picture = async (msg: string) => [{ type: 'text' as const, text: msg }, ...(await drawingPicture())];
  switch (action) {
    case 'tidy': {
      st.select([]);
      const { OCL } = await chemistryModules();
      const { cleanStructures } = await import('./ocl');
      st.commit(tidyLayout(d.atoms.length ? cleanStructures(OCL, d) : d), 'Claude tidied the page');
      window.dispatchEvent(new Event('clausto:draw-fit'));
      return picture('Tidied: structures redrawn, rows lined up, arrows fitted to their text.');
    }
    case 'set_arrow': {
      const list = arrowsInOrder(d);
      const n = typeof a.arrow === 'number' ? a.arrow : 0;
      const ar = list[n - 1];
      if (!ar) throw new Error(`There is no arrow ${n}: the drawing has ${list.length}`);
      const patch: Partial<DArrow> = {};
      if (typeof a.above === 'string') patch.above = a.above || undefined;
      if (typeof a.below === 'string') patch.below = a.below || undefined;
      if (typeof a.arrow_kind === 'string') {
        if (!ARROW_KINDS.includes(a.arrow_kind as ArrowKind)) throw new Error(`arrow_kind must be one of ${ARROW_KINDS.join(', ')}`);
        patch.kind = a.arrow_kind as ArrowKind;
      }
      const ed = new Ed(d);
      ed.d.arrows = ed.d.arrows.map((x) => (x.id === ar.id ? { ...x, ...patch } : x));
      st.commit(ed.d, `Claude changed arrow ${n}`);
      return picture(`Changed arrow ${n}.`);
    }
    case 'add_text': {
      const text = str(a.text);
      if (!text) throw new Error('add_text needs text');
      const ed = new Ed(d);
      const box = renderDrawing(d).box;
      const L = d.style.bondLength;
      ed.d.texts.push({ id: ed.id(), x: box.x0 / L, y: box.y1 / L + 1.5, text, ...(a.caption === true && { caption: true }) });
      st.commit(a.caption === true ? tidyLayout(ed.d) : ed.d, 'Claude added a text');
      return picture('Added the text under the scheme; the user can drag it anywhere.');
    }
    case 'set_style': {
      const preset = str(a.preset);
      if (preset && !STYLE_PRESETS[preset]) throw new Error(`preset must be one of ${Object.keys(STYLE_PRESETS).join(', ')}`);
      let style = preset ? { ...STYLE_PRESETS[preset], background: d.style.background } : { ...d.style };
      if (str(a.font)) style = { ...style, font: str(a.font)!, preset: undefined };
      if (typeof a.font_size === 'number') style = { ...style, fontSize: a.font_size, preset: undefined };
      if (typeof a.bond_length === 'number') style = { ...style, bondLength: a.bond_length, preset: undefined };
      st.commit({ ...d, style }, 'Claude changed the style');
      return picture('Changed the style.');
    }
    case 'set_legend': {
      const ed = new Ed(d);
      ed.d.legend = (Array.isArray(a.legend) ? (a.legend as LegendEntry[]) : []).map((e) => ({ key: String(e.key ?? ''), meaning: String(e.meaning ?? '') }));
      syncLegend(ed);
      st.commit(ed.d, 'Claude set the legend');
      return picture('Set the legend.');
    }
    case 'to_3d': {
      const list = structuresInOrder(d);
      const n = typeof a.structure === 'number' ? a.structure : 0;
      if (n && !list[n - 1]) throw new Error(`There is no structure ${n}: the drawing has ${list.length}`);
      const keep = st.selection;
      st.select(n ? list[n - 1] : []);
      await toThreeD();
      if (useEditor.getState().drawing != null) useDraw.getState().select(keep);
      const ed3 = useEditor.getState();
      return ed3.drawing == null ? `Built it in 3D in a new tab (${ed3.fileName}, ${ed3.mol.atoms.length} atoms, a force-field shape): optimize it before trusting numbers. get_scene now describes the 3D molecule.` : 'Could not build it in 3D (placeholders have no atoms: swap them for elements or groups first).';
    }
    case 'stereo_labels': {
      await showStereoLabels(a.on !== false);
      return picture(a.on !== false ? 'Showing (R)/(S) and (E)/(Z) labels; a centre without a wedge or hash has no configuration, so no label.' : 'Took the stereo labels away.');
    }
    case 'reaction_table': {
      const list = arrowsInOrder(d);
      const n = typeof a.arrow === 'number' ? a.arrow : 1;
      const ar = list[n - 1];
      if (!ar) throw new Error(`There is no arrow ${n}: the drawing has ${list.length}`);
      const t = tableFor(d, ar);
      if (typeof a.mmol === 'number' && a.mmol > 0) t.mmol = a.mmol;
      const eq = a.equiv && typeof a.equiv === 'object' ? (a.equiv as Record<string, unknown>) : {};
      for (const [name, v] of Object.entries(eq)) {
        const row = t.rows.find((r) => r.name === name || r.name.startsWith(`${name} (`));
        if (!row) throw new Error(`No row called ${name}: the rows are ${t.rows.map((r) => r.name).join(', ')}`);
        if (typeof v === 'number' && v >= 0) row.equiv = row.role === 'catalyst' && v > 1 ? v / 100 : v;
      }
      const ed = new Ed(d);
      ed.d.arrows = ed.d.arrows.map((x) => (x.id === ar.id ? { ...x, table: t } : x));
      st.commit(ed.d, `Claude filled in the reaction table of arrow ${n}`);
      return `Reaction table of arrow ${n} (tab-separated; the user sees it under the arrow's Reaction table button and can paste it into Excel):\n${tableTsv(t)}`;
    }
    case 'export': {
      const format = str(a.format);
      const stem = baseName(useEditor.getState().fileName) || 'drawing';
      if (isEmptyDrawing(d)) throw new Error('The drawing is empty');
      const bytes = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
      switch (format) {
        case 'svg':
          return saveFile(`${stem}.svg`, drawingSvg(d));
        case 'png':
          return saveFile(`${stem}.png`, await (await drawingPng(d, 300)).arrayBuffer());
        case 'cdxml':
          return saveFile(`${stem}.cdxml`, toCdxml(d));
        case 'mol': {
          const { OCL } = await chemistryModules();
          return saveFile(`${stem}.mol`, molfileOfDrawing(OCL, d).molfile);
        }
        case 'mp4':
          return saveFile(`${stem}-animated.mp4`, bytes(await schemeMp4(await buildFrames(d, 1920), DEFAULT_ANIM)));
        case 'gif':
          return saveFile(`${stem}-animated.gif`, bytes(await schemeGif(await buildFrames(d, 960), DEFAULT_ANIM)));
        case 'slides':
          return saveFile(`${stem}-steps.zip`, bytes(await schemeSlides(await buildFrames(d, 1920))));
        default:
          throw new Error('format must be one of svg, png, cdxml, mol, mp4, gif, slides');
      }
    }
    default:
      throw new Error('action must be one of tidy, set_arrow, add_text, set_style, set_legend, to_3d, export');
  }
}
