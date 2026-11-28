import { type Molecule, element, internalValue } from '@clausto/core';

/**
 * The calculation guide: what to run in Gaussian, the route line for it, and a rough time.
 * Pure data and maths, so the dialog and the tests share it.
 */

export type CalcKind = 'opt' | 'optfreq' | 'freq' | 'sp' | 'ts' | 'irc' | 'scan' | 'td' | 'nmr' | 'pop';

export interface CalcOption {
  id: string;
  label: string;
  /** Route keywords for the job type (method and basis come from the level). */
  keywords: string;
  what: string;
  /** Cost relative to the type's standard option. */
  cost?: number;
}

export interface CalcType {
  kind: CalcKind;
  label: string;
  short: string;
  /** What it gives you and when to run it. */
  what: string;
  /** What to check in the output afterwards. */
  check?: string;
  options: CalcOption[];
  /** Level of theory picked by default for this type. */
  level: string;
}

export interface Level {
  id: string;
  label: string;
  /** Route keywords, e.g. "B3LYP/6-31G(d) EmpiricalDispersion=GD3BJ". */
  keywords: string;
  what: string;
  basis: BasisName | null;
  method: MethodName;
}

type BasisName = '3-21G' | '6-31G(d)' | '6-31+G(d,p)' | '6-311+G(2d,p)' | 'def2SVP' | 'def2TZVP' | 'aug-cc-pVDZ' | 'cc-pVTZ';
type MethodName = 'pm7' | 'hf' | 'dft' | 'dft-rs' | 'mp2' | 'ccsdt';

export const LEVELS: Level[] = [
  { id: 'pm7', label: 'PM7 (semi-empirical)', keywords: 'PM7', basis: null, method: 'pm7', what: 'Seconds to minutes even for big systems. Rough geometries to start from; not for final numbers.' },
  { id: 'b3lyp', label: 'B3LYP/6-31G(d)', keywords: 'B3LYP/6-31G(d)', basis: '6-31G(d)', method: 'dft', what: 'The classic textbook level: good organic geometries and frequencies. Misses dispersion (stacking, weak contacts).' },
  { id: 'b3lyp-d3', label: 'B3LYP-D3(BJ)/6-31G(d)', keywords: 'B3LYP/6-31G(d) EmpiricalDispersion=GD3BJ', basis: '6-31G(d)', method: 'dft', what: 'Same cost as B3LYP with a dispersion correction. A safe default for organic molecules, conformers and complexes.' },
  { id: 'def2svp', label: 'B3LYP-D3(BJ)/def2-SVP', keywords: 'B3LYP/def2SVP EmpiricalDispersion=GD3BJ', basis: 'def2SVP', method: 'dft', what: 'Covers the whole periodic table (heavy atoms get an effective core potential): the go-to for molecules with metals.' },
  { id: 'wb97xd', label: 'ωB97X-D/def2-TZVP', keywords: 'wB97XD/def2TZVP', basis: 'def2TZVP', method: 'dft-rs', what: 'Accurate energies, reaction barriers and weak interactions. Triple-zeta basis, so several times slower.' },
  { id: 'm062x', label: 'M06-2X/6-311+G(2d,p)', keywords: 'M062X/6-311+G(2d,p)', basis: '6-311+G(2d,p)', method: 'dft-rs', what: 'Good thermochemistry and kinetics for main-group (organic) chemistry; the diffuse + functions help anions.' },
  { id: 'cam', label: 'CAM-B3LYP/6-31+G(d,p)', keywords: 'CAM-B3LYP/6-31+G(d,p)', basis: '6-31+G(d,p)', method: 'dft-rs', what: 'Made for excited states (UV-Vis), including charge-transfer bands that B3LYP gets wrong.' },
  { id: 'mp2', label: 'MP2/aug-cc-pVDZ', keywords: 'MP2/aug-cc-pVDZ', basis: 'aug-cc-pVDZ', method: 'mp2', what: 'Wavefunction method; good for weak interactions of small molecules. Much slower than DFT as molecules grow.' },
  { id: 'ccsdt', label: 'CCSD(T)/cc-pVTZ', keywords: 'CCSD(T)/cc-pVTZ', basis: 'cc-pVTZ', method: 'ccsdt', what: 'The "gold standard" energy, for small molecules only: run it as a single point on a DFT geometry.' },
];

