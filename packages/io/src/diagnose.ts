/**
 * What went wrong, in plain words. Gaussian says "Error termination request processed by link 9999" or "FormBX had a
 * problem" and leaves you to work out that the optimization ran out of steps, or that an angle went linear and broke
 * the internal coordinates. This reads the output and says what happened, what it means and what to do, and hands the
 * app the change to make to the route line so it can write the fixed input itself.
 *
 * It also catches the quiet failures, the ones that cost weeks because nothing looks wrong: a minimization that ended
 * on a saddle point, a transition state with no imaginary frequency, an unrestricted job whose spin is contaminated.
 */
import type { GaussianLog, VibrationalMode } from './gaussian-log';

export type Severity = 'error' | 'warning' | 'note';

/** A change to the route line that fixes the problem: keywords to add, and ones to take out first. */
export interface RouteFix {
  /** Keywords to add, e.g. `['scf=xqc']`. */
  add?: string[];
  /**
   * Keywords to drop, by their head word (`'opt'` drops `opt=(ts,calcfc)`), or to rewrite when the whole keyword
   * should change (`{ from: 'opt', to: 'opt=(cartesian,maxcycles=200)' }`).
   */
  replace?: { from: string; to: string }[];
  remove?: string[];
}

export interface Diagnosis {
  /** Stable name, so the tests and the tutorial can point at one. */
  id: string;
  severity: Severity;
  /** One line: what happened. */
  title: string;
  /** What it means, in plain words. */
  what: string;
  /** What to do about it. */
  fix: string;
  /** The line in the output this came from, when there is one. */
  evidence?: string;
  /** The route change that fixes it, when Clausto can write the new input itself. */
  route?: RouteFix;
  /** Suggested `%mem`, when the job ran out of memory. */
  mem?: boolean;
  /** Start again from the last geometry in the file (true for most optimization failures). */
  restart?: boolean;
  /** Push the geometry along this mode (an index into `log.modes`) and optimize again. */
  followMode?: number;
}

/** What each Gaussian link does, for the fallback when the message itself is one we have not seen. */
const LINKS: Record<string, string> = {
  '1': 'reading the input',
  '101': 'reading the molecule',
  '103': 'the optimizer (Berny)',
  '202': 'orienting the molecule',
  '301': 'setting up the basis set',
  '302': 'the one-electron integrals',
  '401': 'the initial guess',
  '502': 'the SCF',
  '508': 'the quadratically convergent SCF',
  '510': 'the MCSCF',
  '601': 'the population analysis',
  '701': 'the one-electron derivatives',
  '716': 'the forces and the frequencies',
  '801': 'sorting the integrals',
  '914': 'the excited states (CIS/EOM/CI)',
  '1002': 'the CPHF (frequencies, NMR, polarizabilities)',
  '1110': 'the two-electron derivatives',
  '9999': 'the end of the optimization',
};

const has = (clues: string[], re: RegExp) => clues.find((c) => re.test(c));

