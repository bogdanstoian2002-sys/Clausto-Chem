import type * as OCLNamespace from 'openchemlib';
import type { OCLModule } from './ocl';

/**
 * A synthesis route, drawn the way a paper draws one.
 *
 * Claude proposes the route (that is the chemistry); this is everything around it that has to be exact: reading
 * every SMILES, giving each compound one number however often it turns up, checking that each step keeps its atoms
 * (a step that loses a water nobody wrote down cannot be calculated), and laying the whole thing out as a scheme
 * with structures, bold numbers, reagents over the arrows and conditions under them.
 *
 * The same route can be drawn two ways: forwards, as the synthesis (A + B → C, reagents on the arrow), or
 * backwards, as the retrosynthetic analysis (target ⇒ precursors, the open double arrow of a disconnection).
 */

export interface RetroSpecies {
  smiles: string;
  name?: string;
  /** How many of it the balanced step takes or gives (default 1). */
  count?: number;
  /** Draw it in the scheme. Reactants and the main product are drawn unless told otherwise; by-products are not. */
  draw?: boolean;
}

export interface RetroStep {
  reactants: RetroSpecies[];
  /** The first is the main product; any others are by-products (water, HCl …) that keep the step balanced. */
  products: RetroSpecies[];
  /** Over the arrow: reagents, catalysts, solvent. */
  reagents?: string;
  /** Under the arrow: temperature, time. */
  conditions?: string;
  /** Under the conditions, e.g. "85%". */
  yield?: string;
  /** The reaction, e.g. "Suzuki coupling"; the label of the disconnection in the retrosynthetic view. */
  name?: string;
  /** The same step as an atom-mapped reaction SMILES, for the transition-state guess. */
  mapped?: string;
  /**
   * What the literature says about the step, when it was searched: found with a reference (a paper on this or a
   * close substrate), or not found, in which case the step is Claude's best proposal and the scheme marks it (†).
   */
  literature?: StepLiterature;
}

export interface StepLiterature {
  found: boolean;
  /** e.g. "J. Org. Chem. 2005, 70, 1234; doi:10.1021/jo050000x". */
  reference?: string;
  /** e.g. "shown on 2,6-dimethylaniline, 92%" or why nothing close was found. */
  note?: string;
}

export interface RetroRoute {
  target: RetroSpecies;
  /** In the order they are run: the last step makes the target. */
  steps: RetroStep[];
  title?: string;
  /** Whether each step was searched for in the literature ('checked') or the route is a quick estimate. */
  literature?: 'checked' | 'not checked';
}

export type CompoundRole = 'starting material' | 'intermediate' | 'target' | 'by-product' | 'reagent';

export interface Compound {
  /** Index in `compounds`. */
  id: number;
  /** OpenChemLib's canonical code: the same compound written two ways is still one compound. */
  key: string;
  smiles: string;
  name: string;
  /** The bold number in the scheme (drawn compounds only). */
  number: number | null;
  formula: string;
  charge: number;
  multiplicity: number;
  role: CompoundRole;
  /** Atoms with their hydrogens, by element. */
  atoms: Record<string, number>;
}

export interface StepPart {
  compound: number;
  count: number;
  draw: boolean;
}

export interface CheckedStep {
  index: number;
  step: RetroStep;
  reactants: StepPart[];
  products: StepPart[];
  /** The main product (compound id). */
  main: number;
  /** Why the step does not balance, in plain words; null when it does. */
  imbalance: string | null;
}

export interface CheckedRoute {
  route: RetroRoute;
  compounds: Compound[];
  steps: CheckedStep[];
  target: number;
  /** Things to fix or know: an unbalanced step, a target no step makes. */
  warnings: string[];
}

