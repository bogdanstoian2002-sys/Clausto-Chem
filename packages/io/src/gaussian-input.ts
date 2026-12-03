import { type Atom, type Molecule, type Residue, defaultJob, perceiveBonds, normalizeSymbol, isDummySymbol, element, assignBondOrders, residueBondOrders, computeSecondaryStructure, withSecondaryStructure } from '@clausto/core';
import { fmt } from './xyz';
import { atomsFromZMatrix, isVariableHeader, isVariableLine, looksLikeZMatrix, toZMatrix, usesVariables } from './zmatrix';

/**
 * Parse a Gaussian input file (.gjf / .com), with the coordinates either Cartesian or a Z-matrix.
 *
 * Layout: Link 0 lines (%...), route section (# ... until a blank line), blank, title (until blank),
 * blank, "charge multiplicity", atoms (until blank), then optional extra sections kept verbatim. When the
 * coordinates are a Z-matrix, the first of those sections is usually the block of variable values, which is
 * part of the geometry rather than something to keep verbatim, so it is read and not carried over.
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
  const residues = new PdbResidues();
  const spec: string[] = [];
  while (i < lines.length && lines[i].trim() !== '') spec.push(lines[i++]);
  // where whatever came after the coordinates starts: the line after the blank that ended them
  let after = i + 1;
  if (looksLikeZMatrix(spec)) {
    const header = spec.findIndex((l) => isVariableHeader(l));
    const rowLines = header < 0 ? spec : spec.slice(0, header);
    const variables = header < 0 ? [] : spec.slice(header);
    if (usesVariables(rowLines)) {
      // the geometry is written as names, so the block below the coordinates is where their values are
      let k = after;
      while (k < lines.length) {
        const text = lines[k].trim();
        if (text && !isVariableLine(text)) break;
        // Variables: and Constants: can have a blank line between them, so a blank ends the block only
        // when what follows it belongs to something else
        if (!text) {
          const next = lines.slice(k + 1).find((l) => l.trim() !== '');
          if (!next || !isVariableLine(next)) break;
        }
        variables.push(lines[k++]);
      }
      if (k > after) after = lines[k]?.trim() === '' ? k + 1 : k;
    }
    const fromZ = atomsFromZMatrix(rowLines, variables, {
      firstLine: startLine + 1,
      element: (token, lineNo) => elementFromGaussianToken(token.replace(/\(.*\)/, ''), lineNo),
    });
    const tokens = rowLines.filter((l) => l.trim()).map((l) => l.trim().split(/[\s,]+/)[0]);
    fromZ.forEach((atom, k) => applyTokenParams(atom, tokens[k], residues));
    atoms.push(...fromZ);
  } else {
    spec.forEach((line, k) => atoms.push(parseAtomLine(line, startLine + 1 + k, residues)));
  }
  if (!atoms.length) throw new Error(`Gaussian input: no atoms after the charge/multiplicity line (line ${startLine})`);

  // Everything after the blank line that ends the molecule is preserved.
  const rest = lines.slice(after);
  while (rest.length && rest[rest.length - 1].trim() === '') rest.pop();
  const trailing = rest.join('\n');

  const routeText = route.join(' ');
  const job = { ...defaultJob(), link0, route: routeText, title: title.join(' '), charge: cm[0], multiplicity: cm[1], trailing };
  // ONIOM: "charge spin (real, low) charge spin (model, high) charge spin (model, low)"
  if (cm.length >= 4 && atoms.some((a) => a.layer)) job.modelCharge = cm[2];
  // counterpoise: the complex's pair, then one pair per fragment, in fragment order
  const nFragments = Math.max(0, ...atoms.map((a) => a.fragment ?? 0));
  if (nFragments > 1 && cm.length >= 2 + 2 * nFragments) {
    job.fragments = Array.from({ length: nFragments }, (_, k) => ({ charge: cm[2 + 2 * k], multiplicity: cm[3 + 2 * k] }));
  }
  const bonds = /geom\s*=\s*\(?[^)\s]*connectivity/i.test(routeText)
    ? parseConnectivity(trailing, atoms.length)
    : undefined;
  if (bonds) return { atoms, bonds, groups: [], job };
  if (atoms.some((a) => a.res)) {
    // PDB names: bond orders from residue templates (proteins usually come without all hydrogens), and the cartoon
    const mol = residueBondOrders({ atoms, bonds: perceiveBonds(atoms), groups: [], job });
    return withSecondaryStructure(mol, computeSecondaryStructure(mol));
  }
  return assignBondOrders({ atoms, bonds: perceiveBonds(atoms), groups: [], job });
}

/** Residues from the PDBName/ResName/ResNum atom parameters GaussView writes, one shared object per residue. */
class PdbResidues {
  private last: Residue | null = null;
  private names = new Set<string>();
  private chain = 'A';
  get(resName: string, resNum: number, atomName: string): Residue {
    const last = this.last;
    if (last && last.name === resName && last.seq === resNum && !this.names.has(atomName)) {
      this.names.add(atomName);
      return last;
    }
    // a number going down starts another chain
    if (last && resNum < last.seq && !(last.name === resName && resNum === last.seq)) this.chain = String.fromCharCode(this.chain.charCodeAt(0) + 1);
    const res: Residue = { name: resName, seq: resNum, chain: this.chain };
    // the same number again with another name or a repeated atom name: an insertion code
    if (last && last.seq === resNum && last.chain === this.chain) res.icode = String.fromCharCode((last.icode ?? '@').charCodeAt(0) + 1);
    this.last = res;
    this.names = new Set([atomName]);
    return res;
  }
}