export const CALC_TYPES: CalcType[] = [
  {
    kind: 'optfreq',
    label: 'Optimize + frequencies',
    short: 'The usual first job',
    what: 'Finds the most stable geometry, then computes vibrations on it: IR spectrum, zero-point energy, enthalpy and free energy (298 K). This is what most papers report.',
    check: 'No imaginary (negative) frequencies means a true minimum. One means a transition state; re-optimize from a displaced geometry if you wanted a minimum.',
    level: 'b3lyp-d3',
    options: [
      { id: 'std', label: 'Standard', keywords: 'opt freq', what: 'Default convergence. Right for most molecules.' },
      { id: 'tight', label: 'Tight', keywords: 'opt=tight freq', what: 'Converges further: floppy molecules, small energy differences, or to get rid of tiny imaginary frequencies.', cost: 1.3 },
      { id: 'hard', label: 'Difficult molecule', keywords: 'opt=calcfc freq', what: 'Computes force constants first. Use it when a normal optimization wanders or fails to converge.', cost: 1.25 },
      { id: 'hp', label: 'For smooth vibration animations', keywords: 'opt freq=hpmodes', what: 'Prints normal modes with 5 decimals, so vibrations animate more smoothly in Clausto.' },
    ],
  },
  {
    kind: 'opt',
    label: 'Optimization',
    short: 'Most stable geometry',
    what: 'Moves the atoms downhill until the forces vanish: the most stable shape near your starting structure. Start from a sensible geometry (clean it with the broom first).',
    check: '"Optimization completed" and "Normal termination" in the .log. Clausto shows the energy of every step in Results.',
    level: 'b3lyp-d3',
    options: [
      { id: 'std', label: 'Standard', keywords: 'opt', what: 'Default convergence criteria.' },
      { id: 'loose', label: 'Quick and rough', keywords: 'opt=loose', what: 'Stops early. A fast pre-optimization before a proper one, for example with PM7.', cost: 0.6 },
      { id: 'tight', label: 'Tight', keywords: 'opt=tight', what: 'Converges further, for floppy molecules or small energy differences.', cost: 1.3 },
      { id: 'vtight', label: 'Very tight, fine grid', keywords: 'opt=verytight int=ultrafine', what: 'For very flat surfaces (methyl rotors, weak complexes). Slow.', cost: 2.2 },
      { id: 'hard', label: 'Difficult molecule', keywords: 'opt=calcfc', what: 'Computes force constants at the start, which steadies difficult optimizations.', cost: 1.25 },
    ],
  },
  {
    kind: 'freq',
    label: 'Frequencies',
    short: 'IR, thermochemistry',
    what: 'Vibrations of the geometry as it is: IR (and Raman) spectrum, zero-point energy, enthalpy and free energy. Run it with the same method and basis as the optimization, on the optimized geometry, or the numbers mean nothing.',
    check: 'Count the imaginary (negative) frequencies: 0 = minimum, 1 = transition state. Results lists them and Animate plays each one.',
    level: 'b3lyp-d3',
    options: [
      { id: 'std', label: 'Standard', keywords: 'freq', what: 'Harmonic frequencies, IR intensities and thermochemistry at 298.15 K and 1 atm.' },
      { id: 'raman', label: 'IR + Raman', keywords: 'freq=raman', what: 'Adds Raman activities.', cost: 1.3 },
      { id: 'hp', label: 'For smooth animations', keywords: 'freq=hpmodes', what: 'Prints normal modes with 5 decimals.' },
      { id: 'anharm', label: 'Anharmonic', keywords: 'freq=anharmonic', what: 'Overtones and more realistic frequencies. Very expensive: many frequency jobs in one.', cost: 40 },
    ],
  },
  {
    kind: 'sp',
    label: 'Single point energy',
    short: 'Energy, no moving',
    what: 'The energy (and orbitals) of the geometry as it is, nothing moves. Typical use: optimize at a cheap level, then a single point at an accurate level for better energies.',
    check: 'The SCF energy (or the MP2/CCSD(T) energy) in Results.',
    level: 'wb97xd',
    options: [
      { id: 'std', label: 'Energy', keywords: 'SP', what: 'Just the energy.' },
      { id: 'orbitals', label: 'Energy + all orbitals', keywords: 'SP pop=full', what: 'Prints every molecular orbital (for HOMO/LUMO pictures).', cost: 1.05 },
    ],
  },
  {
    kind: 'ts',
    label: 'Transition state',
    short: 'Top of a reaction barrier',
    what: 'Finds the saddle point between reactant and product. Your structure must already look like the transition state: take the highest point of a scan, or build it with the bonds half-formed.',
    check: 'Exactly one imaginary frequency, and its animation (Animate tab) must move the atoms along the reaction. Then run an IRC to prove it connects the right reactant and product.',
    level: 'b3lyp-d3',
    options: [
      { id: 'std', label: 'From a good guess', keywords: 'opt=(ts,calcfc,noeigentest) freq', what: 'Force constants at the start, then follows the one downhill direction uphill. The usual choice.' },
      { id: 'hard', label: 'Stubborn transition state', keywords: 'opt=(ts,calcall,noeigentest) freq', what: 'Recomputes force constants at every step: robust but several times slower.', cost: 4 },
    ],
  },
  {
    kind: 'irc',
    label: 'Reaction path (IRC)',
    short: 'Walk down from a TS',
    what: 'Starts at an optimized transition state and walks downhill both ways, showing which reactant and product it joins. Clausto plays the path as an animation (Animate tab).',
    check: 'Both ends should look like your reactant and product. Optimize each end afterwards for their energies.',
    level: 'b3lyp-d3',
    options: [
      { id: 'std', label: 'Both directions', keywords: 'irc=(calcfc,maxpoints=20,stepsize=10)', what: '20 points each way: enough to see where it goes.' },
      { id: 'long', label: 'Longer path', keywords: 'irc=(calcfc,maxpoints=50,stepsize=10)', what: 'Up to 50 points each way, for paths that are slow to reach the minima.', cost: 2.4 },
      { id: 'fwd', label: 'One direction', keywords: 'irc=(forward,calcfc,maxpoints=30,stepsize=10)', what: 'Only forward (swap to reverse to go the other way). Half the time.', cost: 0.75 },
    ],
  },
  {
    kind: 'scan',
    label: 'Scan a bond or angle',
    short: 'Energy along a coordinate',
    what: 'Changes one bond, angle or dihedral step by step and optimizes everything else each time: an energy profile (rotation barrier, bond breaking). Select 2, 3 or 4 atoms in order first. The same trick can freeze a coordinate during an optimization.',
    check: 'Open the .log: Results plots the energy of each scan point, and the highest one is a good transition-state guess.',
    level: 'b3lyp-d3',
    options: [
      { id: 'scan', label: 'Relaxed scan', keywords: 'opt=modredundant', what: 'Steps the selected coordinate and relaxes the rest at each step.' },
      { id: 'freeze', label: 'Freeze it, optimize the rest', keywords: 'opt=modredundant', what: 'Keeps the selected bond, angle or dihedral fixed during an optimization.', cost: 1 / 12 },
    ],
  },
  {
    kind: 'td',
    label: 'UV-Vis (excited states)',
    short: 'Absorption spectrum',
    what: 'Excitation energies (nm) and how strongly each absorbs (oscillator strength): the UV-Vis spectrum and the colour. Use the optimized ground-state geometry, ideally with a solvent.',
    check: 'Look for the states with large oscillator strength (f); their wavelengths are the absorption bands.',
    level: 'cam',
    options: [
      { id: 'std', label: '10 states', keywords: 'TD=(NStates=10)', what: 'Enough for the visible and near-UV of most molecules.' },
      { id: 'more', label: '30 states', keywords: 'TD=(NStates=30)', what: 'Reaches further into the UV.', cost: 2.5 },
      { id: 'trip', label: 'Singlets and triplets', keywords: 'TD=(NStates=10,50-50)', what: 'Also triplet states (phosphorescence, photochemistry).', cost: 1.8 },
    ],
  },
  {
    kind: 'nmr',
    label: 'NMR shifts',
    short: '¹H and ¹³C shifts',
    what: 'Magnetic shielding of every nucleus. Chemical shift = shielding of TMS minus shielding of the atom, with TMS computed at the same level.',
    check: 'Compute TMS the same way, then subtract. Average atoms that swap quickly (the three H of a methyl).',
    level: 'm062x',
    options: [
      { id: 'std', label: 'Shifts', keywords: 'NMR=GIAO', what: 'Chemical shieldings with the standard GIAO method.' },
      { id: 'jj', label: 'Shifts + couplings', keywords: 'NMR=(GIAO,SpinSpin,Mixed)', what: 'Adds J couplings between nuclei. Much slower.', cost: 6 },
    ],
  },
  {
    kind: 'pop',
    label: 'Charges and bonding',
    short: 'Atomic charges, NBO',
    what: 'Single point with a population analysis: charges on each atom, bond orders, orbital composition.',
    check: 'The charges are printed per atom number, in the same order as Clausto’s numbers.',
    level: 'b3lyp-d3',
    options: [
      { id: 'nbo', label: 'NBO', keywords: 'SP pop=nbo', what: 'Natural charges, bond orders, lone pairs and donor-acceptor interactions.', cost: 1.2 },
      { id: 'esp', label: 'ESP charges (Merz-Kollman)', keywords: 'SP pop=mk', what: 'Charges fitted to the electrostatic potential (force-field and docking work).', cost: 1.1 },
      { id: 'cm5', label: 'Hirshfeld / CM5', keywords: 'SP pop=hirshfeld', what: 'Charges that change little with the basis set.', cost: 1.05 },
    ],
  },
];

