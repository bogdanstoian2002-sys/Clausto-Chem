import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseGaussianLog } from '../../io/src/gaussian-log';
import { moleculeFromAtoms, type Atom } from './molecule';
import { assignMode, describeMode, modeMotions, moverShares, nameMotions, ringAtoms } from './modes';
import type { Vec3 } from './vec';

const build = (rows: [string, number, number, number][]): Atom[] => rows.map(([element, x, y, z]) => ({ element, position: [x, y, z] as Vec3 }));

const WATER: [string, number, number, number][] = [
  ['O', 0, 0, 0],
  ['H', 0.9572, 0, 0],
  ['H', -0.2396, 0.9266, 0],
];

/** The two O–H unit vectors of the water above, for building its modes by hand. */
const unit = (i: number): Vec3 => {
  const [, x, y] = WATER[i]!;
  const r = Math.hypot(x, y);
  return [x / r, y / r, 0];
};

const log = (f: string) => parseGaussianLog(readFileSync(`apps/web/src/sample-files/${f}`, 'utf8'));

describe('what a vibration is', () => {
  it('calls a two-atom stretch by its bond, double bond and all', () => {
    const mol = moleculeFromAtoms(build([['C', 0, 0, 0], ['O', 1.21, 0, 0]]));
    expect(mol.bonds[0]?.order).toBe(2);
    const motions = modeMotions(mol, [[-1 / Math.SQRT2, 0, 0], [1 / Math.SQRT2, 0, 0]]);
    expect(motions[0]?.kind).toBe('stretch');
    // Σ|d|² = 1 and the two atoms move apart along the bond, so the bond grows by √2 per unit
    expect(motions[0]?.delta).toBeCloseTo(Math.SQRT2, 6);
    expect(assignMode(mol, [[-1 / Math.SQRT2, 0, 0], [1 / Math.SQRT2, 0, 0]]).label).toBe('C=O stretch');
  });

  it("tells water's three modes apart, and does not call its bend a scissor", () => {
    const mol = moleculeFromAtoms(build(WATER));
    const u1 = unit(1);
    const u2 = unit(2);
    const stretch = (phase: number): Vec3[] => [[0, 0, 0], u1, [u2[0] * phase, u2[1] * phase, 0]];
    expect(assignMode(mol, stretch(1)).label).toBe('symmetric O–H stretch');
    expect(assignMode(mol, stretch(-1)).label).toBe('antisymmetric O–H stretch');
    // the bend: each hydrogen moves at right angles to its own bond, the two of them closing the angle
    const bend: Vec3[] = [[0, 0, 0], [-u1[1], u1[0], 0], [u2[1], -u2[0], 0]];
    expect(assignMode(mol, bend).label).toBe('H–O–H bend');
    expect(modeMotions(mol, bend)[0]?.kind).toBe('bend');
  });

  it('is not fooled by the phase, which the output picks arbitrarily', () => {
    const mol = moleculeFromAtoms(build(WATER));
    const u1 = unit(1);
    const d: Vec3[] = [[0, 0, 0], u1, unit(2)];
    const flipped = d.map(([x, y, z]) => [-x, -y, -z] as Vec3);
    expect(assignMode(mol, flipped).label).toBe(assignMode(mol, d).label);
    expect(modeMotions(mol, flipped)[0]?.amplitude).toBeCloseTo(modeMotions(mol, d)[0]!.amplitude, 10);
    expect(modeMotions(mol, flipped)[0]?.delta).toBeCloseTo(-modeMotions(mol, d)[0]!.delta, 10);
  });

  it('follows a hydrogen bond, which is too long to be in the bond list', () => {
    // the donor's O–H points at the acceptor's O, 2.8 Å away: H···O is 1.84 Å, well past any bond
    const mol = moleculeFromAtoms(
      build([
        ['O', 0, 0, 0],
        ['H', 0.9572, 0, 0],
        ['H', -0.2396, 0.9266, 0],
        ['O', 2.8, 0, 0],
        ['H', 3.386, 0.757, 0],
        ['H', 3.386, -0.757, 0],
      ]),
    );
    expect(mol.bonds.some((b) => (b.a === 1 && b.b === 3) || (b.a === 3 && b.b === 1))).toBe(false);
    // the two molecules moving apart along the hydrogen bond
    const apart: Vec3[] = [
      [-0.2, 0, 0],
      [-0.2, 0, 0],
      [-0.2, 0, 0],
      [0.2, 0, 0],
      [0.2, 0, 0],
      [0.2, 0, 0],
    ];
    const contact = modeMotions(mol, apart).find((m) => m.kind === 'stretch' && m.atoms.includes(1) && m.atoms.includes(3));
    expect(contact).toBeDefined();
    // and it is the coordinate the mode is about, not one of the covalent bonds (which do not change at all)
    expect(contact?.rel).toBe(1);
  });

  it('knows which atoms are on a ring', () => {
    const mol = moleculeFromAtoms(log('n-methylaniline-opt-freq.log').frames.at(-1)!.atoms);
    const ring = ringAtoms(mol);
    expect(ring.size).toBe(6);
    expect([...ring].every((i) => mol.atoms[i]?.element === 'C')).toBe(true);
    expect(ring.has(0)).toBe(false); // the methyl carbon
  });

  it('assigns the bands of a real frequency job the way a chemist would', () => {
    const { modes, frames } = log('n-methylaniline-opt-freq.log');
    const mol = moleculeFromAtoms(frames.at(-1)!.atoms);
    const labels = new Map(modes.map((m) => [Math.round(m.frequency), assignMode(mol, m.displacements, m.frequency).label]));
    expect(labels.get(3518)).toBe('N–H stretch'); // the one N–H, highest of the lot
    expect(labels.get(3143)).toBe('aromatic C–H stretch');
    expect(labels.get(3094)).toBe('aromatic C–H stretch');
    expect(labels.get(2895)).toBe('C–H stretch'); // the methyl's, and not an aromatic one
    expect(labels.get(1625)).toContain('ring'); // the aromatic ring stretches, which every textbook draws at 1600
    expect(labels.get(1596)).toContain('ring');
    expect(labels.get(1526)).toBe('N–H in-plane bend');
    expect(labels.get(1467)).toBe('CH₃ bend');
    expect(labels.get(1129)).toBe('CH₃ rock');
    expect(labels.get(1059)).toBe('C–N stretch');
    // 700–900 cm⁻¹ is the out-of-plane C–H region, which is how a substitution pattern is read off a spectrum
    for (const f of [791, 837, 911, 939]) expect(labels.get(f)).toBe('C–H out-of-plane bend');
    expect(labels.get(617)).toBe('ring deformation');
    expect(labels.get(101)).toBe('C–N torsion'); // the whole amine turning against the ring
  });

  it('says what the imaginary frequency of a transition state is doing', () => {
    const { modes, frames } = log('proline-aminoxylation-ts.log');
    const mol = moleculeFromAtoms(frames.at(-1)!.atoms);
    const m = modes[0]!;
    expect(m.frequency).toBeLessThan(0);
    const a = assignMode(mol, m.displacements, m.frequency);
    // the reaction is a hydrogen moving from the one heavy atom to the other, and no direction is claimed: the
    // phase of a mode is arbitrary, and a vibration goes both ways
    expect(a.label).toMatch(/^H\d+ moving between [NO]\d+ and [NO]\d+$/);
    const moved = a.movers[0]!.atom;
    expect(mol.atoms[moved]?.element).toBe('H');
    expect(a.label.startsWith(`H${moved + 1} `)).toBe(true);
    // and the two bonds it is between are the biggest changes in the mode
    expect(a.motions[0]?.kind).toBe('stretch');
    expect(a.motions[1]?.kind).toBe('stretch');
    expect(Math.sign(a.motions[0]!.delta)).not.toBe(Math.sign(a.motions[1]!.delta));
  });

  it('says where the movement is, as a real share of the mode', () => {
    const { modes, frames } = log('n-methylaniline-opt-freq.log');
    const mol = moleculeFromAtoms(frames.at(-1)!.atoms);
    const nh = modes.at(-1)!; // the N–H stretch
    const a = assignMode(mol, nh.displacements, nh.frequency);
    expect(moverShares(mol, nh.displacements).reduce((s, x) => s + x.share, 0)).toBeGreaterThan(0.9);
    expect(mol.atoms[a.movers[0]!.atom]?.element).toBe('H');
    expect(a.movers[0]!.share).toBeGreaterThan(0.5); // a hydrogen on a nitrogen does nearly all of it
    expect(describeMode(mol, a)).toMatch(/^Changes most: N5–H6 stretch\..* movement is on H6/);
  });

  it('has nothing to say about a molecule that is not moving, rather than throwing', () => {
    const mol = moleculeFromAtoms(build(WATER));
    expect(modeMotions(mol, [[0, 0, 0], [0, 0, 0], [0, 0, 0]])).toEqual([]);
    expect(nameMotions(mol, [])).toBe('a motion of the whole molecule');
    expect(assignMode(mol, []).motions).toEqual([]);
  });
});
