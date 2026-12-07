import type { CheckedRoute, RetroRoute, SchemeOptions, StepEnds } from '@clausto/chem';
import type { Molecule } from '@clausto/core';
import { chemistryModules, useEditor } from '@clausto/viewport';
import { zipFiles, saveFile } from '../save';
import { levelOf } from '../calc/calcData';
import { retroFiles, safeName, type BuiltFiles, type RetroOptions } from './files';
import { useRetro, type Shown } from './retroStore';
import type { BuildReply, BuildRequest } from './buildWorker';

/** Check a route and open it in the route window (loads the chemistry engine). Throws on SMILES that cannot be read. */
export async function showRoute(route: RetroRoute, options: RetroOptions): Promise<Shown> {
  const { OCL, chem } = await chemistryModules();
  // the route says whether its steps were checked against the literature, or the user's choice does
  if (!route.literature) route = { ...route, literature: options.literature ? 'checked' : 'not checked' };
  const checked = chem.checkRoute(OCL, route);
  const shown: Shown = { route, checked, options, built: null };
  useRetro.getState().show(shown);
  return shown;
}

/** The scheme as SVG. */
export async function drawScheme(checked: CheckedRoute, opts: SchemeOptions) {
  const { OCL, chem } = await chemistryModules();
  return chem.schemeSvg(OCL, checked, opts);
}

/** An SVG drawn onto a canvas, `scale` times its size, as a PNG. */
export async function svgToPng(svg: string, scale = 2): Promise<Blob> {
  const w = Number(/width="(\d+(?:\.\d+)?)"/.exec(svg)?.[1] ?? 800);
  const h = Number(/height="(\d+(?:\.\d+)?)"/.exec(svg)?.[1] ?? 600);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the picture'))), 'image/png'));
}

/** Both schemes, as article figures (black atoms, names under the numbers). */
async function schemes(checked: CheckedRoute): Promise<Record<string, string>> {
  const synthesis = (await drawScheme(checked, { view: 'synthesis' })).svg;
  await breathe();
  return { 'scheme-synthesis.svg': synthesis, 'scheme-retrosynthesis.svg': (await drawScheme(checked, { view: 'retro' })).svg };
}

/** Builds under way, so the window and Claude's tool asking for the same files at once build them once. */
const building = new WeakMap<object, { options: RetroOptions; files: Promise<BuiltFiles> }>();

/** Build the files of the shown route (3D structures, inputs, TS searches), and keep them with it. */
export function buildRouteFiles(shown: Shown): Promise<BuiltFiles> {
  const now = building.get(shown.route);
  if (now && now.options === shown.options) return now.files;
  const files = buildNow(shown);
  building.set(shown.route, { options: shown.options, files });
  files.catch(() => building.delete(shown.route));
  return files;
}

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

/** The builder worker, or null where workers cannot start (then the work is done here, with pauses). */
function builder(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./buildWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<BuildReply>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data.value);
    else p.reject(new Error(e.data.error));
  };
  worker.onerror = (e) => {
    e.preventDefault();
    // a worker that cannot load: everything waiting on it is done here instead
    workerBroken = true;
    worker?.terminate();
    worker = null;
    for (const p of pending.values()) p.reject(new Error(WORKER_GONE));
    pending.clear();
  };
  return worker;
}
const WORKER_GONE = 'the builder worker stopped';

/** Run one build in the worker, or here when there is none. */
async function offThread<T>(req: { kind: 'build'; smiles: string } | { kind: 'ends'; mapped: string }, here: () => T): Promise<T> {
  const w = builder();
  if (w) {
    const id = ++nextId;
    try {
      return await new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        w.postMessage({ id, ...req } satisfies BuildRequest);
      });
    } catch (e) {
      if ((e as Error).message !== WORKER_GONE) throw e;
    }
  }
  await breathe();
  return here();
}

/** Let the window draw and scroll between two pieces of heavy work. */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

/** 3D structures already built, by SMILES: the files, the tabs and a rebuilt route share them. */
const built3d = new Map<string, { mol: Molecule; notes: string[] } | Error>();

