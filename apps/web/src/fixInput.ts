import { applyRouteFix, moleculeFromLog, type Diagnosis, type GaussianLog } from '@clausto/io';
import { baseName, type NewInput } from './modeTools';

/**
 * The fixed input for a job that failed: the last geometry the output reached, the same model chemistry, and the one
 * change the diagnosis asks for. It is the thing you would otherwise do by hand, badly, at the end of a long day:
 * open the .log, find the last "Standard orientation", paste it into a new file and remember to keep the solvent.
 */

/** A short word for the file name, so three attempts at the same molecule can be told apart in a folder. */
const SUFFIX: Record<string, string> = {
  'scf-failure': 'xqc',
  'opt-steps': 'moresteps',
  eigenvalues: 'calcfc',
  coordinates: 'cartesian',
  'linear-angle': 'cartesian',
  checkpoint: 'noguess',
  grid: 'ultrafine',
  'loose-convergence': 'tight',
  'not-a-minimum': 'ultrafine',
  'not-a-ts': 'tssearch',
  'unknown-error': 'restart',
  memory: 'moremem',
};

/** True when Clausto can write a new input for this diagnosis: there is a route change to make, or a geometry to restart from. */
export const canFix = (d: Diagnosis, log: GaussianLog) => (!!d.route || !!d.mem || !!d.restart) && log.frames.some((f) => f.atoms.length > 0);

/**
 * Build the fixed input. Throws when there is no geometry in the output, which happens when the job died before it
 * ever read the molecule (a syntax error, an impossible multiplicity): there is nothing to carry over then.
 */
export function fixedInput(log: GaussianLog, fileName: string, d: Diagnosis): NewInput {
  const base = moleculeFromLog(log);
  const route = d.route ? applyRouteFix(log.routes[0] ?? '#p', d.route) : (log.routes[0] ?? '#p');
  const name = `${baseName(fileName)}-${SUFFIX[d.id] ?? 'fix'}`;
  const mem = d.mem ? 16 : 4;
  const changed = [d.route ? routeChange(log.routes[0] ?? '', route) : '', d.mem ? `%mem raised to ${mem}GB` : ''].filter(Boolean).join(', ');
  const was = log.title && !/^title card required$/i.test(log.title) ? log.title : baseName(fileName);
  const title = `${was}, again${changed ? ` with ${changed}` : ''}`;
  const mol = {
    ...base,
    job: {
      link0: [`%nprocshared=${log.timing?.nproc ?? 4}`, `%mem=${mem}GB`, `%chk=${name}.chk`],
      route,
      title,
      charge: log.charge,
      multiplicity: log.multiplicity,
      trailing: '',
    },
  };
  const from = d.restart ? `from the last geometry of ${fileName} (step ${log.frames.length})` : `from ${fileName}`;
  return { mol, fileName: `${name}.gjf`, what: `${changed || 'the same route'}, ${from}` };
}

/** "opt → opt=(maxcycles=200)", "+ scf=xqc", "− guess": what actually changed in the route, for the status line. */
export function routeChange(before: string, after: string): string {
  const split = (r: string) => r.trim().split(/\s+/).filter((w) => !/^#/.test(w));
  const a = split(before);
  const b = split(after);
  const head = (w: string) => w.split(/[=(/]/)[0].toLowerCase();
  const parts: string[] = [];
  for (const w of b) {
    const old = a.find((x) => head(x) === head(w));
    if (!old) parts.push(`+ ${w}`);
    else if (old !== w) parts.push(`${old} → ${w}`);
  }
  for (const w of a) if (!b.some((x) => head(x) === head(w))) parts.push(`− ${w}`);
  return parts.join(', ');
}
