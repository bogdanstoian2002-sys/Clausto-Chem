import { openTabs, useEditor } from '@clausto/viewport';
import { tauri } from './desktop';

/** Open tabs with edits not yet saved to a structure file (an empty molecule has nothing to lose). */
export const unsavedTabs = () => openTabs(useEditor.getState()).filter((t) => t.unsaved);

/**
 * Keep the window title on the shown file (with • while it has unsaved edits) and ask before closing
 * the page or window while any tab has unsaved edits. The desktop app does the asking itself: the page tells it the state.
 */
export function watchUnsaved(): () => void {
  const onUnload = (e: BeforeUnloadEvent) => {
    if (!unsavedTabs().length) return;
    e.preventDefault();
    e.returnValue = '';
  };
  let last = '';
  const update = () => {
    const s = useEditor.getState();
    const shown = s.unsaved && s.mol.atoms.length > 0;
    const unsaved = unsavedTabs().length > 0;
    const title = `${shown ? '• ' : ''}${s.fileName} – Clausto`;
    if (`${title}|${unsaved}` === last) return;
    last = `${title}|${unsaved}`;
    document.title = title;
    tauri()?.core.invoke('set_document', { title, unsaved }).catch(() => {});
  };
  update();
  const stop = useEditor.subscribe(update);
  window.addEventListener('beforeunload', onUnload);
  return () => {
    stop();
    window.removeEventListener('beforeunload', onUnload);
  };
}
