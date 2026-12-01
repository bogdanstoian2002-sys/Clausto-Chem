/**
 * A promolecular electron density: the density of the molecule approximated by the densities of its free atoms,
 * laid on top of one another without letting them relax into bonds.
 *
 * It is what makes {@link nciFields} useful on a structure nobody has run a calculation on. A weak interaction is
 * weak precisely because it hardly changes the density, so the patch of low, flat density between two molecules is
 * nearly the same whether the density came from a wavefunction or from atoms dropped in place; this is the
 * approximation NCIplot uses for proteins and crystals, where a wavefunction is out of the question. It is not a
 * density to take numbers from — it has no bonds in it, no charge transfer and no polarization — and anything
 * inside a covalent bond is wrong, which does not matter because the covalent region is cut out anyway.
 *
 * Each atom's density is built from Slater-type shells: the occupations come from the aufbau order and the
 * exponents from Slater's rules (J. C. Slater, Phys. Rev. 1930, 36, 57), so there is no table of fitted
 * coefficients to carry and no licence to worry about. Each shell is normalized exactly, which is the check worth
 * making: an atom's density integrates to its own number of electrons.
 */
import { element, isDummySymbol } from './elements';
import type { Grid } from './orbitals';
import type { Vec3 } from './vec';

/** Subshells in the order they fill (Madelung), as [n, l]. Enough for every element Clausto knows. */
const AUFBAU: [number, number][] = [
  [1, 0], [2, 0], [2, 1], [3, 0], [3, 1], [4, 0], [3, 2], [4, 1], [5, 0], [4, 2], [5, 1], [6, 0],
  [4, 3], [5, 2], [6, 1], [7, 0], [5, 3], [6, 2], [7, 1],
];

/** Slater's effective principal quantum numbers. */
const N_STAR = [1, 2, 3, 3.7, 4.0, 4.2, 4.3];

export interface Subshell {
  n: number;
  l: number;
  electrons: number;
}

/** The ground-state configuration by the aufbau order, which is right for all but a handful of transition metals. */
export function configuration(z: number): Subshell[] {
  const out: Subshell[] = [];
  let left = z;
  for (const [n, l] of AUFBAU) {
    if (left <= 0) break;
    const electrons = Math.min(left, 2 * (2 * l + 1));
    out.push({ n, l, electrons });
    left -= electrons;
  }
  return out;
}

/** Slater's groups in his order: (1s)(2s2p)(3s3p)(3d)(4s4p)(4d)(4f)(5s5p)… — d and f sit after their own n's s and p. */
const groupKey = (n: number, l: number) => n + (l === 2 ? 0.5 : l >= 3 ? 0.75 : 0);

/**
 * The Slater exponent ζ of one subshell: (Z − S) / n*, with S from the screening rules. For carbon's 2s/2p this
 * gives 1.625 and for its 1s 5.7, which are the numbers in the textbooks.
 */
export function slaterExponent(z: number, shells: Subshell[], index: number): number {
  const me = shells[index];
  const key = groupKey(me.n, me.l);
  let s = 0;
  shells.forEach((other, k) => {
    const n = k === index ? other.electrons - 1 : other.electrons;
    if (n <= 0) return;
    const otherKey = groupKey(other.n, other.l);
    if (otherKey === key) s += n * (me.n === 1 ? 0.3 : 0.35);
    else if (me.l <= 1) s += n * (other.n === me.n - 1 ? 0.85 : other.n < me.n - 1 ? 1 : 0);
    else s += n * (otherKey < key ? 1 : 0);
  });
  return Math.max(0.3, (z - s) / (N_STAR[me.n - 1] ?? 4.3));
}

/** One term of an atom's density: electrons × |R_n|² / 4π = c · r^(2n−2) · e^(−2ζr), in atomic units. */
export interface DensityTerm {
  c: number;
  /** 2n − 2 */
  power: number;
  /** 2ζ */
  decay: number;
}

const factorial = (n: number) => {
  let f = 1;
  for (let k = 2; k <= n; k++) f *= k;
  return f;
};

/** The terms of a free atom's spherical density, in atomic units (bohr). */
export function atomDensityTerms(z: number): DensityTerm[] {
  const shells = configuration(z);
  return shells.map((sh, i) => {
    const zeta = slaterExponent(z, shells, i);
    // |R|² = (2ζ)^(2n+1) / (2n)! · r^(2n−2) · e^(−2ζr), which integrates to 1 over r² dr
    const c = (sh.electrons * (2 * zeta) ** (2 * sh.n + 1)) / (factorial(2 * sh.n) * 4 * Math.PI);
    return { c, power: 2 * sh.n - 2, decay: 2 * zeta };
  });
}

