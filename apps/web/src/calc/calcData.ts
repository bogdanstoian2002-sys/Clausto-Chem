import { type Molecule, element, internalValue } from '@clausto/core';

/**
 * The calculation guide: what to run in Gaussian, the route line for it, and a rough time.
 * Pure data and maths, so the dialog and the tests share it.
 */

export type CalcKind = 'opt' | 'optfreq' | 'freq' | 'sp' | 'ts' | 'irc' | 'scan' | 'td' | 'nmr' | 'pop';

/** Route keywords a job is made of, in the order they are written: opt, freq, TD… */
export const KEYWORDS = ['SP', 'opt', 'freq', 'irc', 'TD', 'NMR', 'pop', 'int'] as const;
export type Keyword = (typeof KEYWORDS)[number];
/** Keyword → its options, e.g. { opt: ['tight', 'calcfc'], freq: ['hpmodes'] } for "opt=(tight,calcfc) freq=hpmodes". */
export type Keywords = Partial<Record<Keyword, string[]>>;

/** Which part of the job an option makes slower (or faster). */
export type CostPart = 'opt' | 'freq' | 'all';

export interface CalcOption {
  id: string;
  label: string;
  /**
   * What it adds to the job's keywords. "maxpoints=50" replaces "maxpoints=20"; calcall replaces calcfc.
   * Empty for the plain choice of a group ("Standard").
   */
  adds: Keywords;
  what: string;
  /** Options of one group exclude each other (pick one, e.g. how far to converge). Options without a group are extras: tick any. */
  group?: string;
  /** Time relative to the job without it… */
  cost?: number;
  /** …applied to this part of the job (default: all of it). */
  costOn?: CostPart;
  /** Computes force constants once before the optimization (an extra frequency-sized step). */
  hessianFirst?: boolean;
  /** Recomputes force constants at every optimization step. */
  hessianEveryStep?: boolean;
}

export interface CalcType {
  kind: CalcKind;
  label: string;
  short: string;
  /** What it gives you and when to run it. */
  what: string;
  /** What to check in the output afterwards. */
  check?: string;
  /** The keywords of the plain job, before any option. */
  base: Keywords;
  options: CalcOption[];
  /** Level of theory picked by default for this type. */
  level: string;
}

/** Headings for the groups of options that exclude each other. */
export const GROUP_LABEL: Record<string, string> = {
  conv: 'How far to converge',
  fc: 'Force constants',
  points: 'Path length',
  mode: 'Scan or freeze',
  states: 'How many excited states',
  scheme: 'Which charges',
};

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
export type MethodName = 'pm7' | 'hf' | 'dft' | 'dft-rs' | 'mp2' | 'ccsdt';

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

const CONV_STD: CalcOption = { id: 'std', label: 'Standard', adds: {}, group: 'conv', what: 'Default convergence. Right for most molecules.' };
const CONV_TIGHT: CalcOption = { id: 'tight', label: 'Tight', adds: { opt: ['tight'] }, group: 'conv', what: 'Converges further: floppy molecules, small energy differences, or to get rid of tiny imaginary frequencies.', cost: 1.3, costOn: 'opt' };
const CONV_VTIGHT: CalcOption = { id: 'vtight', label: 'Very tight, fine grid', adds: { opt: ['verytight'], int: ['ultrafine'] }, group: 'conv', what: 'For very flat surfaces (methyl rotors, weak complexes). Slow.', cost: 2.2 };
const CALCFC: CalcOption = { id: 'hard', label: 'Difficult molecule', adds: { opt: ['calcfc'] }, what: 'Computes force constants first, which steadies optimizations that wander or fail to converge.', hessianFirst: true };
const HPMODES: CalcOption = { id: 'hp', label: 'Smooth vibration animations', adds: { freq: ['hpmodes'] }, what: 'Prints the normal modes with 5 decimals, so vibrations animate smoothly in Clausto. Costs no extra time.' };
const RAMAN: CalcOption = { id: 'raman', label: 'IR + Raman', adds: { freq: ['raman'] }, what: 'Adds Raman activities to the IR spectrum.', cost: 1.3, costOn: 'freq' };

