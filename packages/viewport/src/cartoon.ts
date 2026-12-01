import * as THREE from 'three';
import { type Molecule, type ResidueGroup, type Vec3, backboneSegments, residueGroups } from '@clausto/core';
import { cartoonOn } from './bio';
import type { CartoonColor } from './display';

/**
 * The cartoon of proteins and nucleic acids: a smooth tube through the CA atoms (P for DNA/RNA) that widens into a
 * flat spiral ribbon along helices and a flat arrow along strands, pointing to the C-terminus. Only residues drawn as
 * cartoon get one; it reaches into the next residue's CA so it meets the atoms of a residue drawn as balls and sticks.
 */

interface Trace {
  groups: ResidueGroup[];
  p: Vec3[];
  /** Width direction at each residue: the C=O of a protein residue (in a sheet's plane, along a helix). */
  d: Vec3[];
  ss: ('H' | 'E' | '')[];
  nucleic: boolean;
}

const SS_COLORS = { H: '#e0457b', E: '#f3c13a', '': '#c4c9d4', nucleic: '#4f9dde' };
const CHAIN_COLORS = ['#5b8def', '#f2994a', '#27ae60', '#eb5757', '#9b51e0', '#2d9cdb', '#e2b93b', '#6fcf97', '#bb6bd9', '#56ccf2'];

const v = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
};

function anyPerp(t: Vec3): Vec3 {
  return v.norm(Math.abs(t[0]) < 0.9 ? v.cross(t, [1, 0, 0]) : v.cross(t, [0, 1, 0]));
}

function traces(mol: Molecule): Trace[] {
  const out: Trace[] = [];
  for (const seg of backboneSegments(mol)) {
    if (seg.length < 2) continue;
    const p = seg.map((b) => b.CA!);
    const d = seg.map((b, i) => {
      if (b.C && b.O) return v.norm(v.sub(b.O, b.C));
      const next = p[Math.min(i + 1, p.length - 1)];
      const prev = p[Math.max(i - 1, 0)];
      return anyPerp(v.norm(v.sub(next, prev)));
    });
    const ss = seg.map((b) => (b.group.res.ss ?? '') as 'H' | 'E' | '');
    out.push({ groups: seg.map((b) => b.group), p, d, ss, nucleic: false });
  }
  // nucleic acids: through P (or C4'), a new trace where a nucleotide is missing
  let cur: Trace | null = null;
  for (const g of residueGroups(mol)) {
    if (g.kind !== 'nucleic') continue;
    let at: Vec3 | undefined;
    let c1: Vec3 | undefined;
    for (const i of g.atoms) {
      const a = mol.atoms[i];
      if (a.name === 'P') at = a.position;
      else if (a.name === "C4'" && !at) at = a.position;
      else if (a.name === "C1'") c1 = a.position;
    }
    if (!at) continue;
    const last: Trace | null = cur;
    if (!last || last.groups[last.groups.length - 1].res.chain !== g.res.chain || Math.hypot(...v.sub(at, last.p[last.p.length - 1])) > 8.5) {
      if (last && last.p.length >= 2) out.push(last);
      cur = { groups: [], p: [], d: [], ss: [], nucleic: true };
    }
    const t = cur!;
    t.groups.push(g);
    t.p.push(at);
    t.d.push(c1 ? v.norm(v.sub(c1, at)) : [0, 1, 0]);
    t.ss.push('');
  }
  if (cur && (cur as Trace).p.length >= 2) out.push(cur as Trace);
  return out;
}

function catmull(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const t2 = t * t;
  const t3 = t2 * t;
  return [0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)) as Vec3;
}

const DETAIL = { draft: [4, 8], standard: [8, 14], high: [10, 18], ultra: [12, 24] } as const;

/** Half-width and half-thickness of the cross-section at a residue. */
function section(ss: 'H' | 'E' | '', nucleic: boolean): [number, number] {
  if (nucleic) return [0.5, 0.5];
  if (ss === 'H') return [1.25, 0.22];
  if (ss === 'E') return [1.1, 0.22];
  return [0.28, 0.28];
}

