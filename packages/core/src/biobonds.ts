import { assignBondOrders } from './bondorders';
import type { Bond, BondOrder, Molecule } from './molecule';
import { residueGroups } from './residues';
import { distance } from './vec';

/**
 * Bond orders for structures from the PDB, which usually have no hydrogens: the valence trick of assignBondOrders
 * would then put double bonds everywhere. Standard residues get their orders from templates (C=O, aromatic rings);
 * ligands with hydrogens get the valence guess, ligands without them a guess from bond lengths and flat rings.
 */

const ring = (...names: string[]): [string, string, BondOrder][] => names.map((n, k) => [n, names[(k + 1) % names.length], 1.5]);

const PHENYL = ring('CG', 'CD1', 'CE1', 'CZ', 'CE2', 'CD2');
const TEMPLATES: Record<string, [string, string, BondOrder][]> = {
  ASP: [['CG', 'OD1', 2]],
  GLU: [['CD', 'OE1', 2]],
  ASN: [['CG', 'OD1', 2]],
  GLN: [['CD', 'OE1', 2]],
  ARG: [['CZ', 'NH2', 2]],
  HIS: [['CG', 'CD2', 2], ['ND1', 'CE1', 2]],
  HIE: [['CG', 'CD2', 2], ['ND1', 'CE1', 2]],
  HSE: [['CG', 'CD2', 2], ['ND1', 'CE1', 2]],
  HID: [['CG', 'CD2', 2], ['NE2', 'CE1', 2]],
  HSD: [['CG', 'CD2', 2], ['NE2', 'CE1', 2]],
  HIP: [['CG', 'CD2', 2], ['ND1', 'CE1', 2]],
  PHE: PHENYL,
  TYR: PHENYL,
  PTR: PHENYL,
  TRP: [...ring('CG', 'CD1', 'NE1', 'CE2', 'CD2'), ...ring('CD2', 'CE2', 'CZ2', 'CH2', 'CZ3', 'CE3')],
};
const PURINE = [...ring('N9', 'C8', 'N7', 'C5', 'C4'), ...ring('C4', 'C5', 'C6', 'N1', 'C2', 'N3')];
const PYRIMIDINE = ring('N1', 'C2', 'N3', 'C4', 'C5', 'C6');
for (const n of ['A', 'DA', 'RA']) TEMPLATES[n] = PURINE;
for (const n of ['G', 'DG', 'RG', 'I', 'DI']) TEMPLATES[n] = [...PURINE, ['C6', 'O6', 2]];
for (const n of ['C', 'DC', 'RC']) TEMPLATES[n] = [...PYRIMIDINE, ['C2', 'O2', 2]];
for (const n of ['U', 'DU', 'RU']) TEMPLATES[n] = [...PYRIMIDINE, ['C2', 'O2', 2], ['C4', 'O4', 2]];
for (const n of ['T', 'DT']) TEMPLATES[n] = [...PYRIMIDINE, ['C2', 'O2', 2], ['C4', 'O4', 2]];

/** Backbone C=O of amino acids and the P=O of nucleotides. */
const COMMON: [string, string, BondOrder][] = [
  ['C', 'O', 2],
  ['P', 'OP1', 2],
  ['P', 'O1P', 2],
];

