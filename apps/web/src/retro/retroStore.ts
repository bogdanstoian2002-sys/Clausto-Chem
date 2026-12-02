import { create } from 'zustand';
import type { CheckedRoute, RetroRoute } from '@clausto/chem';
import { DEFAULT_RETRO_OPTIONS, type BuiltFiles, type RetroOptions } from './files';

/**
 * The retrosynthesis windows: the questions Claude asks before it draws a route (what to make, ready-to-run or not),
 * and the window that shows the route as a scheme with its files.
 */

const KEY = 'clausto.retro.options';

function remembered(): RetroOptions {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<RetroOptions> | null;
    return { ...DEFAULT_RETRO_OPTIONS, ...(v ?? {}) };
  } catch {
    return { ...DEFAULT_RETRO_OPTIONS };
  }
}

export type Answer = { kind: 'chosen'; options: RetroOptions } | { kind: 'cancelled' };

export interface Shown {
  route: RetroRoute;
  checked: CheckedRoute;
  options: RetroOptions;
  /** The files, once built. */
  built: BuiltFiles | null;
}

interface RetroState {
  /** The questions window: open, who it is for (Claude, or the user changing the options), and the target's name. */
  asking: { by: 'claude' | 'user'; target: string } | null;
  /** The choices as they stand in the questions window (and as last answered). */
  options: RetroOptions;
  /** Claude's last answered question, used when a route is shown without options of its own. */
  answered: RetroOptions | null;
  /** The route window. */
  shown: Shown | null;
  setOptions: (o: Partial<RetroOptions>) => void;
  /** Close the questions window with an answer (or a cancel). */
  answer: (a: Answer) => void;
  show: (s: Shown | null) => void;
}

const waiting = new Set<(a: Answer) => void>();

export const useRetro = create<RetroState>((set, get) => ({
  asking: null,
  options: remembered(),
  answered: null,
  shown: null,
  setOptions: (o) => set({ options: { ...get().options, ...o } }),
  answer: (a) => {
    const by = get().asking?.by;
    if (a.kind === 'chosen') {
      try {
        localStorage.setItem(KEY, JSON.stringify(a.options));
      } catch {
        /* the choice still holds for this session */
      }
      set({ options: a.options, ...(by === 'claude' && { answered: a.options }) });
      // the user changed what the open route comes with: the files are built again for it
      const shown = get().shown;
      if (by === 'user' && shown) set({ shown: { ...shown, options: a.options, built: null } });
    }
    set({ asking: null });
    for (const w of [...waiting]) w(a);
    waiting.clear();
  },
  show: (shown) => set({ shown }),
}));

/**
 * Ask the user, in Clausto, what they want from a retrosynthesis, and wait up to `waitMs` for the answer. An answer
 * still to come after that is not lost: the window stays open, and asking again picks up the same question.
 */
export function askRetroOptions(target: string, waitMs: number): Promise<Answer | 'waiting'> {
  const s = useRetro.getState();
  if (!s.asking || s.asking.by !== 'claude') useRetro.setState({ asking: { by: 'claude', target } });
  return new Promise((resolve) => {
    const done = (a: Answer) => {
      clearTimeout(timer);
      resolve(a);
    };
    const timer = setTimeout(() => {
      waiting.delete(done);
      resolve('waiting');
    }, waitMs);
    waiting.add(done);
  });
}

/** Open the questions window for the user to change what the shown route comes with. */
export const changeRetroOptions = () => useRetro.setState((s) => ({ asking: { by: 'user', target: s.shown?.checked.compounds[s.shown.checked.target].name ?? '' } }));
