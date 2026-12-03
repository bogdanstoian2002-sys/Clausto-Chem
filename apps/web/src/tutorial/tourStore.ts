import { create } from 'zustand';
import { useEditor } from '@clausto/viewport';
import { RESULT_SAMPLES, openResultSample } from '../samples';
import { useSidePanel } from '../sidePanel';
import { readJson, writeJson } from '../drag';

/**
 * Where the tutorial is: the Tutorials window open or not, the lesson being played and its step (kept between
 * visits), and the steps finished at least once.
 */
interface TourState {
  /** The lesson's card is up. */
  open: boolean;
  /** The Tutorials window (every lesson, with its clip) is up. */
  gallery: boolean;
  /** The lesson being played (a lesson id of lessons.ts). */
  lesson: string | null;
  /** The step of that lesson. */
  index: number;
  /** Steps finished at least once (by id), for the ticks on the lessons. */
  seen: string[];
  set: (p: Partial<Pick<TourState, 'open' | 'gallery' | 'lesson' | 'index' | 'seen'>>) => void;
}

const KEY = 'clausto.tutorial';

export const useTour = create<TourState>((set, get) => {
  const saved = readJson<{ lesson?: string; index?: number; seen?: string[] }>(KEY);
  return {
    open: false,
    gallery: false,
    lesson: typeof saved?.lesson === 'string' ? saved.lesson : null,
    index: typeof saved?.index === 'number' && saved.index >= 0 ? saved.index : 0,
    seen: Array.isArray(saved?.seen) ? saved.seen.filter((x) => typeof x === 'string') : [],
    set: (p) => {
      set(p);
      const { lesson, index, seen } = get();
      writeJson(KEY, { lesson, index, seen });
    },
  };
});

/** Show the Tutorials window: every lesson as a card with its clip. */
export function startTutorial() {
  useTour.getState().set({ gallery: true });
}

/** Play one lesson from its first step (or from a step of it). */
export function startLesson(id: string, index = 0) {
  useTour.getState().set({ gallery: false, open: true, lesson: id, index });
}

/** Wait until `test` is true (checked every 100 ms), at most `ms`; resolves with whether it became true. */
export function waitFor(test: () => boolean, ms = 15000): Promise<boolean> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      let ok = false;
      try {
        ok = test();
      } catch {
        ok = false;
      }
      if (ok) return resolve(true);
      if (Date.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

/** Show the Build, Results or Animate tab of the side panel (and the panel itself if it was hidden). */
export function showSideTab(tab: 'build' | 'results' | 'animate') {
  if (useSidePanel.getState().hidden) useSidePanel.getState().set({ hidden: false });
  window.dispatchEvent(new CustomEvent('clausto:side-tab', { detail: tab }));
}

/** Show a sample output: its tab when it is open already, otherwise open it; resolves once it is shown. */
export async function showSample(file: string): Promise<boolean> {
  const st = useEditor.getState();
  if (st.fileName === file) return true;
  const open = st.tabs.find((t) => t.fileName === file);
  if (open) {
    st.switchTab(open.id);
    return true;
  }
  const sample = RESULT_SAMPLES.find((x) => x.file === file);
  if (!sample) return false;
  openResultSample(sample);
  return waitFor(() => useEditor.getState().fileName === file);
}

/** Click what a selector finds (the first visible match), as if the user had. */
export function press(selector: string): boolean {
  const el = visible(selector);
  if (!el) return false;
  (el as HTMLElement).click();
  return true;
}

/** The first element a selector finds that is on screen (has a size). */
export function visible(selector: string): Element | null {
  for (const el of document.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

/** Choose an option of a <select> the way a user would, so React sees the change. */
export function choose(selector: string, value: string): boolean {
  const el = visible(selector) as HTMLSelectElement | null;
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}
