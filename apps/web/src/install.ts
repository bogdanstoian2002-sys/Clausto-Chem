import { useEffect, useState } from 'react';
import { parseByName, parseGaussianLog } from '@clausto/io';
import { useEditor } from '@clausto/viewport';
import { isDesktop, receiveOpenedFiles } from './desktop';
import { openCube } from './cube';
import { openFchk } from './checkpoint';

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
    if (/\.(log|out)$/i.test(name)) st.loadLog(parseGaussianLog(text), name);
    else if (/\.cub(e)?$/i.test(name)) openCube(name, text);
    else if (/\.fch(k)?$/i.test(name)) openFchk(name, text);
    else st.load(parseByName(name, text), name);
    return true;
  } catch (err) {
    st.say(`Could not open ${name}: ${(err as Error).message}`);
    return false;
  }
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
