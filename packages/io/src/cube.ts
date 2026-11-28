import { type Atom, type Vec3, element } from '@clausto/core';

export const BOHR_TO_ANGSTROM = 0.529177210903;

/** A Gaussian cube file (cubegen, cube=…, or other programs): a value on a 3D grid, plus the atoms. */
export interface CubeFile {
  /** The two comment lines. */
  title: string;
  comment: string;
  /** Atoms, positions in Å. */
  atoms: Atom[];
  /** Grid origin and the step along each grid axis, in Å. */
  origin: Vec3;
  axes: [Vec3, Vec3, Vec3];
  /** Points along each axis. */
  n: [number, number, number];
  /** One grid per field (several when the file holds several orbitals), values at point (i, j, k) at ((i·n1 + j)·n2 + k). */
  fields: Float32Array[];
  /** Orbital numbers, when the file says which orbitals it holds. */
  orbitals?: number[];
}

/** Read a .cube / .cub file. Throws on a file that is not one. */
export function parseCube(text: string): CubeFile {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length < 7) throw new Error('Not a cube file: too short');
  const nums = (l: string) => l.trim().split(/\s+/).map(Number);
  const head = nums(lines[2]);
  const natomsRaw = head[0];
  if (!Number.isInteger(natomsRaw) || head.length < 4 || head.slice(1, 4).some((v) => !Number.isFinite(v))) throw new Error('Not a cube file: line 3 should be the atom count and the origin');
  const natoms = Math.abs(natomsRaw);
  const perPoint = head[4] && head[4] > 1 ? head[4] : 1;
  const axisLines = [nums(lines[3]), nums(lines[4]), nums(lines[5])];
  if (axisLines.some((a) => a.length < 4 || !Number.isInteger(a[0]) || a[0] === 0)) throw new Error('Not a cube file: lines 4–6 should give the grid');
  // a negative point count means the steps are already in Å
  const unit = (v: number) => (axisLines[0][0] < 0 ? v : v * BOHR_TO_ANGSTROM);
  const n = axisLines.map((a) => Math.abs(a[0])) as [number, number, number];
  const axes = axisLines.map((a) => [unit(a[1]), unit(a[2]), unit(a[3])]) as [Vec3, Vec3, Vec3];
  const origin = head.slice(1, 4).map(unit) as Vec3;
  const atoms: Atom[] = [];
  for (let k = 0; k < natoms; k++) {
    const a = nums(lines[6 + k] ?? '');
    if (a.length < 5) throw new Error(`Not a cube file: atom line ${k + 1} is incomplete`);
    const symbol = element(Math.round(a[0]))?.symbol ?? 'X';
    atoms.push({ element: symbol, position: [unit(a[2]), unit(a[3]), unit(a[4])] });
  }
  let at = 6 + natoms;
  let orbitals: number[] | undefined;
  let nfields = perPoint;
  if (natomsRaw < 0) {
    // orbital cube: the count of orbitals, then their numbers (they can wrap onto more lines)
    const list: number[] = [];
    let count = -1;
    while (at < lines.length && (count < 0 || list.length < count)) {
      const v = nums(lines[at++]);
      if (count < 0) {
        count = v[0];
        list.push(...v.slice(1));
      } else list.push(...v);
    }
    orbitals = list.slice(0, count);
    nfields = Math.max(1, count);
  }
  const total = n[0] * n[1] * n[2];
  const fields = Array.from({ length: nfields }, () => new Float32Array(total));
  // the values: k fastest, then j, then i; several fields interleaved per point
  let idx = 0;
  const want = total * nfields;
  for (; at < lines.length && idx < want; at++) {
    const l = lines[at];
    let p = 0;
    while (p < l.length && idx < want) {
      while (p < l.length && (l.charCodeAt(p) === 32 || l.charCodeAt(p) === 9)) p++;
      if (p >= l.length) break;
      let q = p;
      while (q < l.length && l.charCodeAt(q) !== 32 && l.charCodeAt(q) !== 9) q++;
      fields[idx % nfields][Math.floor(idx / nfields)] = +l.slice(p, q);
      idx++;
      p = q;
    }
  }
  if (idx < want) throw new Error(`The cube file is cut short: ${idx} of ${want} values`);
  return { title: lines[0].trim(), comment: lines[1].trim(), atoms, origin, axes, n, fields, orbitals };
}

/** Whether the values change sign (an orbital) rather than being all positive (a density). */
export function isSigned(values: Float32Array): boolean {
  let min = 0;
  let max = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return min < -1e-4 * Math.max(1e-12, max);
}

/** Write one field of a cube as a .cube file (bohr, as cubegen writes it), readable by GaussView, VMD and Clausto. */
export function writeCube(cube: CubeFile, field = 0): string {
  const b = (v: number) => (v / BOHR_TO_ANGSTROM).toFixed(6).padStart(12);
  const values = cube.fields[field] ?? cube.fields[0];
  const orbital = cube.orbitals?.[field];
  const out = [cube.title || 'Clausto', cube.comment || 'Written by Clausto'];
  out.push(`${String(orbital !== undefined ? -cube.atoms.length : cube.atoms.length).padStart(5)}${cube.origin.map(b).join('')}`);
  cube.axes.forEach((a, d) => out.push(`${String(cube.n[d]).padStart(5)}${a.map(b).join('')}`));
  for (const a of cube.atoms) {
    const z = element(a.element)?.z ?? 0;
    out.push(`${String(z).padStart(5)}${z.toFixed(6).padStart(12)}${a.position.map(b).join('')}`);
  }
  if (orbital !== undefined) out.push(`${String(1).padStart(5)}${String(orbital).padStart(5)}`);
  const [n0, n1, n2] = cube.n;
  const e = (v: number) => (v < 0 ? '' : ' ') + v.toExponential(5).replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
  for (let i = 0; i < n0; i++)
    for (let j = 0; j < n1; j++) {
      // a row of k values, six to a line
      let line = '';
      for (let k = 0; k < n2; k++) {
        line += ` ${e(values[(i * n1 + j) * n2 + k])}`;
        if (k % 6 === 5 || k === n2 - 1) {
          out.push(line);
          line = '';
        }
      }
    }
  return `${out.join('\n')}\n`;
}

/** Whether two cubes share a grid (same points, so one can colour the other's surface). */
export function sameGrid(a: CubeFile, b: CubeFile, tol = 1e-3): boolean {
  if (a.n.some((v, d) => v !== b.n[d])) return false;
  const close = (x: number[], y: number[]) => x.every((v, d) => Math.abs(v - y[d]) < tol);
  return close(a.origin, b.origin) && a.axes.every((ax, d) => close(ax, b.axes[d]));
}