export function residueBondOrders(mol: Molecule): Molecule {
  const groups = residueGroups(mol);
  if (!groups.length) return mol;
  const bonds: Bond[] = mol.bonds.map((b) => ({ ...b }));
  const index = new Map<string, number>();
  bonds.forEach((b, k) => index.set(`${Math.min(b.a, b.b)},${Math.max(b.a, b.b)}`, k));
  const setOrder = (i: number, j: number, order: BondOrder) => {
    const k = index.get(`${Math.min(i, j)},${Math.max(i, j)}`);
    if (k !== undefined) bonds[k].order = order;
  };
  for (const g of groups) {
    if (g.kind === 'water' || g.kind === 'ion') continue;
    const byName = new Map<string, number>();
    for (const i of g.atoms) if (mol.atoms[i].name) byName.set(mol.atoms[i].name!, i);
    const template = TEMPLATES[g.res.name.toUpperCase()];
    if (g.kind === 'protein' || g.kind === 'nucleic' || template) {
      for (const [x, y, o] of [...COMMON, ...(template ?? [])]) {
        const i = byName.get(x);
        const j = byName.get(y);
        if (i !== undefined && j !== undefined) setOrder(i, j, o);
      }
      continue;
    }
    // ligand
    const inRes = new Set(g.atoms);
    const own = bonds.filter((b) => inRes.has(b.a) && inRes.has(b.b));
    if (g.atoms.some((i) => mol.atoms[i].element === 'H')) {
      const map = new Map(g.atoms.map((i, k) => [i, k]));
      const sub: Molecule = { ...mol, atoms: g.atoms.map((i) => mol.atoms[i]), bonds: own.map((b) => ({ ...b, a: map.get(b.a)!, b: map.get(b.b)! })), groups: [] };
      const guessed = assignBondOrders(sub);
      guessed.bonds.forEach((b) => setOrder(g.atoms[b.a], g.atoms[b.b], b.order));
    } else guessFromGeometry(mol, g.atoms, own, setOrder);
  }
  return { ...mol, bonds };
}

/** Ligands without hydrogens: flat 5- and 6-rings of C/N/O/S are aromatic, short C–O to a lone O is C=O. */
function guessFromGeometry(mol: Molecule, atoms: number[], own: Bond[], setOrder: (i: number, j: number, o: BondOrder) => void) {
  const nb = new Map<number, number[]>();
  for (const b of own) {
    (nb.get(b.a) ?? nb.set(b.a, []).get(b.a)!).push(b.b);
    (nb.get(b.b) ?? nb.set(b.b, []).get(b.b)!).push(b.a);
  }
  const pos = (i: number) => mol.atoms[i].position;
  const deg = (i: number) => nb.get(i)?.length ?? 0;
  // small rings by depth-limited search
  const rings: number[][] = [];
  const seen = new Set<string>();
  for (const s of atoms) {
    const walk = (path: number[]) => {
      const last = path[path.length - 1];
      for (const t of nb.get(last) ?? []) {
        if (t === s && path.length >= 5) {
          const key = [...path].sort((x, y) => x - y).join(',');
          if (!seen.has(key)) (seen.add(key), rings.push([...path]));
        } else if (!path.includes(t) && path.length < 6 && t > s) walk([...path, t]);
      }
    };
    walk([s]);
  }
  for (const r of rings) {
    if (!r.every((i) => ['C', 'N', 'O', 'S'].includes(mol.atoms[i].element) && deg(i) <= 3)) continue;
    // flat: every atom close to the plane through the ring
    const c = [0, 1, 2].map((k) => r.reduce((s, i) => s + pos(i)[k], 0) / r.length);
    const [a, b] = [pos(r[0]), pos(r[1])];
    const u = [a[0] - c[0], a[1] - c[1], a[2] - c[2]];
    const v = [b[0] - c[0], b[1] - c[1], b[2] - c[2]];
    const nrm = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...nrm) || 1;
    const flat = r.every((i) => Math.abs(((pos(i)[0] - c[0]) * nrm[0] + (pos(i)[1] - c[1]) * nrm[1] + (pos(i)[2] - c[2]) * nrm[2]) / len) < 0.12);
    const short = r.every((i, k) => distance(pos(i), pos(r[(k + 1) % r.length])) < 1.45);
    if (flat && short) r.forEach((i, k) => setOrder(i, r[(k + 1) % r.length], 1.5));
  }
  // C=O: a lone O (one neighbour) close to a C with three neighbours or fewer; the shortest one per carbon
  const best = new Map<number, [number, number]>();
  for (const b of own) {
    const [cI, oI] = mol.atoms[b.a].element === 'C' && mol.atoms[b.b].element === 'O' ? [b.a, b.b] : mol.atoms[b.b].element === 'C' && mol.atoms[b.a].element === 'O' ? [b.b, b.a] : [-1, -1];
    if (cI < 0 || deg(oI) !== 1 || deg(cI) > 3) continue;
    const d = distance(pos(cI), pos(oI));
    if (d < 1.29 && (!best.has(cI) || d < best.get(cI)![1])) best.set(cI, [oI, d]);
  }
  for (const [cI, [oI]] of best) setOrder(cI, oI, 2);
}
