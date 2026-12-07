import { element } from './elements';
import { type Atom, type Molecule, type Residue, WATER_NAMES, components, neighbors } from './molecule';
import type { Vec3 } from './vec';

/**
 * Residues of structures read from the Protein Data Bank (PDB/mmCIF files, or a .gjf with PDB names): what kind each
 * one is, finding them by name and number ("His 57"), waters, and what lies within a radius of an active site.
 */

/** Three-letter code → [one-letter code, name]. Includes the protonation-state names of Amber and CHARMM. */
export const AMINO_ACIDS: Record<string, [string, string]> = {
  ALA: ['A', 'alanine'],
  ARG: ['R', 'arginine'],
  ASN: ['N', 'asparagine'],
  ASP: ['D', 'aspartate'],
  CYS: ['C', 'cysteine'],
  GLN: ['Q', 'glutamine'],
  GLU: ['E', 'glutamate'],
  GLY: ['G', 'glycine'],
  HIS: ['H', 'histidine'],
  ILE: ['I', 'isoleucine'],
  LEU: ['L', 'leucine'],
  LYS: ['K', 'lysine'],
  MET: ['M', 'methionine'],
  PHE: ['F', 'phenylalanine'],
  PRO: ['P', 'proline'],
  SER: ['S', 'serine'],
  THR: ['T', 'threonine'],
  TRP: ['W', 'tryptophan'],
  TYR: ['Y', 'tyrosine'],
  VAL: ['V', 'valine'],
  SEC: ['U', 'selenocysteine'],
  PYL: ['O', 'pyrrolysine'],
  MSE: ['M', 'selenomethionine'],
  SEP: ['S', 'phosphoserine'],
  TPO: ['T', 'phosphothreonine'],
  PTR: ['Y', 'phosphotyrosine'],
  HID: ['H', 'histidine'],
  HIE: ['H', 'histidine'],
  HIP: ['H', 'histidine'],
  HSD: ['H', 'histidine'],
  HSE: ['H', 'histidine'],
  HSP: ['H', 'histidine'],
  CYX: ['C', 'cysteine'],
  CYM: ['C', 'cysteine'],
  ASH: ['D', 'aspartic acid'],
  GLH: ['E', 'glutamic acid'],
  LYN: ['K', 'lysine'],
  ACE: ['', 'acetyl cap'],
  NME: ['', 'N-methyl cap'],
  NMA: ['', 'N-methyl cap'],
};

/** The usual name a residue is searched by (HIE → HIS). */
const CANONICAL: Record<string, string> = { HID: 'HIS', HIE: 'HIS', HIP: 'HIS', HSD: 'HIS', HSE: 'HIS', HSP: 'HIS', CYX: 'CYS', CYM: 'CYS', ASH: 'ASP', GLH: 'GLU', LYN: 'LYS' };

/** Nucleotides: name → base. */
export const NUCLEOTIDES: Record<string, string> = {
  A: 'adenine', C: 'cytosine', G: 'guanine', U: 'uracil', T: 'thymine', I: 'inosine',
  DA: 'adenine', DC: 'cytosine', DG: 'guanine', DT: 'thymine', DU: 'uracil', DI: 'inosine',
  RA: 'adenine', RC: 'cytosine', RG: 'guanine', RU: 'uracil',
};

/** Single-atom residues that are ions. */
const ION_NAMES = new Set(['NA', 'K', 'LI', 'RB', 'CS', 'MG', 'CA', 'SR', 'BA', 'ZN', 'FE', 'FE2', 'FE3', 'MN', 'MN3', 'CU', 'CU1', 'CU2', 'CO', 'NI', 'CD', 'HG', 'PB', 'AL', 'CL', 'BR', 'IOD', 'F', 'NA+', 'K+', 'CL-', 'MG2', 'ZN2', 'CA2', 'AG', 'AU', 'PT', 'YB', 'GD', 'SM', 'TB', 'LA', 'CE', 'EU']);

