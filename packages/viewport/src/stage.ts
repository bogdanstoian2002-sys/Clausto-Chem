import { create } from 'zustand';
import { type AtomAnimation, type Vec3, stageAt } from '@clausto/core';

/** The turn of the whole scene and the growth of the surface while an orbital show plays (at rest: no turn, full surface). */
interface StageState {
  spin: number;
  grow: number;
  center: Vec3;
}

const REST: StageState = { spin: 0, grow: 1, center: [0, 0, 0] };

export const useStage = create<StageState>(() => ({ ...REST }));

/** Put the stage where `anim` has it at time t (back at rest for an animation without a stage). */
export function applyStage(anim: AtomAnimation | null, t: number) {
  const s = anim ? stageAt(anim, t) : null;
  const cur = useStage.getState();
  if (!s) {
    if (cur.spin !== 0 || cur.grow !== 1) useStage.setState({ ...REST });
    return;
  }
  useStage.setState(s);
}

export const resetStage = () => applyStage(null, 0);