/** Small molecules a step often leaves out, by Hill formula, so a missing one can be named. */
const SMALL: Record<string, string> = {
  H2O: 'water',
  ClH: 'HCl',
  BrH: 'HBr',
  HI: 'HI',
  FH: 'HF',
  H2: 'H₂',
  N2: 'N₂',
  CO2: 'CO₂',
  CO: 'CO',
  H3N: 'ammonia',
  CH4O: 'methanol',
  C2H6O: 'ethanol',
  C2H4O2: 'acetic acid',
  O2S: 'SO₂',
  O2: 'O₂',
  ClNa: 'NaCl',
  ClK: 'KCl',
  BrNa: 'NaBr',
  BrK: 'KBr',
  ClLi: 'LiCl',
  C4H10O: 'tert-butanol',
};

/** Hill order: C, then H, then the rest alphabetically (no carbon: all alphabetical). */
export function hill(atoms: Record<string, number>): string {
  const els = Object.keys(atoms).filter((e) => atoms[e] > 0);
  const order = els.includes('C') ? ['C', ...(els.includes('H') ? ['H'] : []), ...els.filter((e) => e !== 'C' && e !== 'H').sort()] : els.sort();
  return order.map((e) => `${e}${atoms[e] === 1 ? '' : atoms[e]}`).join('');
}

const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉';
const pretty = (formula: string) => formula.replace(/\d/g, (d) => SUBSCRIPT[Number(d)]);

interface Read {
  mol: OCLNamespace.Molecule;
  key: string;
  atoms: Record<string, number>;
  charge: number;
  electrons: number;
}

function readSmiles(OCL: OCLModule, smiles: string): Read {
  const mol = OCL.Molecule.fromSmiles(smiles.trim());
  if (!mol.getAllAtoms()) throw new Error('no atoms');
  const full = mol.getCompactCopy();
  full.addImplicitHydrogens();
  const atoms: Record<string, number> = {};
  let charge = 0;
  let protons = 0;
  for (let i = 0; i < full.getAllAtoms(); i++) {
    const el = full.getAtomLabel(i);
    atoms[el] = (atoms[el] ?? 0) + 1;
    charge += full.getAtomCharge(i);
    protons += full.getAtomicNo(i);
  }
  // the canonical code without atom-map numbers, which a mapped SMILES may carry
  const plain = mol.getCompactCopy();
  for (let i = 0; i < plain.getAllAtoms(); i++) plain.setAtomMapNo(i, 0, false);
  return { mol, key: plain.getIDCode(), atoms, charge, electrons: protons - charge };
}

/** Singlet for an even number of electrons, doublet for an odd one; O₂ is the one common triplet. */
function multiplicityOf(r: Read): number {
  if (hill(r.atoms) === 'O2' && r.charge === 0) return 3;
  return r.electrons % 2 ? 2 : 1;
}

/**
 * Read and number the route. Throws, listing every SMILES that could not be read, so they can all be fixed at once;
 * everything else that is wrong (a step that does not balance, a target nothing makes) comes back as a warning.
 */