/** `#p opt freq b3lyp/6-31g(d)` → the words, parenthesised options kept together. */
function words(route: string): string[] {
  const body = route.replace(/^\s*#([pntPNT](?=\s))?/, '').replace(/\s*=\s*/g, '=');
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (/\s/.test(ch) && depth === 0) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const head = (word: string) => word.split(/[=(/]/)[0].toLowerCase();

/** The route's keyword that starts with `name`, e.g. `opt` → `opt=(ts,calcfc)`. */
export function routeKeyword(route: string, name: string): string | undefined {
  return words(route).find((w) => head(w) === name.toLowerCase());
}

/** True when this route looks for a transition state (`opt=ts`, `qst2`, `qst3`). */
const tsSearch = (route: string) => /\b(ts|qst2|qst3)\b/i.test(routeKeyword(route, 'opt')?.slice(3) ?? '');

/** True when the route asks for an optimization at all. */
const optimizes = (route: string) => !!routeKeyword(route, 'opt');

/** Unrestricted: a route with a `u` method (uB3LYP) or any open-shell multiplicity. */
const unrestricted = (log: GaussianLog) => log.multiplicity > 1 || words(log.routes[0] ?? '').some((w) => /^u[a-z]/i.test(w) && w.includes('/'));

/** The option inside a keyword, e.g. `maxcycles` of `opt=(ts,maxcycles=100)`. */
function option(keyword: string | undefined, name: string): string | undefined {
  const m = keyword && new RegExp(`\\b${name}=(\\w+)`, 'i').exec(keyword);
  return m ? m[1] : undefined;
}

/** `opt=(ts,calcfc)` + `maxcycles=200` → `opt=(ts,calcfc,maxcycles=200)`; `opt` alone → `opt=(maxcycles=200)`. */
export function withOptions(keyword: string, extra: string[]): string {
  const m = /^([^=(]+)(?:=\(?([^)]*)\)?)?$/.exec(keyword);
  if (!m) return keyword;
  const inside = (m[2] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const e of extra) if (!inside.some((x) => head(x) === head(e))) inside.push(e);
  return `${m[1]}=(${inside.join(',')})`;
}

/** Apply a route fix: add keywords, drop keywords, rewrite keywords. Keeps the rest of the route as it was. */
export function applyRouteFix(route: string, fix: RouteFix): string {
  const hash = /^\s*#\S*/.exec(route)?.[0]?.trim() ?? '#p';
  let out = words(route);
  for (const r of fix.replace ?? []) {
    const i = out.findIndex((w) => head(w) === r.from.toLowerCase());
    if (i >= 0) out[i] = r.to;
    else out.push(r.to);
  }
  if (fix.remove?.length) out = out.filter((w) => !fix.remove!.some((r) => head(w) === r.toLowerCase()));
  for (const a of fix.add ?? []) if (!out.some((w) => head(w) === head(a))) out.push(a);
  return [hash, ...out].join(' ');
}

/** Expected ⟨S²⟩ for a multiplicity: s(s+1) with s = (multiplicity − 1)/2. */
export const expectedS2 = (multiplicity: number) => ((multiplicity - 1) / 2) * ((multiplicity - 1) / 2 + 1);

/**
 * Read a Gaussian output and say what went wrong and what to do, worst first. An output that finished cleanly and
 * holds no surprises gives an empty list.
 */
export function diagnose(log: GaussianLog): Diagnosis[] {
  const out: Diagnosis[] = [];
  const clues = log.clues ?? [];
  const route = log.routes[0] ?? '';
  const failed = log.terminations.length > 0 && log.terminations.some((t) => !t);
  const optKeyword = routeKeyword(route, 'opt');
  const push = (d: Diagnosis) => {
    if (!out.some((x) => x.id === d.id)) out.push(d);
  };

  // ── the run stopped ────────────────────────────────────────────────────────────────────────────────────────────
  let e = has(clues, /Convergence failure -- run terminated|The SCF is confused/);
  if (e)
    push({
      id: 'scf-failure',
      severity: 'error',
      title: 'The SCF would not converge',
      what:
        'Gaussian could not settle the electronic structure at this geometry, so it gave up before any energy came out. It is usually a bad starting guess, a stretched or distorted geometry, or a near-degenerate (metal, radical, open-shell) system where the default convergence cannot find its way.',
      fix:
        'Add scf=xqc: Gaussian falls back to a slower but much more stable quadratic SCF when the normal one stalls, and that alone fixes most of these. If it still fails, clean the geometry with the broom first, or converge a smaller basis set and read that in with guess=read.',
      evidence: e,
      route: { add: ['scf=xqc'] },
      restart: log.frames.length > 1,
    });

  e = has(clues, /Number of steps exceeded|Maximum number of steps/);
  if (e)
    push({
      id: 'opt-steps',
      severity: 'error',
      title: 'The optimization ran out of steps',
      what: `Gaussian takes ${option(optKeyword, 'maxcycles') ?? 'about 20 + 2×(atoms)'} steps by default and the geometry was still moving when they ran out. The run itself was healthy: it simply needed longer, which flat or floppy molecules (long chains, weak complexes, a shallow transition state) often do.`,
      fix: 'Start again from the last geometry in this file and give it more steps. Clausto can open that geometry in a new tab with the same route line and maxcycles raised.',
      evidence: e,
      route: { replace: [{ from: 'opt', to: withOptions(optKeyword ?? 'opt', ['maxcycles=200']) }] },
      restart: true,
    });

  e = has(clues, /Wrong number of Negative eigenvalues/);
  if (e) {
    const m = /Desired=\s*(\d+)\s*Actual=\s*(\d+)/.exec(e);
    push({
      id: 'eigenvalues',
      severity: 'error',
      title: `The transition-state search lost its one downhill direction${m ? ` (wanted ${m[1]}, found ${m[2]})` : ''}`,
      what:
        'A transition state is a hill in exactly one direction and a valley in every other, and the optimizer checks that as it goes. Here the curvature was wrong, which means the search wandered off the ridge, or it started from a geometry that was never near one.',
      fix:
        'Compute the real second derivatives at the start with opt=(ts,calcfc) instead of the estimated ones, which is the usual cure. If the starting geometry was a guess, run a frequency job on it first and check that it has one imaginary mode that looks like the reaction you want.',
      evidence: e,
      route: { replace: [{ from: 'opt', to: withOptions(optKeyword ?? 'opt=ts', ['ts', 'calcfc', 'noeigentest']) }] },
      restart: log.frames.length > 1,
    });
  }

  e = has(clues, /FormBX had a problem|New curvilinear step not converged|Problem with the distance matrix/);
  if (e)
    push({
      id: 'coordinates',
      severity: 'error',
      title: 'The internal coordinates broke down',
      what:
        'Gaussian optimizes in bond lengths, angles and dihedrals rather than in x, y, z, and that description falls apart when an angle goes through 180°, when a bond breaks during the optimization, or when two fragments drift apart. "FormBX had a problem" is that failure.',
      fix: 'Optimize in Cartesian coordinates instead with opt=cartesian. It takes more steps but has no angles to go singular. For a near-linear fragment, a dummy atom (Clausto writes X atoms) also fixes the geometry definition.',
      evidence: e,
      route: { replace: [{ from: 'opt', to: withOptions(optKeyword ?? 'opt', ['cartesian']) }] },
      restart: log.frames.length > 1,
    });

  e = has(clues, /Linear angle in (Bend|Tors)/);
  if (e)
    push({
      id: 'linear-angle',
      severity: 'error',
      title: 'An angle went linear',
      what:
        'Three atoms in a row make a 180° angle, and a dihedral through a straight angle has no defined value, so the coordinate system cannot carry on. Alkynes, nitriles, azides, metal carbonyls and CO₂ all hit this.',
      fix: 'Use opt=cartesian, which has no angles to go singular, or put a dummy atom beside the linear fragment so the geometry is defined another way.',
      evidence: e,
      route: { replace: [{ from: 'opt', to: withOptions(optKeyword ?? 'opt', ['cartesian']) }] },
      restart: log.frames.length > 1,
    });

  e = has(clues, /Small interatomic distances found|Atoms? too close/);
  if (e)
    push({
      id: 'close-atoms',
      severity: 'error',
      title: 'Two atoms are on top of each other',
      what:
        'Gaussian checks the geometry before it starts and found a pair closer than any real bond. Usually it is a duplicated atom from a copy and paste, a hydrogen added twice, or two fragments placed in the same space.',
      fix: 'Look at the structure in Clausto: the broom (the clean-up button) separates atoms that are too close, and the outliner shows up a duplicate as two atoms at the same place. Delete the duplicate and write the input again.',
      evidence: e,
    });

  e = has(clues, /combination of multiplicity .* electrons is impossible/i);
  if (e) {
    const m = /multiplicity\s+(\d+)\s+and\s+(\d+)\s+electrons/i.exec(e);
    push({
      id: 'multiplicity',
      severity: 'error',
      title: 'The charge and the multiplicity do not go together',
      what: m
        ? `${m[2]} electrons cannot give multiplicity ${m[1]}: an even number of electrons has to be a singlet, a triplet, a quintet…, and an odd number a doublet, a quartet… The charge or the multiplicity on the input's second line is wrong.`
        : 'The number of electrons the charge implies cannot give the multiplicity asked for. An even number of electrons has to be a singlet, triplet or quintet; an odd number a doublet or quartet.',
      fix: 'Fix the charge and multiplicity in Build. Clausto adds up the formal charges of the fragments and ions you insert, so check that an ion or a deprotonation was counted, and that a radical is a doublet rather than a singlet.',
      evidence: e,
    });
  }

  e = has(clues, /Atomic number out of range|not available for|Unrecognized basis|basis sets? .*(unavailable|not found)/i);
  if (e)
    push({
      id: 'basis',
      severity: 'error',
      title: 'The basis set does not cover one of the elements',
      what:
        'A Pople basis set like 6-31G(d) stops at krypton, and many others stop earlier, so a transition metal, a heavy halogen or a lanthanide has no functions to use.',
      fix:
        'Use a basis set that covers the whole periodic table (def2-SVP or def2-TZVP, which also bring their own effective core potentials), or keep your basis for the light atoms and give the metal LANL2DZ or SDD with gen/pseudo=read.',
      evidence: e,
    });

  e = has(clues, /galloc|could not allocate memory|Out-of-memory|Not enough memory|insufficient memory/i);
  if (e)
    push({
      id: 'memory',
      severity: 'error',
      title: 'The job ran out of memory',
      what:
        'The %mem line was smaller than this step needed. Frequencies, excited states and NMR need several times what the energy alone does, so a job that optimized happily can die in the frequency step.',
      fix: 'Raise %mem (a few GB per core is usual, and never more than about 80% of what the node has), and if the machine cannot give more, drop to a smaller basis set or add freq=noraman.',
      evidence: e,
      mem: true,
    });

  e = has(clues, /Erroneous write|No space left|Disk quota|File lengths? .*exceed/i);
  if (e)
    push({
      id: 'disk',
      severity: 'error',
      title: 'The scratch disk filled up',
      what:
        '"Erroneous write" means Gaussian asked the disk for room and did not get it. The read-write file of a big post-Hartree-Fock job or a large frequency job can run to hundreds of gigabytes.',
      fix: 'Point GAUSS_SCRDIR at a bigger disk, clear the old .rwf files out of it, or cut the job down: a smaller basis set, freq=noraman, or an MP2 job with the direct algorithm.',
      evidence: e,
    });

  e = has(clues, /NtrErr|End of file in|Operation on file out of range/);
  if (e)
    push({
      id: 'checkpoint',
      severity: 'error',
      title: 'The checkpoint file does not match this job',
      what:
        'A guess=read, geom=check or an added job step tried to read a .chk written by a different molecule, a different basis set or an older version of Gaussian, and the file did not hold what it expected.',
      fix: 'Delete the .chk and run the job from the start, or take guess=read and geom=check out of the route so the job builds everything itself.',
      evidence: e,
      route: { remove: ['guess', 'geom'] },
    });

  e = has(clues, /Charge and multiplicity card|Unknown (center|element|keyword)/i);
  if (e)
    push({
      id: 'input-syntax',
      severity: 'error',
      title: 'Gaussian could not read the input',
      what:
        'The route line, the blank lines around the title, or the charge and multiplicity line is not in the shape Gaussian wants. One missing blank line is enough, and a keyword spelt almost right counts as unknown.',
      fix: 'Let Clausto write the input: open the geometry here, pick the job in the Calculation guide and save the .gjf. It writes the Link 0 lines, the route, the blank lines and the charge line in the right order.',
      evidence: e,
    });

  e = has(clues, /Inaccurate quadrature/);
  if (e)
    push({
      id: 'grid',
      severity: 'warning',
      title: 'The integration grid is too coarse for this molecule',
      what:
        'The DFT grid integrates the density numerically, and the default grid is not fine enough here. It shows up as noisy forces, an optimization that will not settle, and tiny imaginary frequencies that are not real.',
      fix: 'Add int=ultrafine. It is the default in Gaussian 16 for this reason, and it is worth setting by hand in Gaussian 09.',
      evidence: e,
      route: { add: ['int=ultrafine'] },
    });

  // an error we have no rule for: at least say which part of Gaussian stopped
  if (failed && !out.some((d) => d.severity === 'error')) {
    const line = clues.find((c) => /^ ?Error termination/.test(c)) ?? log.errors[0] ?? '';
    const link = /l(\d+)\.exe/.exec(line)?.[1] ?? /processed by link (\d+)/.exec(line)?.[1];
    const message = log.errors.find((x) => !/^Error termination/.test(x));
    push({
      id: 'unknown-error',
      severity: 'error',
      title: link ? `Gaussian stopped in ${LINKS[link] ? LINKS[link] : `link ${link}`}` : 'Gaussian stopped with an error',
      what: message
        ? `The line before it stopped was "${message}".${link && LINKS[link] ? ` Link ${link} is ${LINKS[link]}, so the trouble is there rather than in the geometry.` : ''}`
        : link && LINKS[link]
          ? `Link ${link} is ${LINKS[link]}. Clausto has no rule for this particular message.`
          : 'Clausto has no rule for this message.',
      fix: 'Search the message itself: the Gaussian error messages are well documented by other groups, and the line above the termination is the one to look for. The output up to the failure is still read in here, so the geometries and energies it did print are usable.',
      evidence: line || undefined,
      restart: log.frames.length > 1 && optimizes(route),
    });
  }

  // ── it finished, but something is wrong with the answer ────────────────────────────────────────────────────────
  const imag: VibrationalMode[] = log.modes.filter((m) => m.frequency < 0).sort((a, b) => a.frequency - b.frequency);
  const finished = !failed && log.terminations.length > 0;
  if (finished && log.modes.length && optimizes(route)) {
    if (!tsSearch(route) && imag.length) {
      const worst = imag[0];
      const small = Math.abs(worst.frequency) < 50;
      push({
        id: 'not-a-minimum',
        severity: small ? 'warning' : 'error',
        title: `This is not a minimum: ${imag.length} imaginary frequenc${imag.length === 1 ? 'y' : 'ies'} (${imag.map((m) => `${Math.abs(m.frequency).toFixed(0)}i`).join(', ')} cm⁻¹)`,
        what: small
          ? 'The one imaginary mode is tiny, which is usually the integration grid rather than the geometry: a very soft rotation (a methyl group, a long chain) comes out slightly negative on a coarse grid. It still makes the thermochemistry wrong, because an imaginary mode has no zero-point energy or entropy.'
          : 'The job converged, and it converged onto a saddle point rather than a minimum: the structure can lower its energy by moving along the imaginary mode. The energy, the zero-point energy and the free energy printed here are not those of a stable molecule, so quoting them in a paper would be wrong.',
        fix: small
          ? 'Reoptimize with int=ultrafine and opt=tight. If it survives that, the mode is real and the structure is genuinely a saddle point.'
          : 'Push the geometry along the imaginary mode and optimize again: Clausto can do that from here (the vibration list has the same button), and the mode shows you which way the structure wants to relax. Add opt=tight for a flat potential.',
        followMode: log.modes.indexOf(worst),
        route: small ? { add: ['int=ultrafine'], replace: [{ from: 'opt', to: withOptions(optKeyword ?? 'opt', ['tight']) }] } : undefined,
      });
    }
    if (tsSearch(route) && !imag.length)
      push({
        id: 'not-a-ts',
        severity: 'error',
        title: 'This is not a transition state: no imaginary frequency',
        what:
          'The search converged, but it fell off the ridge into a minimum on the way, so what you have is a stable structure rather than a transition state. A transition state must have exactly one imaginary frequency, and its mode must be the bond breaking or forming that you care about.',
        fix:
          'Start again from a better guess: a geometry with the forming and breaking bonds at about 1.5 to 2 times their final length, found by a relaxed scan along the reaction coordinate (Clausto plots those), and run opt=(ts,calcfc,noeigentest) from the highest point of the scan.',
        route: { replace: [{ from: 'opt', to: withOptions(optKeyword ?? 'opt=ts', ['ts', 'calcfc', 'noeigentest']) }] },
      });
    if (tsSearch(route) && imag.length > 1)
      push({
        id: 'ts-two-modes',
        severity: 'warning',
        title: `This transition state has ${imag.length} imaginary frequencies (${imag.map((m) => `${Math.abs(m.frequency).toFixed(0)}i`).join(', ')} cm⁻¹)`,
        what:
          'A transition state may have only one. The extra modes are often a methyl rotation or a loose fragment that has not settled, which is harmless to the barrier but wrong in the paper; if an extra mode is another bond breaking, this geometry is a higher-order saddle point and the barrier from it means nothing.',
        fix:
          'Watch each imaginary mode here. If the extra one is a rotation, push the geometry along it and reoptimize the transition state, which usually clears it. If it is a second bond moving, the mechanism is stepwise rather than concerted and each step needs its own transition state.',
        followMode: log.modes.indexOf(imag[1]),
      });
  }

  const convergence = has(clues, /Convergence criterion not met/);
  if (convergence && finished && optimizes(route))
    push({
      id: 'loose-convergence',
      severity: 'warning',
      title: 'The optimization stopped on small forces, not on a converged geometry',
      what:
        'Gaussian accepts a geometry whose forces are small enough even when the step size has not settled, and says so in this line. It is usually fine, but on a flat surface the geometry can still be some way from the true minimum, which shows up as a wandering frequency or a barrier that moves by a kcal/mol.',
      fix: 'If the number matters, reoptimize with opt=tight (and int=ultrafine, which tight wants anyway).',
      evidence: convergence,
      route: { add: ['int=ultrafine'], replace: [{ from: 'opt', to: withOptions(optKeyword ?? 'opt', ['tight']) }] },
    });

  if (log.spinSquared !== undefined && unrestricted(log)) {
    const want = expectedS2(log.multiplicity);
    const excess = log.spinSquared - want;
    if (excess > Math.max(0.1, 0.1 * Math.max(want, 1)))
      push({
        id: 'spin-contamination',
        severity: excess > 0.5 ? 'error' : 'warning',
        title: `Spin contamination: ⟨S²⟩ = ${log.spinSquared.toFixed(3)} where multiplicity ${log.multiplicity} wants ${want.toFixed(3)}`,
        what:
          'An unrestricted wavefunction is allowed to mix in higher spin states, and here it has mixed in a lot. The energy belongs to that mixture rather than to the state you asked for, so relative energies, barriers and spin densities are all suspect. Stretched bonds, biradicals and transition metals are where it happens.',
        fix:
          excess > 0.5
            ? 'This is too much to quote. Use a method that does not break spin (an unrestricted hybrid with more exact exchange is worse, not better), or treat the state properly with a multireference or broken-symmetry approach and correct for the contamination.'
            : 'Check it against the same job with stable=opt, which tells you whether a lower unrestricted solution exists, and say the ⟨S²⟩ value in the paper. A small excess is usual for a radical and is not on its own a reason to throw the number away.',
        evidence: `<S**2>= ${log.spinSquared.toFixed(4)}`,
      });
  }

  if (finished && optimizes(route) && !log.modes.length && !log.routes.some((r) => routeKeyword(r, 'freq')))
    push({
      id: 'no-frequencies',
      severity: 'note',
      title: 'No frequency job, so nothing checked that this is a real minimum',
      what:
        'An optimization stops anywhere the forces vanish, which includes saddle points. Without frequencies there is also no zero-point energy, no enthalpy and no free energy, so only the bare electronic energy is available.',
      fix: 'Run freq at the same level on this geometry. Clausto writes that input from here in one click, and then gives you the thermochemistry, the IR spectrum and the check that there are no imaginary modes.',
    });

  const order: Record<Severity, number> = { error: 0, warning: 1, note: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}