export type ResidueKind = 'protein' | 'nucleic' | 'water' | 'ion' | 'ligand';

export interface ResidueGroup {
  /** chain|seq|icode|name */
  key: string;
  res: Residue;
  /** Atom indices, in file order. */
  atoms: number[];
  kind: ResidueKind;
}

export const residueKey = (r: Residue) => `${r.chain}|${r.seq}|${r.icode ?? ''}|${r.name}`;

export function isWaterName(name: string) {
  return WATER_NAMES.has(name.toUpperCase());
}

function kindOf(r: Residue, atoms: Atom[]): ResidueKind {
  const name = r.name.toUpperCase();
  if (WATER_NAMES.has(name)) return 'water';
  if (AMINO_ACIDS[name]) return 'protein';
  if (NUCLEOTIDES[name]) return 'nucleic';
  const heavy = atoms.filter((a) => a.element !== 'H');
  if (heavy.length === 1 && (ION_NAMES.has(name) || isIonElement(heavy[0].element))) return 'ion';
  // modified amino acids: a backbone N, CA, C
  const names = new Set(atoms.map((a) => a.name));
  if (names.has('N') && names.has('CA') && names.has('C') && !r.het) return 'protein';
  return 'ligand';
}

function isIonElement(e: string) {
  if (['F', 'Cl', 'Br', 'I'].includes(e)) return true;
  const z = element(e)?.z ?? 0;
  return z > 0 && !['H', 'He', 'B', 'C', 'N', 'O', 'Ne', 'Si', 'P', 'S', 'Ar', 'Se', 'Kr', 'Xe', 'As', 'Te', 'Ge'].includes(e);
}

const cache = new WeakMap<Atom[], { groups: ResidueGroup[]; ofAtom: Int32Array }>();

function build(mol: Molecule) {
  const hit = cache.get(mol.atoms);
  if (hit) return hit;
  const groups: ResidueGroup[] = [];
  const byKey = new Map<string, ResidueGroup>();
  const ofAtom = new Int32Array(mol.atoms.length).fill(-1);
  mol.atoms.forEach((a, i) => {
    if (!a.res) return;
    const key = residueKey(a.res);
    let g = byKey.get(key);
    if (!g) {
      g = { key, res: a.res, atoms: [], kind: 'ligand' };
      byKey.set(key, g);
      groups.push(g);
    }
    g.atoms.push(i);
  });
  groups.forEach((g, k) => {
    g.kind = kindOf(g.res, g.atoms.map((i) => mol.atoms[i]));
    for (const i of g.atoms) ofAtom[i] = k;
  });
  const out = { groups, ofAtom };
  cache.set(mol.atoms, out);
  return out;
}

/** The residues of a molecule in file order (empty when it has no residue information). */
export function residueGroups(mol: Molecule): ResidueGroup[] {
  return build(mol).groups;
}

/** The residue an atom belongs to. */
export function residueOf(mol: Molecule, i: number): ResidueGroup | undefined {
  const { groups, ofAtom } = build(mol);
  const k = ofAtom[i];
  return k >= 0 ? groups[k] : undefined;
}

/** True when the structure has a protein or nucleic-acid chain (three residues or more): show the biochemistry tools. */
export function isBiomolecule(mol: Molecule): boolean {
  let n = 0;
  for (const g of residueGroups(mol)) if (g.kind === 'protein' || g.kind === 'nucleic') if (++n >= 3) return true;
  return false;
}

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/** "His57", "His57A" (insertion code), "HOH 301", "GBS 1"; with the chain: "His57 (A)". */
export function residueLabel(r: Residue, withChain = false): string {
  const name = r.name.toUpperCase();
  const amino = AMINO_ACIDS[name] && AMINO_ACIDS[name][0];
  const base = amino || NUCLEOTIDES[name] ? `${title(CANONICAL[name] ?? name)}${r.seq}${r.icode ?? ''}` : `${name} ${r.seq}${r.icode ?? ''}`;
  return withChain && r.chain.trim() ? `${base} (${r.chain})` : base;
}

