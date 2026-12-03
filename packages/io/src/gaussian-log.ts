import { parseNboInteractions, type NboInteraction } from './nbo';
import { type Atom, type Molecule, type Vec3, element, moleculeFromAtoms } from '@clausto/core';

export const HARTREE_TO_KCAL = 627.5094740631;
export const HARTREE_TO_KJ = 2625.4996394799;
export const HARTREE_TO_EV = 27.211386245988;

export interface ConvergenceItem {
  value: number;
  threshold: number;
  converged: boolean;
}

export interface LogFrame {
  atoms: Atom[];
  /** SCF energy in Hartree, if one was printed for this geometry. */
  energy?: number;
  /** The SCF method from "E(RB3LYP)", e.g. "RB3LYP" or "RHF". */
  method?: string;
  /** The last post-HF energy printed for this geometry (MP2, MP3, MP4(SDTQ), CCSD, CCSD(T), QCISD...). */
  correlated?: { method: string; energy: number };
  convergence?: { maxForce?: ConvergenceItem; rmsForce?: ConvergenceItem; maxDisplacement?: ConvergenceItem; rmsDisplacement?: ConvergenceItem };
  /** True for a geometry that ends an optimisation ("Optimization completed"), e.g. each point of a relaxed scan. */
  optimized?: boolean;
  /** Which job step (Link1) printed it, from 1. */
  job: number;
}

export interface VibrationalMode {
  frequency: number;
  symmetry: string;
  reducedMass?: number;
  forceConstant?: number;
  irIntensity?: number;
  /** Raman scattering activity in Å⁴/amu, from `freq=raman`. */
  ramanActivity?: number;
  /** VCD rotatory strength in 10⁻⁴⁴ esu²·cm², from `freq=vcd`; its sign is what VCD is about. */
  rotatoryStrength?: number;
  /** Cartesian displacement per atom (normalised as printed). */
  displacements: Vec3[];
}

/** The `Xxx -- a b c` rows under a frequency block, by the field each fills. */
const MODE_FIELD: Record<string, 'reducedMass' | 'forceConstant' | 'irIntensity' | 'ramanActivity' | 'rotatoryStrength'> = {
  'Red. masses': 'reducedMass',
  'Frc consts': 'forceConstant',
  'IR Inten': 'irIntensity',
  'Raman Activ': 'ramanActivity',
  'Rot. str.': 'rotatoryStrength',
};

type NumberKey<T> = { [K in keyof T]-?: T[K] extends number | undefined ? K : never }[keyof T];

export interface Thermochemistry {
  zeroPointCorrection?: number;
  thermalEnergyCorrection?: number;
  enthalpyCorrection?: number;
  gibbsCorrection?: number;
  electronicPlusZPE?: number;
  electronicPlusThermalEnergy?: number;
  electronicPlusEnthalpy?: number;
  electronicPlusGibbs?: number;
  /** The conditions and molecular data Gaussian used, for recomputing the corrections (see thermo.ts). */
  temperature?: number;
  /** atm */
  pressure?: number;
  /** amu */
  molecularMass?: number;
  /** Mass of each atom (amu) as Gaussian used it, isotopes included. */
  atomMasses?: number[];
  symmetryNumber?: number;
  /** Kelvin: three for a non-linear molecule, one for a linear one. */
  rotationalTemperatures?: number[];
  linear?: boolean;
}

/** One point on an IRC reaction path. */
export interface IrcPoint {
  atoms: Atom[];
  /** Reaction coordinate (sqrt(amu)·bohr): negative along the reverse path, 0 at the transition state. */
  coordinate: number;
  /** Energy (Hartree) at this point, when the file gives it. */
  energy?: number;
}

/** One orbital excitation inside an excited state: orbitals numbered from 1, as Gaussian prints them. */
export interface OrbitalTransition {
  from: number;
  to: number;
  /** CI coefficient; its square ×2 (closed shell) is the share of this excitation. */
  coefficient: number;
  /** Beta-spin orbitals (open-shell "5B -> 6B"). */
  beta?: boolean;
  /** A de-excitation line ("6 <- 5"). */
  back?: boolean;
}

/** An excited state from a TD-DFT / CIS / TDA job ("Excited State 1: Singlet-A 4.12 eV 300.6 nm f=0.0123"). */
export interface ExcitedState {
  state: number;
  /** "Singlet-A", "Triplet-B2"… */
  label: string;
  energyEv: number;
  wavelengthNm: number;
  /** Oscillator strength. */
  f: number;
  s2?: number;
  /** ECD rotatory strength in 10⁻⁴⁰ cgs, length (preferred) and velocity gauge; the sign is what ECD is about. */
  rotatoryLength?: number;
  rotatoryVelocity?: number;
  transitions: OrbitalTransition[];
}

/** Isotropic NMR shielding of one atom (ppm), from an NMR job. */
export interface NmrShielding {
  /** Atom index from 0. */
  atom: number;
  element: string;
  isotropic: number;
  anisotropy?: number;
}

