/** A round step (1, 2 or 5 × 10ⁿ) that splits `span` into about `target` parts. */
export function niceStep(span: number, target = 5): number {
  if (!(span > 0)) return 1;
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

/** Round tick values from `min` to `max` (inclusive), about `target` of them. */
export function niceTicks(min: number, max: number, target = 5): number[] {
  if (!(max > min)) return [min];
  const step = niceStep(max - min, target);
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Digits a tick needs to show its step: 0 for 5, 1 for 0.5, 2 for 0.05. */
export const tickDigits = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
