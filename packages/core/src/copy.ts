import type { Molecule } from './molecule';
import { type Vec3, add } from './vec';

/** The atoms at `indices` as a molecule of their own: bonds between them and groups wholly inside them come along. */
export function extractAtoms(mol: Molecule, indices: number[]): Molecule {
  const keep = [...new Set(indices)].filter((i) => i >= 0 && i < mol.atoms.length).sort((a, b) => a - b);
  const map = new Map(keep.map((i, k) => [i, k]));
  const atoms = keep.map((i) => {
    const { hidden: _hidden, ...a } = mol.atoms[i];
    return { ...a, position: [...a.position] as Vec3 };
  });
  const bonds = mol.bonds.filter((b) => map.has(b.a) && map.has(b.b)).map((b) => ({ a: map.get(b.a)!, b: map.get(b.b)!, order: b.order }));
  const groups = mol.groups.filter((g) => g.atoms.length && g.atoms.every((i) => map.has(i))).map((g) => ({ name: g.name, atoms: g.atoms.map((i) => map.get(i)!) }));
  return { atoms, bonds, groups, job: mol.job };
}

/** Blender-style unique name: "Methyl_1" → "Methyl_1.001" when taken. */
function freeName(taken: Set<string>, name: string): string {
  if (!taken.has(name)) return name;
  const stem = name.replace(/\.\d{3}$/, '');
  for (let n = 1; ; n++) {
    const next = `${stem}.${String(n).padStart(3, '0')}`;
    if (!taken.has(next)) return next;
  }
}

/** Add `piece` to `mol`, moved by `offset`. Returns the new atoms' indices. Group names that clash get .001, .002… */
export function appendMolecule(mol: Molecule, piece: Molecule, offset: Vec3 = [0, 0, 0]): { mol: Molecule; indices: number[] } {
  const base = mol.atoms.length;
  const atoms = [...mol.atoms, ...piece.atoms.map((a) => ({ ...a, position: add(a.position, offset) }))];
  const bonds = [...mol.bonds, ...piece.bonds.map((b) => ({ ...b, a: b.a + base, b: b.b + base }))];
  const taken = new Set(mol.groups.map((g) => g.name));
  const groups = [...mol.groups];
  for (const g of piece.groups) {
    const name = freeName(taken, g.name);
    taken.add(name);
    groups.push({ name, atoms: g.atoms.map((i) => i + base) });
  }
  const indices = piece.atoms.map((_, i) => base + i);
  // an empty molecule takes the job (route, charge, multiplicity) of what is pasted into it
  const job = mol.atoms.length ? mol.job : piece.job;
  return { mol: { ...mol, atoms, bonds, groups, job }, indices };
}

/** Where to paste so the new atoms don't land on existing ones: in place if clear, else beside the molecule. */
export function pasteOffset(mol: Molecule, piece: Molecule): Vec3 {
  if (!mol.atoms.length || !piece.atoms.length) return [0, 0, 0];
  const clash = piece.atoms.some((a) => mol.atoms.some((b) => (a.position[0] - b.position[0]) ** 2 + (a.position[1] - b.position[1]) ** 2 + (a.position[2] - b.position[2]) ** 2 < 0.36));
  if (!clash) return [0, 0, 0];
  const xs = (m: Molecule) => m.atoms.map((a) => a.position[0]);
  const mean = (m: Molecule, k: number) => m.atoms.reduce((s, a) => s + a.position[k], 0) / m.atoms.length;
  return [Math.max(...xs(mol)) + 3 - Math.min(...xs(piece)), mean(mol, 1) - mean(piece, 1), mean(mol, 2) - mean(piece, 2)];
}
