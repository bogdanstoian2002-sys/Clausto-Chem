import { type Atom, type Bond, type BondOrder, type Molecule, moleculeFromAtoms, normalizeSymbol } from '@clausto/core';

/**
 * MDL molfile (V2000) and SDF. Reads the first record of an SDF; keeps the file's bonds and orders
 * (1, 2, 3, 4 = aromatic) and the formal charges' sum as the job charge.
 */
export function parseMolfile(text: string): Molecule {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const title = (lines[0] ?? '').trim();
  const counts = lines[3] ?? '';
  if (/V3000/.test(counts)) return parseV3000(lines, title);
  const nAtoms = Number.parseInt(counts.slice(0, 3), 10);
  const nBonds = Number.parseInt(counts.slice(3, 6), 10);
  if (!Number.isFinite(nAtoms) || !Number.isFinite(nBonds)) throw new Error('Not a molfile: the counts line (line 4) is missing');
  const atoms: Atom[] = [];
  let charge = 0;
  for (let i = 0; i < nAtoms; i++) {
    const l = lines[4 + i] ?? '';
    // fixed columns, but tolerate files that only separate fields with spaces
    const p = l.trim().split(/\s+/);
    const x = Number.parseFloat(l.slice(0, 10)) || Number.parseFloat(p[0]);
    const y = Number.parseFloat(l.slice(10, 20)) || Number.parseFloat(p[1]);
    const z = Number.parseFloat(l.slice(20, 30)) || Number.parseFloat(p[2]);
    const sym = (l.slice(31, 34).trim() || p[3] || 'X').replace(/^(LP|Q|\*)$/, 'X');
    atoms.push({ element: normalizeSymbol(sym), position: [x || 0, y || 0, z || 0] });
    const ccc = Number.parseInt(l.slice(36, 39), 10); // old-style charge code
    if (ccc > 0 && ccc < 8 && ccc !== 4) charge += 4 - ccc;
  }
  const bonds: Bond[] = [];
  for (let i = 0; i < nBonds; i++) {
    const l = lines[4 + nAtoms + i] ?? '';
    const a = Number.parseInt(l.slice(0, 3), 10) - 1;
    const b = Number.parseInt(l.slice(3, 6), 10) - 1;
    const t = Number.parseInt(l.slice(6, 9), 10);
    if (a >= 0 && b >= 0 && a < nAtoms && b < nAtoms) bonds.push({ a, b, order: t === 2 ? 2 : t === 3 ? 3 : t === 4 ? 1.5 : 1 });
  }
  // M  CHG lines override the old-style charges
  const chg = lines.filter((l) => l.startsWith('M  CHG'));
  if (chg.length) {
    charge = 0;
    for (const l of chg) {
      const p = l.trim().split(/\s+/).slice(3).map(Number);
      for (let k = 1; k < p.length; k += 2) charge += p[k];
    }
  }
  return withBonds(atoms, bonds, title, charge);
}

function parseV3000(lines: string[], title: string): Molecule {
  const atoms: Atom[] = [];
  const bonds: Bond[] = [];
  let charge = 0;
  let block = '';
  for (const raw of lines) {
    const l = raw.replace(/^M {2}V30 /, '');
    if (/^BEGIN (ATOM|BOND)/.test(l)) block = l.split(' ')[1];
    else if (/^END (ATOM|BOND)/.test(l)) block = '';
    else if (block === 'ATOM') {
      const p = l.trim().split(/\s+/);
      atoms.push({ element: normalizeSymbol(p[1]), position: [Number(p[2]), Number(p[3]), Number(p[4])] });
      const c = /CHG=(-?\d+)/.exec(l);
      if (c) charge += Number(c[1]);
    } else if (block === 'BOND') {
      const p = l.trim().split(/\s+/).map(Number);
      bonds.push({ a: p[2] - 1, b: p[3] - 1, order: p[1] === 2 ? 2 : p[1] === 3 ? 3 : p[1] === 4 ? 1.5 : 1 });
    }
  }
  return withBonds(atoms, bonds, title, charge);
}

function withBonds(atoms: Atom[], bonds: Bond[], title: string, charge: number): Molecule {
  const mol = moleculeFromAtoms(atoms, { title: title || 'From molfile', charge });
  // the file's bonds win over perceived ones (they carry the author's orders)
  return bonds.length ? { ...mol, bonds } : mol;
}

const pad = (s: string | number, n: number) => String(s).padStart(n);
const coord = (v: number) => pad(v.toFixed(4), 10);
const bondType = (o: BondOrder) => (o === 2 ? 2 : o === 3 ? 3 : o === 1.5 ? 4 : 1);

/** Write a V2000 molfile (dummy atoms are written as "Q"; dative bonds as single). */
export function writeMolfile(mol: Molecule): string {
  const out = [mol.job.title || 'Clausto', '  Clausto         3D', ''];
  out.push(`${pad(mol.atoms.length, 3)}${pad(mol.bonds.length, 3)}  0  0  0  0  0  0  0  0999 V2000`);
  for (const a of mol.atoms) {
    const sym = a.element === 'X' || a.element === 'Bq' ? 'Q' : a.element;
    out.push(`${coord(a.position[0])}${coord(a.position[1])}${coord(a.position[2])} ${sym.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`);
  }
  for (const b of mol.bonds) out.push(`${pad(b.a + 1, 3)}${pad(b.b + 1, 3)}${pad(bondType(b.order), 3)}  0`);
  out.push('M  END');
  return out.join('\n') + '\n';
}

/** SDF: the molfile plus the record separator. */
export const writeSdf = (mol: Molecule) => `${writeMolfile(mol)}$$$$\n`;
