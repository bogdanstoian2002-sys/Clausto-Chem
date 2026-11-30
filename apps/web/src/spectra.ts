import { HARTREE_TO_KCAL, type ExcitedState, type GaussianLog, type NmrShielding } from '@clausto/io';
import { angleDeg, dihedralDeg, distance } from '@clausto/core';

/* ---------- UV-Vis (TD-DFT) ---------- */

export const EV_TO_WAVENUMBER = 8065.544;
/** ε (L mol⁻¹ cm⁻¹) per unit oscillator strength, for Gaussian-shaped bands with ν̃ and σ in cm⁻¹ (Gaussian's UV-Vis white paper). */
const EPS_PER_F = 1.3062974e8;

/**
 * The absorption spectrum ε(λ): each state a Gaussian band in energy of width `sigmaEv` (0.4 eV by default,
 * GaussView's 0.333 eV half-width at half height), sampled evenly in wavelength from `from` to `to` nm.
 */
export function uvVisCurve(states: ExcitedState[], opts: { from: number; to: number; sigmaEv?: number; points?: number }): [number, number][] {
  const sigma = (opts.sigmaEv ?? 0.4) * EV_TO_WAVENUMBER;
  const n = opts.points ?? 400;
  const out: [number, number][] = [];
  for (let k = 0; k <= n; k++) {
    const nm = opts.from + ((opts.to - opts.from) * k) / n;
    const wn = 1e7 / nm;
    let eps = 0;
    for (const s of states) if (s.f > 0) eps += (EPS_PER_F * s.f) / sigma * Math.exp(-(((wn - s.energyEv * EV_TO_WAVENUMBER) / sigma) ** 2));
    out.push([nm, eps]);
  }
  return out;
}

/**
 * Δε per unit ECD rotatory strength. The defining relation is R = 2.296·10⁻³⁹ ∫ Δε(ν̃)/ν̃ dν̃ with R in cgs and
 * Δε in L mol⁻¹ cm⁻¹, so one band carries ∫Δε dν̃ ≈ ν̃ᵢ·R/2.296·10⁻³⁹. A Gaussian of height h and 1/e half-width
 * σ has area h·σ·√π, and Gaussian prints electronic R in 10⁻⁴⁰ cgs, which gives the factor here. The absorption
 * constant above is the same derivation from f = 4.3195·10⁻⁹ ∫ε dν̃.
 */
const DEPS_PER_R = 1e-40 / (2.296e-39 * Math.sqrt(Math.PI));

/**
 * The ECD spectrum Δε(λ): the same Gaussian bands as the absorption spectrum, but each weighted by its **signed**
 * rotatory strength rather than its oscillator strength. A band pointing up or down is what tells one enantiomer
 * from the other, so the sign is the whole content of the spectrum; swapping every sign gives the mirror image.
 *
 * The length gauge is used where the output has it, the velocity gauge otherwise (they agree for a complete basis).
 */
export function ecdCurve(states: ExcitedState[], opts: { from: number; to: number; sigmaEv?: number; points?: number }): [number, number][] {
  const sigma = (opts.sigmaEv ?? 0.4) * EV_TO_WAVENUMBER;
  const n = opts.points ?? 400;
  const out: [number, number][] = [];
  for (let k = 0; k <= n; k++) {
    const nm = opts.from + ((opts.to - opts.from) * k) / n;
    const wn = 1e7 / nm;
    let deps = 0;
    for (const s of states) {
      const r = rotatoryStrength(s);
      if (!r) continue;
      const centre = s.energyEv * EV_TO_WAVENUMBER;
      deps += ((DEPS_PER_R * r * centre) / sigma) * Math.exp(-(((wn - centre) / sigma) ** 2));
    }
    out.push([nm, deps]);
  }
  return out;
}

/** A state's rotatory strength (10⁻⁴⁰ cgs): the length gauge where the output printed it, else the velocity one. */
export const rotatoryStrength = (s: ExcitedState) => s.rotatoryLength ?? s.rotatoryVelocity ?? 0;

/** True when the output carries rotatory strengths at all, i.e. it was a TD-DFT job on a chiral molecule. */
export const hasEcd = (states: ExcitedState[] | undefined) => !!states?.some((s) => rotatoryStrength(s) !== 0);

/** Every y turned over: the spectrum the other enantiomer would give. */
export const mirrored = (curve: [number, number][]): [number, number][] => curve.map(([x, y]) => [x, -y]);

