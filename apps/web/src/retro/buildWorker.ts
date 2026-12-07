// Builds the 3D structures of a route away from the main thread: a bulky compound keeps the force field busy for a
// second or two, and the route window has to keep scrolling meanwhile.
import * as OCL from 'openchemlib';
import { moleculeFromSmiles, stepEnds } from '@clausto/chem';
import resourcesUrl from 'ocl-resources.json?url';

export type BuildRequest = { id: number; kind: 'build'; smiles: string } | { id: number; kind: 'ends'; mapped: string };
export type BuildReply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

const port = self as unknown as { onmessage: ((e: MessageEvent<BuildRequest>) => void) | null; postMessage: (m: BuildReply) => void };
let ready: Promise<void> | null = null;

port.onmessage = async (e) => {
  const r = e.data;
  try {
    // the resources sit next to the app; from a worker the path is resolved against the app's own address
    ready ??= OCL.Resources.registerFromUrl(new URL(resourcesUrl, self.location.href).href);
    await ready;
    const value = r.kind === 'build' ? moleculeFromSmiles(OCL, r.smiles) : stepEnds(OCL, r.mapped);
    port.postMessage({ id: r.id, ok: true, value });
  } catch (err) {
    port.postMessage({ id: r.id, ok: false, error: String((err as Error)?.message ?? err) });
  }
};
