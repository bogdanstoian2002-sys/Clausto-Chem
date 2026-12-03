import { buildSurface, detectScanAxes, type PesAxis, type Surface } from '@clausto/core';
import type { GaussianLog } from '@clausto/io';
import { create } from 'zustand';

/**
 * The energy surface of the open output: from the coordinates a Gaussian relaxed scan names in its ModRedundant
 * input, or, for an .xyz scan from ORCA, xtb or a script, from the coordinates the geometries show were stepped.
 */

const KIND = { B: 'distance', A: 'angle', D: 'dihedral' } as const;

/** The axes of the output's scan: the ones it names, else the ones found from its frames. */
export function scanAxesOf(log: GaussianLog): PesAxis[] | null {
  if (log.scans?.length) return log.scans.slice(0, 2).map((s) => ({ atoms: s.atoms, kind: KIND[s.kind] }));
  return detectScanAxes(log.frames);
}

const cache = new WeakMap<GaussianLog, Surface | null>();

/** The surface of the output's scan, or null when it is not a scan (worked out once per output). */
export function surfaceOf(log: GaussianLog | null | undefined): Surface | null {
  if (!log || log.frames.length < 3) return null;
  if (cache.has(log)) return cache.get(log)!;
  const axes = scanAxesOf(log);
  const s = axes ? buildSurface(log.frames, axes) : null;
  // a "scan" of fewer than three points says nothing a plain energy chart does not
  const out = s && s.points.length >= 3 ? s : null;
  cache.set(log, out);
  return out;
}

export type PesView = 'map' | '3d';

interface PesState {
  open: boolean;
  view: PesView;
  unit: 'kcal' | 'kj' | 'ev';
  /** The two ends of the lowest path, by their labels ("A", "B"), or null for the two lowest valleys. */
  ends: [string, string] | null;
  set: (p: Partial<Omit<PesState, 'set'>>) => void;
}

export const usePes = create<PesState>((set) => ({ open: false, view: 'map', unit: 'kcal', ends: null, set: (p) => set(p) }));

export const openPes = () => usePes.getState().set({ open: true, ends: null });
