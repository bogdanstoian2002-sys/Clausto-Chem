/**
 * What a vibration actually is.
 *
 * A frequency job prints a wavenumber, an intensity and a column of displacements, and leaves the chemistry to the
 * reader: the band at 1720 cm⁻¹ is the carbonyl stretch, the one at 3400 is the O–H, the one at 750 is the
 * out-of-plane bend that says how the ring is substituted. Working that out by hand means playing all 3N−6
 * animations and watching each one. But the displacements say it: push the molecule a little way along the mode
 * and see which bond lengths, angles, torsions and out-of-plane angles change.
 *
 * Two things to know about what comes out:
 *
 * - The coordinates are ranked by ½fΔq² with a standard force constant for each kind (see below), not by how far
 *   they move, because a hydrogen swings furthest and costs least. That makes this a crude potential energy
 *   distribution: crude because the real force constants are in the Hessian, which a `.log` does not print.
 * - The coordinate set is redundant on purpose (every bond, every angle, every torsion about every bond), so the
 *   sizes are given **relative to the largest one in that mode** rather than as shares of a whole, which they
 *   could not honestly be.
 * - The phase of a normal mode is arbitrary: the output could have printed every displacement negated. So two
 *   bonds stretching *together* or *against* each other is real (symmetric vs antisymmetric), but one bond
 *   forming while another breaks is not — a vibration goes both ways. Nothing here says which way a motion runs.
 */
import { angleDeg, add, cross, dihedralDeg, distance, dot, length, normalize, scale, sub, type Vec3 } from './vec';
import { idealBondLength, neighbors, type BondOrder, type Molecule } from './molecule';
import { element, isDummySymbol } from './elements';
import { atomLabel } from './residues';

export type MotionKind = 'stretch' | 'bend' | 'torsion' | 'oop' | 'group';

/** A CH₂ (or NH₂…) moving as a unit: the two hydrogens sliding, swinging or turning together. */
export type GroupMotion = 'rock' | 'wag' | 'twist';

/** One internal coordinate and how much the mode changes it. */
export interface Motion {
  kind: MotionKind;
  /**
   * stretch `[i, j]`; bend `[i, centre, j]`; torsion `[j, k]` (the bond turned about);
   * oop `[centre, moving, b, c]` (the angle between centre→moving and the b–centre–c plane);
   * group `[centre, h1, h2]`.
   */
  atoms: number[];
  group?: GroupMotion;
  /** The change per unit of the mode: Å for a stretch or a group motion, degrees for an angle, torsion or oop. */
  delta: number;
  /** How far the atoms move in this coordinate, in Å — an angle as the arc its ends sweep, so kinds compare. */
  amplitude: number;
  /** ½fΔq² with a standard force constant for this kind of coordinate: how much of the mode this one is. */
  weight: number;
  /** `weight` as a fraction of the largest in this mode: 1 for the largest. */
  rel: number;
}

/** What a mode is, in a few words, with the coordinates and atoms it is worked out from. */
export interface ModeAssignment {
  /** Short enough for a table cell: "C=O stretch", "symmetric CH₃ stretch", "ring deformation". */
  label: string;
  /** The coordinates that change most, largest first. */
  motions: Motion[];
  /** Mass-weighted share of the movement per atom, largest first: this one is a real fraction of the whole mode. */
  movers: { atom: number; share: number }[];
}

/**
 * Force constants of each usual kind of coordinate, right to within a factor: a stretch in mdyn/Å, an angle in
 * mdyn·Å/rad². They are here because how far a coordinate changes is not how much of the mode it is — a hydrogen
 * swings furthest and costs least, and ranking by distance alone calls benzene's 1600 cm⁻¹ band a C–H bend where
 * every textbook calls it the ring stretch. ½fΔq² with these is a crude potential energy distribution: crude
 * because the real force constants are in the Hessian, which a `.log` does not print.
 */