export interface CartoonBuild {
  geometry: THREE.BufferGeometry;
  /** Residue (index into residueGroups) of each vertex, for picking. */
  residueOfVertex: Int32Array;
}

/**
 * `grow` widens and thickens the ribbon by that many Å (a highlight drawn around the cartoon); `tight` ends each run
 * half a residue past its first and last residue instead of reaching one whole residue further, so a highlight
 * covers exactly the residues asked for.
 */
export function buildCartoon(mol: Molecule, color: CartoonColor, quality: keyof typeof DETAIL, allowed?: (g: ResidueGroup) => boolean, opts: { grow?: number; tight?: boolean } = {}): CartoonBuild | null {
  const [S, K] = DETAIL[quality];
  const grow = opts.grow ?? 0;
  const groups = residueGroups(mol);
  const groupIndex = new Map(groups.map((g, k) => [g.key, k]));
  const pos: number[] = [];
  const col: number[] = [];
  const res: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const chainOrder = [...new Set(groups.filter((g) => g.kind === 'protein' || g.kind === 'nucleic').map((g) => g.res.chain))];

  for (const tr of traces(mol)) {
    const n = tr.p.length;
    const on = tr.groups.map((g) => cartoonOn(mol, g.atoms) && (!allowed || allowed(g)));
    if (!on.some(Boolean)) continue;
    // smooth the zigzag of strands
    const p = tr.p.map((q, i) => (tr.ss[i] === 'E' && i > 0 && i < n - 1 && tr.ss[i - 1] === 'E' && tr.ss[i + 1] === 'E' ? v.mul(v.add(v.add(tr.p[i - 1], v.mul(q, 2)), tr.p[i + 1]), 0.25) : q));
    // width directions without flips
    const d = tr.d.map((x) => [...x] as Vec3);
    for (let i = 1; i < n; i++) if (v.dot(d[i], d[i - 1]) < 0) d[i] = v.mul(d[i], -1);
    const P = (i: number): Vec3 => (i < 0 ? v.sub(v.mul(p[0], 2), p[1]) : i >= n ? v.sub(v.mul(p[n - 1], 2), p[n - 2]) : p[i]);
    const colorOf = (i: number) => {
      if (color === 'chain') return CHAIN_COLORS[Math.max(0, chainOrder.indexOf(tr.groups[i].res.chain)) % CHAIN_COLORS.length];
      if (color === 'rainbow') return c.setHSL((0.66 * (1 - i / Math.max(1, n - 1))) % 1, 0.75, 0.55).getStyle();
      return tr.nucleic ? SS_COLORS.nucleic : SS_COLORS[tr.ss[i]];
    };
    // runs of residues shown as cartoon, reaching one residue further on each side
    for (let a = 0; a < n; ) {
      if (!on[a]) {
        a++;
        continue;
      }
      let b = a;
      while (b + 1 < n && on[b + 1]) b++;
      const first = a;
      const lo = Math.max(0, a - 1);
      const hi = Math.min(n - 1, b + 1);
      a = b + 1;
      if (hi <= lo) continue;
      const rings: { at: Vec3; t: Vec3; w: number; h: number; e: number; color: string; res: number }[] = [];
      const ringAt = (u: number, override?: { w: number; h: number }) => {
        const i = Math.min(n - 2, Math.floor(u));
        const t = u - i;
        const at = catmull(P(i - 1), P(i), P(i + 1), P(i + 2), t);
        const ahead = catmull(P(i - 1), P(i), P(i + 1), P(i + 2), Math.min(1, t + 0.02));
        const behind = catmull(P(i - 1), P(i), P(i + 1), P(i + 2), Math.max(0, t - 0.02));
        const tan = v.norm(v.sub(ahead, behind));
        const s = t * t * (3 - 2 * t);
        const [w0, h0] = section(tr.ss[i], tr.nucleic);
        const [w1, h1] = section(tr.ss[i + 1], tr.nucleic);
        let w = w0 + (w1 - w0) * s;
        let h = h0 + (h1 - h0) * s;
        // arrow at the end of a strand
        if (tr.ss[i] === 'E' && tr.ss[i + 1] !== 'E') {
          w = 1.85 * (1 - t) + 0.28 * t;
          h = 0.22 + (h1 - 0.22) * t;
        }
        if (override) [w, h] = [override.w, override.h];
        w += grow;
        h += grow;
        const r = Math.round(u);
        rings.push({ at, t: tan, w, h, e: w / h > 1.6 ? 0.45 : 1, color: colorOf(Math.min(n - 1, r)), res: groupIndex.get(tr.groups[Math.min(n - 1, r)].key) ?? -1 });
        // the width direction, interpolated and kept square to the tube
        const dd = v.add(v.mul(d[i], 1 - s), v.mul(d[i + 1], s));
        (rings[rings.length - 1] as { dir?: Vec3 }).dir = dd;
      };
      if (opts.tight) {
        const u0 = Math.max(0, first - 0.5);
        const u1 = Math.min(n - 1 - 1e-4, b + 0.5);
        if (u1 <= u0) continue;
        for (let k = 0; u0 + k / S < u1 - 1e-6; k++) {
          const u = u0 + k / S;
          const i = Math.round(u);
          if (k > 0 && Math.abs(u - i) < 1e-6 && tr.ss[i] === 'E' && tr.ss[i + 1] !== 'E') ringAt(i, { w: section('E', false)[0], h: 0.22 });
          ringAt(u);
        }
        ringAt(u1);
      } else {
        for (let i = lo; i < hi; i++) {
          // the step at the base of an arrowhead
          if (tr.ss[i] === 'E' && tr.ss[i + 1] !== 'E' && i > lo) ringAt(i, { w: section('E', false)[0], h: 0.22 });
          for (let k = 0; k < S; k++) ringAt(i + k / S);
        }
        ringAt(hi - 1e-4);
      }
      // vertices
      const base = pos.length / 3;
      for (const r of rings) {
        const dir = (r as { dir?: Vec3 }).dir!;
        let N = v.sub(dir, v.mul(r.t, v.dot(dir, r.t)));
        N = Math.hypot(...N) < 1e-6 ? anyPerp(r.t) : v.norm(N);
        const B = v.cross(r.t, N);
        c.set(r.color);
        for (let k = 0; k < K; k++) {
          const ang = (k / K) * Math.PI * 2;
          const cs = Math.cos(ang);
          const sn = Math.sin(ang);
          const x = r.w * Math.sign(cs) * Math.abs(cs) ** r.e;
          const y = r.h * Math.sign(sn) * Math.abs(sn) ** r.e;
          const q = v.add(r.at, v.add(v.mul(N, x), v.mul(B, y)));
          pos.push(q[0], q[1], q[2]);
          col.push(c.r, c.g, c.b);
          res.push(r.res);
        }
      }
      for (let r = 0; r + 1 < rings.length; r++)
        for (let k = 0; k < K; k++) {
          const a0 = base + r * K + k;
          const a1 = base + r * K + ((k + 1) % K);
          const b0 = a0 + K;
          const b1 = a1 + K;
          idx.push(a0, b0, a1, a1, b0, b1);
        }
      // caps
      for (const [r, flip] of [[0, true], [rings.length - 1, false]] as [number, boolean][]) {
        const ring = rings[r];
        const center = pos.length / 3;
        c.set(ring.color);
        pos.push(...ring.at);
        col.push(c.r, c.g, c.b);
        res.push(ring.res);
        for (let k = 0; k < K; k++) {
          const a0 = base + r * K + k;
          const a1 = base + r * K + ((k + 1) % K);
          if (flip) idx.push(center, a0, a1);
          else idx.push(center, a1, a0);
        }
      }
    }
  }
  if (!idx.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return { geometry, residueOfVertex: Int32Array.from(res) };
}
