import { chemistryModules, moleculeFromSmilesText, smilesOfMolecule, useEditor } from '@clausto/viewport';
import { formula as formulaOf3d } from '@clausto/core';
import { type AlignHow, Ed, alignGroups, atomsBox, deleteObjects, flipObjects, insertDrawing, renumber, rotateObjects, subset, syncLegend } from './ops';
import { type Drawing, isEmptyDrawing, normalizeDrawing, rad, structures } from './model';
import { looksLikeSmiles } from '@clausto/io';
import { boxOf, groupsOf, movingIds } from './hit';
import { makeCtx } from './render';
import { drawingSvg } from './render';
import { drawingPng, fromC2d, toC2d, toCdxml } from './files';
import { fromCdxml, looksLikeCdxml } from './cdxml';
import { newDrawingTab, setDecorator, useDraw } from './store';
import { stereoDescriptors, withStereoLabels } from './stereo';
import { baseName, saveFile } from '../save';
import { copyText } from '../clipboard';
import { cleanStructures, drawingFromMolfile, drawingFromSmiles, molfileOfDrawing, placeBeside, smilesOfDrawing } from './ocl';
import { routeDrawing } from './route';
import { tidyLayout } from './tidy';

/** The things the 2D workspace does, shared by its buttons, its keys, its menus and the search box. */

const st = () => useDraw.getState();
export const say = (m: string) => useEditor.getState().say(m);

/** Edit the drawing: `fn` changes a scratch copy (return false to change nothing), which becomes one undo step. */
export function edit(fn: (ed: Ed) => void | boolean, message?: string, select?: (ed: Ed) => number[]) {
  const ed = new Ed(st().doc);
  if (fn(ed) === false) return false;
  st().commit(ed.d, message, select?.(ed));
  return true;
}

/** OpenChemLib, once loaded (the 2D workspace starts loading it when it opens), for the things that can't wait. */
let OCLnow: typeof import('openchemlib') | null = null;
const chem = () =>
  chemistryModules().then((m) => {
    if (!OCLnow) setDecorator((d) => withStereoLabels(m.OCL, d));
    OCLnow = m.OCL;
    return m;
  });
export const preloadChemistry = () => void chem().catch(() => {});

// ---------------------------------------------------------------- selection

export const selected = () => st().selection;

/** The selected structures (their atoms and bonds), or undefined when the selection holds none: then it means all of them. */
function selectedStructures(d: Drawing): Set<number> | undefined {
  if (!st().selection.length) return undefined;
  const m = movingIds(d, st().selection);
  return d.atoms.some((a) => m.has(a.id)) ? m : undefined;
}
const target = () => (st().selection.length ? movingIds(st().doc, st().selection) : null);

export function deleteSelection() {
  const sel = st().selection;
  if (!sel.length) return;
  edit((ed) => deleteObjects(ed, sel), `Deleted ${sel.length} object${sel.length === 1 ? '' : 's'}`, () => []);
}

export function selectAll() {
  const d = st().doc;
  st().select([...d.atoms, ...d.bonds, ...d.texts, ...d.arrows, ...d.shapes].map((o) => o.id));
}

/** The middle of the selection (or of everything), in bond lengths. */
function centreOf(ids: Iterable<number>) {
  const ctx = makeCtx(st().doc);
  const b = boxOf(ctx, ids);
  return b ? { x: (b.x0 + b.x1) / 2 / ctx.L, y: (b.y0 + b.y1) / 2 / ctx.L } : { x: 0, y: 0 };
}

const allIds = (d: Drawing) => [...d.atoms, ...d.texts, ...d.arrows, ...d.shapes].map((o) => o.id);

export function flip(axis: 'h' | 'v') {
  const ids = target() ?? new Set(allIds(st().doc));
  if (!ids.size) return;
  edit((ed) => flipObjects(ed, ids, axis, centreOf(ids)), axis === 'h' ? 'Flipped left to right' : 'Flipped top to bottom');
}

export function rotate(degrees: number) {
  const ids = target() ?? new Set(allIds(st().doc));
  if (!ids.size) return;
  edit((ed) => rotateObjects(ed, ids, rad(degrees), centreOf(ids)), `Turned ${degrees > 0 ? 'clockwise' : 'anticlockwise'} by ${Math.abs(degrees)}°`);
}

export function align(how: AlignHow) {
  const groups = groupsOf(makeCtx(st().doc), st().selection);
  if (groups.length < 2) return say('Select two or more things to line up (structures, arrows, text)');
  edit((ed) => alignGroups(ed, groups, how), 'Lined up');
}

