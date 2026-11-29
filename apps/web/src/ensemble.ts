import type { ExcitedState, NmrShielding, VibrationalMode } from '@clausto/io';
import { irPeaks, type IrPeak } from './irSpectrum';

/**
 * A conformer ensemble's properties: each conformer's value weighted by its Boltzmann population. Spectra are linear in
 * their lines, so a weighted spectrum is every conformer's lines with their intensities times the weight.
 */

export interface AveragedShielding extends NmrShielding {
  /** Lowest and highest shielding of this atom across the conformers (ppm). */
  min: number;
  max: number;
}

/** Population-weighted isotropic shielding of each atom; null when the conformers' atoms don't line up. */
export function averageShieldings(sets: NmrShielding[][], weights: number[]): AveragedShielding[] | null {
  if (!sets.length || sets.some((s) => !s.length)) return null;
  const first = sets[0];
  const sameAtoms = sets.every((s) => s.length === first.length && s.every((x, k) => x.atom === first[k].atom && x.element === first[k].element));
  if (!sameAtoms) return null;
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  return first.map((x, k) => {
    const values = sets.map((s) => s[k].isotropic);
    return {
      atom: x.atom,
      element: x.element,
      isotropic: values.reduce((sum, v, c) => sum + v * weights[c], 0) / total,
      min: Math.min(...values),
      max: Math.max(...values),
    };
  });
}

/** Every conformer's IR lines, intensities times the population (mode numbers are each conformer's own). */
export function weightedIrPeaks(modes: VibrationalMode[][], weights: number[], scale = 1): IrPeak[] {
  return modes.flatMap((m, c) => irPeaks(m, scale).map((p) => ({ ...p, intensity: p.intensity * weights[c] })));
}

/** Every conformer's excited states, oscillator strengths times the population. */
export function weightedStates(states: ExcitedState[][], weights: number[]): ExcitedState[] {
  return states.flatMap((s, c) => s.map((x) => ({ ...x, f: x.f * weights[c] })));
}