export const SOLVENTS: { id: string; label: string; keyword: string }[] = [
  { id: '', label: 'Gas phase (no solvent)', keyword: '' },
  { id: 'Water', label: 'Water', keyword: 'Water' },
  { id: 'Methanol', label: 'Methanol', keyword: 'Methanol' },
  { id: 'Ethanol', label: 'Ethanol', keyword: 'Ethanol' },
  { id: 'Acetonitrile', label: 'Acetonitrile', keyword: 'Acetonitrile' },
  { id: 'DiMethylSulfoxide', label: 'DMSO', keyword: 'DiMethylSulfoxide' },
  { id: 'Dichloromethane', label: 'Dichloromethane', keyword: 'Dichloromethane' },
  { id: 'Chloroform', label: 'Chloroform', keyword: 'Chloroform' },
  { id: 'TetraHydroFuran', label: 'THF', keyword: 'TetraHydroFuran' },
  { id: 'Toluene', label: 'Toluene', keyword: 'Toluene' },
  { id: 'n-Hexane', label: 'Hexane', keyword: 'n-Hexane' },
];

export interface CalcChoice {
  kind: CalcKind;
  option: string;
  level: string;
  solvent: string;
  cores: number;
  memoryGB: number;
  /** Save a checkpoint file (%chk) named after the molecule. */
  checkpoint: boolean;
  /** Scan: number of steps and step size (Å or degrees). */
  steps: number;
  stepSize: number;
}

