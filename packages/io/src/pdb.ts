import {
  type Atom,
  type Bond,
  type Molecule,
  type Residue,
  type Vec3,
  backboneSegments,
  computeSecondaryStructure,
  defaultJob,
  element,
  normalizeSymbol,
  perceiveBonds,
  residueBondOrders,
  residueGroups,
  residueKey,
  withSecondaryStructure,
} from '@clausto/core';

/**
 * Structures from the Protein Data Bank: the classic PDB format (.pdb, .ent) and mmCIF (.cif), the format the PDB
 * uses today. Residues keep the author numbering (His57), chains and atom names; HELIX/SHEET records (or, without
 * them, backbone hydrogen bonds) give the helices and strands for the cartoon. Only the first model of an NMR
 * ensemble and the first of alternate locations are read.
 */

export interface PdbInfo {
  /** PDB id from the header (1GBT), when there is one. */
  id?: string;
  title?: string;
  /** Models in the file (NMR ensembles have many; the first is shown). */
  models: number;
  /** Helix/strand ranges from the file (true) or worked out from hydrogen bonds (false). */
  ssFromFile: boolean;
}

interface Range {
  chain: string;
  from: [number, string];
  to: [number, string];
  ss: 'H' | 'E';
}

/** Element from the element column, or from the atom name the PDB way (2-letter elements start one column earlier). */
function elementOf(symbol: string, rawName: string, het: boolean): string {
  const s = symbol.trim();
  if (s) {
    const sym = normalizeSymbol(s.replace(/[^A-Za-z]/g, ''));
    if (element(sym)) return sym;
  }
  const name = rawName.padEnd(4);
  const two = normalizeSymbol(name.slice(0, 2).trim());
  if (het && /^[A-Z]/i.test(name[0]) && name[0] !== ' ' && element(two) && two.length === 2) return two;
  const letters = rawName.trim().replace(/^\d+/, '').replace(/[^A-Za-z]/g, '');
  const one = normalizeSymbol(letters[0] ?? 'C');
  return element(one) ? one : 'C';
}

function finish(atoms: Atom[], extra: Bond[], ranges: Range[], title: string, info: PdbInfo): { mol: Molecule; info: PdbInfo } {
  const perceived = perceiveBonds(atoms);
  const seen = new Set(perceived.map((b) => `${b.a},${b.b}`));
  for (const b of extra) {
    const [a, c] = b.a < b.b ? [b.a, b.b] : [b.b, b.a];
    if (a === c || seen.has(`${a},${c}`)) continue;
    seen.add(`${a},${c}`);
    perceived.push({ ...b, a, b: c });
  }
  let mol: Molecule = { atoms, bonds: perceived, groups: [], job: { ...defaultJob(), title: title || 'From the Protein Data Bank' } };
  mol = residueBondOrders(mol);
  let ss = new Map<string, 'H' | 'E'>();
  if (ranges.length) {
    // walk each chain's residues in order and mark the ranges
    const order = new Map<string, string[]>();
    for (const g of residueGroups(mol)) {
      if (g.kind !== 'protein') continue;
      (order.get(g.res.chain) ?? order.set(g.res.chain, []).get(g.res.chain)!).push(g.key);
    }
    const idOf = (chain: string, seq: number, icode: string) => `${chain}|${seq}|${icode}`;
    for (const r of ranges) {
      const keys = order.get(r.chain) ?? [];
      const start = keys.findIndex((k) => k.startsWith(`${idOf(r.chain, r.from[0], r.from[1])}|`));
      const end = keys.findIndex((k) => k.startsWith(`${idOf(r.chain, r.to[0], r.to[1])}|`));
      if (start < 0 || end < start) continue;
      for (let k = start; k <= end; k++) if (!(r.ss === 'E' && ss.get(keys[k]) === 'H')) ss.set(keys[k], r.ss);
    }
    info.ssFromFile = true;
  }
  if (!ss.size && backboneSegments(mol).length) ss = computeSecondaryStructure(mol);
  mol = withSecondaryStructure(mol, ss);
  return { mol, info };
}

