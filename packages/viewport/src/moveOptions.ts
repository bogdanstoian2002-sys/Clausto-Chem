import { create } from 'zustand';
import { END_MODES, MOVE_SCOPES, type EndMode, type MoveScope } from '@clausto/core';

/** How moves treat what is attached: the free G/R/S scope, and the two ends of a typed distance/angle/dihedral. */
interface MoveOptions {
  /** What G, R and S take along besides the selected atoms. */
  scope: MoveScope;
  /** What the first and the last picked atom do when a distance, angle or dihedral is typed (or G then B stretches a bond). */
  ends: [EndMode, EndMode];
  setScope: (scope: MoveScope) => void;
  /** Next scope (M during a move). */
  cycleScope: () => MoveScope;
  setEnd: (which: 0 | 1, mode: EndMode) => void;
  /** Atoms to mark in the view as "these would move" (hovering a choice of what moves). Not saved. */
  highlight: number[] | null;
  setHighlight: (atoms: number[] | null) => void;
}

const KEY = 'clausto.moving.v1';

function read(): Pick<MoveOptions, 'scope' | 'ends'> {
  const fallback: Pick<MoveOptions, 'scope' | 'ends'> = { scope: 'atoms', ends: ['attached', 'attached'] };
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!raw) return fallback;
    const v = JSON.parse(raw);
    return {
      scope: MOVE_SCOPES.includes(v.scope) ? v.scope : fallback.scope,
      ends: Array.isArray(v.ends) && v.ends.length === 2 && v.ends.every((e: EndMode) => END_MODES.includes(e)) ? v.ends : fallback.ends,
    };
  } catch {
    return fallback;
  }
}

export const useMoveOptions = create<MoveOptions>((set, get) => {
  const save = () => {
    try {
      const { scope, ends } = get();
      localStorage.setItem(KEY, JSON.stringify({ scope, ends }));
    } catch {
      /* storage blocked: the choice lasts for this session */
    }
  };
  return {
    ...read(),
    highlight: null,
    setHighlight: (highlight) => set({ highlight }),
    setScope: (scope) => (set({ scope }), save()),
    cycleScope: () => {
      const scope = MOVE_SCOPES[(MOVE_SCOPES.indexOf(get().scope) + 1) % MOVE_SCOPES.length];
      set({ scope });
      save();
      return scope;
    },
    setEnd: (which, mode) => {
      const ends = [...get().ends] as [EndMode, EndMode];
      ends[which] = mode;
      set({ ends });
      save();
    },
  };
});