/** "histidine", "water", or the residue name for ligands. */
export function residueFullName(name: string): string {
  const n = name.toUpperCase();
  if (AMINO_ACIDS[n]) return AMINO_ACIDS[n][1];
  if (NUCLEOTIDES[n]) return NUCLEOTIDES[n];
  if (WATER_NAMES.has(n)) return 'water';
  return n;
}

/** An atom as biochemists name it: "His57 NE2", or its element and number when it has no residue. */
export function atomLabel(mol: Molecule, i: number): string {
  const a = mol.atoms[i];
  if (a?.res) return `${residueLabel(a.res)} ${a.name ?? a.element}`;
  return `${a?.element ?? '?'}${i + 1}`;
}

export interface ResidueQuery {
  /** Three-letter names that match (HIS also matches HIE, HID…). */
  names?: string[];
  seq?: number;
  icode?: string;
  chain?: string;
}

const FULL_NAMES: [string, string][] = [
  ...Object.entries(AMINO_ACIDS).filter(([k]) => !CANONICAL[k] && AMINO_ACIDS[k][0]).map(([k, v]) => [v[1], k] as [string, string]),
  ['aspartic acid', 'ASP'],
  ['glutamic acid', 'GLU'],
  ['water', 'HOH'],
  ['adenine', 'A'], ['cytosine', 'C'], ['guanine', 'G'], ['uracil', 'U'], ['thymine', 'DT'],
];

/** Names (three-letter, full, one-letter) a word can mean. */
function namesFor(word: string, residueNames: Set<string>): string[] | null {
  const w = word.toUpperCase();
  const out = new Set<string>();
  const addWithVariants = (n: string) => {
    out.add(n);
    for (const [k, v] of Object.entries(CANONICAL)) if (v === n) out.add(k);
    if (n === 'HOH') for (const k of WATER_NAMES) out.add(k);
  };
  if (residueNames.has(w) || AMINO_ACIDS[w] || NUCLEOTIDES[w] || WATER_NAMES.has(w)) addWithVariants(CANONICAL[w] ?? w);
  if (w.length >= 4 || (w.length === 3 && !out.size)) {
    for (const [full, code] of FULL_NAMES) if (full.toUpperCase().startsWith(w) || full.toUpperCase().replace(/ /g, '').startsWith(w)) addWithVariants(code);
    // a ligand name typed in full (e.g. GBS)
    for (const n of residueNames) if (n.startsWith(w)) out.add(n);
  }
  return out.size ? [...out] : null;
}

/**
 * Read what someone types to find residues: "His 57", "HIS57", "histidine 57", "H57", "A:His57", "His57 (A)",
 * "57", "chain B", "Ser195", "184A" (insertion code), "HOH", "water 301".
 */
export function parseResidueQuery(text: string, residueNames: Set<string> = new Set()): ResidueQuery | null {
  let q = text.trim().replace(/\s+/g, ' ');
  if (!q) return null;
  const out: ResidueQuery = {};
  let m = /^chain\s+([A-Za-z0-9])$/i.exec(q);
  if (m) return { chain: m[1].toUpperCase() };
  m = /^([A-Za-z0-9])\s*[:/]\s*(.+)$/.exec(q);
  if (m) {
    out.chain = m[1].toUpperCase();
    q = m[2];
  }
  m = /^(.+?)\s*(?:\(\s*([A-Za-z0-9])\s*\)|,?\s*chain\s+([A-Za-z0-9]))$/i.exec(q);
  if (m) {
    out.chain = (m[2] ?? m[3]).toUpperCase();
    q = m[1];
  }
  // name and number: "His 57", "His57", "H57", "histidine 57", "57", "57A"
  m = /^([A-Za-z][A-Za-z ]*?)?\s*(-?\d+)([A-Za-z])?$/.exec(q);
  if (m) {
    out.seq = Number(m[2]);
    if (m[3]) out.icode = m[3].toUpperCase();
    if (m[1]) {
      const word = m[1].trim();
      if (word.length === 1) {
        const code = word.toUpperCase();
        const names = Object.entries(AMINO_ACIDS).filter(([, v]) => v[0] === code).map(([k]) => k);
        if (!names.length) return null;
        out.names = names;
      } else {
        const names = namesFor(word, residueNames);
        if (!names) return null;
        out.names = names;
      }
    }
    return out;
  }
  // a name alone: every residue of that kind
  if (/^[A-Za-z][A-Za-z0-9 ]*$/.test(q)) {
    const names = namesFor(q, residueNames);
    if (!names) return null;
    out.names = names;
    return out;
  }
  return null;
}