export function duplicate() {
  const ids = target();
  if (!ids) return say('Select something to duplicate');
  const part = subset(st().doc, ids);
  let made: number[] = [];
  edit((ed) => void (made = insertDrawing(ed, part, 1, 1)), 'Duplicated', () => made);
}

export function renumberAll() {
  edit((ed) => {
    if (!ed.d.texts.some((t) => t.number)) return false;
    renumber(ed);
  }, 'Numbered the compounds in reading order');
}

export function setLegend(legend: Drawing['legend']) {
  edit((ed) => {
    ed.d.legend = legend;
    syncLegend(ed);
  });
}

// ---------------------------------------------------------------- clipboard

/** What was last copied in a drawing, so a paste in another drawing tab keeps everything. */
let clip: Drawing | null = null;
const MIME = 'application/x-clausto-drawing';

/** Copy the selection: to Clausto as a drawing, to other programs as SMILES (or text) and SVG. */
export function copySelection(e?: ClipboardEvent, cut = false) {
  const ids = target();
  if (!ids) return false;
  const part = subset(st().doc, ids);
  clip = part;
  let text = part.texts.map((t) => t.text).join('\n');
  // a copy event has to be filled in at once: the SMILES comes only if the chemistry engine is already loaded
  if (part.atoms.length && OCLnow) {
    const r = smilesOfDrawing(OCLnow, part);
    if (r.smiles.length) text = r.smiles.join('.');
  }
  if (e?.clipboardData) {
    e.clipboardData.setData(MIME, JSON.stringify(part));
    e.clipboardData.setData('text/plain', text || ' ');
    e.clipboardData.setData('image/svg+xml', drawingSvg(part));
    e.preventDefault();
  } else void copyText(text);
  if (cut) edit((ed) => deleteObjects(ed, ids), undefined, () => []);
  say(`${cut ? 'Cut' : 'Copied'}: Ctrl+V pastes it into any drawing${text ? ' (other programs get the SMILES)' : ''}`);
  return true;
}

/** Paste: a Clausto drawing, else a SMILES or a .mol (drawn), else plain text (a text box). */
export async function pasteInto(text: string | null, json: string | null, at?: { x: number; y: number }) {
  let part: Drawing | null = null;
  if (json) {
    try {
      part = normalizeDrawing(JSON.parse(json));
    } catch {
      part = null;
    }
  }
  if (!part && clip && !text?.trim()) part = clip;
  if (part) {
    const box = atomsBox(part) ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
    const dx = at ? at.x - (box.x0 + box.x1) / 2 : 1;
    const dy = at ? at.y - (box.y0 + box.y1) / 2 : 1;
    let made: number[] = [];
    const p = part;
    edit((ed) => void (made = insertDrawing(ed, p, dx, dy)), 'Pasted', () => made);
    return;
  }
  const t = (text ?? '').trim();
  if (!t) return;
  if (/M {2}END/.test(t) || /V2000|V3000/.test(t)) return addMolfile(t, at);
  if (looksLikeSmiles(t)) return addSmiles(t, at);
  edit((ed) => void ed.d.texts.push({ id: ed.id(), x: at?.x ?? 0, y: at?.y ?? 0, text: t }), 'Pasted the text as a text box');
}

// ---------------------------------------------------------------- structures from elsewhere

/** Draw a SMILES into the drawing (where given, else to the right of what is there). */
export async function addSmiles(smiles: string, at?: { x: number; y: number }) {
  try {
    const { OCL } = await chem();
    const part = drawingFromSmiles(OCL, smiles);
    if (!part.atoms.length) throw new Error('no atoms in it');
    const { drawing, ids } = placeBeside(st().doc, part, at);
    st().commit(drawing, `Drew ${smiles}`, ids);
    return true;
  } catch (e) {
    say(`Could not read "${smiles}" as a SMILES: ${(e as Error).message}`);
    return false;
  }
}

export async function addMolfile(text: string, at?: { x: number; y: number }) {
  try {
    const { OCL } = await chem();
    const { drawing, ids } = placeBeside(st().doc, drawingFromMolfile(OCL, text), at);
    st().commit(drawing, 'Drew the .mol structure', ids);
  } catch (e) {
    say(`Could not read the .mol: ${(e as Error).message}`);
  }
}

/** Tidy the selected structures (or all of them): even bonds and angles, the same molecule, the same stereo. */
/** Redraw the structures only (even bonds and angles, same molecule and stereo), leaving the page as it is. */
export async function cleanUp() {
  const d = st().doc;
  if (!d.atoms.length) return;
  const { OCL } = await chem();
  const sel = selectedStructures(d);
  st().commit(cleanStructures(OCL, d, sel), sel ? 'Cleaned the selected structures' : 'Cleaned every structure');
}