const STRETCH_F: Partial<Record<string, number>> = { '1': 4.8, '1.5': 7, '2': 10, '3': 15.5, dative: 1.5 };
/** X–H stretches, by what the hydrogen is on. */
const XH_STRETCH_F: Partial<Record<string, number>> = { C: 4.9, N: 6.4, O: 7.6, S: 3.9, F: 9.7, Cl: 5.2, Si: 2.9, P: 3.1 };
/** A bond in an aromatic ring, whichever way the Kekulé structure happened to be drawn. */
const AROMATIC_STRETCH_F = 7;
/** How far past a bond length a pair still counts as a contact worth following: a hydrogen bond is about 1.9. */
const CONTACT_TOLERANCE = 2.2;
const BEND_F = 0.75;
/** An H–X–H angle is softer than one between heavy atoms. */
const HXH_BEND_F = 0.5;
const TORSION_F = 0.06;
/** A torsion about a double or aromatic bond is a real barrier, not a free turn. */
const CONJUGATED_TORSION_F = 0.35;
/** Between two conjugated atoms (an aniline's C–N, an amide's), a single bond is stiffer than ethane's. */
const PARTLY_CONJUGATED_TORSION_F = 0.15;
const OOP_F = 0.3;
const GROUP_F = 0.6;

const EPS = 1e-3;
const DEG = Math.PI / 180;
/** An angle this straight has no useful derivative, and a dihedral through one is not defined at all. */
const LINEAR = 175;
/** Above this many atoms the coordinate list is not worth building (and no frequency job is that big). */
export const MODE_ATOM_LIMIT = 600;
/**
 * Above this many atoms, naming every mode is worth skipping: the work goes as the square of the molecule (3N−6
 * modes against about 6N coordinates), so 37 atoms takes 0.1 s and 300 would take seconds, on the thread drawing
 * the panel. A frequency job that big is rare, and the panel is better without a freeze than with a label.
 */
export const MODE_ASSIGN_LIMIT = 120;

const isHydrogen = (symbol: string) => symbol === 'H' || symbol === 'D' || symbol === 'T';

/**
 * How stiff the pair i–j is at the length it actually has. A bond stretched past its own length is softer, by a
 * long way: f falls off about as r⁻⁶ (Badger's rule and the rest of that family), which is what makes a hydrogen
 * bond a hundredth of the covalent O–H it looks like, and the half-made bond at a transition state soft enough
 * for the reaction coordinate to be the lowest motion there is. Without it a contact 1.5 bond lengths long would
 * come out as the stiffest coordinate in the molecule.
 */
function stretchStiffness(ei: string, ej: string, order: BondOrder | undefined, r: number, aromatic: boolean): number {
  const xh = isHydrogen(ei) !== isHydrogen(ej);
  const base = xh ? (XH_STRETCH_F[isHydrogen(ei) ? ej : ei] ?? 5) : aromatic ? AROMATIC_STRETCH_F : (STRETCH_F[String(order ?? 1)] ?? 4.8);
  const ideal = idealBondLength(ei, ej);
  const soft = r > 0 ? (ideal / r) ** 6 : 1;
  return base * Math.min(2, Math.max(0.005, soft));
}

/** The displacements with Σ|d|² = 1, so that amplitudes mean the same thing in every mode. */
function unitDisplacements(d: Vec3[]): Vec3[] | null {
  let n2 = 0;
  for (const v of d) n2 += dot(v, v);
  if (!(n2 > 0)) return null;
  const s = 1 / Math.sqrt(n2);
  return d.map((v) => scale(v, s));
}

/** The Wilson out-of-plane angle: how far centre→a lies out of the b–centre–c plane, in degrees. */
function oopDeg(a: Vec3, centre: Vec3, b: Vec3, c: Vec3): number | null {
  const ua = normalize(sub(a, centre));
  const n = cross(normalize(sub(b, centre)), normalize(sub(c, centre)));
  const s = length(n);
  if (s < 0.1) return null; // b, centre, c nearly in a line: there is no plane to be out of
  return Math.asin(Math.max(-1, Math.min(1, dot(n, ua) / s))) / DEG;
}

