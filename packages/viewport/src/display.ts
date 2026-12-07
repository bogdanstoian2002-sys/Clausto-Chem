import { create } from 'zustand';

/** How molecules look: shared by the viewport, the video/GIF export (it records the viewport) and the .glb export. */
export type Lighting = 'studio' | 'soft' | 'dramatic' | 'flat';
export type Material = 'standard' | 'glossy' | 'matte' | 'metallic' | 'toon';
export type Quality = 'draft' | 'standard' | 'high' | 'ultra';

export interface DisplaySettings {
  background: string;
  lighting: Lighting;
  material: Material;
  quality: Quality;
  /** 0.1 to 1 */
  opacity: number;
  atomScale: number;
  bondScale: number;
  /** Element symbol -> colour, overriding the CPK colour. */
  colors: Record<string, string>;
  /** Element symbols that are hidden (in the view and, by default, in exports). */
  hidden: string[];
  /** Text next to each atom: none, element (C), number (12) or both (C12). */
  labels: LabelMode;
  /** Draw the distance / angle / dihedral of the selected atoms in the view. */
  measure: boolean;
  /** Draw bonds (GaussView's View > Bonds). */
  bonds: boolean;
  /** Draw the X, Y and Z axes through the origin (GaussView's View > Cartesian Axes). */
  axes: boolean;
  /** Write R / S on stereocentres and E / Z on double bonds (CIP, from the 3D structure). */
  stereo: boolean;
  /** Colour of the protein cartoon: by helix/sheet/loop, by chain, or a rainbow from the N- to the C-terminus. */
  cartoonColor: CartoonColor;
  /** Write the residue name and number (His57) next to the residues drawn as atoms. */
  residueLabels: boolean;
  /** Draw hydrogen bonds as dashed lines (between the atoms that are drawn as atoms). */
  hbonds: boolean;
  /** Draw the unit cell of a structure that came from a crystal file, with a, b and c labelled. */
  cellBox: boolean;
  /** Light up what is selected (a glow on atoms, a wider ribbon on a cartoon). Off: the selection still works, unseen. */
  highlight: boolean;
}

export type CartoonColor = 'ss' | 'chain' | 'rainbow';
export const CARTOON_COLOR_LABEL: Record<CartoonColor, string> = { ss: 'Helix, sheet, loop', chain: 'Chain', rainbow: 'Rainbow (N → C)' };

export type LabelMode = 'none' | 'element' | 'number' | 'both';
export const LABEL_LABEL: Record<LabelMode, string> = { none: 'None', element: 'Symbol', number: 'Number', both: 'Both' };

export const DEFAULT_DISPLAY: DisplaySettings = {
  background: '#14161b',
  lighting: 'studio',
  material: 'standard',
  quality: 'standard',
  opacity: 1,
  atomScale: 1,
  bondScale: 1,
  colors: {},
  hidden: [],
  labels: 'none',
  measure: true,
  bonds: true,
  axes: false,
  stereo: false,
  cartoonColor: 'ss',
  residueLabels: false,
  hbonds: false,
  cellBox: true,
  highlight: true,
};

/** Whether element symbols / atom numbers are on (GaussView's separate Symbols and Labels switches). */
export const showsSymbols = (m: LabelMode) => m === 'element' || m === 'both';
export const showsNumbers = (m: LabelMode) => m === 'number' || m === 'both';
export const labelMode = (symbols: boolean, numbers: boolean): LabelMode => (symbols && numbers ? 'both' : symbols ? 'element' : numbers ? 'number' : 'none');

export const BACKGROUNDS = ['#14161b', '#000000', '#1e293b', '#2b2d42', '#ffffff', '#f1f5f9', '#e8e2d6', '#0b3d2e'];

export const LIGHTING_LABEL: Record<Lighting, string> = { studio: 'Studio', soft: 'Soft', dramatic: 'Dramatic', flat: 'Flat' };
export const MATERIAL_LABEL: Record<Material, string> = { standard: 'Standard', glossy: 'Glossy', matte: 'Matte', metallic: 'Metallic', toon: 'Toon' };
export const QUALITY_LABEL: Record<Quality, string> = { draft: 'Draft', standard: 'Standard', high: 'High', ultra: 'Ultra' };
/** Sphere segments (width, height) and cylinder sides per quality. */
export const QUALITY_DETAIL: Record<Quality, { sphere: [number, number]; cylinder: number; dpr: number }> = {
  draft: { sphere: [12, 8], cylinder: 8, dpr: 1 },
  standard: { sphere: [32, 24], cylinder: 18, dpr: 2 },
  high: { sphere: [48, 32], cylinder: 24, dpr: 2 },
  ultra: { sphere: [64, 48], cylinder: 32, dpr: 3 },
};
/** Roughness / metalness per material, used for the .glb too (PowerPoint reads PBR). */
export const MATERIAL_PBR: Record<Material, { roughness: number; metalness: number }> = {
  standard: { roughness: 0.35, metalness: 0.05 },
  glossy: { roughness: 0.12, metalness: 0.05 },
  matte: { roughness: 0.9, metalness: 0 },
  metallic: { roughness: 0.28, metalness: 0.75 },
  toon: { roughness: 1, metalness: 0 },
};

const KEY = 'clausto.display.v1';

function read(): DisplaySettings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (raw) return { ...DEFAULT_DISPLAY, ...JSON.parse(raw) };
  } catch {
    /* private mode or bad data: defaults */
  }
  return { ...DEFAULT_DISPLAY };
}

interface DisplayState extends DisplaySettings {
  /** Device pixel ratio forced while recording a video at a set resolution (null = normal). */
  renderDpr: number | null;
  /** While saving a picture with a transparent background. */
  transparent: boolean;
  set: (patch: Partial<DisplaySettings>) => void;
  setColor: (symbol: string, color: string | null) => void;
  toggleElement: (symbol: string, visible?: boolean) => void;
  /** Show only these elements (empty list = show all). */
  showOnly: (symbols: string[], present: string[]) => void;
  reset: () => void;
}

const save = (s: DisplaySettings) => {
  try {
    const { background, lighting, material, quality, opacity, atomScale, bondScale, colors, hidden, labels, measure, bonds, axes, stereo, cartoonColor, residueLabels, highlight } = s;
    localStorage.setItem(KEY, JSON.stringify({ background, lighting, material, quality, opacity, atomScale, bondScale, colors, hidden, labels, measure, bonds, axes, stereo, cartoonColor, residueLabels, highlight }));
  } catch {
    /* ignore */
  }
};

export const useDisplay = create<DisplayState>((set, get) => {
  const update = (patch: Partial<DisplaySettings>) => {
    set(patch);
    save(get());
  };
  return {
    ...read(),
    renderDpr: null,
    transparent: false,
    set: update,
    setColor: (symbol, color) => {
      const colors = { ...get().colors };
      if (color) colors[symbol] = color;
      else delete colors[symbol];
      update({ colors });
    },
    toggleElement: (symbol, visible) => {
      const hidden = get().hidden;
      const show = visible ?? hidden.includes(symbol);
      update({ hidden: show ? hidden.filter((h) => h !== symbol) : [...hidden, symbol] });
    },
    showOnly: (symbols, present) => update({ hidden: symbols.length ? present.filter((p) => !symbols.includes(p)) : [] }),
    reset: () => update({ ...DEFAULT_DISPLAY }),
  };
});