function parseAtomLine(line: string, lineNo: number, residues?: PdbResidues): Atom {
  // Element token may carry extras: C1, C(Fragment=1), C-Bq, C--0.5 (MM charge), C-CA(PDBName=CA,ResName=ALA,ResNum=12);
  // optional freeze flag before xyz; ONIOM layer (H/M/L) and link atom after it.
  const lead = /^\s*([^\s,(]+(?:\([^)]*\))?[^\s,]*)/.exec(line);
  const token = lead ? lead[1] : '';
  const parts = line.slice(lead ? lead[0].length : 0).trim().split(/[\s,]+/).filter(Boolean);
  let k = 0;
  while (k < parts.length && Number.isFinite(Number(parts[k]))) k++;
  const nums = parts.slice(0, k).map(Number);
  if (nums.length < 3 || nums.length > 4) {
    // a Z-matrix is read where it is recognised; what lands here is a line that is neither
    const named = /^\s*[A-Za-z]\w*\s+[A-Za-z]/.test(line)
      ? ' A Z-matrix whose lines refer to the other atoms by name rather than by number is one Clausto cannot read: number the references instead.'
      : '';
    throw new Error(`Gaussian input line ${lineNo}: expected three coordinates, or a freeze flag and three, and got "${line.trim()}".${named}`);
  }
  const xyz = nums.slice(-3) as [number, number, number];
  const atom: Atom = { element: elementFromGaussianToken(token.replace(/\(.*\)/, ''), lineNo), position: xyz };
  if (nums.length === 4 && nums[0] === -1) atom.frozen = true;
  const layer = parts[k]?.toUpperCase();
  if (layer === 'H' || layer === 'M' || layer === 'L') atom.layer = layer;
  applyTokenParams(atom, token, residues);
  return atom;
}

/**
 * The parameters GaussView hangs off an element token -- `C(Fragment=1)`, `CA(PDBName=CA,ResName=ALA,ResNum=12)`
 * -- which mean the same thing on a coordinate line and on a Z-matrix row.
 */
function applyTokenParams(atom: Atom, token: string, residues?: PdbResidues): void {
  const params = /\(([^)]*)\)/.exec(token)?.[1];
  if (!params) return;
  const kv = new Map(params.split(',').map((p) => p.split('=').map((x) => x.trim()) as [string, string]).map(([key, v]) => [key.toLowerCase(), v ?? '']));
  const frag = parseInt(kv.get('fragment') ?? '');
  if (Number.isFinite(frag) && frag > 0) atom.fragment = frag;
  if (!residues) return;
  const resName = kv.get('resname');
  const resNum = parseInt(kv.get('resnum') ?? '');
  const pdbName = kv.get('pdbname');
  if (resName && Number.isFinite(resNum)) {
    atom.name = pdbName || atom.element;
    atom.res = residues.get(resName.toUpperCase(), resNum, atom.name);
  } else if (pdbName) atom.name = pdbName;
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

export interface GaussianWriteOptions {
  /**
   * Write the geometry as a Z-matrix rather than coordinates: `'numbers'` puts the lengths and angles in the
   * rows, `'variables'` names each of them and lists the values in a block below, which is the form to hand
   * somebody who is going to change one of them.
   */
  zmatrix?: 'numbers' | 'variables';
}

/** Write a Gaussian input file, with Cartesian coordinates unless a Z-matrix is asked for. */
export function writeGaussianInput(mol: Molecule, opts: GaussianWriteOptions = {}): string {
  const { job } = mol;
  const out: string[] = [];
  out.push(...job.link0);
  out.push(job.route.trim().startsWith('#') ? job.route.trim() : `# ${job.route.trim()}`);
  out.push(...specification(mol, opts));
  return finish(out, mol);
}

/**
 * Several structures under one route line, as `opt=qst2` (reactant, product) and `opt=qst3` (reactant, product,
 * transition-state guess) want them: one route, then a title / charge-multiplicity / coordinates block each,
 * separated by a blank line. Gaussian reads the lists position by position, so the atoms must already be in the
 * same order; `qstPairing` in @clausto/core is there to check that before this is called.
 *
 * The route and the %-lines come from the first structure, each block's title and charge from its own.
 */