export const typeOf = (kind: CalcKind) => CALC_TYPES.find((t) => t.kind === kind)!;
export const levelOf = (id: string) => LEVELS.find((l) => l.id === id) ?? LEVELS[2];
export const optionOf = (kind: CalcKind, id: string) => typeOf(kind).options.find((o) => o.id === id) ?? typeOf(kind).options[0];

/** The route line (the line starting with #) for a choice. */
export function routeLine(c: CalcChoice): string {
  const parts = ['#p', optionOf(c.kind, c.option).keywords, levelOf(c.level).keywords];
  if (c.solvent) parts.push(`SCRF=(SMD,Solvent=${c.solvent})`);
  return parts.join(' ');
}

// ---------- scans and frozen coordinates (opt=modredundant) ----------

const COORD = ['', '', 'B', 'A', 'D'];
export const COORD_NAME = ['', '', 'bond', 'angle', 'dihedral'];
export const COORD_UNIT = ['', '', 'Å', '°', '°'];

/** Sensible scan steps for a bond (Å), angle or dihedral (°). */
export function defaultScan(n: number): { steps: number; stepSize: number } {
  if (n === 2) return { steps: 10, stepSize: 0.1 };
  if (n === 3) return { steps: 10, stepSize: 5 };
  return { steps: 36, stepSize: 10 };
}

