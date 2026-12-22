/** Runs Claude's tool calls (see @clausto/ai TOOLS) on the open molecule. Atom numbers in and out are 1-based. */
import { chemistryModules, exportGlb, exportStill, openTabs, smilesOfMolecule, stereoOf, surfaceMeshes, useDisplay, useEditor, useVolumes, type RenderStyle } from '@clausto/viewport';
import { forgetCheckpoint, frontierList, mapPotential, parseSelection, selectionLabel, showFromCheckpoint, type Spin } from '../checkpoint';
import { TMS_DEFAULT, excitations, homoNumber, nmrPeaks, scanPoints } from '../spectra';
import { ircInput, isTsSearch, pushedInput } from '../modeTools';
import { openInputs } from '../newInputs';
import {
  FRAGMENTS,
  angleDeg,
  atomTypesFor,
  attachAtomType,
  attachFragment,
  createGroup,
  deleteAtoms,
  dihedralDeg,
  distance,
  emptyMolecule,
  formula,
  pointGroup,
  freeSpot,
  massAndElectrons,
  neighbors,
  normalizeSymbol,
  placeAtomType,
  placeFragment,
  rotateAtoms,
  mirrorAtoms,
  setAngle,
  setBond,
  setDihedral,
  setDistance,
  spinMismatch,
  spinName,
  translateAtoms,
  type BondOrder,
  type Molecule,
  type Vec3,
} from '@clausto/core';
import { HARTREE_TO_EV, HARTREE_TO_KCAL, bestEnergy, frontierOrbitals, parseByName, parseGaussianLog, parseXyz, thermochemistry, thermoInput, writeByFormat, type WriteFormat } from '@clausto/io';
import { describeThermo, thermoOptions, useThermo } from '../thermoSettings';
import type { ToolContent } from '@clausto/ai';
import { animationFor, type AnimSource } from '../Animator';
import { renderGif, renderMp4, renderPicture } from '../video';
import { baseName, saveFile, saveMolecule } from '../save';
import { SAMPLES } from '../samples';
import { nextFrame } from '../frames';
import { askRetroOptions, useRetro } from '../retro/retroStore';
import { buildRouteFiles, drawScheme, openRouteCompounds, saveRouteZip, showRoute, svgToPng } from '../retro/engine';
import { describeOptions, literatureInstruction, optionsFromArgs } from '../retro/files';
import type { RetroRoute } from '@clausto/chem';
import { useDraw } from '../draw/store';
import { drawSchemeTool, drawingPicture, drawingSceneText, drawingShown, editDrawingTool } from '../draw/claude';

type Args = Record<string, unknown>;
type Handler = (a: Args) => Promise<ToolContent[] | string> | ToolContent[] | string;

const st = () => useEditor.getState();
const label = (mol: Molecule, i: number) => `${mol.atoms[i]?.element}${i + 1}`;
const f3 = (v: number) => (Math.abs(v) < 5e-5 ? '0.0000' : v.toFixed(4));

/** 1-based atom number from Claude -> index, with a readable error. */
function idx(mol: Molecule, n: unknown): number {
  if (n === undefined || n === null) throw new Error('An atom number is missing (atoms are numbered from 1, as in get_scene).');
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > mol.atoms.length)
    throw new Error(`There is no atom ${String(n)}: the molecule has ${mol.atoms.length} atoms (numbered from 1). Call get_scene for the current numbering.`);
  return n - 1;
}
const idxs = (mol: Molecule, list: unknown): number[] => {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new Error('atoms must be a list of atom numbers');
  return [...new Set(list.map((n) => idx(mol, n)))];
};
function vec(v: unknown, name: string): Vec3 | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length !== 3 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new Error(`${name} must be [x, y, z] in Å`);
  return [v[0], v[1], v[2]];
}
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const ORDER: Record<string, BondOrder | null> = { single: 1, double: 2, triple: 3, aromatic: 1.5, dative: 'dative', none: null };
const BOND_MARK = (o: BondOrder) => (o === 2 ? '=' : o === 3 ? '#' : o === 1.5 ? ':' : o === 'dative' ? '->' : '-');

function commit(mol: Molecule, message: string, selection?: number[]) {
  const s = st();
  s.play(null);
  s.commit(mol, message);
  if (selection) s.setSelection(selection);
}


async function blobToBase64(b: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(b);
  });
  return url.slice(url.indexOf(',') + 1);
}

/** The open tabs, numbered from 1, with the shown one marked. */
function tabsLine(): string {
  const s = st();
  return `Tabs: ${openTabs(s)
    .map((t, i) => `${i + 1} ${t.fileName}${t.id === s.activeTab ? ' (shown)' : ''}${t.unsaved ? ' (unsaved)' : ''}`)
    .join(' · ')}`;
}

