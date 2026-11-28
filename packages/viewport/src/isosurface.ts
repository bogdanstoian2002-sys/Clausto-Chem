import type { Vec3 } from '@clausto/core';

export interface IsoMesh {
  /** xyz per vertex, in Å. */
  positions: Float32Array;
  /** Three vertex indices per triangle, wound so the normal points out of the region above the isovalue. */
  indices: Uint32Array;
}

// the 12 edges of a grid cell, as pairs of corners (corner bit 0 = +i, bit 1 = +j, bit 2 = +k)
const EDGES: [number, number][] = [];
for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) EDGES.push([a, a | bit]);

/**
 * The surface where the grid value equals `iso` (with `sign` −1: where it equals −iso, for an orbital's negative
 * lobe), by surface nets: one vertex per cell the surface crosses, at the mean of the crossings on its edges, and a
 * quad for each grid edge the surface crosses. Smooth, watertight inside the grid, and quick enough for 150³ grids.
 */
export function isosurface(values: Float32Array, n: [number, number, number], iso: number, origin: Vec3, axes: [Vec3, Vec3, Vec3], sign: 1 | -1 = 1): IsoMesh {
  const [n0, n1, n2] = n;
  const at = (i: number, j: number, k: number) => sign * values[(i * n1 + j) * n2 + k];
  const c0 = n0 - 1;
  const c1 = n1 - 1;
  const c2 = n2 - 1;
  const cellIndex = (i: number, j: number, k: number) => (i * c1 + j) * c2 + k;
  const vertexOf = new Int32Array(Math.max(0, c0 * c1 * c2)).fill(-1);
  const pos: number[] = [];
  const corner = new Float64Array(8);
  for (let i = 0; i < c0; i++)
    for (let j = 0; j < c1; j++)
      for (let k = 0; k < c2; k++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = at(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1));
          corner[c] = v;
          if (v > iso) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let x = 0;
        let y = 0;
        let z = 0;
        let m = 0;
        for (const [a, b] of EDGES) {
          const ia = (mask >> a) & 1;
          if (ia === ((mask >> b) & 1)) continue;
          const t = (iso - corner[a]) / (corner[b] - corner[a]);
          x += (a & 1) + t * ((b & 1) - (a & 1));
          y += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
          z += ((a >> 2) & 1) + t * (((b >> 2) & 1) - ((a >> 2) & 1));
          m++;
        }
        const fi = i + x / m;
        const fj = j + y / m;
        const fk = k + z / m;
        vertexOf[cellIndex(i, j, k)] = pos.length / 3;
        pos.push(
          origin[0] + fi * axes[0][0] + fj * axes[1][0] + fk * axes[2][0],
          origin[1] + fi * axes[0][1] + fj * axes[1][1] + fk * axes[2][1],
          origin[2] + fi * axes[0][2] + fj * axes[1][2] + fk * axes[2][2],
        );
      }
  // a quad around each grid edge whose two ends lie on opposite sides; its four cells all have vertices
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, b, c, a, c, d);
    else idx.push(a, c, b, a, d, c);
  };
  for (let i = 0; i < n0; i++)
    for (let j = 0; j < n1; j++)
      for (let k = 0; k < n2; k++) {
        const inside = at(i, j, k) > iso;
        // edge along i: cells (i, j-1..j, k-1..k)
        if (i < c0 && j > 0 && k > 0 && j < n1 - 1 && k < n2 - 1 && inside !== at(i + 1, j, k) > iso)
          quad(vertexOf[cellIndex(i, j, k)], vertexOf[cellIndex(i, j - 1, k)], vertexOf[cellIndex(i, j - 1, k - 1)], vertexOf[cellIndex(i, j, k - 1)], inside);
        // edge along j: cells (i-1..i, j, k-1..k)
        if (j < c1 && i > 0 && k > 0 && i < n0 - 1 && k < n2 - 1 && inside !== at(i, j + 1, k) > iso)
          quad(vertexOf[cellIndex(i, j, k)], vertexOf[cellIndex(i, j, k - 1)], vertexOf[cellIndex(i - 1, j, k - 1)], vertexOf[cellIndex(i - 1, j, k)], inside);
        // edge along k: cells (i-1..i, j-1..j, k)
        if (k < c2 && i > 0 && j > 0 && i < n0 - 1 && j < n1 - 1 && inside !== at(i, j, k + 1) > iso)
          quad(vertexOf[cellIndex(i, j, k)], vertexOf[cellIndex(i - 1, j, k)], vertexOf[cellIndex(i - 1, j - 1, k)], vertexOf[cellIndex(i, j - 1, k)], inside);
      }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Values of a grid (as for isosurface) at points (xyz one after another, same units as origin and axes), by trilinear interpolation. */
export function sampleGrid(values: Float32Array, n: [number, number, number], origin: Vec3, axes: [Vec3, Vec3, Vec3], points: Float32Array): Float32Array {
  // fractional grid coordinates: solve axes^T · f = p − origin
  const [a, b, c] = axes;
  const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);
  const inv = [
    [(b[1] * c[2] - b[2] * c[1]) / det, (b[2] * c[0] - b[0] * c[2]) / det, (b[0] * c[1] - b[1] * c[0]) / det],
    [(a[2] * c[1] - a[1] * c[2]) / det, (a[0] * c[2] - a[2] * c[0]) / det, (a[1] * c[0] - a[0] * c[1]) / det],
    [(a[1] * b[2] - a[2] * b[1]) / det, (a[2] * b[0] - a[0] * b[2]) / det, (a[0] * b[1] - a[1] * b[0]) / det],
  ];
  const [n0, n1, n2] = n;
  const at = (i: number, j: number, k: number) => values[(i * n1 + j) * n2 + k];
  const out = new Float32Array(points.length / 3);
  for (let q = 0; q < out.length; q++) {
    const x = points[3 * q] - origin[0];
    const y = points[3 * q + 1] - origin[1];
    const z = points[3 * q + 2] - origin[2];
    const f = inv.map((r) => r[0] * x + r[1] * y + r[2] * z);
    const i = Math.min(n0 - 2, Math.max(0, Math.floor(f[0])));
    const j = Math.min(n1 - 2, Math.max(0, Math.floor(f[1])));
    const k = Math.min(n2 - 2, Math.max(0, Math.floor(f[2])));
    const u = Math.min(1, Math.max(0, f[0] - i));
    const v = Math.min(1, Math.max(0, f[1] - j));
    const w = Math.min(1, Math.max(0, f[2] - k));
    const c00 = at(i, j, k) * (1 - w) + at(i, j, k + 1) * w;
    const c01 = at(i, j + 1, k) * (1 - w) + at(i, j + 1, k + 1) * w;
    const c10 = at(i + 1, j, k) * (1 - w) + at(i + 1, j, k + 1) * w;
    const c11 = at(i + 1, j + 1, k) * (1 - w) + at(i + 1, j + 1, k + 1) * w;
    out[q] = (c00 * (1 - v) + c01 * v) * (1 - u) + (c10 * (1 - v) + c11 * v) * u;
  }
  return out;
}