/** Wavelength window for the chart: the bright states and their bands, in 50 nm steps, at most 100–1500 nm. */
export function uvVisRange(states: ExcitedState[], sigmaEv = 0.4, strengthOf: (s: ExcitedState) => number = (s) => s.f): { from: number; to: number } {
  const bright = states.filter((s) => strengthOf(s) !== 0);
  const use = bright.length ? bright : states;
  const lo = Math.max(...use.map((s) => s.energyEv)) + 2 * sigmaEv;
  const hi = Math.min(...use.map((s) => s.energyEv)) - 2 * sigmaEv;
  const nm = (ev: number) => 1239.84198 / ev;
  const from = Math.max(100, Math.floor(nm(lo) / 50) * 50);
  const to = Math.min(1500, hi > 0.83 ? Math.ceil(nm(hi) / 50) * 50 : 1500);
  return { from, to: Math.max(to, from + 100) };
}

/** Name an orbital as GaussView does: H, H-1… for occupied, L, L+1… for virtual (needs the HOMO number). */
export function orbitalName(n: number, homo: number): string {
  if (!homo) return String(n);
  if (n <= homo) return n === homo ? 'H' : `H-${homo - n}`;
  return n === homo + 1 ? 'L' : `L+${n - homo - 1}`;
}

/** Each excitation of a state with its share in % (2c² closed shell, c² per spin for open shell), largest first. */
export function excitations(state: ExcitedState, homo: number): { text: string; percent: number }[] {
  // restricted (closed-shell) states are labelled Singlet-… / Triplet-…; unrestricted ones Doublet-… or <S**2>-like 3.000-A
  const openShell = state.transitions.some((t) => t.beta) || !/^(Singlet|Triplet)-/.test(state.label);
  return state.transitions
    .filter((t) => !t.back)
    .map((t) => ({ text: `${orbitalName(t.from, homo)}→${orbitalName(t.to, homo)}${openShell ? (t.beta ? ' β' : ' α') : ''}`, percent: (openShell ? 1 : 2) * t.coefficient ** 2 * 100 }))
    .sort((a, b) => b.percent - a.percent);
}

/** Number of the HOMO (alpha), from the orbital energies the output printed; 0 when unknown. */
export const homoNumber = (log: GaussianLog) => log.orbitals.alphaOccupied.length;

/* ---------- NMR ---------- */

/**
 * Typical isotropic shieldings of TMS (ppm) at B3LYP/6-311+G(2d,p) GIAO, for turning shieldings into shifts.
 * For accurate shifts compute TMS at the same level as the molecule and type its value.
 */
export const TMS_DEFAULT: Record<'H' | 'C', number> = { H: 31.88, C: 182.47 };

export interface NmrPeak {
  element: string;
  /** Atoms in this signal (from 0). */
  atoms: number[];
  /** Mean isotropic shielding (ppm). */
  shielding: number;
  /** Chemical shift vs. the reference (ppm), when there is one for the element. */
  shift?: number;
}

/**
 * Group atoms of one element whose shieldings are within `tolerance` ppm (equivalent nuclei, like a methyl's
 * three H), and give each group's shift from the reference. Sorted by shift (or shielding), downfield first.
 */
export function nmrPeaks(nmr: NmrShielding[], reference: Partial<Record<string, number>>, tolerance = 0.05): NmrPeak[] {
  const byElement = new Map<string, NmrShielding[]>();
  for (const s of nmr) byElement.set(s.element, [...(byElement.get(s.element) ?? []), s]);
  const out: NmrPeak[] = [];
  for (const [element, list] of byElement) {
    const sorted = [...list].sort((a, b) => a.isotropic - b.isotropic);
    let group: NmrShielding[] = [];
    const flush = () => {
      if (!group.length) return;
      const shielding = group.reduce((s, g) => s + g.isotropic, 0) / group.length;
      const ref = reference[element];
      out.push({ element, atoms: group.map((g) => g.atom), shielding, ...(ref !== undefined ? { shift: ref - shielding } : {}) });
      group = [];
    };
    for (const s of sorted) {
      if (group.length && s.isotropic - group[group.length - 1].isotropic > tolerance) flush();
      group.push(s);
    }
    flush();
  }
  return out.sort((a, b) => a.element.localeCompare(b.element) || (b.shift ?? -b.shielding) - (a.shift ?? -a.shielding));
}

/* ---------- relaxed scans ---------- */

export interface ScanPoint {
  /** Index into log.frames of the optimised geometry. */
  frame: number;
  /** The scanned coordinate at that point: Å for a bond, degrees for an angle or dihedral. */
  x: number;
  /** Energy relative to the lowest point, kcal/mol. */
  dE: number;
}

