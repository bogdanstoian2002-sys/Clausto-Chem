import { HARTREE_TO_EV, HARTREE_TO_KCAL, HARTREE_TO_KJ, bestEnergy, moleculeFromLog, thermochemistry, thermoInput, type GaussianLog, type ThermoInput, type ThermoOptions } from '@clausto/io';
import { isTsSearch } from './modeTools';

/**
 * A reaction energy profile: the energy of each state along a reaction (reactants, intermediates, transition states,
 * products) relative to the first, drawn as the usual diagram of levels joined by dashed lines. A state can add up
 * several outputs (a catalyst and a substrate computed apart), so each state has the same atoms.
 */

export type EnergyKind = 'E' | 'ZPE' | 'H' | 'G' | 'qhG';
export const KINDS: { kind: EnergyKind; label: string; symbol: string }[] = [
  { kind: 'G', label: 'Gibbs energy', symbol: 'ΔG' },
  { kind: 'qhG', label: 'Quasi-harmonic Gibbs energy', symbol: 'ΔG(qh)' },
  { kind: 'H', label: 'Enthalpy', symbol: 'ΔH' },
  { kind: 'ZPE', label: 'Energy + zero-point', symbol: 'ΔE+ZPE' },
  { kind: 'E', label: 'Electronic energy', symbol: 'ΔE' },
];

export const UNITS = { 'kcal/mol': HARTREE_TO_KCAL, 'kJ/mol': HARTREE_TO_KJ, eV: HARTREE_TO_EV } as const;
export type Unit = keyof typeof UNITS;

/** One finished output that can be part of a state. */
export interface ProfileSource {
  key: string;
  name: string;
  /** Hartree. */
  energies: Partial<Record<EnergyKind, number>>;
  /** Element counts, to check that every state has the same atoms. */
  atoms: Record<string, number>;
  /** A transition state search (opt=ts), drawn marked ‡. */
  ts: boolean;
  /** The method behind E, e.g. "RB3LYP" or "MP2". */
  method?: string;
  /** Frequency-job data for recomputing G (quasi-harmonic, other temperature or 1 M); see applyThermo. */
  thermo?: ThermoInput;
}

/** A state along the reaction: its label and the outputs whose energies add up to it. */
export interface ProfileStep {
  label: string;
  parts: string[];
}

export function atomCounts(elements: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of elements) if (!/^(X|Bq|Gh)$/i.test(e)) out[e] = (out[e] ?? 0) + 1;
  return out;
}

/** Element counts from a formula such as "C7H9N" (the folder table keeps only the formula). */
export function countsFromFormula(f: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [, el, n] of f.matchAll(/([A-Z][a-z]?)(\d*)/g)) out[el] = (out[el] ?? 0) + (n ? +n : 1);
  return out;
}

export function sourceFromLog(key: string, name: string, log: GaussianLog): ProfileSource {
  const best = bestEnergy(log);
  const t = log.thermo;
  let atoms: Record<string, number> = {};
  try {
    atoms = atomCounts(moleculeFromLog(log).atoms.map((a) => a.element));
  } catch {
    /* no geometry */
  }
  return {
    key,
    name,
    energies: { E: best?.energy, ZPE: t.electronicPlusZPE, H: t.electronicPlusEnthalpy, G: t.electronicPlusGibbs },
    atoms,
    ts: isTsSearch(log.routes[0] ?? ''),
    method: best?.method,
    thermo: thermoInput(log) ?? undefined,
  };
}

/** Sources with their quasi-harmonic G under `options` (temperature, scaling, standard state). */
export function applyThermo(sources: ProfileSource[], options: Partial<ThermoOptions>): ProfileSource[] {
  return sources.map((s) => (s.thermo ? { ...s, energies: { ...s.energies, qhG: thermochemistry(s.thermo, options).qhGibbs } } : s));
}

/** A state's label from a file name: no extension, separators as spaces. */
export const labelFrom = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');

const byKey = (sources: ProfileSource[]) => new Map(sources.map((s) => [s.key, s]));

/** The energy of a state (Hartree): its outputs added up, or undefined when one of them lacks it. */
export function stepEnergy(step: ProfileStep, sources: ProfileSource[], kind: EnergyKind): number | undefined {
  const map = byKey(sources);
  let sum = 0;
  if (!step.parts.length) return undefined;
  for (const k of step.parts) {
    const v = map.get(k)?.energies[kind];
    if (v === undefined) return undefined;
    sum += v;
  }
  return sum;
}