/**
 * Every compound in 3D (and the two ends of every mapped step), one at a time with a pause between them: each takes
 * the force field a moment, and done in one go they froze the window until the last was built.
 */
async function prebuild(shown: Shown, progress?: (done: number, total: number) => void) {
  const { OCL, chem } = await chemistryModules();
  const smiles = [...new Set(shown.checked.compounds.map((c) => c.smiles))].filter((s) => !built3d.has(s));
  const mapped = shown.options.ts ? shown.checked.steps.map((s) => s.step.mapped).filter((m): m is string => !!m) : [];
  const ends = new Map<string, StepEnds | Error>();
  const total = smiles.length + mapped.length;
  let done = 0;
  for (const s of smiles) {
    progress?.(done++, total);
    try {
      built3d.set(s, await offThread({ kind: 'build', smiles: s }, () => chem.moleculeFromSmiles(OCL, s)));
    } catch (e) {
      built3d.set(s, e as Error);
    }
  }
  for (const m of mapped) {
    progress?.(done++, total);
    try {
      ends.set(m, await offThread({ kind: 'ends', mapped: m }, () => chem.stepEnds(OCL, m)));
    } catch (e) {
      ends.set(m, e as Error);
    }
  }
  return { OCL, chem, ends };
}

const fromCache = <T,>(v: T | Error | undefined, what: string): T => {
  if (v === undefined) throw new Error(`${what} was not built`);
  if (v instanceof Error) throw v;
  return v;
};

/** One compound in 3D, from the shared cache (built now if it is not there yet). */
async function structureOf(smiles: string) {
  if (!built3d.has(smiles)) {
    const { OCL, chem } = await chemistryModules();
    try {
      built3d.set(smiles, await offThread({ kind: 'build', smiles }, () => chem.moleculeFromSmiles(OCL, smiles)));
    } catch (e) {
      built3d.set(smiles, e as Error);
    }
  }
  return fromCache(built3d.get(smiles), smiles);
}

async function buildNow(shown: Shown): Promise<BuiltFiles> {
  const say = (t: string) => useRetro.setState({ progress: t });
  const { ends } = await prebuild(shown, (d, t) => say(`Writing the files… 3D shape ${d + 1} of ${t}`));
  say('Writing the files… drawing the schemes');
  await breathe();
  const svgs = shown.options.output === 'xyz' ? {} : await schemes(shown.checked);
  await breathe();
  const built = retroFiles(
    shown.checked,
    shown.options,
    {
      build: (s) => fromCache(built3d.get(s), s),
      ends: (m) => fromCache(ends.get(m), m),
    },
    svgs,
    JSON.stringify(shown.route, null, 2),
  );
  useRetro.setState({ progress: null });
  const now = useRetro.getState().shown;
  if (now && now.route === shown.route) useRetro.getState().show({ ...now, built });
  return built;
}

/** The .zip of the shown route: the files, with a PNG of each scheme next to its SVG. Returns the status line. */
export async function saveRouteZip(shown: Shown): Promise<string> {
  const built = shown.built ?? (await buildRouteFiles(shown));
  const enc = new TextEncoder();
  const entries: { name: string; data: Uint8Array }[] = [];
  for (const f of built.files) {
    entries.push({ name: f.name, data: enc.encode(f.text) });
    if (f.name.endsWith('.svg')) entries.push({ name: f.name.replace(/\.svg$/, '.png'), data: new Uint8Array(await (await svgToPng(f.text, 3)).arrayBuffer()) });
  }
  const name = `${safeName(shown.checked.compounds[shown.checked.target].name)}-route.zip`;
  const zip = zipFiles(entries);
  const said = await saveFile(name, zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer);
  useEditor.getState().say(said);
  return said;
}

/**
 * One step as a scene: its drawn reactants side by side on the left, then a gap where the arrow would be, then its
 * main product, each a named group so it can be picked out (and moved) in Object mode.
 */
