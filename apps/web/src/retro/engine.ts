import type { CheckedRoute, RetroRoute, SchemeOptions } from '@clausto/chem';
import { chemistryModules, useEditor } from '@clausto/viewport';
import { zipFiles, saveFile } from '../save';
import { levelOf } from '../calc/calcData';
import { retroFiles, safeName, type BuiltFiles, type RetroOptions } from './files';
import { useRetro, type Shown } from './retroStore';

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
  return {
    'scheme-synthesis.svg': (await drawScheme(checked, { view: 'synthesis' })).svg,
    'scheme-retrosynthesis.svg': (await drawScheme(checked, { view: 'retro' })).svg,
  };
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

async function buildNow(shown: Shown): Promise<BuiltFiles> {
  const { OCL, chem } = await chemistryModules();
  const built = retroFiles(
    shown.checked,
    shown.options,
    {
      build: (s) => chem.moleculeFromSmiles(OCL, s),
      ends: (m) => chem.stepEnds(OCL, m),
    },
    shown.options.output === 'xyz' ? {} : await schemes(shown.checked),
    JSON.stringify(shown.route, null, 2),
  );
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

/** Open every numbered compound in its own tab, with the job the inputs have when they are ready to run. */
export async function openRouteCompounds(shown: Shown): Promise<number> {
  const { OCL, chem } = await chemistryModules();
  const st = useEditor.getState();
  const o = shown.options;
  const list = shown.checked.compounds.filter((c) => c.number !== null).sort((a, b) => a.number! - b.number!);
  let n = 0;
  for (const c of list) {
    try {
      const { mol } = chem.moleculeFromSmiles(OCL, c.smiles);
      const route = o.ready ? ['#p opt freq', levelOf(o.level).keywords, o.solvent ? `SCRF=(SMD,Solvent=${o.solvent})` : ''].filter(Boolean).join(' ') : mol.job.route;
      const job = { ...mol.job, title: `${c.number} ${c.name}`, charge: c.charge, multiplicity: c.multiplicity, route, ...(o.ready && { link0: [`%nprocshared=${o.cores}`, `%mem=${o.memoryGB}GB`] }) };
      st.load({ ...mol, job }, `${String(c.number).padStart(2, '0')}_${safeName(c.name)}.gjf`, { replace: false });
      n++;
    } catch {
      /* a compound that cannot be built is reported with the files */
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