/** Residues matching what was typed (see parseResidueQuery). A trailing letter can be an insertion code or a chain. */
export function findResidues(mol: Molecule, text: string): ResidueGroup[] {
  const groups = residueGroups(mol);
  if (!groups.length) return [];
  const names = new Set(groups.map((g) => g.res.name.toUpperCase()));
  const q = parseResidueQuery(text, names);
  if (!q) return [];
  const match = (g: ResidueGroup, q: ResidueQuery) =>
    (!q.names || q.names.includes(g.res.name.toUpperCase())) &&
    (q.seq === undefined || g.res.seq === q.seq) &&
    (q.icode === undefined || (g.res.icode ?? '') === q.icode) &&
    (!q.chain || g.res.chain.toUpperCase() === q.chain);
  let hits = groups.filter((g) => match(g, q));
  // "His57A" with no insertion code A: chain A
  if (!hits.length && q.icode && !q.chain) hits = groups.filter((g) => match(g, { ...q, icode: undefined, chain: q.icode }));
  // "57" with an insertion code-less search should not list 57A, 57B unless nothing else matches
  if (q.seq !== undefined && q.icode === undefined) {
    const plain = hits.filter((g) => !g.res.icode);
    if (plain.length) hits = plain;
  }
  return hits;
}

/** Atoms of water molecules: by residue name (HOH, WAT…), or, without residues, an O bonded to exactly two H. */
export function waterAtoms(mol: Molecule): number[] {
  const out: number[] = [];
  const groups = residueGroups(mol);
  if (groups.length) {
    for (const g of groups) if (g.kind === 'water') out.push(...g.atoms);
  }
  const taken = new Set(out);
  mol.atoms.forEach((a, i) => {
    if (a.element !== 'O' || taken.has(i) || (a.res && !WATER_NAMES.has(a.res.name))) return;
    const nb = neighbors(mol, i);
    if (nb.length === 0 && a.res) return; // already counted by name
    if (nb.length === 2 && nb.every((j) => mol.atoms[j].element === 'H' && neighbors(mol, j).length === 1)) out.push(i, ...nb);
  });
  return [...new Set(out)].sort((x, y) => x - y);
}

/** Spatial lookup of atoms near a point. */
export function atomGrid(positions: Vec3[], cell: number) {
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  positions.forEach((p, i) => {
    const k = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell));
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  });
  /** Indices within r of p (r ≤ cell). */
  const near = (p: Vec3, r: number, visit: (j: number, d2: number) => void) => {
    const cx = Math.floor(p[0] / cell);
    const cy = Math.floor(p[1] / cell);
    const cz = Math.floor(p[2] / cell);
    const span = Math.max(1, Math.ceil(r / cell));
    const r2 = r * r;
    for (let dx = -span; dx <= span; dx++)
      for (let dy = -span; dy <= span; dy++)
        for (let dz = -span; dz <= span; dz++) {
          const l = grid.get(key(cx + dx, cy + dy, cz + dz));
          if (!l) continue;
          for (const j of l) {
            const q = positions[j];
            const d2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
            if (d2 <= r2) visit(j, d2);
          }
        }
  };
  return { near };
}

/**
 * Atoms within `radius` Å of any of the `center` atoms (the center included), grown to whole residues (proteins) or
 * whole molecules (small-molecule files) when asked.
 */
