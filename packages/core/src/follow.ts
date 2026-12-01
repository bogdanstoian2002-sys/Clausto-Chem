/**
 * Following a measurement along a path.
 *
 * An optimization, an IRC, a relaxed scan or an MD trajectory arrives as a list of frames, and the energy against
 * the frame number is only half of what it has to say. The other half is geometric: which bond broke, which one
 * formed, when the ring closed, how far the torsion turned. That question is asked of a path far more often than
 * it is of a single structure, and the only way to answer it by hand is to step through eighty frames writing
 * numbers down.
 *
 * Nothing here needs a bond list: pairs are judged bonded by the covalent-radius rule the rest of the app uses, so
 * it works on frames that were never drawn with bonds.
 */
import { angleDeg, dihedralDeg, distance } from './vec';
import { BOND_TOLERANCE, idealBondLength, type Atom } from './molecule';
import { isDummySymbol } from './elements';
import { changingBonds, type ChangingBond } from './tsguess';

/** A frame of a path: only its atoms matter here. */
export interface Frames {
  atoms: Atom[];
}

export type TrackKind = 'distance' | 'angle' | 'dihedral';

export const TRACK_UNIT: Record<TrackKind, string> = { distance: 'Å', angle: '°', dihedral: '°' };

/** What a set of atoms measures: two a distance, three an angle, four a dihedral. Anything else, nothing. */
export function trackKind(atoms: number[]): TrackKind | null {
  return atoms.length === 2 ? 'distance' : atoms.length === 3 ? 'angle' : atoms.length === 4 ? 'dihedral' : null;
}

/** The measurement of these atoms in one frame, or undefined when the frame does not hold them all. */
export function measureIn(atoms: Atom[], idx: number[]): number | undefined {
  const kind = trackKind(idx);
  if (!kind) return undefined;
  const p = idx.map((i) => atoms[i]?.position);
  if (p.some((x) => !x)) return undefined;
  if (kind === 'distance') return distance(p[0]!, p[1]!);
  if (kind === 'angle') return angleDeg(p[0]!, p[1]!, p[2]!);
  return dihedralDeg(p[0]!, p[1]!, p[2]!, p[3]!);
}

/**
 * One measurement across every frame, aligned to the frames so that a chart's x axis stays the frame number.
 *
 * A dihedral is **unwound**: `dihedralDeg` returns (-180, 180], so a torsion turning steadily through the far side
 * jumps 360° between two frames and the plot comes out with a cliff in the middle of a smooth rotation. Each value
 * is therefore brought within 180° of the one before it, which lets a torsion drive read 0 → 360 as the rotation it
 * is. The first value is left where `dihedralDeg` put it.
 */
export function trackSeries(frames: Frames[], idx: number[]): (number | undefined)[] {
  const raw = frames.map((f) => measureIn(f.atoms, idx));
  if (trackKind(idx) !== 'dihedral') return raw;
  let last: number | undefined;
  return raw.map((v) => {
    if (v === undefined) return undefined;
    if (last !== undefined) v += 360 * Math.round((last - v) / 360);
    last = v;
    return v;
  });
}

export interface PathChange extends ChangingBond {
  /** The distance in Å in every frame, in frame order. */
  series: number[];
  /** The shortest and longest it got anywhere along the path. */
  min: number;
  max: number;
  /**
   * Bonded somewhere in the middle but at neither end: a contact that formed and broke again, which is how a
   * stepwise mechanism with a short-lived intermediate shows up in a path that looks concerted at its two ends.
   */
  transient: boolean;
}

/** How close two elements have to be to count as bonded: the rule the whole app uses. */
export function bondedWithin(e1: string, e2: string): number {
  return isDummySymbol(e1) || isDummySymbol(e2) ? -1 : BOND_TOLERANCE * idealBondLength(e1, e2);
}

/**
 * The bonds that change along the path, longest change first: what actually happened, without being told what to
 * look at.
 *
 * Which pairs to consider is the whole of the problem. Every pair of every frame is N² × frames, which a 2,000-atom
 * trajectory will not survive, and almost all of it is a molecule moving about rather than a bond changing. So the
 * candidates come from three comparisons — the two ends, the start against the middle, and the middle against the
 * end — and only those are then followed through every frame. The two ends alone would miss a bond that forms and
 * breaks again on the way; the middle catches that.
 */
export function pathChanges(frames: Frames[], opts: { minChange?: number; limit?: number } = {}): PathChange[] {
  const n = frames.length;
  if (n < 2) return [];
  const first = frames[0];
  const last = frames[n - 1];
  const mid = frames[Math.floor((n - 1) / 2)];
  if (first.atoms.length !== last.atoms.length) return [];
  const minChange = opts.minChange ?? 0.4;
  const pairs = new Map<string, [number, number]>();
  const gather = (a: Frames, b: Frames) => {
    if (a.atoms.length !== b.atoms.length) return;
    for (const c of changingBonds({ atoms: a.atoms }, { atoms: b.atoms }, { minChange })) pairs.set(`${c.i},${c.j}`, [c.i, c.j]);
  };
  gather(first, last);
  if (mid !== first && mid !== last) {
    gather(first, mid);
    gather(mid, last);
  }
  const out: PathChange[] = [];
  for (const [i, j] of pairs.values()) {
    const cut = bondedWithin(first.atoms[i].element, first.atoms[j].element);
    if (cut < 0) continue;
    const series: number[] = [];
    for (const f of frames) {
      const d = f.atoms[i] && f.atoms[j] ? distance(f.atoms[i].position, f.atoms[j].position) : undefined;
      if (d === undefined) break;
      series.push(d);
    }
    if (series.length !== n) continue;
    const from = series[0];
    const to = series[n - 1];
    const min = Math.min(...series);
    const max = Math.max(...series);
    const bondedBefore = from <= cut;
    const bondedAfter = to <= cut;
    out.push({
      i,
      j,
      from,
      to,
      bondedBefore,
      bondedAfter,
      kind: bondedBefore && !bondedAfter ? 'breaks' : !bondedBefore && bondedAfter ? 'forms' : 'changes',
      series,
      min,
      max,
      transient: !bondedBefore && !bondedAfter && min <= cut,
    });
  }
  // by how far the distance travelled anywhere along the path, not just between the ends: a bond that breaks and
  // comes back is the most interesting thing in a path and its two ends are identical
  out.sort((p, q) => q.max - q.min - (p.max - p.min));
  return opts.limit ? out.slice(0, opts.limit) : out;
}
