/**
 * Isovalues of a surface. The slider is logarithmic from 1e-4 to 0.5; a typed value may go further, 1e-6 … 1.
 */
export const SLIDER_MIN = 1e-4;
export const SLIDER_MAX = 0.5;
export const TYPED_MIN = 1e-6;
export const TYPED_MAX = 1;

/** 0.020, or 4.0e-4 below 0.01. */
export const fmtIso = (v: number) => (v >= 0.01 ? v.toFixed(3) : v.toExponential(1));

/** A typed isovalue: 0.02, 2e-2, 1e-4, 10^-4, 1×10^-4, 0,02…; null when it is not a number from 1e-6 to 1. */
export function parseIso(text: string): number | null {
  const t = text
    .trim()
    .replace(/^±/, '')
    .replace(/\s/g, '')
    .replace(/−/g, '-')
    .replace(/,/g, '.')
    .replace(/[×x·*]10\^?/i, 'e')
    .replace(/^10\^/, '1e');
  if (!t) return null;
  const v = Number(t);
  if (!Number.isFinite(v)) return null;
  const a = Math.abs(v);
  return a >= TYPED_MIN && a <= TYPED_MAX ? a : null;
}
