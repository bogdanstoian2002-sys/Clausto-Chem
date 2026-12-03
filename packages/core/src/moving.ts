import { type Molecule, centroid, neighbors } from './molecule';
import { expandToGroups, groupOf } from './edit';
import { sideOf } from './internal';
import { rotateAtoms, translateAtoms } from './transform';
import { type Vec3, angleDeg, cross, dihedralDeg, distance, dot, length, normalize, perpendicular, scale, sub } from './vec';

/**
 * What a move, rotate or scale takes along (GaussView's "translate atom / translate group"):
 * just the selected atoms, their whole groups (collections), or everything bonded to them.
 */
export type MoveScope = 'atoms' | 'group' | 'attached';
export const MOVE_SCOPES: MoveScope[] = ['atoms', 'group', 'attached'];
export const MOVE_SCOPE_LABEL: Record<MoveScope, string> = { atoms: 'Only the atoms', group: 'Their group', attached: 'Everything attached' };

/**
 * What one end of a distance, angle or dihedral does when you type a new value:
 * stays put, moves alone, moves with its group, or moves with everything attached on its side.
 */
export type EndMode = 'fixed' | 'atom' | 'group' | 'attached';
export const END_MODES: EndMode[] = ['fixed', 'atom', 'group', 'attached'];
export const END_MODE_LABEL: Record<EndMode, string> = { fixed: 'Stays put', atom: 'Moves alone', group: 'Moves with its group', attached: 'Moves with everything attached' };

/** Every atom connected (through bonds) to any of `indices`. */
export function connectedAtoms(mol: Molecule, indices: number[]): number[] {
  const seen = new Set(indices);
  const stack = [...indices];
  while (stack.length) {
    const i = stack.pop()!;
    for (const j of neighbors(mol, i)) if (!seen.has(j)) (seen.add(j), stack.push(j));
  }
  return [...seen].sort((a, b) => a - b);
}

/** The atoms a free move/rotate/scale of `selection` takes along. */
export function scopeAtoms(mol: Molecule, selection: number[], scope: MoveScope): number[] {
  if (scope === 'group') return expandToGroups(mol, selection);
  if (scope === 'attached') return connectedAtoms(mol, selection);
  return [...selection];
}

/** A bond to slide along: `fixed` stays, `moving` (in the selection) slides away from or towards it. */
export interface SlideBond {
  fixed: number;
  moving: number;
}

/**
 * Bonds the selection can slide along (G then B): every bond of a single atom,
 * or the bonds that join a selected piece to the rest of the molecule.
 */
export function slideBonds(mol: Molecule, selection: number[]): SlideBond[] {
  const sel = new Set(selection);
  const out: SlideBond[] = [];
  for (const b of mol.bonds) {
    const ia = sel.has(b.a);
    const ib = sel.has(b.b);
    if (ia && !ib) out.push({ fixed: b.b, moving: b.a });
    else if (ib && !ia) out.push({ fixed: b.a, moving: b.b });
  }
  return out;
}

/** The atoms that slide along `bond` under `scope` (never the fixed end). */
export function slideAtoms(mol: Molecule, selection: number[], bond: SlideBond, scope: MoveScope): number[] {
  let out: number[];
  if (scope === 'attached') out = [...new Set([...selection, ...sideOf(mol, bond.fixed, bond.moving)])];
  else if (scope === 'group') out = expandToGroups(mol, selection);
  else out = [...selection];
  return out.filter((i) => i !== bond.fixed);
}

/** The two selected atoms when they are bonded to each other, else null. */
export function selectedBond(mol: Molecule, selection: number[]): [number, number] | null {
  if (selection.length !== 2) return null;
  const [a, b] = selection;
  return mol.bonds.some((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a)) ? [a, b] : null;
}

/** What the pieces of a spread-apart scale are: each side of a selected pair, the user's groups, or whole molecules. */
export type PieceKind = 'sides' | 'groups' | 'molecules';