export function checkRoute(OCL: OCLModule, route: RetroRoute): CheckedRoute {
  if (!route?.target?.smiles) throw new Error('The route needs a target: its SMILES (and a name).');
  if (!Array.isArray(route.steps) || !route.steps.length) throw new Error('The route needs at least one step.');

  const compounds: Compound[] = [];
  const byKey = new Map<string, number>();
  const bad: string[] = [];
  const reads = new Map<string, Read>();

  const add = (s: RetroSpecies, where: string): number => {
    const smiles = String(s?.smiles ?? '').trim();
    let r = reads.get(smiles);
    if (!r) {
      try {
        r = readSmiles(OCL, smiles);
        reads.set(smiles, r);
      } catch (e) {
        bad.push(`${where}: "${smiles}" (${String((e as Error).message ?? e).replace(/^(Class\$\S+|\w+Exception):\s*/, '')})`);
        return -1;
      }
    }
    const known = byKey.get(r.key);
    if (known !== undefined) {
      const c = compounds[known];
      if (s.name && c.name === c.formula) c.name = s.name.trim();
      return known;
    }
    const formula = hill(r.atoms);
    const id = compounds.length;
    compounds.push({ id, key: r.key, smiles, name: s.name?.trim() || SMALL[formula] || pretty(formula), number: null, formula, charge: r.charge, multiplicity: multiplicityOf(r), role: 'reagent', atoms: r.atoms });
    byKey.set(r.key, id);
    return id;
  };

  const target = add(route.target, 'target');
  const steps: CheckedStep[] = route.steps.map((step, k) => {
    const where = (side: string, i: number) => `step ${k + 1}, ${side} ${i + 1}`;
    if (!step?.reactants?.length) bad.push(`step ${k + 1}: no reactants`);
    if (!step?.products?.length) bad.push(`step ${k + 1}: no product`);
    const reactants = (step?.reactants ?? []).map((s, i) => ({ compound: add(s, where('reactant', i)), count: count(s.count), draw: s.draw !== false }));
    const products = (step?.products ?? []).map((s, i) => ({ compound: add(s, where('product', i)), count: count(s.count), draw: s.draw ?? i === 0 }));
    return { index: k, step, reactants, products, main: products[0]?.compound ?? -1, imbalance: null };
  });
  if (bad.length) throw new Error(`These could not be read as SMILES, so nothing was drawn:\n- ${bad.join('\n- ')}`);

  const warnings: string[] = [];
  for (const s of steps) {
    s.imbalance = imbalance(s, compounds);
    if (s.imbalance) warnings.push(`Step ${s.index + 1} does not balance: ${s.imbalance}`);
    if (s.reactants.some((r) => r.compound === s.main)) warnings.push(`Step ${s.index + 1} has its product among its reactants.`);
  }

  // roles
  const made = new Set(steps.flatMap((s) => [s.main]));
  const byproduct = new Set(steps.flatMap((s) => s.products.slice(1).map((p) => p.compound)));
  const drawnAsReactant = new Set(steps.flatMap((s) => s.reactants.filter((r) => r.draw).map((r) => r.compound)));
  for (const c of compounds) {
    c.role = c.id === target ? 'target' : made.has(c.id) ? 'intermediate' : drawnAsReactant.has(c.id) ? 'starting material' : byproduct.has(c.id) ? 'by-product' : 'reagent';
  }

  // numbers, in the order the synthesis meets the compounds
  let n = 0;
  const number = (id: number) => {
    if (compounds[id].number === null) compounds[id].number = ++n;
  };
  for (const s of steps) {
    for (const r of s.reactants) if (r.draw) number(r.compound);
    for (const p of s.products) if (p.draw) number(p.compound);
  }
  number(target);

  const last = steps[steps.length - 1];
  if (!made.has(target)) warnings.push(`No step makes the target (${compounds[target].name}): the last step should have it as its first product.`);
  else if (last.main !== target) warnings.push(`The last step makes ${compounds[last.main].name}, not the target; steps should be listed in the order they are run.`);
  const unused = steps.filter((s) => s.main !== target && !steps.some((t) => t.reactants.some((r) => r.compound === s.main)));
  for (const s of unused) warnings.push(`Step ${s.index + 1} makes ${compounds[s.main].name}, which no later step uses.`);

  return { route, compounds, steps, target, warnings };
}

const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1);

