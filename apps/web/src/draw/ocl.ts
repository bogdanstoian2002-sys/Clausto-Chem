import type * as OCLNamespace from 'openchemlib';
import { ABBREVIATIONS, type BondOrder, type BondStyle, type DAtom, type DBond, type Drawing, adjacency, approxMeasure, emptyDrawing, structures } from './model';
import { renderDrawing } from './render';
import { Ed, insertDrawing } from './ops';

/**
 * Between a drawing and OpenChemLib: a SMILES or a .mol becomes structures to edit, structures become a SMILES, a
 * .mol or a 3D molecule. OpenChemLib is passed in (it loads lazily in the app, and from disk in the tests).
 */
export type OCL = typeof OCLNamespace;
type Mol = OCLNamespace.Molecule;

/** A molecule as drawing atoms and bonds (one bond = 1), centred on `at`. */
export function drawingFromMolecule(OCL: OCL, mol: Mol, at = { x: 0, y: 0 }): Drawing {
  const M = OCL.Molecule;
  const m = mol.getCompactCopy();
  m.removeExplicitHydrogens();
  m.ensureHelperArrays(M.cHelperParities);
  // a molecule with no 2D coordinates (all at zero) gets some
  let flat = true;
  for (let i = 1; i < m.getAllAtoms() && flat; i++) if (m.getAtomX(i) !== m.getAtomX(0) || m.getAtomY(i) !== m.getAtomY(0)) flat = false;
  if (flat && m.getAllAtoms() > 1) m.inventCoordinates();
  const scale = 1 / (m.getAverageBondLength(true) || 1);
  const n = m.getAllAtoms();
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += m.getAtomX(i) / n;
    cy += m.getAtomY(i) / n;
  }
  const d = emptyDrawing();
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const id = d.nextId++;
    ids.push(id);
    const custom = m.getAtomCustomLabel(i);
    const a: DAtom = { id, x: at.x + (m.getAtomX(i) - cx) * scale, y: at.y + (m.getAtomY(i) - cy) * scale, el: custom ? '*' : m.getAtomLabel(i) };
    if (custom) a.label = custom.replace(/^\]/, '');
    const q = m.getAtomCharge(i);
    if (q) a.charge = q;
    const iso = m.getAtomMass(i);
    if (iso) a.isotope = iso;
    if (m.getAtomRadical(i)) a.radical = true;
    d.atoms.push(a);
  }
  for (let b = 0; b < m.getAllBonds(); b++) {
    const type = m.getBondType(b);
    const order = Math.min(3, Math.max(1, m.getBondOrder(b))) as BondOrder;
    let style: BondStyle = 'plain';
    if (order === 1 && type === M.cBondTypeUp) style = 'wedge';
    else if (order === 1 && type === M.cBondTypeDown) style = 'hash';
    else if (order === 1 && (type & 0xff) === 3) style = 'wavy';
    d.bonds.push({ id: d.nextId++, a: ids[m.getBondAtom(0, b)], b: ids[m.getBondAtom(1, b)], order, style });
  }
  return d;
}

export function drawingFromSmiles(OCL: OCL, smiles: string, at = { x: 0, y: 0 }): Drawing {
  return drawingFromMolecule(OCL, OCL.Molecule.fromSmiles(smiles.trim()), at);
}

export function drawingFromMolfile(OCL: OCL, molfile: string, at = { x: 0, y: 0 }): Drawing {
  return drawingFromMolecule(OCL, OCL.Molecule.fromMolfile(molfile), at);
}

export interface Built {
  mol: Mol;
  /** Drawing atom id → OpenChemLib atom index (abbreviations: the atom bonded to the structure). */
  index: Map<number, number>;
  /** Why it is not a real molecule: placeholders that stand for anything. */
  problems: string[];
}

/**
 * Some atoms of a drawing as an OpenChemLib molecule, abbreviations expanded (OMe → O–CH₃), wedges read as
 * stereo. Placeholders (R, D, X…) can't be: they are listed in `problems` and left as custom-labelled carbons.
 */
