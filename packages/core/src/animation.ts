import type { Vec3 } from './vec';

/**
 * An animation as sampled atom positions: frames[k][i] is atom i at times[k] seconds.
 * Every frame has the same atoms in the same order; playback interpolates linearly between frames.
 */
export interface AtomAnimation {
  name: string;
  times: number[];
  frames: Vec3[][];
}

/** A user keyframe: the whole molecule's positions at a moment in time. */
export interface Keyframe {
  time: number;
  positions: Vec3[];
}

/** One period of a normal mode, sin-shaped, as `steps` frames over `period` seconds (the last frame equals the first so it loops cleanly). */
export function vibrationAnimation(base: Vec3[], displacements: Vec3[], amplitude: number, opts: { period?: number; steps?: number; name?: string } = {}): AtomAnimation {
  const period = opts.period ?? 1;
  const steps = Math.max(4, opts.steps ?? 24);
  if (displacements.length !== base.length) throw new Error(`Mode has ${displacements.length} atoms but the molecule has ${base.length}`);
  const times: number[] = [];
  const frames: Vec3[][] = [];
  for (let k = 0; k <= steps; k++) {
    const s = amplitude * Math.sin((2 * Math.PI * k) / steps);
    times.push((period * k) / steps);
    frames.push(base.map((p, i) => [p[0] + s * displacements[i][0], p[1] + s * displacements[i][1], p[2] + s * displacements[i][2]]));
  }
  return { name: opts.name ?? 'Vibration', times, frames };
}

/** Steps of an optimisation (or any trajectory) played one after another, `secondsPerStep` apart. */
export function trajectoryAnimation(steps: Vec3[][], secondsPerStep = 0.25, name = 'Optimisation'): AtomAnimation {
  if (!steps.length) throw new Error('No geometries to animate');
  const n = steps[0].length;
  if (steps.some((s) => s.length !== n)) throw new Error('Every step needs the same number of atoms');
  return { name, times: steps.map((_, k) => k * secondsPerStep), frames: steps.map((s) => s.map((p) => [...p] as Vec3)) };
}

/** User keyframes, sorted by time. Needs at least two, all with the same atom count. */
export function keyframeAnimation(keys: Keyframe[], name = 'Keyframes'): AtomAnimation {
  if (keys.length < 2) throw new Error('Add at least two keyframes');
  const sorted = [...keys].sort((a, b) => a.time - b.time);
  const n = sorted[0].positions.length;
  if (sorted.some((k) => k.positions.length !== n)) throw new Error('The atom count changed between keyframes; keyframes only move atoms');
  return { name, times: sorted.map((k) => k.time), frames: sorted.map((k) => k.positions.map((p) => [...p] as Vec3)) };
}

/** Positions at time t (clamped to the animation's range), linearly interpolated. */
export function sampleAnimation(anim: AtomAnimation, t: number): Vec3[] {
  const { times, frames } = anim;
  if (t <= times[0]) return frames[0];
  const last = times.length - 1;
  if (t >= times[last]) return frames[last];
  let k = 0;
  while (k < last - 1 && times[k + 1] < t) k++;
  const u = (t - times[k]) / (times[k + 1] - times[k] || 1);
  return frames[k].map((p, i) => {
    const q = frames[k + 1][i];
    return [p[0] + u * (q[0] - p[0]), p[1] + u * (q[1] - p[1]), p[2] + u * (q[2] - p[2])];
  });
}

export const animationDuration = (anim: AtomAnimation) => anim.times[anim.times.length - 1] - anim.times[0];