/** Distance from atom `i` to the line through `j` and `k`: the arm a torsion turns it on. */
function armFromAxis(p: Vec3[], i: number, j: number, k: number): number {
  const v = sub(p[i]!, p[j]!);
  const u = normalize(sub(p[k]!, p[j]!));
  return length(sub(v, scale(u, dot(v, u))));
}

/** Which atoms lie on a ring: a bond is a ring bond when its ends are still connected without it. */
export function ringAtoms(mol: Molecule): Set<number> {
  const out = new Set<number>();
  const adj = mol.atoms.map<number[]>(() => []);
  for (const b of mol.bonds) {
    adj[b.a]?.push(b.b);
    adj[b.b]?.push(b.a);
  }
  for (const b of mol.bonds) {
    const seen = new Set<number>([b.a]);
    const queue = [b.a];
    let found = false;
    while (queue.length && !found) {
      const x = queue.pop()!;
      for (const y of adj[x] ?? []) {
        if (x === b.a && y === b.b) continue; // the bond itself, once (a double entry would be two bonds)
        if (x === b.b && y === b.a) continue;
        if (seen.has(y)) continue;
        if (y === b.b) {
          found = true;
          break;
        }
        seen.add(y);
        queue.push(y);
      }
    }
    if (found) {
      out.add(b.a);
      out.add(b.b);
    }
  }
  return out;
}

/**
 * One internal coordinate of the molecule: which atoms it measures, how stiff it is, and (for an angular one) the
 * arm that turns its radians into the distance its ends travel. Built once per molecule and measured for every
 * mode, because the list is the expensive part and it is the same for all of them.
 */
type Coord =
  | { kind: 'stretch'; atoms: [number, number]; f: number }
  | { kind: 'bend'; atoms: [number, number, number]; f: number; arm: number }
  | { kind: 'oop'; atoms: [number, number, number, number]; f: number; arm: number }
  | { kind: 'torsion'; atoms: [number, number]; quads: [number, number, number, number][]; f: number; arm: number }
  | { kind: 'group'; atoms: [number, number, number]; group: GroupMotion; frame: Vec3; f: number; arm: number };

const coordCache = new WeakMap<Molecule, Coord[]>();

