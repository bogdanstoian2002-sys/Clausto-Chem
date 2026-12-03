/**
 * Non-covalent interactions from the electron density (Johnson, Keinan, Mori-Sánchez, Contreras-García, Cohen and
 * Yang, J. Am. Chem. Soc. 2010, 132, 6498 — the NCI / reduced density gradient analysis).
 *
 * A hydrogen bond, a π stack and a steric clash leave no bond and no number in the output, but they all leave the
 * same mark on the density: a patch of space where the density is low *and* flat. The reduced density gradient
 *
 *     s = |∇ρ| / (2 (3π²)^⅓ ρ^⁴ᐟ³)
 *
 * is small there, and small nowhere else except inside the covalent bonds, which are thrown out by their density.
 * Drawing the surface s = 0.5 therefore draws the weak interactions and nothing else. What kind each one is comes
 * from the density's curvature across the interaction: the middle eigenvalue λ₂ of its Hessian is negative where
 * atoms are drawn together and positive where they are pushed apart, so sign(λ₂)·ρ sorts hydrogen bonds (blue)
 * from van der Waals contact (green) from a clash inside a ring or a cage (red).
 *
 * The derivatives are taken by finite differences on the grid the density was computed on, rather than
 * analytically from the basis set: the grids here are ~0.1 Å and the surface is a picture, not a number.
 */
import type { Grid } from './orbitals';

/** Above this density (a.u.) the point is inside a covalent bond, not between molecules, so no surface is drawn. */
export const NCI_DENSITY_MAX = 0.05;

/** Below this density (a.u.) there is nothing to see, and the curvature is noise. */
const NCI_DENSITY_MIN = 1e-5;

/** The s given where no surface should be drawn: far above any isovalue anyone draws. */
export const NO_SURFACE = 10;

/** 2 (3π²)^⅓, the constant that makes s dimensionless. */
export const S_PREFACTOR = 2 * Math.cbrt(3 * Math.PI * Math.PI);

/** The usual isovalue for the s surface. */
export const NCI_ISO = 0.5;

/** The usual colour range for sign(λ₂)ρ, in atomic units. */
export const NCI_RANGE = 0.05;

export interface NciFields {
  /** The reduced density gradient at every grid point, {@link NO_SURFACE} where nothing is to be drawn. */
  s: Float32Array;
  /** sign(λ₂)·ρ in a.u.: negative where the interaction binds, positive where it pushes apart. */
  signed: Float32Array;
}

/**
 * The three eigenvalues of a symmetric 3×3 matrix, smallest first, by the closed form (no iteration): cheap enough
 * to run at every point of a million-point grid, which an iterative solver is not.
 */
export function eigenvaluesSym3(xx: number, yy: number, zz: number, xy: number, xz: number, yz: number): [number, number, number] {
  const p1 = xy * xy + xz * xz + yz * yz;
  if (p1 === 0) return [xx, yy, zz].sort((a, b) => a - b) as [number, number, number];
  const q = (xx + yy + zz) / 3;
  const p2 = (xx - q) ** 2 + (yy - q) ** 2 + (zz - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  const b11 = (xx - q) / p;
  const b22 = (yy - q) / p;
  const b33 = (zz - q) / p;
  const b12 = xy / p;
  const b13 = xz / p;
  const b23 = yz / p;
  const det = b11 * (b22 * b33 - b23 * b23) - b12 * (b12 * b33 - b23 * b13) + b13 * (b12 * b23 - b22 * b13);
  const r = Math.min(1, Math.max(-1, det / 2));
  const phi = Math.acos(r) / 3;
  const high = q + 2 * p * Math.cos(phi);
  const low = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  // the third from the trace, which is exact and saves a cosine
  return [low, 3 * q - high - low, high];
}

/**
 * The two fields an NCI picture is made of, from a density already computed on `grid`.
 *
 * `s` is set to {@link NO_SURFACE} where no surface belongs: the one-point border, where the density is too low to
 * mean anything, and above `densityMax`, which is what keeps the covalent bonds out — every bond has a point at
 * its middle where ∇ρ vanishes and s would otherwise draw a disc through it. `signed` is computed wherever there
 * is any density at all, including inside the bonds, so that the colours do not break at the cutoff.
 */
export function nciFields(density: ArrayLike<number>, grid: Grid, opts: { densityMax?: number } = {}): NciFields {
  const densityMax = opts.densityMax ?? NCI_DENSITY_MAX;
  const [n0, n1, n2] = grid.n;
  const s = new Float32Array(n0 * n1 * n2).fill(NO_SURFACE);
  const signed = new Float32Array(n0 * n1 * n2);
  const h = Math.hypot(...grid.axes[0]);
  if (!(h > 0) || n0 < 3 || n1 < 3 || n2 < 3) return { s, signed };
  const h2 = h * h;
  const at = (i: number, j: number, k: number) => density[(i * n1 + j) * n2 + k];
  for (let i = 1; i < n0 - 1; i++)
    for (let j = 1; j < n1 - 1; j++)
      for (let k = 1; k < n2 - 1; k++) {
        const rho = at(i, j, k);
        if (!(rho > NCI_DENSITY_MIN)) continue;
        const idx = (i * n1 + j) * n2 + k;
        const xp = at(i + 1, j, k);
        const xm = at(i - 1, j, k);
        const yp = at(i, j + 1, k);
        const ym = at(i, j - 1, k);
        const zp = at(i, j, k + 1);
        const zm = at(i, j, k - 1);
        const gx = (xp - xm) / (2 * h);
        const gy = (yp - ym) / (2 * h);
        const gz = (zp - zm) / (2 * h);
        if (rho <= densityMax) s[idx] = Math.hypot(gx, gy, gz) / (S_PREFACTOR * Math.cbrt(rho) ** 4);
        const xx = (xp - 2 * rho + xm) / h2;
        const yy = (yp - 2 * rho + ym) / h2;
        const zz = (zp - 2 * rho + zm) / h2;
        const xy = (at(i + 1, j + 1, k) - at(i + 1, j - 1, k) - at(i - 1, j + 1, k) + at(i - 1, j - 1, k)) / (4 * h2);
        const xz = (at(i + 1, j, k + 1) - at(i + 1, j, k - 1) - at(i - 1, j, k + 1) + at(i - 1, j, k - 1)) / (4 * h2);
        const yz = (at(i, j + 1, k + 1) - at(i, j + 1, k - 1) - at(i, j - 1, k + 1) + at(i, j - 1, k - 1)) / (4 * h2);
        const lambda2 = eigenvaluesSym3(xx, yy, zz, xy, xz, yz)[1];
        signed[idx] = lambda2 < 0 ? -rho : rho;
      }
  return { s, signed };
}

/** Where the surface is, roughly: how many points lie under an isovalue, for a panel to say there is nothing. */
export function surfacePoints(s: Float32Array, iso = NCI_ISO): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s[i] < iso) n++;
  return n;
}
