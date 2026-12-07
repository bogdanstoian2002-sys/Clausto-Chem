import { element, isDummySymbol, type Molecule, type Vec3, perpendicular, normalize, sub, cross, neighbors } from '@clausto/core';
import type { RenderStyle } from './store';
import { useDisplay } from './display';

/** Single-bond tube radius (Å) per style; multiple bonds scale from it. */
export const BOND_SCALE: Record<RenderStyle, number> = { ballstick: 1, spacefill: 1, tube: 1.4, wireframe: 0.3 };

export function atomRadius(symbol: string, style: RenderStyle): number {
  return baseAtomRadius(symbol, style) * (style === 'tube' || style === 'wireframe' ? useDisplay.getState().bondScale : useDisplay.getState().atomScale);
}

function baseAtomRadius(symbol: string, style: RenderStyle): number {
  if (style === 'tube') return 0.11 * BOND_SCALE.tube;
  if (style === 'wireframe') return isDummySymbol(symbol) ? 0.08 : 0.045;
  if (isDummySymbol(symbol)) return style === 'spacefill' ? 0.35 : 0.18;
  const vdw = element(symbol)?.vdwRadius ?? 1.7;
  return style === 'spacefill' ? vdw : vdw * 0.24;
}

export const showsBonds = (style: RenderStyle) => style !== 'spacefill';

export function atomColor(symbol: string): string {
  return useDisplay.getState().colors[symbol] ?? defaultAtomColor(symbol);
}

export function defaultAtomColor(symbol: string): string {
  return element(symbol)?.color ?? '#ff1493';
}

export interface Segment {
  from: Vec3;
  to: Vec3;
  radius: number;
  color: string;
  /** Atoms each end follows when animated: an atom end follows that atom, a midpoint follows both. */
  ends: [number[], number[]];
  /** Index of the bond in mol.bonds. */
  bond: number;
}

/** Split each bond into two half-cylinders coloured by atom, with parallel tubes for double/triple bonds. */
export function bondSegments(mol: Molecule, style: RenderStyle = 'ballstick', tint?: (string | null)[], looks?: (RenderStyle | null)[]): Segment[] {
  const bondScale = useDisplay.getState().bondScale;
  const out: Segment[] = [];
  // neighbours of each atom, once (a scan of all bonds per bond is slow for proteins)
  const adj: number[][] = mol.atoms.map(() => []);
  for (const b of mol.bonds) {
    adj[b.a]?.push(b.b);
    adj[b.b]?.push(b.a);
  }
  void neighbors;
  mol.bonds.forEach((b, bond) => {
    const A = mol.atoms[b.a];
    const B = mol.atoms[b.b];
    if (!A || !B) return;
    // each half takes its atom's look: none inside the cartoon, none for space filling
    const la = looks ? looks[b.a] : style;
    const lb = looks ? looks[b.b] : style;
    if (!la || !lb) return;
    const halfA = showsBonds(la);
    const halfB = showsBonds(lb);
    if (!halfA && !halfB) return;
    const dir = sub(B.position, A.position);
    const count = b.order === 3 ? 3 : b.order === 1 || b.order === 'dative' ? 1 : 2;
    // offset direction: in the plane of a neighbouring atom when there is one, so double bonds lie in the ring plane
    let off = perpendicular(dir);
    const nb = adj[b.a].find((j) => j !== b.b) ?? adj[b.b].find((j) => j !== b.a);
    if (nb !== undefined) {
      const n = cross(dir, sub(mol.atoms[nb].position, A.position));
      if (Math.hypot(...n) > 1e-6) off = normalize(cross(n, dir));
    }
    const radius = b.order === 'dative' ? 0.045 : count === 1 ? 0.11 : 0.065;
    const spread = count === 3 ? 0.17 : 0.11;
    const offsets = count === 1 ? [0] : count === 2 ? [-spread, spread] : [-spread, 0, spread];
    offsets.forEach((o, k) => {
      const shift: Vec3 = [off[0] * o, off[1] * o, off[2] * o];
      const p: Vec3 = [A.position[0] + shift[0], A.position[1] + shift[1], A.position[2] + shift[2]];
      const q: Vec3 = [B.position[0] + shift[0], B.position[1] + shift[1], B.position[2] + shift[2]];
      const mid: Vec3 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
      // aromatic: second tube thinner
      const r = (b.order === 1.5 && k === 1 ? radius * 0.6 : radius) * bondScale * (b.fade ?? 1);
      if (halfA) out.push({ from: p, to: mid, radius: r * BOND_SCALE[la], color: tint?.[b.a] ?? atomColor(A.element), ends: [[b.a], [b.a, b.b]], bond });
      if (halfB) out.push({ from: mid, to: q, radius: r * BOND_SCALE[lb], color: tint?.[b.b] ?? atomColor(B.element), ends: [[b.a, b.b], [b.b]], bond });
    });
  });
  return out;
}