function imbalance(s: CheckedStep, compounds: Compound[]): string | null {
  const tally = (parts: StepPart[]) => {
    const t: Record<string, number> = {};
    let q = 0;
    for (const p of parts) {
      const c = compounds[p.compound];
      for (const [el, k] of Object.entries(c.atoms)) t[el] = (t[el] ?? 0) + k * p.count;
      q += c.charge * p.count;
    }
    return { t, q };
  };
  const left = tally(s.reactants);
  const right = tally(s.products);
  const extraLeft: Record<string, number> = {};
  const extraRight: Record<string, number> = {};
  for (const el of new Set([...Object.keys(left.t), ...Object.keys(right.t)])) {
    const d = (left.t[el] ?? 0) - (right.t[el] ?? 0);
    if (d > 0) extraLeft[el] = d;
    if (d < 0) extraRight[el] = -d;
  }
  const say: string[] = [];
  const side = (extra: Record<string, number>, more: string, missing: string) => {
    if (!Object.keys(extra).length) return;
    const f = hill(extra);
    const known = SMALL[f];
    say.push(`the ${more} have ${pretty(f)} more${known ? ` (${known} left out of the ${missing}?)` : ''}`);
  };
  side(extraLeft, 'reactants', 'products');
  side(extraRight, 'products', 'reactants');
  if (left.q !== right.q) say.push(`the charges differ (${left.q} on the left, ${right.q} on the right)`);
  return say.length ? `${say.join('; ')}. A reaction energy needs every atom on both sides.` : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The scheme

export interface SchemeOptions {
  /** 'synthesis': A + B → C with reagents on the arrows. 'retro': target ⇒ precursors. */
  view?: 'synthesis' | 'retro';
  /** Heteroatoms in colour (N blue, O red) rather than all black, as most journals print them. */
  colour?: boolean;
  /** Names under the numbers. */
  names?: boolean;
  /** A caption under the scheme ("Scheme 1. Synthesis of …"). */
  caption?: boolean;
  /** Rows wrap at this width (px). */
  width?: number;
}

export interface Scheme {
  svg: string;
  width: number;
  height: number;
}

const FONT = 'Helvetica, Arial, sans-serif';
const TEXT = 12;
const NUMBER = 15;
const NAME = 10.5;
const GAP = 10;
const OVER_SCALE = 0.75;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Width of a character, as a fraction of the font size, for Helvetica-like faces. */
function charWidth(ch: string): number {
  if (/[il.,:;'|!]/.test(ch)) return 0.28;
  if (/[fjrt()[\]\-/ ]/.test(ch)) return 0.34;
  if (/[mwMW]/.test(ch)) return 0.85;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[0-9]/.test(ch)) return 0.56;
  return 0.54;
}

interface Run {
  text: string;
  sub: boolean;
}

/**
 * Chemical formulas in reagent text get their subscripts: NaBH4 → NaBH₄, Pd(PPh3)4 → Pd(PPh₃)₄, but 80 °C,
 * 2 equiv and 4:1 stay as they are. A digit is a subscript when it follows a letter or a bracket inside a word
 * that has a capital letter in it.
 */
export function formulaRuns(text: string): Run[] {
  const runs: Run[] = [];
  const push = (t: string, sub: boolean) => {
    if (!t) return;
    const last = runs[runs.length - 1];
    if (last && last.sub === sub) last.text += t;
    else runs.push({ text: t, sub });
  };
  for (const part of text.split(/([\s,;/]+)/)) {
    // SN2, E1 and SNAr are mechanisms, not formulas
    if (!/[A-Z]/.test(part) || /^\d/.test(part.replace(/^[([]+/, '')) || /^(S[NE]|E)\d/i.test(part)) {
      push(part, false);
      continue;
    }
    let i = 0;
    while (i < part.length) {
      const m = /^\d+/.exec(part.slice(i));
      if (m && i > 0 && /[A-Za-z)\]]/.test(part[i - 1])) {
        push(m[0], true);
        i += m[0].length;
      } else {
        push(part[i], false);
        i++;
      }
    }
  }
  return runs;
}

const runsWidth = (runs: Run[], size: number) => runs.reduce((w, r) => w + [...r.text].reduce((a, ch) => a + charWidth(ch), 0) * size * (r.sub ? 0.72 : 1), 0);
export const textWidth = (text: string, size: number) => runsWidth(formulaRuns(text), size);

/** Break text into lines no wider than `max`, at spaces (and after commas and semicolons). */
export function wrap(text: string, size: number, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\n/)) {
    const words = para.split(/ +/).filter(Boolean);
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (line && textWidth(next, size) > max) {
        out.push(line);
        line = w;
      } else line = next;
    }
    if (line) out.push(line);
  }
  return out;
}

