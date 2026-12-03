import type { AtomAnimation } from './animation';
import type { Vec3 } from './vec';

/** Smooth start and stop (no jolt when a turn begins or ends). */
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
/** Fast at first, settling gently: a surface swelling into place. */
const easeOut = (x: number) => 1 - (1 - x) ** 3;

export interface OrbitalShowOptions {
  /** Seconds for each full turn (default 4). */
  spinSeconds?: number;
  /** Seconds for the surface to grow out of the atoms (default 2.5). */
  growSeconds?: number;
  /** Pause at the start, between the steps and at the end (default 0.5 s). */
  hold?: number;
  /** Samples per second (default 30). */
  fps?: number;
}

/**
 * An orbital show: the molecule turns a full circle, the orbital (or density) grows out of every atom,
 * then it turns a full circle again with the surface on. Atoms keep their places; the stage track does the motion.
 */
export function orbitalShowAnimation(positions: Vec3[], opts: OrbitalShowOptions = {}): AtomAnimation {
  const spinS = Math.max(0.5, opts.spinSeconds ?? 4);
  const growS = Math.max(0.3, opts.growSeconds ?? 2.5);
  const hold = Math.max(0, opts.hold ?? 0.5);
  const fps = Math.max(4, opts.fps ?? 30);
  // steps: hold, turn, hold, grow, hold, turn, hold
  const marks = [hold, spinS, hold * 0.6, growS, hold, spinS, hold];
  const ends = marks.map((_, k) => marks.slice(0, k + 1).reduce((a, b) => a + b, 0));
  const total = ends[ends.length - 1];
  const part = (t: number, k: number) => Math.min(1, Math.max(0, (t - (ends[k] - marks[k])) / (marks[k] || 1)));
  const n = Math.max(2, Math.round(total * fps) + 1);
  const times: number[] = [];
  const spin: number[] = [];
  const grow: number[] = [];
  for (let k = 0; k < n; k++) {
    const t = (total * k) / (n - 1);
    times.push(t);
    spin.push(2 * Math.PI * (easeInOut(part(t, 1)) + easeInOut(part(t, 5))));
    grow.push(easeOut(part(t, 3)));
  }
  const center: Vec3 = [0, 0, 0];
  for (const p of positions) for (let d = 0; d < 3; d++) center[d] += p[d] / (positions.length || 1);
  const pose = positions.map((p) => [...p] as Vec3);
  return { name: 'Orbital show', times, frames: times.map(() => pose), stage: { spin, grow, center } };
}

/** The stage's turn (radians) and the surface's growth (0…1) at time t, or null for an animation without a stage. */
export function stageAt(anim: AtomAnimation, t: number): { spin: number; grow: number; center: Vec3 } | null {
  const st = anim.stage;
  if (!st) return null;
  const { times } = anim;
  const last = times.length - 1;
  if (t <= times[0]) return { spin: st.spin[0], grow: st.grow[0], center: st.center };
  if (t >= times[last]) return { spin: st.spin[last], grow: st.grow[last], center: st.center };
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const u = (t - times[lo]) / (times[hi] - times[lo] || 1);
  return { spin: st.spin[lo] + u * (st.spin[hi] - st.spin[lo]), grow: st.grow[lo] + u * (st.grow[hi] - st.grow[lo]), center: st.center };
}

/**
 * Where each point of a surface grows from: up to four nearby atoms, weighted by closeness (a smooth blend, so
 * the surface shrinks into the atoms without tearing). `joints` index into `atoms`; the weights add up to 1.
 * The point at growth g is anchor + g·(point − anchor), with anchor = Σ weight·atom (what skinning does too).
 */
export function surfaceAnchors(points: Float32Array, atoms: Vec3[], sigma = 0.6): { joints: Uint16Array; weights: Float32Array } {
  const n = points.length / 3;
  const joints = new Uint16Array(n * 4);
  const weights = new Float32Array(n * 4);
  const best = new Float64Array(4);
  const who = new Int32Array(4);
  for (let v = 0; v < n; v++) {
    const x = points[3 * v];
    const y = points[3 * v + 1];
    const z = points[3 * v + 2];
    best.fill(Infinity);
    who.fill(-1);
    for (let a = 0; a < atoms.length; a++) {
      const p = atoms[a];
      const d = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2;
      if (d >= best[3]) continue;
      let k = 3;
      while (k > 0 && best[k - 1] > d) {
        best[k] = best[k - 1];
        who[k] = who[k - 1];
        k--;
      }
      best[k] = d;
      who[k] = a;
    }
    // weights relative to the nearest atom, so a far-off point still has one
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const w = who[k] < 0 ? 0 : Math.exp(-(best[k] - best[0]) / (sigma * sigma));
      weights[4 * v + k] = w;
      sum += w;
    }
    for (let k = 0; k < 4; k++) {
      weights[4 * v + k] /= sum || 1;
      joints[4 * v + k] = Math.max(0, who[k]);
    }
  }
  return { joints, weights };
}

/** The surface's points at growth g (0…1), from its full-size points and their anchors. */
export function grownPoints(points: Float32Array, atoms: Vec3[], anchors: { joints: Uint16Array; weights: Float32Array }, g: number, out: Float32Array<ArrayBufferLike> = new Float32Array(points.length)): Float32Array<ArrayBufferLike> {
  const { joints, weights } = anchors;
  for (let v = 0; v < points.length / 3; v++) {
    let ax = 0;
    let ay = 0;
    let az = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights[4 * v + k];
      if (!w) continue;
      const p = atoms[joints[4 * v + k]];
      ax += w * p[0];
      ay += w * p[1];
      az += w * p[2];
    }
    out[3 * v] = ax + g * (points[3 * v] - ax);
    out[3 * v + 1] = ay + g * (points[3 * v + 1] - ay);
    out[3 * v + 2] = az + g * (points[3 * v + 2] - az);
  }
  return out;
}
