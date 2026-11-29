import { moleculeFromAtoms, type Molecule, type Vec3 } from '@clausto/core';
import { moleculeFromLog, type GaussianLog } from '@clausto/io';

/**
 * New inputs from a vibration, like GaussView's manual displacement: push the final geometry along a mode (to leave
 * a saddle point, or to slide off a transition state towards each minimum), or start an IRC from a transition state.
 */

/** Route keywords that say what job to run (dropped when the route gets a new job); the rest is the model chemistry. */
const JOB_KEYWORDS = new Set(['opt', 'freq', 'frequency', 'irc', 'ircmax', 'sp', 'force', 'scan', 'geom', 'guess', 'td', 'tda', 'cis', 'nmr', 'stable', 'polar', 'volume', 'admp', 'bomd']);

/** The route's words, keeping parenthesised options together ("opt=(ts, calcfc)" stays one word). */
function routeWords(route: string): string[] {
  // "#", "#p", "#n" or "#t" (but "#b3lyp/..." is a method written straight after the #)
  const body = route.replace(/^\s*#([pntPNT](?=\s))?/, '').replace(/\s*=\s*/g, '=').replace(/\(\s+|\s+\)/g, (m) => m.trim()).replace(/\s*,\s*/g, ',');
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

const keywordOf = (word: string) => word.split(/[=(/]/)[0].toLowerCase();

/** The same model chemistry (method, basis, solvent, dispersion, grid...) with new job keywords, e.g. "opt freq". */
export function retargetRoute(route: string, jobs: string): string {
  const keep = routeWords(route).filter((w) => !JOB_KEYWORDS.has(keywordOf(w)));
  return ['#p', ...jobs.split(/\s+/).filter(Boolean), ...keep].join(' ');
}

/** True when the route searches for a transition state (opt=ts, opt=qst2, opt=qst3). */
export function isTsSearch(route: string): boolean {
  return routeWords(route).some((w) => keywordOf(w) === 'opt' && /\b(ts|qst2|qst3)\b/i.test(w.slice(3)));
}

/**
 * The geometry moved along a vibration so that the atom that moves most moves `shift` Å (`sign` picks the direction).
 * The vibration's own displacements are what Gaussian prints for it (one per atom).
 */
export function pushAlongMode(mol: Molecule, displacements: Vec3[], shift: number, sign: 1 | -1): Molecule {
  if (displacements.length !== mol.atoms.length) throw new Error('This vibration does not match the geometry');
  const largest = Math.max(...displacements.map((d) => Math.hypot(d[0], d[1], d[2])), 1e-9);
  const k = (sign * shift) / largest;
  const atoms = mol.atoms.map((a, i) => ({ ...a, position: [a.position[0] + k * displacements[i][0], a.position[1] + k * displacements[i][1], a.position[2] + k * displacements[i][2]] as Vec3 }));
  // bonds are found again: pushing a transition state forms or breaks some
  return moleculeFromAtoms(atoms, mol.job);
}

/** The file name without its extension, for naming the new inputs. */
export const baseName = (fileName: string) => fileName.replace(/\.[^.]+$/, '') || 'molecule';

export interface NewInput {
  mol: Molecule;
  fileName: string;
  /** What was made, for the status line. */
  what: string;
}

/** The title to build on: Gaussian's placeholder "Title Card Required" counts as none. */
const titleOf = (log: GaussianLog, fileName: string) => (log.title && !/^title card required$/i.test(log.title) ? log.title : baseName(fileName));

function jobFor(log: GaussianLog, route: string, name: string, title: string) {
  return {
    link0: [`%nprocshared=${log.timing?.nproc ?? 4}`, '%mem=4GB', `%chk=${name}.chk`],
    route,
    title,
    charge: log.charge,
    multiplicity: log.multiplicity,
    trailing: '',
  };
}

/** A new optimization (with frequencies) from the final geometry pushed along `mode`, forward (+1) or back (-1). */
export function pushedInput(log: GaussianLog, fileName: string, mode: number, shift: number, sign: 1 | -1): NewInput {
  const m = log.modes[mode];
  if (!m) throw new Error('No such vibration');
  const name = `${baseName(fileName)}-mode${mode + 1}-${sign > 0 ? 'forward' : 'back'}`;
  const freq = m.frequency < 0 ? `${Math.abs(m.frequency).toFixed(0)}i` : m.frequency.toFixed(0);
  const title = `${titleOf(log, fileName)}, pushed ${shift} A ${sign > 0 ? 'forward' : 'back'} along mode ${mode + 1} (${freq} cm-1)`;
  const route = retargetRoute(log.routes[0] ?? '', 'opt freq');
  const base = moleculeFromLog(log);
  const mol = pushAlongMode({ ...base, job: jobFor(log, route, name, title) }, m.displacements, shift, sign);
  return { mol, fileName: `${name}.gjf`, what: `pushed ${shift} Å ${sign > 0 ? 'forward' : 'back'} along mode ${mode + 1} (${freq} cm⁻¹), set to optimize` };
}

/** An IRC from the final geometry (a transition state), with the same method and basis. */
export function ircInput(log: GaussianLog, fileName: string): NewInput {
  const name = `${baseName(fileName)}-irc`;
  const route = retargetRoute(log.routes[0] ?? '', 'irc=(calcfc,maxpoints=20,stepsize=10)');
  const base = moleculeFromLog(log);
  const mol = { ...base, job: jobFor(log, route, name, `${titleOf(log, fileName)}, reaction path (IRC) from the transition state`) };
  return { mol, fileName: `${name}.gjf`, what: 'the reaction path (IRC) from this transition state, 20 points each way' };
}
