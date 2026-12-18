import { openDrawingFile } from './draw/actions';
import { useEffect, useState } from 'react';
import { surfaceOf } from './pes/surface';
import { logFromTrajectory, looksLikeCrystalCif, looksLikeOrcaOutput, parseByName, parseGaussianLog, readCrystal, readTrajectory } from '@clausto/io';
import { useEditor } from '@clausto/viewport';
import { isDesktop, receiveOpenedFiles } from './desktop';
import { openCube } from './cube';
import { openFchk } from './checkpoint';
import { showCrystal } from './CrystalDialog';
import { parseRoute, showRoute } from './retro/engine';
import { useRetro } from './retro/retroStore';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;

/** Open a structure or Gaussian output by its file name and text. */
/** Open a file's text by its name (log, cube, fchk or a structure). False when it could not be read. */
export function openText(name: string, text: string): boolean {
  const st = useEditor.getState();
  try {
    // an ORCA .out is not a Gaussian .out, and the Gaussian reader's complaint about one is no help at all
    if (/\.out$/i.test(name) && looksLikeOrcaOutput(text)) {
      st.say(
        `${name} is an ORCA output, and Clausto reads Gaussian output. ORCA writes the geometry next to it: open ${name.replace(/\.out$/i, '')}.xyz for the final structure, or ${name.replace(/\.out$/i, '')}_trj.xyz for the whole optimization.`,
      );
      return false;
    }
    if (/\.(c2d|cdxml|cdx)$/i.test(name)) {
      void openDrawingFile(name, text).catch((e) => st.say(`Could not open ${name}: ${(e as Error).message}`));
      return true;
    }
    if (/\.json$/i.test(name)) {
      // a synthesis route saved from the route window (route.json in its .zip)
      const route = parseRoute(text);
      if (!route) throw new Error('this .json is not a synthesis route saved by Clausto');
      void showRoute(route, useRetro.getState().options).catch((e) => st.say(`Could not open ${name}: ${(e as Error).message}`));
      return true;
    }
    if (/\.(log|out)$/i.test(name)) st.loadLog(parseGaussianLog(text), name);
    else if (/\.cub(e)?$/i.test(name)) openCube(name, text);
    else if (/\.fch(k)?$/i.test(name)) openFchk(name, text);
    else if (/\.(xyz|trj|allxyz)$/i.test(name)) openXyz(name, text);
    else if (/\.(cif|mmcif)$/i.test(name) && looksLikeCrystalCif(text)) openCrystalFile(name, text);
    else st.load(parseByName(name, text), name);
    return true;
  } catch (err) {
    st.say(`Could not open ${name}: ${(err as Error).message}`);
    return false;
  }
}

/**
 * An XYZ file, which may hold one structure or many. More than one used to be read and all but the first
 * thrown away silently, which quietly loses an ORCA optimization path, an xtb run or an MD snapshot file.
 */
function openXyz(name: string, text: string): void {
  const st = useEditor.getState();
  const traj = readTrajectory(text);
  if (traj.frames.length === 1) {
    st.load(parseByName(name, text), name);
    return;
  }
  // opened as a path straight away, so nothing waits on an answer; the dialog offers the other reading
  const log = logFromTrajectory(traj, name.replace(/\.[^.]+$/, ''));
  st.loadLog(log, name);
  // a scan is one molecule by construction, and a thousand tabs is no reading of it: say what it is instead of asking
  const surface = surfaceOf(log);
  if (surface) {
    st.say(`${name}: a ${surface.dims === 2 ? `2D scan, ${surface.xs.length} × ${surface.ys.length} points` : `scan of ${surface.points.length} points`} with an energy on each. Results › Energy surface shows it as ${surface.dims === 2 ? 'a map' : 'a curve'}.`);
    return;
  }
  st.say(`${name}: ${traj.frames.length} geometries on the step slider. ${traj.samePath ? 'Same atoms in every frame, so this is one molecule moving.' : 'The frames do not all hold the same atoms, so they may be separate structures.'}`);
  window.dispatchEvent(new CustomEvent('clausto:trajectory', { detail: { name, text } }));
}

/**
 * A crystal structure (a small-molecule .cif), which is a box and a symmetry group rather than a molecule. The
 * molecule is what somebody opening their own structure wants, so that is what opens; the panel offers the unit
 * cell and the atoms as the file lists them, and says what had to be done to get there.
 */
function openCrystalFile(name: string, text: string): void {
  const st = useEditor.getState();
  const read = readCrystal(text);
  st.load(read.molecule, name);
  const where = read.crystal.spaceGroup ? ` in ${read.crystal.spaceGroup}` : '';
  st.say(
    read.extended
      ? `${name}: a crystal structure${where} whose atoms never stop connecting, so there is no single molecule in it. This is one unit cell: ${read.cell.atoms.length} atoms.`
      : `${name}: a crystal structure${where}. One whole molecule taken out of it, ${read.molecule.atoms.length} atoms, with the cell's ${read.check.molecules} molecule${read.check.molecules === 1 ? '' : 's'} and the atoms as the file lists them a click away.`,
  );
  showCrystal(name, read);
}

const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    listeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    listeners.forEach((l) => l());
    useEditor.getState().say('Clausto is installed: it now has its own window and works offline.');
  });

  // Files opened with the installed web app or the desktop app (double-click a .gjf/.log/.xyz/.mol once it's associated)
  const lq = (window as unknown as { launchQueue?: { setConsumer: (fn: (p: { files: FileSystemFileHandle[] }) => void) => void } }).launchQueue;
  lq?.setConsumer(async ({ files }) => {
    const handle = files?.[0];
    if (!handle) return;
    const file = await handle.getFile();
    openText(file.name, await file.text());
  });
  void receiveOpenedFiles(openText).catch((e) => useEditor.getState().say(`Could not open files: ${String(e)}`));
}

/** Whether the browser offers installing the app, and a function that shows its install prompt. */
export function useInstall(): { canInstall: boolean; install: () => Promise<void> } {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return {
    canInstall: !!deferred && !isDesktop(),
    install: async () => {
      if (!deferred) return;
      await deferred.prompt();
      await deferred.userChoice;
      deferred = null;
      listeners.forEach((l) => l());
    },
  };
}
