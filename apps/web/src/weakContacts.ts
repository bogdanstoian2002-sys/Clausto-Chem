/**
 * Weak contacts on a structure nobody has run a calculation on: the same NCI surface the orbital panel draws from
 * a checkpoint, over a promolecular density instead.
 *
 * This is the version that fits a builder. A hydrogen-bond network in a protein, the contacts that hold a crystal
 * together, a ligand sitting in a pocket — none of those has a wavefunction and none of them is going to get one,
 * and the interactions are weak precisely because they hardly change the density, so free atoms laid on top of
 * one another put the surface in the right place anyway.
 */
import { BOHR_TO_ANGSTROM, type CubeFile } from '@clausto/io';
import { NCI_ISO, NCI_RANGE, type Vec3, element, gridAround, isDummySymbol, nciFields } from '@clausto/core';
import { useEditor, useVolumes } from '@clausto/viewport';
import { inWorker, onThisThread } from './checkpoint';
import type { OrbitalRequest } from './orbitalWorker';

/** Points in the grid: as many as the orbital panel's medium setting. */
const POINTS = 80 ** 3;

/** Bohr of space around the atoms the surface is wanted for. */
const MARGIN = 4;

let running = 0;

/**
 * Work out the weak contacts of the molecule shown and draw them. With atoms selected it looks at those: the grid
 * is built around the selection, so selecting a ligand gives its contacts with everything around it instead of
 * every contact in the structure, which for a protein is both unreadable and slow.
 */
export async function showWeakContacts(): Promise<void> {
  const st = useEditor.getState();
  const tab = st.activeTab;
  const mol = st.mol;
  const usable = mol.atoms.map((a, i) => ({ a, i })).filter(({ a }) => !a.hidden && !isDummySymbol(a.element) && (element(a.element)?.z ?? 0) > 0);
  if (usable.length < 2) {
    st.say('Weak contacts need at least two atoms.');
    return;
  }
  const picked = st.selection.filter((i) => usable.some((u) => u.i === i));
  const focus = picked.length ? usable.filter((u) => picked.includes(u.i)) : usable;
  const toBohr = (p: Vec3) => p.map((v) => v / BOHR_TO_ANGSTROM) as Vec3;
  const grid = gridAround(focus.map((u) => toBohr(u.a.position)), MARGIN, POINTS);
  const atoms = usable.map((u) => ({ element: u.a.element, position: toBohr(u.a.position) }));
  const me = ++running;
  const scope = picked.length ? `the ${focus.length} selected atoms` : `all ${usable.length} atoms`;
  st.say(`Working out the weak contacts of ${scope}…`);
  const req: OrbitalRequest = { kind: 'promolecular', atoms, grid };
  const isStale = () => running !== me || useEditor.getState().activeTab !== tab;
  const density = (await inWorker(req, () => {}, isStale)) ?? (isStale() ? null : await onThisThread(req, () => {}, isStale));
  if (!density || isStale()) return;
  const { s, signed } = nciFields(density, grid);
  const cube: CubeFile = {
    title: 'Weak contacts',
    comment: 'Reduced density gradient of a promolecular density',
    atoms: mol.atoms.filter((a) => !a.hidden && !isDummySymbol(a.element)),
    origin: grid.origin.map((v) => v * BOHR_TO_ANGSTROM) as Vec3,
    axes: grid.axes.map((a) => a.map((v) => v * BOHR_TO_ANGSTROM)) as [Vec3, Vec3, Vec3],
    n: grid.n,
    fields: [s],
  };
  const vols = useVolumes.getState();
  const prev = vols.byTab[tab];
  vols.attach(tab, {
    name: 'Weak contacts',
    cube,
    field: 0,
    iso: prev?.source === 'weak' ? prev.iso : NCI_ISO,
    signed: false,
    visible: true,
    opacity: prev?.source === 'weak' ? prev.opacity : 0.95,
    source: 'weak',
    mapGrid: { name: 'sign(λ₂)ρ', values: signed, range: prev?.source === 'weak' && prev.mapGrid ? prev.mapGrid.range : NCI_RANGE, ramp: 'nci' },
  });
  let patch = 0;
  for (let i = 0; i < s.length; i++) if (s[i] < NCI_ISO) patch++;
  useEditor
    .getState()
    .say(
      patch > 0
        ? `Weak contacts, ${scope}: blue binds (a hydrogen bond), green is van der Waals contact, red is a clash. From the free atoms' densities, not a calculation, so the colours are indicative.`
        : `No weak contacts, ${scope}: nothing here has two parts close enough to leave a flat patch of density between them.`,
    );
}
