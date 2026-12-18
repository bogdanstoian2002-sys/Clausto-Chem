import { element } from '@clausto/core';
import { type DArrow, type DText, type Drawing, approxMeasure, formulaOf, plainText, structures } from './model';

/**
 * The reaction table of one step, as it goes in a lab notebook or an SI: every reactant, reagent, catalyst and solvent
 * with its molar mass, equivalents, millimoles and how much to weigh or measure, and the product's theoretical mass and
 * yield. It is filled from the drawing: the structures left of the arrow are the reactants (the first is the limiting
 * one), structures or names over and under it are reagents and solvents (molar masses from the structure, the
 * formula, or a list of the common ones), and the structures to the right are the products. What the person types
 * (scale, equivalents, densities, the mass they got) is kept on the arrow and saved with the drawing.
 */

export type RxRole = 'reactant' | 'reagent' | 'catalyst' | 'solvent' | 'product';

export interface RxRow {
  /** s:<atom id> for a drawn structure, t:<name> for a name from the arrow, u:<n> for one typed in. */
  key: string;
  name: string;
  role: RxRole;
  /** g/mol; null until known. */
  mw: number | null;
  equiv: number;
  /** g/mL, for liquids: then the volume to measure is given too. */
  density?: number;
  /** Product: what was isolated, mg. */
  got?: number;
  /** Solvent: mL. */
  volume?: number;
}

export interface RxTable {
  /** Millimoles of the limiting reactant. */
  mmol: number;
  rows: RxRow[];
}

