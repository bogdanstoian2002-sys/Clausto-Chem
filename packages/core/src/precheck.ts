import { element, isDummySymbol } from './elements';
import { counterpoiseCount, fragmentNumbers, fragmentsOf } from './counterpoise';
import { components, idealBondLength, formula, spinMismatch, type Molecule } from './molecule';
import { distance } from './vec';

/**
 * Looking over the input before it is submitted.
 *
 * The companion to reading a failed job: the same mistakes, caught before the queue instead of after. Almost
 * everything here is something that costs a person a day — the job sits in the queue overnight, runs, and dies on
 * a line of Fortran about an atomic number out of range, or worse, finishes and quietly answers a question nobody
 * asked because two atoms were on top of each other or the scan lines were never read.
 *
 * Every rule in here is one that can be decided from the structure and the route alone. Anything that needs to
 * know what the person meant (is this complex really two molecules? is this geometry near a saddle point?) is
 * said as a note, not an error. Nothing here edits anything: it reports.
 */

export type Severity = 'stop' | 'warn' | 'note';

export interface Check {
  id: string;
  severity: Severity;
  /** One line, in plain words, saying what is wrong. */
  say: string;
  /** What to do about it. */
  fix?: string;
  /** The atoms it is about, so the panel can select them. */
  atoms?: number[];
  /** A route line that would put it right, where that is the whole fix. */
  route?: string;
}

const ORDER: Record<Severity, number> = { stop: 0, warn: 1, note: 2 };

/** Pople basis sets are only parameterised to krypton; past that Gaussian stops with "atomic number out of range". */
const POPLE = /\b([3-6]-[23]1\+{0,2}G|6-311\+{0,2}G|STO-3G)/i;
const KRYPTON = 36;

const hasDiffuse = (route: string) => /\+|aug-?cc|def2-?[sqt]zvpd|ma-def2/i.test(route);

