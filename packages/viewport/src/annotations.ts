import { create } from 'zustand';
import type { GaussianLog } from '@clausto/io';
import { useEditor } from './store';

/**
 * Per-atom values from a Gaussian output (charges, NMR shifts…) drawn on the atoms: a short text beside each one
 * and, optionally, a colour instead of the element colour. They belong to one output: switching to another tab or
 * file hides them (they come back when that output is shown again with the same atoms).
 */
export interface AtomAnnotations {
  /** What the values are, e.g. "Mulliken charges". */
  title: string;
  /** The output they were read from, or null when they come from the structure itself (a comparison). */
  log: GaussianLog | null;
  /** Text per atom (null: nothing on that atom). */
  text: (string | null)[];
  /** Colour per atom (null or missing: the element colour). */
  colors?: (string | null)[];
}

export const useAnnotations = create<{ current: AtomAnnotations | null; show: (a: AtomAnnotations | null) => void }>((set) => ({
  current: null,
  show: (current) => set({ current }),
}));

/** The annotations that apply to the molecule shown now, or null. */
export function useShownAnnotations(): AtomAnnotations | null {
  const a = useAnnotations((s) => s.current);
  const log = useEditor((s) => s.log);
  const n = useEditor((s) => s.mol.atoms.length);
  return a && a.log === log && a.text.length === n ? a : null;
}

/**
 * Diverging colour for a signed value: red below zero, white at zero, blue above, full at ±`range`
 * (the usual colouring for atomic charges and electrostatic potentials).
 */
export function divergingColor(v: number, range: number): string {
  const t = Math.max(-1, Math.min(1, range > 0 ? v / range : 0));
  const mix = (a: number, b: number, k: number) => Math.round(a + (b - a) * k);
  const [r, g, b] = t < 0 ? [mix(255, 214, -t), mix(255, 39, -t), mix(255, 40, -t)] : [mix(255, 31, t), mix(255, 119, t), mix(255, 230, t)];
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}
