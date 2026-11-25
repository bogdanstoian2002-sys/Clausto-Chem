import { type Atom, type Molecule, defaultJob, perceiveBonds, normalizeSymbol, isDummySymbol, element, assignBondOrders } from '@clausto/core';
import { fmt } from './xyz';

/**
 * Parse a Gaussian input file (.gjf / .com) with Cartesian coordinates.
 *
 * Layout: Link 0 lines (%...), route section (# ... until a blank line), blank, title (until blank),
 * blank, "charge multiplicity", atoms (until blank), then optional extra sections kept verbatim.
 */
export function parseGaussianInput(text: string): Molecule {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  const skipBlank = () => {
    while (i < lines.length && lines[i].trim() === '') i++;
  };
  skipBlank();

  const link0: string[] = [];
  while (i < lines.length && lines[i].trim().startsWith('%')) link0.push(lines[i++].trim());

  if (!lines[i]?.trim().startsWith('#')) throw new Error('Gaussian input: route section (line starting with #) not found');
  const route: string[] = [];
  while (i < lines.length && lines[i].trim() !== '') route.push(lines[i++].trim());
  skipBlank();

  const title: string[] = [];
  while (i < lines.length && lines[i].trim() !== '') title.push(lines[i++].trim());
  skipBlank();

  const cm = (lines[i++] ?? '').trim().split(/[\s,]+/).map(Number);
  if (cm.length < 2 || cm.some((v) => !Number.isInteger(v))) {
    throw new Error(`Gaussian input: expected "charge multiplicity", got "${lines[i - 1] ?? ''}"`);
  }

  const atoms: Atom[] = [];
  const startLine = i;
  while (i < lines.length && lines[i].trim() !== '') {
    atoms.push(parseAtomLine(lines[i], i + 1));
    i++;
  }
  if (!atoms.length) throw new Error(`Gaussian input: no atoms after the charge/multiplicity line (line ${startLine})`);

  // Everything after the blank line that ends the molecule is preserved.
  const rest = lines.slice(i + 1);
  while (rest.length && rest[rest.length - 1].trim() === '') rest.pop();
  const trailing = rest.join('\n');

  const routeText = route.join(' ');
  const job = { ...defaultJob(), link0, route: routeText, title: title.join(' '), charge: cm[0], multiplicity: cm[1], trailing };
  const bonds = /geom\s*=\s*\(?[^)\s]*connectivity/i.test(routeText)
    ? parseConnectivity(trailing, atoms.length)
    : undefined;
  if (bonds) return { atoms, bonds, groups: [], job };
  return assignBondOrders({ atoms, bonds: perceiveBonds(atoms), groups: [], job });
}

function parseAtomLine(line: string, lineNo: number): Atom {
  // Element token may carry extras: C1, C(Fragment=1), C-Bq, C--0.5 (MM charge); optional freeze flag before xyz.
  const parts = line.trim().split(/[\s,]+/);
  const nums = parts.slice(1).map(Number);
  if (nums.length < 3 || nums.some((v) => !Number.isFinite(v))) {
    throw new Error(`Gaussian input line ${lineNo}: only Cartesian coordinates are supported for now (Z-matrix is planned)`);
  }
  const xyz = nums.slice(-3) as [number, number, number];
  const atom: Atom = { element: elementFromGaussianToken(parts[0], lineNo), position: xyz };
  if (nums.length === 4 && nums[0] === -1) atom.frozen = true;
  return atom;
}

function elementFromGaussianToken(token: string, lineNo: number): string {
  if (/^\d+$/.test(token)) {
    const el = element(Number(token));
    if (!el) throw new Error(`Gaussian input line ${lineNo}: unknown atomic number ${token}`);
    return el.symbol;
  }
  if (/-bq\b/i.test(token)) return 'Bq';
  const m = /^([A-Za-z]{1,2})/.exec(token);
  if (!m) throw new Error(`Gaussian input line ${lineNo}: cannot read element "${token}"`);
  if (isDummySymbol(m[1])) return normalizeSymbol(m[1]);
  let sym = normalizeSymbol(m[1]);
  if (!element(sym)) sym = normalizeSymbol(m[1][0]);
  if (!element(sym)) throw new Error(`Gaussian input line ${lineNo}: unknown element "${token}"`);
  return sym;
}

function parseConnectivity(trailing: string, n: number) {
  const lines = trailing.split('\n');
  if (lines.length < n) return undefined;
  const bonds: Molecule['bonds'] = [];
  for (let k = 0; k < n; k++) {
    const p = lines[k].trim().split(/\s+/).map(Number);
    if (p[0] !== k + 1) return undefined;
    for (let j = 1; j + 1 < p.length; j += 2) {
      const order = p[j + 1] === 1.5 ? 1.5 : p[j + 1] >= 3 ? 3 : p[j + 1] >= 2 ? 2 : 1;
      bonds.push({ a: k, b: p[j] - 1, order });
    }
  }
  return bonds;
}

/** Write a Gaussian input file with Cartesian coordinates. */
export function writeGaussianInput(mol: Molecule): string {
  const { job } = mol;
  const out: string[] = [];
  out.push(...job.link0);
  out.push(job.route.trim().startsWith('#') ? job.route.trim() : `# ${job.route.trim()}`);
  out.push('', job.title.trim() || 'Title', '', `${job.charge} ${job.multiplicity}`);
  const anyFrozen = mol.atoms.some((a) => a.frozen);
  for (const a of mol.atoms) {
    const code = anyFrozen ? (a.frozen ? ' -1' : '  0') : '';
    out.push(` ${a.element.padEnd(16)}${code}${fmt(a.position[0])}${fmt(a.position[1])}${fmt(a.position[2])}`);
  }
  out.push('');
  if (job.trailing.trim()) out.push(job.trailing, '');
  out.push(''); // Gaussian wants the file to end with blank lines
  return out.join('\n');
}
