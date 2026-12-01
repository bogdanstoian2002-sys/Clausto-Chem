// Computes an orbital, a density or the electrostatic potential away from the main thread, so the view keeps turning.
import { type BasisShell, type Grid, type PointCharge, type PromolecularAtom, densityJob, espJob, orbitalJob, promolecularJob } from '@clausto/core';

export type OrbitalRequest =
  | {
      kind: 'mo' | 'density';
      shells: BasisShell[];
      grid: Grid;
      /** One orbital's coefficients (kind 'mo'), or all orbitals one after another (kind 'density'). */
      coefficients: Float64Array;
      occupations?: { orbital: number; n: number }[];
    }
  | {
      /** The density of the free atoms laid on top of one another, for a structure with no wavefunction. */
      kind: 'promolecular';
      atoms: PromolecularAtom[];
      grid: Grid;
    }
  | {
      /** The potential at points (bohr, xyz one after another), from the density matrix. */
      kind: 'esp';
      shells: BasisShell[];
      density: Float64Array;
      nuclei: PointCharge[];
      points: Float64Array;
    };

export type OrbitalReply = { progress: number } | { values: Float32Array };

const port = self as unknown as { onmessage: ((e: MessageEvent<OrbitalRequest>) => void) | null; postMessage: (m: OrbitalReply, transfer?: Transferable[]) => void };

/** Runs a request, reporting progress now and then; shared with the main-thread fallback. */
export function runRequest(req: OrbitalRequest, progress: (p: number) => void): Float32Array {
  let last = performance.now();
  const tick = (done: number, total: number) => {
    if (performance.now() - last > 80) {
      progress(done / total);
      last = performance.now();
    }
  };
  if (req.kind === 'esp') {
    const job = espJob(req.shells, req.density, req.nuclei, req.points);
    const total = job.values.length;
    for (let k = 0; k < total; k += 256) {
      job.fill(k, k + 256);
      tick(k + 256, total);
    }
    return job.values;
  }
  const { grid } = req;
  const job =
    req.kind === 'promolecular'
      ? promolecularJob(req.atoms, grid)
      : req.kind === 'mo'
        ? orbitalJob(req.shells, req.coefficients, grid)
        : densityJob(req.shells, req.coefficients, req.occupations ?? [], grid);
  for (let i = 0; i < grid.n[0]; i++) {
    job.fill(i);
    tick(i + 1, grid.n[0]);
  }
  return job.values;
}

if (typeof document === 'undefined')
  port.onmessage = (e) => {
    const values = runRequest(e.data, (progress) => port.postMessage({ progress }));
    port.postMessage({ values }, [values.buffer]);
  };
