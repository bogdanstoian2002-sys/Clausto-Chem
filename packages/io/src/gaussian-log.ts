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
  /** Cartesian displacement per atom (normalised as printed). */
  displacements: Vec3[];
}

export interface Thermochemistry {
  zeroPointCorrection?: number;
  thermalEnergyCorrection?: number;
  enthalpyCorrection?: number;
  gibbsCorrection?: number;
  electronicPlusZPE?: number;
  electronicPlusThermalEnergy?: number;
  electronicPlusEnthalpy?: number;
  electronicPlusGibbs?: number;
}

export interface GaussianLog {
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
  };
  let job = 1;
  let sawStandard = false;
  let lastOrientation: 'input' | 'standard' | null = null;
  const thermoKeys: [RegExp, keyof Thermochemistry][] = [
    [/^ Zero-point correction=\s+(\S+)/, 'zeroPointCorrection'],
    [/^ Thermal correction to Energy=\s+(\S+)/, 'thermalEnergyCorrection'],
    [/^ Thermal correction to Enthalpy=\s+(\S+)/, 'enthalpyCorrection'],
    [/^ Thermal correction to Gibbs Free Energy=\s+(\S+)/, 'gibbsCorrection'],
    [/^ Sum of electronic and zero-point Energies=\s+(\S+)/, 'electronicPlusZPE'],
    [/^ Sum of electronic and thermal Energies=\s+(\S+)/, 'electronicPlusThermalEnergy'],
    [/^ Sum of electronic and thermal Enthalpies=\s+(\S+)/, 'electronicPlusEnthalpy'],
    [/^ Sum of electronic and thermal Free Energies=\s+(\S+)/, 'electronicPlusGibbs'],
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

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

    if (/^ Frequencies --/.test(line)) {
      const freqs = line.slice(line.indexOf('--') + 2).trim().split(/\s+/).map(num);
      const syms = (lines[i - 1] ?? '').trim().split(/\s+/);
      const block: VibrationalMode[] = freqs.map((frequency, c) => ({ frequency, symmetry: syms.length === freqs.length ? syms[c] : '', displacements: [] }));
      let k = i + 1;
      for (; k < lines.length; k++) {
        const l = lines[k];
        const kv = /^ (Red\. masses|Frc consts|IR Inten)\s+--(.*)$/.exec(l);
        if (kv) {
          const vals = kv[2].trim().split(/\s+/).map(num);
          const field = kv[1] === 'Red. masses' ? 'reducedMass' : kv[1] === 'Frc consts' ? 'forceConstant' : 'irIntensity';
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
        if (/^\s*$/.test(l) || /^ Frequencies --/.test(l)) break;
      }
      log.modes.push(...block);
      i = k - 1;
      continue;
    }

    for (const [re, key] of thermoKeys) {
      const t = re.exec(line);
      if (t) log.thermo[key] = num(t[1]);
    }

    if (/^ Normal termination of Gaussian/.test(line)) log.terminations.push(true);
    if (/^ Error termination/.test(line)) {
      log.terminations.push(false);
      log.errors.push((lines[i - 1] ?? '').trim() || line.trim());
    }
    if (/^ Link1:\s+Proceeding to internal job step/.test(line)) job++;
  }

  // title: the text between the first pair of dashed lines after the link summary ("1/18=...")
  const linkIdx = lines.findIndex((l) => /^ 1\/\d/.test(l));
  if (linkIdx >= 0) {
    for (let k = linkIdx; k < Math.min(lines.length - 2, linkIdx + 40); k++) {
      if (/^ -+\s*$/.test(lines[k]) && /^ -+\s*$/.test(lines[k + 2] ?? '')) {
        log.title = lines[k + 1].trim();
        break;
      }
    }
  }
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
