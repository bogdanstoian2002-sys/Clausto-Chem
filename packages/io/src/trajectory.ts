import type { Atom } from '@clausto/core';
import type { GaussianLog, LogFrame } from './gaussian-log';
import { parseXyzFrames, type XyzFrame } from './xyz';

/**
 * An XYZ file with more than one frame in it.
 *
 * Clausto has read multi-frame XYZ since the beginning and then thrown all but the first frame away, which is
 * the worst way to be wrong: an ORCA optimization's `_trj.xyz`, an xtb path, an MD snapshot file and a
 * conformer set all open silently showing the first structure, with nothing to say the rest was dropped.
 *
 * Two different files look the same from the outside:
 *
 * - **A path**: one molecule moving, frame by frame. Every frame has the same atoms in the same order, and the
 *   frames belong on a slider.
 * - **A set**: different structures that happen to share a file. They belong in separate tabs.
 *
 * Nothing in the format says which, and a conformer set is a set whose frames also share their atoms, so the
 * reader treats a same-atoms file as a path and the app offers to split it instead. What it does not do is
 * guess silently.
 *
 * Most programs put the energy on the comment line, each in its own words, so the energy is read where it can
 * be and left alone where it cannot. A unit is converted to Hartree, so the plot has one scale.
 */

export type EnergyUnit = 'hartree' | 'ev' | 'kcal' | 'kj';

/** Hartree per unit: CODATA 2018 for the electronvolt, the thermochemical calorie for kcal/mol. */
const PER_HARTREE: Record<EnergyUnit, number> = { hartree: 1, ev: 27.211386245988, kcal: 627.5094740631, kj: 2625.4996394799 };

export interface TrajectoryEnergy {
  value: number;
  unit: EnergyUnit;
  /** The same energy in Hartree, whatever it was written in. */
  hartree: number;
}

/**
 * The energy a comment line carries, if any. Programs write it as `E -76.02`, `energy: -76.02`, `E= -76.02`
 * or as nothing but the number; a named unit is taken at its word and converted.
 */
export function commentEnergy(comment: string): TrajectoryEnergy | null {
  const text = comment.trim();
  if (!text) return null;
  const num = String.raw`([-+]?\d+(?:\.\d+)?(?:[eEdD][-+]?\d+)?)`;
  const unitOf = (u: string | undefined): EnergyUnit => {
    const t = (u ?? '').toLowerCase();
    if (t.startsWith('ev')) return 'ev';
    if (t.startsWith('kcal')) return 'kcal';
    if (t.startsWith('kj')) return 'kj';
    return 'hartree';
  };
  // "E -76.02", "energy: -76.02", "E= -76.02 eV", "Etot = -76.02 Hartree"
  const named = new RegExp(String.raw`\b(?:e|e_?tot|energy|etot|scf\s*energy)\b\s*[:=]?\s*${num}\s*(eV|kcal(?:/mol)?|kJ(?:/mol)?|hartree|a\.u\.|au)?`, 'i').exec(text);
  // or a comment that is only a number, which is what a bare trajectory writes
  const bare = new RegExp(String.raw`^${num}$`).exec(text);
  const m = named ?? bare;
  if (!m) return null;
  const value = Number(m[1].replace(/[dD]/, 'e'));
  if (!Number.isFinite(value)) return null;
  const unit = unitOf(named ? m[2] : undefined);
  return { value, unit, hartree: value / PER_HARTREE[unit] };
}

export interface Trajectory {
  frames: XyzFrame[];
  /** One per frame, in Hartree; undefined where the comment carried no energy. */
  energies: (number | undefined)[];
  /** The unit the file wrote them in, when it said. */
  unit: EnergyUnit | null;
  /** Every frame has the same atoms in the same order: the frames can be one molecule moving. */
  samePath: boolean;
  notes: string[];
}

const signature = (atoms: Atom[]) => atoms.map((a) => a.element).join(' ');

/** What is actually in a multi-frame XYZ: the frames, their energies, and whether they can be one path. */
export function readTrajectory(text: string): Trajectory {
  const frames = parseXyzFrames(text);
  const first = signature(frames[0].atoms);
  const samePath = frames.length > 1 && frames.every((f) => signature(f.atoms) === first);
  const found = frames.map((f) => commentEnergy(f.comment));
  const energies = found.map((e) => e?.hartree);
  const unit = found.find((e) => e)?.unit ?? null;
  const withEnergy = energies.filter((e) => e !== undefined).length;
  const notes: string[] = [];

  if (frames.length === 1) notes.push('One structure in the file.');
  else if (samePath) notes.push(`${frames.length} frames, all with the same ${frames[0].atoms.length} atoms in the same order, so they can be read as one molecule moving.`);
  else
    notes.push(
      `${frames.length} frames, and they do not all hold the same atoms, so this is a set of different structures rather than one path. Each belongs in its own tab.`,
    );

  if (withEnergy === frames.length && frames.length > 1) {
    notes.push(unit && unit !== 'hartree' ? `Every frame's comment carries an energy in ${unitName(unit)}, converted to Hartree so the plot has one scale.` : "Every frame's comment carries an energy.");
  } else if (withEnergy) notes.push(`${withEnergy} of the ${frames.length} comment lines carry an energy; the rest have none, so those steps have no point on the plot.`);
  else if (frames.length > 1) notes.push('No energies: an XYZ comment line is free text, and this file does not put one there. The geometries are all there is.');

  return { frames, energies, unit, samePath, notes };
}

const unitName = (u: EnergyUnit) => ({ hartree: 'Hartree', ev: 'electronvolts', kcal: 'kcal/mol', kj: 'kJ/mol' })[u];

/**
 * A trajectory dressed as a Gaussian log, so the step slider, the geometry list and the energy plot work on
 * it. Everything a log would have and an XYZ cannot — frequencies, thermochemistry, orbitals, charges — is
 * empty rather than invented, and `kind` says why.
 */
export function logFromTrajectory(traj: Trajectory, title: string): GaussianLog {
  const frames: LogFrame[] = traj.frames.map((f, i) => ({ atoms: f.atoms, energy: traj.energies[i], job: 1 }));
  return {
    kind: 'trajectory',
    routes: [],
    title,
    charge: 0,
    multiplicity: 1,
    frames,
    modes: [],
    orbitals: { alphaOccupied: [], alphaVirtual: [], betaOccupied: [], betaVirtual: [] },
    thermo: {},
    terminations: [],
    errors: [],
    excited: [],
    nmr: [],
    charges: {},
    scans: [],
    clues: [],
  };
}

/**
 * Whether this is an ORCA output rather than a Gaussian one. Both are called `.out`, and handing an ORCA file
 * to a Gaussian reader produces a puzzling complaint instead of a useful one.
 */
export function looksLikeOrcaOutput(text: string): boolean {
  const head = text.slice(0, 20000);
  if (/\bGaussian\s*(\d\d|,\s*Inc)/i.test(head)) return false;
  // the banner it prints as spaced capitals, and the line everybody greps for
  return /\bO\s+R\s+C\s+A\b/.test(head) || /FINAL SINGLE POINT ENERGY|ORCA TERMINATED NORMALLY/i.test(head);
}