/** One line of text with formula subscripts, as SVG. */
function textLine(text: string, x: number, y: number, size: number, anchor: 'start' | 'middle' = 'middle', extra = ''): string {
  const runs = formulaRuns(text);
  const drop = size * 0.28;
  let body = '';
  let down = false;
  for (const r of runs) {
    if (r.sub && !down) {
      body += `<tspan dy="${drop.toFixed(1)}" font-size="${(size * 0.72).toFixed(1)}">${esc(r.text)}</tspan>`;
      down = true;
    } else if (!r.sub && down) {
      body += `<tspan dy="${(-drop).toFixed(1)}">${esc(r.text)}</tspan>`;
      down = false;
    } else body += r.sub ? `<tspan font-size="${(size * 0.72).toFixed(1)}">${esc(r.text)}</tspan>` : esc(r.text);
  }
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" text-anchor="${anchor}" font-family="${FONT}"${extra}>${body}</text>`;
}

interface Drawing {
  inner: string;
  box: [number, number, number, number];
}

/** The 2D structure, as OpenChemLib draws it: every structure at the same bond length, cropped to fit. */
function drawStructure(OCL: OCLModule, smiles: string, id: string, colour: boolean): Drawing {
  const mol = OCL.Molecule.fromSmiles(smiles);
  for (let i = 0; i < mol.getAllAtoms(); i++) mol.setAtomMapNo(i, 0, false);
  let svg = mol.toSVG(1600, 1600, id, { autoCrop: true, autoCropMargin: 3, suppressChiralText: true, suppressESR: true, suppressCIPParity: true, noStereoProblem: true } as Parameters<OCLNamespace.Molecule['toSVG']>[3]);
  svg = svg.replace(/rgb\((\d+),(\d+),(\d+)\)/g, (m, r, g, b) => {
    if (r === g && g === b) return m;
    if (!colour) return 'rgb(0,0,0)';
    // OpenChemLib's colours are made for a screen (Cl is pure green): darken the light ones so they print
    const [R, G, B] = [Number(r), Number(g), Number(b)];
    const light = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
    const k = light > 0.5 ? 0.5 / light : 1;
    return `rgb(${Math.round(R * k)},${Math.round(G * k)},${Math.round(B * k)})`;
  });
  const vb = /viewBox="([^"]+)"/.exec(svg)?.[1].split(/\s+/).map(Number) ?? [0, 0, 40, 30];
  const start = svg.indexOf('>') + 1;
  const end = svg.lastIndexOf('</svg>');
  return { inner: svg.slice(start, end), box: [vb[0], vb[1], vb[2], vb[3]] };
}

interface Token {
  w: number;
  up: number;
  down: number;
  draw: (x: number, mid: number) => string;
  kind: 'mol' | 'ref' | 'plus' | 'arrow';
  compound?: number;
}