/** A scanned coordinate from the ModRedundant input ("B 1 2 S 10 0.1"): atoms from 0. */
export interface ScanCoordinate {
  kind: 'B' | 'A' | 'D';
  atoms: number[];
  steps: number;
  stepSize: number;
}

export type ChargeScheme = 'Mulliken' | 'APT' | 'ESP' | 'Hirshfeld' | 'CM5' | 'NBO';

export interface GaussianLog {
  /**
   * Where these frames came from. A `trajectory` is an XYZ file's frames dressed as a log so that the step
   * slider and the geometry list work on them: it has geometries and perhaps energies, and nothing else,
   * because an XYZ file holds nothing else. Absent means a real Gaussian output.
   */
  kind?: 'trajectory';
  routes: string[];
  title: string;
  charge: number;
  multiplicity: number;
  frames: LogFrame[];
  modes: VibrationalMode[];
  orbitals: { alphaOccupied: number[]; alphaVirtual: number[]; betaOccupied: number[]; betaVirtual: number[] };
  dipole?: { x: number; y: number; z: number; total: number };
  thermo: Thermochemistry;
  /** One entry per job step: true for "Normal termination". */
  terminations: boolean[];
  errors: string[];
  /**
   * For an IRC job: the reaction path in order, reverse end → transition state → forward end. `frames` then
   * holds these same geometries (one per point) instead of every intermediate step in the file.
   */
  irc?: IrcPoint[];
  /** Excited states of the last TD-DFT / CIS block. */
  excited: ExcitedState[];
  /** NMR shieldings of the last NMR block, one per atom. */
  nmr: NmrShielding[];
  /** Atomic charges by scheme (the last table of each), one per atom in file order. */
  charges: Partial<Record<ChargeScheme, number[]>>;
  /** Coordinates scanned by opt=modredundant (relaxed scan), in input order. */
  scans: ScanCoordinate[];
  /** How long the run took, when the file says (a finished job prints it at the end of each step). */
  timing?: RunTiming;
  /** NBO's donor → acceptor interactions (second-order E(2) table) of the last NBO analysis, when pop=nbo ran. */
  nbo?: NboInteraction[];
  /**
   * The lines that say why a run stopped or what it complained about, in the order Gaussian printed them, kept so the
   * diagnosis (see `diagnose`) can read them without the whole file. At most {@link MAX_CLUES}.
   */
  clues: string[];
  /** ⟨S²⟩ of the last SCF of an unrestricted calculation, for the spin-contamination check. */
  spinSquared?: number;
}

/** How many diagnostic lines {@link parseGaussianLog} keeps (a crashing job can repeat one thousands of times). */
export const MAX_CLUES = 60;

/**
 * The lines worth keeping for the diagnosis: how a run stopped, and the complaints Gaussian makes on the way. Kept
 * deliberately narrow, because the parser runs over every line of a file that can be hundreds of megabytes.
 */
const CLUE_PATTERNS: RegExp[] = [
  /^ Error termination/,
  /Convergence failure -- run terminated|Convergence criterion not met/,
  /^ *Optimization stopped|Number of steps exceeded|Maximum number of steps|Wrong number of Negative eigenvalues/,
  /FormBX had a problem|New curvilinear step not converged|Problem with the distance matrix|Linear angle in (Bend|Tors)/,
  /^ Small interatomic distances found|Atoms? too close/,
  /combination of multiplicity .* electrons is impossible/i,
  /Atomic number out of range|not available for|basis sets? .*(unavailable|not found)|Unrecognized basis/i,
  /galloc|could not allocate memory|Out-of-memory|Not enough memory|insufficient memory/i,
  /Erroneous write|No space left|Disk quota|File lengths? .*exceed/i,
  /NtrErr|FileIO|End of file in|Operation on file out of range/,
  /The SCF is confused|Inaccurate quadrature|Density matrix breaking symmetry/,
  /^ *Charge and multiplicity card|Unrecognized layer|QPErr|^ Unknown (center|element|keyword)/i,
  /^ *Warning[!: ]/,
];

const clueKey = (line: string) => line.trim().replace(/\d+(\.\d+)?/g, 'N').slice(0, 120);

/** Run time and resources, from "Job cpu time", "Elapsed time", %nprocshared and the basis set size. */
export interface RunTiming {
  /** "Job cpu time" added up over the job's steps: every core's time together. */
  cpuSeconds: number;
  /** "Elapsed time" (wall clock, Gaussian 16 and later), added up over the steps. */
  wallSeconds?: number;
  /** Cores used (%nprocshared, or "Will use up to N processors"). */
  nproc?: number;
  /** Basis functions of the first step. */
  basisFunctions?: number;
}

/** "0 days  1 hours 23 minutes 4.5 seconds." → seconds. */
function duration(text: string): number | undefined {
  const m = /(\d+)\s+days?\s+(\d+)\s+hours?\s+(\d+)\s+minutes?\s+([\d.]+)\s+seconds?/i.exec(text);
  return m ? +m[1] * 86400 + +m[2] * 3600 + +m[3] * 60 + +m[4] : undefined;
}

