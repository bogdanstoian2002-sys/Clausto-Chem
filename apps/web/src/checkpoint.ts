import { NCI_ISO, NCI_RANGE, type Grid, type Vec3, densityJob, densityMatrix, distance, espJob, gridAround, moleculeFromAtoms, nciFields, orbitalJob, promolecularJob } from '@clausto/core';
import { BOHR_TO_ANGSTROM, type CubeFile, type FchkFile, parseFchk } from '@clausto/io';
import { type WaveEntry, isosurface, useEditor, useVolumes } from '@clausto/viewport';
import { defaultIso, niceRange } from './cube';
import type { OrbitalReply, OrbitalRequest } from './orbitalWorker';
import { type Spin, moKey, occupation, selectionLabel } from './orbitalNames';

export * from './orbitalNames';

const POINTS: Record<WaveEntry['quality'], number> = { coarse: 50 ** 3, medium: 80 ** 3, fine: 110 ** 3 };

/** What to compute for a selection: one orbital, or a density over occupied orbitals. */
function requestFor(f: FchkFile, key: string, grid: Grid): OrbitalRequest & { kind: 'mo' | 'density' } {
  if (key.startsWith('mo:')) {
    const [, spin, i] = key.split(':');
    const set = spin === 'beta' && f.beta ? f.beta : f.alpha;
    return { shells: f.shells, grid, kind: 'mo', coefficients: set.coefficients.slice(+i * f.nbasis, (+i + 1) * f.nbasis) };
  }
  const spinOnly = key === 'spin';
  // 'nci' is the electron density too: the reduced density gradient is worked out from it afterwards
  if (!f.beta) {
    // restricted: doubly occupied orbitals carry no spin; singly occupied ones (ROHF) carry one each
    const occupations = [];
    for (let i = 0; i < f.alphaElectrons; i++) {
      const n = occupation(f, 'alpha', i);
      if (!spinOnly) occupations.push({ orbital: i, n });
      else if (n === 1) occupations.push({ orbital: i, n: 1 });
    }
    return { shells: f.shells, grid, kind: 'density', coefficients: f.alpha.coefficients.slice(0, f.alphaElectrons * f.nbasis), occupations };
  }
  // unrestricted: occupied alpha then occupied beta orbitals; the spin density subtracts the beta ones
  const na = f.alphaElectrons * f.nbasis;
  const both = new Float64Array(na + f.betaElectrons * f.nbasis);
  both.set(f.alpha.coefficients.subarray(0, na));
  both.set(f.beta.coefficients.subarray(0, f.betaElectrons * f.nbasis), na);
  const occupations = [];
  for (let i = 0; i < f.alphaElectrons; i++) occupations.push({ orbital: i, n: 1 });
  for (let i = 0; i < f.betaElectrons; i++) occupations.push({ orbital: f.alphaElectrons + i, n: spinOnly ? -1 : 1 });
  return { shells: f.shells, grid, kind: 'density', coefficients: both, occupations };
}

let worker: Worker | null = null;
let workerBroken = false;

