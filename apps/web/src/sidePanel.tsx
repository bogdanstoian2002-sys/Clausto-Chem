import { create } from 'zustand';
import { PanelRightCloseIcon, PanelRightOpenIcon } from 'lucide-react';
import type { PointerEvent } from 'react';
import { followDrag, readJson, writeJson } from './drag';

/** The Build / Results / Animate panel on the right: its width (null = the usual 340 px, 300 px on small screens) and whether it is hidden. */
interface SidePanelState {
  width: number | null;
  hidden: boolean;
  set: (p: Partial<Pick<SidePanelState, 'width' | 'hidden'>>) => void;
}

const KEY = 'clausto.sidePanel';
export const SIDE_MIN = 260;
/** Leave at least this much of the 3D view. */
const STAGE_MIN = 360;

export const sideMax = () => Math.max(SIDE_MIN, Math.min(1100, (typeof window === 'undefined' ? 1400 : window.innerWidth) - STAGE_MIN));
export const clampSide = (w: number) => Math.round(Math.min(sideMax(), Math.max(SIDE_MIN, w)));

export const useSidePanel = create<SidePanelState>((set, get) => {
  const saved = readJson<{ width?: number | null; hidden?: boolean }>(KEY);
  return {
    width: typeof saved?.width === 'number' && saved.width > 0 ? saved.width : null,
    hidden: saved?.hidden === true,
    set: (p) => {
      set(p);
      const { width, hidden } = get();
      writeJson(KEY, { width, hidden });
    },
  };
});

/** The grid column of the panel, or nothing to keep the stylesheet's (340 px, 300 px below 1024 px wide). */
export function sideColumn(s: { width: number | null; hidden: boolean }): string | undefined {
  if (s.hidden) return '0px';
  if (s.width) return `${clampSide(s.width)}px`;
  return undefined;
}

/** The left edge of the panel: drag to make it wider or narrower, double-click for the usual width. */
export function SideResizeHandle() {
  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const aside = e.currentTarget.parentElement;
    if (!aside) return;
    const w0 = aside.getBoundingClientRect().width;
    document.body.dataset.resizing = '';
    followDrag(
      e,
      (dx) => useSidePanel.getState().set({ width: clampSide(w0 - dx) }),
      () => delete document.body.dataset.resizing,
    );
  };
  return (
    <div
      className="side-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Panel width: drag to resize, double-click for the usual width"
      title="Drag to make the panel wider or narrower · double-click: usual width"
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={() => useSidePanel.getState().set({ width: null })}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const aside = e.currentTarget.parentElement;
        const w = aside?.getBoundingClientRect().width ?? 340;
        useSidePanel.getState().set({ width: clampSide(w + (e.key === 'ArrowLeft' ? 20 : -20)) });
      }}
    />
  );
}

/** In the panel's header: hide the panel (the 3D view takes the room). */
export function HidePanelButton() {
  return (
    <button
      type="button"
      id="hide-panel"
      className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
      onClick={() => useSidePanel.getState().set({ hidden: true })}
      aria-label="Hide the panel"
      title="Hide the panel (the button on the right edge of the view brings it back)"
    >
      <PanelRightCloseIcon className="size-4" />
    </button>
  );
}

/** On the right edge of the 3D view while the panel is hidden: bring it back. */
export function ShowPanelTab() {
  const hidden = useSidePanel((s) => s.hidden);
  if (!hidden) return null;
  return (
    <button
      type="button"
      id="show-panel"
      className="show-panel-tab"
      onClick={() => useSidePanel.getState().set({ hidden: false })}
      aria-label="Show the Build, Results and Animate panel"
      title="Show the Build / Results / Animate panel"
    >
      <PanelRightOpenIcon className="size-4" />
      <span>Panel</span>
    </button>
  );
}