/**
 * The pieces S (scale) pushes apart or pulls together while each keeps its own shape, so two molecules can be
 * spread out without making groups first. Two selected atoms give the two sides: everything attached to each
 * (for a bond, its two halves; for atoms in separate molecules, the two molecules), whatever the groups say.
 * Otherwise the selection's groups (when what moves is "their group"), or the separate molecules it touches.
 * Null when that leaves a single piece: then S scales the atoms as usual.
 */
export function rigidPieces(mol: Molecule, selection: number[], scope: MoveScope): { kind: PieceKind; pieces: number[][] } | null {
  const sel = [...new Set(selection)];
  if (sel.length < 2) return null;
  if (sel.length === 2) {
    const [a, b] = sel;
    const A = sideOf(mol, b, a);
    // in a ring (or two atoms of one molecule that are not bonded) the sides overlap: no clean split
    if (!A.includes(b)) {
      const B = sideOf(mol, a, b);
      if (!B.some((i) => A.includes(i)) && (A.length > 1 || B.length > 1)) return { kind: 'sides', pieces: [A, B] };
    }
    return null;
  }
  if (scope === 'group' && mol.groups.length) {
    const seen = new Map<string, number[]>();
    for (const i of sel) {
      const g = groupOf(mol, i);
      const key = g >= 0 ? `g${g}` : `a${i}`;
      if (!seen.has(key)) seen.set(key, g >= 0 ? [...mol.groups[g].atoms] : [i]);
    }
    const pieces = [...seen.values()];
    return pieces.length > 1 && pieces.some((p) => p.length > 1) ? { kind: 'groups', pieces } : null;
  }
  const done = new Set<number>();
  const pieces: number[][] = [];
  for (const i of sel) {
    if (done.has(i)) continue;
    const piece = connectedAtoms(mol, [i]);
    piece.forEach((j) => done.add(j));
    pieces.push(piece);
  }
  return pieces.length > 1 ? { kind: 'molecules', pieces } : null;
}

/**
 * Scale the gaps between rigid pieces about `center`: each piece moves as a whole, so that the middle of its
 * selected atoms scales by `factor` (along `axis` only, when given). Bond lengths and angles inside each piece stay.
 */
export function scalePieces(mol: Molecule, pieces: number[][], selection: number[], center: Vec3, factor: number, axis?: Vec3): Molecule {
  const sel = new Set(selection);
  const u = axis ? normalize(axis) : null;
  let m = mol;
  for (const piece of pieces) {
    const own = piece.filter((i) => sel.has(i));
    let d = sub(centroid(mol.atoms, own.length ? own : piece), center);
    if (u) d = scale(u, dot(d, u));
    m = translateAtoms(m, piece, scale(d, factor - 1));
  }
  return m;
}

/** Two selected atoms that are not bonded but sit in separate molecules (G then B pulls the molecules apart). */
export function separatePair(mol: Molecule, selection: number[]): [number, number] | null {
  if (selection.length !== 2 || selectedBond(mol, selection)) return null;
  const [a, b] = selection;
  return connectedAtoms(mol, [a]).includes(b) ? null : [a, b];
}

function endSet(mol: Molecule, mode: EndMode, end: number, attached: number[], keep: number[]): number[] {
  if (mode === 'fixed') return [];
  if (mode === 'atom') return [end];
  const g = groupOf(mol, end);
  const base = mode === 'attached' ? attached : g >= 0 ? mol.groups[g].atoms : [end];
  const out = base.filter((i) => !keep.includes(i));
  if (!out.includes(end)) out.push(end);
  return out;
}

/** Atoms both ends would take along stay where they are (moving them twice would undo the change). */
function split(A: number[], B: number[]): [number[], number[]] {
  const inA = new Set(A);
  const common = new Set(B.filter((i) => inA.has(i)));
  return [A.filter((i) => !common.has(i)), B.filter((i) => !common.has(i))];
}

/** Share of the change each end takes: half each when both move, all of it when only one does. */
function shares(A: number[], B: number[]): [number, number] {
  if (A.length && B.length) return [0.5, 0.5];
  return [A.length ? 1 : 0, B.length ? 1 : 0];
}

