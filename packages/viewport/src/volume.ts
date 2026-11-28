import { create } from 'zustand';
import type { CubeFile } from '@clausto/io';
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
}

/** Surfaces by tab id: each tab can show one grid, and keeps it while another tab is shown. */
export const useVolumes = create<{
  byTab: Record<number, VolumeEntry>;
  attach: (tab: number, v: VolumeEntry) => void;
  update: (tab: number, patch: Partial<VolumeEntry>) => void;
  remove: (tab: number) => void;
}>((set) => ({
  byTab: {},
  attach: (tab, v) => set((s) => ({ byTab: { ...s.byTab, [tab]: v } })),
  update: (tab, patch) => set((s) => (s.byTab[tab] ? { byTab: { ...s.byTab, [tab]: { ...s.byTab[tab], ...patch } } } : s)),
  remove: (tab) =>
    set((s) => {
      const { [tab]: _gone, ...rest } = s.byTab;
      return { byTab: rest };
    }),
}));

/** The surface of the tab shown now, with that tab's id. */
export function useShownVolume(): { tab: number; volume: VolumeEntry } | null {
  const tab = useEditor((s) => s.activeTab);
  const volume = useVolumes((s) => s.byTab[tab]);
  return volume ? { tab, volume } : null;
}