/** The internal coordinates of a molecule: every bond, close contact, angle, torsion, out-of-plane and CH₂ unit. */
export function modeCoordinates(mol: Molecule): Coord[] {
  const hit = coordCache.get(mol);
  if (hit) return hit;
  const atoms = mol.atoms;
  const out: Coord[] = [];
  if (atoms.length > MODE_ATOM_LIMIT) return out;
  const p = atoms.map((a) => a.position);
  const real = atoms.map((a) => !isDummySymbol(a.element));
  const dist = (i: number, j: number) => distance(p[i]!, p[j]!);
  const nbrs = atoms.map((_, i) => (real[i] ? neighbors(mol, i).filter((j) => real[j]) : []));
  const rings = ringAtoms(mol);
  const piAtom = new Set<number>();
  for (const b of mol.bonds) {
    if (b.order === 2 || b.order === 3 || b.order === 1.5) {
      piAtom.add(b.a);
      piAtom.add(b.b);
    }
  }
  // a ring bond between two atoms that each carry a π bond: one of benzene's six, whichever way the alternating
  // single and double bonds happened to be written down
  const aromaticBond = new Set(mol.bonds.filter((b) => rings.has(b.a) && rings.has(b.b) && piAtom.has(b.a) && piAtom.has(b.b)));
  // a lone pair next to a π system conjugates with it: an aniline's nitrogen, an ester's oxygen
  const conjugated = (i: number) => piAtom.has(i) || (/^[NOS]$/.test(atoms[i]!.element) && nbrs[i]!.some((j) => piAtom.has(j)));

  for (const b of mol.bonds) {
    if (!real[b.a] || !real[b.b]) continue;
    out.push({ kind: 'stretch', atoms: [b.a, b.b], f: stretchStiffness(atoms[b.a]!.element, atoms[b.b]!.element, b.order, dist(b.a, b.b), aromaticBond.has(b)) });
  }

  // pairs too far apart to be bonds but close enough to matter: the bond forming at a transition state, the
  // hydrogen bond in a dimer. Without these the reaction coordinate of a saddle point has nothing to be named by,
  // and the r⁻⁶ softening above is what keeps a long contact from looking like the stiffest thing in the molecule.
  const bonded = new Set(mol.bonds.map((b) => (b.a < b.b ? `${b.a},${b.b}` : `${b.b},${b.a}`)));
  for (let i = 0; i < atoms.length; i++) {
    if (!real[i]) continue;
    for (let j = i + 1; j < atoms.length; j++) {
      if (!real[j] || bonded.has(`${i},${j}`)) continue;
      const r = dist(i, j);
      if (r > CONTACT_TOLERANCE * idealBondLength(atoms[i]!.element, atoms[j]!.element)) continue;
      out.push({ kind: 'stretch', atoms: [i, j], f: stretchStiffness(atoms[i]!.element, atoms[j]!.element, 1, r, false) });
    }
  }

  for (let k = 0; k < atoms.length; k++) {
    const nb = nbrs[k]!;
    for (let x = 0; x < nb.length; x++) {
      for (let y = x + 1; y < nb.length; y++) {
        const i = nb[x]!;
        const j = nb[y]!;
        if (angleDeg(p[i]!, p[k]!, p[j]!) > LINEAR) continue; // no useful derivative through a straight angle
        const bothH = isHydrogen(atoms[i]!.element) && isHydrogen(atoms[j]!.element);
        out.push({ kind: 'bend', atoms: [i, k, j], f: bothH ? HXH_BEND_F : BEND_F, arm: (dist(i, k) + dist(j, k)) / 2 });
      }
    }
    // out-of-plane at a three-coordinate centre: one coordinate per centre, the hydrogen's when there is one,
    // since an aromatic C–H leaving the ring plane and the ring carbon tilting the other way are one motion and
    // the hydrogen is what the band is named after
    if (nb.length === 3) {
      const order = [...nb].sort((a, b) => Number(isHydrogen(atoms[b]!.element)) - Number(isHydrogen(atoms[a]!.element)));
      const [a, b, c] = order as [number, number, number];
      if (oopDeg(p[a]!, p[k]!, p[b]!, p[c]!) !== null) out.push({ kind: 'oop', atoms: [k, a, b, c], f: OOP_F, arm: dist(a, k) });
    }
    // a CH₂ (or NH₂) moving as a unit: the two hydrogens sliding, swinging or turning together
    const hs = nb.filter((i) => isHydrogen(atoms[i]!.element));
    if (hs.length === 2 && nb.length >= 3) {
      const [h1, h2] = hs as [number, number];
      const axis = normalize(sub(p[h2]!, p[h1]!));
      const up = normalize(sub(scale(add(p[h1]!, p[h2]!), 0.5), p[k]!));
      const normal = normalize(cross(axis, up));
      const arm = (dist(k, h1) + dist(k, h2)) / 2;
      out.push({ kind: 'group', group: 'rock', atoms: [k, h1, h2], frame: axis, f: GROUP_F, arm });
      out.push({ kind: 'group', group: 'wag', atoms: [k, h1, h2], frame: normal, f: GROUP_F, arm });
      out.push({ kind: 'group', group: 'twist', atoms: [k, h1, h2], frame: normal, f: GROUP_F, arm });
    }
  }

  // one torsion per bond, as the mean over the dihedrals across it
  for (const b of mol.bonds) {
    const j = b.a;
    const k = b.b;
    if (!real[j] || !real[k]) continue;
    const quads: [number, number, number, number][] = [];
    let arms = 0;
    for (const i of nbrs[j]!.filter((x) => x !== k)) {
      if (angleDeg(p[i]!, p[j]!, p[k]!) > LINEAR) continue;
      for (const l of nbrs[k]!.filter((x) => x !== j)) {
        if (angleDeg(p[j]!, p[k]!, p[l]!) > LINEAR) continue;
        quads.push([i, j, k, l]);
        arms += (armFromAxis(p, i, j, k) + armFromAxis(p, l, k, j)) / 2;
      }
    }
    if (!quads.length) continue;
    const f = aromaticBond.has(b) || b.order === 2 || b.order === 3 ? CONJUGATED_TORSION_F : conjugated(j) && conjugated(k) ? PARTLY_CONJUGATED_TORSION_F : TORSION_F;
    out.push({ kind: 'torsion', atoms: [j, k], quads, f, arm: arms / quads.length });
  }

  coordCache.set(mol, out);
  return out;
}