/** Read a PDB file. */
export function parsePdbFile(text: string): { mol: Molecule; info: PdbInfo } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const atoms: Atom[] = [];
  const serialToIndex = new Map<number, number>();
  const conect: Bond[] = [];
  const ranges: Range[] = [];
  const titleParts: string[] = [];
  const info: PdbInfo = { models: 0, ssFromFile: false };
  const residues = new Map<string, Residue>();
  const altOf = new Map<string, string>();
  let model = 0;
  let inFirst = true;
  for (const line of lines) {
    const rec = line.slice(0, 6).trim().toUpperCase();
    if (rec === 'HEADER') info.id = line.slice(62, 66).trim() || undefined;
    else if (rec === 'TITLE') titleParts.push(line.slice(10).trim());
    else if (rec === 'MODEL') {
      model++;
      info.models = model;
      inFirst = model === 1;
    } else if (rec === 'ENDMDL') inFirst = false;
    else if (rec === 'HELIX') {
      const chain = line[19] ?? ' ';
      ranges.push({ chain: chain.trim() || 'A', from: [parseInt(line.slice(21, 25)), (line[25] ?? ' ').trim()], to: [parseInt(line.slice(33, 37)), (line[37] ?? ' ').trim()], ss: 'H' });
    } else if (rec === 'SHEET') {
      const chain = line[21] ?? ' ';
      ranges.push({ chain: chain.trim() || 'A', from: [parseInt(line.slice(22, 26)), (line[26] ?? ' ').trim()], to: [parseInt(line.slice(33, 37)), (line[37] ?? ' ').trim()], ss: 'E' });
    } else if ((rec === 'ATOM' || rec === 'HETATM') && inFirst) {
      const x = parseFloat(line.slice(30, 38));
      const y = parseFloat(line.slice(38, 46));
      const z = parseFloat(line.slice(46, 54));
      if (![x, y, z].every(Number.isFinite)) continue;
      const rawName = line.slice(12, 16);
      const name = rawName.trim();
      const alt = (line[16] ?? ' ').trim();
      const resName = line.slice(17, 21).trim() || 'UNK';
      const chain = (line[21] ?? ' ').trim() || 'A';
      const seq = parseInt(line.slice(22, 26)) || 0;
      const icode = (line[26] ?? ' ').trim();
      const het = rec === 'HETATM';
      const key = `${chain}|${seq}|${icode}|${resName}`;
      if (alt) {
        // keep one alternate location per residue: the first one met
        const want = altOf.get(key) ?? (altOf.set(key, alt), alt);
        if (alt !== want) continue;
      }
      let res = residues.get(key);
      if (!res) {
        res = { name: resName, seq, chain, ...(icode ? { icode } : {}), ...(het ? { het: true } : {}) };
        residues.set(key, res);
      }
      const serial = parseInt(line.slice(6, 11));
      if (Number.isFinite(serial)) serialToIndex.set(serial, atoms.length);
      atoms.push({ element: elementOf(line.slice(76, 78), rawName, het), position: [x, y, z] as Vec3, name, res });
    } else if (rec === 'CONECT') {
      const from = serialToIndex.get(parseInt(line.slice(6, 11)));
      if (from === undefined) continue;
      for (const [s, e] of [[11, 16], [16, 21], [21, 26], [26, 31]]) {
        const to = serialToIndex.get(parseInt(line.slice(s, e)));
        if (to !== undefined && to !== from) conect.push({ a: from, b: to, order: 1 });
      }
    }
  }
  if (!atoms.length) throw new Error('PDB file: no ATOM or HETATM records');
  info.models = Math.max(1, info.models);
  // CONECT also lists ordinary bonds; keep only those between residues or to metals (perception finds the rest),
  // and only when the atoms are close enough to be bonded or coordinated
  const extra = conect.filter((b) => {
    const [p, q] = [atoms[b.a], atoms[b.b]];
    const d = Math.hypot(p.position[0] - q.position[0], p.position[1] - q.position[1], p.position[2] - q.position[2]);
    return d < 3.0 && (p.res !== q.res || isMetal(p.element) || isMetal(q.element));
  }).map((b) => (isMetal(atoms[b.a].element) || isMetal(atoms[b.b].element) ? { ...b, order: 'dative' as const } : b));
  const title = titleParts.join(' ').replace(/\s+/g, ' ').trim();
  info.title = title || undefined;
  return finish(atoms, extra, ranges, title ? `${info.id ? `${info.id}: ` : ''}${title}` : '', info);
}

