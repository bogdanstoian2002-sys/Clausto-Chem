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
