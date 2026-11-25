import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { sampleAnimation, animationDuration, type AtomAnimation, type Molecule } from '@clausto/core';
import { useEditor } from './store';

/** Animates the selected vibrational mode by displacing atoms along its normal coordinates (1 cycle per second). */
export function ModeAnimator() {
  const base = useRef<{ mol: Molecule; mode: number } | null>(null);
  useFrame(({ clock }) => {
    const { mode, log, modeAmplitude, mol } = useEditor.getState();
    if (mode === null || !log) {
      base.current = null;
      return;
    }
    if (!base.current || base.current.mode !== mode) base.current = { mol, mode };
    const disp = log.modes[mode]?.displacements;
    const b = base.current.mol;
    if (!disp || disp.length !== b.atoms.length) return;
    const s = modeAmplitude * Math.sin(clock.elapsedTime * 2 * Math.PI);
    useEditor.setState({
      mol: { ...b, atoms: b.atoms.map((a, i) => ({ ...a, position: [a.position[0] + s * disp[i][0], a.position[1] + s * disp[i][1], a.position[2] + s * disp[i][2]] })) },
    });
  });
  return null;
}

/** Plays the store's preview animation (keyframes, optimisation or vibration) on a loop. */
export function AnimationPlayer() {
  const state = useRef<{ anim: AtomAnimation; start: number; base: Molecule } | null>(null);
  useFrame(({ clock }) => {
    const { playing, mol } = useEditor.getState();
    if (!playing) {
      state.current = null;
      return;
    }
    if (!state.current || state.current.anim !== playing) state.current = { anim: playing, start: clock.elapsedTime, base: mol };
    const { anim, start, base } = state.current;
    const span = animationDuration(anim) || 1;
    const t = anim.times[0] + ((clock.elapsedTime - start) % (span + 0.4)); // short hold at the end of each loop
    const pos = sampleAnimation(anim, t);
    if (pos.length !== base.atoms.length) return;
    useEditor.setState({ mol: { ...base, atoms: base.atoms.map((a, i) => ({ ...a, position: pos[i] })) } });
  });
  return null;
}
