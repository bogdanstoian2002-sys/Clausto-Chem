import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Molecule } from '@clausto/core';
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