/**
 * The points of a relaxed scan: each optimised geometry with the scanned coordinate measured on it and its energy
 * relative to the lowest one. Dihedrals are unwrapped so a scan through 180° stays continuous.
 */
export function scanPoints(log: GaussianLog): ScanPoint[] {
  const scan = log.scans?.[0];
  if (!scan) return [];
  const pts = log.frames.flatMap((f, frame) => {
    if (!f.optimized || f.energy === undefined) return [];
    const p = scan.atoms.map((i) => f.atoms[i]?.position);
    if (p.some((x) => !x)) return [];
    const x = scan.kind === 'B' ? distance(p[0], p[1]) : scan.kind === 'A' ? angleDeg(p[0], p[1], p[2]) : dihedralDeg(p[0], p[1], p[2], p[3]);
    return [{ frame, x, e: f.energy }];
  });
  if (scan.kind === 'D') for (let k = 1; k < pts.length; k++) while (Math.abs(pts[k].x - pts[k - 1].x) > 180) pts[k].x += pts[k].x < pts[k - 1].x ? 360 : -360;
  const min = Math.min(...pts.map((p) => p.e));
  return pts.map((p) => ({ frame: p.frame, x: p.x, dE: (p.e - min) * HARTREE_TO_KCAL }));
}

/* ---------- a calculated curve against a measured one ---------- */

export interface SpectrumMatch {
  /** Where the calculated curve is highest, in the x units of the chart. */
  calculatedMax: number;
  /** Where the measured one is highest. */
  measuredMax: number;
  /** measuredMax − calculatedMax: how far the calculation sits from the measurement. */
  shift: number;
  /**
   * How much of the two curves lies on top of each other, over the range both cover: 0 to 1 normally, and −1 to 1
   * for a signed spectrum, where a negative value means the measurement looks like the mirror image — the other
   * enantiomer.
   */
  overlap: number;
  /** The value at each curve's strongest point. For a signed spectrum the sign is that band's Cotton effect. */
  calculatedPeak: number;
  measuredPeak: number;
}

/**
 * Compare a calculated curve with a measured one: where each is highest, how far apart those are, and how much of
 * the two shapes agree. The two are sampled onto a shared grid over the range they both cover and each scaled to
 * its own height, because a measured spectrum's units are its own.
 *
 * For UV-Vis this gives the number a paper quotes: λmax calculated against λmax measured.
 *
 * With `signed` (ECD, VCD) the strongest point is the one furthest from zero either way, and the overlap keeps its
 * sign, so −0.9 says the measurement is the mirror of the calculation.
 */
export function matchCurves(calculated: [number, number][], measured: [number, number][], opts: { points?: number; signed?: boolean } = {}): SpectrumMatch | null {
  const points = opts.points ?? 600;
  const rank = opts.signed ? Math.abs : (v: number) => v;
  if (calculated.length < 2 || measured.length < 2) return null;
  const sorted = (c: [number, number][]) => (c[0][0] <= c.at(-1)![0] ? c : [...c].reverse());
  const a = sorted(calculated);
  const b = sorted(measured);
  const from = Math.max(a[0][0], b[0][0]);
  const to = Math.min(a.at(-1)![0], b.at(-1)![0]);
  if (!(to > from)) return null;
  const at = (c: [number, number][], x: number) => {
    if (x <= c[0][0]) return c[0][1];
    if (x >= c.at(-1)![0]) return c.at(-1)![1];
    let lo = 0;
    let hi = c.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid][0] <= x) lo = mid;
      else hi = mid;
    }
    const [x0, y0] = c[lo];
    const [x1, y1] = c[hi];
    return x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  };
  let ab = 0;
  let aa = 0;
  let bb = 0;
  let bestA = { x: from, v: 0, rank: -Infinity };
  let bestB = { x: from, v: 0, rank: -Infinity };
  for (let k = 0; k <= points; k++) {
    const x = from + ((to - from) * k) / points;
    const va = at(a, x);
    const vb = at(b, x);
    ab += va * vb;
    aa += va * va;
    bb += vb * vb;
    if (rank(va) > bestA.rank) bestA = { x, v: va, rank: rank(va) };
    if (rank(vb) > bestB.rank) bestB = { x, v: vb, rank: rank(vb) };
  }
  return {
    calculatedMax: bestA.x,
    measuredMax: bestB.x,
    calculatedPeak: bestA.v,
    measuredPeak: bestB.v,
    shift: bestB.x - bestA.x,
    overlap: aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0,
  };
}
