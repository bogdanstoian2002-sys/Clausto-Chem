import { distance, isDummySymbol, type Molecule, type Vec3 } from '@clausto/core';

/**
 * Writing the same calculation for **ORCA** instead of Gaussian.
 *
 * Gaussian costs money; ORCA is free for academics, and a great many groups run both. The chemistry is the same,
 * but almost nothing about the input file is: the keywords differ, the blocks differ, and — the one that quietly
 * ruins a run — **ORCA counts atoms from 0 while Gaussian counts from 1**, so every frozen atom, every scanned
 * bond and every constraint shifts by one. Translating by hand is where the afternoon goes.
 *
 * So this takes the job as Clausto already holds it (the Gaussian route line, Link 0, charge and multiplicity,
 * the frozen atoms, the ModRedundant lines) and writes the ORCA input that means the same thing, together with
 * a list of everything that could *not* be carried across. The notes matter as much as the file: a translation
 * that silently drops a solvent model or a dispersion correction is worse than no translation at all.
 */

export interface OrcaInput {
  /** The .inp file. */
  text: string;
  /** What could not be carried over, or was carried over only approximately, in plain words. */
  notes: string[];
}

/** Gaussian route tokens, lower-cased: `{ opt: ['ts', 'calcfc'], freq: [] }`. */
function routeTokens(route: string): Record<string, string[]> {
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

/**
 * The functional or wavefunction method, as ORCA spells it. Gaussian's U/R/RO prefix is not part of the name in
 * ORCA, which picks restricted or unrestricted from the multiplicity unless told otherwise.
 */
const METHODS: [RegExp, string, string?][] = [
  [/^(cam-?b3lyp)$/, 'CAM-B3LYP'],
  [/^b3lyp$/, 'B3LYP'],
  [/^b3pw91$/, 'B3PW91'],
  [/^pbe1pbe$|^pbe0$/, 'PBE0'],
  [/^pbepbe$|^pbe$/, 'PBE'],
  [/^bp86$|^b-?p86$/, 'BP86'],
  [/^blyp$/, 'BLYP'],
  [/^tpssh$/, 'TPSSh'],
  [/^tpsstpss$|^tpss$/, 'TPSS'],
  [/^m06$/, 'M06'],
  [/^m062x$|^m06-2x$/, 'M062X'],
  [/^m06l$|^m06-l$/, 'M06L'],
  [/^mn15$/, 'MN15'],
  [/^wb97xd$/, 'wB97X-D3', 'Gaussian’s ωB97X-D uses the older D2 dispersion damping; ORCA’s nearest is wB97X-D3, so the energies will differ slightly. wB97X-V is the modern choice if you are starting fresh.'],
  [/^wb97x$/, 'wB97X'],
  [/^wb97xv$|^wb97x-v$/, 'wB97X-V'],
  [/^b2plyp$/, 'B2PLYP'],
  [/^hf$/, 'HF'],
  [/^mp2$/, 'MP2'],
  [/^mp3$/, 'MP3'],
  [/^ccsd$/, 'CCSD'],
  [/^ccsd\(t\)$/, 'CCSD(T)'],
  [/^am1$/, 'AM1'],
  [/^pm3$/, 'PM3'],
  [/^pm6$|^pm7$/, 'XTB2', 'ORCA has no PM6 or PM7. This asks for GFN2-xTB instead, which is the semi-empirical method ORCA users reach for and is usually better for geometries; it needs the xtb program alongside ORCA. ORCA’s own AM1 and PM3 are there if you want a closer match.'],
];

/** Basis sets: mostly the same names, but ORCA hyphenates the Ahlrichs sets. */
function orcaBasis(basis: string): { name: string; note?: string } {
  const b = basis.trim();
  const low = b.toLowerCase().replace(/[\s-]/g, '');
  if (low === 'gen' || low === 'genecp') return { name: 'def2-SVP', note: 'The basis set was given as Gen/GenECP, which means it was spelled out at the end of the Gaussian file. That part cannot be translated, so def2-SVP stands in it: replace it, or add a %basis block.' };
  const def2 = /^def2(svp|svpd|tzvp|tzvpp|tzvpd|qzvp|qzvpp)$/.exec(low);
  if (def2) return { name: `def2-${def2[1].toUpperCase()}` };
  if (low === 'lanl2dz') return { name: 'LANL2DZ' };
  if (low === 'sdd') return { name: 'SDD' };
  const cc = /^(aug)?cc?pv([dtq5])z(pp)?$/.exec(low);
  if (cc) return { name: `${cc[1] ? 'aug-' : ''}cc-pV${cc[2].toUpperCase()}Z${cc[3] ? '-PP' : ''}` };
  // Pople sets (6-31G(d), 6-311+G(2d,p)…) are spelled the same way in both programs
  return { name: b };
}

const SOLVENTS: Record<string, string> = {
  water: 'water',
  h2o: 'water',
  methanol: 'methanol',
  ethanol: 'ethanol',
  acetonitrile: 'acetonitrile',
  dimethylsulfoxide: 'dmso',
  dmso: 'dmso',
  dichloromethane: 'ch2cl2',
  chloroform: 'chloroform',
  tetrahydrofuran: 'thf',
  thf: 'thf',
  toluene: 'toluene',
  benzene: 'benzene',
  'n-hexane': 'hexane',
  hexane: 'hexane',
  cyclohexane: 'cyclohexane',
  acetone: 'acetone',
  pyridine: 'pyridine',
  ammonia: 'ammonia',
  'carbontetrachloride': 'ccl4',
  ccl4: 'ccl4',
  'n-octanol': 'octanol',
  octanol: 'octanol',
};

/** A ModRedundant line from the end of a Gaussian file, with its atoms already turned 0-based for ORCA. */
interface Redundant {
  kind: 'B' | 'A' | 'D';
  atoms: number[];
  /** A scan: how many steps and how big each one is. */
  scan?: { steps: number; step: number };
  frozen: boolean;
}

function readRedundants(trailing: string): Redundant[] {
  const out: Redundant[] = [];
  for (const raw of trailing.split('\n')) {
    const parts = raw.trim().split(/\s+/);
    const kind = parts[0]?.toUpperCase();
    if (kind !== 'B' && kind !== 'A' && kind !== 'D') continue;
    const want = kind === 'B' ? 2 : kind === 'A' ? 3 : 4;
    const atoms = parts.slice(1, 1 + want).map((x) => Number(x) - 1);
    if (atoms.length !== want || atoms.some((i) => !Number.isInteger(i) || i < 0)) continue;
    const rest = parts.slice(1 + want);
    const verb = rest[0]?.toUpperCase();
    if (verb === 'S') out.push({ kind, atoms, frozen: false, scan: { steps: Number(rest[1]) || 0, step: Number(rest[2]) || 0 } });
    else if (verb === 'F') out.push({ kind, atoms, frozen: true });
  }
  return out;
}

const measure = (mol: Molecule, r: Redundant): number | null => {
  const p = (i: number): Vec3 | null => mol.atoms[i]?.position ?? null;
  const [a, b, c, d] = r.atoms.map(p);
  if (r.kind === 'B') return a && b ? distance(a, b) : null;
  if (r.kind === 'A') return a && b && c ? angleOf(a, b, c) : null;
  return a && b && c && d ? dihedralOf(a, b, c, d) : null;
};

const sub3 = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot3 = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross3 = (p: Vec3, q: Vec3): Vec3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const len3 = (p: Vec3) => Math.hypot(p[0], p[1], p[2]);

function angleOf(a: Vec3, b: Vec3, c: Vec3): number {
  const u = sub3(a, b);
  const v = sub3(c, b);
  const d = len3(u) * len3(v);
  return d ? (Math.acos(Math.min(1, Math.max(-1, dot3(u, v) / d))) * 180) / Math.PI : 0;
}

function dihedralOf(a: Vec3, b: Vec3, c: Vec3, d: Vec3): number {
  const b1 = sub3(b, a);
  const b2 = sub3(c, b);
  const b3 = sub3(d, c);
  const n1 = cross3(b1, b2);
  const n2 = cross3(b2, b3);
  const m = cross3(n1, b2.map((x) => x / (len3(b2) || 1)) as Vec3);
  return (Math.atan2(dot3(m, n2), dot3(n1, n2)) * 180) / Math.PI;
}

/**
 * The same job, written for ORCA. `mol.job` is Clausto's Gaussian job as it would be written to a .gjf; what comes
 * back is the .inp text and the list of things the translation could not carry.
 */
export function writeOrcaInput(mol: Molecule): OrcaInput {
  const { job } = mol;
  const notes: string[] = [];
  const k = routeTokens(job.route);
  const keywords: string[] = [];
  const blocks: string[] = [];

  // ---- method and basis set ------------------------------------------------
  // Gaussian writes them as one token, "B3LYP/6-31G(d)"; ORCA writes them as two keywords.
  const slash = /(^|\s)([A-Za-z0-9()+,*-]+)\/([A-Za-z0-9()+,*-]+)/.exec(job.route.replace(/^\s*#[pntPNT]?/, ''));
  const rawMethod = (slash?.[2] ?? Object.keys(k).find((t) => METHODS.some(([re]) => re.test(unprefix(t)))) ?? 'B3LYP').trim();
  const open = job.multiplicity !== 1;
  const prefix = /^(u|ro|r)(?=[a-z])/i.exec(rawMethod)?.[1]?.toLowerCase();
  const bare = unprefix(rawMethod);
  const found = METHODS.find(([re]) => re.test(bare));
  if (found) {
    keywords.push(found[1]);
    if (found[2]) notes.push(found[2]);
  } else {
    keywords.push(rawMethod);
    notes.push(`"${rawMethod}" was copied across as it stands: check ORCA spells it the same way, and that it is a method ORCA has.`);
  }
  if (prefix === 'ro') notes.push('The Gaussian route asked for a restricted open-shell method (RO…). ORCA writes that as ! ROHF or ! ROKS and it behaves differently, so this input leaves it unrestricted; add ! ROKS if you need it.');
  else if (prefix === 'u' && !open) keywords.push('UKS');
  if (slash) {
    const { name, note } = orcaBasis(slash[3]);
    keywords.push(name);
    if (note) notes.push(note);
  } else if (!/^(am1|pm3|xtb2)$/i.test(keywords[0])) {
    keywords.push('def2-SVP');
    notes.push('The route line named no basis set, so def2-SVP stands in. ORCA always needs one written out.');
  }

  // ---- dispersion ----------------------------------------------------------
  const disp = (k.empiricaldispersion ?? []).join(' ');
  if (/gd3bj/.test(disp)) keywords.push('D3BJ');
  else if (/gd3/.test(disp)) keywords.push('D3ZERO');
  else if (disp) notes.push(`The dispersion correction "${disp}" has no direct ORCA keyword; D3BJ or D4 are the usual choices.`);

  // ---- what kind of job ----------------------------------------------------
  const opt = k.opt ?? (Object.hasOwn(k, 'opt') ? [] : null);
  const isTs = !!opt?.includes('ts');
  const scans = readRedundants(job.trailing).filter((r) => r.scan);
  const constraints = readRedundants(job.trailing).filter((r) => r.frozen);
  if (opt) keywords.push(isTs ? 'OptTS' : opt.includes('tight') || opt.includes('verytight') ? 'TightOpt' : 'Opt');
  if (Object.hasOwn(k, 'freq')) keywords.push('Freq');
  if (Object.hasOwn(k, 'irc')) {
    keywords.push('IRC');
    notes.push('ORCA’s IRC starts from a transition state and needs its Hessian: give it the .hess file from the frequency job with %irc Hess_Filename "job.hess" end, or let it compute one.');
  }
  if (Object.hasOwn(k, 'nmr')) keywords.push('NMR');
  if (k.scf?.includes('tight') || k.scf?.includes('verytight')) keywords.push('TightSCF');
  if (k.int?.includes('ultrafine') || k.int?.includes('superfine')) {
    keywords.push('DefGrid3');
    notes.push('Gaussian’s ultrafine grid is roughly ORCA’s DefGrid3. ORCA 5 and later already default to a grid of about that quality, so you can drop it.');
  }
  if (Object.hasOwn(k, 'td')) {
    const roots = Number(/nstates=(\d+)/.exec((k.td ?? []).join(','))?.[1]) || 10;
    const triplets = (k.td ?? []).includes('triplets');
    blocks.push(['%tddft', `  NRoots ${roots}`, ...(triplets ? ['  Triplets true'] : []), 'end'].join('\n'));
  }
  if (k.freq?.includes('raman')) notes.push('Raman activities are not part of ORCA’s ordinary frequency job: add %elprop Polar 1 end, and ORCA computes them numerically, which costs considerably more than in Gaussian.');
  if (k.pop?.some((p) => /nbo|npa/.test(p))) notes.push('ORCA does not do NBO itself; it writes a .47 file for the separate NBO program (%output print[P_NBO] 1 end). Löwdin and Mulliken charges, and Mayer bond orders, are printed anyway.');
  if (mol.atoms.some((a) => a.layer)) notes.push('This is an ONIOM calculation. ORCA’s equivalent is QM/QM2 or QM/MM with its own %qmmm block and a force field for the low layer, which is too different to translate: only the geometry and the high-layer method came across.');

  // ---- solvent -------------------------------------------------------------
  const scrf = (k.scrf ?? []).join(',');
  // the tokens are lower-cased for matching, but say the solvent back to the reader the way they wrote it
  const solventName = /solvent\s*=\s*([\w-]+)/i.exec(job.route)?.[1] ?? /solvent=([\w-]+)/.exec(scrf)?.[1] ?? '';
  if (scrf || solventName) {
    const orcaSolvent = SOLVENTS[solventName.toLowerCase().replace(/\s/g, '')];
    if (orcaSolvent) {
      keywords.push(`CPCM(${orcaSolvent})`);
      if (/smd/.test(scrf)) blocks.push(['%cpcm', '  smd true', `  SMDsolvent "${orcaSolvent}"`, 'end'].join('\n'));
    } else {
      notes.push(`ORCA’s CPCM has no solvent called "${solventName || 'that'}". Pick the nearest one it knows, or give the dielectric constant yourself with %cpcm epsilon … refrac … end.`);
    }
  }

  // ---- geometry block: Hessian, constraints, scan --------------------------
  const geom: string[] = [];
  if (isTs || opt?.includes('calcfc') || opt?.includes('calcall')) geom.push('  Calc_Hess true');
  const maxcycles = Number(/maxcycles?=(\d+)/.exec((k.opt ?? []).join(','))?.[1]);
  if (maxcycles) geom.push(`  MaxIter ${maxcycles}`);
  if (scans.length) {
    geom.push('  Scan');
    for (const s of scans) {
      const from = measure(mol, s);
      const steps = s.scan!.steps;
      const to = from === null ? null : from + steps * s.scan!.step;
      const idx = s.atoms.join(' ');
      if (from === null || to === null) geom.push(`    ${s.kind} ${idx} = ?, ?, ${steps + 1}   # could not read the starting value from the structure`);
      else geom.push(`    ${s.kind} ${idx} = ${from.toFixed(4)}, ${to.toFixed(4)}, ${steps + 1}`);
    }
    geom.push('  end');
    notes.push('Gaussian scans from where the structure is, by a step size, so many steps. ORCA wants the first and last value and how many points, which is what this works out from your geometry: check the end point is where you meant to stop.');
  }
  const frozenAtoms = mol.atoms.map((a, i) => (a.frozen ? i : -1)).filter((i) => i >= 0);
  if (frozenAtoms.length || constraints.length) {
    geom.push('  Constraints');
    for (const i of frozenAtoms) geom.push(`    {C ${i} C}`);
    for (const c of constraints) geom.push(`    {${c.kind} ${c.atoms.join(' ')} C}`);
    geom.push('  end');
  }
  // the warning belongs wherever an atom number was written, scans included: a scanned bond on the wrong pair of
  // atoms is the same mistake as a frozen atom on the wrong one, and just as quiet
  if (scans.length || frozenAtoms.length || constraints.length) {
    const what = [scans.length && 'scanned coordinate', (frozenAtoms.length || constraints.length) && 'frozen atom and constraint'].filter(Boolean).join(', every ');
    notes.push(`ORCA numbers atoms from 0 and Gaussian from 1, so every ${what} above has been shifted down by one. That shift is the usual reason a hand-translated input ends up working on the wrong atoms.`);
  }
  if (geom.length) blocks.push(['%geom', ...geom, 'end'].join('\n'));

  // ---- cores and memory ----------------------------------------------------
  const link0 = job.link0.join(' ');
  const cores = Number(/%nprocshared?=(\d+)/i.exec(link0)?.[1] ?? /%nproc=(\d+)/i.exec(link0)?.[1]) || 0;
  const memMb = memoryMb(link0);
  const head: string[] = [];
  if (cores > 1) head.push(`%pal nprocs ${cores} end`);
  if (memMb) {
    // ORCA's %maxcore is per core, not for the whole job, and it is a soft limit: the usual advice is to leave
    // it about a quarter below what the machine really has, or ORCA overshoots and the queue kills the job.
    const perCore = Math.max(200, Math.floor((memMb * 0.75) / Math.max(1, cores)));
    head.push(`%maxcore ${perCore}`);
    notes.push(`%maxcore is memory per core, where Gaussian's %mem is for the whole job: ${memMb} MB over ${Math.max(1, cores)} core${cores === 1 ? '' : 's'} is ${perCore} MB each, which leaves the quarter of headroom ORCA's manual asks for.`);
  }

  // ---- the file ------------------------------------------------------------
  const out: string[] = [];
  if (job.title.trim()) out.push(`# ${job.title.trim()}`);
  out.push(`! ${keywords.join(' ')}`);
  out.push(...head);
  for (const b of blocks) out.push('', b);
  out.push('', `* xyz ${job.charge} ${job.multiplicity}`);
  const dummies = mol.atoms.filter((a) => isDummySymbol(a.element)).length;
  for (const a of mol.atoms) {
    if (isDummySymbol(a.element)) continue;
    out.push(`  ${a.element.padEnd(4)}${a.position.map((v) => v.toFixed(8).padStart(16)).join('')}`);
  }
  out.push('*', '');
  if (dummies) notes.push(`${dummies} dummy atom${dummies === 1 ? '' : 's'} (X) ${dummies === 1 ? 'was' : 'were'} left out: ORCA has no dummy atoms, only ghost atoms (an element written as "C:") that carry basis functions.`);
  if (!keywords.some((x) => /^(opt|optts|tightopt)$/i.test(x)) && !Object.hasOwn(k, 'freq') && !Object.hasOwn(k, 'irc')) notes.push('No job type is in the keyword line, so ORCA will do a single-point energy, which is what the Gaussian route asked for.');
  return { text: out.join('\n'), notes };
}

const unprefix = (s: string) => s.toLowerCase().replace(/^(u|ro|r)(?=[a-z])/, '');

function memoryMb(link0: string): number {
  const m = /%mem=(\d+)\s*(kb|mb|gb|tb|kw|mw|gw)?/i.exec(link0);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = (m[2] ?? 'mb').toLowerCase();
  // a Gaussian "word" is 8 bytes
  const mb: Record<string, number> = { kb: 1 / 1024, mb: 1, gb: 1024, tb: 1024 * 1024, kw: 8 / 1024, mw: 8, gw: 8 * 1024 };
  return Math.round(n * (mb[unit] ?? 1));
}
