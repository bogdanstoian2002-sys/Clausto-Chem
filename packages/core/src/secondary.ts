import type { Molecule, Residue } from './molecule';
import { type ResidueGroup, atomGrid, residueGroups } from './residues';
import { type Vec3, add, distance, normalize, scale, sub } from './vec';

/** Backbone of one protein residue. */
export interface Backbone {
  group: ResidueGroup;
  N?: Vec3;
  CA?: Vec3;
  C?: Vec3;
  O?: Vec3;
  /** Where the amide H is, given or placed opposite the previous C=O (none for proline or a chain start). */
  H?: Vec3;
}

/**
 * Protein chains as runs of residues joined by peptide bonds: a new run starts at another chain or where a
 * residue is missing (C–N farther than 2 Å, or CA–CA farther than 4.3 Å when atoms are missing).
 */
export function backboneSegments(mol: Molecule): Backbone[][] {
  const segs: Backbone[][] = [];
  let cur: Backbone[] = [];
  let prevChain: string | null = null;
  for (const g of residueGroups(mol)) {
    if (g.kind !== 'protein') continue;
    const bb: Backbone = { group: g };
    for (const i of g.atoms) {
      const a = mol.atoms[i];
      if (a.name === 'N') bb.N = a.position;
      else if (a.name === 'CA') bb.CA = a.position;
      else if (a.name === 'C') bb.C = a.position;
      else if (a.name === 'O' || (a.name === 'OT1' && !bb.O)) bb.O = a.position;
      else if (a.name === 'H' || a.name === 'HN') bb.H = a.position;
    }
    if (!bb.CA) continue;
    const prev = cur[cur.length - 1];
    const joined =
      prev &&
      g.res.chain === prevChain &&
      (prev.C && bb.N ? distance(prev.C, bb.N) < 2.0 : prev.CA && distance(prev.CA, bb.CA) < 4.3);
    if (!joined && cur.length) {
      segs.push(cur);
      cur = [];
    }
    if (joined && !bb.H && bb.N && prev.C && prev.O && g.res.name.toUpperCase() !== 'PRO') {
      bb.H = add(bb.N, scale(normalize(sub(prev.C, prev.O)), 1.0));
    }
    cur.push(bb);
    prevChain = g.res.chain;
  }
  if (cur.length) segs.push(cur);
  return segs;
}

/**
 * Helices and strands from backbone hydrogen bonds, the way DSSP finds them (Kabsch & Sander 1983), simplified:
 * α-helices from two consecutive i→i+4 hydrogen bonds, strands from bridges between two stretches, single isolated
 * bridges left as loops. Used when the file has no HELIX/SHEET records.
 */
export function computeSecondaryStructure(mol: Molecule): Map<string, 'H' | 'E'> {
  const segs = backboneSegments(mol);
  const list: Backbone[] = [];
  const segOf: number[] = [];
  segs.forEach((s, k) => s.forEach((b) => (list.push(b), segOf.push(k))));
  const n = list.length;
  const out = new Map<string, 'H' | 'E'>();
  if (n < 3) return out;
  // hbond[i] holds the donors j whose N–H bonds to the C=O of i
  const hb = new Map<number, Set<number>>();
  const cas = list.map((b) => b.CA!);
  const grid = atomGrid(cas, 9);
  for (let i = 0; i < n; i++) {
    const a = list[i];
    if (!a.C || !a.O) continue;
    grid.near(cas[i], 9, (j) => {
      if (Math.abs(i - j) < 2 && segOf[i] === segOf[j]) return;
      const d = list[j];
      if (!d.N || !d.H) return;
      const rON = distance(a.O!, d.N);
      const rCH = distance(a.C!, d.H);
      const rOH = distance(a.O!, d.H);
      const rCN = distance(a.C!, d.N);
      const e = 27.888 * (1 / rON + 1 / rCH - 1 / rOH - 1 / rCN);
      if (e < -0.5) {
        let s = hb.get(i);
        if (!s) hb.set(i, (s = new Set()));
        s.add(j);
      }
    });
  }
  const bond = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && !!hb.get(i)?.has(j);
  const same = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && segOf[i] === segOf[j];
  const ss: ('H' | 'E' | '')[] = new Array(n).fill('');
  // α-helix: 4-turns at i-1 and i → i..i+3
  const turn4 = (i: number) => same(i, i + 4) && bond(i, i + 4);
  for (let i = 1; i < n; i++) if (turn4(i - 1) && turn4(i)) for (let k = i; k < i + 4; k++) ss[k] = 'H';
  // β-bridges
  const bridge = new Array(n).fill(false);
  for (let i = 1; i < n - 1; i++) {
    grid.near(cas[i], 6.5, (j) => {
      if (j <= i || j < 1 || j >= n - 1) return;
      if (same(i, j) && j - i < 3) return;
      const parallel = (bond(i - 1, j) && bond(j, i + 1)) || (bond(j - 1, i) && bond(i, j + 1));
      const anti = (bond(i, j) && bond(j, i)) || (bond(i - 1, j + 1) && bond(j - 1, i + 1));
      if (parallel || anti) bridge[i] = bridge[j] = true;
    });
  }
  for (let i = 0; i < n; i++) if (bridge[i] && ss[i] !== 'H') ss[i] = 'E';
  // fill one-residue gaps in a strand (β-bulges); drop lone bridges
  for (let i = 1; i < n - 1; i++) if (ss[i] === '' && ss[i - 1] === 'E' && ss[i + 1] === 'E' && same(i - 1, i + 1)) ss[i] = 'E';
  for (let i = 0; i < n; i++) if (ss[i] === 'E' && !(ss[i - 1] === 'E' && same(i - 1, i)) && !(ss[i + 1] === 'E' && same(i, i + 1))) ss[i] = '';
  list.forEach((b, i) => ss[i] && out.set(b.group.key, ss[i] as 'H' | 'E'));
  return out;
}

/** Give each residue its secondary structure (new residue objects; the atoms of a residue keep sharing one). */
export function withSecondaryStructure(mol: Molecule, ss: Map<string, 'H' | 'E'>): Molecule {
  const groups = residueGroups(mol);
  if (!groups.length) return mol;
  const atoms = [...mol.atoms];
  for (const g of groups) {
    const want = ss.get(g.key);
    if ((g.res.ss ?? undefined) === want) continue;
    const res: Residue = { ...g.res };
    if (want) res.ss = want;
    else delete res.ss;
    for (const i of g.atoms) atoms[i] = { ...atoms[i], res };
  }
  return { ...mol, atoms };
}