function sceneText(includeAtoms: boolean): string {
  const s = st();
  const d = useDisplay.getState();
  const mol = s.mol;
  const all = mol.atoms.map((_, i) => i);
  const { mass } = massAndElectrons(mol);
  const { charge, multiplicity } = mol.job;
  const out: string[] = [];
  const pg = mol.atoms.length >= 2 && mol.atoms.length <= 400 ? pointGroup(mol, 0.01).name : '';
  out.push(`File: ${s.fileName || 'untitled'} · ${formula(mol, all) || 'empty'} · ${mass.toFixed(2)} g/mol · ${mol.atoms.length} atoms · charge ${charge}, ${spinName(multiplicity)}${pg ? ` · point group ${pg}` : ''}`);
  out.push(tabsLine());
  const spin = spinMismatch(mol);
  if (spin) out.push(`Warning: ${spin}`);
  out.push(`Gaussian route: ${mol.job.route} · title: ${mol.job.title}`);
  out.push(`Selection: ${s.selection.length ? s.selection.map((i) => label(mol, i)).join(' ') : 'none'}`);
  out.push(`Groups: ${mol.groups.length ? mol.groups.map((g) => `${g.name} [${g.atoms.map((i) => i + 1).join(',')}]`).join('; ') : 'none'}`);
  const frozen = mol.atoms.flatMap((a, i) => (a.frozen ? [i + 1] : []));
  if (frozen.length) out.push(`Frozen for clean-up: ${frozen.join(',')}`);
  out.push(
    `Display: ${s.style}, background ${d.background}, ${d.lighting} lighting, ${d.material} material, ${d.quality} quality, opacity ${d.opacity}, atom size ${d.atomScale}, bond size ${d.bondScale}, labels ${d.labels}${d.hidden.length ? `, hidden ${d.hidden.join(' ')}` : ''}${Object.keys(d.colors).length ? `, colours ${JSON.stringify(d.colors)}` : ''}`,
  );
  out.push(`Keyframes: ${s.keyframes.length ? s.keyframes.map((k, i) => `#${i + 1} at ${k.time} s`).join(', ') : 'none'}${s.playing ? ' · an animation is playing' : ''}`);
  if (s.log) {
    const ok = s.log.terminations.length > 0 && s.log.terminations.every(Boolean);
    out.push(
      `Gaussian output: ${s.log.terminations.length ? (ok ? 'normal termination' : 'error termination') : 'unfinished'}, ${s.log.frames.length} ${s.log.irc ? 'IRC points' : 'geometry steps'} (showing step ${s.frame + 1}), ${s.log.modes.length} vibrations. Use get_results for details.`,
    );
  } else out.push('Gaussian output: none open');
  const surf = useVolumes.getState().byTab[s.activeTab];
  const wave = useVolumes.getState().waves[s.activeTab];
  if (surf || wave)
    out.push(
      `Surface: ${surf ? `${wave && surf.source ? selectionLabel(wave.fchk, surf.source) : surf.signed ? 'orbital' : 'density'} from ${surf.name} at ${surf.signed ? '±' : ''}${surf.iso.toPrecision(2)}${surf.visible ? '' : ' (hidden)'}` : 'none yet'}${wave ? ` · checkpoint ${wave.name} (${wave.fchk.method}/${wave.fchk.basisName}): use show_surface` : ''}`,
    );
  if (includeAtoms && mol.atoms.length) {
    const n = Math.min(mol.atoms.length, 400);
    out.push('', 'Atoms (number element x y z, Å):');
    for (let i = 0; i < n; i++) {
      const a = mol.atoms[i];
      out.push(`${i + 1} ${a.element} ${a.position.map(f3).join(' ')}`);
    }
    if (n < mol.atoms.length) out.push(`... ${mol.atoms.length - n} more atoms not listed`);
    out.push('', 'Bonds (- single, = double, # triple, : aromatic, -> dative):');
    out.push(mol.bonds.map((b) => `${b.a + 1}${BOND_MARK(b.order)}${b.b + 1}`).join(' ') || 'none');
  }
  return out.join('\n');
}

const VIEWS: Record<string, Vec3> = { front: [0, 0, 1], back: [0, 0, -1], top: [0, 1, 0.0001], bottom: [0, -1, 0.0001], left: [-1, 0, 0], right: [1, 0, 0] };

/** File-name part for an animation source, as the Animate tab names its files. */
const fileTag = (source: AnimSource | 'still') => (source === 'orbital' ? 'orbital-show' : source);

function animFromArgs(a: Args): { source: AnimSource; anim: ReturnType<typeof animationFor> } {
  const s = st();
  const source = (str(a.source) || (s.keyframes.length >= 2 ? 'keyframes' : s.log?.modes.length ? 'vibration' : 'keyframes')) as AnimSource;
  if (source === 'keyframes' && s.keyframes.length < 2) throw new Error('A keyframe animation needs at least 2 keyframes (keyframes action "add", move atoms, add again)');
  const mode = num(a.mode);
  if (mode !== undefined && (!s.log || !s.log.modes[mode - 1])) throw new Error(`There is no vibration ${mode}${s.log ? ` (the output has ${s.log.modes.length})` : ': open a Gaussian freq output first'}`);
  const amp = num(a.amplitude);
  if (amp !== undefined) s.setModeAmplitude(amp);
  if (mode !== undefined) s.setMode(mode - 1);
  const skip = Array.isArray(a.skip_steps) ? new Set((a.skip_steps as number[]).map((n) => n - 1)) : undefined;
  const anim = animationFor(source, { secondsPerStep: num(a.seconds_per_step) ?? 0.25, modeIndex: mode !== undefined ? mode - 1 : null, skipSteps: skip, spinSeconds: num(a.spin_seconds), growSeconds: num(a.grow_seconds) });
  return { source, anim };
}

/** Run a render with some elements left out of the view, as the Animate tab does. */
async function withHidden<T>(exclude: string[] | undefined, job: () => Promise<T>): Promise<T> {
  const before = useDisplay.getState().hidden;
  if (exclude) useDisplay.setState({ hidden: exclude });
  useEditor.setState({ busy: true });
  try {
    return await job();
  } finally {
    useDisplay.setState({ hidden: before });
    useEditor.setState({ busy: false });
  }
}

const bytes = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

export const HANDLERS: Record<string, Handler> = {
  draw_scheme: (a) => drawSchemeTool(a),
  edit_drawing: (a) => editDrawingTool(a),

  get_scene: async (a) => {
    if (drawingShown()) return drawingSceneText(tabsLine());
    const text = sceneText(a.include_atoms !== false);
    // stereocentres from the 3D structure (skipped if the chemistry engine cannot load)
    const mol = st().mol;
    const extra: string[] = [];
    // the SMILES, so a retrosynthesis (or a search) can start from what was drawn; not for proteins
    if (mol.atoms.length && mol.atoms.length <= 300 && !mol.atoms.some((a) => a.res && !a.res.het)) {
      const smiles = await smilesOfMolecule(mol).catch(() => null);
      if (smiles) extra.push(`SMILES (from the bonds and the 3D structure): ${smiles}`);
    }
    const r = mol.atoms.length >= 4 ? await stereoOf(mol).catch(() => null) : null;
    if (r && (r.centers.length || r.bonds.length)) extra.push(`Stereo (CIP, from the 3D structure): ${[...r.centers.map((c) => `${mol.atoms[c.atom].element}${c.atom + 1} ${c.label}`), ...r.bonds.map((b) => `${mol.bonds[b.bond].a + 1}=${mol.bonds[b.bond].b + 1} ${b.label}`)].join(', ')}`);
    if (!extra.length) return text;
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l === '');
    lines.splice(at < 0 ? lines.length : at, 0, ...extra);
    return lines.join('\n');
  },

  view_image: async (a) => {
    if (drawingShown()) return [...(await drawingPicture(Math.round(Math.min(1600, Math.max(320, num(a.width) ?? 900))))), { type: 'text', text: 'The 2D drawing as it prints.' }];
    if (!st().mol.atoms.length) return 'The workspace is empty: nothing to look at yet.';
    const view = str(a.view, 'current');
    if (view !== 'current') {
      if (!VIEWS[view]) throw new Error(`view must be one of current, ${Object.keys(VIEWS).join(', ')}`);
      st().requestView(VIEWS[view]);
      await nextFrame();
      await nextFrame();
    }
    const width = Math.round(Math.min(1600, Math.max(320, num(a.width) ?? 800)));
    const blob = await renderPicture({ width });
    return [
      { type: 'image', data: await blobToBase64(blob), mimeType: 'image/png' },
      { type: 'text', text: `The view (${view}), ${width} px wide.` },
    ];
  },

  new_molecule: (a) => {
    const name = str(a.name, 'molecule').replace(/[\\/:*?"<>|]+/g, '_') || 'molecule';
    st().load(emptyMolecule(), `${name}.gjf`);
    return `Started an empty molecule (${name}.gjf) in its own tab.\n${tabsLine()}`;
  },

  switch_tab: (a) => {
    const tabs = openTabs(st());
    const n = num(a.tab);
    const t = n !== undefined ? tabs[Math.round(n) - 1] : undefined;
    if (!t) throw new Error(`tab must be 1 to ${tabs.length}. ${tabsLine()}`);
    st().switchTab(t.id);
    return drawingShown() ? drawingSceneText(tabsLine()) : sceneText(true);
  },

  load_structure: (a) => {
    const fmt = str(a.format).toLowerCase();
    const text = str(a.text);
    if (!text.trim()) throw new Error('text is empty');
    const name = str(a.name, 'molecule').replace(/[\\/:*?"<>|]+/g, '_') || 'molecule';
    if (fmt === 'log' || fmt === 'out') {
      const log = parseGaussianLog(text);
      if (!log.frames.length) throw new Error('No geometry found in that Gaussian output');
      st().loadLog(log, `${name}.${fmt}`);
    } else st().load(parseByName(`${name}.${fmt}`, text), `${name}.${fmt === 'com' ? 'gjf' : fmt}`);
    return sceneText(true);
  },

  load_sample: (a) => {
    const sm = SAMPLES.find((x) => x.name.toLowerCase() === str(a.name).toLowerCase());
    if (!sm) throw new Error(`Samples: ${SAMPLES.map((x) => x.name).join(', ')}`);
    st().load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`);
    return sceneText(true);
  },

  add_atom: (a) => {
    const mol = st().mol;
    const el = normalizeSymbol(str(a.element));
    const types = atomTypesFor(el);
    if (!types.length) throw new Error(`Unknown element "${str(a.element)}"`);
    const geometry = str(a.geometry);
    const type = geometry ? types.find((t) => t.geometry === geometry) : types[0];
    if (!type) throw new Error(`${el} can be: ${types.map((t) => t.geometry).join(', ')}`);
    const position = vec(a.position, 'position');
    const r = a.attach_to !== undefined ? attachAtomType(mol, type.id, idx(mol, a.attach_to), position) : placeAtomType(mol, type.id, position ?? freeSpot(mol));
    commit(r.mol, `Claude added ${el}${r.index + 1}`, [r.index]);
    const capH = neighbors(r.mol, r.index).filter((j) => r.mol.atoms[j].element === 'H').length;
    const replaced = mol.atoms.length + 1 + capH - r.mol.atoms.length;
    return `Added ${el}${r.index + 1} (${type.label.toLowerCase()}) with ${capH} H. ${r.mol.atoms.length} atoms now.${replaced > 0 ? ' It replaced an H, so the atoms numbered after that H moved down by one.' : ''}`;
  },

  add_fragment: (a) => {
    const mol = st().mol;
    const want = str(a.name).toLowerCase().replace(/[\s_-]+/g, '');
    const frag = FRAGMENTS.find((f) => f.name.toLowerCase().replace(/[\s_-]+/g, '') === want);
    if (!frag) {
      const cats = new Map<string, string[]>();
      for (const f of FRAGMENTS) cats.set(f.category, [...(cats.get(f.category) ?? []), f.name]);
      throw new Error(`Unknown fragment. Available: ${[...cats].map(([c, n]) => `${c}: ${n.join(', ')}`).join('; ')}`);
    }
    if (frag.capDir) {
      if (a.attach_to === undefined) throw new Error(`${frag.name} is a substituent: give attach_to, the H (or end atom) it replaces`);
      const r = attachFragment(mol, frag, idx(mol, a.attach_to));
      commit(r.mol, `Claude added ${frag.name}`, r.indices);
      return `Replaced atom ${String(a.attach_to)} with ${frag.name}: new atoms ${r.indices.map((i) => label(r.mol, i)).join(' ')}. Atoms after the replaced one were renumbered.`;
    }
    const r = placeFragment(mol, frag, freeSpot(mol));
    commit(r.mol, `Claude added ${frag.name}`, r.indices);
    return `Placed ${frag.name} as a group beside the molecule: atoms ${r.indices.map((i) => label(r.mol, i)).join(' ')}${frag.charge ? ` (charge now ${r.mol.job.charge})` : ''}.`;
  },

  delete_atoms: (a) => {
    const mol = st().mol;
    const list = idxs(mol, a.atoms);
    if (!list.length) throw new Error('No atoms given');
    const next = deleteAtoms(mol, list);
    commit(next, `Claude deleted ${list.length} atom${list.length === 1 ? '' : 's'}`, []);
    return `Deleted ${list.map((i) => label(mol, i)).join(' ')}. ${next.atoms.length} atoms left; later atoms were renumbered.`;
  },

  set_bond: (a) => {
    const mol = st().mol;
    // the two atoms as atoms: [a, b] (like the other tools) or as a and b
    const pair = Array.isArray(a.atoms) ? a.atoms : [a.a, a.b];
    if (pair.length !== 2) throw new Error('Give exactly two atoms, e.g. atoms: [1, 2]');
    const [i, j] = [idx(mol, pair[0]), idx(mol, pair[1])];
    if (i === j) throw new Error('Pick two different atoms');
    const o = str(a.order);
    if (!(o in ORDER)) throw new Error(`order must be one of ${Object.keys(ORDER).join(', ')}`);
    commit(setBond(mol, i, j, ORDER[o]), `Claude set a ${o} bond`, [i, j]);
    return `${label(mol, i)}–${label(mol, j)}: ${o === 'none' ? 'no bond' : `${o} bond`} (${distance(mol.atoms[i].position, mol.atoms[j].position).toFixed(3)} Å apart).`;
  },

  set_geometry: (a) => {
    const mol = st().mol;
    const at = idxs(mol, a.atoms);
    const v = num(a.value);
    if (v === undefined) throw new Error('value must be a number');
    let next: Molecule;
    if (at.length === 2) next = setDistance(mol, at[0], at[1], v);
    else if (at.length === 3) next = setAngle(mol, at[0], at[1], at[2], v);
    else if (at.length === 4) next = setDihedral(mol, at[0], at[1], at[2], at[3], v);
    else throw new Error('Give 2, 3 or 4 different atoms');
    commit(next, 'Claude set a geometry value', at);
    const p = at.map((i) => next.atoms[i].position);
    const now = at.length === 2 ? `${distance(p[0], p[1]).toFixed(4)} Å` : at.length === 3 ? `${angleDeg(p[0], p[1], p[2]).toFixed(2)}°` : `${dihedralDeg(p[0], p[1], p[2], p[3]).toFixed(2)}°`;
    return `${at.map((i) => label(mol, i)).join('–')} is now ${now}.`;
  },

  measure: (a) => {
    const mol = st().mol;
    const at = idxs(mol, a.atoms);
    const p = at.map((i) => mol.atoms[i].position);
    const name = at.map((i) => label(mol, i)).join('–');
    if (at.length === 2) return `Distance ${name}: ${distance(p[0], p[1]).toFixed(4)} Å`;
    if (at.length === 3) return `Angle ${name}: ${angleDeg(p[0], p[1], p[2]).toFixed(2)}°`;
    if (at.length === 4) return `Dihedral ${name}: ${dihedralDeg(p[0], p[1], p[2], p[3]).toFixed(2)}°`;
    throw new Error('Give 2, 3 or 4 different atoms');
  },

  transform_atoms: (a) => {
    const mol = st().mol;
    const list = a.atoms === undefined ? mol.atoms.map((_, i) => i) : idxs(mol, a.atoms);
    if (!list.length) throw new Error('No atoms to move');
    let next = mol;
    const t = vec(a.translate, 'translate');
    const axis = vec(a.rotate_axis, 'rotate_axis');
    const deg = num(a.rotate_degrees);
    const mirror = vec(a.mirror_normal, 'mirror_normal');
    const c =
      vec(a.center, 'center') ??
      (list.reduce<Vec3>((s, i) => [s[0] + mol.atoms[i].position[0], s[1] + mol.atoms[i].position[1], s[2] + mol.atoms[i].position[2]], [0, 0, 0]).map((x) => x / list.length) as Vec3);
    if (mirror) {
      if (Math.hypot(...mirror) < 1e-9) throw new Error('mirror_normal cannot be [0, 0, 0]');
      next = mirrorAtoms(next, list, c, mirror);
    }
    if (axis && deg !== undefined) {
      if (Math.hypot(...axis) < 1e-9) throw new Error('rotate_axis cannot be [0, 0, 0]');
      next = rotateAtoms(next, list, c, axis, (deg * Math.PI) / 180);
    } else if (axis || deg !== undefined) throw new Error('Give both rotate_axis and rotate_degrees');
    if (t) next = translateAtoms(next, list, t);
    if (next === mol) throw new Error('Nothing to do: give translate, mirror_normal and/or rotate_axis + rotate_degrees');
    commit(next, `Claude ${mirror ? 'mirrored' : 'moved'} ${list.length} atoms`);
    return `${mirror ? 'Mirrored' : 'Moved'} ${list.length} atom${list.length === 1 ? '' : 's'}${mirror && list.length === mol.atoms.length ? ' (the mirror image of the molecule)' : ''}.`;
  },

  hydrogens: (a) => {
    const s = st();
    const action = str(a.action);
    if (action !== 'add' && action !== 'remove') throw new Error('action must be add or remove');
    const before = s.mol.atoms.length;
    const keep = s.selection;
    s.setSelection(idxs(s.mol, a.atoms));
    if (action === 'add') s.addHydrogens();
    else s.removeHydrogens();
    const after = st().mol.atoms.length;
    if (action === 'add') st().setSelection(keep);
    return `${st().message.replace(/\.$/, '')}. The molecule has ${after} atoms (was ${before}).`;
  },

  clean_geometry: async (a) => {
    const s = st();
    if (s.mol.atoms.length < 2) throw new Error('Nothing to clean up: add atoms first');
    const keep = s.selection;
    const freeze = idxs(s.mol, a.freeze);
    const unfreeze = idxs(s.mol, a.unfreeze);
    if (freeze.length) (s.setSelection(freeze), s.freezeSelected(true));
    if (unfreeze.length) (s.setSelection(unfreeze), s.freezeSelected(false));
    s.setSelection(keep);
    const said: string[] = [];
    if (a.skip_clean !== true) {
      await st().runBroom();
      said.push(st().message);
    }
    if (a.symmetrize === true) {
      st().symmetrize(num(a.tolerance) ?? 0.1);
      said.push(st().message);
    }
    return said.join('\n') || 'Nothing done: skip_clean needs symmetrize';
  },

  select_atoms: (a) => {
    const mol = st().mol;
    const list = idxs(mol, a.atoms);
    st().setSelection(list);
    return list.length ? `Selected ${list.map((i) => label(mol, i)).join(' ')}` : 'Selection cleared';
  },

  group_atoms: (a) => {
    const mol = st().mol;
    const list = idxs(mol, a.atoms);
    if (!list.length) throw new Error('No atoms given');
    const next = createGroup(mol, list, str(a.name) || undefined);
    commit(next, 'Claude made a group', list);
    return `Group "${next.groups[next.groups.length - 1]?.name}" with ${list.length} atoms.`;
  },

  set_display: (a) => {
    const d = useDisplay.getState();
    if (a.reset === true) d.reset();
    const patch: Record<string, unknown> = {};
    const pick = (key: string, to: string, ok: (v: unknown) => boolean) => {
      if (a[key] === undefined) return;
      if (!ok(a[key])) throw new Error(`Bad value for ${key}`);
      patch[to] = a[key];
    };
    const oneOf = (...xs: string[]) => (v: unknown) => typeof v === 'string' && xs.includes(v);
    const between = (lo: number, hi: number) => (v: unknown) => typeof v === 'number' && v >= lo && v <= hi;
    pick('background', 'background', (v) => typeof v === 'string' && CSS.supports('color', v));
    pick('lighting', 'lighting', oneOf('studio', 'soft', 'dramatic', 'flat'));
    pick('material', 'material', oneOf('standard', 'glossy', 'matte', 'metallic', 'toon'));
    pick('quality', 'quality', oneOf('draft', 'standard', 'high', 'ultra'));
    pick('opacity', 'opacity', between(0.1, 1));
    pick('atom_scale', 'atomScale', between(0.4, 2));
    pick('bond_scale', 'bondScale', between(0.3, 2.5));
    pick('labels', 'labels', oneOf('none', 'element', 'number', 'both'));
    pick('show_measurement', 'measure', (v) => typeof v === 'boolean');
    if (a.hidden_elements !== undefined) {
      if (!Array.isArray(a.hidden_elements)) throw new Error('hidden_elements must be a list of symbols');
      patch.hidden = (a.hidden_elements as string[]).map((x) => normalizeSymbol(String(x)));
    }
    useDisplay.getState().set(patch);
    if (a.colors && typeof a.colors === 'object') for (const [el, c] of Object.entries(a.colors as Record<string, unknown>)) useDisplay.getState().setColor(normalizeSymbol(el), typeof c === 'string' && c ? c : null);
    if (a.style !== undefined) {
      if (!['ballstick', 'spacefill', 'tube', 'wireframe'].includes(String(a.style))) throw new Error('style must be ballstick, spacefill, tube or wireframe');
      st().setStyle(a.style as RenderStyle);
    }
    if (a.frame === true) st().requestFrame();
    const n = useDisplay.getState();
    return `Display: ${st().style}, background ${n.background}, ${n.lighting} lighting, ${n.material} material, ${n.quality} quality, opacity ${n.opacity}, atoms ${n.atomScale}×, bonds ${n.bondScale}×, labels ${n.labels}${n.hidden.length ? `, hidden ${n.hidden.join(' ')}` : ''}.`;
  },

  gaussian_job: (a) => {
    const patch: Record<string, unknown> = {};
    if (a.route !== undefined) patch.route = str(a.route).trim();
    if (a.title !== undefined) patch.title = str(a.title).trim() || 'Created with Clausto';
    if (a.charge !== undefined) patch.charge = Math.round(num(a.charge) ?? 0);
    if (a.multiplicity !== undefined) patch.multiplicity = Math.max(1, Math.round(num(a.multiplicity) ?? 1));
    if (a.link0 !== undefined) {
      if (!Array.isArray(a.link0)) throw new Error('link0 must be a list of lines');
      patch.link0 = (a.link0 as unknown[]).map((l) => String(l).trim()).filter(Boolean);
    }
    if (Object.keys(patch).length) st().setJob(patch);
    const spin = spinMismatch(st().mol);
    return `${spin ? `Warning: ${spin}\n\n` : ''}${writeByFormat(st().mol, 'gjf')}`;
  },

  get_file: (a) => {
    const fmt = str(a.format) as WriteFormat;
    if (!['gjf', 'xyz', 'mol', 'sdf'].includes(fmt)) throw new Error('format must be gjf, xyz, mol or sdf');
    if (!st().mol.atoms.length) throw new Error('The workspace is empty');
    return writeByFormat(st().mol, fmt);
  },

  get_results: () => {
    const log = st().log;
    if (!log) return 'No Gaussian output is open. The user can open a .log/.out file, or pass its text to load_structure with format "log".';
    const out: string[] = [];
    const ok = log.terminations.length > 0 && log.terminations.every(Boolean);
    out.push(`Termination: ${log.terminations.length ? (ok ? `normal (${log.terminations.length} job${log.terminations.length === 1 ? '' : 's'})` : 'ERROR') : 'not finished'}${log.errors.length ? ` · ${log.errors.join('; ')}` : ''}`);
    out.push(`Route: ${log.routes.join(' | ')}`);
    out.push(`Charge ${log.charge}, multiplicity ${log.multiplicity}`);
    const best = bestEnergy(log);
    if (best) out.push(`Final energy (${best.method}): ${best.energy.toFixed(8)} Ha`);
    const t = log.thermo;
    if (t.electronicPlusZPE !== undefined) out.push(`E + ZPE: ${t.electronicPlusZPE.toFixed(6)} Ha`);
    if (t.electronicPlusEnthalpy !== undefined) out.push(`Enthalpy H: ${t.electronicPlusEnthalpy.toFixed(6)} Ha`);
    if (t.electronicPlusGibbs !== undefined) out.push(`Gibbs G: ${t.electronicPlusGibbs.toFixed(6)} Ha`);
    const ti = thermoInput(log);
    if (ti) {
      const ts = useThermo.getState();
      const r = thermochemistry(ti, thermoOptions(ts));
      out.push(`Recomputed like GoodVibes (${describeThermo(ts)}): H ${r.enthalpy.toFixed(6)}, T·S ${r.ts.toFixed(6)}, G ${r.gibbs.toFixed(6)}; quasi-harmonic T·S ${r.qhTs.toFixed(6)}, qh-G ${r.qhGibbs.toFixed(6)} Ha (${ti.frequencies.filter((f) => f < 100).length} modes below 100 cm-1)`);
    }
    const fo = frontierOrbitals(log);
    if (fo.homo !== undefined && fo.lumo !== undefined) out.push(`HOMO ${(fo.homo * HARTREE_TO_EV).toFixed(3)} eV, LUMO ${(fo.lumo * HARTREE_TO_EV).toFixed(3)} eV, gap ${fo.gapEv?.toFixed(3)} eV`);
    if (log.dipole) out.push(`Dipole: ${log.dipole.total.toFixed(3)} D`);
    const es = log.frames.map((f) => f.energy);
    const last = [...es].reverse().find((e) => e !== undefined);
    if (log.frames.length > 1 && last !== undefined)
      out.push(`${log.irc ? 'IRC points' : 'Steps'} (ΔE vs last, kcal/mol): ${log.frames.map((f, i) => `${i + 1}: ${f.energy !== undefined ? ((f.energy - last) * HARTREE_TO_KCAL).toFixed(2) : '—'}`).join(', ')}`);
    out.push(`Showing step ${st().frame + 1} of ${log.frames.length}`);
    if (log.modes.length) {
      const imag = log.modes.filter((m) => m.frequency < 0).length;
      out.push(`Vibrations (${log.modes.length}${imag ? `, ${imag} imaginary` : ', no imaginary'}; number: cm-1 symmetry IR):`);
      out.push(log.modes.map((m, i) => `${i + 1}: ${m.frequency.toFixed(1)} ${m.symmetry || '?'} ${m.irIntensity?.toFixed(1) ?? '—'}`).join('\n'));
    } else out.push('No vibrations (not a freq job).');
    const scan = scanPoints(log);
    if (scan.length >= 2) {
      const c = log.scans[0];
      out.push(`Relaxed scan of ${c.kind === 'B' ? 'bond' : c.kind === 'A' ? 'angle' : 'dihedral'} ${c.atoms.map((x) => x + 1).join('-')} (${c.kind === 'B' ? 'Å' : '°'} : kcal/mol vs lowest, step): ${scan.map((p) => `${p.x.toFixed(c.kind === 'B' ? 3 : 1)}: ${p.dE.toFixed(2)} (${p.frame + 1})`).join(', ')}`);
    }
    const homo = homoNumber(log);
    if (log.excited?.length) {
      out.push(`Excited states (${log.excited.length}; number: nm eV f label, main excitations):`);
      out.push(log.excited.map((x) => `${x.state}: ${x.wavelengthNm.toFixed(1)} ${x.energyEv.toFixed(3)} ${x.f.toFixed(4)} ${x.label}, ${excitations(x, homo).slice(0, 3).map((e) => `${e.text} ${e.percent.toFixed(0)}%`).join(', ')}`).join('\n'));
    }
    if (log.nmr?.length) {
      out.push(`NMR (shift vs TMS at typical B3LYP references H ${TMS_DEFAULT.H}, C ${TMS_DEFAULT.C}; atoms: shift ppm (shielding)):`);
      out.push(nmrPeaks(log.nmr, TMS_DEFAULT).map((p) => `${p.element} ${p.atoms.map((a) => a + 1).join(',')}: ${p.shift !== undefined ? p.shift.toFixed(2) : '—'} (${p.shielding.toFixed(2)})`).join('\n'));
    }
    for (const [scheme, q] of Object.entries(log.charges ?? {})) if (q?.length) out.push(`${scheme} charges: ${q.map((v, i) => `${i + 1}:${v.toFixed(3)}`).join(' ')}`);
    if (log.nbo?.length) {
      const top = [...log.nbo].sort((a, b) => b.e2 - a.e2).slice(0, 15);
      out.push(`NBO donor -> acceptor, strongest ${top.length} of ${log.nbo.length} (E(2) kcal/mol; atoms 1-based):`);
      out.push(top.map((x) => `${x.spin ? `${x.spin} ` : ''}${x.donor.label} -> ${x.acceptor.label}: ${x.e2.toFixed(2)}`).join('\n'));
    }
    return out.join('\n');
  },

  show_step: (a) => {
    const log = st().log;
    if (!log) throw new Error('No Gaussian output is open');
    const n = num(a.step) ?? log.frames.length;
    if (!Number.isInteger(n) || n < 1 || n > log.frames.length) throw new Error(`step must be 1 to ${log.frames.length}`);
    st().play(null);
    st().setFrame(n - 1);
    const e = log.frames[n - 1].energy;
    return `Showing step ${n} of ${log.frames.length}${e !== undefined ? ` (${e.toFixed(8)} Ha)` : ''}.`;
  },

  push_along_vibration: (a) => {
    const { log, fileName } = st();
    if (!log || !log.modes.length) throw new Error('Open a Gaussian freq output first');
    const ts = isTsSearch(log.routes[0] ?? '');
    if (a.irc === true) {
      if (!ts) throw new Error('This output is not a transition state search (opt=ts), so there is no reaction path to follow');
      const line = openInputs([ircInput(log, fileName)]);
      return `${line}\nRoute: ${st().mol.job.route}`;
    }
    const firstImaginary = log.modes.findIndex((m) => m.frequency < 0);
    const n = num(a.mode) ?? (firstImaginary >= 0 ? firstImaginary + 1 : undefined);
    if (n === undefined) throw new Error('There is no imaginary frequency: say which vibration (mode) to push along');
    if (!Number.isInteger(n) || n < 1 || n > log.modes.length) throw new Error(`mode must be 1 to ${log.modes.length}`);
    const distance = num(a.distance) ?? 0.15;
    if (distance <= 0 || distance > 0.5) throw new Error('distance must be between 0.01 and 0.5 Å');
    const dir = str(a.direction, ts && log.modes[n - 1].frequency < 0 ? 'both' : 'forward');
    const signs: (1 | -1)[] = dir === 'both' ? [1, -1] : dir === 'back' ? [-1] : [1];
    const line = openInputs(signs.map((sign) => pushedInput(log, fileName, n - 1, distance, sign)));
    return `${line}\nRoute: ${st().mol.job.route}`;
  },

  show_surface: async (a) => {
    const tab = st().activeTab;
    const vols = () => useVolumes.getState();
    if (a.remove === true) {
      if (!vols().byTab[tab] && !vols().waves[tab]) return 'There is no surface on this tab.';
      forgetCheckpoint(tab);
      vols().remove(tab);
      return 'Removed the surface from this tab.';
    }
    const wave = vols().waves[tab];
    const spin: Spin = a.spin === 'beta' ? 'beta' : 'alpha';
    const what = str(a.what).trim();
    if (what) {
      if (!wave) throw new Error('No .fchk is open on this tab. Ask for the formatted checkpoint (formchk job.chk job.fchk) and open it, or open a .cube from cubegen.');
      const mep = /^(esp|mep|(electrostatic\s*)?potential)$/i.test(what);
      const key = mep ? 'density' : parseSelection(wave.fchk, what, spin);
      await showFromCheckpoint(tab, key);
      if (vols().waves[tab]?.selected !== key || vols().byTab[tab]?.source !== key) throw new Error('The surface was not finished: something else was picked meanwhile');
      if (mep) {
        vols().updateWave(tab, { esp: true });
        const iso = num(a.isovalue);
        if (iso !== undefined) vols().update(tab, { iso });
        await mapPotential(tab);
      } else if (key === 'density' && vols().waves[tab]?.esp) vols().updateWave(tab, { esp: false });
    }
    const v = vols().byTab[tab];
    const iso = num(a.isovalue);
    const opacity = num(a.opacity);
    if (v && (iso !== undefined || opacity !== undefined || typeof a.visible === 'boolean'))
      vols().update(tab, { ...(iso !== undefined && { iso }), ...(opacity !== undefined && { opacity }), ...(typeof a.visible === 'boolean' && { visible: a.visible }) });
    else if (!v && !wave) throw new Error('There is no surface on this tab: open a .fchk or a .cube first');
    const now = vols().byTab[tab];
    const w = vols().waves[tab];
    const lines: string[] = [];
    if (now) {
      const shows = w && now.source ? selectionLabel(w.fchk, now.source) : now.cube.orbitals?.length ? `MO ${now.cube.orbitals[now.field]}` : now.signed ? 'an orbital' : 'a density';
      lines.push(`Showing ${shows} from ${now.name} at isovalue ${now.signed ? '±' : ''}${now.iso.toPrecision(2)}, opacity ${now.opacity}${now.visible ? '' : ' (hidden)'}.`);
      const m = now.mapped;
      if (m && m.iso === now.iso) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const x of m.values) {
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
        lines.push(`Coloured by the electrostatic potential (MEP): ${lo.toFixed(4)} to ${hi.toFixed(4)} a.u. on the surface, colour scale ±${m.range} (red negative, electron rich; blue positive).`);
      }
    }
    if (w) lines.push(`Orbitals${w.fchk.beta ? ` (${spin})` : ''}: ${frontierList(w.fchk, spin)}.`);
    return lines.join('\n');
  },

  keyframes: (a) => {
    const s = st();
    const action = str(a.action);
    const list = () => (st().keyframes.length ? st().keyframes.map((k, i) => `#${i + 1} at ${k.time} s`).join(', ') : 'no keyframes');
    if (action === 'list') return list();
    if (action === 'add') {
      const t = num(a.time);
      s.addKeyframe(t);
      return `Keyframe added. Now: ${list()}.`;
    }
    if (action === 'clear') {
      s.clearKeyframes();
      return 'All keyframes deleted.';
    }
    const i = num(a.index);
    if (i === undefined || !Number.isInteger(i) || i < 1 || i > s.keyframes.length) throw new Error(`index must be 1 to ${s.keyframes.length} (${list()})`);
    if (action === 'remove') {
      s.removeKeyframe(i - 1);
      return `Removed. Now: ${list()}.`;
    }
    if (action === 'go_to') {
      s.goToKeyframe(i - 1);
      return st().message;
    }
    throw new Error('action must be add, list, remove, clear or go_to');
  },

  play_animation: (a) => {
    if (a.stop === true) {
      st().play(null);
      return 'Stopped.';
    }
    const { source, anim } = animFromArgs(a);
    if (!anim) throw new Error('Nothing to animate');
    st().play(anim);
    return `Playing the ${source} animation (${anim.times[anim.times.length - 1].toFixed(2)} s, loops).`;
  },

  export: async (a) => {
    const s = st();
    if (!s.mol.atoms.length) throw new Error('The workspace is empty: nothing to save');
    const kind = str(a.kind);
    const base = baseName(s.fileName);
    const exclude = Array.isArray(a.exclude_elements) ? (a.exclude_elements as string[]).map((x) => normalizeSymbol(String(x))) : undefined;
    const w = num(a.width);
    const width = w === undefined ? undefined : Math.min(3840, Math.max(320, w));
    if (['gjf', 'xyz', 'mol', 'sdf'].includes(kind)) return saveMolecule(kind as WriteFormat);
    if (kind === 'png' || kind === 'png_transparent') {
      const t = kind === 'png_transparent';
      return withHidden(exclude, async () => {
        const blob = await renderPicture({ width: Math.round(width ?? 2560), transparent: t });
        return `${await saveFile(`${base}${t ? '-transparent' : ''}.png`, await blob.arrayBuffer())} (${(blob.size / 1024).toFixed(0)} KB)`;
      });
    }
    if (kind === 'obj' || kind === 'stl') {
      s.play(null);
      const data = await exportStill(s.mol, kind, { style: s.style, exclude: exclude ?? useDisplay.getState().hidden, surfaces: surfaceMeshes(useVolumes.getState().byTab[s.activeTab]) });
      return saveFile(`${base}.${kind}`, data);
    }
    if (kind === 'glb') {
      const r = a.source ? animFromArgs(a) : { source: 'still' as const, anim: null };
      s.play(null);
      const data = await exportGlb(st().mol, r.anim, { style: s.style, exclude: exclude ?? useDisplay.getState().hidden, surfaces: surfaceMeshes(useVolumes.getState().byTab[s.activeTab]) });
      const note = await saveFile(`${base}${r.anim ? `-${fileTag(r.source)}` : ''}.glb`, data);
      return `${note}: ${(data.byteLength / 1024).toFixed(0)} KB${r.anim ? `, ${r.anim.times[r.anim.times.length - 1].toFixed(2)} s animation` : ''}. PowerPoint: Insert > 3D Models > This Device.`;
    }
    if (kind === 'mp4' || kind === 'gif') {
      const { source, anim } = animFromArgs(a);
      if (!anim) throw new Error('Nothing to animate');
      const name = `${base}-${fileTag(source)}.${kind}`;
      return withHidden(exclude, async () => {
        if (kind === 'mp4') {
          const fps = num(a.fps);
          const mp4 = await renderMp4(anim, { width: Math.round(width ?? 1920), fps: fps === 24 || fps === 60 ? fps : 30, onProgress: (f) => st().say(`Claude is rendering ${name}… ${Math.round(f * 100)}%`) });
          return `${await saveFile(name, bytes(mp4))} (${(mp4.length / 1024 / 1024).toFixed(1)} MB). PowerPoint: Insert > Video > This Device, then Playback > Loop.`;
        }
        // an orbital show is long: a smaller, calmer GIF, as in the Animate tab
        const gif = await renderGif(anim, { width: Math.round(Math.min(width ?? 960, anim.stage ? 640 : 1280)), fps: anim.stage ? 15 : undefined, onProgress: (f) => st().say(`Claude is rendering ${name}… ${Math.round(f * 100)}%`) });
        return `${await saveFile(name, bytes(gif))} (${(gif.length / 1024).toFixed(0)} KB).`;
      });
    }
    throw new Error('kind must be gjf, xyz, mol, sdf, png, png_transparent, glb, mp4, gif, obj or stl');
  },

  ask_retrosynthesis_options: async (a) => {
    const r = await askRetroOptions(str(a.target_name).trim(), 50_000);
    if (r === 'waiting') return 'The user has not answered yet; the question is still open in Clausto. Call ask_retrosynthesis_options again to keep waiting, or ask them in the chat.';
    if (r.kind === 'cancelled') return 'The user closed the question without choosing. Ask in the chat what they need, or show the route with output "scheme".';
    const o = r.options;
    const req = useRetro.getState().requested;
    if (req && req.options === o) return `The user already chose this in Clausto when they asked for the route (File › Retrosynthesis): ${describeOptions(o)}. Target SMILES: ${req.smiles}. Do not ask again; go on to plan the route.\n${literatureInstruction(o.literature)}\nshow_retrosynthesis uses this unless you pass other values.`;
    return `The user chose: ${describeOptions(o)}.\nshow_retrosynthesis uses this unless you pass other values (as arguments: output "${o.output}", ready_to_run ${o.ready}, program "${o.program}", level "${o.level}", solvent "${o.solvent}", cores ${o.cores}, memory_gb ${o.memoryGB}, ts_guesses ${o.ts}, open_in_tabs ${o.open}, check_literature ${o.literature}).\n${literatureInstruction(o.literature)}`;
  },

  show_retrosynthesis: async (a) => {
    const retro = useRetro.getState();
    const options = optionsFromArgs(a, retro.answered ?? retro.options);
    if (!a.target || typeof a.target !== 'object') throw new Error('target must be { smiles, name }');
    if (!Array.isArray(a.steps) || !a.steps.length) throw new Error('steps must be a list of at least one step');
    const route = { target: a.target, steps: a.steps, ...(typeof a.title === 'string' && a.title.trim() && { title: a.title.trim() }) } as RetroRoute;
    const shown = await showRoute(route, options);
    const { checked } = shown;
    const lines: string[] = [];
    lines.push(`The route is open in Clausto's route window (${describeOptions(options)}).`);
    lines.push('', 'Compounds:', ...checked.compounds.map((c) => `- ${c.number !== null ? `${c.number}: ` : ''}${c.name} (${c.formula}${c.charge ? `, charge ${c.charge}` : ''}${c.multiplicity !== 1 ? `, multiplicity ${c.multiplicity}` : ''}), ${c.role}`));
    lines.push('', (await chemistryModules()).chem.describeRoute(checked));
    if (checked.warnings.length) lines.push('', 'Warnings (fix and call again):', ...checked.warnings.map((w) => `- ${w}`));
    if (options.output !== 'scheme') {
      const built = await buildRouteFiles(shown);
      const n = (dir: string) => built.files.filter((f) => f.name.includes(`/${dir}/`)).length;
      lines.push('', `Files: ${n('structures')} structures${n('inputs') ? `, ${n('inputs')} inputs` : ''}, ${((n) => (options.ready ? `${n} transition-state search${n === 1 ? '' : 'es'}` : `the two ends of ${n} step${n === 1 ? '' : 's'} for a transition-state search`))(built.ts.filter((t) => t.written).length)}, README${options.ready ? ', reaction_energies.py' : ''}, route.json.`);
      for (const t of built.ts) lines.push(`- Step ${t.step}: ${t.written ? `${options.ready ? 'TS search' : 'both ends for a TS search'} written (forms ${t.formed?.join(', ') || 'nothing'}; breaks ${t.broken?.join(', ') || 'nothing'}).${t.why ? ` ${t.why}` : ''}` : `no TS search: ${t.why}.`}`);
      lines.push(...built.notes.map((x) => `- ${x}`));
      if (options.open) lines.push(`Opened ${await openRouteCompounds(useRetro.getState().shown ?? shown)} tabs (every compound, then every step as reactants then product).`);
    }
    if (a.save === true) lines.push(await saveRouteZip(useRetro.getState().shown ?? shown));
    else lines.push('', 'The user saves the scheme (SVG, PNG) and everything (.zip) from the route window; it also shows the route backwards, as the retrosynthetic analysis.');
    const scheme = await drawScheme(checked, { view: 'synthesis' });
    const png = await svgToPng(scheme.svg, Math.min(1.5, 1400 / scheme.width));
    return [
      { type: 'image', data: await blobToBase64(png), mimeType: 'image/png' },
      { type: 'text', text: lines.join('\n') },
    ];
  },

  undo: (a) => {
    const s = st();
    const n = Math.min(50, Math.max(1, Math.round(num(a.steps) ?? 1)));
    if (drawingShown()) {
      const d = useDraw.getState();
      let k = 0;
      for (; k < n && (a.redo === true ? useDraw.getState().future.length : useDraw.getState().past.length); k++) (a.redo === true ? d.redo : d.undo)();
      return `${a.redo === true ? 'Redid' : 'Undid'} ${k} step${k === 1 ? '' : 's'} in the drawing.`;
    }
    let done = 0;
    for (let k = 0; k < n; k++) {
      const can = a.redo === true ? st().canRedo : st().canUndo;
      if (!can) break;
      if (a.redo === true) s.redo();
      else s.undo();
      done++;
    }
    return `${a.redo === true ? 'Redid' : 'Undid'} ${done} step${done === 1 ? '' : 's'}. ${st().mol.atoms.length} atoms now.`;
  },
};

/** The tools that make sense while a drawing tab is shown. */
const ON_DRAWINGS = new Set(['get_guide', 'get_scene', 'view_image', 'new_molecule', 'switch_tab', 'load_structure', 'load_sample', 'draw_scheme', 'edit_drawing', 'undo', 'ask_retrosynthesis_options', 'show_retrosynthesis']);

/** Run one tool call; errors come back as a readable message for Claude. */
export async function runTool(name: string, args: Args): Promise<{ content: ToolContent[]; isError?: boolean }> {
  const h = HANDLERS[name];
  // a drawing tab has no 3D molecule: the 3D tools would act on nothing the user sees
  if (name in HANDLERS && drawingShown() && !ON_DRAWINGS.has(name)) return { content: [{ type: 'text', text: `The shown tab is a 2D drawing (${st().fileName}). ${name} works on a 3D molecule: switch_tab to one, or new_molecule. For the drawing use edit_drawing or draw_scheme.` }], isError: true };
  if (!h) return { content: [{ type: 'text', text: `Clausto does not know the tool ${name}. Update Clausto or the connector.` }], isError: true };
  try {
    const r = await h(args ?? {});
    return { content: typeof r === 'string' ? [{ type: 'text', text: r }] : r };
  } catch (e) {
    return { content: [{ type: 'text', text: (e as Error).message || String(e) }], isError: true };
  }
}
