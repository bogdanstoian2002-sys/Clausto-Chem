import { useEffect, useState } from 'react';
import { parseByName, parseGaussianLog } from '@clausto/io';
import { useEditor } from '@clausto/viewport';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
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

  // Files opened with the installed app (double-click a .gjf/.log/.xyz/.mol once it's associated)
  const lq = (window as unknown as { launchQueue?: { setConsumer: (fn: (p: { files: FileSystemFileHandle[] }) => void) => void } }).launchQueue;
  lq?.setConsumer(async ({ files }) => {
    const handle = files?.[0];
    if (!handle) return;
    const file = await handle.getFile();
    const text = await file.text();
    const st = useEditor.getState();
    try {
      if (/\.(log|out)$/i.test(file.name)) st.loadLog(parseGaussianLog(text), file.name);
      else st.load(parseByName(file.name, text), file.name);
    } catch (err) {
      st.say(`Could not open ${file.name}: ${(err as Error).message}`);
    }
  });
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
    canInstall: !!deferred,
    install: async () => {
      if (!deferred) return;
      await deferred.prompt();
      await deferred.userChoice;
      deferred = null;
      listeners.forEach((l) => l());
    },
  };
}
