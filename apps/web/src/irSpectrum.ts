import type { VibrationalMode } from '@clausto/io';

/** One IR line: the mode it comes from, where it sits (cm⁻¹, after scaling) and how strong it is (km/mol). */
export interface IrPeak {
  mode: number;
  wavenumber: number;
  intensity: number;
}

/** Real vibrations with an IR intensity (imaginary ones are not absorptions), frequencies multiplied by `scale`. */
export function irPeaks(modes: VibrationalMode[], scale = 1): IrPeak[] {
  const out: IrPeak[] = [];
  modes.forEach((m, mode) => {
    if (m.frequency > 0 && m.irIntensity !== undefined && Number.isFinite(m.irIntensity)) out.push({ mode, wavenumber: m.frequency * scale, intensity: m.irIntensity });
  });
  return out;
}

/** The wavenumber window to draw: the usual 4000–400 cm⁻¹, widened (to round hundreds) when a line falls outside. */
export function irRange(peaks: IrPeak[], fwhm = 20): { from: number; to: number } {
  const pad = Math.max(100, fwhm * 3);
  const lo = Math.min(400, ...peaks.map((p) => p.wavenumber - pad));
  const hi = Math.max(4000, ...peaks.map((p) => p.wavenumber + pad));
  return { from: Math.max(0, Math.floor(lo / 100) * 100), to: Math.ceil(hi / 100) * 100 };
}

/** Lorentzian line shape with its maximum (1) at the centre and full width at half maximum `fwhm`. */
export const lorentzian = (x: number, centre: number, fwhm: number) => {
  const g = fwhm / 2;
  return (g * g) / ((x - centre) ** 2 + g * g);
};

/**
 * The spectrum as a smooth curve: each line broadened to a Lorentzian whose height is its intensity, summed.
 * Sampled finely enough (a quarter of the width) that a peak's top is not cut off.
 */
export function broadenIr(peaks: IrPeak[], opts: { from: number; to: number; fwhm?: number; maxPoints?: number }): [number, number][] {
  const fwhm = Math.max(1, opts.fwhm ?? 20);
  const span = Math.max(1, opts.to - opts.from);
  const n = Math.min(opts.maxPoints ?? 2000, Math.max(50, Math.ceil(span / (fwhm / 4))));
  const xs = Array.from({ length: n + 1 }, (_, k) => opts.from + (span * k) / n);
  // a point on each line's centre so the top is exact
  for (const p of peaks) if (p.wavenumber > opts.from && p.wavenumber < opts.to) xs.push(p.wavenumber);
  xs.sort((a, b) => a - b);
  return xs.map((x) => [x, peaks.reduce((s, p) => s + p.intensity * lorentzian(x, p.wavenumber, fwhm), 0)]);
}

/** Tab-separated spectrum for a spreadsheet: one row per point, then the lines themselves. */
export function irTable(curve: [number, number][], peaks: IrPeak[], fwhm: number, scale: number): string {
  const head = [`Wavenumber (cm-1)\tIntensity (Lorentzian, FWHM ${fwhm} cm-1${scale !== 1 ? `, frequencies x ${scale}` : ''})`];
  const rows = [...curve].reverse().map(([x, y]) => `${x.toFixed(1)}\t${y.toFixed(4)}`);
  const lines = ['', 'Mode\tWavenumber (cm-1)\tIR intensity (km/mol)', ...peaks.map((p) => `${p.mode + 1}\t${p.wavenumber.toFixed(1)}\t${p.intensity}`)];
  return [...head, ...rows, ...lines].join('\n');
}

/**
 * Typical frequency scale factors for comparing with experiment (CCCBDB-style values, rounded).
 * Matched against the route's method/basis; undefined when there is no common value.
 */
