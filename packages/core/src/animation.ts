import type { Bond, Molecule } from './molecule';
import type { Vec3 } from './vec';

/**
 * An animation as sampled atom positions: frames[k][i] is atom i at times[k] seconds.
 * Every frame has the same atoms in the same order; playback interpolates linearly between frames.
 */
export interface AtomAnimation {
  name: string;
  times: number[];
  frames: Vec3[][];
  /**
   * Bonds that form or break during the animation: every bond of any keyframe, with its visibility
   * (0 = gone, 1 = fully drawn) at each frame. Absent when the bonds never change (then use the molecule's).
   */
  bonds?: AnimatedBond[];
  /** Motion of the whole scene and of the shown surface (an orbital show), sampled at the same times. */
  stage?: StageTrack;
}

/**
 * The whole scene turning like a turntable, and the orbital or density surface growing out of the atoms.
 * The atoms keep their places relative to each other; everything turns together.
 */
export interface StageTrack {
  /** Turn about the vertical (Y) axis through `center`, radians, at each time. */
  spin: number[];
  /** How far the surface has grown out of the atoms, 0 (not there) to 1 (full), at each time. */
  grow: number[];
  center: Vec3;
}

export interface AnimatedBond extends Bond {
  visibility: number[];
}

/** A user keyframe: the whole molecule's positions (and bonds, when recorded) at a moment in time. */
export interface Keyframe {
  time: number;
  positions: Vec3[];
  bonds?: Bond[];
}

const bondKey = (b: Bond) => `${Math.min(b.a, b.b)}-${Math.max(b.a, b.b)}-${b.order}`;

/**
 * Every bond of any keyframe with its visibility per keyframe (1 where that keyframe has it, else 0).
 * A bond whose order changes appears as two entries that cross-fade. Undefined when every keyframe has the same bonds.
 */
export function keyframeBonds(keys: Keyframe[]): AnimatedBond[] | undefined {
  if (keys.length < 2 || keys.some((k) => !k.bonds)) return undefined;
  const all = new Map<string, AnimatedBond>();
  keys.forEach((k, f) => {
    for (const b of k.bonds!) {
      const key = bondKey(b);
      if (!all.has(key)) all.set(key, { a: Math.min(b.a, b.b), b: Math.max(b.a, b.b), order: b.order, visibility: keys.map(() => 0) });
      all.get(key)!.visibility[f] = 1;
    }
  });
  const list = [...all.values()];
  return list.some((b) => b.visibility.some((v) => v < 1)) ? list : undefined;
}