/**
 * The broom: redraw the structures, then lay the page out like a journal scheme (rows on a straight line, even
 * gaps, arrows long enough for their text, caption and legend underneath). The selection only, if there is one.
 */
export async function tidyPage() {
  const d = st().doc;
  if (isEmptyDrawing(d)) return say('Nothing to tidy yet');
  // the selection when it holds several things to arrange; else (nothing, or one text just typed) the whole page
  const picked = st().selection.length ? movingIds(d, st().selection) : null;
  const sel = picked && groupsOf(makeCtx(d), [...picked]).length > 1 ? picked : undefined;
  let next = d;
  if (d.atoms.length) {
    const { OCL } = await chem();
    next = cleanStructures(OCL, next, sel);
  }
  next = tidyLayout(next, undefined, sel);
  st().commit(next, sel ? 'Tidied the selection: structures redrawn, lined up and evenly spaced' : 'Tidied the page: structures redrawn, rows lined up, arrows fitted to their text');
  window.dispatchEvent(new Event('clausto:draw-fit'));
}

// ---------------------------------------------------------------- 2D ↔ 3D

/** Build the selected structures (or all) in 3D, in a new tab. */
export async function toThreeD() {
  const d = st().doc;
  const sel = selectedStructures(d);
  if (!d.atoms.length) return say('Draw a structure first');
  say('Building it in 3D…');
  try {
    const { OCL } = await chem();
    const r = smilesOfDrawing(OCL, d, sel);
    if (!r.smiles.length) return say(`${r.problems.join(', ')} ${r.problems.length === 1 ? 'is a placeholder' : 'are placeholders'}: change ${r.problems.length === 1 ? 'it' : 'them'} to an element or an abbreviation (OMe, Ph…) to build it in 3D`);
    const smiles = r.smiles.join('.');
    const { mol } = await moleculeFromSmilesText(smiles);
    const name = formulaOf3d(mol, mol.atoms.map((_, i) => i));
    useEditor.getState().load(mol, `${name}.gjf`, { replace: false });
    const skipped = r.problems.length ? ` Left out the structures with ${r.problems.join(', ')} (placeholders).` : '';
    say(`Built ${name} in 3D in a new tab: a force-field shape from the drawing, wedges kept. Optimize it before trusting any number.${skipped}`);
  } catch (e) {
    say(`Could not build it in 3D: ${(e as Error).message}`);
  }
}

/** Draw the molecule of the shown 3D tab as a 2D structure, in a new drawing tab. */
export async function drawFromThreeD() {
  const ed = useEditor.getState();
  if (!ed.mol.atoms.length) return say('There is no molecule in this tab to draw');
  if (ed.mol.atoms.length > 400) return say('This is too big to draw as a 2D structure (over 400 atoms): select a ligand or a part first');
  say('Drawing it in 2D…');
  try {
    const smiles = await smilesOfMolecule(ed.mol);
    if (!smiles) return say('Could not work out the bonds of this molecule to draw it');
    const { OCL } = await chem();
    const doc = drawingFromSmiles(OCL, smiles);
    newDrawingTab(doc, `${baseName(ed.fileName)}.c2d`);
    say(`Drew ${baseName(ed.fileName)} in 2D from its bonds (${smiles}). Bond orders come from the 3D structure: check them.`);
  } catch (e) {
    say(`Could not draw it in 2D: ${(e as Error).message}`);
  }
}

/** Open a Claude synthesis route as an editable drawing. */
export async function routeToDrawing(checked: import('@clausto/chem').CheckedRoute, unprecedented?: (i: number) => boolean) {
  const { OCL } = await chem();
  const doc = routeDrawing(OCL, checked, unprecedented);
  newDrawingTab(doc, `${(checked.compounds[checked.target]?.name || 'route').replace(/[^\w-]+/g, '-').slice(0, 40)}-scheme.c2d`);
  say('The route is now a drawing: move, restyle and add to it, then export it as SVG, PNG or ChemDraw.');
}

// ---------------------------------------------------------------- files

const stem = () => baseName(useEditor.getState().fileName) || 'drawing';

export async function saveDrawing() {
  const d = st().doc;
  const note = await saveFile(`${stem()}.c2d`, toC2d(d));
  if (note.startsWith('Saved')) st().markSaved();
  say(note);
}

export async function exportSvg() {
  if (isEmptyDrawing(st().doc)) return say('Nothing to export yet');
  say(await saveFile(`${stem()}.svg`, drawingSvg(st().doc)));
}

export async function exportPng(dpi = 300, transparent = false) {
  if (isEmptyDrawing(st().doc)) return say('Nothing to export yet');
  try {
    const blob = await drawingPng(st().doc, dpi, transparent);
    say(await saveFile(`${stem()}.png`, await blob.arrayBuffer()));
  } catch (e) {
    say(`Could not make the PNG: ${(e as Error).message}`);
  }
}