/** The basis set as written in the route line (the part after the slash), when there is one. */
function basisOf(route: string): string {
  const m = /(^|\s)[A-Za-z0-9()+,*-]+\/([A-Za-z0-9()+,*-]+)/.exec(route.replace(/^\s*#[pntPNT]?/, ''));
  return m?.[2] ?? '';
}

/** `B 1 5 S 10 0.1` and friends from the end of the file: the lines Gaussian only reads with opt=modredundant. */
function redundantLines(trailing: string): { line: string; kind: string; atoms: number[]; scan: boolean }[] {
  const out: { line: string; kind: string; atoms: number[]; scan: boolean }[] = [];
  for (const raw of trailing.split('\n')) {
    const parts = raw.trim().split(/\s+/);
    const kind = parts[0]?.toUpperCase();
    const want = kind === 'B' ? 2 : kind === 'A' ? 3 : kind === 'D' ? 4 : 0;
    if (!want) continue;
    const atoms = parts.slice(1, 1 + want).map((x) => Number(x) - 1);
    if (atoms.length !== want || atoms.some((i) => !Number.isInteger(i) || i < 0)) continue;
    out.push({ line: raw.trim(), kind, atoms, scan: parts[1 + want]?.toUpperCase() === 'S' });
  }
  return out;
}

const list = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/**
 * Everything worth saying about this input before it is run, worst first. An empty list means nothing here can be
 * decided against it — not that the calculation is a good idea.
 */
export function precheck(mol: Molecule): Check[] {
  const out: Check[] = [];
  const real = mol.atoms.map((a, i) => ({ a, i })).filter(({ a }) => !isDummySymbol(a.element));
  if (!real.length) return out;
  const { job } = mol;
  const route = job.route;
  const basis = basisOf(route);
  const k = route.toLowerCase();

  // ---- the structure -------------------------------------------------------

  // two atoms in the same place: a duplicate from a bad paste or merge. Gaussian stops on "small interatomic
  // distances", and when it does not, the SCF will not converge.
  const tooClose: number[] = [];
  for (let x = 0; x < real.length; x++) {
    for (let y = x + 1; y < real.length; y++) {
      const d = distance(real[x].a.position, real[y].a.position);
      if (d < 0.5 * idealBondLength(real[x].a.element, real[y].a.element) || d < 0.4) tooClose.push(real[x].i, real[y].i);
    }
  }
  if (tooClose.length) {
    const pairs = tooClose.length / 2;
    out.push({
      id: 'overlap',
      severity: 'stop',
      say: `${list(pairs, 'pair')} of atoms ${pairs === 1 ? 'is' : 'are'} almost on top of each other.`,
      fix: 'Nearly always the same atom twice, from a paste or a merge. Delete the duplicate; Gaussian stops on "small interatomic distances", and if it does not, the SCF will not converge.',
      atoms: [...new Set(tooClose)],
    });
  }

  // a structure straight out of the PDB has no hydrogens at all, and a QM job on it is meaningless
  const heavy = real.filter(({ a }) => element(a.element) && element(a.element)!.z > 1);
  const hydrogens = real.length - heavy.length;
  if (!hydrogens && heavy.some(({ a }) => /^[CNOPS]$/.test(a.element))) {
    out.push({
      id: 'no-hydrogens',
      severity: 'stop',
      say: 'There is not one hydrogen in this structure.',
      fix: 'Crystal structures are usually deposited without them. Add them before running anything: a calculation on a molecule missing its hydrogens answers a question about a different molecule.',
    });
  }

  // bonds drawn far from any sensible length: usually a structure built by hand that was never cleaned up
  const stretched = mol.bonds.filter((b) => {
    const [x, y] = [mol.atoms[b.a], mol.atoms[b.b]];
    if (!x || !y || isDummySymbol(x.element) || isDummySymbol(y.element)) return false;
    const want = idealBondLength(x.element, y.element);
    const d = distance(x.position, y.position);
    return d > want * 1.4 || d < want * 0.7;
  });
  if (stretched.length) {
    out.push({
      id: 'bond-length',
      severity: 'warn',
      say: `${list(stretched.length, 'bond')} ${stretched.length === 1 ? 'is' : 'are'} far from a sensible length.`,
      fix: 'Run the broom (a quick force-field clean-up) before the real optimization. An optimization started from a badly drawn geometry wanders, takes many more steps, and often ends somewhere else entirely.',
      atoms: [...new Set(stretched.flatMap((b) => [b.a, b.b]))],
    });
  }

  // several molecules in the box: fine for a complex, worth saying when one of them is off on its own
  const parts = components(mol).filter((c) => c.some((i) => !isDummySymbol(mol.atoms[i].element)));
  if (parts.length > 1) {
    const centre = (c: number[]) => c.reduce((s, i) => [s[0] + mol.atoms[i].position[0] / c.length, s[1] + mol.atoms[i].position[1] / c.length, s[2] + mol.atoms[i].position[2] / c.length] as [number, number, number], [0, 0, 0] as [number, number, number]);
    // measure the others against the biggest piece: with two fragments every one is far from every other, and
    // saying so about both is no help. The thing left behind by an edit is the small one.
    const main = [...parts].sort((a, b) => b.length - a.length)[0];
    const far = parts.filter((c) => c !== main && distance(centre(c), centre(main)) > 10);
    out.push({
      id: 'fragments',
      severity: far.length ? 'warn' : 'note',
      say: `This is ${list(parts.length, 'separate molecule')}: ${parts.map((c) => formula(mol, c)).join(' + ')}.${far.length ? ` ${far.map((c) => formula(mol, c)).join(', ')} ${far.length === 1 ? 'is' : 'are'} more than 10 Å from the main one.` : ''}`,
      fix: far.length
        ? 'A fragment that far away interacts with nothing, so it only adds cost. If it is meant to be part of a complex, move it in; if it was left behind by an edit, delete it.'
        : 'Right for a complex or an ion pair. If it is not meant to be one, something is in the file that should not be. Remember the charge is for the whole box, not one molecule.',
      atoms: far.flat(),
    });
  }

  // ---- the job -------------------------------------------------------------

  const spin = spinMismatch(mol);
  if (spin) out.push({ id: 'spin', severity: 'stop', say: `${spin}.`, fix: 'Gaussian refuses this outright: the number of electrons and the multiplicity have to agree.' });

  // Pople basis sets stop at krypton; this is the "atomic number out of range" that kills a queued job overnight
  const heavyElements = [...new Set(real.filter(({ a }) => (element(a.element)?.z ?? 0) > KRYPTON).map(({ a }) => a.element))];
  if (heavyElements.length && POPLE.test(basis)) {
    out.push({
      id: 'basis-range',
      severity: 'stop',
      say: `${basis} has no parameters for ${heavyElements.join(', ')}.`,
      fix: 'Pople basis sets stop at krypton, and Gaussian ends with "atomic number out of range". Use def2-SVP or def2-TZVP, which cover the whole table and put an effective core potential on the heavy atoms, or LANL2DZ.',
      atoms: real.filter(({ a }) => (element(a.element)?.z ?? 0) > KRYPTON).map(({ i }) => i),
    });
  }

  // an anion without diffuse functions: the extra electron has nowhere to go, so the energy is simply wrong
  if (job.charge < 0 && basis && !hasDiffuse(basis)) {
    out.push({
      id: 'anion-diffuse',
      severity: 'warn',
      say: `This is an anion (charge ${job.charge}) and ${basis} has no diffuse functions.`,
      fix: 'An anion holds its outermost electrons loosely and needs them: 6-31+G(d) instead of 6-31G(d), or aug-cc-pVDZ, or def2-TZVPD. Without them the energy comes out too high and any comparison with a neutral is meaningless.',
      route: basis && /^6-31G/i.test(basis) ? route.replace(/6-31G/i, '6-31+G') : undefined,
    });
  }

  // a charged species in vacuum: it runs, it converges, and the number is not comparable with anything
  if (job.charge !== 0 && !/scrf/i.test(k)) {
    out.push({
      id: 'ion-gas',
      severity: 'note',
      say: `A charge of ${job.charge} with no solvent model: this is an ion in vacuum.`,
      fix: 'It will run, but the energy of a bare ion in the gas phase is far from its energy in solution, so it cannot be compared with anything measured. Add SCRF=(SMD,Solvent=Water) or whichever solvent you used.',
    });
  }

  // scan and constraint lines are only read when the route asks for them; otherwise they are silently ignored
  const redundants = redundantLines(job.trailing);
  const modredundant = /modredundant/i.test(k);
  if (redundants.length && !modredundant) {
    out.push({
      id: 'modredundant-missing',
      severity: 'stop',
      say: `${list(redundants.length, 'scan or constraint line')} ${redundants.length === 1 ? 'is' : 'are'} at the end of the file, but the route does not say opt=modredundant.`,
      fix: 'Gaussian reads those lines only with opt=modredundant. Without it they are ignored without a word, and the job runs as an ordinary optimization, which is the quietest way to waste a day of queue time.',
      route: /\bopt\b/i.test(route) ? route.replace(/\bopt(?!=)/i, 'opt=modredundant') : undefined,
      atoms: [...new Set(redundants.flatMap((r) => r.atoms))].filter((i) => i < mol.atoms.length),
    });
  }
  if (modredundant && !redundants.length) {
    out.push({
      id: 'modredundant-empty',
      severity: 'stop',
      say: 'The route asks for opt=modredundant, but there are no scan or constraint lines after the geometry.',
      fix: 'Gaussian expects at least one line such as "B 1 2 S 10 0.1". Set the scan up in the calculation guide, which writes the line for you.',
    });
  }
  const outOfRange = redundants.flatMap((r) => r.atoms).filter((i) => i >= mol.atoms.length || i < 0);
  if (outOfRange.length) {
    out.push({
      id: 'modredundant-range',
      severity: 'stop',
      say: `A scan or constraint line names atom ${Math.max(...outOfRange) + 1}, and this structure has only ${mol.atoms.length}.`,
      fix: 'The line was written for a different structure, or atoms have been deleted since. Set the scan up again on the atoms you mean.',
    });
  }

  // a transition-state search from a guessed geometry, with no force constants to start from
  const ts = /opt\s*=?\s*\(?[^)]*\bts\b/i.test(route);
  if (ts && !/calcfc|calcall|readfc|rcfc/i.test(k)) {
    out.push({
      id: 'ts-nofc',
      severity: 'warn',
      say: 'This is a transition-state search with no force constants to start from.',
      fix: 'Gaussian guesses the Hessian, and from a hand-drawn guess that guess is usually wrong, so the search climbs the wrong way and fails. Add calcfc: opt=(ts,calcfc,noeigentest).',
      route: route.replace(/opt\s*=?\s*\(?([^)\s]*)\)?/i, (m, inner: string) => `opt=(${[...new Set([...inner.split(','), 'calcfc', 'noeigentest'].filter(Boolean))].join(',')})`),
    });
  }

  // freezing atoms does nothing when nothing is going to move
  const frozen = mol.atoms.map((a, i) => (a.frozen ? i : -1)).filter((i) => i >= 0);
  if (frozen.length && !/\bopt\b|\bopt=/i.test(k) && !/\birc\b/i.test(k)) {
    out.push({
      id: 'frozen-no-opt',
      severity: 'warn',
      say: `${list(frozen.length, 'atom')} ${frozen.length === 1 ? 'is' : 'are'} frozen, but nothing in this job moves.`,
      fix: 'Freezing only means something in an optimization. Either this was meant to be an opt, or the frozen atoms are left over from an earlier one.',
      atoms: frozen,
    });
  }

  // an ONIOM input whose layers were never assigned
  if (/oniom/i.test(k) && !mol.atoms.some((a) => a.layer)) {
    out.push({ id: 'oniom-nolayers', severity: 'stop', say: 'The route asks for ONIOM, but no atom has been put in a layer.', fix: 'Every atom needs an H, M or L. Set the layers up from the Region panel, which also writes the link atoms.' });
  }

  // counterpoise: the fragments and the route have to agree, and the fragment charges have to add up
  const asked = counterpoiseCount(route);
  const numbers = fragmentNumbers(mol);
  const unassigned = mol.atoms.map((a, i) => (a.fragment ? -1 : i)).filter((i) => i >= 0 && !isDummySymbol(mol.atoms[i].element));
  if (asked !== null && !numbers.length) {
    out.push({
      id: 'counterpoise-nofragments',
      severity: 'stop',
      say: `The route asks for counterpoise=${asked}, but no atom has been put in a fragment.`,
      fix: 'Every atom needs Fragment=1 or Fragment=2. Set them up from the interaction-energy dialog, which works them out from the structure.',
    });
  }
  if (asked !== null && numbers.length && asked !== numbers.length) {
    out.push({
      id: 'counterpoise-count',
      severity: 'stop',
      say: `The route asks for counterpoise=${asked}, but the atoms are divided into ${numbers.length} fragments.`,
      fix: `Gaussian stops on this. Either write counterpoise=${numbers.length} or put the atoms in ${asked} fragments.`,
    });
  }
  if (asked !== null && numbers.length && unassigned.length) {
    out.push({
      id: 'counterpoise-left-out',
      severity: 'stop',
      say: `${list(unassigned.length, 'atom')} ${unassigned.length === 1 ? 'is' : 'are'} in no fragment at all.`,
      fix: 'A counterpoise job needs every atom in one of the fragments: the fragments together are the complex.',
      atoms: unassigned,
    });
  }
  if (numbers.length > 1 && asked === null) {
    out.push({
      id: 'counterpoise-notasked',
      severity: 'warn',
      say: `The atoms are divided into ${numbers.length} fragments, but the route does not ask for a counterpoise calculation.`,
      fix: `The fragments do nothing on their own. Add counterpoise=${numbers.length} to get the corrected interaction energy, or clear the fragments.`,
      route: `${route.trim()} counterpoise=${numbers.length}`,
    });
  }
  if (numbers.length > 1 && mol.job.fragments?.length === numbers.length) {
    const sum = mol.job.fragments.reduce((t, f) => t + f.charge, 0);
    if (sum !== mol.job.charge) {
      out.push({
        id: 'counterpoise-charges',
        severity: 'stop',
        say: `The fragment charges add up to ${sum > 0 ? '+' : ''}${sum}, but the complex is ${mol.job.charge > 0 ? '+' : ''}${mol.job.charge}.`,
        fix: 'The fragments are the complex taken apart, so their charges have to add up to its charge. Gaussian refuses the input otherwise.',
      });
    }
  }
  // a counterpoise job on something that is already in one piece is measuring an interaction with nothing
  if (asked !== null && asked > 1 && fragmentsOf(mol).length === 1) {
    out.push({
      id: 'counterpoise-bonded',
      severity: 'warn',
      say: 'This is a counterpoise job, but the structure is all one bonded piece.',
      fix: 'Counterpoise measures what two separate parts do to each other. Cutting a bonded molecule in two makes fragments with unpaired electrons, which is a different calculation and needs the multiplicities to say so.',
    });
  }

  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}

/** One line for the panel: what the worst of it is, or that nothing could be found. */
export function precheckSummary(checks: Check[]): string {
  if (!checks.length) return 'Nothing to flag in this input.';
  const stop = checks.filter((c) => c.severity === 'stop').length;
  const warn = checks.filter((c) => c.severity === 'warn').length;
  const note = checks.length - stop - warn;
  const bits = [stop && `${stop} that will stop the job`, warn && `${warn} worth looking at`, note && `${note} to know about`].filter(Boolean);
  return bits.join(', ');
}