export const CALC_TYPES: CalcType[] = [
  {
    kind: 'optfreq',
    label: 'Optimize + frequencies',
    short: 'The usual first job',
    what: 'Finds the most stable geometry, then computes vibrations on it: IR spectrum, zero-point energy, enthalpy and free energy (298 K). This is what most papers report.',
    check: 'No imaginary (negative) frequencies means a true minimum. One means a transition state; re-optimize from a displaced geometry if you wanted a minimum.',
    level: 'b3lyp-d3',
    base: { opt: [], freq: [] },
    options: [CONV_STD, CONV_TIGHT, CONV_VTIGHT, CALCFC, HPMODES, RAMAN],
  },
  {
    kind: 'opt',
    label: 'Optimization',
    short: 'Most stable geometry',
    what: 'Moves the atoms downhill until the forces vanish: the most stable shape near your starting structure. Start from a sensible geometry (clean it with the broom first).',
    check: '"Optimization completed" and "Normal termination" in the .log. Clausto shows the energy of every step in Results.',
    level: 'b3lyp-d3',
    base: { opt: [] },
    options: [
      { ...CONV_STD, what: 'Default convergence criteria.' },
      { id: 'loose', label: 'Quick and rough', adds: { opt: ['loose'] }, group: 'conv', what: 'Stops early. A fast pre-optimization before a proper one, for example with PM7.', cost: 0.6 },
      { ...CONV_TIGHT, what: 'Converges further, for floppy molecules or small energy differences.' },
      CONV_VTIGHT,
      CALCFC,
    ],
  },
  {
    kind: 'freq',
    label: 'Frequencies',
    short: 'IR, thermochemistry',
    what: 'Vibrations of the geometry as it is: IR (and Raman) spectrum, zero-point energy, enthalpy and free energy. Run it with the same method and basis as the optimization, on the optimized geometry, or the numbers mean nothing.',
    check: 'Count the imaginary (negative) frequencies: 0 = minimum, 1 = transition state. Results lists them and Animate plays each one.',
    level: 'b3lyp-d3',
    base: { freq: [] },
    options: [
      HPMODES,
      RAMAN,
      { id: 'anharm', label: 'Anharmonic', adds: { freq: ['anharmonic'] }, what: 'Overtones and more realistic frequencies. Very expensive: many frequency jobs in one.', cost: 40, costOn: 'freq' },
    ],
  },
  {
    kind: 'sp',
    label: 'Single point energy',
    short: 'Energy, no moving',
    what: 'The energy (and orbitals) of the geometry as it is, nothing moves. Typical use: optimize at a cheap level, then a single point at an accurate level for better energies.',
    check: 'The SCF energy (or the MP2/CCSD(T) energy) in Results.',
    level: 'wb97xd',
    base: { SP: [] },
    options: [{ id: 'orbitals', label: 'All orbitals in the .log', adds: { pop: ['full'] }, what: 'Prints every molecular orbital (for HOMO/LUMO tables). For pictures, save a checkpoint file instead.', cost: 1.05 }],
  },
  {
    kind: 'ts',
    label: 'Transition state',
    short: 'Top of a reaction barrier',
    what: 'Finds the saddle point between reactant and product. Your structure must already look like the transition state: take the highest point of a scan, or build it with the bonds half-formed.',
    check: 'Exactly one imaginary frequency, and its animation (Animate tab) must move the atoms along the reaction. Then run an IRC to prove it connects the right reactant and product.',
    level: 'b3lyp-d3',
    base: { opt: ['ts', 'calcfc', 'noeigentest'], freq: [] },
    options: [
      { id: 'std', label: 'From a good guess', adds: {}, group: 'fc', what: 'Force constants at the start, then follows the one downhill direction uphill. The usual choice.', hessianFirst: true },
      { id: 'hard', label: 'Stubborn transition state', adds: { opt: ['calcall'] }, group: 'fc', what: 'Recomputes force constants at every step: robust but several times slower.', hessianEveryStep: true },
      { ...HPMODES, what: 'Prints the modes with 5 decimals, so the imaginary frequency (the reaction motion) animates smoothly.' },
    ],
  },
  {
    kind: 'irc',
    label: 'Reaction path (IRC)',
    short: 'Walk down from a TS',
    what: 'Starts at an optimized transition state and walks downhill both ways, showing which reactant and product it joins. Clausto plays the path as an animation (Animate tab).',
    check: 'Both ends should look like your reactant and product. Optimize each end afterwards for their energies.',
    level: 'b3lyp-d3',
    base: { irc: ['calcfc', 'maxpoints=20', 'stepsize=10'] },
    options: [
      { id: 'std', label: '20 points each way', adds: {}, group: 'points', what: 'Enough to see where the path goes.' },
      { id: 'long', label: '50 points each way', adds: { irc: ['maxpoints=50'] }, group: 'points', what: 'For paths that are slow to reach the minima.' },
      { id: 'fwd', label: 'One direction only', adds: { irc: ['forward'] }, what: 'Only forward (change it to reverse in the .gjf to go the other way). About half the time.' },
    ],
  },
  {
    kind: 'scan',
    label: 'Scan a bond or angle',
    short: 'Energy along a coordinate',
    what: 'Changes one bond, angle or dihedral step by step and optimizes everything else each time: an energy profile (rotation barrier, bond breaking). Select 2, 3 or 4 atoms in order first. The same trick can freeze a coordinate during an optimization.',
    check: 'Open the .log: Results plots the energy of each scan point, and the highest one is a good transition-state guess.',
    level: 'b3lyp-d3',
    base: { opt: ['modredundant'] },
    options: [
      { id: 'scan', label: 'Relaxed scan', adds: {}, group: 'mode', what: 'Steps the selected coordinate and relaxes the rest at each step.' },
      { id: 'freeze', label: 'Freeze it, optimize the rest', adds: {}, group: 'mode', what: 'Keeps the selected bond, angle or dihedral fixed during an optimization.' },
      { ...CALCFC, what: 'Computes force constants once at the start, which steadies a difficult scan.' },
    ],
  },
  {
    kind: 'td',
    label: 'UV-Vis (excited states)',
    short: 'Absorption spectrum',
    what: 'Excitation energies (nm) and how strongly each absorbs (oscillator strength): the UV-Vis spectrum and the colour. Use the optimized ground-state geometry, ideally with a solvent.',
    check: 'Look for the states with large oscillator strength (f); their wavelengths are the absorption bands.',
    level: 'cam',
    base: { TD: [] },
    options: [
      { id: 'std', label: '10 states', adds: { TD: ['NStates=10'] }, group: 'states', what: 'Enough for the visible and near-UV of most molecules.' },
      { id: 'more', label: '30 states', adds: { TD: ['NStates=30'] }, group: 'states', what: 'Reaches further into the UV.', cost: 2.5 },
      { id: 'trip', label: 'Singlets and triplets', adds: { TD: ['50-50'] }, what: 'Also triplet states (phosphorescence, photochemistry).', cost: 1.8 },
    ],
  },
  {
    kind: 'nmr',
    label: 'NMR shifts',
    short: '¹H and ¹³C shifts',
    what: 'Magnetic shielding of every nucleus. Chemical shift = shielding of TMS minus shielding of the atom, with TMS computed at the same level.',
    check: 'Compute TMS the same way, then subtract. Average atoms that swap quickly (the three H of a methyl).',
    level: 'm062x',
    base: { NMR: ['GIAO'] },
    options: [{ id: 'jj', label: 'Spin-spin couplings', adds: { NMR: ['SpinSpin', 'Mixed'] }, what: 'Adds J couplings between nuclei. Much slower.', cost: 6 }],
  },
  {
    kind: 'pop',
    label: 'Charges and bonding',
    short: 'Atomic charges, NBO',
    what: 'Single point with a population analysis: charges on each atom, bond orders, orbital composition.',
    check: 'The charges are printed per atom number, in the same order as Clausto’s numbers.',
    level: 'b3lyp-d3',
    base: { SP: [] },
    options: [
      { id: 'nbo', label: 'NBO', adds: { pop: ['nbo'] }, group: 'scheme', what: 'Natural charges, bond orders, lone pairs and donor-acceptor interactions.', cost: 1.2 },
      { id: 'esp', label: 'ESP charges (Merz-Kollman)', adds: { pop: ['mk'] }, group: 'scheme', what: 'Charges fitted to the electrostatic potential (force-field and docking work).', cost: 1.1 },
      { id: 'cm5', label: 'Hirshfeld / CM5', adds: { pop: ['hirshfeld'] }, group: 'scheme', what: 'Charges that change little with the basis set.', cost: 1.05 },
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
  /** Ticked options (ids). A group with none ticked uses its first option. */
  options: string[];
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

/** The options in effect, in the type's order: the ticked extras, and one option per group (its first when none is ticked). */
export function pickedOptions(kind: CalcKind, ids: readonly string[]): CalcOption[] {
  const t = typeOf(kind);
  const out: CalcOption[] = [];
  const groups = new Set<string>();
  for (const o of t.options) {
    if (!o.group) {
      if (ids.includes(o.id)) out.push(o);
    } else if (!groups.has(o.group)) {
      groups.add(o.group);
      out.push(t.options.find((x) => x.group === o.group && ids.includes(x.id)) ?? o);
    }
  }
  return out;
}

export const isPicked = (c: Pick<CalcChoice, 'kind' | 'options'>, id: string) => pickedOptions(c.kind, c.options).some((o) => o.id === id);

/** Tick or untick an option: one of a group replaces the others of its group, an extra goes on or off. */
export function toggleOption(kind: CalcKind, ids: readonly string[], id: string): string[] {
  const options = typeOf(kind).options;
  const o = options.find((x) => x.id === id);
  if (!o) return [...ids];
  if (o.group) return [...ids.filter((x) => options.find((y) => y.id === x)?.group !== o.group), id];
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Keyword options that stand for the same setting, so one replaces the other in place. */
const SAME_SETTING: Record<string, string> = { calcall: 'calcfc', verytight: 'tight', loose: 'tight', reverse: 'forward' };
const settingOf = (part: string) => {
  const k = part.split('=')[0].toLowerCase();
  return SAME_SETTING[k] ?? k;
};

/** The job's keywords: the type's plain job with every picked option merged in. */
export function jobKeywords(c: Pick<CalcChoice, 'kind' | 'options'>): Keywords {
  const out: Keywords = {};
  const merge = (k: Keywords) => {
    for (const name of KEYWORDS) {
      const parts = k[name];
      if (!parts) continue;
      const list = (out[name] ??= []);
      for (const p of parts) {
        const at = list.findIndex((q) => settingOf(q) === settingOf(p));
        if (at >= 0) list[at] = p;
        else list.push(p);
      }
    }
  };
  merge(typeOf(c.kind).base);
  for (const o of pickedOptions(c.kind, c.options)) merge(o.adds);
  return out;
}

/** Keywords as Gaussian reads them: "opt=(tight,calcfc) freq=hpmodes". */
export function keywordText(k: Keywords): string {
  return KEYWORDS.filter((name) => k[name])
    .map((name) => {
      const p = k[name]!;
      if (!p.length) return name;
      return p.length === 1 && !p[0].includes('=') ? `${name}=${p[0]}` : `${name}=(${p.join(',')})`;
    })
    .join(' ');
}

/** The route line (the line starting with #) for a choice. */
export function routeLine(c: CalcChoice): string {
  const parts = ['#p', keywordText(jobKeywords(c)), levelOf(c.level).keywords];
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
export function modRedundantLine(atoms: number[], c: Pick<CalcChoice, 'options' | 'steps' | 'stepSize'>): string | null {
  if (atoms.length < 2 || atoms.length > 4) return null;
  const head = `${COORD[atoms.length]} ${atoms.map((i) => i + 1).join(' ')}`;
  if (c.options.includes('freeze')) return `${head} F`;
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

/** The keywords of a route line, in lower case: "#p opt=(tight,calcfc) freq" → { opt: ['tight', 'calcfc'], freq: [] }. */
export function parseRoute(route: string): Record<string, string[]> {
  // "#", "#p", "#n" or "#t" (but "#b3lyp/..." is a method written straight after the #)
  const body = route.replace(/^\s*#([pntPNT](?=\s))?/, '').replace(/\s*=\s*/g, '=');
  const tokens: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (/\s/.test(ch) && depth === 0) {
      if (cur) tokens.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) tokens.push(cur);
  const out: Record<string, string[]> = {};
  for (const t of tokens) {
    const m = /^([^=(]+)(?:=?\((.*)\)|=(.*))?$/.exec(t);
    if (!m) continue;
    const parts = (m[2] ?? m[3] ?? '')
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    (out[m[1].toLowerCase()] ??= []).push(...parts);
  }
  return out;
}

/** Best guess of the choice behind an existing route line, so the guide opens on what is set. */
export function guessChoice(route: string): Partial<CalcChoice> {
  const r = route.toLowerCase().replace(/\s+/g, ' ');
  const has = (re: RegExp) => re.test(r);
  const k = parseRoute(route);
  let kind: CalcKind = 'sp';
  if (has(/\birc\b/)) kind = 'irc';
  else if (has(/\btd\b|\btd=|\btd\(/)) kind = 'td';
  else if (has(/\bnmr\b/)) kind = 'nmr';
  else if (k.opt?.includes('ts')) kind = 'ts';
  else if (k.opt?.includes('modredundant')) kind = 'scan';
  else if (k.opt && k.freq) kind = 'optfreq';
  else if (k.opt) kind = 'opt';
  else if (k.freq) kind = 'freq';
  else if (k.pop?.some((p) => p !== 'full' && p !== 'regular')) kind = 'pop';
  // an option is set when all it adds is in the route ("tight" must be opt's own word, not part of "verytight")
  const set = (o: CalcOption) => {
    const adds = Object.entries(o.adds);
    return adds.length > 0 && adds.every(([name, parts]) => parts.every((p) => k[name.toLowerCase()]?.includes(p.toLowerCase())));
  };
  const options = typeOf(kind)
    .options.filter(set)
    .map((o) => o.id);
  const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '');
  const rs = squash(route);
  const level = [...LEVELS].sort((a, b) => b.keywords.length - a.keywords.length).find((l) => rs.includes(squash(l.keywords)))?.id;
  const solvent = /solvent\s*=\s*([\w-]+)/i.exec(route)?.[1];
  return { kind, options, ...(level && { level }), ...(solvent && { solvent: SOLVENTS.find((s) => s.id.toLowerCase() === solvent.toLowerCase())?.id ?? solvent }) };
}

/** The kind of method in a route line, for levels the guide does not list (B3LYP/def2TZVP, PBE0/…, MP2/…). */
export function methodOf(route: string): MethodName {
  const r = route.toLowerCase();
  if (/ccsd\(t\)|ccsd|qcisd/.test(r)) return 'ccsdt';
  if (/\bmp[234]\b|\bmp2=|ri-?mp2/.test(r)) return 'mp2';
  if (/\b(pm[367]|am1|pddg|mndo|dftb)\b/.test(r)) return 'pm7';
  if (/\b(r|u|ro)?hf\b/.test(r)) return 'hf';
  if (/wb97|m06|m11|cam-b3lyp|lc-|mn15|b2plyp|dsd/.test(r)) return 'dft-rs';
  return 'dft';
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

/**
 * Seconds for one energy (one SCF) on one core of a typical desktop, from the number of basis functions.
 * DFT in Gaussian grows about as N^2.6 over the sizes people run: close to cubic for small molecules, less for big ones.
 */
function singlePoint(method: MethodName, nbf: number, atoms: number): number {
  const x = nbf / 100;
  switch (method) {
    case 'pm7':
      return 0.02 + 0.0004 * atoms * atoms;
    case 'hf':
      return 3.5 * x ** 2.6;
    case 'dft':
      return 5 * x ** 2.6;
    case 'dft-rs':
      return 7.5 * x ** 2.6;
    case 'mp2':
      return 6 * x ** 4.5;
    case 'ccsdt':
      return 30 * x ** 7;
  }
}

/** One piece of the job, in wall-clock seconds on the chosen cores. */
export interface EstimatePart {
  label: string;
  seconds: number;
  /** What stretches this piece only (tight convergence on the optimization, Raman on the frequencies). */
  note?: string;
}

export interface Estimate {
  /** Likely range of the wall-clock time, in seconds, on the chosen number of cores. */
  low: number;
  high: number;
  /** The middle guess (wall clock, seconds). */
  mid: number;
  /** CPU time, which is what Gaussian prints as "Job cpu time": the time of every core added up. */
  cpu: number;
  cores: number;
  basisFunctions: number;
  /** How the time adds up: the pieces of the job, which sum to `mid`. */
  parts: EstimatePart[];
  /** What stretches the whole job (already in the pieces): solvent, options, the cores, this computer. */
  factors: { label: string; factor: number }[];
  /** All the factors multiplied: a piece's seconds / scale = that piece on one core with none of them. */
  scale: number;
}

/** What is known rather than guessed, for example from a finished .log. */
export interface EstimateHints {
  /** How much slower (above 1) or faster this computer is than the guess assumes. */
  speed?: number;
  basisFunctions?: number;
  /** Optimization steps (scan and IRC: all of them together). */
  optSteps?: number;
  /** For a level the guide does not list. */
  method?: MethodName;
}

/** Cores never speed a job up perfectly: 16 cores make it about 10 times faster, not 16. */
export const speedup = (cores: number) => Math.max(1, cores) ** 0.85;

/**
 * A rough guess at the time: molecule size, method, job type, every picked option, solvent and cores, multiplied together.
 * Not a promise: the computer and how quickly things converge change it a lot.
 */
export function estimateTime(mol: Molecule, c: CalcChoice, hints: EstimateHints = {}): Estimate {
  const level = levelOf(c.level);
  const method = hints.method ?? level.method;
  const atoms = mol.atoms.filter((a) => (element(a.element)?.z ?? 1) > 0).length;
  const nbf = hints.basisFunctions ?? basisFunctions(mol, c.level);
  const sp = singlePoint(method, nbf, atoms);
  const correlated = method === 'mp2' || method === 'ccsdt';
  const grad = sp * (correlated ? 3 : 1.6); // energy + forces
  const hessian = sp * (4 + 0.45 * atoms) * (correlated ? 8 : 1); // analytic second derivatives
  const n = hints.optSteps ?? Math.round(Math.min(100, Math.max(8, 6 + 0.6 * atoms))); // optimization cycles
  const picked = pickedOptions(c.kind, c.options);
  const k = jobKeywords(c);
  const stretch = (part: CostPart) => picked.filter((o) => o.cost && o.cost !== 1 && (o.costOn ?? 'all') === part);
  const factorOf = (list: CalcOption[]) => list.reduce((f, o) => f * (o.cost ?? 1), 1);
  const noteOf = (list: CalcOption[]) => (list.length ? list.map((o) => `${o.label.toLowerCase()} ×${o.cost}`).join(', ') : undefined);
  const optOpts = stretch('opt');
  const freqOpts = stretch('freq');
  /** Pieces in one-core seconds, before the factors on the whole job. */
  const raw: { label: string; t: number; note?: string }[] = [];
  const optimize = (steps: number, label = 'Optimization') => raw.push({ label: `${label}: ~${steps} steps`, t: steps * grad * factorOf(optOpts), note: noteOf(optOpts) });
  const frequencies = () => raw.push({ label: 'Frequencies', t: hessian * factorOf(freqOpts), note: noteOf(freqOpts) });
  if (picked.some((o) => o.hessianFirst)) raw.push({ label: 'Force constants at the start', t: hessian });
  switch (c.kind) {
    case 'sp':
    case 'pop':
      raw.push({ label: 'Energy (one SCF)', t: sp });
      break;
    case 'opt':
      optimize(n);
      break;
    case 'freq':
      frequencies();
      break;
    case 'optfreq':
      optimize(n);
      frequencies();
      break;
    case 'ts': {
      const every = picked.some((o) => o.hessianEveryStep);
      const steps = hints.optSteps ?? (every ? Math.max(5, Math.round(0.6 * n)) : Math.round(1.5 * n));
      optimize(steps, 'Search for the saddle point');
      if (every) raw.push({ label: `Force constants at every step (${steps})`, t: steps * hessian });
      frequencies();
      break;
    }
    case 'irc': {
      const points = Number(/maxpoints=(\d+)/i.exec((k.irc ?? []).join(','))?.[1] ?? 10);
      const ways = (k.irc ?? []).some((p) => /^(forward|reverse)$/i.test(p)) ? 1 : 2;
      raw.push({ label: 'Force constants at the start', t: hessian });
      if (hints.optSteps) raw.push({ label: `Path: ${hints.optSteps} points`, t: hints.optSteps * 4 * grad });
      else raw.push({ label: `Path: ${ways === 2 ? 'both ways' : 'one way'}, up to ${points} points${ways === 2 ? ' each' : ''}`, t: ways * points * 4 * grad });
      break;
    }
    case 'scan':
      if (c.options.includes('freeze')) optimize(n);
      else if (hints.optSteps) optimize(hints.optSteps, 'Scan, all points');
      else {
        const points = Math.max(1, Math.round(c.steps)) + 1;
        const each = Math.max(4, Math.round(0.6 * n));
        raw.push({ label: `Scan: ${points} points, ~${each} optimization steps each`, t: points * each * grad * factorOf(optOpts), note: noteOf(optOpts) });
      }
      break;
    case 'td':
      raw.push({ label: 'Excited states', t: sp * 6 });
      break;
    case 'nmr':
      raw.push({ label: 'Shieldings (GIAO)', t: sp * 3 });
      break;
  }
  const factors: { label: string; factor: number }[] = stretch('all').map((o) => ({ label: o.label, factor: o.cost! }));
  if (c.solvent) factors.push({ label: `Solvent (SMD, ${c.solvent})`, factor: 1.3 });
  const cores = Math.max(1, c.cores);
  if (cores > 1) factors.push({ label: `${cores} cores`, factor: 1 / speedup(cores) });
  const speed = hints.speed ?? 1;
  if (Math.abs(speed - 1) > 1e-6) factors.push({ label: 'Tuned to your computer', factor: speed });
  const whole = factors.reduce((f, x) => f * x.factor, 1);
  const parts = raw.map((p) => ({ label: p.label, seconds: p.t * whole, ...(p.note && { note: p.note }) }));
  const mid = parts.reduce((t, p) => t + p.seconds, 0);
  return { low: mid * 0.4, high: mid * 2.5, mid, cpu: mid * cores, cores, basisFunctions: nbf, parts, factors, scale: whole };
}

/** A finished Gaussian run, as read from its .log. */
export interface FinishedRun {
  route: string;
  /** "Job cpu time", added up over the job's steps. */
  cpuSeconds: number;
  nproc?: number;
  basisFunctions?: number;
  /** Geometries in the file (optimization steps, scan or IRC points). */
  optSteps?: number;
}

/**
 * What the guide would have guessed for a finished run, and how much slower (speed above 1) or faster this computer
 * is than that guess. Compares CPU time, which every Gaussian version prints.
 */
export function compareRun(mol: Molecule, run: FinishedRun): { guessCpu: number; speed: number; choice: CalcChoice } | null {
  if (!(run.cpuSeconds > 0) || !mol.atoms.length) return null;
  const g = guessChoice(run.route);
  const kind = g.kind ?? 'sp';
  const choice: CalcChoice = { kind, options: g.options ?? [], level: g.level ?? typeOf(kind).level, solvent: g.solvent ?? '', cores: run.nproc ?? 1, memoryGB: 4, checkpoint: false, steps: 10, stepSize: 0.1 };
  const opt = ['opt', 'optfreq', 'ts', 'scan', 'irc'].includes(kind);
  const e = estimateTime(mol, choice, { basisFunctions: run.basisFunctions, optSteps: opt && run.optSteps ? run.optSteps : undefined, method: g.level ? undefined : methodOf(run.route) });
  if (!(e.cpu > 0)) return null;
  return { guessCpu: e.cpu, speed: Math.min(100, Math.max(0.01, run.cpuSeconds / e.cpu)), choice };
}

const unit = (s: number): [number, string] => {
  if (s < 90) return [s, 's'];
  if (s < 90 * 60) return [s / 60, 'min'];
  if (s < 48 * 3600) return [s / 3600, 'h'];
  if (s < 60 * 86400) return [s / 86400, 'days'];
  if (s < 3 * 365 * 86400) return [s / (7 * 86400), 'weeks'];
  return [s / (365 * 86400), 'years'];
};
const nice = (v: number) => (v < 10 ? Math.max(1, Math.round(v)) : Math.round(v / 5) * 5 || 5);

/** "about 5–30 min", "under a minute", "1–6 h". */
export function formatEstimate(e: Pick<Estimate, 'low' | 'high'>): string {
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

/** One length of time, short: "40 s", "12 min", "2.5 h", "3 days", "5 weeks". */
export function formatDuration(s: number): string {
  if (s < 1) return 'under 1 s';
  const [v, u] = unit(s);
  const shown = v < 10 && u !== 's' ? Math.round(v * 10) / 10 : Math.round(v);
  return `${shown} ${u === 'days' && shown === 1 ? 'day' : u === 'weeks' && shown === 1 ? 'week' : u === 'years' && shown === 1 ? 'year' : u}`;
}

/** 1 (minutes) to 5 (weeks): for a small cost meter. */
export function costLevel(e: Pick<Estimate, 'mid'>): number {
  const mid = e.mid;
  return mid < 300 ? 1 : mid < 3600 ? 2 : mid < 6 * 3600 ? 3 : mid < 3 * 86400 ? 4 : 5;
}

/** Memory to ask for: enough for the integrals of this size, more for correlated methods. */
export function suggestMemory(nbf: number, levelId: string): number {
  const m = levelOf(levelId).method;
  const base = nbf < 300 ? 4 : nbf < 800 ? 8 : nbf < 1500 ? 16 : 32;
  return m === 'mp2' || m === 'ccsdt' ? base * 2 : base;
}