/** The ModRedundant line for the picked atoms (0-based), e.g. "B 1 2 S 10 0.100". */
export function modRedundantLine(atoms: number[], c: Pick<CalcChoice, 'option' | 'steps' | 'stepSize'>): string | null {
  if (atoms.length < 2 || atoms.length > 4) return null;
  const head = `${COORD[atoms.length]} ${atoms.map((i) => i + 1).join(' ')}`;
  if (c.option === 'freeze') return `${head} F`;
  const size = atoms.length === 2 ? c.stepSize.toFixed(3) : c.stepSize.toFixed(1);
  return `${head} S ${Math.max(1, Math.round(c.steps))} ${size}`;
}

/** Where a scan ends: the current value plus steps × size. */
export function scanEnd(mol: Molecule, atoms: number[], steps: number, stepSize: number): { from: number; to: number } | null {
  if (atoms.length < 2 || atoms.length > 4 || atoms.some((i) => !mol.atoms[i])) return null;
  const from = internalValue(mol, atoms);
  return { from, to: from + steps * stepSize };
}

const MODRED = /^\s*[BADLX]\s+\d+(\s+\d+)*\s+([SFRKAB]\b|\*)/i;
const isModRedundant = (block: string) => block.trim() !== '' && block.split('\n').every((l) => !l.trim() || MODRED.test(l));

/** The text after the geometry for the new job: old scan/freeze lines replaced, everything else kept. */
export function trailingFor(oldTrailing: string, modRedundant: string | null): string {
  const blocks = oldTrailing
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .filter((b) => b.trim() && !isModRedundant(b));
  if (modRedundant) blocks.push(modRedundant);
  return blocks.join('\n\n');
}

/** Link 0 lines with %nprocshared, %mem and %chk set (other lines kept). */
export function link0For(old: string[], c: Pick<CalcChoice, 'cores' | 'memoryGB' | 'checkpoint'>, name: string): string[] {
  const keep = old.filter((l) => !/^%(nproc(shared)?|mem|chk)\s*=/i.test(l.trim()));
  const out = [`%nprocshared=${c.cores}`, `%mem=${c.memoryGB}GB`];
  if (c.checkpoint) out.push(`%chk=${name.replace(/[^\w.-]+/g, '_') || 'job'}.chk`);
  return [...out, ...keep];
}