/** The change in one coordinate per unit of the mode: Å for a stretch or a group motion, degrees for the rest. */
function changeIn(c: Coord, plus: Vec3[], minus: Vec3[], d: Vec3[]): number {
  if (c.kind === 'stretch') {
    const [i, j] = c.atoms;
    return (distance(plus[i]!, plus[j]!) - distance(minus[i]!, minus[j]!)) / (2 * EPS);
  }
  if (c.kind === 'bend') {
    const [i, k, j] = c.atoms;
    return (angleDeg(plus[i]!, plus[k]!, plus[j]!) - angleDeg(minus[i]!, minus[k]!, minus[j]!)) / (2 * EPS);
  }
  if (c.kind === 'oop') {
    const [k, a, b, e] = c.atoms;
    const before = oopDeg(minus[a]!, minus[k]!, minus[b]!, minus[e]!);
    const after = oopDeg(plus[a]!, plus[k]!, plus[b]!, plus[e]!);
    if (before === null || after === null) return 0;
    return (after - before) / (2 * EPS);
  }
  if (c.kind === 'torsion') {
    let sum = 0;
    for (const [i, j, k, l] of c.quads) {
      let dd = dihedralDeg(plus[i]!, plus[j]!, plus[k]!, plus[l]!) - dihedralDeg(minus[i]!, minus[j]!, minus[k]!, minus[l]!);
      dd -= 360 * Math.round(dd / 360); // a dihedral sitting at ±180 would otherwise jump a whole turn
      sum += dd / (2 * EPS);
    }
    return sum / c.quads.length;
  }
  const [k, h1, h2] = c.atoms;
  const e1 = sub(d[h1]!, d[k]!);
  const e2 = sub(d[h2]!, d[k]!);
  // both hydrogens the same way for a rock or a wag, against each other for a twist
  return dot(scale(c.group === 'twist' ? sub(e1, e2) : add(e1, e2), 0.5), c.frame);
}

/**
 * Every internal coordinate the mode changes, largest first.
 *
 * `displacements` are the Cartesian displacements the output prints, one per atom, in the molecule's atom order.
 */
export function modeMotions(mol: Molecule, displacements: Vec3[], opts: { minRel?: number; limit?: number } = {}): Motion[] {
  const { minRel = 0.06, limit = 12 } = opts;
  if (displacements.length !== mol.atoms.length) return [];
  const d = unitDisplacements(displacements);
  if (!d) return [];
  const p = mol.atoms.map((a) => a.position);
  const plus = p.map((q, i) => add(q, scale(d[i]!, EPS)));
  const minus = p.map((q, i) => sub(q, scale(d[i]!, EPS)));
  const out: Motion[] = [];
  for (const c of modeCoordinates(mol)) {
    const delta = changeIn(c, plus, minus, d);
    const angular = c.kind === 'bend' || c.kind === 'oop' || c.kind === 'torsion';
    const amplitude = angular ? Math.abs(delta) * DEG * c.arm : Math.abs(delta);
    if (!Number.isFinite(delta) || !(amplitude > 1e-6)) continue;
    // the coordinate in its own unit for the energy: Å for a stretch, radians for anything that turns
    const q = angular ? delta * DEG : c.kind === 'group' ? delta / c.arm : delta;
    out.push({ kind: c.kind, atoms: [...c.atoms], group: c.kind === 'group' ? c.group : undefined, delta, amplitude, weight: 0.5 * c.f * q * q, rel: 0 });
  }
  out.sort((a, b) => b.weight - a.weight);
  const biggest = out[0]?.weight ?? 0;
  if (!biggest) return [];
  for (const m of out) m.rel = m.weight / biggest;
  return out.filter((m) => m.rel >= minRel).slice(0, limit);
}