export function moleculeOf(OCL: OCL, d: Drawing, ids?: Iterable<number>): Built {
  const M = OCL.Molecule;
  const want = ids ? new Set(ids) : null;
  const mol = new M(0, 0);
  const index = new Map<number, number>();
  const problems: string[] = [];
  const atoms = d.atoms.filter((a) => !want || want.has(a.id));
  const expansions: { at: number; smiles: string }[] = [];
  for (const a of atoms) {
    const ab = a.label ? ABBREVIATIONS[a.label] : undefined;
    let i: number;
    if (a.label || a.el === '*') {
      i = mol.addAtom(6);
      if (ab) expansions.push({ at: i, smiles: ab.smiles });
      else {
        problems.push(a.label ?? '*');
        mol.setAtomCustomLabel(i, a.label ?? '?');
      }
    } else {
      const z = M.getAtomicNoFromLabel(a.el);
      i = mol.addAtom(z || 6);
      if (!z) problems.push(a.el);
    }
    mol.setAtomX(i, a.x);
    mol.setAtomY(i, a.y);
    if (a.charge) mol.setAtomCharge(i, a.charge);
    if (a.isotope) mol.setAtomMass(i, a.isotope);
    if (a.radical) mol.setAtomRadical(i, M.cAtomRadicalStateD);
    index.set(a.id, i);
  }
  for (const b of d.bonds) {
    const ia = index.get(b.a);
    const ib = index.get(b.b);
    if (ia === undefined || ib === undefined) continue;
    const k = mol.addBond(ia, ib);
    mol.setBondOrder(k, b.order);
    if (b.order === 1 && b.style === 'wedge') mol.setBondType(k, M.cBondTypeUp);
    if (b.order === 1 && b.style === 'hash') mol.setBondType(k, M.cBondTypeDown);
  }
  // an abbreviation's atom becomes the first atom of its fragment
  for (const e of expansions) {
    const frag = M.fromSmiles(e.smiles);
    const base = mol.getAllAtoms();
    mol.addMolecule(frag);
    const first = base;
    // re-point the bonds of the stand-in atom to the fragment's first atom, then drop the stand-in
    for (let k = 0; k < mol.getAllBonds(); k++) {
      for (const end of [0, 1] as const) if (mol.getBondAtom(end, k) === e.at) mol.setBondAtom(end, k, first);
    }
    mol.setAtomX(first, mol.getAtomX(e.at));
    mol.setAtomY(first, mol.getAtomY(e.at));
    mol.markAtomForDeletion(e.at);
  }
  if (expansions.length) {
    const map = mol.deleteMarkedAtomsAndBonds();
    if (map) for (const [id, i] of index) index.set(id, map[i] ?? -1);
  }
  mol.ensureHelperArrays(M.cHelperParities);
  return { mol, index, problems: [...new Set(problems)] };
}

/** SMILES of each structure (left to right) among these atoms, with stereo from the wedges. */
export function smilesOfDrawing(OCL: OCL, d: Drawing, ids?: Iterable<number>): { smiles: string[]; problems: string[] } {
  const want = ids ? new Set(ids) : null;
  const out: string[] = [];
  const problems: string[] = [];
  for (const s of structures(d)) {
    const part = want ? s.filter((i) => want.has(i)) : s;
    if (!part.length) continue;
    const b = moleculeOf(OCL, d, part);
    problems.push(...b.problems);
    if (b.problems.length) continue;
    out.push(b.mol.toIsomericSmiles());
  }
  return { smiles: out, problems: [...new Set(problems)] };
}

export function molfileOfDrawing(OCL: OCL, d: Drawing, ids?: Iterable<number>): { molfile: string; problems: string[] } {
  const b = moleculeOf(OCL, d, ids);
  // molfiles count y upwards
  const m = b.mol.getCompactCopy();
  return { molfile: m.toMolfile(), problems: b.problems };
}

/**
 * Tidy the layout of some structures (OpenChemLib's 2D coordinates), keeping each where it was and its stereo the
 * same: wedges are worked out again for the new layout. Placeholders and abbreviations stay single atoms.
 */