export function writeGaussianInputs(mols: Molecule[]): string {
  if (mols.length < 2) return writeGaussianInput(mols[0]);
  const { job } = mols[0];
  const out: string[] = [...job.link0];
  out.push(job.route.trim().startsWith('#') ? job.route.trim() : `# ${job.route.trim()}`);
  for (const m of mols) out.push(...specification(m));
  return finish(out, mols[0]);
}

/** The title, charge and multiplicity, and coordinates of one structure: the part a QST input repeats. */
function specification(mol: Molecule, opts: GaussianWriteOptions = {}): string[] {
  const { job } = mol;
  const out: string[] = [];
  const oniom = mol.atoms.some((a) => a.layer);
  const cm = `${job.charge} ${job.multiplicity}`;
  // counterpoise: the complex's charge and multiplicity, then one pair for each fragment, in fragment order
  const fragmented = mol.atoms.some((a) => a.fragment);
  const nFragments = fragmented ? Math.max(...mol.atoms.map((a) => a.fragment ?? 0)) : 0;
  const fragmentCm = fragmented
    ? ` ${Array.from({ length: nFragments }, (_, k) => {
        const f = job.fragments?.[k];
        return `${f?.charge ?? 0} ${f?.multiplicity ?? 1}`;
      }).join(' ')}`
    : '';
  out.push(
    '',
    job.title.trim() || 'Title',
    '',
    oniom && job.modelCharge !== undefined ? `${cm} ${job.modelCharge} ${job.multiplicity} ${job.modelCharge} ${job.multiplicity}` : `${cm}${fragmentCm}`,
  );
  if (opts.zmatrix) {
    const z = toZMatrix(mol, { variables: opts.zmatrix === 'variables', token: elementToken });
    out.push(...z.rows);
    // the values go below the coordinates, separated by a blank line, which is where the parser looks for them
    if (z.variables.length) out.push('', ...z.variables);
    return out;
  }
  const anyFrozen = oniom || mol.atoms.some((a) => a.frozen);
  // ONIOM link atoms: a low-layer atom bonded to the high layer is replaced by H in the model system
  const linkTo = new Map<number, number>();
  if (oniom)
    for (const b of mol.bonds) {
      const [p, q] = [mol.atoms[b.a], mol.atoms[b.b]];
      if (p.layer === q.layer || b.order === 'dative') continue;
      const rank = (l?: string) => (l === 'H' ? 0 : l === 'M' ? 1 : 2);
      const [outer, inner] = rank(p.layer) > rank(q.layer) ? [b.a, b.b] : [b.b, b.a];
      if (!linkTo.has(outer)) linkTo.set(outer, inner);
    }
  mol.atoms.forEach((a, i) => {
    const code = anyFrozen ? (a.frozen ? ' -1' : '  0') : '';
    const tag = elementToken(a);
    const layer = oniom ? ` ${a.layer ?? 'L'}${linkTo.has(i) ? ` H ${linkTo.get(i)! + 1}` : ''}` : '';
    out.push(` ${tag.padEnd(16)}${code}${fmt(a.position[0])}${fmt(a.position[1])}${fmt(a.position[2])}${layer}`);
  });
  return out;
}

/** An atom's element token, with the parameters GaussView hangs off it: `C(Fragment=1)`, a PDB name, a residue. */
function elementToken(a: Atom): string {
  const params = [
    ...(a.fragment ? [`Fragment=${a.fragment}`] : []),
    ...(a.res ? [`PDBName=${a.name ?? a.element}`, `ResName=${a.res.name}`, `ResNum=${a.res.seq}`] : []),
  ];
  return `${a.element}${params.length ? `(${params.join(',')})` : ''}`;
}

/** The connectivity block (when the route asks for one) and whatever the file carried after the coordinates. */
function finish(out: string[], mol: Molecule): string {
  const { job } = mol;
  out.push('');
  // geom=connectivity with no connectivity block kept from the file: write one from the bonds (needed for MM, e.g. ONIOM with UFF)
  const trailing = job.trailing.trim();
  if (/geom\s*=\s*\(?[^)\s]*connectivity/i.test(job.route) && !/^\s*1(\s|$)/.test(job.trailing)) {
    const partners: string[][] = mol.atoms.map(() => []);
    for (const b of mol.bonds) {
      const [i, j] = b.a < b.b ? [b.a, b.b] : [b.b, b.a];
      partners[i].push(`${j + 1} ${b.order === 'dative' ? '1.0' : b.order.toFixed(1)}`);
    }
    partners.forEach((p, i) => out.push(` ${i + 1}${p.length ? ` ${p.join(' ')}` : ''}`));
    out.push('');
  }
  if (trailing) out.push(job.trailing, '');
  out.push(''); // Gaussian wants the file to end with blank lines
  return out.join('\n');
}