/** Each animated bond's visibility at time t (linear between frames, like the positions). */
export function bondVisibilityAt(anim: AtomAnimation, t: number): number[] {
  const bonds = anim.bonds ?? [];
  const { times } = anim;
  const last = times.length - 1;
  if (t <= times[0]) return bonds.map((b) => b.visibility[0]);
  if (t >= times[last]) return bonds.map((b) => b.visibility[last]);
  let k = 0;
  while (k < last - 1 && times[k + 1] < t) k++;
  const u = (t - times[k]) / (times[k + 1] - times[k] || 1);
  return bonds.map((b) => b.visibility[k] + u * (b.visibility[k + 1] - b.visibility[k]));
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
  const bonds = keyframeBonds(sorted);
  return { name, times: sorted.map((k) => k.time), frames: sorted.map((k) => k.positions.map((p) => [...p] as Vec3)), ...(bonds && { bonds }) };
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

/**
 * The molecule as the animation shows it at time t: atoms moved, and when bonds form or break,
 * the bonds of every keyframe with `fade` set (bonds that are fully gone are left out).
 */
export function poseAt(base: Molecule, anim: AtomAnimation, t: number): Molecule {
  const pos = sampleAnimation(anim, t);
  const atoms = pos.length === base.atoms.length ? base.atoms.map((a, i) => ({ ...a, position: pos[i] })) : base.atoms;
  if (!anim.bonds) return { ...base, atoms };
  const vis = bondVisibilityAt(anim, t);
  const bonds: Bond[] = [];
  anim.bonds.forEach(({ a, b, order }, j) => {
    if (vis[j] > 0.01) bonds.push(vis[j] < 0.99 ? { a, b, order, fade: vis[j] } : { a, b, order });
  });
  return { ...base, atoms, bonds };
}

export const animationDuration = (anim: AtomAnimation) => anim.times[anim.times.length - 1] - anim.times[0];

// ---------- rigid-aware keyframe interpolation ----------
// Straight-line interpolation shrinks a molecule that turns between two keyframes (a water rotating 180°
// collapses through its centre). Instead each group (by default each separate molecule) moves as a rigid body:
// its best-fit rotation (Horn's quaternion method) is slerped and its centre moves in a straight line; whatever
// is left over (bond stretches, bends) is blended linearly, so both keyframes are hit exactly.

type Quat = [number, number, number, number]; // w, x, y, z

/** Eigenvector of the largest eigenvalue of a symmetric 4x4 matrix (Jacobi rotations). */
function topEigenvector(m: number[][]): number[] {
  const a = m.map((r) => [...r]);
  const v: number[][] = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
    if (off < 1e-22) break;
    for (let p = 0; p < 4; p++)
      for (let q = p + 1; q < 4; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 4; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 4; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 4; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (a[i][i] > a[best][best]) best = i;
  return [v[0][best], v[1][best], v[2][best], v[3][best]];
}

/** Rotation (unit quaternion) that best maps centred points `from` onto centred points `to`. */
export function bestFitRotation(from: Vec3[], to: Vec3[]): Quat {
  let sxx = 0, sxy = 0, sxz = 0, syx = 0, syy = 0, syz = 0, szx = 0, szy = 0, szz = 0;
  for (let i = 0; i < from.length; i++) {
    const [ax, ay, az] = from[i];
    const [bx, by, bz] = to[i];
    sxx += ax * bx; sxy += ax * by; sxz += ax * bz;
    syx += ay * bx; syy += ay * by; syz += ay * bz;
    szx += az * bx; szy += az * by; szz += az * bz;
  }
  const n = [
    [sxx + syy + szz, syz - szy, szx - sxz, sxy - syx],
    [syz - szy, sxx - syy - szz, sxy + syx, szx + sxz],
    [szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy],
    [sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz],
  ];
  const q = topEigenvector(n);
  const len = Math.hypot(...q) || 1;
  const out = q.map((x) => x / len) as Quat;
  return out[0] < 0 ? (out.map((x) => -x) as Quat) : out;
}

export function rotateByQuat(q: Quat, v: Vec3): Vec3 {
  const [w, x, y, z] = q;
  // v' = v + 2w(u×v) + 2u×(u×v)
  const cx = y * v[2] - z * v[1];
  const cy = z * v[0] - x * v[2];
  const cz = x * v[1] - y * v[0];
  return [
    v[0] + 2 * (w * cx + y * cz - z * cy),
    v[1] + 2 * (w * cy + z * cx - x * cz),
    v[2] + 2 * (w * cz + x * cy - y * cx),
  ];
}

/** Slerp from identity to q by t. */
function slerpFromIdentity(q: Quat, t: number): Quat {
  const angle = 2 * Math.acos(Math.min(1, Math.max(-1, q[0])));
  const s = Math.sqrt(Math.max(0, 1 - q[0] * q[0]));
  if (s < 1e-9 || angle < 1e-9) return [1, 0, 0, 0];
  const half = (angle * t) / 2;
  const k = Math.sin(half) / s;
  return [Math.cos(half), q[1] * k, q[2] * k, q[3] * k];
}

const centroidOf = (pts: Vec3[]): Vec3 => {
  const c: Vec3 = [0, 0, 0];
  for (const p of pts) for (let k = 0; k < 3; k++) c[k] += p[k] / pts.length;
  return c;
};

/** Positions between keyframes a and b at fraction t, moving each group rigidly (plus a linear residual). */
export function rigidBlend(a: Vec3[], b: Vec3[], groups: number[][], t: number): Vec3[] {
  const out: Vec3[] = a.map((p, i) => [p[0] + t * (b[i][0] - p[0]), p[1] + t * (b[i][1] - p[1]), p[2] + t * (b[i][2] - p[2])]);
  for (const g of groups) {
    if (g.length < 2) continue;
    const A = g.map((i) => a[i]);
    const B = g.map((i) => b[i]);
    const ca = centroidOf(A);
    const cb = centroidOf(B);
    const a0 = A.map((p) => [p[0] - ca[0], p[1] - ca[1], p[2] - ca[2]] as Vec3);
    const b0 = B.map((p) => [p[0] - cb[0], p[1] - cb[1], p[2] - cb[2]] as Vec3);
    const q = bestFitRotation(a0, b0);
    const qt = slerpFromIdentity(q, t);
    const c: Vec3 = [ca[0] + t * (cb[0] - ca[0]), ca[1] + t * (cb[1] - ca[1]), ca[2] + t * (cb[2] - ca[2])];
    g.forEach((atom, k) => {
      const full = rotateByQuat(q, a0[k]);
      const residual: Vec3 = [b0[k][0] - full[0], b0[k][1] - full[1], b0[k][2] - full[2]];
      // rotate the residual along with the body so it stays attached to the right side
      const r = rotateByQuat(qt, rotateByQuat([q[0], -q[1], -q[2], -q[3]], residual));
      const p = rotateByQuat(qt, a0[k]);
      out[atom] = [c[0] + p[0] + t * r[0], c[1] + p[1] + t * r[1], c[2] + p[2] + t * r[2]];
    });
  }
  return out;
}

/**
 * Keyframes sampled at `fps`, with groups (e.g. each separate molecule) turning rigidly between keys
 * instead of shrinking. The result hits every keyframe exactly.
 */
export function rigidKeyframeAnimation(keys: Keyframe[], groups: number[][], opts: { fps?: number; name?: string } = {}): AtomAnimation {
  const base = keyframeAnimation(keys, opts.name);
  const fps = opts.fps ?? 30;
  const times: number[] = [];
  const frames: Vec3[][] = [];
  const vis: number[][] = (base.bonds ?? []).map(() => []);
  const last = base.times.length - 1;
  for (let k = 0; k < last; k++) {
    const t0 = base.times[k];
    const t1 = base.times[k + 1];
    const steps = Math.max(1, Math.round((t1 - t0) * fps));
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      times.push(t0 + u * (t1 - t0));
      frames.push(rigidBlend(base.frames[k], base.frames[k + 1], groups, u));
      base.bonds?.forEach((b, j) => vis[j].push(b.visibility[k] + u * (b.visibility[k + 1] - b.visibility[k])));
    }
  }
  times.push(base.times[last]);
  frames.push(base.frames[last]);
  base.bonds?.forEach((b, j) => vis[j].push(b.visibility[last]));
  const bonds = base.bonds?.map((b, j) => ({ ...b, visibility: vis[j] }));
  return { name: base.name, times, frames, ...(bonds && { bonds }) };
}