/** Common reagents and solvents a name over an arrow stands for: molar mass, density of the neat liquid, solvent or not. */
export const COMMON: Record<string, { mw: number; density?: number; solvent?: boolean }> = {
  THF: { mw: 72.11, density: 0.889, solvent: true },
  DCM: { mw: 84.93, density: 1.326, solvent: true },
  CH2Cl2: { mw: 84.93, density: 1.326, solvent: true },
  CHCl3: { mw: 119.38, density: 1.489, solvent: true },
  MeOH: { mw: 32.04, density: 0.792, solvent: true },
  EtOH: { mw: 46.07, density: 0.789, solvent: true },
  iPrOH: { mw: 60.1, density: 0.786, solvent: true },
  tBuOH: { mw: 74.12, density: 0.775, solvent: true },
  DMF: { mw: 73.09, density: 0.944, solvent: true },
  DMSO: { mw: 78.13, density: 1.1, solvent: true },
  MeCN: { mw: 41.05, density: 0.786, solvent: true },
  Et2O: { mw: 74.12, density: 0.713, solvent: true },
  EtOAc: { mw: 88.11, density: 0.902, solvent: true },
  toluene: { mw: 92.14, density: 0.867, solvent: true },
  PhMe: { mw: 92.14, density: 0.867, solvent: true },
  benzene: { mw: 78.11, density: 0.876, solvent: true },
  hexane: { mw: 86.18, density: 0.655, solvent: true },
  hexanes: { mw: 86.18, density: 0.655, solvent: true },
  acetone: { mw: 58.08, density: 0.784, solvent: true },
  dioxane: { mw: 88.11, density: 1.033, solvent: true },
  '1,4-dioxane': { mw: 88.11, density: 1.033, solvent: true },
  DME: { mw: 90.12, density: 0.868, solvent: true },
  NMP: { mw: 99.13, density: 1.028, solvent: true },
  H2O: { mw: 18.02, density: 1.0, solvent: true },
  water: { mw: 18.02, density: 1.0, solvent: true },
  pyridine: { mw: 79.1, density: 0.982 },
  Et3N: { mw: 101.19, density: 0.726 },
  NEt3: { mw: 101.19, density: 0.726 },
  TEA: { mw: 101.19, density: 0.726 },
  DIPEA: { mw: 129.25, density: 0.742 },
  iPr2NEt: { mw: 129.25, density: 0.742 },
  AcOH: { mw: 60.05, density: 1.049 },
  TFA: { mw: 114.02, density: 1.489 },
  Ac2O: { mw: 102.09, density: 1.08 },
  DMAP: { mw: 122.17 },
  DBU: { mw: 152.24, density: 1.018 },
  LiAlH4: { mw: 37.95 },
  LAH: { mw: 37.95 },
  'DIBAL-H': { mw: 142.22, density: 0.798 },
  DIBAL: { mw: 142.22, density: 0.798 },
  'n-BuLi': { mw: 64.06 },
  nBuLi: { mw: 64.06 },
  LDA: { mw: 107.12 },
  TBSCl: { mw: 150.72 },
  TBDMSCl: { mw: 150.72 },
  TBAF: { mw: 261.46 },
  DCC: { mw: 206.33 },
  EDC: { mw: 155.24 },
  'EDC·HCl': { mw: 191.7 },
  HATU: { mw: 380.23 },
  HOBt: { mw: 135.13 },
  Boc2O: { mw: 218.25, density: 0.95 },
  mCPBA: { mw: 172.57 },
  'm-CPBA': { mw: 172.57 },
  NBS: { mw: 177.99 },
  NCS: { mw: 133.53 },
  NIS: { mw: 224.98 },
  DMP: { mw: 424.14 },
  PCC: { mw: 215.56 },
  TEMPO: { mw: 156.25 },
  TsCl: { mw: 190.65 },
  MsCl: { mw: 114.55, density: 1.48 },
  TsOH: { mw: 172.2 },
  'TsOH·H2O': { mw: 190.22 },
  SOCl2: { mw: 118.97, density: 1.638 },
  '(COCl)2': { mw: 126.93, density: 1.478 },
  PPh3: { mw: 262.29 },
  'Pd(PPh3)4': { mw: 1155.56 },
  'Pd(OAc)2': { mw: 224.51 },
  'Pd(dppf)Cl2': { mw: 731.7 },
  'PdCl2(dppf)': { mw: 731.7 },
  'Pd2(dba)3': { mw: 915.72 },
  CuI: { mw: 190.45 },
  NaH: { mw: 24.0 },
  KOtBu: { mw: 112.21 },
  'KOt-Bu': { mw: 112.21 },
  NaOMe: { mw: 54.02 },
  NaOEt: { mw: 68.05 },
  LiHMDS: { mw: 167.33 },
  NaHMDS: { mw: 183.37 },
  KHMDS: { mw: 199.48 },
  'NaBH(OAc)3': { mw: 211.94 },
  NaBH3CN: { mw: 62.84 },
  BH3: { mw: 13.83 },
  'BH3·THF': { mw: 85.94 },
  TMSCl: { mw: 108.64, density: 0.856 },
  BnBr: { mw: 171.04, density: 1.438 },
  MeI: { mw: 141.94, density: 2.28 },
  'B2pin2': { mw: 253.94 },
};

/** Molar mass of a formula such as K2CO3, Ca(OH)2 or CuSO4·5H2O; null when a symbol is not an element. */
export function formulaMass(text: string): number | null {
  const s = text.replace(/\s+/g, '');
  if (!/^[A-Z(]/.test(s)) return null;
  const parts = s.split(/[·•*]/);
  let total = 0;
  for (const part of parts) {
    const m = /^(\d*)(.*)$/.exec(part)!;
    const k = m[1] ? Number(m[1]) : 1;
    const v = groupMass(m[2]);
    if (v === null) return null;
    total += k * v;
  }
  return total > 0 ? Math.round(total * 100) / 100 : null;
}

function groupMass(s: string): number | null {
  const stack: number[] = [0];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '(' || c === '[') {
      stack.push(0);
      i++;
      continue;
    }
    if (c === ')' || c === ']') {
      if (stack.length < 2) return null;
      const inner = stack.pop()!;
      const n = /^\d+/.exec(s.slice(i + 1));
      stack[stack.length - 1] += inner * (n ? Number(n[0]) : 1);
      i += 1 + (n ? n[0].length : 0);
      continue;
    }
    const m = /^([A-Z][a-z]?)(\d*)/.exec(s.slice(i));
    if (!m) return null;
    const el = element(m[1]);
    if (!el || el.z === 0 || el.symbol !== m[1]) return null;
    stack[stack.length - 1] += el.mass * (m[2] ? Number(m[2]) : 1);
    i += m[0].length;
  }
  return stack.length === 1 ? stack[0] : null;
}