/** Draw the route as a scheme (SVG), forwards as the synthesis or backwards as the retrosynthetic analysis. */
export function schemeSvg(OCL: OCLModule, checked: CheckedRoute, opts: SchemeOptions = {}): Scheme {
  const view = opts.view ?? 'synthesis';
  const colour = opts.colour ?? false;
  const showNames = opts.names ?? true;
  const maxWidth = Math.max(300, opts.width ?? 900);
  const { compounds, steps } = checked;
  const drawn = new Set<number>();
  let uid = 0;
  const cache = new Map<number, Drawing>();
  const prefix = `s${Math.random().toString(36).slice(2, 7)}`;

  const structure = (id: number, scale: number, label: boolean): Token => {
    const c = compounds[id];
    const sid = `${prefix}m${uid++}`;
    let d = cache.get(id);
    if (!d) {
      d = drawStructure(OCL, c.smiles, 'ID', colour);
      cache.set(id, d);
    }
    const inner = d.inner.replace(/#ID\b/g, `#${sid}`);
    const [bx, by, bw, bh] = d.box;
    const w = bw * scale;
    const h = bh * scale;
    const nameLines = label && showNames ? wrap(c.name, NAME, Math.max(110, w)).slice(0, 3) : [];
    const numberH = label && c.number !== null ? NUMBER + 4 : 0;
    const labelW = Math.max(c.number !== null ? textWidth(String(c.number), NUMBER) : 0, ...nameLines.map((l) => textWidth(l, NAME)));
    const tw = Math.max(w, labelW);
    return {
      kind: 'mol',
      compound: id,
      w: tw,
      up: h / 2,
      down: h / 2 + numberH + nameLines.length * (NAME + 2) + (nameLines.length ? 2 : 0),
      draw: (x, mid) => {
        const cx = x + tw / 2;
        let s = `<svg id="${sid}" x="${(cx - w / 2).toFixed(1)}" y="${(mid - h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" viewBox="${bx} ${by} ${bw} ${bh}" overflow="visible">${inner}</svg>`;
        let y = mid + h / 2;
        if (label && c.number !== null) {
          y += NUMBER + 2;
          s += `<text x="${cx.toFixed(1)}" y="${y.toFixed(1)}" font-size="${NUMBER}" font-weight="bold" text-anchor="middle" font-family="${FONT}">${c.number}</text>`;
        }
        for (const l of nameLines) {
          y += NAME + 2;
          s += textLine(l, cx, y, NAME, 'middle', ' fill="#555"');
        }
        return s;
      },
    };
  };

  /** A compound already drawn: its bold number only. */
  const ref = (id: number): Token => {
    const c = compounds[id];
    const label = c.number !== null ? String(c.number) : c.name;
    const w = textWidth(label, NUMBER);
    return { kind: 'ref', compound: id, w, up: NUMBER * 0.7, down: NUMBER * 0.35, draw: (x, mid) => `<text x="${(x + w / 2).toFixed(1)}" y="${(mid + NUMBER * 0.35).toFixed(1)}" font-size="${NUMBER}" font-weight="bold" text-anchor="middle" font-family="${FONT}">${esc(label)}</text>` };
  };

  const molOrRef = (id: number): Token => {
    if (drawn.has(id)) return ref(id);
    drawn.add(id);
    return structure(id, 1, true);
  };

  const plus = (): Token => ({ kind: 'plus', w: 16, up: 8, down: 8, draw: (x, mid) => `<text x="${(x + 8).toFixed(1)}" y="${(mid + 6).toFixed(1)}" font-size="18" text-anchor="middle" font-family="${FONT}">+</text>` });

  const arrow = (s: CheckedStep | null, retro: boolean, over: number[] = []): Token => {
    const maxText = 190;
    // a step the literature search found nothing for carries a dagger, explained under the scheme
    const dagger = s && unprecedented(checked, s) ? '†' : '';
    const above = retro ? wrap(`${s?.step.name ?? ''}${dagger}`, TEXT - 1, maxText) : wrap(`${s?.step.reagents ?? ''}${dagger}`, TEXT, maxText);
    const below = retro ? [] : [...wrap(s?.step.conditions ?? '', TEXT, maxText), ...(s?.step.yield ? [String(s.step.yield)] : [])];
    const overTokens = over.map((id) => {
      if (drawn.has(id)) return ref(id);
      drawn.add(id);
      return structure(id, OVER_SCALE, true);
    });
    const overW = overTokens.reduce((a, t) => a + t.w, 0) + Math.max(0, overTokens.length - 1) * 16;
    const overH = overTokens.length ? Math.max(...overTokens.map((t) => t.up + t.down)) + 6 : 0;
    const textW = Math.max(0, ...above.map((l) => textWidth(l, TEXT)), ...below.map((l) => textWidth(l, TEXT)));
    const w = Math.max(retro ? 56 : 64, textW + 20, overW + 12);
    const lineH = TEXT + 3;
    const up = above.length * lineH + overH + 8;
    const down = below.length * lineH + 6;
    return {
      kind: 'arrow',
      w,
      up,
      down,
      draw: (x, mid) => {
        let out = '';
        const x1 = x + w;
        if (retro) {
          out += `<path d="M${x} ${mid - 3}H${x1 - 7}M${x} ${mid + 3}H${x1 - 7}" stroke="#000" stroke-width="1.2" fill="none"/>`;
          out += `<path d="M${x1 - 11} ${mid - 8}L${x1} ${mid}L${x1 - 11} ${mid + 8}" stroke="#000" stroke-width="1.2" fill="none" stroke-linejoin="miter"/>`;
        } else {
          out += `<path d="M${x} ${mid}H${x1 - 8}" stroke="#000" stroke-width="1.3"/>`;
          out += `<path d="M${x1} ${mid}L${x1 - 10} ${mid - 4.5}L${x1 - 8} ${mid}L${x1 - 10} ${mid + 4.5}Z" fill="#000"/>`;
        }
        const cx = x + w / 2;
        above.forEach((l, i) => {
          out += textLine(l, cx, mid - 6 - (above.length - 1 - i) * lineH, retro ? TEXT - 1 : TEXT, 'middle', retro ? ' font-style="italic"' : '');
        });
        if (overTokens.length) {
          const omid = mid - 8 - above.length * lineH - Math.max(...overTokens.map((t) => t.down)) - 2;
          let ox = cx - overW / 2;
          overTokens.forEach((t, i) => {
            if (i) {
              out += `<text x="${(ox + 8).toFixed(1)}" y="${(omid + 5).toFixed(1)}" font-size="15" text-anchor="middle" font-family="${FONT}">+</text>`;
              ox += 16;
            }
            out += t.draw(ox, omid);
            ox += t.w;
          });
        }
        below.forEach((l, i) => {
          out += textLine(l, cx, mid + TEXT + 4 + i * lineH, TEXT);
        });
        return out;
      },
    };
  };

  // ---- the tokens, row by row
  const rows: Token[][] = [];
  let row: Token[] = [];
  const newRow = () => {
    if (row.length) rows.push(row);
    row = [];
  };

  if (view === 'synthesis') {
    let last: number | null = null;
    for (const s of steps) {
      const drawnIn = s.reactants.filter((r) => r.draw).map((r) => r.compound);
      const goesOn = last !== null && drawnIn.includes(last) && row.length > 0;
      if (goesOn) {
        row.push(arrow(s, false, drawnIn.filter((c) => c !== last)));
      } else {
        newRow();
        drawnIn.forEach((c, i) => {
          if (i) row.push(plus());
          row.push(molOrRef(c));
        });
        if (!drawnIn.length) row.push(ref(s.reactants[0]?.compound ?? s.main));
        row.push(arrow(s, false));
      }
      row.push(molOrRef(s.main));
      last = s.main;
    }
  } else {
    let lastPre: number[] | null = null;
    for (const s of [...steps].reverse()) {
      const pre = s.reactants.filter((r) => r.draw).map((r) => r.compound);
      const goesOn = row.length > 0 && lastPre?.length === 1 && lastPre[0] === s.main;
      if (!goesOn) {
        newRow();
        row.push(molOrRef(s.main));
      }
      row.push(arrow(s, true));
      pre.forEach((c, i) => {
        if (i) row.push(plus());
        row.push(molOrRef(c));
      });
      lastPre = pre;
    }
  }
  newRow();

  // ---- wrap long rows before an arrow, carrying on from the number of the compound before it
  const wrapped: Token[][] = [];
  for (const r of rows) {
    let cur: Token[] = [];
    let w = 0;
    for (let i = 0; i < r.length; i++) {
      const t = r[i];
      // keep an arrow with what follows it up to the next arrow, and a plus with the compound after it
      let unit = t.w + GAP;
      if (t.kind === 'arrow') for (let j = i + 1; j < r.length && r[j].kind !== 'arrow'; j++) unit += r[j].w + GAP;
      if (t.kind === 'plus' && r[i + 1]) unit += r[i + 1].w + GAP;
      if ((t.kind === 'arrow' || t.kind === 'plus') && cur.length > 1 && w + unit > maxWidth) {
        const before = cur[cur.length - 1];
        wrapped.push(cur);
        // a new row goes on from the number of the compound before the arrow; after a plus it starts with the plus
        cur = t.kind === 'arrow' && before.compound !== undefined ? [ref(before.compound)] : [];
        w = cur.reduce((a, x) => a + x.w + GAP, 0);
      }
      cur.push(t);
      w += t.w + GAP;
    }
    if (cur.length) wrapped.push(cur);
  }

  // ---- place
  const PAD = 18;
  const widthOf = (r: Token[]) => r.reduce((a, t) => a + t.w, 0) + GAP * (r.length - 1);
  const contentW = Math.max(...wrapped.map(widthOf));
  let y = PAD;
  let body = '';
  for (const r of wrapped) {
    const up = Math.max(...r.map((t) => t.up));
    const down = Math.max(...r.map((t) => t.down));
    const mid = y + up;
    let x = PAD + (contentW - widthOf(r)) / 2;
    for (const t of r) {
      body += t.draw(x, mid);
      x += t.w + GAP;
    }
    y = mid + down + 22;
  }
  y -= 22;

  const width = Math.ceil(contentW + PAD * 2);
  if (opts.caption ?? true) {
    const target = compounds[checked.target];
    const what = view === 'retro' ? 'Retrosynthetic analysis of' : 'Synthesis of';
    const title = checked.route.title?.trim() || `${what} ${target.name}${target.number !== null ? ` (${target.number})` : ''}.`;
    const lines = wrap(`Scheme 1. ${title}${literatureNote(checked)}`, TEXT, width - PAD * 2);
    y += 14;
    lines.forEach((l, i) => {
      y += TEXT + 4;
      const line = i === 0 ? l.replace(/^Scheme 1\.\s*/, '') : l;
      body += i === 0 ? `<text x="${PAD}" y="${y.toFixed(1)}" font-size="${TEXT}" font-family="${FONT}"><tspan font-weight="bold">Scheme 1.</tspan> ${esc(line)}</text>` : textLine(line, PAD, y, TEXT, 'start');
    });
  }
  const height = Math.ceil(y + PAD);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;
  return { svg, width, height };
}

/** The step was searched for in the literature and nothing was found. */
export const unprecedented = (checked: CheckedRoute, s: CheckedStep) => checked.route.literature !== 'not checked' && s.step.literature?.found === false;

/** What the caption says about the literature: the dagger, or that the route is a quick estimate. */
export function literatureNote(checked: CheckedRoute): string {
  if (checked.route.literature === 'not checked') return ' Quick estimate: the literature was not checked for these steps.';
  const missing = checked.steps.filter((s) => unprecedented(checked, s));
  if (!missing.length) return '';
  return ` †No literature precedent found for step${missing.length > 1 ? 's' : ''} ${missing.map((s) => s.index + 1).join(', ')}: the best option proposed, to be checked.`;
}

/** A short account of the route for Claude and the panel: numbers, roles, formulas. */
export function describeRoute(checked: CheckedRoute): string {
  const lines: string[] = [];
  const label = (id: number) => {
    const c = checked.compounds[id];
    return `${c.number !== null ? `${c.number} ` : ''}${c.name}`;
  };
  for (const s of checked.steps) {
    const side = (parts: StepPart[]) => parts.map((p) => `${p.count > 1 ? `${p.count} ` : ''}${label(p.compound)}`).join(' + ');
    const lit = checked.route.literature === 'not checked' ? '' : s.step.literature ? (s.step.literature.found ? `  [literature: ${s.step.literature.reference || 'found'}]` : '  [no literature precedent found]') : '';
    lines.push(`Step ${s.index + 1}${s.step.name ? ` (${s.step.name})` : ''}: ${side(s.reactants)} → ${side(s.products)}${s.imbalance ? '  [does not balance]' : ''}${lit}`);
  }
  return lines.join('\n');
}