/** Which atoms move for each end of a distance (2 atoms), angle (3) or dihedral (4). */
export function endAtoms(mol: Molecule, atoms: number[], modes: [EndMode, EndMode]): [number[], number[]] {
  const n = atoms.length;
  const first = atoms[0];
  const last = atoms[n - 1];
  let A: number[];
  let B: number[];
  if (n === 2) {
    A = endSet(mol, modes[0], first, sideOf(mol, last, first), [last]);
    B = endSet(mol, modes[1], last, sideOf(mol, first, last), [first]);
  } else if (n === 3) {
    const [, b] = atoms;
    A = endSet(mol, modes[0], first, sideOf(mol, b, first), [b, last]);
    B = endSet(mol, modes[1], last, sideOf(mol, b, last), [b, first]);
  } else {
    const [, b, c] = atoms;
    // a dihedral turns about the middle bond: each end takes its whole side of it along (or just itself in a ring)
    const sideA = sideOf(mol, c, b).filter((i) => i !== b);
    const sideD = sideOf(mol, b, c).filter((i) => i !== c);
    A = endSet(mol, modes[0], first, sideA.includes(first) ? sideA : [first], [b, c, last]);
    B = endSet(mol, modes[1], last, sideD.includes(last) ? sideD : [last], [b, c, first]);
  }
  return split(A, B);
}

/** The current distance (Å), angle or dihedral (degrees) of 2, 3 or 4 atoms. */
export function internalValue(mol: Molecule, atoms: number[]): number {
  const p = atoms.map((i) => mol.atoms[i].position);
  if (p.length === 2) return distance(p[0], p[1]);
  if (p.length === 3) return angleDeg(p[0], p[1], p[2]);
  return dihedralDeg(p[0], p[1], p[2], p[3]);
}

/**
 * Set a distance (2 atoms), angle (3) or dihedral (4) to `value`, moving each end as `modes` says.
 * When both ends move they share the change: a bond shrinks towards its middle from both sides.
 * Returns the molecule unchanged when both ends stay put.
 */
export function setInternalCoordinate(mol: Molecule, atoms: number[], value: number, modes: [EndMode, EndMode]): Molecule {
  if (atoms.length < 2 || atoms.length > 4 || !Number.isFinite(value)) return mol;
  const [A, B] = endAtoms(mol, atoms, modes);
  const [sa, sb] = shares(A, B);
  if (!sa && !sb) return mol;
  const p = atoms.map((i) => mol.atoms[i].position);
  if (atoms.length === 2) {
    const cur = distance(p[0], p[1]);
    if (cur < 1e-9 || value <= 0) return mol;
    const u = normalize(sub(p[1], p[0]));
    const d = value - cur;
    let m = mol;
    if (sa) m = translateAtoms(m, A, scale(u, -d * sa));
    if (sb) m = translateAtoms(m, B, scale(u, d * sb));
    return m;
  }
  if (atoms.length === 3) {
    const u = sub(p[0], p[1]);
    const v = sub(p[2], p[1]);
    let axis: Vec3 = cross(u, v);
    if (length(axis) < 1e-8) axis = perpendicular(u);
    const delta = ((value - angleDeg(p[0], p[1], p[2])) * Math.PI) / 180;
    let m = mol;
    if (sa) m = rotateAtoms(m, A, p[1], axis, -delta * sa);
    if (sb) m = rotateAtoms(m, B, p[1], axis, delta * sb);
    return m;
  }
  let delta = value - dihedralDeg(p[0], p[1], p[2], p[3]);
  delta = ((((delta + 180) % 360) + 360) % 360) - 180;
  const rad = (delta * Math.PI) / 180;
  const axis = sub(p[2], p[1]);
  let m = mol;
  if (sa) m = rotateAtoms(m, A, p[1], axis, -rad * sa);
  if (sb) m = rotateAtoms(m, B, p[2], axis, rad * sb);
  return m;
}