/** Fill the grid in a worker; null when workers are not available here (then the caller computes on this thread). */
export function inWorker(req: OrbitalRequest, onProgress: (p: number) => void, isStale: () => boolean): Promise<Float32Array | null> {
  if (workerBroken || typeof Worker === 'undefined') return Promise.resolve(null);
  // one job at a time: a new pick ends the running one
  worker?.terminate();
  try {
    worker = new Worker(new URL('./orbitalWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return Promise.resolve(null);
  }
  const w = worker;
  return new Promise((resolve) => {
    let started = false;
    w.onmessage = (e: MessageEvent<OrbitalReply>) => {
      started = true;
      if (isStale()) {
        w.terminate();
        if (worker === w) worker = null;
        resolve(null);
        return;
      }
      if ('progress' in e.data) onProgress(e.data.progress);
      else {
        resolve(e.data.values);
        w.terminate();
        if (worker === w) worker = null;
      }
    };
    w.onerror = (e) => {
      e.preventDefault();
      // a worker that cannot even start (blocked by the page's policy) means: compute here instead
      if (!started) workerBroken = true;
      resolve(null);
    };
    w.postMessage(req);
  });
}

/** Compute on this thread, a slice at a time so the app stays responsive. */
export async function onThisThread(req: OrbitalRequest, onProgress: (p: number) => void, isStale: () => boolean): Promise<Float32Array | null> {
  let fill: (k: number) => void;
  let total: number;
  let values: Float32Array;
  if (req.kind === 'esp') {
    const job = espJob(req.shells, req.density, req.nuclei, req.points);
    total = Math.ceil(job.values.length / 64);
    fill = (k) => job.fill(64 * k, 64 * k + 64);
    values = job.values;
  } else {
    const job =
      req.kind === 'promolecular'
        ? promolecularJob(req.atoms, req.grid)
        : req.kind === 'mo'
          ? orbitalJob(req.shells, req.coefficients, req.grid)
          : densityJob(req.shells, req.coefficients, req.occupations ?? [], req.grid);
    total = req.grid.n[0];
    fill = job.fill;
    values = job.values;
  }
  let last = performance.now();
  for (let k = 0; k < total; k++) {
    fill(k);
    if (performance.now() - last > 60) {
      onProgress((k + 1) / total);
      await new Promise((r) => setTimeout(r, 0));
      if (isStale()) return null;
      last = performance.now();
    }
  }
  return values;
}

/** The total density matrix: occupied orbitals with their electrons (α and β together for unrestricted runs). */
function totalDensity(f: FchkFile): Float64Array {
  const occ = (spin: Spin, count: number) => Array.from({ length: count }, (_, i) => ({ orbital: i, n: occupation(f, spin, i) }));
  const P = densityMatrix(f.alpha.coefficients, f.nbasis, occ('alpha', f.alphaElectrons));
  if (f.beta) {
    const Pb = densityMatrix(f.beta.coefficients, f.nbasis, occ('beta', f.betaElectrons));
    for (let k = 0; k < P.length; k++) P[k] += Pb[k];
  }
  return P;
}

const densities = new WeakMap<FchkFile, Float64Array>();
const espRunning = new Map<number, number>();

/**
 * Colour the tab's density surface by the electrostatic potential (the MEP), computed at each vertex of the surface
 * at the current isovalue. Call again after the isovalue changes.
 */
export async function mapPotential(tab: number): Promise<void> {
  const vols = useVolumes.getState();
  const wave = vols.waves[tab];
  const v = vols.byTab[tab];
  if (!wave || !v || v.source !== 'density') return;
  const me = ++ticket;
  espRunning.set(tab, me);
  const f = wave.fchk;
  const iso = v.iso;
  const mesh = isosurface(v.cube.fields[0], v.cube.n, iso, v.cube.origin, v.cube.axes);
  const points = Float64Array.from(mesh.positions, (x) => x / BOHR_TO_ANGSTROM);
  let P = densities.get(f);
  if (!P) {
    P = totalDensity(f);
    densities.set(f, P);
  }
  const nuclei = f.atoms.map((a, k) => ({ charge: f.nuclearCharges[k] ?? 0, position: a.position.map((x) => x / BOHR_TO_ANGSTROM) as Vec3 }));
  const isStale = () => espRunning.get(tab) !== me || useVolumes.getState().byTab[tab]?.source !== 'density' || !useVolumes.getState().waves[tab]?.esp;
  const onProgress = (p: number) => useVolumes.getState().updateWave(tab, { espProgress: p });
  vols.updateWave(tab, { espProgress: 0 });
  const req: OrbitalRequest = { kind: 'esp', shells: f.shells, density: P, nuclei, points };
  const values = (await inWorker(req, onProgress, isStale)) ?? (isStale() ? null : await onThisThread(req, onProgress, isStale));
  const stale = isStale();
  if (espRunning.get(tab) === me) {
    espRunning.delete(tab);
    useVolumes.getState().updateWave(tab, { espProgress: undefined });
  }
  if (!values || stale) return;
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of values) {
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  const now = useVolumes.getState().byTab[tab];
  if (!now || now.iso !== iso) return;
  // keep a range the person set, when there was one
  const range = now.mapped?.range && now.mapped.label === 'potential' ? now.mapped.range : niceRange(lo, hi);
  useVolumes.getState().update(tab, { mapped: { iso, values, range, label: 'potential' } });
}

/** Computed grids, by tab, then by selection and quality; a few per tab so going back to an orbital is instant. */
const cache = new Map<number, Map<string, { grid: Grid; values: Float32Array; signed?: Float32Array }>>();
const running = new Map<number, number>();
let ticket = 0;

const toCube = (f: FchkFile, name: string, key: string, grid: Grid, values: Float32Array): CubeFile => ({
  title: f.title,
  comment: `${selectionLabel(f, key)}, computed from ${name}`,
  atoms: f.atoms,
  origin: grid.origin.map((v) => v * BOHR_TO_ANGSTROM) as Vec3,
  axes: grid.axes.map((a) => a.map((v) => v * BOHR_TO_ANGSTROM)) as [Vec3, Vec3, Vec3],
  n: grid.n,
  fields: [values],
  orbitals: key.startsWith('mo:') ? [+key.split(':')[2] + 1] : undefined,
});

/**
 * Compute a surface of the tab's checkpoint (an orbital, the density or the spin density) and show it. Runs in
 * slices so the app stays responsive; picking something else meanwhile cancels it.
 */
export async function showFromCheckpoint(tab: number, key: string, quality?: WaveEntry['quality']): Promise<void> {
  const vols = useVolumes.getState();
  const wave = vols.waves[tab];
  if (!wave) return;
  const q = quality ?? wave.quality;
  const me = ++ticket;
  running.set(tab, me);
  vols.updateWave(tab, { selected: key, quality: q, progress: 0 });
  const f = wave.fchk;
  const cacheKey = `${key}|${q}`;
  const tabCache = cache.get(tab) ?? new Map();
  cache.set(tab, tabCache);
  let hit = tabCache.get(cacheKey);
  if (!hit) {
    // NCI needs a fine grid and not much empty space: the surface is a thin skin between atoms, and at the 6.5 bohr
    // margin an orbital wants, the step is too coarse to resolve it (the benzene ring centre barely appears)
    const margin = key === 'nci' ? 4 : 6.5;
    const grid = gridAround(f.atoms.map((a) => a.position.map((v) => v / BOHR_TO_ANGSTROM) as Vec3), margin, POINTS[q]);
    const req = requestFor(f, key, grid);
    // another pick, a closed tab or a removed surface stops this one
    const isStale = () => running.get(tab) !== me || !useVolumes.getState().waves[tab];
    const onProgress = (p: number) => useVolumes.getState().updateWave(tab, { progress: p });
    const values = (await inWorker(req, onProgress, isStale)) ?? (isStale() ? null : await onThisThread(req, onProgress, isStale));
    if (!values || isStale()) return;
    if (key === 'nci') {
      const fields = nciFields(values, grid);
      hit = { grid, values: fields.s, signed: fields.signed };
    } else hit = { grid, values };
    tabCache.set(cacheKey, hit);
    // keep the six most recent
    while (tabCache.size > 6) tabCache.delete(tabCache.keys().next().value as string);
  }
  if (running.get(tab) !== me) return;
  running.delete(tab);
  const now = useVolumes.getState();
  if (!now.waves[tab]) return;
  const signed = key.startsWith('mo:') || key === 'spin';
  const prev = now.byTab[tab];
  const nci = key === 'nci';
  now.attach(tab, {
    name: wave.name,
    cube: toCube(f, wave.name, key, hit.grid, hit.values),
    field: 0,
    iso: nci ? (prev?.source === 'nci' ? prev.iso : NCI_ISO) : prev?.source && prev.signed === signed && (prev.source === 'density') === (key === 'density') ? prev.iso : key === 'spin' ? 0.002 : defaultIso(signed),
    signed,
    visible: prev?.visible ?? true,
    opacity: prev?.opacity ?? (nci ? 0.95 : 0.8),
    source: key,
    mapGrid: nci && hit.signed ? { name: 'sign(λ₂)ρ', values: hit.signed, range: prev?.source === 'nci' && prev.mapGrid ? prev.mapGrid.range : NCI_RANGE, ramp: 'nci' } : undefined,
  });
  now.updateWave(tab, { progress: undefined });
}

/** Forget what was computed for a tab (it closed, or its checkpoint was removed). */
export function forgetCheckpoint(tab: number) {
  cache.delete(tab);
  running.delete(tab);
}

/**
 * Open a .fchk file: its orbitals go on the molecule shown when the atoms are the same (open the .log, then its
 * checkpoint), otherwise on a new tab; the HOMO is drawn straight away.
 */
export function openFchk(name: string, text: string) {
  const f = parseFchk(text);
  const st = useEditor.getState();
  const cur = st.mol.atoms;
  const same = cur.length === f.atoms.length && f.atoms.every((a, i) => a.element === cur[i].element && distance(a.position, cur[i].position) < 0.02);
  if (!same) st.load(moleculeFromAtoms(f.atoms, { charge: f.charge, multiplicity: f.multiplicity }), name);
  const tab = useEditor.getState().activeTab;
  forgetCheckpoint(tab);
  const vols = useVolumes.getState();
  vols.remove(tab);
  const homo = Math.max(0, f.alphaElectrons - 1);
  vols.setWave(tab, { name, fchk: f, selected: moKey('alpha', homo), quality: 'medium' });
  const nmo = f.alpha.energies.length;
  const level = [f.method, f.basisName].filter(Boolean).join('/');
  useEditor
    .getState()
    .say(`${same ? 'Added' : 'Opened'} ${name}${level ? ` (${level})` : ''}: ${nmo} orbitals${f.beta ? ' per spin' : ''}, HOMO is ${homo + 1}. Showing the HOMO; pick any orbital or the density in the panel on the view.`);
  void showFromCheckpoint(tab, moKey('alpha', homo));
}