function sameGeometry(a: Atom[], b: Atom[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) for (let k = 0; k < 3; k++) if (Math.abs(a[i].position[k] - b[i].position[k]) > 1e-5) return false;
  return true;
}

const num = (s: string) => Number.parseFloat(s.replace(/D/i, 'E'));

/** Parse a Gaussian output (.log / .out) file. Tolerant: it reads what is there and skips the rest. */
export function parseGaussianLog(text: string): GaussianLog {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const log: GaussianLog = {
    routes: [],
    title: '',
    charge: 0,
    multiplicity: 1,
    frames: [],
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
  const clueSeen = new Set<string>();
  let job = 1;
  let sawStandard = false;
  // IRC bookkeeping
  const ircRaw: { path: number; point: number; atoms?: Atom[]; coordinate: number; energy?: number }[] = [];
  let ircJob = 0;
  let ircFirstFrame = -1;
  let chkEnergy: number | undefined;
  let ircSummary: { energy: number; coordinate: number }[] = [];
  // freq=HPModes: 5-decimal displacements printed before the usual 2-decimal table
  const hpModes: { frequency: number; displacements: Vec3[] }[] = [];
  let lastOrientation: 'input' | 'standard' | null = null;
  const thermoKeys: [RegExp, NumberKey<Thermochemistry>][] = [
    [/^ Zero-point correction=\s+(\S+)/, 'zeroPointCorrection'],
    [/^ Thermal correction to Energy=\s+(\S+)/, 'thermalEnergyCorrection'],
    [/^ Thermal correction to Enthalpy=\s+(\S+)/, 'enthalpyCorrection'],
    [/^ Thermal correction to Gibbs Free Energy=\s+(\S+)/, 'gibbsCorrection'],
    [/^ Sum of electronic and zero-point Energies=\s+(\S+)/, 'electronicPlusZPE'],
    [/^ Sum of electronic and thermal Energies=\s+(\S+)/, 'electronicPlusThermalEnergy'],
    [/^ Sum of electronic and thermal Enthalpies=\s+(\S+)/, 'electronicPlusEnthalpy'],
    [/^ Sum of electronic and thermal Free Energies=\s+(\S+)/, 'electronicPlusGibbs'],
  ];

  const timing: RunTiming = { cpuSeconds: 0 };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // run time and resources (several steps, e.g. opt then freq, each print their own)
    if (/^ (Job cpu time|Elapsed time):/.test(line)) {
      const t = duration(line);
      if (t !== undefined) {
        if (line.startsWith(' Job')) timing.cpuSeconds += t;
        else timing.wallSeconds = (timing.wallSeconds ?? 0) + t;
      }
      continue;
    }
    if (timing.nproc === undefined) {
      const p = /^ %nproc(?:shared)?=\s*(\d+)/i.exec(line) ?? /^ Will use up to\s+(\d+) processors/.exec(line);
      if (p) timing.nproc = +p[1];
    }
    if (timing.basisFunctions === undefined) {
      const b = /^\s+(\d+) basis functions,/.exec(line);
      if (b) timing.basisFunctions = +b[1];
    }

    // route section: " #..." between dashed lines, possibly wrapped over several lines
    if (/^ #/.test(line) && /^ -+\s*$/.test(lines[i - 1] ?? '')) {
      let route = line.trim();
      while (i + 1 < lines.length && !/^ -+\s*$/.test(lines[i + 1])) route += lines[++i].replace(/^ /, '');
      log.routes.push(route);
      continue;
    }
    let m = /^ Charge =\s*(-?\d+) Multiplicity =\s*(\d+)/.exec(line);
    if (m) {
      log.charge = +m[1];
      log.multiplicity = +m[2];
      continue;
    }

    m = /^ Point Number:\s+(\d+)\s+Path Number:\s+(\d+)/.exec(line);
    if (m) {
      if (!ircJob) {
        ircJob = job;
        ircFirstFrame = log.frames.findIndex((f) => f.job === job);
      }
      const last = log.frames.at(-1)?.job === job ? log.frames.at(-1) : undefined;
      const pt = { path: +m[2], point: +m[1], coordinate: 0, energy: last?.energy, atoms: last?.atoms };
      // newer Gaussian prints the converged point itself ("CURRENT STRUCTURE"); older versions don't
      let k = i + 1;
      if (/CURRENT STRUCTURE/.test(lines[k] ?? '')) {
        let dashes = 0;
        for (; k < lines.length && dashes < 2; k++) if (/^ -+\s*$/.test(lines[k])) dashes++;
        const atoms: Atom[] = [];
        for (; k < lines.length && !/^ -+\s*$/.test(lines[k]); k++) {
          const p = lines[k].trim().split(/\s+/);
          const z = Number.parseInt(p[1], 10);
          atoms.push({ element: z > 0 ? (element(z)?.symbol ?? 'X') : 'X', position: [num(p[p.length - 3]), num(p[p.length - 2]), num(p[p.length - 1])] });
        }
        if (atoms.length) pt.atoms = atoms;
      }
      for (let q = k; q < Math.min(lines.length, k + 6); q++) {
        const rc = /NET REACTION COORDINATE UP TO THIS POINT =\s+(\S+)/.exec(lines[q]);
        if (rc) {
          pt.coordinate = num(rc[1]);
          break;
        }
      }
      ircRaw.push(pt);
      continue;
    }
    m = /^\s+Energy From Chk =\s+(\S+)/.exec(line);
    if (m) {
      chkEnergy = num(m[1]);
      continue;
    }
    if (/^\s+Summary of reaction path following/.test(line)) {
      ircSummary = [];
      let k = i + 1;
      while (k < lines.length && !/Energy\s+RxCoord/.test(lines[k]) && k < i + 4) k++;
      for (k = k + 1; k < lines.length; k++) {
        const p = lines[k].trim().split(/\s+/);
        if (p.length < 3 || !/^\d+$/.test(p[0])) break;
        ircSummary.push({ energy: num(p[1]), coordinate: num(p[2]) });
      }
      i = k;
      continue;
    }

    const orient = /^\s+(Input|Standard|Z-Matrix) orientation:/.exec(line);
    if (orient) {
      const kind = orient[1] === 'Standard' ? 'standard' : 'input';
      if (kind === 'standard') sawStandard = true;
      const atoms: Atom[] = [];
      let k = i + 5;
      for (; k < lines.length && !/^ -+\s*$/.test(lines[k]); k++) {
        const p = lines[k].trim().split(/\s+/);
        const z = Number.parseInt(p[1], 10);
        const el = z === -1 || z === 0 ? 'X' : (element(z)?.symbol ?? 'X');
        atoms.push({ element: el, position: [num(p[p.length - 3]), num(p[p.length - 2]), num(p[p.length - 1])] });
      }
      i = k;
      // After "Optimization completed" Gaussian reprints the final geometry: don't count it as a new step
      const repeatsDone = (at: number) => {
        const f = log.frames[at];
        return !!f && f.job === job && f.energy !== undefined && sameGeometry(f.atoms, atoms);
      };
      // Gaussian prints Input then Standard orientation for the same step: keep one frame per step
      if (kind === 'standard' && lastOrientation === 'input' && log.frames.length && log.frames[log.frames.length - 1].energy === undefined) {
        if (repeatsDone(log.frames.length - 2)) log.frames.pop();
        else log.frames[log.frames.length - 1] = { atoms, job };
      } else if (kind === 'input' && sawStandard && lastOrientation === 'standard') {
        // NoSymm-free run already uses standard orientation; ignore later input reprints
      } else if (!repeatsDone(log.frames.length - 1)) {
        log.frames.push({ atoms, job });
      }
      lastOrientation = kind;
      continue;
    }

    m = /^ SCF Done:\s+E\((\S+)\)\s+=\s+(\S+)/.exec(line);
    if (m) {
      const f = log.frames[log.frames.length - 1];
      if (f) {
        f.energy = num(m[2]);
        f.method = m[1];
      }
      continue;
    }

    // post-HF energies: attach to the current geometry; the last one printed is the highest level
    const corr = correlatedEnergy(line, log.routes.join(' '));
    if (corr) {
      const f = log.frames[log.frames.length - 1];
      if (f) f.correlated = corr;
      continue;
    }

    // MP2 / CC runs with Density print an orbital table instead of "eigenvalues --" lines
    m = /^ Orbital energies and kinetic energies(?: \((alpha|beta)\))?:/.exec(line);
    if (m) {
      const spin = m[1] === 'beta' ? 'beta' : 'alpha';
      const occ: number[] = [];
      const virt: number[] = [];
      let k = i + 2;
      for (; k < lines.length; k++) {
        const r = /^\s+\d+\s+\(\S*\)--([OV])\s+(-?\d+\.\d+)/.exec(lines[k]);
        if (!r) break;
        (r[1] === 'O' ? occ : virt).push(Number(r[2]));
      }
      const o = log.orbitals;
      if (spin === 'alpha' && !o.alphaOccupied.length && !o.alphaVirtual.length) Object.assign(o, { alphaOccupied: occ, alphaVirtual: virt });
      if (spin === 'beta' && !o.betaOccupied.length && !o.betaVirtual.length) Object.assign(o, { betaOccupied: occ, betaVirtual: virt });
      i = k - 1;
      continue;
    }

    m = /^ (Maximum|RMS)\s+(Force|Displacement)\s+(\S+)\s+(\S+)\s+(YES|NO)/.exec(line);
    if (m) {
      const f = log.frames[log.frames.length - 1];
      if (f) {
        const key = `${m[1] === 'Maximum' ? 'max' : 'rms'}${m[2]}` as 'maxForce';
        f.convergence = { ...f.convergence, [key]: { value: num(m[3]), threshold: num(m[4]), converged: m[5] === 'YES' } };
      }
      continue;
    }

    if (/^ Optimization completed/.test(line)) {
      const f = log.frames[log.frames.length - 1];
      if (f) f.optimized = true;
      continue;
    }

    m = /^ (Alpha|Beta)\s+(occ\.|virt\.) eigenvalues --(.*)$/.exec(line);
    if (m) {
      // a new block of eigenvalues (not continuing the previous line) replaces the earlier list
      if (m[1] === 'Alpha' && m[2] === 'occ.' && !/eigenvalues --/.test(lines[i - 1] ?? '')) {
        log.orbitals = { alphaOccupied: [], alphaVirtual: [], betaOccupied: [], betaVirtual: [] };
      }
      const values = (m[3].match(/-?\d+\.\d+/g) ?? []).map(Number);
      const key = `${m[1].toLowerCase()}${m[2] === 'occ.' ? 'Occupied' : 'Virtual'}` as 'alphaOccupied';
      log.orbitals[key].push(...values);
      continue;
    }

    if (/^ Dipole moment \(field-independent basis, Debye\)/.test(line)) {
      const d = /X=\s*(\S+)\s+Y=\s*(\S+)\s+Z=\s*(\S+)\s+Tot=\s*(\S+)/.exec(lines[i + 1] ?? '');
      if (d) log.dipole = { x: num(d[1]), y: num(d[2]), z: num(d[3]), total: num(d[4]) };
      continue;
    }

    if (/^\s+Frequencies ---/.test(line)) {
      const freqs = line.slice(line.indexOf('---') + 3).trim().split(/\s+/).map(num);
      const block = freqs.map((frequency) => ({ frequency, displacements: [] as Vec3[] }));
      let k = i + 1;
      while (k < lines.length && k < i + 8 && !/^ Coord Atom Element:/.test(lines[k])) k++;
      for (k = k + 1; k < lines.length; k++) {
        const p = lines[k].trim().split(/\s+/);
        if (p.length < 3 + block.length || !/^[123]$/.test(p[0]) || !/^\d+$/.test(p[1])) break;
        const [coord, atom] = [+p[0] - 1, +p[1] - 1];
        block.forEach((mode, c) => {
          mode.displacements[atom] ??= [0, 0, 0];
          mode.displacements[atom][coord] = num(p[3 + c]);
        });
      }
      hpModes.push(...block);
      i = k - 1;
      continue;
    }
    if (/^ Frequencies --/.test(line)) {
      const freqs = line.slice(line.indexOf('--') + 2).trim().split(/\s+/).map(num);
      const syms = (lines[i - 1] ?? '').trim().split(/\s+/);
      const block: VibrationalMode[] = freqs.map((frequency, c) => ({ frequency, symmetry: syms.length === freqs.length ? syms[c] : '', displacements: [] }));
      let k = i + 1;
      for (; k < lines.length; k++) {
        const l = lines[k];
        const kv = /^ (Red\. masses|Frc consts|IR Inten|Raman Activ|Rot\. str\.)\s+--(.*)$/.exec(l);
        if (kv) {
          const vals = kv[2].trim().split(/\s+/).map(num);
          const field = MODE_FIELD[kv[1]];
          vals.forEach((v, c) => block[c] && (block[c][field] = v));
          continue;
        }
        if (/^\s+Atom\s+AN\s+X/.test(l)) {
          for (k = k + 1; k < lines.length; k++) {
            const p = lines[k].trim().split(/\s+/);
            if (p.length < 2 + 3 * block.length || !/^\d+$/.test(p[0])) break;
            block.forEach((mode, c) => mode.displacements.push([num(p[2 + 3 * c]), num(p[3 + 3 * c]), num(p[4 + 3 * c])]));
          }
          break;
        }
        // a truncated file can stop inside the block: end it at the termination line too, so how it ended is still read
        if (/^\s*$/.test(l) || /^ Frequencies --/.test(l) || /^ (Normal|Error) termination/.test(l)) break;
      }
      log.modes.push(...block);
      i = k - 1;
      continue;
    }

    // relaxed scan: "B 1 2 S 10 0.1000", "D 1 2 3 4 S 36 10.0" in the echoed ModRedundant input
    if (/^ The following ModRedundant input section has been read:/.test(line)) {
      let k = i + 1;
      for (; k < lines.length; k++) {
        const r = /^\s*([BAD])\s+((?:\d+\s+){2,4})S\s+(\d+)\s+(-?\d*\.?\d+)/.exec(lines[k]);
        if (r) {
          const atoms = r[2].trim().split(/\s+/).map((x) => +x - 1);
          const kind = r[1] as ScanCoordinate['kind'];
          if (atoms.length === { B: 2, A: 3, D: 4 }[kind]) log.scans.push({ kind, atoms, steps: +r[3], stepSize: num(r[4]) });
          continue;
        }
        if (!/^\s*[BADLXF]\s+[\d\s*]+[A-Z]*/.test(lines[k]) || /^\s*$/.test(lines[k])) break;
      }
      i = k - 1;
      continue;
    }

    // TD-DFT / CIS: a new block replaces the previous one (e.g. one per optimisation step)
    if (/^ Excitation energies and oscillator strengths:/.test(line)) {
      log.excited = [];
      continue;
    }
    m = /^ Excited State\s+(\d+):\s+(\S+)\s+(-?\d+\.\d+) eV\s+(-?\d+\.\d+) nm\s+f=\s*(-?\d+\.\d+)(?:\s+<S\*\*2>=\s*(-?\d+\.\d+))?/.exec(line);
    if (m) {
      const st: ExcitedState = { state: +m[1], label: m[2], energyEv: num(m[3]), wavelengthNm: num(m[4]), f: num(m[5]), transitions: [] };
      if (m[6] !== undefined) st.s2 = num(m[6]);
      let k = i + 1;
      for (; k < lines.length; k++) {
        const t = /^\s+(\d+)([AB]?)\s*(->|<-)\s*(\d+)([AB]?)\s+(-?\d+\.\d+)\s*$/.exec(lines[k]);
        if (!t) break;
        const tr: OrbitalTransition = { from: +t[1], to: +t[4], coefficient: num(t[6]) };
        if (t[2] === 'B') tr.beta = true;
        if (t[3] === '<-') tr.back = true;
        st.transitions.push(tr);
      }
      log.excited.push(st);
      i = k - 1;
      continue;
    }

    // ECD: the rotatory strength tables that follow the excited states, in both gauges. The header names the gauge
    // and the rows are "state XX YY ZZ R" (the velocity table adds an E-M angle), so R is always the fifth number.
    if (/\bstate\b/i.test(line) && /R\((length|velocity)\)/.test(line) && log.excited?.length) {
      const field = /R\(length\)/.test(line) ? 'rotatoryLength' : 'rotatoryVelocity';
      let k = i + 1;
      for (; k < lines.length; k++) {
        const p = lines[k].trim().split(/\s+/);
        if (p.length < 5 || !/^\d+$/.test(p[0]) || !p.slice(1, 5).every((v) => /^-?\d*\.?\d+(?:[eED][-+]?\d+)?$/.test(v))) break;
        const st = log.excited.find((x) => x.state === +p[0]);
        if (st) st[field] = num(p[4]);
      }
      i = k - 1;
      continue;
    }

    // NMR: "  1  C    Isotropic =   50.1234   Anisotropy =   30.1234"
    if (/Magnetic shielding tensor \(ppm\):/.test(line)) {
      log.nmr = [];
      continue;
    }
    m = /^\s+(\d+)\s+([A-Z][a-z]?|X|Bq)\s+Isotropic =\s+(-?\d+\.\d+)(?:\s+Anisotropy =\s+(-?\d+\.\d+))?/.exec(line);
    if (m) {
      const sh: NmrShielding = { atom: +m[1] - 1, element: m[2], isotropic: num(m[3]) };
      if (m[4] !== undefined) sh.anisotropy = num(m[4]);
      log.nmr.push(sh);
      continue;
    }

    // atomic charges: Mulliken / APT / ESP tables ("  1  O   -0.834567"), Hirshfeld + CM5, NBO summary
    m = /^ (Mulliken|APT|ESP) (?:atomic )?charges(?: and spin densities)?:\s*$/.exec(line);
    if (m) {
      const values: number[] = [];
      let k = i + 1;
      if (/^\s+\d+(\s+\d+)?\s*$/.test(lines[k] ?? '')) k++; // the column-number header
      for (; k < lines.length; k++) {
        const c = /^\s+\d+\s+(?:[A-Z][a-z]?|X|Bq)\s+(-?\d+\.\d+)/.exec(lines[k]);
        if (!c) break;
        values.push(num(c[1]));
      }
      if (values.length) log.charges[m[1] as ChargeScheme] = values;
      i = k - 1;
      continue;
    }
    if (/^ Hirshfeld charges, spin densities, dipoles, and CM5 charges/.test(line)) {
      const hirsh: number[] = [];
      const cm5: number[] = [];
      let k = i + 1;
      if (/Q-H/.test(lines[k] ?? '')) k++;
      for (; k < lines.length; k++) {
        const c = /^\s+\d+\s+(?:[A-Z][a-z]?|X|Bq)((?:\s+-?\d+\.\d+){6})\s*$/.exec(lines[k]);
        if (!c) break;
        const v = c[1].trim().split(/\s+/).map(num);
        hirsh.push(v[0]);
        cm5.push(v[5]);
      }
      if (hirsh.length) {
        log.charges.Hirshfeld = hirsh;
        log.charges.CM5 = cm5;
      }
      i = k - 1;
      continue;
    }
    if (/^ Summary of Natural Population Analysis:/.test(line)) {
      const values: number[] = [];
      let k = i + 1;
      while (k < lines.length && k < i + 8 && !/^ -{20,}/.test(lines[k])) k++;
      for (k = k + 1; k < lines.length; k++) {
        const c = /^\s+(?:[A-Z][a-z]?|X|Bq)\s+\d+\s+(-?\d+\.\d+)/.exec(lines[k]);
        if (!c) break;
        values.push(num(c[1]));
      }
      if (values.length) log.charges.NBO = values;
      i = k - 1;
      continue;
    }

    for (const [re, key] of thermoKeys) {
      const t = re.exec(line);
      if (t) log.thermo[key] = num(t[1]);
    }
    if (line.startsWith(' Temperature ') || line.startsWith(' Atom ') || line.startsWith(' Molecular mass') || line.startsWith(' Rotational ') || line.startsWith(' Full point group')) {
      const th = log.thermo;
      let t = /^ Temperature\s+(\S+) Kelvin\.\s+Pressure\s+(\S+) Atm\./.exec(line);
      if (t) {
        // a new thermochemistry section: its masses replace the earlier ones
        th.temperature = num(t[1]);
        th.pressure = num(t[2]);
        th.atomMasses = [];
      } else if ((t = /^ Atom\s+\d+ has atomic number\s+\d+ and mass\s+(\S+)/.exec(line))) (th.atomMasses ??= []).push(num(t[1]));
      else if ((t = /^ Molecular mass:\s+(\S+) amu/.exec(line))) th.molecularMass = num(t[1]);
      else if ((t = /^ Rotational symmetry number\s+(\d+)/.exec(line))) th.symmetryNumber = Number(t[1]);
      else if ((t = /^ Rotational temperatures? \(Kelvin\)\s+(.*)$/.exec(line))) {
        const v = t[1].trim().split(/\s+/).map(Number).filter((x) => Number.isFinite(x));
        if (v.length) th.rotationalTemperatures = v;
        // a linear molecule has one ("Rotational temperature"), or prints asterisks for the missing axis
        th.linear = v.length < 3 || undefined;
      } else if ((t = /^ Full point group\s+(\S+)/.exec(line))) th.linear = /^(D\*H|C\*V)$/i.test(t[1]) || undefined;
    }

    // the lines the diagnosis reads: the first of each kind, so a loop that fails ten thousand times costs nothing
    if (log.clues.length < MAX_CLUES && CLUE_PATTERNS.some((re) => re.test(line))) {
      const key = clueKey(line);
      if (!clueSeen.has(key)) {
        clueSeen.add(key);
        log.clues.push(line.trim());
      }
    }
    // ⟨S²⟩ of the last unrestricted SCF: "<Sx>= 0.0000 <Sy>= 0.0000 <Sz>= 0.5000 <S**2>= 0.7598 S= 0.5064"
    const s2 = /<S\*\*2>=\s*(-?[\d.]+)/.exec(line);
    if (s2) log.spinSquared = Number(s2[1]);

    // Clausto's samples computed with PySCF end with their own line
    if (/^ Normal termination of (Gaussian|PySCF)/.test(line)) log.terminations.push(true);
    if (/^ Error termination/.test(line)) {
      log.terminations.push(false);
      log.errors.push((lines[i - 1] ?? '').trim() || line.trim());
    }
    if (/^ Link1:\s+Proceeding to internal job step/.test(line)) job++;
  }

  // use the high-precision displacements when every printed mode has them
  if (hpModes.length === log.modes.length && hpModes.every((h, k) => Math.abs(h.frequency - log.modes[k].frequency) < 0.01 && h.displacements.length === log.modes[k].displacements.length))
    hpModes.forEach((h, k) => (log.modes[k].displacements = h.displacements));

  if (ircRaw.length) buildIrc(log, ircRaw, ircJob, ircFirstFrame, chkEnergy, ircSummary);

  // title: the text between the first pair of dashed lines after the link summary ("1/18=..."); a file written
  // by another program in this layout may have no link summary, so then look after the route
  let linkIdx = lines.findIndex((l) => /^ 1\/\d/.test(l));
  if (linkIdx < 0) {
    const route = lines.findIndex((l) => /^ #/.test(l));
    if (route >= 0) linkIdx = route + 2;
  }
  if (linkIdx >= 0) {
    for (let k = linkIdx; k < Math.min(lines.length - 2, linkIdx + 40); k++) {
      if (/^ -+\s*$/.test(lines[k]) && /^ -+\s*$/.test(lines[k + 2] ?? '')) {
        log.title = lines[k + 1].trim();
        break;
      }
    }
  }
  if (timing.cpuSeconds > 0) log.timing = timing;
  const nbo = parseNboInteractions(lines);
  if (nbo.length) log.nbo = nbo;
  return log;
}

/** Recognise one line that prints a post-HF total energy. `route` tells CCSD from QCISD. */
export function correlatedEnergy(line: string, route = ''): { method: string; energy: number } | undefined {
  let m = /EUMP2 =\s*(\S+)/.exec(line);
  if (m) return { method: 'MP2', energy: num(m[1]) };
  m = /EUMP3=\s*(\S+)/.exec(line);
  if (m) return { method: 'MP3', energy: num(m[1]) };
  m = /UMP4\((\w+)\)=\s*(\S+)/.exec(line);
  if (m) return { method: `MP4(${m[1]})`, energy: num(m[2]) };
  m = /^ Wavefunction amplitudes converged\. E\(Corr\)=\s*(\S+)/.exec(line);
  if (m) return { method: /QCISD/i.test(route) ? 'QCISD' : /\bCCD\b/i.test(route) ? 'CCD' : 'CCSD', energy: num(m[1]) };
  m = /^ (CCSD\(T\)|QCISD\(T\)|QCISD\(TQ\))=\s*(\S+)/.exec(line);
  if (m) return { method: m[1], energy: num(m[2]) };
  return undefined;
}

/** Put an IRC's points in path order (reverse end, TS, forward end) and make them the log's frames. */
function buildIrc(
  log: GaussianLog,
  raw: { path: number; point: number; atoms?: Atom[]; coordinate: number; energy?: number }[],
  job: number,
  firstFrame: number,
  chkEnergy: number | undefined,
  summary: { energy: number; coordinate: number }[],
) {
  const ts = firstFrame >= 0 ? log.frames[firstFrame] : log.frames.find((f) => f.job === job);
  const points: IrcPoint[] = [];
  if (ts) points.push({ atoms: ts.atoms, coordinate: 0, energy: ts.energy ?? chkEnergy });
  for (const r of raw) {
    if (r.point === 0 || !r.atoms) continue;
    points.push({ atoms: r.atoms, coordinate: r.path === 2 ? -Math.abs(r.coordinate) : Math.abs(r.coordinate), energy: r.energy });
  }
  points.sort((a, b) => a.coordinate - b.coordinate);
  if (points.length < 2) return;
  // the summary table has the converged energies (relative to the TS) in the same order
  const tsE = points.find((p) => p.coordinate === 0)?.energy;
  const rows = [...summary].sort((a, b) => a.coordinate - b.coordinate);
  if (rows.length === points.length && rows.every((r, k) => Math.abs(r.coordinate - points[k].coordinate) < 1e-3)) {
    // only fill gaps: the SCF energies are more precise than the 5-decimal table
    rows.forEach((r, k) => {
      if (points[k].energy !== undefined) return;
      if (Math.abs(r.energy) > 1) points[k].energy = r.energy; // absolute (some versions)
      else if (tsE !== undefined) points[k].energy = tsE + r.energy;
    });
  }
  log.irc = points;
  const method = log.frames.find((f) => f.job === job && f.method)?.method;
  log.frames = [
    ...log.frames.filter((f) => f.job < job),
    ...points.map((p) => ({ atoms: p.atoms, energy: p.energy, job, ...(method && { method }) })),
    ...log.frames.filter((f) => f.job > job),
  ];
}

/** Highest occupied / lowest unoccupied alpha orbital energies (Hartree) and the gap in eV. */
export function frontierOrbitals(log: GaussianLog) {
  const homo = log.orbitals.alphaOccupied.at(-1);
  const lumo = log.orbitals.alphaVirtual[0];
  return { homo, lumo, gapEv: homo !== undefined && lumo !== undefined ? (lumo - homo) * HARTREE_TO_EV : undefined };
}

/** The last SCF energy in the file (Hartree). */
export function finalEnergy(log: GaussianLog): number | undefined {
  for (let k = log.frames.length - 1; k >= 0; k--) if (log.frames[k].energy !== undefined) return log.frames[k].energy;
  return undefined;
}

/**
 * The highest-level energy of the last geometry that has one: a post-HF energy when the job printed one,
 * else the SCF energy. Use it to compare jobs; `finalEnergy` is always the SCF value.
 */
export function bestEnergy(log: GaussianLog): { method: string; energy: number } | undefined {
  for (let k = log.frames.length - 1; k >= 0; k--) {
    const f = log.frames[k];
    if (f.correlated) return f.correlated;
    if (f.energy !== undefined) return { method: f.method ?? 'SCF', energy: f.energy };
  }
  return undefined;
}

/** Build an editable molecule from one frame (default: the last), keeping charge and multiplicity. */
export function moleculeFromLog(log: GaussianLog, frame = log.frames.length - 1): Molecule {
  const f = log.frames[frame];
  if (!f) throw new Error('No geometry found in this Gaussian output');
  const mol = moleculeFromAtoms(f.atoms.map((a) => ({ ...a, position: [...a.position] as Vec3 })), {
    title: log.title || 'From Gaussian output',
    charge: log.charge,
    multiplicity: log.multiplicity,
  });
  return mol;
}
