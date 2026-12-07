import { create } from 'zustand';
import type { CubeFile, FchkFile } from '@clausto/io';
import { useEditor } from './store';

/** A grid of values (an orbital, a density…) drawn as a surface over one tab's molecule. */
export interface VolumeEntry {
  /** File name, e.g. "homo.cube". */
  name: string;
  cube: CubeFile;
  /** Which of the file's fields is shown (orbital cubes can hold several). */
  field: number;
  /** Surface at this value; for an orbital also at −iso, in the other colour. */
  iso: number;
  /** An orbital (values change sign) rather than a density. */
  signed: boolean;
  visible: boolean;
  opacity: number;
  /** For a surface computed from a checkpoint: what it shows, e.g. "mo:alpha:24", "density". */
  source?: string;
  /**
   * A value per vertex of the surface at isovalue iso (e.g. the electrostatic potential on the density), drawn as
   * colours from red (−range) to blue (+range).
   */
  mapped?: { iso: number; values: Float32Array; range: number; label: string };
  /**
   * A second grid on the same points (a potential .cube, or sign(λ₂)ρ under an NCI surface) that colours the
   * surface wherever it is. `ramp` picks which way round: a potential runs red at −range to blue at +range, and
   * an NCI plot the other way, blue (binding) through green to red (a clash), which is how everyone draws them.
   */
  mapGrid?: { name: string; values: Float32Array; range: number; ramp?: 'potential' | 'nci' };
}

/** A checkpoint's orbitals, from which surfaces are computed on demand. */
export interface WaveEntry {
  name: string;
  fchk: FchkFile;
  /** What is shown or being computed, as in VolumeEntry.source. */
  selected: string;
  /** 0…1 while a surface is being computed. */
  progress?: number;
  /** Points on the grid: 'coarse' ≈ 50³, 'medium' ≈ 80³, 'fine' ≈ 110³. */
  quality: 'coarse' | 'medium' | 'fine';
  /** Colour the density surface by the electrostatic potential. */
  esp?: boolean;
  /** 0…1 while the potential is being computed. */
  espProgress?: number;
}

/** Surfaces by tab id: each tab can show one grid, and keeps it while another tab is shown. */
export const useVolumes = create<{
  byTab: Record<number, VolumeEntry>;
  waves: Record<number, WaveEntry>;
  attach: (tab: number, v: VolumeEntry) => void;
  update: (tab: number, patch: Partial<VolumeEntry>) => void;
  /** Removes the tab's surface and its checkpoint. */
  remove: (tab: number) => void;
  setWave: (tab: number, w: WaveEntry | null) => void;
  updateWave: (tab: number, patch: Partial<WaveEntry>) => void;
}>((set) => ({
  byTab: {},
  waves: {},
  attach: (tab, v) => set((s) => ({ byTab: { ...s.byTab, [tab]: v } })),
  update: (tab, patch) => set((s) => (s.byTab[tab] ? { byTab: { ...s.byTab, [tab]: { ...s.byTab[tab], ...patch } } } : s)),
  remove: (tab) =>
    set((s) => {
      const { [tab]: _gone, ...rest } = s.byTab;
      const { [tab]: _wave, ...waves } = s.waves;
      return { byTab: rest, waves };
    }),
  setWave: (tab, w) =>
    set((s) => {
      const { [tab]: _gone, ...rest } = s.waves;
      return { waves: w ? { ...rest, [tab]: w } : rest };
    }),
  updateWave: (tab, patch) => set((s) => (s.waves[tab] ? { waves: { ...s.waves, [tab]: { ...s.waves[tab], ...patch } } } : s)),
}));

/** The surface of the tab shown now, with that tab's id. */
export function useShownVolume(): { tab: number; volume: VolumeEntry } | null {
  const tab = useEditor((s) => s.activeTab);
  const volume = useVolumes((s) => s.byTab[tab]);
  return volume ? { tab, volume } : null;
}

/** The checkpoint of the tab shown now, if one was opened on it. */
export function useShownWave(): { tab: number; wave: WaveEntry } | null {
  const tab = useEditor((s) => s.activeTab);
  const wave = useVolumes((s) => s.waves[tab]);
  return wave ? { tab, wave } : null;
}