/** A free atom's density at distance r (bohr) from its nucleus, in electrons per bohr³. */
export function atomDensity(terms: DensityTerm[], r: number): number {
  let out = 0;
  for (const t of terms) out += t.c * r ** t.power * Math.exp(-t.decay * r);
  return out;
}

/** Where an atom's density has fallen below `tiny`: past this it is left out, which is what makes a protein fast. */
export function densityReach(terms: DensityTerm[], tiny = 1e-7): number {
  let r = 1;
  while (r < 40 && atomDensity(terms, r) > tiny) r += 0.25;
  return r;
}

const termsByZ = new Map<number, DensityTerm[]>();
const reachByZ = new Map<number, number>();

export interface PromolecularAtom {
  element: string;
  /** Bohr. */
  position: Vec3;
}

/**
 * The promolecular density on a grid, plane by plane like the other grid jobs, so a worker can report progress and
 * a new request can stop it. Atoms with no element (dummies, Bq) contribute nothing.
 */
export function promolecularJob(atoms: PromolecularAtom[], grid: Grid): { values: Float32Array; fill: (i: number) => void } {
  const kept = atoms
    .filter((a) => !isDummySymbol(a.element) && (element(a.element)?.z ?? 0) > 0)
    .map((a) => {
      const z = element(a.element)!.z;
      if (!termsByZ.has(z)) {
        termsByZ.set(z, atomDensityTerms(z));
        reachByZ.set(z, densityReach(termsByZ.get(z)!));
      }
      const reach = reachByZ.get(z)!;
      return { terms: termsByZ.get(z)!, reach2: reach * reach, p: a.position };
    });
  const [n0, n1, n2] = grid.n;
  const values = new Float32Array(n0 * n1 * n2);
  const [ax, ay, az] = [grid.axes[0], grid.axes[1], grid.axes[2]];
  // a protein is thousands of atoms and a grid is a million points, so the atoms are sieved twice before the
  // inner loop: once for the plane and once for the row. Each atom reaches only a few bohr, so what is left is
  // the handful that can touch the points actually being filled.
  const plane: typeof kept = [];
  const row: typeof kept = [];
  return {
    values,
    fill(i) {
      const x0 = grid.origin[0] + i * ax[0];
      const y0 = grid.origin[1] + i * ax[1];
      const z0 = grid.origin[2] + i * ax[2];
      plane.length = 0;
      for (const a of kept) {
        const d = (x0 - a.p[0]) * ax[0] + (y0 - a.p[1]) * ax[1] + (z0 - a.p[2]) * ax[2];
        // distance from the atom to this plane, when the axes are orthogonal (every grid here is)
        if (d * d <= a.reach2 * (ax[0] * ax[0] + ax[1] * ax[1] + ax[2] * ax[2])) plane.push(a);
      }
      for (let j = 0; j < n1; j++) {
        const px = x0 + j * ay[0];
        const py = y0 + j * ay[1];
        const pz = z0 + j * ay[2];
        row.length = 0;
        for (const a of plane) {
          const dx = px - a.p[0];
          const dy = py - a.p[1];
          const dz = pz - a.p[2];
          // the shortest distance from the atom to this row, along the third axis
          const t = (dx * az[0] + dy * az[1] + dz * az[2]) / (az[0] * az[0] + az[1] * az[1] + az[2] * az[2]);
          const ex = dx - t * az[0];
          const ey = dy - t * az[1];
          const ez = dz - t * az[2];
          if (ex * ex + ey * ey + ez * ez <= a.reach2) row.push(a);
        }
        if (!row.length) continue;
        for (let k = 0; k < n2; k++) {
          const x = px + k * az[0];
          const y = py + k * az[1];
          const z = pz + k * az[2];
          let rho = 0;
          for (const a of row) {
            const dx = x - a.p[0];
            const dy = y - a.p[1];
            const dz = z - a.p[2];
            const r2 = dx * dx + dy * dy + dz * dz;
            if (r2 > a.reach2) continue;
            rho += atomDensity(a.terms, Math.sqrt(r2));
          }
          values[(i * n1 + j) * n2 + k] = rho;
        }
      }
    },
  };
}