const isMetal = (e: string) => {
  const z = element(e)?.z ?? 0;
  return z > 0 && !['H', 'He', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Si', 'P', 'S', 'Cl', 'Ar', 'Se', 'Br', 'Kr', 'I', 'Xe', 'As', 'Te', 'Ge'].includes(e);
};

/** Tokens of a CIF file: values (with quotes removed), `loop_`, data names, and ;-delimited text fields. */
export function cifTokens(text: string): string[] {
  const out: string[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (line.startsWith(';')) {
      const parts = [line.slice(1)];
      while (++li < lines.length && !lines[li].startsWith(';')) parts.push(lines[li]);
      out.push(parts.join('\n').trim());
      continue;
    }
    let i = 0;
    while (i < line.length) {
      const c = line[i];
      if (c === ' ' || c === '\t') {
        i++;
        continue;
      }
      if (c === '#') break;
      if (c === "'" || c === '"') {
        // a quote ends at the same quote followed by whitespace or the end of the line
        let j = i + 1;
        while (j < line.length && !(line[j] === c && (j + 1 === line.length || /\s/.test(line[j + 1])))) j++;
        out.push(line.slice(i + 1, j));
        i = j + 1;
        continue;
      }
      let j = i;
      while (j < line.length && !/\s/.test(line[j])) j++;
      out.push(line.slice(i, j));
      i = j;
    }
  }
  return out;
}

/** Categories of a CIF data block: name → columns → values (loops have several rows, single items one). */
function cifCategories(text: string): Map<string, Map<string, string[]>> {
  const t = cifTokens(text);
  const cats = new Map<string, Map<string, string[]>>();
  const cat = (name: string) => cats.get(name) ?? cats.set(name, new Map()).get(name)!;
  let i = 0;
  while (i < t.length) {
    const tok = t[i];
    if (tok.toLowerCase() === 'loop_') {
      const names: string[] = [];
      i++;
      while (i < t.length && t[i].startsWith('_')) names.push(t[i++]);
      const cols = names.map((n) => {
        const [c, f] = n.slice(1).split('.');
        const m = cat(c);
        const arr: string[] = [];
        m.set(f, arr);
        return arr;
      });
      let k = 0;
      while (i < t.length && !t[i].startsWith('_') && t[i].toLowerCase() !== 'loop_' && !/^data_/i.test(t[i])) {
        cols[k % cols.length].push(t[i]);
        k++;
        i++;
      }
    } else if (tok.startsWith('_')) {
      const [c, f] = tok.slice(1).split('.');
      cat(c).set(f, [t[i + 1] ?? '']);
      i += 2;
    } else i++;
  }
  return cats;
}

/** Read an mmCIF file (PDBx/mmCIF, what the PDB serves today). */
export function parseMmcif(text: string): { mol: Molecule; info: PdbInfo } {
  const cats = cifCategories(text);
  const site = cats.get('atom_site');
  if (!site || !site.get('Cartn_x')) {
    if (/_atom_site_fract_x/.test(text)) throw new Error('This .cif is a small-molecule crystal file (fractional coordinates); Clausto reads the mmCIF files of the Protein Data Bank');
    throw new Error('mmCIF file: no _atom_site coordinates');
  }
  const col = (n: string) => site.get(n);
  const val = (arr: string[] | undefined, k: number) => {
    const v = arr?.[k];
    return v === undefined || v === '.' || v === '?' ? '' : v;
  };
  const xs = col('Cartn_x')!;
  const ys = col('Cartn_y')!;
  const zs = col('Cartn_z')!;
  const group = col('group_PDB');
  const sym = col('type_symbol');
  const atomName = col('auth_atom_id') ?? col('label_atom_id');
  const resName = col('auth_comp_id') ?? col('label_comp_id');
  const chainId = col('auth_asym_id') ?? col('label_asym_id');
  const seqId = col('auth_seq_id') ?? col('label_seq_id');
  const ins = col('pdbx_PDB_ins_code');
  const alt = col('label_alt_id');
  const modelNum = col('pdbx_PDB_model_num');
  const idCol = col('id');
  const firstModel = val(modelNum, 0);
  const atoms: Atom[] = [];
  const residues = new Map<string, Residue>();
  const altOf = new Map<string, string>();
  const models = new Set<string>();
  // label → author ids, to place struct_conn bonds
  const byLabel = new Map<string, number>();
  const labelAsym = col('label_asym_id');
  const labelSeq = col('label_seq_id');
  const labelAtom = col('label_atom_id');
  const labelComp = col('label_comp_id');
  for (let k = 0; k < xs.length; k++) {
    const m = val(modelNum, k);
    if (m) models.add(m);
    if (m && firstModel && m !== firstModel) continue;
    const a = val(alt, k);
    const name = val(resName, k) || 'UNK';
    const chain = val(chainId, k) || 'A';
    const seq = parseInt(val(seqId, k)) || 0;
    const icode = val(ins, k);
    const key = `${chain}|${seq}|${icode}|${name}`;
    if (a) {
      const want = altOf.get(key) ?? (altOf.set(key, a), a);
      if (a !== want) continue;
    }
    const het = val(group, k) === 'HETATM';
    let res = residues.get(key);
    if (!res) {
      res = { name, seq, chain, ...(icode ? { icode } : {}), ...(het ? { het: true } : {}) };
      residues.set(key, res);
    }
    const aname = val(atomName, k);
    const el = normalizeSymbol(val(sym, k) || aname.replace(/[^A-Za-z]/g, '').slice(0, 1) || 'C');
    byLabel.set(`${val(labelAsym, k)}|${val(labelSeq, k)}|${val(labelComp, k)}|${val(labelAtom, k)}`, atoms.length);
    void idCol;
    atoms.push({ element: element(el) ? el : 'C', position: [parseFloat(xs[k]), parseFloat(ys[k]), parseFloat(zs[k])] as Vec3, name: aname, res });
  }
  if (!atoms.length) throw new Error('mmCIF file: no atoms');
  // helices and strands
  const ranges: Range[] = [];
  const conf = cats.get('struct_conf');
  if (conf?.get('conf_type_id')) {
    const n = conf.get('conf_type_id')!.length;
    for (let k = 0; k < n; k++) {
      if (!/^HELX/i.test(conf.get('conf_type_id')![k])) continue;
      const chain = val(conf.get('beg_auth_asym_id') ?? conf.get('beg_label_asym_id'), k);
      ranges.push({
        chain,
        from: [parseInt(val(conf.get('beg_auth_seq_id') ?? conf.get('beg_label_seq_id'), k)), val(conf.get('pdbx_beg_PDB_ins_code'), k)],
        to: [parseInt(val(conf.get('end_auth_seq_id') ?? conf.get('end_label_seq_id'), k)), val(conf.get('pdbx_end_PDB_ins_code'), k)],
        ss: 'H',
      });
    }
  }
  const sheet = cats.get('struct_sheet_range');
  if (sheet?.get('id')) {
    const n = sheet.get('id')!.length;
    for (let k = 0; k < n; k++) {
      ranges.push({
        chain: val(sheet.get('beg_auth_asym_id') ?? sheet.get('beg_label_asym_id'), k),
        from: [parseInt(val(sheet.get('beg_auth_seq_id') ?? sheet.get('beg_label_seq_id'), k)), val(sheet.get('pdbx_beg_PDB_ins_code'), k)],
        to: [parseInt(val(sheet.get('end_auth_seq_id') ?? sheet.get('end_label_seq_id'), k)), val(sheet.get('pdbx_end_PDB_ins_code'), k)],
        ss: 'E',
      });
    }
  }
  // covalent links and metal coordination between residues (the rest comes from distances)
  const extra: Bond[] = [];
  const conn = cats.get('struct_conn');
  if (conn?.get('conn_type_id')) {
    const n = conn.get('conn_type_id')!.length;
    const end = (p: string, k: number) =>
      byLabel.get(`${val(conn.get(`${p}_label_asym_id`), k)}|${val(conn.get(`${p}_label_seq_id`), k)}|${val(conn.get(`${p}_label_comp_id`), k)}|${val(conn.get(`${p}_label_atom_id`), k)}`);
    for (let k = 0; k < n; k++) {
      const type = conn.get('conn_type_id')![k].toLowerCase();
      if (!['covale', 'disulf', 'metalc'].includes(type)) continue;
      const a = end('ptnr1', k);
      const b = end('ptnr2', k);
      if (a === undefined || b === undefined) continue;
      extra.push({ a, b, order: type === 'metalc' ? 'dative' : 1 });
    }
  }
  const one = (c: string, f: string) => {
    const v = cats.get(c)?.get(f)?.[0];
    return v && v !== '?' && v !== '.' ? v : '';
  };
  const id = one('entry', 'id') || undefined;
  const title = one('struct', 'title');
  const info: PdbInfo = { id, title: title || undefined, models: Math.max(1, models.size), ssFromFile: false };
  return finish(atoms, extra, ranges, title ? `${id ? `${id}: ` : ''}${title}` : '', info);
}

export const parsePdb = (text: string) => parsePdbFile(text).mol;
export const parseCif = (text: string) => parseMmcif(text).mol;

const STANDARD = new Set(['ALA', 'ARG', 'ASN', 'ASP', 'CYS', 'GLN', 'GLU', 'GLY', 'HIS', 'ILE', 'LEU', 'LYS', 'MET', 'PHE', 'PRO', 'SER', 'THR', 'TRP', 'TYR', 'VAL', 'A', 'C', 'G', 'U', 'DA', 'DC', 'DG', 'DT']);

/** Atom name in columns 13–16: names of 1-letter elements start in column 14. */
function nameField(name: string, el: string): string {
  if (name.length >= 4) return name.slice(0, 4);
  return el.length === 2 ? name.padEnd(4) : ` ${name}`.padEnd(4);
}

/**
 * Write a PDB file: residues, chains and atom names when the atoms have them; atoms without them (built or added by
 * hand) go into a HETATM residue "LIG" in chain Z. Bonds outside standard residues are written as CONECT records,
 * helices and strands as HELIX and SHEET records.
 */
export function writePdb(mol: Molecule): string {
  const out: string[] = [];
  const title = mol.job.title?.trim();
  if (title) out.push(`TITLE     ${title.slice(0, 70)}`);
  out.push('REMARK   1 WRITTEN BY CLAUSTO');
  // helices and strands as runs of residues
  const groups = residueGroups(mol);
  let h = 0;
  let s = 0;
  for (let k = 0; k < groups.length; ) {
    const g = groups[k];
    const ss = g.res.ss;
    if (!ss || g.kind !== 'protein') {
      k++;
      continue;
    }
    let e = k;
    while (e + 1 < groups.length && groups[e + 1].res.ss === ss && groups[e + 1].res.chain === g.res.chain && groups[e + 1].kind === 'protein') e++;
    const a = g.res;
    const b = groups[e].res;
    const len = e - k + 1;
    if (ss === 'H') {
      h++;
      out.push(`HELIX  ${String(h).padStart(3)} ${String(h).padStart(3)} ${a.name.padEnd(3).slice(0, 3)} ${a.chain} ${String(a.seq).padStart(4)}${(a.icode ?? ' ').padEnd(1)} ${b.name.padEnd(3).slice(0, 3)} ${b.chain} ${String(b.seq).padStart(4)}${(b.icode ?? ' ').padEnd(1)} 1${' '.repeat(31)}${String(len).padStart(5)}`);
    } else {
      s++;
      out.push(`SHEET  ${String(s).padStart(3)} ${'S'.padStart(3)}${String(1).padStart(2)} ${a.name.padEnd(3).slice(0, 3)} ${a.chain}${String(a.seq).padStart(4)}${(a.icode ?? ' ').padEnd(1)} ${b.name.padEnd(3).slice(0, 3)} ${b.chain}${String(b.seq).padStart(4)}${(b.icode ?? ' ').padEnd(1)} 0`);
    }
    k = e + 1;
  }
  const lig: Residue = { name: 'LIG', seq: 1, chain: 'Z', het: true };
  const counts = new Map<string, number>();
  let serial = 0;
  let lastChain: string | null = null;
  const serialOf: number[] = [];
  mol.atoms.forEach((a, i) => {
    const res = a.res ?? lig;
    if (lastChain !== null && res.chain !== lastChain && !res.het) out.push('TER');
    lastChain = res.chain;
    serial++;
    serialOf[i] = serial;
    let name = a.name;
    if (!name) {
      const c = (counts.get(a.element) ?? 0) + 1;
      counts.set(a.element, c);
      name = `${a.element.toUpperCase()}${c}`;
    }
    const rec = res.het || !STANDARD.has(res.name.toUpperCase()) ? 'HETATM' : 'ATOM  ';
    const [x, y, z] = a.position;
    out.push(
      `${rec}${String(serial % 100000).padStart(5)} ${nameField(name, a.element)} ${res.name.slice(0, 3).padStart(3)} ${res.chain.slice(0, 1)}${String(res.seq).padStart(4)}${(res.icode ?? ' ').slice(0, 1)}   ${x.toFixed(3).padStart(8)}${y.toFixed(3).padStart(8)}${z.toFixed(3).padStart(8)}  1.00  0.00          ${a.element.toUpperCase().padStart(2)}`,
    );
  });
  // CONECT for bonds that are not inside a standard residue or a peptide/nucleotide link
  const conect = new Map<number, number[]>();
  for (const b of mol.bonds) {
    const [p, q] = [mol.atoms[b.a], mol.atoms[b.b]];
    const std = (x: Atom) => !!x.res && !x.res.het && STANDARD.has(x.res.name.toUpperCase());
    if (std(p) && std(q)) continue;
    const reps = b.order === 2 ? 2 : b.order === 3 ? 3 : 1;
    for (let r = 0; r < reps; r++) {
      (conect.get(b.a) ?? conect.set(b.a, []).get(b.a)!).push(b.b);
      (conect.get(b.b) ?? conect.set(b.b, []).get(b.b)!).push(b.a);
    }
  }
  for (const [i, js] of [...conect.entries()].sort((x, y) => x[0] - y[0])) {
    for (let k = 0; k < js.length; k += 4) out.push(`CONECT${String(serialOf[i]).padStart(5)}${js.slice(k, k + 4).map((j) => String(serialOf[j]).padStart(5)).join('')}`);
  }
  out.push('END', '');
  return out.join('\n');
}

/** Re-derive the residue key map after edits (exported for tests). */
export const keyOf = residueKey;
