import { distance, moleculeFromAtoms } from '@clausto/core';
import { isSigned, parseCube, sameGrid } from '@clausto/io';
import { isosurface, openTabs, sampleGrid, useEditor, useVolumes } from '@clausto/viewport';
import { forgetCheckpoint } from './checkpoint';

/** GaussView's default isovalues: 0.02 for orbitals, 0.0004 for densities. */
export const defaultIso = (signed: boolean) => (signed ? 0.02 : 0.0004);

/**
 * Open a .cube file: its surface goes on the molecule shown when the atoms are the same (open the .log, then the
 * orbital's cube), otherwise on a new tab with the cube's own atoms.
 */
export function openCube(name: string, text: string) {
  const cube = parseCube(text);
  const st = useEditor.getState();
  // a potential on the grid of the density shown: colour that surface with it (GaussView's mapped surface)
  const shown = useVolumes.getState().byTab[st.activeTab];
  const potential = /potential|\besp\b|\bmep\b/i.test(`${name} ${cube.title} ${cube.comment}`);
  if (shown && !shown.signed && potential && sameGrid(shown.cube, cube)) {
    const values = cube.fields[0];
    const mesh = isosurface(shown.cube.fields[shown.field] ?? shown.cube.fields[0], shown.cube.n, shown.iso, shown.cube.origin, shown.cube.axes);
    const onSurface = sampleGrid(values, cube.n, cube.origin, cube.axes, mesh.positions);
    let lo = Infinity;
    let hi = -Infinity;
    for (const x of onSurface) {
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    useVolumes.getState().update(st.activeTab, { mapGrid: { name, values, range: niceRange(lo, hi) }, mapped: undefined });
    st.say(`Coloured ${shown.name} by ${name}: the potential on the surface runs from ${lo.toFixed(4)} to ${hi.toFixed(4)} a.u. (red negative, blue positive).`);
    return;
  }
  const cur = st.mol.atoms;
  const same = cur.length === cube.atoms.length && cube.atoms.every((a, i) => a.element === cur[i].element && distance(a.position, cur[i].position) < 0.02);
  if (!same) st.load(moleculeFromAtoms(cube.atoms), name);
  const tab = useEditor.getState().activeTab;
  const signed = isSigned(cube.fields[0]);
  useVolumes.getState().attach(tab, { name, cube, field: 0, iso: defaultIso(signed), signed, visible: true, opacity: 0.8 });
  const what = cube.orbitals?.length ? `orbital${cube.orbitals.length > 1 ? 's' : ''} ${cube.orbitals.join(', ')}` : signed ? 'an orbital' : 'a density';
  useEditor.getState().say(`${same ? 'Added' : 'Opened'} ${name}: ${what} on a ${cube.n.join('×')} grid${same ? ', on this molecule' : ''}. The isovalue is in the panel on the view.`);
}

/** A tidy colour range for potentials from lo to hi: symmetric, two significant figures. */
export function niceRange(lo: number, hi: number): number {
  const m = Math.max(Math.abs(lo), Math.abs(hi), 1e-4);
  const e = 10 ** Math.floor(Math.log10(m) - 1);
  return +(Math.ceil(m / e) * e).toPrecision(2);
}

/** Forget a tab's surface when the tab closes. */
export function watchVolumes(): () => void {
  return useEditor.subscribe((s, prev) => {
    if (s.tabs === prev.tabs) return;
    const open = new Set(openTabs(s).map((t) => t.id));
    const vols = useVolumes.getState();
    for (const id of new Set([...Object.keys(vols.byTab), ...Object.keys(vols.waves)].map(Number)))
      if (!open.has(id)) {
        forgetCheckpoint(id);
        vols.remove(id);
      }
  });
}