/** A name over an arrow, with what it says about the amount: "NaBH4 (1.5 equiv)", "Pd(PPh3)4 (5 mol%)", "2.0 eq. Et3N". */
export function readReagent(piece: string): { name: string; equiv?: number; molPercent?: number } | null {
  let s = piece.trim().replace(/\s+/g, ' ').replace(/^then\s+/i, '');
  if (!s) return null;
  // conditions, not things to weigh
  if (/°|℃|\b(rt|r\.t\.|reflux|overnight|o\/n|hv|hν|Δ|µW|atm|sonication)\b|\b\d+(\.\d+)?\s*(h|min|d|days?|hours?)\b|%\s*$|^\d+(\.\d+)?\s*%|^\(?\d\)?$|^yield/i.test(s) && !/mol\s*%/i.test(s)) return null;
  let equiv: number | undefined;
  let molPercent: number | undefined;
  const mol = /\(?\s*(\d+(?:\.\d+)?)\s*mol\s*%\s*\)?/i.exec(s);
  if (mol) {
    molPercent = Number(mol[1]);
    s = s.replace(mol[0], ' ');
  }
  const eq = /\(?\s*(\d+(?:\.\d+)?)\s*(?:equiv|eq|equiv\.|eq\.)\.?\s*\)?/i.exec(s);
  if (eq) {
    equiv = Number(eq[1]);
    s = s.replace(eq[0], ' ');
  }
  // "aq." / "(aq)" / "sat." / concentrations describe the reagent, they are not part of its name
  s = s.replace(/\(aq\)|\b(aq|sat|conc)\b\.?|\b\d+(\.\d+)?\s*M\b/g, ' ').replace(/\s+/g, ' ').trim();
  // a leading amount like "2 NaOH"
  const lead = /^(\d+(?:\.\d+)?)\s+(?=[A-Za-z(])/.exec(s);
  if (lead && equiv === undefined) {
    equiv = Number(lead[1]);
    s = s.slice(lead[0].length);
  }
  s = s.replace(/^[,;:\s]+|[,;:\s]+$/g, '').replace(/\(\s*\)/g, '').trim();
  if (!s || s.length > 40) return null;
  return { name: s, ...(equiv !== undefined && { equiv }), ...(molPercent !== undefined && { molPercent }) };
}

const lookup = (name: string) => COMMON[name] ?? COMMON[name.replace(/^(\w)/, (c) => c.toLowerCase())] ?? Object.entries(COMMON).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

interface Box {
  ids: number[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** What the drawing says about an arrow's step, before anything was typed. */
export function draftRows(d: Drawing, ar: DArrow): RxRow[] {
  const boxes: Box[] = structures(d).map((ids) => {
    const as = d.atoms.filter((a) => ids.includes(a.id));
    return { ids, x0: Math.min(...as.map((a) => a.x)), x1: Math.max(...as.map((a) => a.x)), y0: Math.min(...as.map((a) => a.y)), y1: Math.max(...as.map((a) => a.y)) };
  });
  const lo = Math.min(ar.x1, ar.x2);
  const hi = Math.max(ar.x1, ar.x2);
  const ay = (ar.y1 + ar.y2) / 2;
  const rtl = ar.x2 < ar.x1;
  const others = d.arrows.filter((o) => o.id !== ar.id && o.kind !== 'curved' && o.kind !== 'fishhook' && Math.abs((o.y1 + o.y2) / 2 - ay) < 2.5);
  const inRow = (b: Box) => b.y0 - 0.8 < ay && b.y1 + 0.8 > ay;
  const cx = (b: Box) => (b.x0 + b.x1) / 2;
  // the nearest arrows on each side bound the step
  const leftStop = Math.max(-Infinity, ...others.map((o) => Math.max(o.x1, o.x2)).filter((x) => x <= lo));
  const rightStop = Math.min(Infinity, ...others.map((o) => Math.min(o.x1, o.x2)).filter((x) => x >= hi));
  const left = boxes.filter((b) => inRow(b) && cx(b) < lo && cx(b) > leftStop).sort((p, q) => cx(p) - cx(q));
  const right = boxes.filter((b) => inRow(b) && cx(b) > hi && cx(b) < rightStop).sort((p, q) => cx(p) - cx(q));
  const over = boxes.filter((b) => !inRow(b) && cx(b) >= lo - 0.3 && cx(b) <= hi + 0.3 && Math.min(Math.abs(b.y1 - ay), Math.abs(b.y0 - ay)) < 4);
  const [reactants, products] = rtl ? [right, left] : [left, right];
  const name = (b: Box) => {
    const num = d.texts.find((t) => t.number && b.ids.includes(t.number.of));
    const f = formulaOf(d, b.ids).formula;
    return num ? `${plainText(num.text)} (${f})` : f;
  };
  const row = (b: Box, role: RxRole): RxRow => ({ key: `s:${Math.min(...b.ids)}`, name: name(b), role, mw: round2(formulaOf(d, b.ids).mass), equiv: 1 });
  const rows: RxRow[] = [...reactants.map((b) => row(b, 'reactant')), ...over.map((b) => row(b, 'reagent'))];
  const pieces = [ar.above, ar.below]
    .filter(Boolean)
    .flatMap((t) => plainText(t!).split(/[\n,;]/))
    .map((p) => p.replace(/^\s*\(?[ivx\d]+\)\s*/i, ''));
  for (const p of pieces) {
    const r = readReagent(p);
    if (!r) continue;
    const known = lookup(r.name);
    const mw = known?.mw ?? formulaMass(r.name);
    const key = `t:${r.name}`;
    if (rows.some((x) => x.key === key)) continue;
    // a mixture such as toluene/H2O (4:1) is a solvent too
    const mixture = r.name.replace(/\s*\(?\d+(\.\d+)?\s*:\s*\d+(\.\d+)?\)?/, '').split('/');
    const solvent = r.equiv === undefined && (known?.solvent || (mixture.length > 1 && mixture.every((m) => lookup(m.trim())?.solvent)));
    const role: RxRole = r.molPercent !== undefined ? 'catalyst' : solvent ? 'solvent' : 'reagent';
    rows.push({ key, name: r.name, role, mw: mw ?? null, equiv: r.molPercent !== undefined ? r.molPercent / 100 : (r.equiv ?? 1), ...(known?.density && { density: known.density }) });
  }
  rows.push(...products.map((b) => row(b, 'product')));
  return rows;
}

const round2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

/** The table of an arrow: what was typed before, brought up to date with the drawing (new things added, gone ones dropped). */
export function tableFor(d: Drawing, ar: DArrow): RxTable {
  const draft = draftRows(d, ar);
  const saved = ar.table;
  if (!saved) return { mmol: 1, rows: draft };
  const rows = draft.map((r) => {
    const old = saved.rows.find((o) => o.key === r.key);
    // a structure's molar mass follows the structure; everything typed is kept
    return old ? { ...old, name: r.name, ...(r.key.startsWith('s:') && { mw: r.mw }), ...(old.mw === null && { mw: r.mw }) } : r;
  });
  for (const o of saved.rows) if (o.key.startsWith('u:')) rows.splice(rows.findIndex((r) => r.role === 'product') < 0 ? rows.length : rows.findIndex((r) => r.role === 'product'), 0, o);
  return { mmol: saved.mmol, rows };
}

export interface RxLine extends RxRow {
  mmol: number | null;
  /** mg to weigh (for a product: the theoretical mass). */
  mg: number | null;
  /** µL of the neat liquid. */
  uL: number | null;
  /** Product: per cent. */
  yieldPct: number | null;
  /** Solvent: mol/L of the limiting reactant. */
  molar: number | null;
}

export function computeTable(t: RxTable): RxLine[] {
  return t.rows.map((r) => {
    if (r.role === 'solvent') return { ...r, mmol: null, mg: null, uL: r.volume ? r.volume * 1000 : null, yieldPct: null, molar: r.volume ? t.mmol / r.volume : null };
    const mmol = t.mmol * r.equiv;
    const mg = r.mw === null ? null : mmol * r.mw;
    const uL = mg !== null && r.density ? mg / r.density : null;
    const yieldPct = r.role === 'product' && r.got && mg ? (r.got / mg) * 100 : null;
    return { ...r, mmol, mg, uL, yieldPct, molar: null };
  });
}

/** Numbers as a chemist writes them: 3 significant figures, no trailing zeros past the point. */
export function fmt(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  if (v === 0) return '0';
  const p = Math.max(0, digits - 1 - Math.floor(Math.log10(Math.abs(v))));
  return v.toFixed(Math.min(p, 4));
}

export const ROLE_NAMES: Record<RxRole, string> = { reactant: 'Reactant', reagent: 'Reagent', catalyst: 'Catalyst', solvent: 'Solvent', product: 'Product' };

/** The table as rows of cells (header first), for copying to Excel, a CSV and the page. */
export function tableCells(t: RxTable): string[][] {
  const lines = computeTable(t);
  const head = ['Compound', 'Role', 'MW (g/mol)', 'Equiv', 'mmol', 'Mass (mg)', 'Volume', 'Yield'];
  const body = lines.map((l) => [
    l.name,
    ROLE_NAMES[l.role] + (l === lines.find((x) => x.role === 'reactant') ? ' (limiting)' : ''),
    fmt(l.mw, 5),
    l.role === 'solvent' ? '' : l.role === 'catalyst' ? `${fmt(l.equiv * 100)} mol%` : fmt(l.equiv),
    fmt(l.mmol),
    l.role === 'product' && l.got ? `${fmt(l.got)} (theor. ${fmt(l.mg)})` : fmt(l.mg),
    l.role === 'solvent' ? (l.uL ? `${fmt(l.uL / 1000)} mL${l.molar ? ` (${fmt(l.molar, 2)} M)` : ''}` : '') : l.uL ? `${fmt(l.uL)} µL` : '',
    l.yieldPct !== null ? `${fmt(l.yieldPct, 2)}%` : '',
  ]);
  // drop columns nobody filled
  const keep = head.map((_, c) => c < 6 || body.some((r) => r[c]));
  return [head, ...body].map((r) => r.filter((_, c) => keep[c]));
}

export const tableTsv = (t: RxTable) => tableCells(t).map((r) => r.join('\t')).join('\n');
export const tableCsv = (t: RxTable) => tableCells(t).map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');

/** The table as texts on the page, one per column, left-aligned under (x, y), the header row bold. */
export function tableTexts(t: RxTable, d: Drawing, x: number, y: number, nextId: () => number): DText[] {
  const cells = tableCells(t);
  const size = Math.round(d.style.fontSize * 0.9 * 10) / 10;
  const L = d.style.bondLength;
  const out: DText[] = [];
  let cx = x;
  for (let c = 0; c < cells[0].length; c++) {
    const col = cells.map((r, i) => (i === 0 ? `**${r[c]}**` : r[c] || ' '));
    const w = Math.max(...cells.map((r, i) => approxMeasure(r[c], size, d.style.font, i === 0))) / L;
    out.push({ id: nextId(), x: cx, y, text: col.join('\n'), size });
    cx += w + 0.6;
  }
  return out;
}