export function suggestedScale(route: string): number | undefined {
  const r = route.toLowerCase().replace(/\s+/g, ' ');
  const has = (re: RegExp) => re.test(r);
  if (has(/\bb3lyp\b/)) {
    if (has(/6-31g\(d\)|6-31g\*(?!\*)/)) return 0.96;
    if (has(/6-31\+?g\(d,p\)|6-31g\*\*/)) return 0.96;
    if (has(/6-311\+?\+?g\(d,p\)|6-311g\*\*/)) return 0.967;
    if (has(/def2-?tzvp|cc-pvtz/)) return 0.965;
    if (has(/def2-?svp/)) return 0.97;
  }
  if (has(/\bwb97xd\b|ωb97x-d/) && has(/def2-?tzvp|6-311/)) return 0.955;
  if (has(/\bm06-?2x\b/)) return 0.95;
  if (has(/\bhf\//)) return 0.9;
  if (has(/\bmp2\//)) return 0.95;
  return undefined;
}

/**
 * How well a calculated spectrum matches a measured one, and the frequency scaling factor that matches it best.
 *
 * Calculated harmonic frequencies come out a few per cent high: the harmonic approximation, and what the method
 * leaves out. Everyone multiplies them by a scaling factor from a table (see `suggestedScale`), but the honest
 * factor is the one that lines *your* spectrum up with *your* measurement. This finds it by sliding the calculated
 * bands across the measured curve and taking the scale with the best overlap — the two curves as vectors, their
 * normalised dot product, which is 1 for a perfect match and 0 for no bands in common.
 *
 * Both curves are compared on the same grid, each scaled to its own height, so the arbitrary units of a measured
 * spectrum (transmittance, absorbance, whatever the instrument wrote) do not matter.
 */
export interface ScaleFit {
  scale: number;
  /** 0 to 1: how much of the two curves lies on top of each other at that scale. */
  overlap: number;
  /** The overlap at a scale of 1, so the fit can be said to be worth making. */
  unscaledOverlap: number;
}

/** The calculated curve on a grid, each band a Lorentzian, only where it reaches. */
function sampleCalculated(peaks: IrPeak[], scale: number, grid: number[], fwhm: number): Float64Array {
  const y = new Float64Array(grid.length);
  if (!grid.length) return y;
  const step = grid.length > 1 ? grid[1] - grid[0] : 1;
  const reach = Math.max(fwhm * 12, 60); // a Lorentzian's tails are long, but not worth summing past this
  for (const p of peaks) {
    const centre = p.wavenumber * scale;
    const lo = Math.max(0, Math.ceil((centre - reach - grid[0]) / step));
    const hi = Math.min(grid.length - 1, Math.floor((centre + reach - grid[0]) / step));
    for (let i = lo; i <= hi; i++) y[i] += p.intensity * lorentzian(grid[i], centre, fwhm);
  }
  return y;
}

/** The normalised dot product of two sampled curves: 1 when they have the same shape, 0 when they share nothing. */
function overlapOf(a: Float64Array, b: Float64Array): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

/**
 * Fit the scaling factor. `peaks` must be the **unscaled** calculated bands (`irPeaks(modes)` with no scale, which
 * is its default); `measured` is the measured curve, already turned the right way up (`normalizeSpectrum`).
 */
export function fitScale(peaks: IrPeak[], measured: [number, number][], opts: { fwhm?: number; from?: number; to?: number; min?: number; max?: number } = {}): ScaleFit | null {
  if (!peaks.length || measured.length < 2) return null;
  const fwhm = opts.fwhm ?? 20;
  // only where both have something to say: outside the measured range there is nothing to match against
  const from = Math.max(opts.from ?? 400, measured[0][0]);
  const to = Math.min(opts.to ?? 4000, measured.at(-1)![0]);
  if (!(to > from + 100)) return null;
  const step = 4;
  const grid: number[] = [];
  for (let x = from; x <= to; x += step) grid.push(x);
  const want = new Float64Array(grid.map((x) => sampleSpectrumAt(measured, x)));
  const best = (lo: number, hi: number, by: number) => {
    let top = { scale: 1, overlap: -1 };
    for (let s = lo; s <= hi + 1e-9; s += by) {
      const o = overlapOf(sampleCalculated(peaks, s, grid, fwhm), want);
      if (o > top.overlap) top = { scale: s, overlap: o };
    }
    return top;
  };
  const coarse = best(opts.min ?? 0.85, opts.max ?? 1.05, 0.005);
  const fine = best(Math.max(0.8, coarse.scale - 0.006), Math.min(1.1, coarse.scale + 0.006), 0.0005);
  return { scale: +fine.scale.toFixed(4), overlap: fine.overlap, unscaledOverlap: overlapOf(sampleCalculated(peaks, 1, grid, fwhm), want) };
}

/** The measured value at `x` (straight-line interpolation, 0 outside the range). Kept here to avoid a cycle. */
function sampleSpectrumAt(points: [number, number][], x: number): number {
  if (x < points[0][0] || x > points.at(-1)![0]) return 0;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= x) lo = mid;
    else hi = mid;
  }
  const [x0, y0] = points[lo];
  const [x1, y1] = points[hi];
  return x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}