/** Where the movement is: the mass-weighted share of each atom, largest first. */
export function moverShares(mol: Molecule, displacements: Vec3[]): { atom: number; share: number }[] {
  const weights = displacements.map((v, i) => {
    const a = mol.atoms[i];
    if (!a || isDummySymbol(a.element)) return 0;
    return (element(a.element)?.mass ?? 0) * dot(v, v);
  });
  const total = weights.reduce((s, w) => s + w, 0);
  if (!(total > 0)) return [];
  return weights
    .map((w, atom) => ({ atom, share: w / total }))
    .filter((x) => x.share > 0.02)
    .sort((a, b) => b.share - a.share);
}

const SUBSCRIPT = ['', '', '₂', '₃', '₄'];

const el = (mol: Molecule, i: number) => mol.atoms[i]?.element ?? '?';
const isH = (mol: Molecule, i: number) => isHydrogen(el(mol, i));
const hydrogensOn = (mol: Molecule, i: number) => neighbors(mol, i).filter((j) => isH(mol, j)).length;

const glyph = (order: BondOrder | undefined) => (order === 2 ? '=' : order === 3 ? '≡' : order === 'dative' ? '→' : '–');

function bondOrderOf(mol: Molecule, i: number, j: number): BondOrder | undefined {
  return mol.bonds.find((b) => (b.a === i && b.b === j) || (b.a === j && b.b === i))?.order;
}

/** "C=O", "C–N", "N–H": carbon first, hydrogen last, otherwise the lighter element first, as chemists write them. */
function pairName(mol: Molecule, i: number, j: number): string {
  const rank = (x: number) => (isH(mol, x) ? 2 : el(mol, x) === 'C' ? 0 : 1);
  const [a, b] = rank(i) !== rank(j) ? (rank(i) < rank(j) ? [i, j] : [j, i]) : (element(el(mol, i))?.z ?? 0) <= (element(el(mol, j))?.z ?? 0) ? [i, j] : [j, i];
  return `${el(mol, a!)}${glyph(bondOrderOf(mol, i, j))}${el(mol, b!)}`;
}

/**
 * "CH₃", "CH₂", "NH₂", or "O–H" for a hydrogen on its own — and for water, whose bands nobody calls OH₂ ones.
 */
function groupName(mol: Molecule, centre: number, nH: number): string {
  const e = el(mol, centre);
  return nH >= 2 && (e === 'C' || e === 'N' || e === 'Si' || e === 'P') ? `${e}H${SUBSCRIPT[Math.min(nH, 4)]}` : `${e}–H`;
}

/** The atom as the rest of the app names it: "C7", or "His57 NE2" in a protein. */
function name(mol: Molecule, i: number): string {
  return atomLabel(mol, i);
}

/** One coordinate, named with its atoms: "C7=O8 stretch", "torsion about C1–N7". */
export function motionLabel(mol: Molecule, m: Motion): string {
  const a = m.atoms;
  if (m.kind === 'stretch') return `${name(mol, a[0]!)}${glyph(bondOrderOf(mol, a[0]!, a[1]!))}${name(mol, a[1]!)} stretch`;
  if (m.kind === 'bend') return `${name(mol, a[0]!)}–${name(mol, a[1]!)}–${name(mol, a[2]!)} bend`;
  if (m.kind === 'torsion') return `torsion about ${name(mol, a[0]!)}–${name(mol, a[1]!)}`;
  if (m.kind === 'oop') return `${name(mol, a[1]!)} out of the plane at ${name(mol, a[0]!)}`;
  return `${groupName(mol, a[0]!, hydrogensOn(mol, a[0]!))} ${m.group} at ${name(mol, a[0]!)}`;
}