export function cleanStructures(OCL: OCL, d: Drawing, ids?: Iterable<number>): Drawing {
  const M = OCL.Molecule;
  const want = ids ? new Set(ids) : null;
  const ed = new Ed(d);
  const adj = adjacency(d);
  for (const s of structures(d)) {
    const part = want ? s.filter((i) => want.has(i)) : s;
    if (part.length !== s.length || part.length < 2) continue;
    const atoms = part.map((id) => d.atoms.find((a) => a.id === id)!);
    const mol = new M(0, 0);
    const idx = new Map<number, number>();
    for (const a of atoms) {
      const z = a.label || a.el === '*' ? 6 : M.getAtomicNoFromLabel(a.el) || 6;
      const i = mol.addAtom(z);
      mol.setAtomX(i, a.x);
      mol.setAtomY(i, a.y);
      if (a.charge) mol.setAtomCharge(i, a.charge);
      idx.set(a.id, i);
    }
    const bondIdx = new Map<number, number>();
    const seen = new Set<number>();
    for (const id of part)
      for (const b of adj.get(id) ?? []) {
        if (seen.has(b.id)) continue;
        seen.add(b.id);
        const k = mol.addBond(idx.get(b.a)!, idx.get(b.b)!);
        mol.setBondOrder(k, b.order);
        if (b.order === 1 && b.style === 'wedge') mol.setBondType(k, M.cBondTypeUp);
        if (b.order === 1 && b.style === 'hash') mol.setBondType(k, M.cBondTypeDown);
        bondIdx.set(b.id, k);
      }
    mol.ensureHelperArrays(M.cHelperParities);
    const hadStereo = mol.getStereoCenterCount() > 0;
    const cx = atoms.reduce((t, a) => t + a.x, 0) / atoms.length;
    const cy = atoms.reduce((t, a) => t + a.y, 0) / atoms.length;
    mol.inventCoordinates();
    if (hadStereo) mol.setStereoBondsFromParity();
    const scale = 1 / (mol.getAverageBondLength(true) || 1);
    let nx = 0;
    let ny = 0;
    for (const a of atoms) {
      nx += mol.getAtomX(idx.get(a.id)!) / atoms.length;
      ny += mol.getAtomY(idx.get(a.id)!) / atoms.length;
    }
    for (const a of atoms) {
      const i = idx.get(a.id)!;
      ed.updateAtom(a.id, { x: cx + (mol.getAtomX(i) - nx) * scale, y: cy + (mol.getAtomY(i) - ny) * scale });
    }
    for (const [bid, k] of bondIdx) {
      const old = d.bonds.find((b) => b.id === bid)!;
      if (old.order !== 1) continue;
      const type = mol.getBondType(k);
      const style: BondStyle = type === M.cBondTypeUp ? 'wedge' : type === M.cBondTypeDown ? 'hash' : old.style === 'wedge' || old.style === 'hash' ? 'plain' : old.style;
      const a = atoms.find((x) => idx.get(x.id) === mol.getBondAtom(0, k))!.id;
      const b = atoms.find((x) => idx.get(x.id) === mol.getBondAtom(1, k))!.id;
      ed.updateBond(bid, { style, a, b } as Partial<DBond>);
    }
  }
  return ed.d;
}

/** Add a drawing made elsewhere (a SMILES, a .mol) into this one, to the right of what is there. */
export function placeBeside(d: Drawing, part: Drawing, at?: { x: number; y: number }) {
  const ed = new Ed(d);
  let dx = 0;
  let dy = 0;
  if (part.atoms.length) {
    const minX = Math.min(...part.atoms.map((a) => a.x));
    const cy = (Math.min(...part.atoms.map((a) => a.y)) + Math.max(...part.atoms.map((a) => a.y))) / 2;
    if (at) {
      const cx = (minX + Math.max(...part.atoms.map((a) => a.x))) / 2;
      dx = at.x - cx;
      dy = at.y - cy;
    } else {
      // right of everything drawn (arrow labels and texts included), level with the last arrow if it ends the row
      const has = d.atoms.length || d.arrows.length || d.texts.length || d.shapes.length;
      const box = has ? renderDrawing(d, approxMeasure).box : null;
      const right = box ? box.x1 / d.style.bondLength + 1.2 : 0;
      const last = [...d.arrows].sort((a, b) => Math.max(b.x1, b.x2) - Math.max(a.x1, a.x2))[0];
      const atomsRight = d.atoms.length ? Math.max(...d.atoms.map((a) => a.x)) : -Infinity;
      const midY = last && Math.max(last.x1, last.x2) > atomsRight ? last.y2 : d.atoms.length ? (Math.min(...d.atoms.map((a) => a.y)) + Math.max(...d.atoms.map((a) => a.y))) / 2 : 0;
      dx = right - minX;
      dy = midY - cy;
    }
  }
  const ids = insertDrawing(ed, part, dx, dy);
  return { drawing: ed.d, ids };
}
