// Computes an orbital or a density on a grid away from the main thread, so the view keeps turning meanwhile.
import { type BasisShell, type Grid, densityJob, orbitalJob } from '@clausto/core';

export interface OrbitalRequest {
  shells: BasisShell[];
  grid: Grid;
  /** One orbital's coefficients (kind 'mo'), or all orbitals one after another (kind 'density'). */
  coefficients: Float64Array;
  kind: 'mo' | 'density';
  occupations?: { orbital: number; n: number }[];
}

export type OrbitalReply = { progress: number } | { values: Float32Array };

const port = self as unknown as { onmessage: ((e: MessageEvent<OrbitalRequest>) => void) | null; postMessage: (m: OrbitalReply, transfer?: Transferable[]) => void };

port.onmessage = (e) => {
  const { shells, grid, coefficients, kind, occupations } = e.data;
  const job = kind === 'mo' ? orbitalJob(shells, coefficients, grid) : densityJob(shells, coefficients, occupations ?? [], grid);
  let last = performance.now();
  for (let i = 0; i < grid.n[0]; i++) {
    job.fill(i);
    if (performance.now() - last > 80) {
      port.postMessage({ progress: (i + 1) / grid.n[0] });
      last = performance.now();
    }
  }
  port.postMessage({ values: job.values }, [job.values.buffer]);
};