/** What to call a mode, from the coordinates it changes. `frequency` only matters for its sign (a saddle point). */
export function nameMotions(mol: Molecule, motions: Motion[], frequency = 0): string {
  if (!motions.length) return 'a motion of the whole molecule';
  const top = motions.filter((m) => m.rel >= 0.3);
  const strong = motions.filter((m) => m.rel >= 0.55);
  const rings = ringAtoms(mol);
  const stretches = strong.filter((m) => m.kind === 'stretch');

  // an imaginary frequency is the reaction coordinate: when one atom is between two others, that is the reaction
  if (frequency < 0) {
    const s0 = motions.find((m) => m.kind === 'stretch' && m.rel >= 0.3);
    const s1 = s0 && motions.find((m) => m !== s0 && m.kind === 'stretch' && m.rel >= 0.1 && m.atoms.some((x) => s0.atoms.includes(x)) && Math.sign(m.delta) !== Math.sign(s0.delta));
    if (s0 && s1) {
      const shared = s0.atoms.find((x) => s1.atoms.includes(x))!;
      const from = s0.atoms.find((x) => x !== shared)!;
      const to = s1.atoms.find((x) => x !== shared)!;
      return `${name(mol, shared)} moving between ${name(mol, from)} and ${name(mol, to)}`;
    }
  }

  const weight: Record<MotionKind, number> = { stretch: 0, bend: 0, torsion: 0, oop: 0, group: 0 };
  for (const m of top) weight[m.kind] += m.weight;
  const kinds = Object.keys(weight) as MotionKind[];
  const biggest = kinds.sort((a, b) => weight[b] - weight[a])[0]!;
  // the name has to agree with the coordinate at the top of the list, or the two read as contradicting each other;
  // another kind takes over only when it clearly outweighs it across all its coordinates
  const leader = motions[0]!.kind;
  const dominant = weight[biggest] >= 1.5 * weight[leader] ? biggest : leader;

  // a CH₂ moving as a unit names itself better than the bends and torsions the same motion also shows up as
  const unit = top.find((m) => m.kind === 'group' && m.rel >= (dominant === 'stretch' ? 0.95 : 0.8));
  if (unit) return `${groupName(mol, unit.atoms[0]!, hydrogensOn(mol, unit.atoms[0]!))} ${unit.group}`;

  if (dominant === 'stretch') {
    const s = stretches.length ? stretches : [motions.find((m) => m.kind === 'stretch')!];
    const m0 = s[0]!;
    const [i, j] = m0.atoms as [number, number];
    if (isH(mol, i) !== isH(mol, j)) {
      const centre = isH(mol, i) ? j : i;
      const together = motions.filter((m) => m.kind === 'stretch' && m.rel >= 0.25 && m.atoms.includes(centre) && m.atoms.some((x) => isH(mol, x)));
      const nH = hydrogensOn(mol, centre);
      if (together.length >= 2) {
        const phase = Math.sign(together[0]!.delta);
        const same = together.every((m) => Math.sign(m.delta) === phase);
        return `${same ? 'symmetric' : 'antisymmetric'} ${groupName(mol, centre, nH)} stretch`;
      }
      const aromatic = rings.has(centre) && mol.bonds.some((b) => (b.a === centre || b.b === centre) && (b.order === 2 || b.order === 1.5));
      return `${aromatic ? 'aromatic ' : ''}${el(mol, centre)}–H stretch`;
    }
    const names = [...new Set(s.map((m) => pairName(mol, m.atoms[0]!, m.atoms[1]!)))];
    const inRing = s.every((m) => m.atoms.every((x) => rings.has(x)));
    if (names.length === 1) return `${inRing ? 'ring ' : ''}${names[0]} stretch`;
    if (inRing) return 'ring stretch';
    if (names.length === 2) return `${names[0]} and ${names[1]} stretch`;
    return 'skeletal stretch';
  }

  if (dominant === 'bend') {
    const bends = strong.filter((m) => m.kind === 'bend');
    const m0 = (bends[0] ?? motions.find((m) => m.kind === 'bend'))!;
    const [i, k, j] = m0.atoms as [number, number, number];
    const nH = hydrogensOn(mol, k);
    if (isH(mol, i) && isH(mol, j)) {
      if (nH >= 3) return `${groupName(mol, k, nH)} bend`;
      // scissoring is what a CH₂ in a chain does; on its own (water, an NH₂ group with nothing else) it is the bend
      return neighbors(mol, k).length <= 2 ? `H–${el(mol, k)}–H bend` : `${groupName(mol, k, 2)} scissor`;
    }
    if (isH(mol, i) || isH(mol, j)) {
      if (nH >= 3) return `${groupName(mol, k, nH)} rock`;
      return `${el(mol, k)}–H ${neighbors(mol, k).length === 3 ? 'in-plane ' : ''}bend`;
    }
    const heavy = bends.filter((m) => !m.atoms.some((x) => isH(mol, x)));
    if (heavy.length >= 3) return heavy.every((m) => m.atoms.every((x) => rings.has(x))) ? 'ring deformation' : 'skeletal bend';
    return `${el(mol, i)}–${el(mol, k)}–${el(mol, j)} bend`;
  }

  if (dominant === 'oop') {
    const m0 = (strong.find((m) => m.kind === 'oop') ?? motions.find((m) => m.kind === 'oop'))!;
    const [k, a] = m0.atoms as [number, number];
    const nH = hydrogensOn(mol, k);
    if (isH(mol, a)) return nH >= 2 ? `${groupName(mol, k, nH)} wag` : `${el(mol, k)}–H out-of-plane bend`;
    return `out-of-plane bend at ${name(mol, k)}`;
  }

  if (dominant === 'torsion') {
    const m0 = (strong.find((m) => m.kind === 'torsion') ?? motions.find((m) => m.kind === 'torsion'))!;
    const [j, k] = m0.atoms as [number, number];
    const methyl = (x: number) => el(mol, x) === 'C' && hydrogensOn(mol, x) === 3;
    if (methyl(j) || methyl(k)) return 'CH₃ torsion';
    if (rings.has(j) && rings.has(k)) return 'ring pucker';
    return `${pairName(mol, j, k)} torsion`;
  }

  const m0 = motions[0]!;
  return `${groupName(mol, m0.atoms[0]!, hydrogensOn(mol, m0.atoms[0]!))} ${m0.group ?? 'motion'}`;
}

/** Everything about one mode: what to call it, which coordinates move, and where the movement is. */
export function assignMode(mol: Molecule, displacements: Vec3[], frequency = 0): ModeAssignment {
  const motions = modeMotions(mol, displacements);
  return { label: nameMotions(mol, motions, frequency), motions, movers: moverShares(mol, displacements) };
}

/** The assignment as a sentence, for under the table. */
export function describeMode(mol: Molecule, a: ModeAssignment): string {
  if (!a.motions.length) return '';
  const parts = a.motions.slice(0, 3).map((m, n) => (n === 0 ? motionLabel(mol, m) : `${motionLabel(mol, m)} at ${Math.round(m.rel * 100)}%`));
  const where = a.movers.filter((x) => x.share >= 0.1).slice(0, 4);
  const sum = where.reduce((s, x) => s + x.share, 0);
  const movers = where.length ? ` ${Math.round(sum * 100)}% of the movement is on ${where.map((x) => name(mol, x.atom)).join(', ')}.` : '';
  return `Changes most: ${parts.join(', then ')}.${movers}`;
}