export function atomsNear(mol: Molecule, center: number[], radius: number, whole: 'atom' | 'residue' | 'molecule' = 'residue'): number[] {
  if (!center.length) return [];
  const positions = mol.atoms.map((a) => a.position);
  const grid = atomGrid(positions, Math.max(2, Math.min(radius, 6)));
  const hit = new Uint8Array(mol.atoms.length);
  for (const c of center) {
    hit[c] = 1;
    grid.near(positions[c], radius, (j) => (hit[j] = 1));
  }
  if (whole === 'residue' && residueGroups(mol).length) {
    for (const g of residueGroups(mol)) if (g.atoms.some((i) => hit[i])) for (const i of g.atoms) hit[i] = 1;
    // atoms without residue (added by hand): their whole molecule
    if (mol.atoms.some((a, i) => hit[i] && !a.res)) for (const comp of components(mol)) if (comp.some((i) => hit[i] && !mol.atoms[i].res)) for (const i of comp) if (!mol.atoms[i].res) hit[i] = 1;
  } else if (whole !== 'atom') {
    for (const comp of components(mol)) if (comp.some((i) => hit[i])) for (const i of comp) hit[i] = 1;
  }
  const out: number[] = [];
  hit.forEach((h, i) => h && out.push(i));
  return out;
}

export interface ChainSummary {
  id: string;
  kind: ResidueKind;
  residues: ResidueGroup[];
}

/** Chains (polymer residues grouped by chain id), ligands, ions and waters: what the Protein panel lists. */
export function bioSummary(mol: Molecule) {
  const groups = residueGroups(mol);
  const chains: ChainSummary[] = [];
  const byChain = new Map<string, ChainSummary>();
  const ligands: ResidueGroup[] = [];
  const ions: ResidueGroup[] = [];
  let waters = 0;
  let helix = 0;
  let strand = 0;
  for (const g of groups) {
    if (g.kind === 'protein' || g.kind === 'nucleic') {
      let c = byChain.get(g.res.chain);
      if (!c) {
        c = { id: g.res.chain, kind: g.kind, residues: [] };
        byChain.set(g.res.chain, c);
        chains.push(c);
      }
      c.residues.push(g);
      if (g.res.ss === 'H') helix++;
      else if (g.res.ss === 'E') strand++;
    } else if (g.kind === 'ligand') ligands.push(g);
    else if (g.kind === 'ion') ions.push(g);
    else waters++;
  }
  // atoms added by hand (no residue) count as ligands: a molecule placed into the pocket
  const loose = mol.atoms.some((a) => !a.res) && groups.length ? components(mol).filter((c) => c.every((i) => !mol.atoms[i].res)) : [];
  return { chains, ligands, ions, waters, helix, strand, loose };
}

/** Formal charge of a residue at pH 7 (Asp, Glu −1; Lys, Arg +1; His neutral; common ions). */
export function residueCharge(name: string): number {
  const n = name.toUpperCase();
  if (n === 'ASP' || n === 'GLU' || n === 'CYM') return -1;
  if (n === 'LYS' || n === 'ARG' || n === 'HIP' || n === 'HSP') return 1;
  if (['NA', 'K', 'LI', 'RB', 'CS', 'NA+', 'K+', 'AG', 'CU1'].includes(n)) return 1;
  if (['MG', 'CA', 'ZN', 'FE2', 'MN', 'CU', 'CU2', 'CO', 'NI', 'CD', 'HG', 'SR', 'BA', 'PB', 'MG2', 'ZN2', 'CA2', 'PT'].includes(n)) return 2;
  if (['FE', 'FE3', 'AL', 'MN3', 'GD', 'LA', 'CE', 'EU', 'YB', 'SM', 'TB', 'AU'].includes(n)) return 3;
  if (['CL', 'BR', 'IOD', 'F', 'CL-'].includes(n)) return -1;
  return 0;
}