/** The energies every state has, best first (G, qh-G, H, E+ZPE, E). */
export function kindsAvailable(steps: ProfileStep[], sources: ProfileSource[]): EnergyKind[] {
  if (!steps.length) return [];
  return KINDS.map((k) => k.kind).filter((k) => steps.every((s) => stepEnergy(s, sources, k) !== undefined));
}

/** Each state's energy relative to the first state, in `unit`. */
export function relativeEnergies(steps: ProfileStep[], sources: ProfileSource[], kind: EnergyKind, unit: Unit): (number | undefined)[] {
  const abs = steps.map((s) => stepEnergy(s, sources, kind));
  const ref = abs[0];
  return abs.map((v) => (v === undefined || ref === undefined ? undefined : (v - ref) * UNITS[unit]));
}

const formulaOf = (c: Record<string, number>) => {
  const keys = Object.keys(c).sort((a, b) => {
    const rank = (x: string) => (x === 'C' ? 0 : x === 'H' ? 1 : 2);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return keys.map((k) => k + (c[k] > 1 ? c[k] : '')).join('');
};

export function stepFormula(step: ProfileStep, sources: ProfileSource[]): string {
  const map = byKey(sources);
  const sum: Record<string, number> = {};
  for (const k of step.parts) for (const [e, n] of Object.entries(map.get(k)?.atoms ?? {})) sum[e] = (sum[e] ?? 0) + n;
  return formulaOf(sum);
}

export const isTs = (step: ProfileStep, sources: ProfileSource[]) => {
  const map = byKey(sources);
  return step.parts.some((k) => map.get(k)?.ts);
};

/** What would make the comparison wrong: states with different atoms, or energies from different methods. */
export function profileWarnings(steps: ProfileStep[], sources: ProfileSource[]): string[] {
  const out: string[] = [];
  const formulas = steps.map((s) => stepFormula(s, sources)).filter(Boolean);
  if (new Set(formulas).size > 1) {
    out.push(`The states have different atoms (${[...new Set(formulas)].join(', ')}): add the missing molecules to a state (its + button) so every state has the same atoms.`);
  }
  const map = byKey(sources);
  const methods = new Set(steps.flatMap((s) => s.parts.map((k) => map.get(k)?.method?.replace(/^[RU]O?(?=[A-Z])/, '')).filter(Boolean)));
  if (methods.size > 1) out.push(`The energies come from different methods (${[...methods].join(', ')}), so the differences mix methods.`);
  return out;
}

/** The profile as a table (tab-separated) for Excel or Origin. */
export function profileTable(steps: ProfileStep[], sources: ProfileSource[], kind: EnergyKind, unit: Unit): string {
  const map = byKey(sources);
  const symbol = KINDS.find((k) => k.kind === kind)!.symbol;
  const rel = relativeEnergies(steps, sources, kind, unit);
  const rows = [['State', 'Files', `${kind === 'ZPE' ? 'E+ZPE' : kind === 'qhG' ? 'qh-G' : kind} (Hartree)`, `${symbol} (${unit})`].join('\t')];
  steps.forEach((s, i) =>
    rows.push([`${s.label}${isTs(s, sources) ? ' (TS)' : ''}`, s.parts.map((k) => map.get(k)?.name ?? k).join(' + '), String(stepEnergy(s, sources, kind) ?? ''), rel[i] === undefined ? '' : rel[i]!.toFixed(2)].join('\t')),
  );
  return rows.join('\n');
}

/** Colours of the drawing: CSS colours (variables work in the page) or plain ones for a saved file. */
export interface ProfileColors {
  ink: string;
  muted: string;
  grid: string;
  level: string;
  ts: string;
  background?: string;
}
export const PAPER: ProfileColors = { ink: '#111827', muted: '#6b7280', grid: '#d1d5db', level: '#111827', ts: '#c2410c', background: '#ffffff' };

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (t: string, n = 18) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** A tick step near `span / 5` from 1, 2, 2.5, 5 × 10ⁿ. */
function tickStep(span: number): number {
  const raw = span / 5 || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
}

/** The diagram as SVG markup: a level per state, dashed lines between them, values above and labels below. */
export function profileSvg(steps: ProfileStep[], sources: ProfileSource[], kind: EnergyKind, unit: Unit, colors: ProfileColors): { svg: string; width: number; height: number } {
  const rel = relativeEnergies(steps, sources, kind, unit);
  const n = steps.length;
  const col = 104;
  const R = 14;
  const T = 26;
  const B = 50;
  const vals = rel.filter((v): v is number => v !== undefined);
  let lo = Math.min(0, ...vals);
  let hi = Math.max(0, ...vals);
  const pad = Math.max((hi - lo) * 0.12, unit === 'eV' ? 0.05 : 1);
  lo -= pad;
  hi += pad;
  // the axis numbers first: the left margin fits the longest one next to the axis title
  const step = tickStep(hi - lo);
  const ticks: { v: number; label: string }[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push({ v, label: Math.abs(v) < 1e-9 ? '0' : Number(v.toFixed(3)).toString() });
  const L = 40 + 6.5 * Math.max(...ticks.map((t) => t.label.length), 1);
  const width = Math.max(420, L + R + col * n);
  const height = 320;
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (height - T - B);
  const cx = (i: number) => L + (width - L - R) * ((i + 0.5) / Math.max(1, n));
  const half = Math.min(34, ((width - L - R) / Math.max(1, n)) * 0.32);
  const digits = unit === 'eV' ? 2 : 1;
  const symbol = KINDS.find((k) => k.kind === kind)!.symbol;
  const font = `font-family="Helvetica, Arial, sans-serif"`;
  const parts: string[] = [];
  if (colors.background) parts.push(`<rect width="${width}" height="${height}" fill="${colors.background}"/>`);
  // axis and ticks
  parts.push(`<line x1="${L - 8}" y1="${T}" x2="${L - 8}" y2="${height - B}" stroke="${colors.muted}" stroke-width="1"/>`);
  for (const { v, label } of ticks) {
    const yy = y(v).toFixed(1);
    parts.push(`<line x1="${L - 12}" y1="${yy}" x2="${L - 8}" y2="${yy}" stroke="${colors.muted}"/>`);
    parts.push(`<text x="${L - 15}" y="${yy}" dy="0.32em" text-anchor="end" font-size="11" fill="${colors.muted}" ${font}>${label}</text>`);
  }
  parts.push(`<line x1="${L - 8}" y1="${y(0).toFixed(1)}" x2="${width - R}" y2="${y(0).toFixed(1)}" stroke="${colors.grid}" stroke-dasharray="2 3"/>`);
  parts.push(`<text transform="translate(14 ${((T + height - B) / 2).toFixed(1)}) rotate(-90)" text-anchor="middle" font-size="12" fill="${colors.ink}" ${font}>${esc(`${symbol} (${unit})`)}</text>`);
  // dashed connections, then the levels on top
  for (let i = 0; i + 1 < n; i++) {
    const a = rel[i];
    const b = rel[i + 1];
    if (a === undefined || b === undefined) continue;
    parts.push(`<line x1="${(cx(i) + half).toFixed(1)}" y1="${y(a).toFixed(1)}" x2="${(cx(i + 1) - half).toFixed(1)}" y2="${y(b).toFixed(1)}" stroke="${colors.muted}" stroke-width="1.2" stroke-dasharray="4 3"/>`);
  }
  steps.forEach((s, i) => {
    const v = rel[i];
    const ts = isTs(s, sources);
    const color = ts ? colors.ts : colors.level;
    const x = cx(i);
    const name = `${s.label || `State ${i + 1}`}${ts ? ' ‡' : ''}`;
    parts.push(`<g class="profile-step" data-step="${i}"><title>${esc(`${name}: ${v === undefined ? 'no energy' : `${v.toFixed(2)} ${unit}`}`)}</title>`);
    if (v !== undefined) {
      parts.push(`<line x1="${(x - half).toFixed(1)}" y1="${y(v).toFixed(1)}" x2="${(x + half).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${color}" stroke-width="3.2" stroke-linecap="round"/>`);
      parts.push(`<text x="${x.toFixed(1)}" y="${(y(v) - 7).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="${color}" ${font}>${v.toFixed(digits)}</text>`);
    }
    parts.push(`<text x="${x.toFixed(1)}" y="${height - B + 20}" text-anchor="middle" font-size="12" fill="${colors.ink}" ${font}>${esc(short(name))}</text>`);
    parts.push('</g>');
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(`Reaction energy profile, ${symbol} in ${unit}`)}">${parts.join('')}</svg>`;
  return { svg, width, height };
}