export function stepScene(left: { mol: Molecule; name: string }[], right: { mol: Molecule; name: string }[]): Molecule {
  const atoms: Molecule['atoms'] = [];
  const bonds: Molecule['bonds'] = [];
  const groups: Molecule['groups'] = [];
  let x = 0;
  const place = (m: Molecule, name: string) => {
    if (!m.atoms.length) return;
    const n = m.atoms.length;
    const c = [0, 1, 2].map((k) => m.atoms.reduce((t, a) => t + a.position[k], 0) / n);
    const xs = m.atoms.map((a) => a.position[0] - c[0]);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const shift = x - lo;
    const base = atoms.length;
    for (const a of m.atoms) atoms.push({ ...a, position: [a.position[0] - c[0] + shift, a.position[1] - c[1], a.position[2] - c[2]] });
    for (const bd of m.bonds) bonds.push({ ...bd, a: bd.a + base, b: bd.b + base });
    groups.push({ name, atoms: Array.from({ length: n }, (_, i) => base + i) });
    x += hi - lo + 2.5;
  };
  for (const p of left) place(p.mol, p.name);
  x += 3.5; // the arrow's room
  for (const p of right) place(p.mol, p.name);
  const job = right[0]?.mol.job ?? left[0]?.mol.job;
  return { atoms, bonds, groups, job: { ...job } } as Molecule;
}

/**
 * Open the route in tabs: every numbered compound in its own tab (with the job the inputs have when they are ready
 * to run), then every step as one scene, reactants then product, to look at what changes.
 */
export async function openRouteCompounds(shown: Shown): Promise<number> {
  const st = useEditor.getState();
  const o = shown.options;
  const { compounds } = shown.checked;
  const list = compounds.filter((c) => c.number !== null).sort((a, b) => a.number! - b.number!);
  const label = (id: number) => `${compounds[id].number !== null ? `${compounds[id].number} ` : ''}${compounds[id].name}`;
  let n = 0;
  for (const c of list) {
    try {
      // a copy: the tab edits its own molecule, the cache keeps the one the files were written from
      const mol = structuredClone((await structureOf(c.smiles)).mol);
      const route = o.ready ? ['#p opt freq', levelOf(o.level).keywords, o.solvent ? `SCRF=(SMD,Solvent=${o.solvent})` : ''].filter(Boolean).join(' ') : mol.job.route;
      const job = { ...mol.job, title: `${c.number} ${c.name}`, charge: c.charge, multiplicity: c.multiplicity, route, ...(o.ready && { link0: [`%nprocshared=${o.cores}`, `%mem=${o.memoryGB}GB`] }) };
      st.load({ ...mol, job }, `${String(c.number).padStart(2, '0')}_${safeName(c.name)}.gjf`, { replace: false });
      n++;
    } catch {
      /* a compound that cannot be built is reported with the files */
    }
  }
  for (const s of shown.checked.steps) {
    try {
      const side = async (parts: typeof s.reactants) => {
        const out: { mol: Molecule; name: string }[] = [];
        for (const p of parts.filter((x) => x.draw)) out.push({ mol: structuredClone((await structureOf(compounds[p.compound].smiles)).mol), name: label(p.compound) });
        return out;
      };
      const left = await side(s.reactants);
      const right = [{ mol: structuredClone((await structureOf(compounds[s.main].smiles)).mol), name: label(s.main) }];
      const scene = stepScene(left, right);
      const title = `Step ${s.index + 1}${s.step.name ? ` (${s.step.name})` : ''}: ${left.map((l) => l.name).join(' + ')} -> ${right[0].name}`;
      st.load({ ...scene, job: { ...scene.job, title } }, `step${s.index + 1}${s.step.name ? `_${safeName(s.step.name)}` : ''}.gjf`, { replace: false });
      n++;
    } catch {
      /* a step whose compounds cannot be built gets no tab */
    }
  }
  return n;
}

/** A route.json from a saved route, or null when the text is not one. */
export function parseRoute(text: string): RetroRoute | null {
  try {
    const r = JSON.parse(text) as RetroRoute;
    return r && typeof r === 'object' && r.target && typeof r.target.smiles === 'string' && Array.isArray(r.steps) ? r : null;
  } catch {
    return null;
  }
}