export async function exportCdxml() {
  if (isEmptyDrawing(st().doc)) return say('Nothing to export yet');
  const note = await saveFile(`${stem()}.cdxml`, toCdxml(st().doc));
  say(st().doc.arrows.some((a) => a.kind === 'curved' || a.kind === 'fishhook') ? `${note}. Curved arrows go to ChemDraw as straight ones.` : note);
}

export async function exportMol() {
  const d = st().doc;
  if (!d.atoms.length) return say('Draw a structure first');
  const { OCL } = await chem();
  const sel = selectedStructures(d);
  const r = molfileOfDrawing(OCL, d, sel);
  say(await saveFile(`${stem()}.mol`, r.molfile));
}

export async function copySmiles() {
  const d = st().doc;
  const { OCL } = await chem();
  const sel = selectedStructures(d);
  const r = smilesOfDrawing(OCL, d, sel);
  if (!r.smiles.length) return say(r.problems.length ? `${r.problems.join(', ')}: placeholders have no SMILES` : 'Draw a structure first');
  const ok = await copyText(r.smiles.join('.'));
  say(ok ? `Copied the SMILES: ${r.smiles.join('.')}` : 'Could not copy here');
}

/** Copy the drawing (or the selection) as a picture, to paste into Word, PowerPoint or a chat. */
export async function copyPicture() {
  const d = st().selection.length ? subset(st().doc, movingIds(st().doc, st().selection)) : st().doc;
  if (isEmptyDrawing(d)) return say('Nothing to copy yet');
  try {
    const png = await drawingPng(d, 300);
    const svg = new Blob([drawingSvg(d)], { type: 'image/svg+xml' });
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, 'image/svg+xml': svg })]);
    } catch {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    }
    say('Copied the picture (300 dpi): paste it into Word, PowerPoint or a message');
  } catch (e) {
    say(`This browser would not copy a picture (${(e as Error).message}). Use Export › PNG instead.`);
  }
}

/** Read a .c2d (or a .mol) into the shown drawing, or into a new drawing tab when this one has work in it. */
export async function openDrawingFile(name: string, text: string) {
  if (/\.c2d$/i.test(name) || text.includes('"clausto-drawing"')) {
    const doc = fromC2d(text);
    const shownEmpty = useEditor.getState().drawing != null && isEmptyDrawing(st().doc) && !st().past.length;
    if (shownEmpty) {
      st().load({ doc, saved: doc });
      useEditor.setState({ fileName: name });
    } else newDrawingTab(doc, name);
    say(`Opened ${name}`);
    return;
  }
  if (/\.cdxml$/i.test(name) || looksLikeCdxml(text)) {
    const { drawing, skipped } = fromCdxml(text);
    const shownEmpty = useEditor.getState().drawing != null && isEmptyDrawing(st().doc) && !st().past.length;
    const c2d = name.replace(/\.cdxml$/i, '.c2d');
    if (shownEmpty) {
      st().load({ doc: drawing, saved: drawing });
      useEditor.setState({ fileName: c2d });
    } else newDrawingTab(drawing, c2d);
    window.dispatchEvent(new CustomEvent('clausto:draw-fit'));
    say(`Opened ${name} from ChemDraw: ${structureCount(drawing)} structure${structureCount(drawing) === 1 ? '' : 's'}, ${drawing.arrows.length} arrow${drawing.arrows.length === 1 ? '' : 's'}${skipped.length ? `. Left out: ${skipped.join(', ')}` : ''}`);
    return;
  }
  if (/\.cdx$/i.test(name)) return say(`${name} is ChemDraw's binary format. In ChemDraw use File › Save As › CDXML, then open the .cdxml here.`);
  if (/\.(mol|sdf)$/i.test(name)) return addMolfile(text);
  say(`${name} is not a drawing: open .c2d, .cdxml, .mol or .sdf here`);
}

/** Write (R)/(S) and (E)/(Z) beside the stereocentres and stereo double bonds, and keep them up to date (or take them away). */
export async function showStereoLabels(on: boolean) {
  const { OCL } = await chem();
  edit((ed) => void (ed.d.style = { ...ed.d.style, stereoLabels: on || undefined }));
  if (!on) return say('Took the stereo labels away');
  const n = stereoDescriptors(OCL, st().doc).length;
  say(n ? `Wrote ${n} stereo label${n === 1 ? '' : 's'}; they follow every change. A centre gets one once a wedge or hash gives it a configuration.` : 'No stereocentre has a configuration yet: draw a wedge or a hash at it (double bonds get E/Z by themselves)');
}

export const structureCount = (d: Drawing) => structures(d).length;
