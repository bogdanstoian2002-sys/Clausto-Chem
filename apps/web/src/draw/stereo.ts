import { type DText, type Drawing, type Pt, adjacency, angleOf, other, structures } from './model';
import { type OCL, moleculeOf } from './ocl';

/**
 * (R)/(S) and (E)/(Z) labels, as journals print them: italic letters in brackets beside the stereocentre or the
 * double bond. OpenChemLib works out the CIP descriptors from the wedges and hashes (a centre with no wedge has no
 * configuration, so gets no label). Pseudo-asymmetric centres get the lower-case (r)/(s). Structures with
 * placeholders (R, D, X) are left alone, because what the placeholder stands for decides the priorities.
 *
 * The labels are ordinary small texts tied to their atom, so they export to SVG, PNG and CDXML with the rest and
 * move with the structure; while the style asks for them, every change of the drawing writes them again.
 */

export type Descriptor = 'R' | 'S' | 'r' | 's' | 'E' | 'Z';

export interface StereoMark {
  atom: number;
  bond?: number;
  label: Descriptor;
}

export function stereoDescriptors(OCL: OCL, d: Drawing): StereoMark[] {
  const M = OCL.Molecule;
  const out: StereoMark[] = [];
  for (const ids of structures(d)) {
    if (ids.length < 3) continue;
    const { mol, index, problems } = moleculeOf(OCL, d, ids);
    if (problems.length) continue;
    mol.ensureHelperArrays(M.cHelperCIP);
    for (const id of ids) {
      const i = index.get(id);
      if (i === undefined || i < 0) continue;
      const p = mol.getAtomCIPParity(i);
      if (p !== M.cAtomCIPParityRorM && p !== M.cAtomCIPParitySorP) continue;
      const pseudo = mol.isAtomParityPseudo(i);
      const L = p === M.cAtomCIPParityRorM ? 'R' : 'S';
      out.push({ atom: id, label: (pseudo ? L.toLowerCase() : L) as Descriptor });
    }
    const set = new Set(ids);
    for (const b of d.bonds) {
      if (b.order !== 2 || !set.has(b.a)) continue;
      const ia = index.get(b.a);
      const ib = index.get(b.b);
      if (ia === undefined || ib === undefined) continue;
      let k = -1;
      for (let j = 0; j < mol.getAllBonds(); j++) {
        const x = mol.getBondAtom(0, j);
        const y = mol.getBondAtom(1, j);
        if ((x === ia && y === ib) || (x === ib && y === ia)) k = j;
      }
      if (k < 0) continue;
      const p = mol.getBondCIPParity(k);
      if (p === M.cBondCIPParityEorP) out.push({ atom: b.a, bond: b.id, label: 'E' });
      else if (p === M.cBondCIPParityZorM) out.push({ atom: b.a, bond: b.id, label: 'Z' });
    }
  }
  return out;
}

/** Where a label goes: the widest gap between an atom's bonds, or beside a double bond on its open side. */
export function labelSpot(d: Drawing, m: StereoMark, adj = adjacency(d)): Pt {
  const byId = new Map(d.atoms.map((a) => [a.id, a]));
  if (m.bond !== undefined) {
    const b = d.bonds.find((x) => x.id === m.bond)!;
    const A = byId.get(b.a)!;
    const B = byId.get(b.b)!;
    const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
    const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
    let n = { x: -(B.y - A.y) / len, y: (B.x - A.x) / len };
    // the side where the substituents are not
    let s = 0;
    for (const end of [A, B])
      for (const nb of adj.get(end.id) ?? []) {
        if (nb.id === b.id) continue;
        const o = byId.get(other(nb, end.id))!;
        s += (o.x - mid.x) * n.x + (o.y - mid.y) * n.y;
      }
    if (s > 0) n = { x: -n.x, y: -n.y };
    return { x: mid.x + n.x * 0.42, y: mid.y + n.y * 0.42 };
  }
  const a = byId.get(m.atom)!;
  const dirs = (adj.get(a.id) ?? []).map((b) => angleOf(a, byId.get(other(b, a.id))!)).sort((p, q) => p - q);
  let ang = -Math.PI / 2;
  if (dirs.length === 1) ang = dirs[0] + Math.PI;
  else if (dirs.length > 1) {
    let best = -1;
    for (let i = 0; i < dirs.length; i++) {
      const from = dirs[i];
      const to = i + 1 < dirs.length ? dirs[i + 1] : dirs[0] + 2 * Math.PI;
      const mid = (from + to) / 2;
      // equal gaps (three bonds at 120°) are common: then the one nearest straight up, so moving keeps the place
      const upness = Math.cos(mid + Math.PI / 2);
      if (to - from > best + 0.05 || (Math.abs(to - from - best) <= 0.05 && upness > Math.cos(ang + Math.PI / 2) + 1e-6)) {
        best = Math.max(best, to - from);
        ang = mid;
      }
    }
  }
  const r = a.el !== 'C' || a.label ? 0.72 : 0.5;
  return { x: a.x + Math.cos(ang) * r, y: a.y + Math.sin(ang) * r };
}

/** The drawing with its stereo labels written afresh (or all taken away when the style does not ask for them). */
export function withStereoLabels(OCL: OCL, d: Drawing): Drawing {
  const keep = d.texts.filter((t) => !t.stereo);
  if (!d.style.stereoLabels) return keep.length === d.texts.length ? d : { ...d, texts: keep };
  const marks = stereoDescriptors(OCL, d);
  const adj = adjacency(d);
  const size = Math.round(d.style.fontSize * 0.8 * 10) / 10;
  const old = d.texts.filter((t) => t.stereo);
  let next = d.nextId;
  const made: DText[] = marks.map((m) => {
    const p = labelSpot(d, m, adj);
    const prev = old.find((t) => t.stereo!.of === m.atom && t.stereo!.bond === m.bond);
    const y = p.y + (size * 0.36) / d.style.bondLength;
    return {
      id: prev?.id ?? next++,
      x: Math.round(p.x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000,
      text: `(*${m.label}*)`,
      size,
      align: 'center',
      stereo: { of: m.atom, ...(m.bond !== undefined && { bond: m.bond }) },
    };
  });
  const same = made.length === old.length && made.every((t, i) => JSON.stringify(t) === JSON.stringify(old[i]));
  if (same) return d;
  return { ...d, texts: [...keep, ...made], nextId: next };
}