/** Keep geom=connectivity when the file carries a connectivity block after the geometry. */
export function keepGeom(oldRoute: string, route: string): string {
  const geom = /\bgeom\s*=\s*(\([^)]*\)|\S+)/i.exec(oldRoute)?.[0];
  return geom && !/\bgeom\s*=/i.test(route) ? `${route} ${geom}` : route;
}

// ---------- reading the current route back ----------

/** Best guess of the choice behind an existing route line, so the guide opens on what is set. */
export function guessChoice(route: string): Partial<CalcChoice> {
  const r = route.toLowerCase().replace(/\s+/g, ' ');
  const has = (re: RegExp) => re.test(r);
  let kind: CalcKind = 'sp';
  if (has(/\birc\b/)) kind = 'irc';
  else if (has(/\btd\b|\btd=|\btd\(/)) kind = 'td';
  else if (has(/\bnmr\b/)) kind = 'nmr';
  else if (has(/opt\s*=?\s*\(?[^ ]*\bts\b/)) kind = 'ts';
  else if (has(/modredundant/)) kind = 'scan';
  else if (has(/\bopt\b/) && has(/\bfreq\b/)) kind = 'optfreq';
  else if (has(/\bopt\b/)) kind = 'opt';
  else if (has(/\bfreq\b/)) kind = 'freq';
  else if (has(/\bpop\s*=/)) kind = 'pop';
  const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '');
  const rs = squash(route);
  const option = [...typeOf(kind).options].reverse().find((o) => o.id !== 'std' && rs.includes(squash(o.keywords)))?.id ?? typeOf(kind).options[0].id;
  const level = [...LEVELS].sort((a, b) => b.keywords.length - a.keywords.length).find((l) => rs.includes(squash(l.keywords)))?.id;
  const solvent = /solvent\s*=\s*([\w-]+)/i.exec(route)?.[1];
  return { kind, option, ...(level && { level }), ...(solvent && { solvent: SOLVENTS.find((s) => s.id.toLowerCase() === solvent.toLowerCase())?.id ?? solvent }) };
}

// ---------- a rough time estimate ----------

/** Contracted basis functions per atom for H/He, Li–Ne, Na–Ar, K–Kr and heavier atoms. */
const BASIS_FUNCTIONS: Record<BasisName, [number, number, number, number, number]> = {
  '3-21G': [2, 9, 13, 23, 30],
  '6-31G(d)': [2, 15, 19, 39, 45],
  '6-31+G(d,p)': [5, 19, 23, 43, 50],
  '6-311+G(2d,p)': [6, 27, 31, 50, 60],
  def2SVP: [5, 14, 18, 31, 31],
  def2TZVP: [6, 31, 37, 67, 60],
  'aug-cc-pVDZ': [9, 23, 27, 50, 55],
  'cc-pVTZ': [14, 30, 34, 60, 65],
};

const rowOf = (z: number) => (z <= 2 ? 0 : z <= 10 ? 1 : z <= 18 ? 2 : z <= 36 ? 3 : 4);

/** Number of basis functions: what decides the cost of a quantum chemistry job. */
export function basisFunctions(mol: Molecule, levelId: string): number {
  const level = levelOf(levelId);
  let n = 0;
  for (const a of mol.atoms) {
    const z = element(a.element)?.z ?? 6;
    if (z === 0) continue; // dummy atoms are not real atoms
    n += level.basis ? BASIS_FUNCTIONS[level.basis][rowOf(z)] : z <= 2 ? 1 : 4;
  }
  return n;
}

/** Seconds for one energy on one core, from the number of basis functions. */
function singlePoint(method: MethodName, nbf: number, atoms: number): number {
  const x = nbf / 100;
  switch (method) {
    case 'pm7':
      return 0.02 + 0.0004 * atoms * atoms;
    case 'hf':
      return 4 * x ** 3;
    case 'dft':
      return 6 * x ** 3;
    case 'dft-rs':
      return 9 * x ** 3;
    case 'mp2':
      return 6 * x ** 4.5;
    case 'ccsdt':
      return 30 * x ** 7;
  }
}

export interface Estimate {
  /** Likely range in seconds, on the chosen number of cores. */
  low: number;
  high: number;
  basisFunctions: number;
}

/** A rough guess at the wall time: molecule size, method, job type and cores. Not a promise. */
export function estimateTime(mol: Molecule, c: CalcChoice): Estimate {
  const level = levelOf(c.level);
  const atoms = mol.atoms.filter((a) => (element(a.element)?.z ?? 1) > 0).length;
  const nbf = basisFunctions(mol, c.level);
  const sp = singlePoint(level.method, nbf, atoms);
  const correlated = level.method === 'mp2' || level.method === 'ccsdt';
  const grad = sp * (correlated ? 3 : 1.6); // energy + forces
  const hessian = sp * (3 + 0.3 * atoms) * (correlated ? 8 : 1); // analytic second derivatives
  const steps = Math.min(60, Math.max(8, 6 + 0.5 * atoms)); // optimization cycles
  const option = optionOf(c.kind, c.option);
  let t: number;
  switch (c.kind) {
    case 'sp':
    case 'pop':
      t = sp;
      break;
    case 'opt':
      t = steps * grad;
      break;
    case 'freq':
      t = hessian;
      break;
    case 'optfreq':
      t = steps * grad + hessian;
      break;
    case 'ts':
      t = 1.5 * steps * grad + 2 * hessian;
      break;
    case 'irc':
      t = hessian + 2 * 20 * 4 * grad;
      break;
    case 'scan':
      t = c.option === 'freeze' ? steps * grad * 12 : Math.max(1, c.steps) * 0.6 * steps * grad;
      break;
    case 'td':
      t = sp * 6;
      break;
    case 'nmr':
      t = sp * 3;
      break;
  }
  t *= option.cost ?? 1;
  if (c.solvent) t *= 1.3;
  t /= Math.max(1, c.cores) ** 0.85; // parallel speed-up is never perfect
  return { low: t * 0.4, high: t * 2.5, basisFunctions: nbf };
}

const unit = (s: number): [number, string] => {
  if (s < 90) return [s, 's'];
  if (s < 90 * 60) return [s / 60, 'min'];
  if (s < 48 * 3600) return [s / 3600, 'h'];
  if (s < 60 * 86400) return [s / 86400, 'days'];
  return [s / (7 * 86400), 'weeks'];
};
const nice = (v: number) => (v < 10 ? Math.max(1, Math.round(v)) : Math.round(v / 5) * 5 || 5);

/** "about 5–30 min", "under a minute", "1–6 h". */
export function formatEstimate(e: Estimate): string {
  if (e.high < 60) return 'under a minute';
  const [lo, lu] = unit(Math.max(e.low, 60));
  const [hi, hu] = unit(e.high);
  const units = (u: string) => (u === 's' ? 'seconds' : u);
  if (lu === hu) {
    const a = nice(lo);
    const b = Math.max(a + 1, nice(hi));
    return `about ${a}–${b} ${units(hu)}`;
  }
  return `about ${nice(lo)} ${units(lu)} to ${nice(hi)} ${units(hu)}`;
}

/** 1 (minutes) to 5 (weeks): for a small cost meter. */
export function costLevel(e: Estimate): number {
  const mid = Math.sqrt(e.low * e.high);
  return mid < 300 ? 1 : mid < 3600 ? 2 : mid < 6 * 3600 ? 3 : mid < 3 * 86400 ? 4 : 5;
}

/** Memory to ask for: enough for the integrals of this size, more for correlated methods. */
export function suggestMemory(nbf: number, levelId: string): number {
  const m = levelOf(levelId).method;
  const base = nbf < 300 ? 4 : nbf < 800 ? 8 : nbf < 1500 ? 16 : 32;
  return m === 'mp2' || m === 'ccsdt' ? base * 2 : base;
}
